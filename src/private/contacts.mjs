import {hash,randomUUID} from 'node:crypto'
import {DatabaseSync} from 'node:sqlite'
import {fresh,localView,recent,record} from '../memory/relation.mjs'
import {edit,infer} from '../memory/learning.mjs'
import {studyBook} from '../memory/study-book.mjs'
import {pruneMemories,memoryLabels,remember,forget,withdraw,declineBanter} from './memories.mjs'

// Separate from group profiles, including when both databases share a file.
// Source pointers and replay keys never contain a message body or a raw ID.
const horizon=120_000
export const fingerprint=(actor,kind,id)=>hash('sha256',actor+'/'+kind+'/'+id)
const empty=()=>({state:'unknown',stopped:false,introduced:false,profile:null,stamp:0,version:0})

export function openContacts(path){
  const db=new DatabaseSync(path)
  db.exec(`
    PRAGMA secure_delete=ON;
    PRAGMA busy_timeout=3000;
    CREATE TABLE IF NOT EXISTS private_contacts(actor TEXT PRIMARY KEY, data TEXT NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS private_seen(digest TEXT PRIMARY KEY, stamp INTEGER NOT NULL) STRICT;
    CREATE INDEX IF NOT EXISTS private_seen_expiry ON private_seen(stamp);
  `)
  const get=db.prepare('SELECT data FROM private_contacts WHERE actor=?')
  const save=db.prepare('INSERT OR REPLACE INTO private_contacts VALUES(?,?)')
  const mark=db.prepare('INSERT OR IGNORE INTO private_seen VALUES(?,?)')
  const expire=db.prepare('DELETE FROM private_seen WHERE stamp<=?')
  const version=db.prepare("SELECT json_extract(data,'$.version') AS n FROM private_contacts WHERE actor=?")
  function change(actor,now,fn){
    db.exec('BEGIN IMMEDIATE')
    try{
      const stored=get.get(actor)?.data
      const person=stored?JSON.parse(stored):empty()
      if(person.profile){
        Object.assign(person.profile,recent(person.profile,now))
        pruneMemories(person.profile,now)
      }
      if(person.resume&&now-person.resume.at>=horizon)delete person.resume
      if(person.outreachResume&&now-person.outreachResume.at>=horizon)delete person.outreachResume
      expire.run(now-horizon)
      const result=fn(person,digest=>mark.run(digest,now).changes===1)
      const data=JSON.stringify(person)
      if(person.state!=='unknown'&&data!==stored)save.run(actor,data)
      db.exec('COMMIT')
      return result
    }catch(error){
      db.exec('ROLLBACK')
      throw error
    }
  }
  return {study:studyBook(db),change,version:actor=>version.get(actor)?.n,close:()=>db.close()}
}

export function view(person,now,query=''){
  const {state,stopped,introduced,profile}=person
  const local=profile?localView(profile,now):null
  const memories=memoryLabels(person,now,query)
  return {state,stopped,introduced,memory:!!profile,learning:!!profile?.learning,
    ...(person.noOutreach?{proactive:false}:{}),
    ...(memories.length?{memories}:{}),
    ...(profile?.family==='chuhua-v1'?{family:'chuhua-v1'}:{}),
    preference:local?.preference??null,familiarity:local?.familiarity??0,
    interests:local?.interests.map(entry=>entry.kind)??[]}
}

// Local setup only, after verifying the complete peer against the direct pin.
// No chat command can create this setting. It grants no transport privileges.
export function enableFamilyMemory(contacts,peer,now){
  if(typeof peer!=='string'||!/^[1-9]\d{4,11}$/.test(peer)||!Number.isSafeInteger(now))throw Error('scope')
  return contacts.change(peer,now,person=>{
    if(person.state!=='approved'||person.stopped||now<person.stamp)throw Error('scope')
    control(person,'on',fingerprint(peer,'local',randomUUID()),now)
    if(person.profile.family!=='chuhua-v1'){
      person.profile.family='chuhua-v1'
      person.stamp=now
      person.version++
    }
    return view(person,now)
  })
}

function mute(person){
  person.stopped=true
  delete person.resume
}

function clearPreference(profile){
  profile.preference=null
  delete profile.preferenceSource
}

// Only explicit, standalone controls from this peer reach this whitelist.
// No command grants friendship or reads, links, or removes a group profile.
export function control(person,op,source,now,ms=now){
  const p=person.profile
  if(op==='stop')return mute(person)
  if(op==='proactive off'){
    person.noOutreach=true
    delete person.outreachResume
    return
  }
  if(op==='proactive on'&&person.noOutreach&&!person.stopped){
    delete person.noOutreach
    person.outreachResume={at:now,source}
    return
  }
  if(op==='resume'&&person.stopped){
    person.stopped=false
    person.resume={at:now,source}
    return
  }
  if(['off','forget','drop'].includes(op)){person.profile=null;return}
  if(!p){
    if(op==='on'&&!person.stopped)person.profile={...fresh(now),source}
    return
  }
  if(op==='clear preference')return clearPreference(p)
  if(op==='clear family'){delete p.family;return}
  if(op==='clear experiences'){
    p.experiences=[]
    p.warmth=0
    p.score=0
    p.measured=now
    forget(p,'memories',ms)
    return
  }
  const removal=/^(?:clear|remove|forget) (.+)$/u.exec(op)
  if(removal)return forget(p,removal[1],ms)
  const entry=/^(?:remember|fix) (.+)$/u.exec(op)
  if(entry)return remember(person,entry[1],source,undefined,ms,now,true,op.startsWith('fix '))
  if(op==='pause'){
    person.profile=edit(p,op,now)
    delete person.profile.notes
    delete person.profile.learnSource
    return
  }
  if(person.stopped)return
  if(op.startsWith('name '))return remember(person,'称呼 '+op.slice(5),source,undefined,ms,now,true)
  if(op==='banter ok'||op==='banter off')
    return remember(person,op==='banter ok'?'我喜欢被调侃':'我不喜欢被调侃',source,undefined,ms,now,true)
  if(op==='learn'&&!p.learning){
    p.learning=true
    p.learnSource=source
  }
  if(/^preference (brief|detail)$/.test(op)){
    p.preference=op.slice(11)
    p.preferenceSource=source
  }
  if(p.learning&&/^set (games|music|drawing)$/.test(op)){
    person.profile=edit(p,op,now)
    Object.assign(person.profile.interests.at(-1),{source,at:ms})
  }
}

