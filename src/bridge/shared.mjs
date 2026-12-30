// Shared jokes still require a predefined cue. The optional glossary is group-local. Each vote is local,
// scoped to one group and tied to its own revocable message. No transcripts.
import {DatabaseSync} from 'node:sqlite'
import {hash} from 'node:crypto'
import {openMembers,quiet} from '../memory/member.mjs'
import {studyBook} from '../memory/study-book.mjs'

const lifetime=30*86400_000
const jokes=new Map([
  ['全员凶手',{kind:'suspects',topic:/剧本杀|凶手|破案|嫌疑人|推理游戏/u}],
  ['陪你输',{kind:'rematch',topic:/再来一局|陪你输|这局.{0,6}输|输.{0,6}这局/u}]
])
const isGroup=s=>typeof s==='string'&&/^G:[1-9]\d{4,11}$/.test(s)
const account=s=>typeof s==='string'&&/^[1-9]\d{4,11}$/.test(s)
const message=s=>typeof s==='string'&&/^-?[1-9]\d{0,15}$/.test(s)&&Number.isSafeInteger(Number(s))
const validTime=n=>Number.isSafeInteger(n)&&n>=0

// A reconnect reuses the supervisor's lifetime signal. Hold only a digest
// of group + QQ source in memory across its connections, never a body,
// member ID, model response, or pending delivery. End the cache with the run.
const sessions=new WeakMap()
const restrictive=/^\/memory\s+(?:stop|pause|off|forget|remove|clear|unlink|unshare|group\s+off)(?:\s|$)/u
function recentFrames(signal){
  if(!signal)return
  if(signal.aborted)throw Error('closed')
  if(sessions.has(signal))return sessions.get(signal)
  const seen=new Map()
  sessions.set(signal,seen)
  signal.addEventListener('abort',()=>{seen.clear();sessions.delete(signal)},{once:true})
  return seen
}
function replayKey(seen,event,now){
  if(!seen||!validTime(now)||!isGroup(event?.origin)||!message(event.source))return
  // A fresh OneBot frame spans at most 31 seconds, including clock skew.
  for(const [key,stamp] of seen){
    if(now-stamp<60_000)break
    seen.delete(key)
  }
  return hash('sha256',event.origin+'/'+event.source)
}
export function openChatMemory(path=':memory:',session,openNight,openNotes){
  const seen=recentFrames(session)
  const db=new DatabaseSync(path)
  const members=openMembers(db)
  const study=studyBook(db)
  const onboarding=openNotes?.(db)
  // The notebook is optional. A broken notebook must not take down QQ or
  // cause the delivery channel to retry an already acknowledged message.
  let night
  try{night=openNight?.(db)}catch{}
  function auxiliary(fn){
    if(!night)return
    try{return fn(night)}catch{
      try{night.close()}catch{}
      night=undefined
    }
  }
  db.exec(`
    PRAGMA secure_delete = ON;
    PRAGMA busy_timeout = 3000;
    CREATE TABLE IF NOT EXISTS withdrawn_quotes(fingerprint TEXT PRIMARY KEY) STRICT;
    CREATE TABLE IF NOT EXISTS group_cues(
      origin TEXT NOT NULL, actor TEXT NOT NULL, kind TEXT NOT NULL,
      source TEXT NOT NULL, stamp INTEGER NOT NULL,
      PRIMARY KEY(origin,actor,kind), UNIQUE(origin,source)
    ) STRICT;
  `)
  const withdrawnKey=(origin,id)=>hash('sha256','qq-recall/'+origin+'/'+id)
  const markWithdrawn=db.prepare('INSERT OR IGNORE INTO withdrawn_quotes VALUES (?)')
  const isWithdrawn=db.prepare('SELECT 1 FROM withdrawn_quotes WHERE fingerprint=?')
  const add=db.prepare(`INSERT OR IGNORE INTO group_cues VALUES (?,?,?,?,?)
    ON CONFLICT(origin,actor,kind) DO UPDATE SET source=excluded.source,stamp=excluded.stamp
    WHERE excluded.stamp>=stamp AND excluded.source<>source`)
  const find=db.prepare('SELECT actor,stamp FROM group_cues WHERE origin=? AND kind=?')
  const undo=db.prepare('DELETE FROM group_cues WHERE origin=? AND source=? AND (? IS NULL OR actor=?)')
  const drop=db.prepare('DELETE FROM group_cues WHERE origin=? AND actor=?')
  const erase=db.prepare('DELETE FROM group_cues WHERE actor=?')
  const expire=db.prepare('DELETE FROM group_cues WHERE stamp<=?')
  const votes=db.prepare('SELECT DISTINCT actor FROM group_cues WHERE origin=?')
  // Keep the grant check out of the model's context. A second connection
  // may pause, erase or revoke a linked source during generation or dispatch.
  const grants=db.prepare(`SELECT origin,json_extract(state,'$.epoch') AS epoch
    FROM profiles WHERE actor=? AND (origin=? OR
      (origin GLOB 'G:*' AND json_extract(state,'$.linked')=1 AND
        (SELECT json_extract(state,'$.linked') FROM profiles WHERE actor=? AND origin=?)=1))
    ORDER BY origin`)
  const stopped=db.prepare('SELECT 1 FROM member_stops WHERE origin=? AND actor=?')
  const revision=(origin,actor)=>JSON.stringify(grants.all(actor,origin,actor,origin))
  let closed=false
  const withdrawn=new Set()
  function prune(origin,now){
    let changes=expire.run(now-lifetime).changes
    for(const {actor} of votes.all(origin)){
      if(!members.canLearn(origin,actor,now))changes+=drop.run(origin,actor).changes
    }
    return changes>0
  }
  function cue(origin,actor,text,now){
    if(!isGroup(origin)||!account(actor)||!validTime(now)||typeof text!=='string')return
    prune(origin,now)
    for(const {kind,topic} of jokes.values()){
      if(!topic.test(text))continue
      const rows=find.all(origin,kind).filter(r=>r.stamp<=now)
      if(rows.length>=2&&rows.some(row=>row.actor===actor))return kind
    }
  }
  function processEvent(event){
    const {origin,actor,text,source,recall,now=Date.now()}=event??{}
    if(!validTime(now)||event.blocked||event.otherAt||(!account(actor)&&!(recall===true&&actor===undefined)))
      return members.handle(event)
    const line=typeof text==='string'?text.trim():''
    if(!isGroup(origin)){
      if(origin==='P:'+actor&&!event.reply&&!recall){
        if(line==='/memory erase-all')erase.run(actor)
        const target=/^\/memory\s+drop (G:[1-9]\d{4,11})$/.exec(line)
        if(target)drop.run(target[1],actor)
      }
      return members.handle(event)
    }
    let changed=false
    const key=origin+'/'+source
    if(recall===true&&message(source)){
      study.revoke(origin,source)
      // A transport cache can retain the original row after a recall.
      markWithdrawn.run(withdrawnKey(origin,source))
      changed=undo.run(origin,source,actor??null,actor??null).changes>0
      withdrawn.add(key)
      if(withdrawn.size>1024)withdrawn.delete(withdrawn.keys().next().value)
    }
    // Clear a grant before changing the profile. An interruption must never
    // allow re-enrolment to reactivate an earlier vote.
    const clear=/^\/memory\s+(?:off|forget|stop|pause|clear experiences|group off)$/.test(line)
    if(line==='/memory off'||line==='/memory forget'||line==='/memory erase-all')study.clear(origin,actor)
    if(clear)changed=drop.run(origin,actor).changes>0||changed
    const result=members.handle(event)
    const groupOp=/^\/memory\s+group(?: (.*))?$/.exec(line)
    if(recall||result.control||result.stopped||groupOp){
      changed=prune(origin,now)||changed
    }
    if(line==='/memory status'&&!recall&&!event.reply){
      const {interests,moments}=result.context
      const notice=result.stopped?'已停聊':!interests?'记忆未开启':
        !members.canLearn(origin,actor,now)?'记忆已暂停':
        '记忆已开启 · 兴趣 '+interests.length+' · 共同经历 '+moments.length
      return {control:true,stopped:result.stopped,context:{},notice,sharedChanged:changed}
    }
    if(groupOp){
      const kind=jokes.get(groupOp[1])?.kind
      let notice='请先开启本群记忆，再选「全员凶手」或「陪你输」'
      if(groupOp[1]==='off')notice='已撤下本人确认的群梗'
      else if(kind&&!event.reply&&!recall&&message(source)&&!withdrawn.has(key)&&
          !result.stopped&&members.canLearn(origin,actor,now)){
        const accepted=add.run(origin,actor,kind,source,now).changes
        notice=!accepted?'未重复记录群梗':find.all(origin,kind).length>=2?
          '已共同确认，遇到相关话题时可用':'已在本机确认，还需另一位群友确认'
      }
      return {control:true,stopped:result.stopped,context:{},notice,sharedChanged:changed}
    }
    if(!result.control&&!result.stopped){
      const version=revision(origin,actor)
      if(!members.canLearn(origin,actor,now))result.context={}
      result.current=()=>!closed&&!stopped.get(origin,actor)&&version===revision(origin,actor)
    }
    return changed?{...result,sharedChanged:true}:result
  }
  function handle(event){
    const now=event?.now??Date.now()
    const key=replayKey(seen,event,now)
    if(key&&seen.has(key)&&!event.recall&&!restrictive.test(event.text)&&!quiet.test(event.text))
      return {control:true,replayed:true,stopped:false,context:{}}
    // The active source, its profile and any dependent votes commit together.
    db.exec('BEGIN IMMEDIATE')
    try{
      const result=processEvent(event)
      onboarding?.update(event,result)
      if(night&&event&&isGroup(event.origin)&&message(event.source)&&!event.blocked&&!event.otherAt){
        const eligible=account(event.actor)&&members.canLearn(event.origin,event.actor,now)
        auxiliary(book=>{
          book.observe({...event,now},result,eligible)
          // Recalling the original permission can disable an entire profile.
          if(event.recall){
            const active=db.prepare('SELECT actor FROM profiles WHERE origin=?').all(event.origin)
              .map(row=>row.actor).filter(actor=>members.canLearn(event.origin,actor,now))
            book.revokeMissing(active)
          }
        })
      }
      db.exec('COMMIT')
      if(key&&!seen.has(key)){
        seen.set(key,now)
        if(seen.size>4096)seen.delete(seen.keys().next().value)
      }
      return result
    }catch(error){
      db.exec('ROLLBACK')
      throw error
    }
  }
  return {handle,cue,confirm:members.confirm,onboarding,study,
    canLearn:(origin,actor,now)=>!closed&&members.canLearn(origin,actor,now)&&(!openNight||night?.enabled?.()===true),
    studyAllowed:(origin,actor)=>!closed&&!stopped.get(origin,actor),
    wasRecalled:(origin,id)=>closed||!isGroup(origin)||!message(id)||!!isWithdrawn.get(withdrawnKey(origin,id)),
    pulse:ready=>auxiliary(book=>book.pulse(ready)),
    reviewed:event=>auxiliary(book=>book.receipt(event.uncertain&&!members.canLearn(event.origin,event.actor,event.now)
      ?{...event,uncertain:undefined}:event)),
    glossary:(origin,actor,text,now)=>study.hint(origin,text,now)??auxiliary(book=>{
      if(!isGroup(origin)||!account(actor)||!members.canLearn(origin,actor,now)||stopped.get(origin,actor))return
      return book.hint(text,origin)
    }),
    close(){closed=true;withdrawn.clear();auxiliary(book=>book.close());members.close()}}

}
