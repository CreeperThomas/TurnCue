import {installedWriter} from '../spend/writers.mjs'
import {mediaFields} from '../private/chat-stickers.mjs'
import {savedAttachment} from '../private/saved.mjs'
import {openLineLibrary} from './line-library.mjs'
import {privateFile,openChannel,receiveMedia,verifyGroupQuote,verifyStudyOwner} from './channel.mjs'
import {bindGroup} from '../harness/runtime.mjs'
import {createTrial,trialOptions} from './trial.mjs'
import {openChatMemory} from './shared.mjs'
import {nightBook} from '../memory/night.mjs'
import {openGateway} from '../spend/gateway.mjs'
import {unavailable} from './recovery.mjs'
import {connectEvents} from './transport.mjs'
import {openGroupRegistry} from './group-registry.mjs'
import {openGroupLimits} from './group-limits.mjs'
import {openCommunities} from './communities.mjs'
import {enabled} from './capabilities.mjs'
import {outcomeRevision} from '../core/metrics.mjs'

export async function live(input,external,report,inspect){
  const control=new AbortController()
  const signal=AbortSignal.any([control.signal,external])
  let lastChat=0
  let inFlight=false,atLimit=false,retryable=false,connected=false
  let library,failed=false,timer,poll,expires,members,gateway,trial,pending=false,last=''
  let registry,limits,communities,home,pulse=0,pulseEpoch=0
  const finish=(error=false)=>{
    if(!signal.aborted){failed=error;control.abort()}
  }
  const failure=()=>finish(true)
  try{
    const options=trialOptions(input)
    if(signal.aborted)return
    report({state:'checking',detail:'检查专用账号、默认群和本机权限'})
    if(!options.continuous)expires=setTimeout(()=>finish(),600000)
    const owner=await inspect(signal)
    if(owner.error||!owner.host||!owner.websocket||!owner.owner){retryable=!!unavailable(owner);throw Error('host')}
    signal.throwIfAborted()
    const rpc=openChannel(signal,failure,value=>{
      inFlight=value
      if(value)report({state:'ready',detail:'已提交，正在等 QQ 回执',inFlight:true})
    },options.natural)
    const {group,token,bot}=await rpc(options)
    if(![group,bot].every(n=>typeof n==='string'&&/^[1-9]\d{4,11}$/.test(n)))throw Error('session')
    const matches=async s=>{
      const info=await inspect(s)
      // The verified event forward can disappear between the anonymous
      // probe and the final owner check. Never authenticate on this attempt.
      if(!s.aborted&&options.continuous===true&&info?.host===true&&info.waitingForQQ===true&&
         info.websocket===false&&!info.error)retryable=true
      return Boolean(!s.aborted&&!info.error&&info.host&&info.websocket&&info.owner===owner.owner)
    }
    const authorize=async()=>{
      if(signal.aborted)return false
      const granted=(await rpc({action:'check'})).ok===true
      if(!granted)failure()
      return granted
    }
    const readMedia=(params,valid)=>{
      if(options.media===true&&!signal.aborted)return receiveMedia(rpc,params,valid)
    }
    const publish=async(text,valid,committed,attachment,alongside,second)=>{
      if(!options.publish||signal.aborted||!valid())return false
      if(attachment&&(!options.stickers||!(attachment.format==='png'||savedAttachment(attachment))))throw Error('scope')
      const r=await rpc({action:'send',text,...mediaFields(attachment,alongside,second)},valid,committed)
      return options.natural?r:r.ok===true
    }
    process.umask(0o077)
    registry=openGroupRegistry(bot)
    registry.ensureHome(group)
    home=group
    const scopeEpoch=()=>registry.activeEpoch(group)
    const contextual=room=>enabled('group',room,'context')
    const pictures=room=>enabled('group',room,'pictures')
    members=openChatMemory(privateFile('members.sqlite'),external,
      options.continuous&&options.natural?db=>nightBook(db,{origin:'G:'+group,authorize,
        canCollect:()=>enabled('group',group,'learn'),idle:()=>!inFlight&&Date.now()-lastChat>45000&&scopeEpoch()>0,
        explore:()=>gateway?.tools?.capable('explore')&&gateway.tools.pressure()<80}):undefined)
    if(options.natural)library=openLineLibrary(privateFile)
    const allowGroupSol=options.policy==='reply'
    if(options.cloud)limits=openGroupLimits(privateFile('usage.sqlite'))
    if(options.cloud)gateway=openGateway({path:privateFile('usage.sqlite'),groupOnly:true,group,allowGroupSol,
      writer:allowGroupSol?installedWriter('group'):undefined,
      allowVision:options.media,limit:options.continuous?Number.MAX_SAFE_INTEGER:6})
    if(options.continuous&&options.natural&&options.publish)
      communities=openCommunities({bot,token,registry,signal,external,pictures,contextual,stickers:options.stickers===true})
    signal.throwIfAborted()
    trial=bindGroup({bot,group,signal,open:()=>createTrial({
      options:input,bot,group,members,gateway,hostVerifiesIO:true,allowGroupSol,library,authorize,publish,readMedia,signal,stop:finish,
      scopeEpoch,limits,contextual:()=>contextual(group),pictures:()=>pictures(group),verifyOwner:(actor,valid)=>verifyStudyOwner(rpc,actor,valid),
      verifyQuote:options.natural&&options.publish?
        (reply,valid)=>verifyGroupQuote(rpc,reply,()=>!signal.aborted&&valid()):undefined
    })})
    const update=()=>{
      if(signal.aborted)return
      try{
        const {ready,mentions,trial:state}=trial.snapshot()
        if(ready)connected=true
        members.pulse(ready)
        let rooms
        const extra=communities?.tick(counts=>{rooms=counts})??0
        const epoch=scopeEpoch()
        if(ready&&options.publish&&epoch&&(pulseEpoch!==epoch||Date.now()-pulse>=8000)){
          registry.pulse(group,epoch)
          pulse=Date.now();pulseEpoch=epoch
        }
        const detail=(epoch?'默认群已连接':'默认群已暂停')+(extra?'，另有 '+extra+' 个授权群在线':'')
        const row={state:ready?'ready':'waiting',detail:ready?detail:'等候专用小号的在线心跳',
          host:true,events:true,mentions,inFlight,...(ready?{trial:state,rooms}:{})}
        const line=JSON.stringify(row)+outcomeRevision
        if(line!==last){report(row);last=line}
        if(!options.continuous&&state.sent>=3){atLimit=true;finish()}
      }catch(e){retryable=e?.code==='HEARTBEAT_TIMEOUT';failure()}
    }
    update()
    timer=setInterval(update,250)
    poll=setInterval(async()=>{
      if(pending||signal.aborted)return
      pending=true
      try{
        const state=await inspect(signal)
        if(signal.aborted)return
        if(state.error||!state.host||!state.websocket||state.owner!==owner.owner){
          retryable=(connected||options.continuous===true)&&!!unavailable(state)
          failure()
        }
      }catch{failure()}finally{pending=false}
    },5000)
    try{
      await connectEvents(token,signal,frame=>{
        if(frame.post_type==='message')lastChat=Date.now()
        trial.accept(frame)
        communities?.accept(frame)
      },13001,matches)
      if(!signal.aborted)failure()
    }catch(e){
      if(!signal.aborted&&e?.code==='WS_CLOSED'){
        // The first valid heartbeat can precede a transient close in the
        // same packet, before the 250 ms status tick. Recheck the session.
        update()
        if(!signal.aborted)retryable=connected||options.continuous===true
      }
      failure()
    }
  }catch{failure()}
  finally{
    clearInterval(timer);clearInterval(poll);clearTimeout(expires)
    control.abort()
    communities?.close()
    if(home&&pulseEpoch)registry.pulse(home,pulseEpoch,false)
    registry?.close();limits?.close()
    trial?.close();library?.close();members?.close();gateway?.close()
    report(groupResult({inFlight,atLimit,failed,retryable}))
  }
}

// The connection may close between a valid QQ receipt and the next 250 ms
// status tick. Always pass the final delivery state to the supervisor.
export function groupResult({inFlight,atLimit,failed,retryable}){
  if(inFlight)return {state:'error',inFlight:true,detail:'发送结果未知，请核对群消息。没有重试。'}
  if(atLimit)return {state:'stopped',inFlight:false,detail:'已收到 3 条发送回执，本轮已自动停止。'}
  return failed?{state:'error',inFlight:false,...(retryable?{retryable:true}:{}),detail:'试运行已停止。请检查唯一账号、绑定群、心跳和当前是否已有试运行。发送状态不明时不会重试。'}:
    {state:'stopped',inFlight:false,detail:'已停止试运行，清空草稿并断开。QQ 保持登录。'}
}
