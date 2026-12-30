import {savedAttachment} from './saved.mjs'
import {privateWriter,dailyModel,privateModel,solModel} from '../core/models.mjs'
import {planOutreach} from './outreach.mjs'
import {prepareMedia,renderReply,selectSticker} from './media.mjs'
import {canView,pictureParts,visualPrompt,declinePicture} from './picture.mjs'
import {stillRequest} from './modes.mjs'
import {faceText} from '../core/rounds.mjs'
import {recordOutcome} from '../core/metrics.mjs'
import {frameStudy,parseStudy} from '../memory/study-command.mjs'
import {openPrivate,mixedIntent} from './session.mjs'
import {firstTextAttempt,handoff,solTakeover} from '../spend/failover.mjs'
import {isExplicitModelRefusal,privateFailure} from '../spend/gateway.mjs'

const account=id=>typeof id==='string'&&/^[1-9]\d{4,11}$/.test(id)
const matches=(id,expected)=>id===expected||id===Number(expected)
const disconnect=new Set(['disable','disconnect','offline'])
const end=/^(?:小?[云雲]雀[,、:!。?~\s]*)?\/shadow\s+off[!。]?$/iu
const timeout=45_000

function messageId(id){
  if(Number.isSafeInteger(id))return id===0?null:String(id)
  if(typeof id==='string'&&/^-?[1-9]\d{0,15}$/.test(id)&&Number.isSafeInteger(Number(id)))return id
  return null
}

function fromPeer(frame,peer,bot){
  const sender=frame.sender
  return matches(frame.user_id,peer)&&!Object.hasOwn(frame,'group_id')&&frame.anonymous==null&&
    (frame.temp_source==null||frame.temp_source===-1)&&
    (!Object.hasOwn(frame,'target_id')||matches(frame.target_id,bot))&&
    (!Object.hasOwn(frame,'sender')||!!sender&&typeof sender==='object'&&!Array.isArray(sender)&&
      (!Object.hasOwn(sender,'user_id')||matches(sender.user_id,peer)))
}

// Candidate only. The host must verify the live friendship before opening a DB.
export function friendSource(frame,bot){
  if(!frame||!matches(frame.self_id,bot))return
  const id=frame.user_id,peer=Number.isSafeInteger(id)?String(id):id
  if(!account(peer)||peer===bot||!fromPeer(frame,peer,bot))return
  if(frame.post_type==='notice'&&['friend_recall','friend_delete'].includes(frame.notice_type))return peer
  if(frame.post_type==='message'&&frame.message_type==='private'&&frame.sub_type==='friend'&&
     messageId(frame.message_id)&&matches(frame.sender?.user_id,peer))return peer
}

// Never read raw_message, fallback strings, reply payloads or media URLs.
function plain(parts,max){
  if(!Array.isArray(parts)||!parts.length||parts.length>max||parts.some(p=>p?.type!=='text'))return
  let text=''
  for(const {data} of parts){
    if(typeof data?.text!=='string'||text.length+data.text.length>max)return
    text+=data.text
  }
  text=text.trim()
  if(text&&!/[\p{Cc}\p{Cf}\p{Cs}]/u.test(text))return text
}

// A control must already be the complete literal content of one segment.
// A contradictory fallback can veto it, never supply the command itself.
const record=(obj,...fields)=>obj&&Object.getPrototypeOf(obj)===Object.prototype&&
  fields.every(name=>Object.hasOwn(Object.getOwnPropertyDescriptor(obj,name)??{},'value'))
function directControl(frame,text,peer){
  const [part]=frame.message
  return record(frame,'self_id','user_id','sender','post_type','message_type','sub_type','time','message_id','message')&&
    record(frame.sender,'user_id')&&matches(frame.sender.user_id,peer)&&frame.message.length===1&&
    record(part,'type','data')&&part.type==='text'&&Object.keys(part).length===2&&
    record(part.data,'text')&&part.data.text===text&&Object.keys(part.data).length===1&&
    !Object.keys(frame).some(key=>/reply|quote|forward|history/i.test(key))&&
    (!Object.hasOwn(frame,'raw_message')||Object.getOwnPropertyDescriptor(frame,'raw_message').value===text)
}

