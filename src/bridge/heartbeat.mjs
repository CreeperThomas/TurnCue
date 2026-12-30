import {connectEvents} from './transport.mjs'

const disconnected=new Set(['disable','disconnect','offline'])

// One authenticated event stream, at most one heartbeat. The transport decodes
// frames, but this probe never reads chat fields or enters a group session.
export async function heartbeat(config,signal,verifyOwner,connect=connectEvents){
  const deadline=new AbortController(),wire=new AbortController()
  let timer
  try{
    if(!config||Object.keys(config).sort().join(',')!=='bot,token'||
      typeof verifyOwner!=='function'||signal.aborted)return false
    const {bot,token}=config
    if(typeof bot!=='string'||!/^[1-9]\d{4,11}$/.test(bot)||
      typeof token!=='string'||!/^[A-Za-z0-9_./+=~-]{32,256}$/.test(token))return false

    const limit=AbortSignal.any([signal,deadline.signal])
    const socket=AbortSignal.any([limit,wire.signal])
    const cancelled=new Promise(resolve=>limit.addEventListener('abort',()=>resolve(false),{once:true}))
    const began=Date.now()
    // Sleep or a blocked event loop can delay the timer callback.
    const expired=()=>limit.aborted||Date.now()<began||Date.now()-began>=45000
    timer=setTimeout(()=>deadline.abort(),45000)

    let start=null,healthy=false
    async function beforeAuth(){
      if(socket.aborted||expired()||await verifyOwner(socket)!==true||expired())return false
      start=Date.now()
      return true
    }
    function accept(event){
      if(socket.aborted)return
      if(expired()||start===null||!event||typeof event!=='object'||Array.isArray(event))return wire.abort()
      const matches=event.self_id===bot||event.self_id===Number(bot)
      const status=event.status
      if((Object.hasOwn(event,'self_id')&&!matches)||status?.online===false||status?.good===false||
        disconnected.has(event.sub_type)||disconnected.has(event.meta_event_type)||
        disconnected.has(event.post_type))return wire.abort()
      if(event.post_type!=='meta_event'||event.meta_event_type!=='heartbeat')return
      const now=Date.now()
      healthy=matches&&status?.online===true&&status?.good===true&&Number.isSafeInteger(event.time)&&
        now>=start&&event.time>=Math.floor(start/1000)&&Math.abs(event.time-Math.floor(now/1000))<=15
      wire.abort()
    }
    async function check(){
      if(await verifyOwner(limit)!==true||expired())return false
      await connect(token,socket,accept,13001,beforeAuth)
      if(!healthy||expired())return false
      // Keep the final ownership check inside the same deadline as the socket.
      return await verifyOwner(limit)===true&&!expired()
    }
    return await Promise.race([check(),cancelled])
  }catch{return false}
  finally{
    clearTimeout(timer)
    wire.abort()
    deadline.abort()
  }
}
