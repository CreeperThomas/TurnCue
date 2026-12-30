import http from 'node:http'
import {randomBytes} from 'node:crypto'

const host='127.0.0.1', path='/event'
const refused=()=>new Error('connection refused')
const disconnected=()=>Object.assign(refused(),{code:'WS_CLOSED'})

// A public event listener must fail before we entrust it with any token.
function expectRefusal(port,signal,path,allowed){
  return new Promise((resolve,reject)=>{
    const deadline=AbortSignal.timeout(4000)
    const request=http.request({host,port,path,agent:false,
      signal:AbortSignal.any([signal,deadline]),
      headers:{Connection:'Upgrade',Upgrade:'websocket',
        'Sec-WebSocket-Version':'13','Sec-WebSocket-Key':randomBytes(16).toString('base64')}
    })
    request.once('error',error=>{
      // A truncated HTTP response can also surface as ECONNRESET.
      const timeout=error.code==='ABORT_ERR'&&deadline.aborted&&error.cause===deadline.reason
      const network=['ECONNRESET','ECONNREFUSED','ETIMEDOUT'].includes(error.code)
      reject(!signal.aborted&&!request.socket?.bytesRead&&(timeout||network)?disconnected():refused())
    })
    request.once('upgrade',(_res,socket)=>{socket.destroy();reject(refused())})
    request.once('response',res=>{
      res.destroy()
      if(allowed.includes(res.statusCode))resolve()
      else reject(refused())
    })
    request.end()
  })
}

// No credentials are sent by this check, including when the host is misconfigured.
export async function checkEventPath(port,signal){
  if(!Number.isInteger(port)||port<1||port>65535||signal.aborted)throw refused()
  for(const route of ['/','/api'])await expectRefusal(port,signal,route,[400,404])
  await expectRefusal(port,signal,path,[401,403])
}

// The panel cannot supply a host, port, path, protocol, action or redirect target.
// The trusted launcher selects a fixed loopback port. Tests use ephemeral ports.
export async function connectEvents(token,signal,accept,port=3001,verifyOwner){
  if(typeof token!=='string'||!/^[A-Za-z0-9_./+=~-]{32,256}$/.test(token)
    ||!Number.isInteger(port)||port<1||port>65535)throw refused()
  if(signal.aborted)return
  try{
    await checkEventPath(port,signal)
    if(signal.aborted)return
    // Recheck the pinned listener after all anonymous requests, before submitting credentials.
    if(verifyOwner!==undefined){
      let verified
      try{verified=await verifyOwner(signal)}catch{throw refused()}
      if(verified!==true)throw refused()
    }
    if(signal.aborted)return
    await new Promise((resolve,reject)=>{
      const ws=new WebSocket('ws://'+host+':'+port+path,{headers:{Authorization:'Bearer '+token}})
      const deadline=setTimeout(fail,5000)
      let opened=false,closing
      let done=false
      function finish(stopped,interrupted=false){
        if(done)return
        done=true
        clearTimeout(deadline)
        clearTimeout(closing)
        signal.removeEventListener('abort',stop)
        ws.onmessage=null
        try{ws.close()}catch{}
        if(stopped)resolve()
        else reject(interrupted?disconnected():refused())
      }
      function fail(){finish(false)}
      function stop(){finish(true)}
      signal.addEventListener('abort',stop,{once:true})
      ws.onopen=()=>{opened=true;clearTimeout(deadline)}
      // A WebSocket error often precedes the close event. Wait for the
      // close code so policy failures and normal shutdowns never retry.
      ws.onerror=()=>{
        if(!opened)return fail()
        if(!done&&!closing)closing=setTimeout(fail,1000)
      }
      ws.onclose=event=>finish(false,opened&&[1001,1006,1012,1013].includes(event?.code))
      ws.onmessage=({data})=>{
        if(done||closing)return
        try{
          if(typeof data!=='string'||Buffer.byteLength(data)>65536)return fail()
          const frame=JSON.parse(data)
          if(!frame||typeof frame!=='object'||Array.isArray(frame))return fail()
          accept(frame)
        }catch(e){finish(false,e?.code==='HEARTBEAT_TIMEOUT')}
      }
    })
  }catch(e){if(!signal.aborted)throw e?.code==='WS_CLOSED'?e:refused()}
}