// Read only structured peer text and allowlisted face IDs. Never inspect
// quote bodies, voice payloads, raw CQ strings or supplied face descriptions.
function conversation(frame,features){
  const parts=frame.message
  if(!Array.isArray(parts)||!parts.length||parts.length>260)return
  if(Object.keys(frame).some(k=>/forward|history/i.test(k)))return
  const segments=[],faces=[]
  let missing=Object.keys(frame).some(k=>/quote|reply/i.test(k))?'reply':undefined
  for(const part of parts){
    if(part?.type==='text')segments.push(part)
    else if(part?.type==='face'){
      const id=Object.getOwnPropertyDescriptor(part.data??{},'id')?.value
      faces.push(faceText(id))
    }else if(!missing&&(part?.type==='reply'||part?.type==='record'))missing=part.type
    else return
  }
  const body=plain(segments,260)
  if(segments.length&&!body)return
  const intent=body&&mixedIntent(body,features)
  if(body){
    if(!intent||parseStudy(body))return
    if(intent==='stop')return !missing&&segments.length===1?{text:body}:undefined
  }
  const emoji=faces.filter(Boolean).join('')
  if(intent==='reaction'){
    const line=body+' '+emoji
    if(!missing&&emoji&&line.length<=260&&mixedIntent(line,features)==='chat')return {text:line}
    return
  }
  if(missing==='record'&&body&&!/语音|听|说了什么|这条|这段|刚才/u.test(body))
    return {text:body,unseen:true}
  if(missing)return {text:body||emoji,missing}
  if(!body&&!emoji)return
  const text=[body,emoji||(faces.length?'（表情）':'')].filter(Boolean).join(' ')
  if(text.length<=260)return {text:text.trim()}
  if(body)return {text:body}
}

function unavailablePicture({kind,caption},features){
  if(!caption)return {missing:kind}
  if(mixedIntent(caption,features)!=='chat'||parseStudy(caption)||declinePicture(caption))return
  if(/这张图|图片|视频|画面|照片|看看|这是什么/u.test(caption))return {text:caption,missing:kind}
  return {text:caption,unseen:true}
}

function safeNotice(text){
  if(typeof text!=='string'||!text.trim()||text.length>180)return false
  const line=text.normalize('NFKC')
  return !/[\p{C}\p{Zl}\p{Zp}@<>\[\]]|https?:|www\.|群友\d|令牌|密钥|密码|验证码|bearer|sk-|\/(?:memory|shadow|group)/iu.test(line)&&
    !/\p{Nd}{5}/u.test(line.replace(/[\s()_.+-]/gu,''))
}

