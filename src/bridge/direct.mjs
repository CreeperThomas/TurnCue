import {installedWriter} from '../spend/writers.mjs'
import {mediaFields} from '../private/chat-stickers.mjs'
import {stillRequest} from '../private/modes.mjs'
import {enabled} from './capabilities.mjs'
import {savedAttachment} from '../private/saved.mjs'
// The owner and ordinary friends have independent, fixed destinations. The model never supplies a destination and
// the UI receives no chat text, account, raw error or credential.
import {privateWriter,dailyModel,privateModel,solModel} from '../core/models.mjs'
import {outcomeRevision} from '../core/metrics.mjs'
import {openGateway} from '../spend/gateway.mjs'
import {inspect} from './ownership.mjs'
import {openLineLibrary} from './line-library.mjs'
import {openGroupRegistry} from './group-registry.mjs'
import {privateFile,openChannel,receiveMedia} from './channel.mjs'
import {unavailable} from './recovery.mjs'
import {connectEvents} from './transport.mjs'

const account=x=>typeof x==='string'&&/^[1-9]\d{4,11}$/.test(x)
const trusted=s=>s?.host===true&&s.websocket===true&&!s.error&&!!s.owner
const reasons=new Set(['Grok 正在回应本条私聊','Sol 正在接手本条私聊','Astra 正在接手本条私聊','日常模型本轮未完成','日常模型本轮婉拒','Grok 调用失败或预算不足，未发送','Grok 选择不回应','没能读取这条媒体，未发送','Astra 正在判断是否回应','Astra 调用失败或预算不足，未发送','Astra 选择不回应',
  '未通过本机检查，未发送','等待补充超时，本轮未答',
  'Qwen 正在写回复',
  ...['Qwen','Sol','Astra','Grok'].flatMap(name=>['本轮超时','调用失败','输出格式异常'].map(reason=>name+' '+reason+'，未发送')),
  'Sol 正在判断是否回应','Sol 调用失败或预算不足，未发送','Sol 选择不回应',
  'Grok 本轮未取得有效回复','Grok 本轮超时','Grok 服务请求失败','Grok 本轮用量异常','私聊额度不足','Grok 本轮婉拒',
  '已收到好友私聊发送回执','本机已处理，未发消息','等待对方补充','已清除撤回来源'])
const count=x=>Number.isSafeInteger(x)&&x>=0?x:0
const requiredFeatures=['grok','media','proactive','stickers','voice']
const knownFeatures=new Set([...requiredFeatures,'adult','images','sol','textBackup'])
export function privateOptions(input){
  if(!input||Object.getPrototypeOf(input)!==Object.prototype||
     !['cloud,confirmed,publish,tail','cloud,confirmed,features,publish,tail'].includes(Object.keys(input).sort().join(','))||
     input.confirmed!==true||input.cloud!==true||input.publish!==true||
     typeof input.tail!=='string'||!/^\d{4}$/.test(input.tail))throw Error('scope')
  const value={confirmed:true,cloud:true,publish:true,tail:input.tail}
  if(Object.hasOwn(input,'features')){
    const f=input.features
    if(!f||Object.getPrototypeOf(f)!==Object.prototype||
       !requiredFeatures.every(key=>Object.hasOwn(f,key))||
       !Reflect.ownKeys(f).every(key=>knownFeatures.has(key)&&
         typeof Object.getOwnPropertyDescriptor(f,key).value==='boolean'&&Object.prototype.propertyIsEnumerable.call(f,key))||
       (f.adult===true&&f.grok!==true))throw Error('scope')
    value.features=Object.freeze({...f})
  }
  return Object.freeze(value)
}