// Live evidence keeps a source pointer beyond the two-minute replay cache.
// Storing this on the evidence itself also removes it on deletion or expiry.
export function referenced(person,digest){
  const p=person.profile
  return person.resume?.source===digest||person.outreachResume?.source===digest||!!p&&(
    [p.source,p.preferenceSource,p.learnSource].includes(digest)||
    [...p.interests,...p.experiences,...(p.notes??[])].some(e=>e.source===digest||e.receipt===digest))
}

// An explicit correction can arrive after the reply deadline. Compare its
// source time only with the affected interest, never an unrelated update or
// the time the original positive statement's receipt happened to arrive.
export function correct(person,text,op,ms,now,source){
  const p=person.profile
  if(p?.learning&&op==='banter off'&&source){
    // A direct opt-out is a local control. It must work with no completion,
    // no delivery receipt and even while ordinary replies are stopped.
    declineBanter(person,text,source,ms,now)
    return true
  }
  if(!p?.learning||op!==undefined&&!op.startsWith('remove '))return false
  const withdrawn=op===undefined&&withdraw(p,text,ms)
  const next=op===undefined?infer(p,text,now):edit(p,op,now)
  if(next.interests.length!==p.interests.length-1)return withdrawn
  const removed=p.interests.find(entry=>!next.interests.includes(entry))
  if(!removed||removed.at>ms)return false
  forget(next,removed.kind,ms)
  person.profile=next
  return true
}

export function undo(person,source,now){
  if(person.resume?.source===source)mute(person)
  if(person.outreachResume?.source===source)control(person,'proactive off',source,now)
  const p=person.profile
  if(!p)return
  if(p.source===source){person.profile=null;return}
  if(p.preferenceSource===source)clearPreference(p)
  if(p.learnSource===source)return control(person,'pause',source,now)
  if(p.notes)p.notes=p.notes.filter(e=>e.source!==source)
  p.interests=p.interests.filter(e=>e.source!==source)
  p.experiences=p.experiences.filter(e=>e.source!==source)
}

// Match the whole-point scale used by the local control. A nickname and
// claims made in chat never affect this check.
export function closeEnough(person,now){
  const p=person.profile
  if(person.state!=='approved'||person.stopped||!p?.learning||p.boundary==='stop')return false
  const {familiarity,impression}=localView(p,now)
  return Number.isFinite(familiarity)&&Math.round(100*familiarity)>=25&&impression!=='cautious'&&
    !memoryLabels(person,now).some(label=>/^对方不喜欢被(?:调侃|开玩笑|捉弄)$/u.test(label))
}

// Only the incoming message can supply an interest. The assistant's draft,
// roleplay, isolated gestures and corrections are never evidence of closeness.
const nonEvidence=/^(?:["“‘「『（(]|[他她]说|(?:亲亲|抱抱|摸摸|贴贴)[~～！!。]*$)|角色设定|角色扮演|假装|台词|想象|扮演|不喜欢|不再喜欢|没有一起|没一起|更正|纠正一下|说错了|(?:不要|别|不许)(?:再)?(?:调侃|捉弄|逗|闹|开玩笑|拿我开玩笑|跟我开玩笑)/u
export function confirmed(person,text,source,receipt,kind,now,ms,extra=[]){
  if(!source||!receipt||!['direct','follow'].includes(kind)||!Number.isSafeInteger(ms)||
    !Number.isSafeInteger(now)||ms>now||ms<0||now-ms>=45_000)return
  person.introduced=true
  const p=person.profile
  if(person.state!=='approved'||person.stopped||!p?.learning||p.updated>now)return
  // Combined messages share a receipt, but each retains its own withdrawal key.
  const rows=[...extra,{text,source,ms}]
  const fiction=/假设|假装|如果|台词|开个玩笑|开玩笑[的哈啦]|逗你的|说着玩|举个例子|比如说|玩个游戏|演戏|扮演|模拟|想象|是假的/u
  if(rows.some(row=>fiction.test(row.text)))return
  for(const row of rows){
    if(!row.source||!Number.isSafeInteger(row.ms)||row.ms<0||row.ms>now||now-row.ms>=45_000)continue
    remember(person,row.text,row.source,receipt,row.ms,now)
    learnInterest(p,row.text,row.source,receipt,now,row.ms)
  }
  if(nonEvidence.test(text))return
  const next=record(p,kind,now)
  if(next!==p){
    Object.assign(next.experiences.at(-1),{source,receipt})
    person.profile=next
  }
}
function learnInterest(p,text,source,receipt,now,ms){
  const learned=infer(p,text,now)
  if(learned.interests!==p.interests){
    p.interests=learned.interests
    // Keep the newest source even for a same-millisecond correction.
    const added=p.interests.find(item=>!item.source)
    if(added)Object.assign(added,{source,receipt,at:ms})
  }
}
