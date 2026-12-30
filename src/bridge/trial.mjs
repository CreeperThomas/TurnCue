import {declinePicture as declineMedia} from '../private/picture.mjs'
import {intent,serverAnswer,withEvidence,finishEvidence} from '../spend/search.mjs'
import {afterReceipt,stickerPlan,renderSticker,matchesFace} from '../private/chat-stickers.mjs'
import {savedId} from '../private/saved.mjs'
import {nextRest,styleFor} from '../shadow/expressive.mjs'
import {breaksCharacter,phrasing} from '../shadow/voice.mjs'
import {quiet} from '../memory/member.mjs'
import {frameStudy} from '../memory/study-command.mjs'
import {lessons} from '../memory/lessons.mjs'
import {groupMemoryControl} from '../memory/group.mjs'
import {prepareMedia,renderReply,selectSticker,selectStickerFromReply} from '../private/media.mjs'
import {attachFrames,combinePictures,observePictures,deliveryMode,intimate,stickerDraft} from '../private/modes.mjs'
import {groupPictures,readPictures} from './group-pictures.mjs'
import {createObserver,standaloneMedia} from './observer.mjs'
import {conversation,deferredSafe} from '../shadow/conversation.mjs'
import {judge} from '../shadow/judge.mjs'
import {groupPause} from '../shadow/preview.mjs'
import {promptAttack} from '../shadow/prompt-guard.mjs'
import {needsCare} from '../shadow/line-gate.mjs'
import {groupBoundary} from '../shadow/group-boundary.mjs'
import {compose,groupApology} from '../shadow/compose.mjs'
import {dailyModel,groupWriter} from '../core/models.mjs'
import {firstTextAttempt,handoff,solTakeover} from '../spend/failover.mjs'
import {isBudgetFailure} from '../spend/gateway.mjs'
import {MIN_REPLY_MS} from '../core/turn.mjs'
import {recordOutcome,delivered} from '../core/metrics.mjs'
import {outbox} from '../core/outbox.mjs'
import {setTimeout as delay} from 'node:timers/promises'

export function trialOptions(input){
  if(!input||typeof input!=='object'||Array.isArray(input))throw Error('trial settings')
  const flags={}
  for(const key of ['continuous','natural','media','stickers']){
    if(!Object.hasOwn(input,key))continue
    if(input.policy!=='reply'||input[key]!==true)throw Error('trial settings')
    flags[key]=true
  }
  if((flags.media||flags.stickers)&&!flags.natural)throw Error('trial settings')
  const {mode,confirmed,cloud,policy,publish}=input
  const expected=['mode','confirmed','cloud','policy','publish',...Object.keys(flags)]
  if(Object.keys(input).length!==expected.length||expected.some(k=>!Object.hasOwn(input,k))||
    mode!=='trial'||!['preview','reply','local'].includes(policy)||confirmed!==true||
    cloud!==(policy!=='local')||publish!==(policy==='reply'))throw Error('trial settings')
  return {confirmed,cloud,policy,publish,...flags}
}

export const arrivalLine='大家好呀，我是云雀～（探头'
const idle={decision:'idle',reason:'等下一条消息',draft:''}
function sensitive(text){
  const line=text.normalize('NFKC').replace(/\s/gu,'')
  return /未成年|开房|\/grok/iu.test(line)||intimate.test(line)
}
// Restrictive controls get through even when an older frame arrives late.
const restrict=/^\/memory\s+(?:stop|off|forget|pause|unlink|unshare|clear|remove|group\s+off|banter\s+off)(?:\s|$)/u
// Withdrawals also work without an @. Resuming requires a real mention.
const leavesTrial=text=>typeof text==='string'&&
  /^(?:小?[云雲]雀[,、:!。?~\s]*)?(?:请|麻烦)?(?:帮我|让我|给我)?退出试聊[!。~?\s]*$/u.test(text.normalize('NFKC').replace(/\s/gu,''))