export async function runDirect(input,external,report,drivers={}){
  const {inspect:inventory=inspect,openChannel:channel=openChannel,connect=connectEvents,
    gateway:open=openGateway,path=privateFile}=drivers
  const life=new AbortController()
  const signal=AbortSignal.any([life.signal,external])
  let library,groups,friends,friendFault=false,ownerFlight=false,failed=false,inFlight=false,checking=false,poll,timer,relay,gateway,last=''
  let configured=false,allowSol=false,retryable=false,connected=false,delivering=false,usage,usageAt=0
  let totals={received:0,calls:0,sent:0,stopped:false,memory:false}
  const finish=(error=false)=>{
    if(!signal.aborted){failed=error;life.abort()}
  }
  const failure=()=>finish(true)
  const emit=(state,detail)=>{
    const row={state,detail,...totals,inFlight}
    if(usage)row.usage=usage
    if(state==='error'&&retryable&&!totals.stopped&&!inFlight&&!delivering)row.retryable=true
    const serialized=JSON.stringify(row)+outcomeRevision
    if(last!==serialized){last=serialized;report(row)}
  }
  const featuresActive=()=>friendFault?'好友私聊初始化失败，仅绑定本人可用':friends?'已启用好友私聊，仅绑定本人可管理':configured?'仅处理已绑定好友的私聊':'只接收绑定好友的文字私聊'
  const update=()=>{
    if(signal.aborted||!relay)return
    try{
      const data=relay.snapshot()
      if(signal.aborted)return
      totals={received:count(data.received),sent:count(data.sent),calls:count(data.calls),
        stopped:data.stopped===true,memory:data.memory===true}
      const others=friends?.snapshot()
      inFlight=ownerFlight||!!others?.inFlight
      if(others)for(const k of ['received','calls','sent'])totals[k]+=count(others[k])
      if(data.ready)connected=true
      if(configured&&(data.model===dailyModel.id||data.model===privateModel.id||gateway.writer===privateWriter.id&&data.model===privateWriter.id||allowSol&&data.model===solModel.id))
        totals.model=data.model
      if(gateway.usage&&Date.now()-usageAt>2000){
        const used=gateway.usage()
        if(Number.isFinite(used.day)&&Number.isFinite(used.month)){
          usage={day:used.day,month:used.month}
          if(Number.isFinite(used.dayLimit)&&used.dayLimit>=10&&used.dayLimit<=100)usage.dayLimit=used.dayLimit
        }
        usageAt=Date.now()
      }
      if(!data.ready)emit('waiting','等候初华小号的在线心跳')
      else emit('ready',inFlight?'已提交，等待 QQ 回执':totals.stopped?
        '本人已停聊，等待恢复指令':reasons.has(data.reason)&&(!data.reason.startsWith('Sol ')||totals.model===solModel.id)?data.reason:featuresActive())
    }catch{failure()}
  }
  try{
    const {features,...options}=privateOptions(input)
    configured=!!features
    allowSol=!!features&&(features.sol===true||features.textBackup===true)
    signal.throwIfAborted()
    emit('checking','核对小号、好友关系与私聊绑定')
    const initial=await inventory(signal)
    if(!trusted(initial)){retryable=!!unavailable(initial);throw Error('host')}
    signal.throwIfAborted()
    const rpc=channel(signal,failure,value=>{ownerFlight=inFlight=value;update()},true,'direct')
    const {bot,peer,token}=await rpc(options)
    if(!account(bot)||!account(peer)||peer===bot||!peer.endsWith(options.tail)||
      typeof token!=='string'||!/^[A-Za-z0-9_./+=~-]{32,256}$/.test(token))throw Error('scope')
    const matches=async s=>{
      const info=await inventory(s)
      // The verified event forward can disappear between the anonymous
      // probe and the final owner check. Never authenticate on this attempt.
      if(!s.aborted&&drivers.managed===true&&info?.host===true&&info.waitingForQQ===true&&
         info.websocket===false&&!info.error)retryable=true
      return !s.aborted&&trusted(info)&&info.owner===initial.owner
    }
    const authorize=async(current=()=>true)=>{
      if(signal.aborted||!current())return false
      const result=await rpc({action:'check'},current)
      if(result.cancelled===true&&!current())return false
      if(result.ok!==true)failure()
      return !signal.aborted&&result.ok===true
    }
    const publish=async(text,valid,attachment,alongside,second)=>{
      if(signal.aborted||!valid())return {cancelled:true}
      if(attachment&&!((attachment.format==='png'||savedAttachment(attachment))&&features?.stickers||attachment.format==='wav'&&features?.voice))throw Error('scope')
      delivering=true
      const result=await rpc({action:'send',text,...mediaFields(attachment,alongside,second)},()=>!signal.aborted&&valid())
      delivering=false
      if(result.cancelled!==true&&(result.ok!==true||typeof result.messageId!=='string'))failure()
      return result
    }
    // The original media flag authorizes both kinds. Images alone never
    // authorize fetching a video, even if it would yield a single frame.
    const allowVideo=features?.media===true
    const allowVision=allowVideo||features?.images===true
    const pictures=drivers.pictures??(()=>allowVision&&path===privateFile&&enabled('private',undefined,'pictures'))
    const readMedia=async(kind,source,current,part)=>{
      if(signal.aborted||!(kind==='image'&&allowVision||kind==='video'&&allowVideo))return
      if(part===undefined)return receiveMedia(rpc,{kind,source},current)
      const {index,count}=part
      if(kind==='image'&&Number.isSafeInteger(index)&&Number.isSafeInteger(count)&&
        count>=2&&count<=3&&index>=0&&index<count)
        return receiveMedia(rpc,{kind,source,index,count},()=>current()&&pictures()===true)
    }
    const create=drivers.createDirect??(await import('../private/relay.mjs')).createDirect
    signal.throwIfAborted()
    process.umask(0o077)
    const db=path('direct.sqlite')
    const charges=path('usage.sqlite')
    if(db!==':memory:'&&db===charges)throw Error('scope')
    gateway=open({path:charges,limit:Number.MAX_SAFE_INTEGER,directOnly:true,allowVision,allowGrok:features?.grok,
      ...(configured&&open===openGateway?{writer:installedWriter('private')}:{}),
      ...(allowSol?{allowSol:true}:{})})
    const privateGateway=Object.freeze({
      writer:gateway.writer,tools:gateway.tools,
      get calls(){return gateway.calls},
      async complete(request,abort,current,transportState){
        if(signal.aborted||abort?.aborted||typeof current!=='function')throw Error('scope')
        const body=request?.body
        const chat=features?.grok&&request?.format==='chat'&&body?.model===privateModel.id
        const sol=allowSol&&request?.format==='responses'&&body?.model===solModel.id&&typeof body.input==='string'
        const character=configured&&gateway.writer===privateWriter.id&&request?.format==='responses'&&
          body?.model===privateWriter.id&&typeof body.input==='string'
        if(!chat&&!sol&&!character&&(request?.format!=='responses'||body?.model!==dailyModel.id))throw Error('scope')
        const visual=Array.isArray(body.input)
        if(visual&&(!allowVision||chat||body.input.length!==1||
          !allowVideo&&body.input[0]?.content?.length!==2&&!(stillRequest(request)&&pictures()===true)))throw Error('scope')
        const encoded=chat?body.messages?.[1]?.content:visual?body.input[0]?.content?.[0]?.text:body.input
        const payload=typeof encoded==='string'&&JSON.parse(encoded)
        if(payload?.scope!=='private'||(character||sol)&&Object.hasOwn(payload.context??{},'visualNote'))throw Error('scope')
        return gateway.complete(request,AbortSignal.any([signal,abort]),current,transportState)
      }
    })
    if(features)library=openLineLibrary(path)
    // Only an authenticated local control needs access to the registry.
    // Ordinary private messages and the model never open or select it.
    const groupCommand=drivers.groupCommand??((action,target,source)=>{
      signal.throwIfAborted()
      if(action.startsWith('friend-'))return friends?.command(action,target)??'本机未开启普通好友私聊'
      groups??=openGroupRegistry(bot,peer)
      return groups.command(action,target,source)
    })
    if(features&&path===privateFile&&open===openGateway&&channel===openChannel&&enabled('private',undefined,'friends')){
      const {openFriends}=await import('./friends.mjs')
      signal.throwIfAborted()
      let ordinary
      try{
        ordinary=openGateway({path:charges,limit:Number.MAX_SAFE_INTEGER,directOnly:true,
          allowVision,writer:gateway.writer})
        friends=openFriends({bot,admin:peer,options,signal,gateway:ordinary,images:allowVision,pictures,
          onChange:update,connectedAt:Date.now()})
      }catch{ordinary?.close();friendFault=true}
    }
    relay=create({bot,peer,path:db,signal,authorize,publish,hostVerifiesIO:true,onChange:update,
      groupCommand,
      stop:(error,cause)=>{if(cause==='timeout')retryable=true;finish(error)},
      gateway:privateGateway,...(features?{features,readMedia,library,pictures}:{})})
    update()
    timer=setInterval(update,250)
    poll=setInterval(async()=>{
      if(checking||signal.aborted)return
      checking=true
      try{
        const state=await inventory(signal)
        if(signal.aborted)return
        if(!trusted(state)||state.owner!==initial.owner){
          retryable=(connected||drivers.managed===true)&&!!unavailable(state)
          failure()
        }
      }catch{failure()}finally{checking=false}
    },5000)
    try{
      await connect(token,signal,frame=>{
        const result=relay.accept(frame)
        if(!signal.aborted)friends?.accept(frame)
        return result
      },13001,matches)
      if(!signal.aborted)failure()
    }catch(e){
      if(!signal.aborted&&e?.code==='WS_CLOSED'){
        // A stop command may have committed before its completion callback runs.
        update()
        if(!signal.aborted)retryable=connected||drivers.managed===true
      }
      failure()
    }
  }catch{failure()}
  finally{
    clearInterval(timer);clearInterval(poll)
    life.abort()
    friends?.close()
    relay?.close()
    groups?.close()
    library?.close()
    gateway?.close()
    if(inFlight)emit('error','发送结果未知，请核对 QQ，没有重发')
    else if(failed)emit('error','私聊已停止，请检查绑定、好友关系、小号在线状态和服务是否已开启')
    else emit('stopped','私聊已停止，QQ 和群聊保持原状')
  }
}
