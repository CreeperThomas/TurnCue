// Trusted host capabilities. The QQ worker receives only bindGroup's facade.
// The separate local worker has the creation controller, never a QQ sender.
import {types} from 'node:util'

const account=s=>typeof s==='string'&&/^[1-9]\d{4,11}$/.test(s)
const same=(id,key)=>id===key||(Number.isSafeInteger(id)&&String(id)===key)

export function bindGroup({signal,bot,group,open}){
  if(!account(bot)||!account(group)||typeof open!=='function'||!signal||signal.aborted)throw Error('scope')
  const session=open()
  let active=true
  function close(){
    if(!active)return
    active=false
    signal.removeEventListener('abort',close)
    session.close()
  }
  signal.addEventListener('abort',close,{once:true})
  function accept(e){
    if(!active)return
    if(!e||typeof e!=='object'||Array.isArray(e))return
    // A change of identity or offline signal still terminates observation.
    // Inspect routing metadata only, without deserializing any private body.
    const needsIdentity=e.post_type==='message'||
      (e.post_type==='meta_event'&&e.meta_event_type==='heartbeat')||
      (e.post_type==='notice'&&e.notice_type==='group_recall'&&same(e.group_id,group))
    if(((needsIdentity||Object.hasOwn(e,'self_id'))&&!same(e.self_id,bot))||e.status?.online===false||
        e.status?.good===false||[e.post_type,e.sub_type,e.meta_event_type].some(x=>['disable','disconnect','offline'].includes(x))){
      close()
      throw Error('scope')
    }
    const meta=e.post_type==='meta_event'
    const message=e.post_type==='message'&&e.message_type==='group'
    const notice=e.post_type==='notice'&&['group_recall','group_increase','group_decrease'].includes(e.notice_type)
    if(meta||((message||notice)&&same(e.group_id,group)))session.accept(e)
  }
  function snapshot(){
    if(!active)throw Error('ended')
    return session.snapshot()
  }
  return Object.freeze({accept,snapshot,close})
}

function fields(value,expected){
  if(!value||typeof value!=='object'||types.isProxy(value)||Object.getPrototypeOf(value)!==Object.prototype||
      Reflect.ownKeys(value).length!==expected.length)return false
  return expected.every(key=>{
    const d=Object.getOwnPropertyDescriptor(value,key)
    return d?.enumerable&&typeof d.value==='string'
  })
}

export function choiceOf(input){
  if(!fields(input,['kind','theme','color']))throw Error('choice')
  const {kind,theme,color}=input
  if(!['page','game'].includes(kind)||!['moon','rain'].includes(theme)||!['blue','plum'].includes(color))
    throw Error('choice')
  return Object.freeze({kind,theme,color})
}

// Each owner action creates a short-lived, single-use object capability.
// Only the fixed, zero-cost local templates are available. No prompt,
// endpoint, sender, shell command, path or payment method is accepted here.
export function createWorkshop({runSandbox,check,now=()=>performance.now(),signal}={}){
  if(typeof runSandbox!=='function'||typeof check!=='function')throw Error('unavailable')
  let current,closed=false
  const valid=t=>!closed&&t===current&&!t.controller.signal.aborted&&now()>=t.start&&now()<t.start+60000
  function revoke(token){
    if(!current||token!==current.token)return
    current.controller.abort()
    if(!current.started)current=undefined
  }
  function close(){
    closed=true
    signal?.removeEventListener('abort',close)
    revoke(current?.token)
  }
  if(signal?.aborted)close()
  else signal?.addEventListener('abort',close,{once:true})

  function issue(input){
    if(closed)throw Error('denied')
    if(current&&(current.started||valid(current)))throw Error('busy')
    const choice=choiceOf(input)
    const token=Object.freeze({})
    current={choice,token,start:now(),started:false,controller:new AbortController()}
    return token
  }
  async function build(token){
    const t=current
    if(!t||t.token!==token||t.started||!valid(t))throw Error('denied')
    t.started=true
    const timer=setTimeout(()=>t.controller.abort(),60000)
    try{
      let result
      try{result=await runSandbox(t.choice,{signal:t.controller.signal})}
      catch{throw Error(valid(t)?'sandbox':'denied')}
      if(!valid(t))throw Error('denied')
      // Run deterministic tests against trusted template sources only. Never
      // evaluate or display a worker's output until the byte comparison passes.
      let ref
      try{ref=check(t.choice)}catch{throw Error('verification')}
      if(!fields(result,['html','script'])||!result.script||!result.html||
         Buffer.byteLength(result.html)>65536||ref?.html!==result.html||ref?.script!==result.script)
        throw Error('verification')
      if(!valid(t))throw Error('denied')
      return Object.freeze({html:ref.html})
    }finally{
      clearTimeout(timer)
      if(current===t)current=undefined
    }
  }
  return Object.freeze({issue,revoke,build,close})
}
