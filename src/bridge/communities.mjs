import {installedWriter} from '../spend/writers.mjs'
import {hash} from 'node:crypto'
import {mediaFields} from '../private/chat-stickers.mjs'
import {savedAttachment} from '../private/saved.mjs'
import {bindGroup} from '../harness/runtime.mjs'
import {openGateway} from '../spend/gateway.mjs'
import {privateFile,openChannel,receiveMedia,verifyGroupQuote,verifyStudyOwner} from './channel.mjs'
import {openGroupLimits} from './group-limits.mjs'
import {openChatMemory} from './shared.mjs'
import {createTrial,withdrawal,arrivalLine} from './trial.mjs'
import {openRoomNotes} from './room-notes.mjs'

// A single authenticated event stream fans out to separately authorized writers.
// Only the local sticker switch is shared. Each room needs its own image grant.
export function openCommunities({bot,token,registry,signal,external,channel=openChannel,
  file=privateFile,open=openGateway,now=Date.now,timing={},stickers=false,pictures=()=>false,contextual=pictures}){
  const settings=Object.freeze({confirmed:true,policy:'reply',publish:true,cloud:true,continuous:true,natural:true,
    ...(stickers===true?{stickers:true}:{})})
  const sessions=new Map()
  let closed=false
  function detach(s,fault=false){
    if(sessions.get(s.id)!==s)return
    sessions.delete(s.id)
    s.controller.abort()
    s.trial?.close();s.members?.close();s.gateway?.close();s.limits?.close()
    if(fault||s.sending)registry.fault(s.id,s.epoch)
    else registry.pulse(s.id,s.epoch,false)
  }
  async function launch(s){
    const {id:group,epoch}=s
    const local=AbortSignal.any([signal,s.controller.signal])
    const live=()=>!closed&&!local.aborted&&registry.current(group,epoch)
    const fail=()=>{if(!closed&&!local.aborted)detach(s,true)}
    try{
      const rpc=channel(local,fail,flag=>{s.sending=flag},true)
      const allowVision=pictures(group)===true
      const permitted=()=>allowVision&&live()&&pictures(group)===true
      const result=await rpc({...settings,room:group,epoch,...(allowVision?{pictures:true}:{})})
      if(!live())return detach(s)
      if(result.group!==group||result.bot!==bot||result.token!==token)throw Error('scope')
      const admission=registry.admission(group,epoch)
      const arrival=registry.arrival(group,epoch)
      const usage=file('usage.sqlite')
      s.limits=openGroupLimits(usage,{extra:true,now})
      s.gateway=open({path:usage,groupOnly:true,group,allowGroupSol:true,
        ...(open===openGateway?{writer:installedWriter('group')}:{}),allowVision,limit:Number.MAX_SAFE_INTEGER})
      const readActivity=async()=>{
        const result=await rpc({action:'activity'},live)
        return live()?result:undefined
      }
      s.members=openChatMemory(file('community-'+hash('sha256',bot+'/'+group)+'.sqlite'),external,undefined,
        arrival?.prepared===true?db=>openRoomNotes(db,{bot,group,started:arrival.started,now,readActivity}):undefined)
      const authorize=async()=>live()&&(await rpc({action:'check'},live)).ok===true&&live()
      const publish=(text,valid,commit,attachment,alongside,second)=>{
        if(text===arrivalLine&&(attachment!==undefined||alongside!==undefined||second!==undefined))throw Error('scope')
        if(!live()||!valid()||attachment&&(!settings.stickers||!savedAttachment(attachment)))throw Error('scope')
        return rpc({action:'send',text,...mediaFields(attachment,alongside,second)},()=>live()&&valid(),commit)
      }
      s.trial=bindGroup({bot,group,signal:local,open:()=>createTrial({
        ...timing,now,bot,group,signal:local,options:{mode:'trial',...settings},
        admission,arrival,onboarding:s.members.onboarding,limits:s.limits,scopeEpoch:()=>live()?epoch:0,
        pictures:permitted,contextual:()=>contextual(group),
        readMedia:(ref,valid)=>ref.kind==='image'&&receiveMedia(rpc,ref,()=>permitted()&&valid()),
        verifyOwner:(actor,valid)=>verifyStudyOwner(rpc,actor,()=>live()&&valid()),
        verifyQuote:(reply,valid)=>verifyGroupQuote(rpc,reply,()=>live()&&valid()),
        members:s.members,gateway:s.gateway,hostVerifiesIO:true,allowGroupSol:true,authorize,publish,stop:fail
      })})
      for(const notice of s.early)s.trial.accept(notice)
      s.early=[]
    }catch{fail()}
  }
  function tick(report){
    if(closed||signal.aborted)return 0
    const extra=registry.rooms().filter(row=>!row.home)
    const rows=extra.filter(row=>row.active)
    const retiring=new Set()
    for(const s of sessions.values()){
      if(!rows.some(row=>row.room===s.id&&row.epoch===s.epoch)){
        retiring.add(s.id);detach(s)
      }
    }
    // Recompute from live sessions only. A stopped or replaced room must
    // leave no counters behind. Never emit the snapshot's draft or reason.
    const counts={active:rows.length,ready:0,faults:extra.filter(row=>row.fault).length,
      mentions:0,evaluated:0,calls:0,sent:0,inFlight:0}
    for(const row of rows){
      const {room:id,epoch}=row
      if(retiring.has(id))continue
      const s=sessions.get(id)
      if(!s){
        const next={id,epoch,controller:new AbortController(),pulse:0,early:[]}
        sessions.set(id,next)
        void launch(next)
      }else if(s.trial){
        try{
          const {ready,mentions,trial}=s.trial.snapshot()
          if(ready){
            const manual=s.members.onboarding?.manual
            if(manual){
              counts.handoff=(counts.handoff??0)+1
              counts.verified=(counts.verified??0)+Number(manual.verified())
            }
            if(manual&&!s.sending&&(!s.checked||now()-s.checked>=24000)){
              s.checked=now()
              void manual.refresh()
            }
            if(!s.pulse||now()-s.pulse>=8000){
              registry.pulse(id,epoch)
              s.pulse=now()
            }
            counts.ready++
            counts.mentions+=mentions
            counts.evaluated+=trial.evaluated
            counts.calls+=trial.calls
            counts.sent+=trial.sent
            if(s.sending===true)counts.inFlight++
          }
        }catch{detach(s,true);counts.active--;counts.faults++}
      }
    }
    report?.(counts)
    return counts.ready
  }
  function accept(event){
    if(closed||signal.aborted)return
    const deliver=s=>{
      if(!s)return
      try{
        if(!registry.current(s.id,s.epoch))return
        if(s.trial)return s.trial.accept(event)
        // During the host handshake retain only withdrawals and notice metadata.
        // Never replay ordinary messages or grants to the new writer.
        if(event.post_type==='message'&&event.message_type==='group'&&String(event.self_id)===bot&&
           event.anonymous==null&&event.sub_type!=='anonymous'&&Array.isArray(event.message)&&
           (event.sender?.user_id===undefined||String(event.sender.user_id)===String(event.user_id))){
          const {self_id,post_type,message_type,group_id,message_id,user_id,time}=event
          const parts=event.message
          if(parts.length===2&&(parts[0]?.type!=='at'||String(parts[0]?.data?.qq)!==bot))return
          if(![1,2].includes(parts.length)||parts.at(-1)?.type!=='text')return
          const line=parts.at(-1).data?.text
          if(!withdrawal(line,parts.length===2))return
          if(s.early.length>=128)return detach(s,true)
          const message=parts.length===2?[{type:'at',data:{qq:bot}}]:[]
          message.push({type:'text',data:{text:line.trim()}})
          s.early.push({self_id,post_type,message_type,group_id,message_id,user_id,time,message})
        }else if(event.post_type==='notice'&&String(event.self_id)===bot&&
           ['group_increase','group_decrease','group_recall'].includes(event.notice_type)){
          if(s.early.length>=128)return detach(s,true)
          const {self_id,post_type,notice_type,group_id,message_id,user_id,time}=event
          s.early.push({self_id,post_type,notice_type,group_id,message_id,user_id,time:Number.isSafeInteger(time)?time:undefined})
        }
      }
      catch{detach(s,true)}
    }
    if(event?.post_type==='meta_event')for(const s of sessions.values())deliver(s)
    else if(event?.post_type==='notice'||event?.message_type==='group'){
      const id=event.group_id
      if(typeof id==='string'||Number.isSafeInteger(id))deliver(sessions.get(String(id)))
    }
  }
  function close(){
    closed=true
    for(const s of sessions.values())detach(s)
  }
  return {tick,accept,close}
}