export function withdrawal(text,at){
  if(typeof text!=='string'||text.length>180)return false
  const control=groupMemoryControl(text.trim(),at)
  return leavesTrial(text)||/^\/(?:memory (?:stop|forget|off|pause)|shadow off)$/.test(control)
}
// The exact control may follow a vocative. Embedded examples are neither
// executable settings nor chat input, including full-width slash variants.
function controlLine(text){
  const normalized=text.normalize('NFKC').trim()
  if(/\/groups?/i.test(normalized.replace(/\s/gu,'')))return null
  const bare=normalized.replace(/^(?:小?云雀|雲雀)[,、:!。?~\s]*/u,'')
  if(/^\/(?:memory|shadow)(?:\s|$)/i.test(bare))
    return bare.replace(/^\/(memory|shadow)/i,s=>s.toLowerCase()).replace(/\s+/gu,' ')
  if(/\/(?:memory|shadow)/i.test(normalized.replace(/\s/gu,'')))return null
  return text
}
const safeLine=text=>!/[【\[<>]|\p{Cc}|\p{Cf}/u.test(text)&&!sensitive(text)&&!promptAttack(text)
const short=(reason,decision='skip')=>({decision,reason,draft:''})

// The trusted source never crosses into the prompt, presentation, or a destination chosen by the model.
export function createTrial({options,bot,group,members,gateway,allowGroupSol=false,library,authorize,publish,stop,
  hostVerifiesIO=false,admission,arrival,onboarding,limits,verifyQuote,verifyOwner,research,scopeEpoch=()=>1,
  pictures=()=>false,contextual=pictures,readMedia,decode=prepareMedia,render=renderReply,now=Date.now,mono=()=>performance.now(),pause=delay,signal,clock}){
  // Only the desktop adapters can supply this dependency. Their media and
  // two-phase send RPCs revalidate the account and roster inside the host.
  // A check for a model request is always separate and never cached.
  const guarded=hostVerifiesIO===true
  const {policy,continuous=false,natural=false,media=false,stickers=false}=trialOptions(options)
  if(admission&&(!natural||!continuous||media||policy!=='reply'))throw Error('scope')
  const permitPictures=()=>natural&&(media||!!admission&&now()>=(admission.returnUntil??0))&&pictures()===true
  const gallery=groupPictures({extra:!!admission,permitted:permitPictures,contextual,now})
  const pick=admission?(text,recent)=>selectSticker(text,recent,{catalogOnly:true}):selectSticker
  let enabled=scopeEpoch()
  const take=(kind,actor)=>{
    if(!limits||limits.take(kind,group,actor)===true)return true
    recordOutcome('rate')
    return false
  }
  const chat=natural?conversation():null
  const manual=admission?onboarding?.manual:undefined
  // Session aliases only. These timers neither change grants nor teach a
  // personality trait. A reconnect cannot extend a prepared quiet return.
  const cooling=new Map()
  let listenUntil=admission?.returnUntil??0
  let evaluated=0,committed=false,deferred=[],arrivalChecked=false
  let reaction,turnNumber=0,quietUntil=0,rest=0
  const plans=new WeakMap()
  // Keep only numeric delivery IDs, never message text. A reused receipt
  // cannot confirm a second delivery even after the quote window expires.
  const receipts=new Set()
  const membership=new Map()
  const checking=new Map()
  // Keep cancellation and sequencing per plan. All delivery still goes
  // through the one room outbox, including local replies and introductions.
  const jobs=new Map()
  function discardObsolete(){
    for(const [plan,task] of jobs)if(!chat.active(plan)){
      if(!plan.waiting&&!plan.delivered)recordOutcome('revised')
      task.abort.abort()
      jobs.delete(plan)
    }
  }
  const substantial=plan=>!plan.light&&plan.kind!=='join'
  function aheadOf(plan){
    const waiting=[]
    for(const [other,task] of jobs){
      if(other===plan&&!plan.light)break
      if(substantial(other)&&!other.waiting&&(plan.light||other.who===plan.who))waiting.push(task.done)
    }
    return waiting
  }
  let inFlight=0
  const pendingStops=[]
  const replyLimit=continuous?Infinity:3
  const origin='G:'+group
  const course=natural&&continuous&&policy==='reply'&&verifyOwner&&members.study?
    lessons(members.study,{now,research,wait:pause}):null
  const studying=new Map()
  function stopLessons(){
    for(const task of studying.values())task.abort()
    studying.clear()
    course?.reset()
  }
  let generation=0,latest=idle,job=null,sent=0,closed=false,rows=[],last=-Infinity
  let updated=mono(),lastSend=-Infinity,working=false
  const lifetime=continuous?Infinity:600_000
  const expires=updated+lifetime,wallExpires=now()+lifetime
  function set(state){latest=state;updated=mono()}
  function cancel(){
    generation++
    for(const task of jobs.values())task.abort.abort()
    jobs.clear()
    job?.abort()
    job=null
  }
  function syncScope(){
    gallery.prune()
    const next=scopeEpoch()
    if(next!==enabled){
      gallery.forget()
      stopLessons()
      enabled=next
      checking.clear()
      cooling.clear();listenUntil=0;pendingStops.length=0;membership.clear()
      cancel();rows=[];deferred=[];chat?.reset();reaction=undefined;receipts.clear()
      set(next?idle:short('管理员已暂停本群'))
    }
    return enabled
  }
  function close(){
    gallery.forget()
    stopLessons()
    checking.clear()
    cooling.clear()
    closed=true;cancel();rows=[];latest=idle;chat?.reset();deferred=[];reaction=undefined;receipts.clear()
    membership.clear();pendingStops.length=0
  }
  signal.addEventListener('abort',close,{once:true})
  const expire=()=>closed||signal.aborted||mono()>=expires||now()>=wallExpires
  function fatal(){if(!closed){close();stop(true)}}
  manual?.onTakeover(()=>{
    if(!expire()){
      recordOutcome('manual')
      stopLessons()
      clear('小号正在手动回复，先让对方聊',undefined,undefined,true)
      reaction=undefined
      rest=0
    }
  })
  async function yieldToOperator(received,valid){
    const free=await manual.guard(received)
    if(!valid())return true
    if(!free)clear('等待确认手动发言状态，跳过这一轮')
    return !free
  }
  const queue=outbox(async(route,packet,valid)=>{
    if(route!==origin||policy!=='reply'||!packet.text)throw Error('blocked')
    if(sent>=replyLimit)return set(short('已达到本次发送上限'))
    if(!valid())return
    working=true
    try{
      const task=plans.get(valid)
      const check=await task.preflight
      if(!valid())return
      const age=check?mono()-check.at:Infinity
      if(check&&!check.ok)throw Error('scope')
      if(!guarded&&(age<0||age>MIN_REPLY_MS)&&await authorize()!==true)throw Error('scope')
      if(!valid())return
      const {plan,actor,source,attachment,sticker,alongside,second}=task
      if(task.intro){
        if(!admission||!arrival||packet.text!==arrivalLine||actor!==bot||
           attachment!==undefined||alongside!==undefined||second!==undefined)throw Error('scope')
      }else if(attachment&&(!stickers||!sticker||!matchesFace(attachment,sticker)))throw Error('scope')
      if(manual&&await yieldToOperator(task.received,valid))return
      if(!valid())return
      if(plan?.light&&aheadOf(plan).length){task.yielded=true;return}
      if(!take('send',actor)){
        // Several new rooms share the bot's quota. Only an unclaimed greeting
        // may try again on a later heartbeat, within the original grant window.
        if(task.intro)arrivalChecked=false
        set(short('群发送过于频繁，本条跳过'));return
      }
      // Consume the one-shot grant before a send can reach the host. Never
      // restore it on failure: an interrupted exchange can have reached QQ.
      if(task.intro&&arrival.claim()!==true)return
      task.quip?.attempt()
      const result=await publish(packet.text,valid,()=>{committed=natural},attachment,alongside,second)
      if(natural){
        const keys=result&&Object.getPrototypeOf(result)===Object.prototype?Reflect.ownKeys(result):[]
        if(manual&&!committed&&keys.length===1&&keys[0]==='handoff'&&
           Object.getOwnPropertyDescriptor(result,'handoff')?.value===true){
          if(!expire()){
            recordOutcome('manual')
            clear('小号可能正在手动回复，跳过这一轮')
            reaction=undefined;rest=0
            void manual.refresh()
          }
          return
        }
        if(keys.length===1&&keys[0]==='cancelled'&&result.cancelled===true&&!valid())return
        if(keys.length!==2||!keys.includes('ok')||!keys.includes('messageId')||
           keys.some(k=>!Object.hasOwn(Object.getOwnPropertyDescriptor(result,k),'value')))throw Error('uncertain')
        const id=result?.messageId
        if(result?.ok!==true||typeof id!=='string'||!/^[-]?[1-9]\d{0,15}$/.test(id)||
           !Number.isSafeInteger(Number(id))||receipts.has(Number(id)))throw Error('uncertain')
        receipts.add(Number(id))
        manual?.automated(id)
        if(!expire()&&!observer.wasRecalled(id)){
          for(const stop of pendingStops)if(stop.reply===id)cool(stop)
        }
        rest=nextRest(rest,sticker&&!alongside?'':packet.text)
        task.quip?.confirm(now())
        if(!observer.wasRecalled(id))task.lesson?.confirm?.()
      }else if(result!==true)throw Error('uncertain')
      sent++;lastSend=mono();task.sent=true
      if(plan?.detached)recordOutcome('sentAfterMedia')
      if(plan&&plan.kind!=='join')delivered(task.kind,plan.first,task.receivedAt,now())
      // The authenticated destination and the inbound source are never model fields.
      // A committed send can still lose its eligibility while awaiting the receipt.
      if(valid()&&(!natural||!observer.wasRecalled(result.messageId))){
        const stamp=now()
        if(task.intro){
          chat.introduced(packet.text,result.messageId,stamp)
          return
        }
        reaction=afterReceipt(reaction,task,mono(),actor)
        const line=task.enhanced?'（已回应图片）':packet.text
        if(!task.local&&(!natural||chat.confirmed(plan,line,result.messageId,stamp))){
          if(natural)gallery.confirmed(plan,result.messageId,stamp)
          const accepted={origin,actor,source,now:stamp,kind:plan?.kind??'direct'}
          members.confirm?.(accepted)
          if(task.reference?.learnable&&gateway.tools.capable('learn')&&members.canLearn?.(origin,actor,stamp)){
            try{members.study.knowledge.save(origin,actor,source,task.reference,stamp)}catch{}
          }
          if(natural)members.reviewed?.({...accepted,picture:!!attachment,used:!!task.gloss,uncertain:task.uncertain})
        }
      }
    }catch{
      // Once dispatch has started an ambiguous receipt must end the session
      // even if the triggering message was revoked while the call was in flight.
      fatal()
    }finally{
      working=false;committed=false
      pendingStops.length=0
      if(deferred.length&&!expire())syncScope()
      for(const [turn,source,received,quoteAt] of deferred.splice(0)){
        if(!expire()&&now()-received<45000)onTurn({...turn,ms:now()},source,received,quoteAt)
      }
    }
  },clock)
  function interruptDeferred(who,attachment=false){
    // A switch of addressee cancels that speaker's own questions. For
    // bystanders retain only explicit calls, never guesses about the floor.
    // deferredSafe already excluded third-person reports about 云雀.
    if(deferred.length)deferred=who?deferred.filter(([turn,source])=>
      turn.who===who?attachment:(turn.at||source.reply||/[云雲]雀/u.test(turn.text))):[]
  }
  function clear(reason,who,ms,handoff=false,keepPictures=false){
    if(!keepPictures)gallery.forget(who)
    if(!handoff){
      if(who)checking.delete(who)
      else checking.clear()
    }
    interruptDeferred(who)
    if(chat){
      const idle=chat.interrupt(who,ms)
      discardObsolete()
      if(!idle)return
    }else cancel()
    rows=[];set(short(reason))
  }
  function pauseMember(who,reason='尊重停聊选择'){
    gallery.forget(who)
    checking.delete(who)
    // A local preference does not take the floor or discard another member's
    // buffered message. Cancel drafts derived from the withdrawn context.
    deferred=deferred.filter(([turn])=>turn.who!==who)
    const affected=chat?chat.interrupt(who):
      policy==='reply'?rows.at(-1)?.who===who:rows.some(row=>row.who===who)
    rows=rows.filter(row=>row.who!==who)
    discardObsolete()
    if(affected){if(!chat)cancel();set(short(reason))}
  }
  function cool({who,actor,received,signal}){
    cooling.set(who,Math.max(cooling.get(who)??0,received+(signal==='stop'?600000:120000)))
    listenUntil=Math.max(listenUntil,received+120000)
    if(reaction?.actor===actor)reaction=undefined
    deferred=deferred.filter(([turn])=>turn.who!==who)
  }
  function backOff(view,source,received,signal){
    const {who,ms,text}=view
    // An unrelated complaint can end a speculative join, but must not
    // silence a named participant or turn a stranger's quote into a grant.
    const directed=view.at||chat.addressed(view,source.reply)||
      (source.reply?manual?.owns(source.reply,received):/^小?[云雲]雀/u.test(text))
    // An @ can narrow contact immediately. Otherwise match the in-flight
    // receipt, or verify an older reference locally before applying the stop.
    const stop={who,actor:source.actor,received,signal,reply:source.reply}
    if(directed)cool(stop)
    else if(committed&&source.reply&&pendingStops.length<20)pendingStops.push(stop)
    clear('这句先收住，留给群友聊',who,ms)
    if(!directed&&!committed&&source.reply&&!source.late)checkQuote(view,source,received,stop)
  }
  // On this connection only, a delayed explicit stop may still narrow
  // permissions. Never recover a late opt-in, deletion, quote, or media.
  const localControl=turn=>admission&&leavesTrial(turn.text)?'退出试聊':controlLine(groupMemoryControl(turn.text,turn.at))
  const lateStop=turn=>{
    if(turn.otherAt||turn.blocked)return false
    const text=localControl(turn)
    return !!text&&(text==='/memory stop'||groupPause(text)||quiet.test(text)||
      !!admission&&withdrawal(turn.text,turn.at))
  }
  const observer=createObserver({lateStop,earlyStop:!!admission,mode:'shadow',consent:true,bot,group,continuous,natural,media,pictures:permitPictures},now,
    ()=>clear('无效的消息来源'),onTurn)
  function introduce(){
    arrivalChecked=true
    const permission=syncScope()
    if(!permission||arrival.pending()!==true)return
    const began=mono(),received=now()
    // No inbound speaker owns the introduction. Ordinary turns can queue
    // behind it without cancelling it or borrowing another member's history.
    const valid=()=>!expire()&&received>=listenUntil&&scopeEpoch()===permission&&mono()-began<45000&&
      now()-received<45000&&observer.snapshot().ready
    plans.set(valid,{intro:true,local:true,actor:bot,received})
    void queue(origin,'['+origin+']\n'+arrivalLine,valid).catch(fatal)
  }
  const recalled=id=>observer.wasRecalled(id)||members.wasRecalled?.(origin,id)===true
  // A missing short-term receipt is not evidence of authorship. Resolve only
  // this ID in this room. Keep the current question local until confirmed.
  function checkQuote(view,source,received,stop){
    if(!natural||policy!=='reply'||!verifyQuote||inFlight>=8||source.reply===source.source||
       recalled(source.reply))return
    const {who}=view
    const token={stop,extra:[]},permission=enabled,started=mono()
    const valid=()=>checking.get(who)===token&&!expire()&&!!permission&&scopeEpoch()===permission&&
      now()>=received&&now()-received<45000&&!membership.get(source.actor)?.left&&
      (!admission||admission.allowed(source.actor))&&!recalled(source.reply)&&!recalled(source.source)
    checking.set(who,token)
    inFlight++
    async function resolve(){
      let ok=false
      try{ok=await verifyQuote(source.reply,valid)}catch{return}
      if(ok!==true||!valid())return
      if(stop)return cool(stop)
      let readyAt=received
      if(manual){
        if(!await manual.refresh()||!valid())return
        readyAt=manual.replyAt(received)
        if(!Number.isSafeInteger(readyAt))return
        if(readyAt>now())await pause(readyAt-now(),null,{signal})
        if(!valid()||!await manual.guard(readyAt)||!valid())return
      }
      if(!valid()||!observer.snapshot().ready)return
      checking.delete(who)
      onTurn({...view,ms:now()},source,received,readyAt,readyAt===received?mono()-started:0)
      for(const [extra,ref,at,started] of token.extra){
        if(expire()||scopeEpoch()!==permission||recalled(ref.source)||!committed&&!chat.addressed({...extra,ms:now()}))break
        onTurn({...extra,ms:now()},{...ref,following:source.reply},at,undefined,mono()-started)
      }
    }
    void resolve().catch(()=>{if(!expire())fatal()}).finally(()=>{
      inFlight--
      if(checking.get(who)===token)checking.delete(who)
    })
  }
  function learn(source,received,permission){
    const {actor,lesson,source:id}=source
    const previous=studying.get(actor)
    if(!previous&&studying.size>=4)return
    const ctrl=new AbortController()
    const active=AbortSignal.any([ctrl.signal,signal])
    const valid=()=>!active.aborted&&!expire()&&scopeEpoch()===permission&&
      !membership.get(actor)?.left&&(!admission||admission.allowed(actor))&&
      !recalled(id)&&now()>=received&&now()-received<45000&&observer.snapshot().ready&&
      members.studyAllowed(origin,actor)
    if(!valid())return
    // Pair a video arriving during the first owner check. Supersede the
    // previous lookup immediately so no older reply can race the attachment.
    const attached=lesson.kind==='video'&&!course.pending(actor,origin)?previous?.term:undefined
    if(lesson.kind==='video'&&!attached&&!course.pending(actor,origin))return
    if(lesson.kind==='learn'&&!lesson.video)ctrl.term=lesson.term
    previous?.abort()
    if(lesson.kind!=='video')course.next(actor)
    ctrl.source=id;ctrl.at=received
    if(lesson.kind==='video')ctrl.parent=attached?previous.source:course.pendingSource(actor,origin)
    studying.set(actor,ctrl)
    const authorized=async()=>valid()&&await verifyOwner(actor,valid)===true&&valid()
    async function run(){
      if(!await authorized())return
      if(attached){
        if(recalled(previous.source))return
        course.expect({actor,origin,term:attached,source:previous.source,at:previous.at})
      }
      const response=await course.run({origin,actor,source:id,command:lesson,signal:active,valid,authorize:authorized,
        complete:(packet,abort)=>{
          if(!valid()||!take('call',actor))return
          return gateway.complete(packet,abort,valid)
        }})
      if(!response||!safeLine(response.text)||!await authorized())return
      plans.set(valid,{actor,source:id,local:true,lesson:response,received})
      await queue(origin,'['+origin+']\n'+response.text,valid)
    }
    void run().catch(()=>{}).finally(()=>{if(studying.get(actor)===ctrl)studying.delete(actor)})
  }
  function onTurn(view,source,received=view.ms,quoteAt,checkedMs=0){
    if(expire())return
    if(view.recall){
      recordOutcome('withdrawn')
      course?.revoke(origin,source.source)
      if(course)for(const ctrl of studying.values()){
        if(ctrl.source===source.source||ctrl.parent===source.source)ctrl.abort()
      }
      admission?.recall(source.source)
      clear('已撤回，清除本轮上下文')
      members.handle({origin,...source,recall:true,now:now()})
      return
    }
    const permission=syncScope()
    if(!permission)return
    if(course&&source.lesson){gallery.forget(view.who);return learn(source,received,permission)}
    if(course&&!source.late&&source.actor){
      course.next(source.actor)
      studying.get(source.actor)?.abort()
    }
    const {who,at,otherAt,ms}=view
    if(!source.late)gallery.observe(who)
    const verifiedQuote=quoteAt!==undefined
    if(source.unsupported&&!source.boundaryOnly){
      if(source.late)return
      gallery.forget(who)
      if(source.detached){
        interruptDeferred(who,true)
        recordOutcome('standaloneMedia')
      }
      chat.unsupported(who,ms,source.detached)
      discardObsolete()
      return
    }
    // A recent @ may arrive just behind a later question. Let an explicit
    // refusal narrow contact, never revive a delayed question or grant.
    if(admission&&source.reordered&&at&&!otherAt&&!view.blocked&&admission.allowed(source.actor)&&
       (source.boundaryOnly||source.reply||!quiet.test(view.text))){
      const boundary=groupBoundary(view.text)
      if(boundary)return backOff(view,source,received,boundary)
    }
    if(source.boundaryOnly||source.unavailable&&declineMedia(view.text)||source.mixed&&(
        localControl(view)!==view.text||groupMemoryControl(view.text,true)!==view.text||
        view.text.startsWith('/')||groupPause(view.text)||quiet.test(view.text)||/试聊/u.test(view.text))){
      if(source.late)return
      if(admission&&!view.blocked&&!otherAt&&admission.allowed(source.actor)){
        const boundary=groupBoundary(view.text)
        if(boundary)return backOff(view,source,received,boundary)
      }
      return clear('混合消息不转交',who,ms)
    }
    let text=localControl(view)
    // A plain quote may become a direct address only after local verification.
    // Never promote a quoted setting into a command or a chat prompt.
    if(source.reply&&(text===null||text.startsWith('/')||groupPause(text)||quiet.test(text)||
       leavesTrial(view.text)||groupMemoryControl(view.text,true)!==view.text)){
      if(admission&&!source.late&&!view.blocked&&!otherAt&&quiet.test(view.text)&&admission.allowed(source.actor))
        return backOff(view,source,received,'stop')
      clear('引用里的设置只在本机忽略',who,ms)
      return
    }
    let local=''
    if(admission){
      // Only direct, unquoted settings may broaden permissions. Other people
      // taking the floor can cancel an open invitation without contributing text.
      const skip=()=>clear('留给群友聊',who,ms)
      if(view.blocked||otherAt||source.media&&!source.media.enhanced||!source.actor||text===null)return skip()
      if(source.media&&(text!==view.text||text.startsWith('/')||/试聊/u.test(text)))return skip()
      if(onboarding?.automatic?.(text))return skip()
      if(text==='退出试聊'||text==='/memory forget'||text==='/memory stop'||groupPause(text)||quiet.test(text)){
        if(at&&!source.late&&quiet.test(view.text)&&admission.allowed(source.actor))
          cool({who,actor:source.actor,received,signal:'stop'})
        admission.revoke(source.actor)
        pauseMember(who)
        if(text==='退出试聊'||text==='/memory forget'){
          members.handle({origin,actor:source.actor,source:source.source,text:'/memory forget',at,now:now()})
          return
        }
      }else if(!restrict.test(text)){
        if(text.startsWith('/')&&!at)return skip()
        if(text!=='/memory resume'&&!admission.allowed(source.actor))return skip()
        if(at&&!source.reply&&!source.late&&text==='试聊说明')
          local=permitPictures()?'我是云雀，群里的 AI～ 选中的文字和上下文交给 Packy 处理。点名、艾特或回复我让我看图时，最多三张图和图中可见的隐私也会交给视觉服务。发「退出试聊」可以退出并清除本群个人记忆':
            '我是云雀，群里的 AI～ 我会在本机判断要不要接话，选中的文字和相关上下文交给 Packy 处理。长期记忆默认关闭，单独发「退出试聊」可以退出并清除本群个人记忆'
      }
      if(!local&&/同意试聊|退出试聊|试聊说明/u.test(text.replace(/\s/gu,'')))return skip()
      if(/^\/memory\s+(?:link|share|group|erase-all|drop)\b/u.test(text))return
    }
    if(text!==null&&groupPause(text)){
      if(view.blocked||otherAt||source.reply||source.media)return
      if(natural)evaluated++
      members.handle({origin,actor:source.actor,source:source.source,text:'/memory stop',at,now:now()})
      pauseMember(who)
      return
    }
    const turnId=++turnNumber
    if(text===null){
      if(natural)evaluated++
      clear('转述设置只在本机忽略',who,ms)
      return
    }
    const narrowing=restrict.test(text)||quiet.test(text)
    if(source.late&&!narrowing){
      if(natural)evaluated++
      return
    }
    if(admission&&!narrowing&&!text.startsWith('/')){
      const boundary=groupBoundary(text)
      if(boundary){
        evaluated++
        return backOff(view,source,received,boundary)
      }
      if(received<(cooling.get(who)??0)){
        evaluated++
        return clear('留一点空间，不接这句',who,ms)
      }
    }
    // No memory writes, model requests or media can originate from these
    // tentative additions. Re-run admission only after a verified address.
    const lookup=checking.get(who)
    if(lookup&&!lookup.stop&&!source.reply&&!source.media&&!at&&!otherAt&&!view.blocked&&
       !narrowing&&!text.startsWith('/')&&safeLine(text)&&!groupBoundary(text)&&
       !chat.addressed(view)&&deferredSafe(view)&&lookup.extra.length<19){
      lookup.extra.push([view,source,received,mono()])
      return
    }
    if(!source.late)checking.delete(who)
    // A text quote can arrive before QQ acknowledges our send. Keep it
    // only across this commit; onTurn below rechecks its ID before memory,
    // model or delivery. Unknown quotes never authorize media reads.
    if(committed&&!view.blocked&&!otherAt&&safeLine(text)&&!text.startsWith('/')&&
       !narrowing&&deferredSafe(view,source.reply)&&
       (!source.reply||(!source.media&&text.length>0)||chat.addressed(view,source.reply))){
      // Bursts during an upload invalidate the thread, not the pending
      // receipt. Keep handling withdrawals and require the original ACK.
      if(deferred.length>=20){clear('群里聊得很快，先听一会儿');return}
      deferred.push([view,source,received,quoteAt]);return
    }
    if(natural&&!verifiedQuote)evaluated++
    if(view.blocked||otherAt||!safeLine(text)){
      clear(otherAt?'在和其他人说话':'内容不适合转交，跳过',who,ms);return
    }
    // Memory commands stay local, including opt-out and withdrawal requests.
    const known=chat?.addressed(view,source.reply)===true
    if(source.reply&&(source.reply===source.source||recalled(source.reply))){
      clear('引用已撤回或编号无效',who,ms)
      return
    }
    if(source.reply&&!known&&!verifiedQuote){
      clear(verifyQuote?'还没确认引用来自本群的云雀':'引用没有指向本轮的云雀',who,ms,false,!!verifyQuote&&!source.media)
      if(!source.late&&!committed&&(at||text.trim()||source.media))checkQuote(view,source,received)
      return
    }
    const addressed=at||known||verifiedQuote
    let visual=source.media,unrelatedPicture=false
    if(visual?.enhanced&&!permitPictures())return clear('看图授权已关闭',who,ms)
    if(visual&&!narrowing&&(!visual.enhanced&&!at&&!source.reply||text.startsWith('/')||declineMedia(text))){
      clear('只看明确发给云雀的单条媒体',who,ms);return
    }
    if(permitPictures()&&!local&&!source.unavailable&&!narrowing&&!text.startsWith('/')&&
       source.stamp!==undefined&&(!visual||visual.enhanced)){
      if(gallery.has(who)&&declineMedia(text))return clear('不转交图片',who,ms)
      const pick=gallery.consider({who,text,at,source,received,addressed})
      unrelatedPicture=pick.unrelated
      if(pick.hold){
        interruptDeferred(who,true)
        recordOutcome('standaloneMedia')
        chat.unsupported(who,ms,'image')
        discardObsolete()
        return
      }
      if(pick.notice){local=pick.notice;visual=undefined}
      else if(pick.visual){
        visual=pick.visual
        if(!visual.batch.reading)text=visual.batch.caption??(visual.batch.refs.length>1?'按顺序看看这几张图':'看看这张图')
      }
    }
    const batch=visual?.batch
    if(committed)interruptDeferred(who)
    // An unaddressed “we” may mean two other people in the group.
    const omitCaption=(visual||source.unavailable)&&!narrowing
    const personalText=omitCaption||(!addressed&&/^我们(?:没|一起|从没)/u.test(text))?'':text
    const m=members.handle({origin,actor:source.actor,source:source.source,text:local?'':personalText,at:addressed,now:now(),
      ...((source.reply||source.following)&&!narrowing?{reply:source.reply??source.following}:{})})
    if(m.replayed){if(batch)gallery.forget(who);return}
    if(m.stopped){pauseMember(who,m.notice);return}
    if(admission&&text==='/memory resume'&&at&&!source.reply&&!source.late&&m.control&&
      admission.accept(source.actor,source.source))cooling.delete(who)
    if(m.control||text.startsWith('/')||(visual&&narrowing)){
      clear(m.notice??'本机处理设置，不上传',m.sharedChanged?undefined:who);return
    }
    if(!natural)cancel()
    if(policy==='reply'&&(sent>=replyLimit||(!natural&&(!at||working||mono()-lastSend<MIN_REPLY_MS)))){
      rows=[]
      set(short(!at?'本轮仅回应直接点名':sent>=replyLimit?'已达到本次发送上限':'刚刚接过话'));return
    }
    // A change of speaker can leave a direct answer valid but spoil a joke.
    // Retain a deadline only, never another participant's words or profile.
    if(library&&!visual&&needsCare(text.normalize('NFKC').replace(/\s/gu,'')))quietUntil=ms+120_000
    const turn={who,text,at,otherAt:false,ms,...(source.face?{face:source.face}:{}),...(view.nativeFace?{nativeFace:true}:{})}
    const restrained=!!admission&&received<listenUntil
    let plan,history,rule
    if(chat){
      const current=admission?()=>admission.allowed(source.actor)&&(!m.current||m.current()):m.current
      plan=chat.consider(turn,source.reply,m.context,current,restrained,verifiedQuote)
      discardObsolete()
      if(batch&&!plan.kind)gallery.forget(who)
      if(plan.keep)return
      if(!plan.kind){set(short(plan.reason));return}
      if(restrained&&plan.kind==='join'){
        chat.finish(plan)
        return set(short('先听，不主动插话'))
      }
      plan.first=Math.min(plan.first,received)
      if(!visual&&!local&&source.stamp!==undefined&&!declineMedia(text))gallery.expect(plan,source,at,text)
      if(visual||source.unavailable||local||unrelatedPicture)delete plan.detached
      if(plan.detached)recordOutcome('afterMedia')
      if(plan.detached&&!plan.merged&&
        /[这那]张(?:图|照|呢|怎么样|好看)|这幅画|这图|图片里|图[上里中]|照片|画面|截图|这段视频|视频里|这是什么|这是啥|这是谁|看得见|看得到|(?:这个|这只|这件)(?:呢|怎么样|好看|是什么)|[左右]边那[只个件]/u.test(text)&&
        !declineMedia(text)){
        recordOutcome('mediaMissing')
        plan.light=plan.detached==='video'?'刚才那段视频我没看到，能描述一下吗？':
          media?'刚才那张图我没看到，发图时一起艾特我吧～':'刚才那张图我没看到，能描述一下吗？'
      }
      if(source.unavailable){
        recordOutcome('mediaMissing')
        const audio=source.unavailable==='record'
        const needsAttachment=audio?/语音|录音|听听|听到|说了什么|说的啥/u:/这张图|图里|图上|照片里|看图|看看这个|这是什么/u
        if((!text||needsAttachment.test(text))&&!plan.merged)
          plan.light=audio?'这条语音我听不到，能打字说一下吗？':'我看不到这张图，能描述一下吗？'
      }
      if(visual){
        if(plan.kind==='join'){chat.finish(plan);gallery.forget(who);return}
        if(batch){
          const prior=plan.merged&&plan.history.at(-2)
          if(source.media?.bare&&!batch.reading&&!batch.caption&&prior?.who===who&&
             !prior.self&&/(?:看看|帮我看|看下|看一下|看图|看这)/u.test(prior.text)&&
             !declineMedia(prior.text)&&safeLine(prior.text)){
            text=turn.text=batch.caption=prior.text
          }
          if(batch.plan){chat.finish(batch.plan);discardObsolete()}
          batch.plan=plan
        }
        plan.light=undefined
        plan.wait=batch?.reading?plan.wait:Math.max(plan.wait,1500)
        // A visual request is a one-turn operation. Do not carry its caption
        // into future text prompts, even during decoding or after a failure.
        plan.history=[]
        history=[turn]
      }else history=plan.history
    }else{
      rows=rows.filter(r=>ms-r.ms<30000).slice(-7)
      rows.push(turn)
      history=policy==='reply'?[turn]:rows.slice()
      rule=judge(history,{cooldown:mono()-last<30000,quietMs:0})
      if(rule.blocked||(rule.decision==='skip'&&(!rule.review||policy==='local'||!/[?？]|想听听|有点纠结|帮忙/.test(text)))){
        if(rule.blocked)rows=[]
        set(short(rule.reason));return
      }
    }
    const epoch=generation
    let cue,gloss,reference,searched=false
    const controller=new AbortController()
    if(!chat)job=controller
    const active=AbortSignal.any([signal,controller.signal])
    const began=mono()
    const receivedAt=clock?.now()??performance.now()
    const valid=()=>!expire()&&(!searched||gateway.tools.capable('search'))&&(!reference?.cached||gateway.tools.capable('learn'))&&generation===epoch&&!active.aborted&&mono()-began<45000&&
      (!admission||received>=(cooling.get(who)??0)&&(plan?.kind!=='join'||received>=listenUntil))&&
      (!admission||received>=listenUntil||!(plans.get(valid)?.sticker||plans.get(valid)?.quip))&&
      scopeEpoch()===permission&&(!admission||admission.allowed(source.actor))&&
      (!batch||!batch.abort.signal.aborted&&batch.plan===plan&&now()-batch.started<120000&&permitPictures()&&(!batch.cross||contextual())&&
       (batch.summary&&!batch.trigger||!recalled(batch.trigger.source)&&batch.refs.every(ref=>!recalled(ref.source))))&&
      (!source.reply||!recalled(source.reply))&&(!source.following||!recalled(source.following))&&
      (!plan||plan.delivered||chat.active(plan))&&
      now()-(plan?.first??received)<45000&&observer.snapshot().ready&&(!m.current||m.current())&&(!plan?.current||plan.current())&&
      (!plans.get(valid)?.quip||turnId===turnNumber)&&
      (!cue||members.cue(origin,source.actor,text,now())===cue)&&
      (!gloss||JSON.stringify(members.glossary?.(origin,source.actor,text,now()))===JSON.stringify(gloss))
    if(plan?.merged)recordOutcome('merged')
    if(batch)batch.valid=valid
    plans.set(valid,{plan,actor:source.actor,source:source.source,local:!!local,enhanced:!!batch,received:quoteAt??received,
      receivedAt:received,kind:visual?(batch?.refs?.length>1?'complexVisual':'visual'):plan?.light||!text?'light':'ordinary'})
    let analysis
    set(short(plan?.reason??(rule.decision==='wait'?'等群里的人先说完':'等一秒，看看有没有下文'),'wait'))
    async function think(){
      // A lookup already gave the sender time to finish typing. Manual
      // handoffs and incomplete sentences retain their own wait.
      const credit=plan?.kind==='direct'&&!visual?Math.max(0,checkedMs):0
      const until=began+(plan?.wait??(rule.decision==='wait'?7000:MIN_REPLY_MS))-credit
      while(valid()&&mono()<until)await pause(Math.max(1,Math.ceil(until-mono())),null,{signal:active})
      // One speaker's independent questions keep their order. A newer
      // supplement invalidates its predecessor instead of waiting behind it.
      if(plan&&!plan.light)await Promise.all(aheadOf(plan))
      const processingAt=natural&&!visual&&plan.kind!=='join'?Math.max(0,receivedAt-credit):undefined
      if(valid()&&manual&&await yieldToOperator(quoteAt??received,valid))return
      if(!valid())return
      const check=plan?{decision:'speak'}:judge(history,{cooldown:mono()-last<30000,quietMs:mono()-began})
      if(check.blocked||check.decision==='wait'){set(short(check.reason,check.decision));return}
      let result=check,frames
      // A new caption retires the old delivery, not an analysis already
      // under way. Only the current version may consume its short summary.
      if(batch?.reading){
        await batch.reading
        if(!valid()||!batch.summary)return
        history=[{who:'云雀',self:true,text:batch.summary,ms:batch.started},turn]
      }else if(batch){
        analysis=Promise.withResolvers()
        batch.reading=analysis.promise
      }
      const composeValid=analysis?()=>batch.valid?.()===true:valid
      const composeSignal=analysis?batch.abort.signal:active
      if(visual&&(!batch||analysis)){
        set(short('正在本机处理这条媒体','wait'))
        if(!guarded&&(await authorize())!==true){fatal();return}
        if(!composeValid())return
        try{
          if(batch)frames=await readPictures(batch,readMedia,decode,combinePictures,composeValid,now)
          else{
            const ref={kind:visual.kind,time:visual.time,actor:source.actor,source:source.source,at,
              ...(source.reply?{reply:source.reply}:{})}
            const bytes=await readMedia(ref,valid)
            if(valid()&&bytes)frames=await decode(visual.kind,bytes,active)
          }
        }catch{/* Skip unreadable, revoked and unsupported media without a text fallback. */}
        if(!composeValid())return
        if(!frames?.frames?.length){recordOutcome('mediaMissing');set(short('没能读取这条媒体，未发送'));return}
      }
      async function draw(choice){
        if(!choice||!valid()||admission&&!savedId(choice.id))return
        try{
          const file=await renderSticker(choice,render,active)
          if(!file||!valid())return
          Object.assign(plans.get(valid),file,{explicit:choice===art.order})
          result={decision:'speak',draft:choice.caption??stickerDraft(choice.id)}
        }catch{/* Never send half an explicit order, or lose a valid optional text reply. */}
      }
      const paired=plan?.kind==='direct'||plan?.kind==='follow'
      const mode=!visual&&stickers&&paired?deliveryMode(text,{stickers}).kind:null
      const regular=m.context?.regular===true
      const art=stickerPlan({text,mode,rows:history,ms,at:mono(),actor:source.actor,last:reaction,
        group:true,pick,direct:plan?.kind==='direct',regular,familiar:regular||plan?.familiar===true,
        allowed:!restrained&&m.context?.banter!=='off'&&m.context?.impression!=='cautious'})
      if(restrained&&art.order)return set(short('这会儿先不发图'))
      if(!plan?.light&&(art.order||art.reaction)){
        await draw(art.order??art.reaction)
        if(!valid())return
        if(art.order&&!plans.get(valid).sticker){set(short('暂无合适的本地表情包'));return}
      }
      let canQuip=false
      if(local||plan?.light)result={decision:'speak',draft:local||plan.light}
      else if(policy!=='local'&&text&&!plans.get(valid).sticker){
        const writer=policy==='reply'&&!visual&&gateway.writer===groupWriter.id?groupWriter.id:undefined
        set(short(writer?'DeepSeek Flash 正在写回复':'Astra 正在判断是否接话','wait'))
        let budget=false,outcome,limited=false,observations
        chat?.attempted(plan)
        if(!restrained&&!visual&&plan&&plan.kind!=='join')cue=members.cue?.(origin,source.actor,text,now())
        if(!restrained&&!visual&&!source.reply&&paired&&m.context?.banter!=='off'&&m.context?.impression!=='cautious'){
          gloss=members.glossary?.(origin,source.actor,text,now())
          plans.get(valid).gloss=gloss
        }
        canQuip=!!(!restrained&&turnId===turnNumber&&ms>=quietUntil&&paired&&!visual&&!source.reply&&!gloss&&!cue&&!plan.busy&&
          regular&&m.context?.preference!=='brief'&&
          m.context?.banter!=='off'&&m.context?.impression!=='cautious'&&library?.offer(text,history,ms))
        const style=natural?styleFor({text,history,now:ms,rest,addressed,visual:!!visual,
          familiar:regular||plan?.familiar===true,
          quiet:restrained||!paired||ms<quietUntil||m.context?.banter==='off'||
            m.context?.impression==='cautious'||m.context?.preference==='brief'}):undefined
        const context=visual?{}:restrained?{...m.context,banter:'off',regular:false}:m.context
        const hints=!visual&&admission&&natural?onboarding?.hints(source.actor,text,m,plan.kind,verifiedQuote):undefined
        const tools=gateway.tools
        async function consult(visualNote){
          const question=visualNote&&batch?.needsServer&&serverAnswer(text)?'图里这个角色现在能抽到吗，'+text:text
          if(!tools||!paired||!valid()||!tools.capable('search'))return
          const previous=history.slice(0,-1).findLast(r=>r.who===who&&!r.self)?.text
          if(!intent(question,{previous,visual:visualNote,now:now()}))return
          searched=true
          const task=plans.get(valid)
          task.kind=visualNote?'visionWeb':'webReply'
          const cached=term=>tools.capable('learn')&&members.canLearn?.(origin,source.actor,now())?
            members.study.knowledge.read(origin,source.actor,term,now()):undefined
          reference=await tools.lookup(question,{signal:active,previous,visual:visualNote,now:now(),current:valid,cached,
            authorize:async()=>{
              if(!valid())return false
              if(!take('call',source.actor)){limited=true;return false}
              if(await authorize()!==true){fatal();return false}
              return valid()
            }})
          if(!visualNote&&!plan.merged)task.reference=reference
        }
        if(writer&&paired&&!visual&&!plan?.detached&&!plan?.unseen)await consult()
        if(!composeValid())return
        const directVisualLookup=batch?.summary&&gateway.writer===groupWriter.id&&tools?.capable('search')&&
          (batch.needsServer&&serverAnswer(text)||intent(text,{visual:batch.summary,now:now()}))
        if(directVisualLookup)result={decision:'speak'}
        else if(reference?.clarify)result=finishEvidence(reference)
        else result=await compose({scope:'group',writer,style,quip:canQuip&&!searched,lines:history,context,signal:composeSignal,engagement:plan?.kind,cue,gloss,
          orientation:!visual&&plan?.unseen?{newcomer:false,...hints,unseenQuote:true,unseenCount:history.length}:
            plan?.detached?{...hints,unseenMedia:true}:hints,
          onOutcome:category=>{outcome=category},
          complete:async(packet,abort)=>{
            async function checkScope(){
              if(!composeValid()||abort.aborted)throw Error('cancelled')
              if(!take('call',source.actor)){limited=true;throw Error('throttled')}
              if((await authorize())!==true){fatal();throw Error('scope')}
              if(!composeValid()||abort.aborted)throw Error('cancelled')
            }
            await checkScope()
            if(reference?.fact)withEvidence(packet,reference)
            if(visual&&frames)attachFrames(packet,visual.kind,frames)
            else if(batch)packet.body.instructions+='\n上句是同一位群友的图片观察摘要，可能不完整。仅依据摘要回答追问，改口以本句为准。没有对应细节就说明看不清，请对方发清晰局部，不能猜。'
            try{
              if(analysis)return await observePictures(packet,batch.refs.length,
                ()=>gateway.complete(packet,abort,composeValid),notes=>{observations=notes})
              if(allowGroupSol!==true||policy!=='reply'||visual||packet.format!=='responses'||
                 packet.body.model!==(writer??dailyModel.id)||typeof packet.body.input!=='string')
                return await gateway.complete(packet,abort,composeValid)
              const first=await firstTextAttempt(gateway,packet,abort,valid,writer?5_000:12_000)
              if(first!==handoff)return first
              await checkScope()
              recordOutcome('handoff')
              set(short('Sol 正在接手本条群消息','wait'))
              return await gateway.complete(solTakeover(packet),abort,valid)
            }catch(error){budget=isBudgetFailure(error);throw error}
          }})
        if(analysis&&composeValid()&&result.decision==='speak'&&result.draft&&safeLine(result.draft)){
          batch.summary=observations&&safeLine(observations)?observations:result.draft
          delete batch.caption
          analysis.resolve()
        }
        if(!valid())return
        if(batch?.summary&&visual?.kind==='image'&&gateway.writer===groupWriter.id&&result?.decision==='speak'){
          await consult(batch.summary)
          if(directVisualLookup&&!reference)return
          batch.needsServer=reference?.needsServer===true
          if(reference?.fact&&valid()){
            result=await compose({scope:'group',writer:groupWriter.id,style:'plain',engagement:plan.kind,
              lines:[turn],signal:active,complete:async(packet,abort)=>{
                if(!valid()||!take('call',source.actor)){limited=true;throw Error('throttled')}
                if(await authorize()!==true){fatal();throw Error('scope')}
                return gateway.complete(withEvidence(packet,reference),abort,valid)
              }})
          }
        }
        if(!valid())return
        if(reference&&!limited){
          result=finishEvidence(reference,result)
          budget=false
          outcome=undefined
          canQuip=false
        }
        if(limited)return set(short('模型请求过于频繁，本条跳过'))
        if(outcome==='timeout')return set(short('模型响应超时，未发送','error'))
        if(budget)return set(short('模型预算不足，未发送','error'))
        if(outcome==='failed')return set(short('模型请求失败，未发送','error'))
        if(outcome==='invalid')return set(short('模型回复格式异常，未发送','error'))
        if(outcome==='blocked')return set(short('回复未通过检查，未发送'))
      }else if(at&&!text)result={decision:'speak',draft:natural&&!restrained?'嗯？叫我呀~':'嗯？叫我呀'}
      if(!valid())return
      if(result.decision!=='speak'||!result.draft||!safeLine(result.draft)){
        if(result.decision==='wait'&&chat&&plan.kind!=='join'){
          chat.waitForMore(plan,now())
          set(short('看起来还有下文','wait'))
          await pause(3200,null,{signal:active})
          if(valid()&&chat.active(plan))set(short('没有收到补充，未回答'))
          plan.waiting=false
          return
        }
        set(short(result.decision==='wait'?'看起来还有下文':'这句留给群友',result.decision==='wait'?'wait':'skip'));return
      }
      // Visual requests carry no personal profile. Still
      // enforce a saved boundary locally before committing their reply.
      if(visual&&m.context?.banter==='off'){
        if(breaksCharacter(text,result.draft,'group',true))return set(short('尊重玩笑边界'))
        result={...result,draft:phrasing(result.draft,{plain:true})}
      }
      const task=plans.get(valid)
      if(canQuip&&result.useQuip&&turnId===turnNumber&&received>=listenUntil){
        task.quip=library.claim(now())
        if(task.quip)result={decision:'speak',draft:task.quip.text}
      }
      if(!searched&&!plan?.light&&!task.quip&&!task.sticker&&art.pair&&received>=listenUntil&&!groupApology(result.draft)){
        await draw(art.pair(result.draft))
        if(!valid())return
      }
      // A picture challenge may replace a valid visual answer, never add a
      // second reply. Only a catalog key can reach the renderer.
      if(!searched&&visual&&stickers&&plan?.kind==='direct'&&m.context?.banter!=='off'&&!groupApology(result.draft)){
        await draw({id:selectStickerFromReply(text,result.draft,reaction?.recent??[],{saved:true})})
        if(!valid())return
      }
      if(!visual&&paired&&!source.reply&&!plans.get(valid).sticker&&!gloss&&
          /没(?:太|听|看|跟上|看明白|听明白)?懂|不懂这个梗|什么梗|啥梗|这个梗.{0,5}(?:没见过|没听过|不知道)/u.test(result.draft))
        plans.get(valid).uncertain=text
      const cleaned=result.draft.trim().replace(/[。]+$/u,'')
      const draft=chat?chat.style(cleaned):cleaned
      if(!draft||draft.length>180)return set(short('草稿长度不合适'))
      if(draft===arrivalLine)return set(short('首次介绍只由本机发送'))
      if(policy!=='reply'){
        last=mono()
        set({decision:'speak',draft,reason:policy==='local'?'本机判断，仅预览':'Astra 草稿，仅本机显示'})
        return
      }
      if((!at&&!plan)||sent>=replyLimit||!valid())return
      set(short('发送前再次确认群、心跳和撤回状态','wait'))
      // Other transports must supply their own preflight before publish.
      if(!guarded&&natural&&!visual&&!task.sticker&&!task.quip){
        task.preflight=Promise.resolve().then(()=>valid()&&authorize())
          .then(ok=>({ok:ok===true,at:mono()}),()=>({ok:false,at:mono()}))
      }
      // Keep the existing withdrawal window for playful assets, including
      // an automatic sticker or a library line selected during generation.
      const playful=task.sticker||task.quip
      if(playful&&natural&&mono()-began<1500)await pause(Math.ceil(1500-(mono()-began)),null,{signal:active})
      do{
        if(plan?.light)await Promise.all(aheadOf(plan))
        if(!valid())return
        task.yielded=false
        await queue(origin,'['+origin+']\n'+draft,valid,undefined,playful?undefined:processingAt)
      }while(task.yielded&&valid())
      if(valid()&&task.sent){
        last=mono()
        set({decision:'speak',draft,reason:sent===replyLimit?'已发送，达到本次上限':plan?.kind==='join'?'已主动接话':plan?.kind==='follow'?'已接着聊':'已发送到测试群'})
      }
    }
    const done=think().catch(()=>{if(!active.aborted)fatal()}).finally(()=>{
      analysis?.resolve()
      gallery.finish(who,batch,plan)
      if(plan&&!plans.get(valid)?.sent&&now()-plan.first>=45000)recordOutcome('expired')
      plans.get(valid)?.quip?.cancel()
      chat?.finish(plan)
      jobs.delete(plan)
    })
    if(plan)jobs.set(plan,{abort:controller,done})
  }
  return {
    accept(frame){
      if(expire())return
      if(frame?.post_type==='message'&&!syncScope())return
      if(course&&frame?.post_type==='message'&&String(frame.group_id)===group){
        const lesson=frameStudy(frame,bot)
        // Never pass a URL, share payload or control through normal chat.
        if(lesson)return observer.accept({...frame,message:[{type:'text',data:{text:'学习'}}]},false,lesson)
      }
      if(admission&&frame?.post_type==='message'&&membership.get(String(frame.user_id))?.left)return
      if(frame?.post_type==='message'&&permitPictures()&&Array.isArray(frame.message)&&
         frame.message.length<=8&&frame.message.some(p=>p?.type==='image')&&
         frame.message.filter(p=>p?.type==='at').length<=1&&
         frame.message.every(p=>['image','at','reply'].includes(p?.type)||p?.type==='text'&&
           typeof p.data?.text==='string'&&!/[\p{Cc}\p{Cf}\p{Cs}]/u.test(p.data.text)))return observer.accept(frame)
      if(admission&&frame?.post_type==='message'&&standaloneMedia(frame.message))
        return observer.accept(frame)
      // Only an explicit mention with at most one plain caption may stand
      // alone. Never touch the unavailable segment's data or use this route
      // for quotes, settings, multiple attachments or enabled media reads.
      if(natural&&frame?.post_type==='message'&&Array.isArray(frame.message)&&[2,3].includes(frame.message.length)){
        const parts=frame.message
        const missing=parts.find(p=>p?.type==='record'||!media&&p?.type==='image')
        const caption=parts.length===2?'':parts.find(p=>p?.type==='text')?.data?.text
        if(missing&&parts.some(p=>p?.type==='at'&&String(p.data?.qq)===bot)&&
           typeof caption==='string'&&!/[\p{Cc}\p{Cf}\p{Cs}]/u.test(caption))
          return observer.accept({...frame,message:parts.filter(p=>p!==missing)},false,undefined,missing.type)
      }
      if(admission&&frame?.post_type==='message'){
        // Count the interruption but do not read media or multi-mention bodies.
        // The observer validates structure before any authorship check.
        const parts=frame.message
        // Preserve only a possible refusal alongside an image. Feed it
        // through the usual sender, quote and replay checks, never settings.
        if(Array.isArray(parts)&&parts.length<=8&&parts.some(p=>['image','mface'].includes(p?.type))&&
          parts.filter(p=>p?.type==='at').length<=1&&
          parts.every(p=>['face','image','mface','reply','at'].includes(p?.type)||p?.type==='text'&&
            typeof p.data?.text==='string'&&!/[\p{Cc}\p{Cf}\p{Cs}]/u.test(p.data.text))){
          const message=parts.filter(p=>['text','at','reply'].includes(p.type))
          return observer.accept({...frame,message},true)
        }
        if(Array.isArray(parts)&&parts.length<=8&&parts.filter(p=>p?.type==='at').length<=1&&
          parts.some(p=>p?.type!=='at'&&p?.type!=='face')&&parts.every(p=>typeof p?.type==='string'&&
            !['text','reply'].includes(p.type)))return observer.accept(frame)
        if(!Array.isArray(parts)||parts.length>8||parts.filter(p=>p?.type==='at').length>1||
           parts.some(p=>p?.type!=='at'&&p?.type!=='reply'&&p?.type!=='face'&&(p?.type!=='text'||typeof p.data?.text!=='string'||
             /[\p{Cc}\p{Cf}\p{Cs}]/u.test(p.data.text))))return observer.accept({...frame,message:[]})
      }
      if(frame?.post_type==='notice'&&String(frame.group_id)===group&&
        ['group_increase','group_decrease'].includes(frame.notice_type)){
        const actor=String(frame.user_id)
        // The authenticated room handshake can beat its own join notice.
        if(admission&&actor===bot&&frame.notice_type==='group_increase'&&String(frame.self_id)===bot)return
        if(!admission||actor===bot||String(frame.self_id)!==bot||!/^[1-9]\d{4,11}$/.test(actor)){fatal();return}
        const stamp=Math.floor(now()/1000)
        const trusted=Number.isSafeInteger(frame.time)&&frame.time>=0&&frame.time<=stamp
        const time=trusted?frame.time:stamp
        const left=frame.notice_type==='group_decrease'
        if(!trusted&&!left)return
        const prior=membership.get(actor)
        if(prior&&(time<prior.time||time===prior.time&&left===prior.left))return
        if(left){
          studying.get(actor)?.abort()
          course?.next(actor)
        }
        membership.set(actor,{time,left})
        const who=observer.memberChange(actor,time)
        if(who)pauseMember(who,'成员变更，已清除该成员临时对话')
        if(reaction?.actor===actor)reaction=undefined
        return
      }
      observer.accept(frame)
      if(admission&&arrival&&!arrivalChecked&&frame?.post_type==='meta_event'&&
         frame.meta_event_type==='heartbeat'&&observer.snapshot().ready)introduce()
    },
    snapshot(){
      if(expire())throw Error('ended')
      syncScope()
      if(mono()-updated>=90000){rows=[];set(idle)}
      const {ready,mentions}=observer.snapshot()
      chat?.prune(now())
      if(cooling.size){
        const stamp=now()
        for(const [who,until] of cooling)if(stamp>=until)cooling.delete(who)
      }
      return {ready,mentions,trial:{...latest,calls:gateway?.calls??0,sent,...(natural?{evaluated}:{})}}
    },close
  }
}
