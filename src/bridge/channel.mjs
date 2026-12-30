import {spawn} from 'node:child_process'
import {measure,recordOutcome} from '../core/metrics.mjs'
import {fileURLToPath} from 'node:url'
import {createInterface} from 'node:readline'
import {homedir} from 'node:os'
import {join} from 'node:path'
import {lstatSync} from 'node:fs'
const env={POLYPHONY_QQ_TIMINGS:'1',HOME:homedir(),PATH:'/usr/bin:/bin',LANG:'en_US.UTF-8'}
const base=new URL('../../',import.meta.url)
const bundled=base.pathname.endsWith('/Contents/Resources/')
const root=join(homedir(),'.polyphony-example/chuhua-qq')

export function privateFile(file){
  if(!['members.sqlite','usage.sqlite','direct.sqlite','line-history.sqlite','group-control.sqlite','friend-control.sqlite'].includes(file)&&
     !(typeof file==='string'&&/^(?:community|friend)-[a-f0-9]{64}\.sqlite$/.test(file)))throw Error('state')
  const path=join(root,file)
  for(const [name,dir] of [[root,true],...[path,path+'-wal',path+'-shm',path+'-journal'].map(f=>[f,false])]){
    const meta=lstatSync(name,{throwIfNoEntry:false})
    if(!dir&&!meta)continue
    if(!meta||meta.uid!==process.getuid()||meta.mode&0o077||(dir?!meta.isDirectory():!meta.isFile()||meta.nlink!==1))
      throw Error('state')
  }
  return path
}

// An authorization lookup can return one strict boolean, never a payload.
async function verifyFlag(rpc,request,valid){
  try{
    if(valid()!==true)return false
    const result=await rpc(request,valid)
    return valid()===true&&result!==null&&typeof result==='object'&&Object.getPrototypeOf(result)===Object.prototype&&
      Reflect.ownKeys(result).length===1&&Object.getOwnPropertyDescriptor(result,'ok')?.value===true
  }catch{return false}
}

// The channel already binds the account and room. A quote is an ownership
// check only, never a request for its contents or the sender's identity.
export async function verifyGroupQuote(rpc,reply,valid){
  if(typeof reply!=='string'||!/^-?[1-9]\d{0,15}$/.test(reply)||!Number.isSafeInteger(Number(reply)))return false
  return verifyFlag(rpc,{action:'quote',reply},valid)
}

export async function verifyStudyOwner(rpc,actor,valid){
  if(typeof actor!=='string'||!/^[1-9]\d{4,11}$/.test(actor))return false
  return verifyFlag(rpc,{action:'studyOwner',actor},valid)
}

const mediaLimit=kind=>(kind==='video'?16:6)*1024*1024
export async function receiveMedia(rpc,params,current){
  const {kind,source}=params
  if(('index' in params||'count' in params)&&(kind!=='image'||!Number.isInteger(params.index)||
     !Number.isInteger(params.count)||params.index<0||params.index>=params.count||params.count>3))return
  if(!current()||!['image','video'].includes(kind)||typeof source!=='string'||
    !/^-?[1-9]\d{0,15}$/.test(source)||!Number.isSafeInteger(Number(source)))return
  const data=await rpc({...params,action:'media'},current)
  if(!current()||data?.ok!==true||typeof data.base64!=='string'||!data.base64||
    data.base64.length>4*Math.ceil(mediaLimit(kind)/3))return
  const buffer=Buffer.from(data.base64,'base64')
  if(buffer.length<=mediaLimit(kind)&&buffer.toString('base64')===data.base64)return buffer
}

export function openChannel(signal,fail,delivery,natural,role='group'){
  if(!['group','direct','friend'].includes(role))throw Error('scope')
  const file=role==='group'?'trial.py':'direct.py'
  const script=fileURLToPath(new URL((bundled?'':'desktop/host/')+file,base))
  const child=spawn('/usr/bin/python3',['-I','-B',script,...(role==='group'?[]:[role==='friend'?'--friend':'--stdio'])],{env,stdio:['pipe','pipe','ignore']})
  child.stdin.on('error',fail)
  child.on('error',fail)
  child.on('exit',()=>{if(!signal.aborted)fail()})
  const lines=createInterface({input:child.stdout,crlfDelay:Infinity})[Symbol.asyncIterator]()
  function close(){
    child.stdin.end()
    child.kill()
  }
  signal.addEventListener('abort',close,{once:true})
  let tail=Promise.resolve()
  function rpc(data,valid=()=>true,committed=()=>{}){
    const queued=performance.now()
    const next=tail.then(async()=>{
      signal.throwIfAborted()
      if(!valid())return {cancelled:true}
      const started=performance.now()
      if(data.action)measure('queue',started-queued)
      const media=data.action==='media'
      const maxLine=media?4*Math.ceil(mediaLimit(data.kind)/3)+64:1024
      const overdue=()=>{recordOutcome('timeout');fail()}
      let timer=setTimeout(overdue,media?25000:18000),submitted
      try{
        child.stdin.write(JSON.stringify(data)+'\n')
        const read=async()=>{
          const line=await lines.next()
          if(line.done||line.value.length>maxLine||signal.aborted)throw Error('expired')
          const value=JSON.parse(line.value)
          if((data.action==='check'||data.action==='send')&&value?.elapsed){
            for(const field of ['startup','login','environment','account','relationship','commit','receipt','cleanup'])
              measure('host_'+field,value.elapsed[field])
            delete value.elapsed
          }
          return value
        }
        const response=await read()
        if(['check','send','quote','media'].includes(data.action))measure(data.action,performance.now()-started)
        if(data.action!=='send')return response
        if(role==='group'&&natural&&response?.handoff===true&&Object.keys(response).length===1)return response
        if(response.phase!=='ready'||signal.aborted)throw Error('cancelled')
        if(!valid()){
          if(!natural)throw Error('cancelled')
          child.stdin.write(JSON.stringify({phase:'cancel'})+'\n')
          const result=await read()
          if(result.cancelled!==true||result.ok!==undefined)throw Error('uncertain')
          return result
        }
        committed()
        delivery(true)
        if(role==='group'){
          // The host gives the committed send and logout 26s in total.
          clearTimeout(timer)
          timer=setTimeout(overdue,28000)
        }
        submitted=performance.now()
        child.stdin.write(JSON.stringify({phase:'commit'})+'\n')
        const receipt=await read()
        if(receipt.ok!==true)throw Error('uncertain')
        measure('ack',performance.now()-submitted)
        delivery(false)
        return receipt
      }catch(error){
        if(submitted!==undefined)recordOutcome('uncertain')
        throw error
      }finally{clearTimeout(timer)}
    })
    // Keep ordering without retaining the previous media buffer (or the
    // initial credential response) until another RPC happens to arrive.
    tail=next.then(()=>{},fail)
    return next
  }
  return rpc
}