// The host authenticates one approved account pair and provides a dedicated
// private database. Neither the model nor an incoming frame chooses a route.
export function createDirect({bot,peer,friend=false,connectedAt,path,signal,authorize,gateway,publish,hostVerifiesIO=false,stop,groupCommand,research,now=Date.now,clock,onChange,features,readMedia,library,wait,debounce=null,render=renderReply,decode=prepareMedia,pictures=()=>false}){
  if(!account(bot)||!account(peer)||bot===peer||!signal||signal.aborted||
     [authorize,gateway?.complete,publish,stop,now].some(fn=>typeof fn!=='function'))throw Error('direct settings')
  const origin='P:'+peer,opened=now(),start=friend?connectedAt:opened
  if(friend){
    if(!Number.isSafeInteger(start)||start>now())throw Error('connection')
    features={images:features?.images===true}
    library=groupCommand=undefined
  }
  // A turn may overlap its own local checks with human pacing. Never
  // reuse a check for another message, a different phase or media access.
  // Desktop media and send are guarded inside the host, before reading
  // bytes or committing to QQ. This is not a caller-controlled feature.
  const guarded=hostVerifiesIO===true
  const checking=new WeakMap()
  const seen=new Map()
  const receipts=new Set()
  const pendingRecalls=new Set()
  let closed=false,heartbeat=null,beatTime=-1,newest=-1,received=0,calls=0,sent=0,serial=0
  const bound=features!==undefined
  const enabled=features??{}
  const preferSol=bound&&Object.hasOwn(enabled,'sol')&&enabled.sol===true
  const backup=bound&&Object.hasOwn(enabled,'textBackup')&&enabled.textBackup===true
  const allowSol=preferSol||backup
  const writer=bound&&gateway.writer===privateWriter.id?privateWriter.id:undefined
  let missedAt=-Infinity
  let attempted=0,failed=0,model=writer??(preferSol?solModel.id:dailyModel.id),outreach
  const modelLabel=()=>model===privateWriter.id?'Qwen':model===privateModel.id?'Grok':model===solModel.id?'Sol':'Astra'
  let timer,reason='等待专用账号在线',memory=false,stopped=false
  const room=openPrivate({writer,tools:gateway.tools,...(friend?{friendPeer:peer}:{adminPeer:peer}),path,library,clock,now,complete,send,onReceipt:()=>{sent++},onUncertain:()=>finish(),bound,features:enabled,
    // A speculative check that finishes during coalescing cannot be reused.
    // On desktop authorize only the settled input, immediately before cloud I/O.
    studyGrant:permitted,research,wait,debounce:bound?debounce:0,beginCheck:guarded?undefined:beginCheck,
    render,prepare,pictures,pick:selectSticker,plan:planOutreach})
  room.approve(peer)
  signal.addEventListener('abort',close,{once:true})
  schedule()
  if(enabled.proactive){
    outreach=setInterval(async()=>{
      try{
        if(!ready()||!room.status(peer).memory)return
        const before=sent,turn=serial
        const confirmed=await room.offer(peer)
        if(!closed&&sent!==before){
          if(confirmed&&turn===serial)reason='已收到好友私聊发送回执'
          onChange?.()
        }
      }catch{finish()}
    },60_000)
    outreach.unref?.()
  }

  function close(){
    if(closed)return
    closed=true
    clearTimeout(timer)
    clearInterval(outreach)
    seen.clear()
    receipts.clear()
    pendingRecalls.clear()
    signal.removeEventListener('abort',close)
    room.close()
    reason='已停止私聊'
  }
  function finish(failed=true,cause){
    if(closed)return false
    close()
    if(failed)reason='私聊通道异常，已停止且不会重发'
    stop(failed,cause)
    return false
  }
  function schedule(elapsed=0){
    clearTimeout(timer)
    timer=setTimeout(()=>finish(true,'timeout'),timeout-elapsed)
    timer.unref?.()
  }
  function alive(){
    if(closed||signal.aborted)return false
    const time=now(),last=heartbeat??opened
    if(!Number.isSafeInteger(time)||time<last)return finish()
    if(time-last>=timeout)return finish(true,'timeout')
    return true
  }
  function ready(){
    return alive()&&heartbeat!==null
  }
  function snapshot(){
    if(ready()){
      const state=room.status(peer)
      if(state.state!=='approved')finish()
      else({memory,stopped}=state)
    }
    return {ready:!closed&&heartbeat!==null,received,calls,sent,stopped,memory,reason,model}
  }
  async function permitted(valid){
    if(!ready()||!valid())return false
    try{
      if(await authorize(valid)!==true)return valid()?finish():false
      return ready()&&valid()
    }catch{return finish()}
  }
  function beginCheck(turn,phase){
    if(!turn())return
    const entry={phase,finished:false}
    entry.pending=permitted(turn).then(ok=>{
      entry.finished=true
      return {ok,at:now()}
    })
    checking.set(turn,entry)
  }
  async function checked(turn,phase,current){
    const entry=checking.get(turn)
    checking.delete(turn)
    if(!entry)return permitted(current)
    if(entry.phase!==phase||!current())return false
    // A check completed before coalescing ended cannot authorize cloud
    // disclosure. Only overlap a verification still in flight at this gate.
    if(phase==='model'&&entry.finished)return permitted(current)
    const result=await entry.pending
    if(!result.ok||!current())return false
    const age=now()-result.at
    return age>=0&&age<=1000?true:permitted(current)
  }
  async function prepare(kind,source,abort,valid,part,options){
    const current=()=>!abort.aborted&&valid()&&ready()
    if(!canView(enabled,kind)||!readMedia||!current())return
    if(!guarded&&!await permitted(current))return
    const media=await readMedia(kind,source,current,part)
    if(!current()||!media)return
    return decode(kind,media,abort,options)
  }
  async function complete(request,abort,valid,{ordinaryText=false,onIssue,second=false}={}){
    const grok=enabled.grok&&request.format==='chat'&&request.body.model===privateModel.id
    const sol=allowSol&&request.format==='responses'&&request.body.model===solModel.id&&typeof request.body.input==='string'
    const character=!!writer&&ordinaryText&&!second&&request.format==='responses'&&request.body.model===writer&&typeof request.body.input==='string'
    if(!grok&&!sol&&!character&&(request.format!=='responses'||request.body.model!==dailyModel.id))return finish()
    if(!grok&&Array.isArray(request.body.input)&&
      !enabled.media&&(!enabled.images||request.body.input[0]?.content?.length!==2&&
      !(stillRequest(request)&&pictures()===true)))return finish()
    // A clock jump or a withdrawal in another window can invalidate the
    // turn without aborting the request while the gateway prepares it.
    const current=()=>!abort.aborted&&ready()&&valid()
    if(!await checked(valid,'model',current)||!current())return
    const turn=serial
    model=request.body.model
    if(second)failed=0
    reason=grok?'Grok 正在回应本条私聊':character?'Qwen 正在写回复':modelLabel()+(second?' 正在接手本条私聊':' 正在判断是否回应')
    onChange?.()
    if(!current())return
    attempted=turn
    calls++
    const text=ordinaryText&&!grok&&typeof request.body.input==='string'
    const transport=grok&&onIssue?{submitted:false}:undefined
    const timedOut=()=>{
      if(turn!==serial||!valid())return
      failed=turn
      if((text||transport?.submitted)&&ready())onIssue?.('timeout')
    }
    abort.addEventListener('abort',timedOut,{once:true})
    try{
      const response=backup&&text&&!second?
        await firstTextAttempt(gateway,request,abort,current,character?6_000:15_000):
        await gateway.complete(request,abort,current,transport)
      // A newer caption can inherit this upload. Its asset guard survives
      // revision, while ordinary drafts still use their own abort signal.
      if(!current())return
      if(response===handoff&&backup&&text&&!second){
        recordOutcome('handoff')
        abort.removeEventListener('abort',timedOut)
        const other=sol?dailyModel.id:solModel.id
        const next=character?solTakeover(request):{...request,body:{...request.body,model:other}}
        return complete(next,abort,valid,{ordinaryText:true,onIssue,second:true})
      }
      if(text&&isExplicitModelRefusal(response)){
        onIssue?.('refused')
        return
      }
      return response
    }catch(error){
      if(!abort.aborted&&turn===serial){
        failed=turn
        if(current()){
          const issue=privateFailure(error)
          if(issue)onIssue?.(issue)
        }
      }
    }finally{abort.removeEventListener('abort',timedOut)}
  }
  async function send(route,packet,current,attachment,alongside,second){
    const valid=()=>ready()&&current()
    if(route!==origin)return finish()
    if(!guarded&&!await checked(current,'send',valid))return
    if(!valid())return
    try{
      if(attachment&&!((attachment.format==='png'||savedAttachment(attachment))&&enabled.stickers||attachment.format==='wav'&&enabled.voice))return finish()
      const receipt=await publish(packet.text,valid,attachment,alongside,second)
      if(closed)return
      if(!receipt||Object.getPrototypeOf(receipt)!==Object.prototype)return finish()
      const keys=Reflect.ownKeys(receipt)
      if(keys.length===1&&keys[0]==='cancelled'&&receipt.cancelled===true&&!valid())return
      const id=Object.getOwnPropertyDescriptor(receipt,'messageId')?.value
      if(keys.length!==2||Object.getOwnPropertyDescriptor(receipt,'ok')?.value!==true||
        typeof id!=='string'||!messageId(id))return finish()
      // Keep only the exact numeric IDs for this connection. The database's
      // short replay window can expire during a long-running chat.
      if(receipts.has(Number(id)))return finish()
      receipts.add(Number(id))
      return {ok:true,id}
    }catch{return finish()}
  }
  // Serialize only the checks and local mutations. An acknowledgement
  // waiting its turn in the outbox must never delay an emergency stop.
  let controls=Promise.resolve()
  function manage(action,target,source,current){
    const applied=controls.then(async()=>{
      if(!await permitted(current)||!ready()||!current())return
      try{
        const notice=groupCommand(action,target,source)
        if(safeNotice(notice))return notice
      }catch{return '群管理暂时不可用，请在本机核对状态'}
    })
    controls=applied.catch(()=>{})
    return applied
  }
  function dispatch(event,control,lesson){
    const turn=++serial
    void room.handle({origin,actor:peer,...event},control,lesson).then(result=>{
      if(closed)return
      if(turn===serial){
        reason=result.sent?(result.notice??'已收到好友私聊发送回执'):event.recall?'已清除撤回来源':
          result.outcome==='timeout'?modelLabel()+' 本轮超时，未发送':
          turn===failed?modelLabel()+(bound?' 调用失败，未发送':' 调用失败或预算不足，未发送'):
          result.outcome==='invalid'?modelLabel()+' 输出格式异常，未发送':
          result.outcome==='blocked'?'未通过本机检查，未发送':
          result.outcome==='unanswered'?'等待补充超时，本轮未答':
          result.decision==='wait'?'等待对方补充':
          turn===attempted?modelLabel()+' 选择不回应':event.media?'没能读取这条媒体，未发送':'本机已处理，未发消息'
      }
      onChange?.()
    }).catch(()=>finish())
  }
  function accept(frame,verifiedAt){
    try{
      if(!alive()||!frame||typeof frame!=='object')return
      const {post_type:post,meta_event_type:meta,sub_type:sub,status,time}=frame
      const beat=post==='meta_event'&&meta==='heartbeat'
      const recall=post==='notice'&&frame.notice_type==='friend_recall'
      if(((beat||recall||post==='message'||Object.hasOwn(frame,'self_id'))&&!matches(frame.self_id,bot))||
         status?.online===false||status?.good===false||
         disconnect.has(post)||disconnect.has(sub)||disconnect.has(meta)){finish();return}
      const ms=now()
      // A new friend may have joined between two heartbeats. Preserve the
      // original arrival time, including its remaining liveness window.
      const at=friend&&beat&&heartbeat===null&&Number.isSafeInteger(verifiedAt)?verifiedAt:ms
      const fresh=at<=ms&&ms-at<timeout&&Number.isSafeInteger(time)&&time>=Math.floor(start/1000)&&
        Math.abs(time-Math.floor(at/1000))<=15
      if(beat){
        if(!fresh||status?.online!==true||status?.good!==true){finish();return}
        if(time<=beatTime)return
        beatTime=time
        if(heartbeat===null)reason='仅处理已批准好友的普通私聊'
        heartbeat=at
        schedule(ms-at)
        // Apply withdrawals before a replay can enter the new session.
        for(const source of pendingRecalls){
          seen.set(source,ms)
          dispatch({source,recall:true})
        }
        pendingRecalls.clear()
        onChange?.()
        return
      }
      if(!recall&&(heartbeat===null||post!=='message'||frame.message_type!=='private'||sub!=='friend'))return
      if(!fromPeer(frame,peer,bot))return
      const source=messageId(frame.message_id)
      if(heartbeat===null){
        // No message body or persistent state until the first valid heartbeat.
        if(source)pendingRecalls.add(source)
        if(pendingRecalls.size>1000)finish()
        return
      }
      if(!source){room.cancel(peer);room.disarm(peer);return}
      if(recall){
        recordOutcome('withdrawn')
        missedAt=-Infinity
        dispatch({source,recall:true})
        return
      }
      if(!Number.isSafeInteger(time)||time<0||time>Math.floor(ms/1000)+15||seen.has(source))return
      for(const [id,at] of seen){
        if(ms-at<120_000)break
        seen.delete(id)
      }
      if(seen.size>=1000){finish();return}
      seen.set(source,ms)
      const late=!fresh||time<newest
      const lesson=bound&&!friend&&!late?frameStudy(frame,bot):undefined
      if(lesson&&(lesson.kind!=='video'||room.pendingStudy())){
        newest=time
        received++
        missedAt=-Infinity
        dispatch({source,text:'学习',ms},undefined,lesson)
        return
      }
      if(!late)room.clearStudyLink()
      const embedded=Object.keys(frame).some(k=>/reply|quote|forward|history/i.test(k))
      if(!bound&&embedded)return
      const picture=bound&&!embedded&&Array.isArray(frame.message)&&frame.message.some(p=>p?.type==='image'||p?.type==='video')?
        pictureParts(frame.message,canView(enabled,'image')&&pictures()===true):undefined
      const media=picture&&canView(enabled,picture.kind)?picture.kind:undefined
      const single=!embedded&&Array.isArray(frame.message)&&frame.message.length===1&&frame.message[0]?.type==='text'
      const chat=!media&&!single&&bound?(picture?unavailablePicture(picture,enabled):conversation(frame,enabled)):undefined
      const text=media?picture.caption||visualPrompt(media):single?plain(frame.message,bound?260:180):
        bound?chat?.text:plain(frame.message,180)
      if(chat?.missing){
        if(late)return
        newest=time
        received++
        missedAt=picture?ms:-Infinity
        dispatch({source,text,missing:chat.missing,ms})
        return
      }
      if(!text||!bound&&!single&&mixedIntent(text,enabled)!=='chat'){
        if(!late){
          missedAt=picture?ms:-Infinity
          if(picture)room.unseenPicture(peer)
          else if(!bound)room.cancel(peer)
          else if(Array.isArray(frame.message)&&frame.message.some(p=>p?.type==='image'||p?.type==='video'))
            room.unseenPicture(peer)
          room.disarm(peer)
        }
        return
      }
      const unseen=!late&&!media&&(chat?.unseen||ms>=missedAt&&ms-missedAt<15_000)
      if(!late)missedAt=-Infinity
      if(!late){
        newest=time
        received++
        if(single&&end.test(text.normalize('NFKC'))){if(!friend)finish(false);return}
      }
      const control=!late&&!media&&(text.startsWith('/group')||text.startsWith('/friend'))&&typeof groupCommand==='function'&&
        directControl(frame,text,peer)?manage:undefined
      dispatch({source,text,media,late,...(picture?.count?{count:picture.count}:{}),
        ...(unseen?{unseen}:{}),ms:late?Math.min(time*1000,ms):ms},control)
    }catch{finish()}
  }
  return {accept,snapshot,close,counters:()=>({received,calls,sent})}
}
