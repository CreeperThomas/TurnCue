import {createHmac} from 'node:crypto'

const day=86400000
const validId=x=>typeof x==='string'&&/^-?[1-9]\d{0,15}$/.test(x)&&Number.isSafeInteger(Number(x))
const features={short:2,casual:4,tilde:8,aside:16,playful:32,quote:64,picture:128,split:256}

// Explicit local configuration only. A QQ command cannot activate this reader.
export function configureManualStyle(db,enabled,{learn=false,examples=[],now=Date.now()}={}){
  const info=db.prepare('SELECT salt FROM room_orientation WHERE singleton=1').get()
  if(typeof enabled!=='boolean'||!info||typeof learn!=='boolean'||!Number.isSafeInteger(now)||
     !valid(examples,now,day)||!enabled&&(learn||examples.length))
    throw Error('unprepared room')
  db.exec('BEGIN IMMEDIATE')
  try{
    db.exec('CREATE TABLE IF NOT EXISTS manual_style(id INTEGER PRIMARY KEY CHECK(id=1),enabled INTEGER NOT NULL CHECK(enabled IN(0,1)),learn INTEGER NOT NULL CHECK(learn IN(0,1))) STRICT;'+
      'CREATE TABLE IF NOT EXISTS manual_samples(sample TEXT PRIMARY KEY,day INTEGER NOT NULL,flags INTEGER NOT NULL CHECK(flags BETWEEN 1 AND 511)) STRICT;')
    db.prepare('INSERT OR REPLACE INTO manual_style VALUES (1,?,?)').run(+enabled,+learn)
    if(!enabled)db.exec('DELETE FROM manual_samples')
    const add=db.prepare('INSERT OR IGNORE INTO manual_samples VALUES (?,?,?)')
    for(const {id,time,flags} of examples)if(flags)add.run(sampleKey(info.salt,id),Math.floor(time*1000/day),flags)
    db.exec('COMMIT')
  }catch(e){db.exec('ROLLBACK');throw e}
}

const sampleKey=(salt,id)=>createHmac('sha256',salt).update('manual/'+id).digest('hex')
function valid(rows,ms,window=125000){
  if(!Array.isArray(rows)||rows.length>12)return false
  const ids=new Set()
  for(const r of rows){
    if(!r||Object.keys(r).sort().join(',')!=='flags,id,time'||!validId(r.id)||ids.has(r.id)||
       !Number.isSafeInteger(r.time)||r.time*1000>ms+2000||r.time*1000<ms-window||
       !Number.isInteger(r.flags)||r.flags<0||r.flags>511||
       (r.flags!==0&&r.flags!==128&&(!(r.flags&1)||(r.flags&128))))return false
    ids.add(r.id)
  }
  return true
}

// The isolated account supplies only timestamp, message ID and a fixed bit mask.
// Retain a room-specific digest for deduplication and recall, never the ID or text.
export function openManualStyle(db,{salt,now,readActivity}){
  if(!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='manual_style'").get())return
  const enabled=db.prepare('SELECT enabled,learn FROM manual_style WHERE id=1')
  const active=()=>db.isOpen&&enabled.get()?.enabled===1
  if(!active())return
  const add=db.prepare('INSERT OR IGNORE INTO manual_samples VALUES (?,?,?)')
  const drop=db.prepare('DELETE FROM manual_samples WHERE sample=?')
  const trim=db.prepare('DELETE FROM manual_samples WHERE day<? OR sample IN (SELECT sample FROM manual_samples ORDER BY day DESC,rowid DESC LIMIT -1 OFFSET 64)')
  const list=db.prepare('SELECT flags FROM manual_samples WHERE day>=?')
  const key=id=>sampleKey(salt,id)
  const ignored=new Map()
  const recent=new Map()
  const start=now()
  let until=0,pending,onTakeover,verifiedAt
  function exclude(id){
    if(!validId(id))return
    recent.delete(id)
    ignored.set(id,now())
    if(db.isOpen)drop.run(key(id))
  }
  function consume(rows,ms){
    recent.clear()
    if(!valid(rows,ms))return false
    const today=Math.floor(ms/day)
    for(const [id,at] of ignored)if(ms-at>180000)ignored.delete(id)
    let latest=until
    const learn=enabled.get()?.learn===1
    for(const {id,time,flags} of rows){
      if(ignored.has(id))continue
      // The QQ timestamp has one-second resolution. A missed acknowledgement
      // from a prior session can briefly silence us but cannot teach a style.
      latest=Math.max(latest,(time+31)*1000)
      if(time*1000>=start&&time*1000<=ms)recent.set(id,time*1000)
      if(learn&&time*1000>=start&&flags!==0)add.run(key(id),Math.floor(time*1000/day),flags)
    }
    trim.run(today-29)
    if(latest>until){
      until=latest
      if(ms<until)onTakeover?.()
    }
    return true
  }
  async function poll(){
    if(!active())return true
    const data=await readActivity()
    if(!db.isOpen)return false
    if(!active())return true
    return data?.ok===true&&consume(data.self,now())
  }
  function refresh(){
    pending??=poll().catch(()=>false).then(ok=>{
      verifiedAt=ok?now():undefined
      if(!ok)recent.clear()
      return ok
    }).finally(()=>{pending=undefined})
    return pending
  }
  function cadence(){
    if(!active())return
    const all=list.all(Math.floor(now()/day)-29)
    const texts=all.filter(r=>r.flags&1)
    if(texts.length<(enabled.get()?.learn===1?4:3))return
    const result={}
    for(const [trait,bit] of Object.entries(features)){
      const samples=trait==='picture'?all:texts
      const count=samples.filter(r=>r.flags&bit).length
      const min=trait==='short'||trait==='casual'?2/3:0.4
      if(count>=2&&count>=samples.length*min)result[trait]=true
    }
    if(result.quote&&result.short&&result.casual)result.lightReply=true
    if(Object.keys(result).length)return result
  }
  function owns(id,at){
    const sent=recent.get(id)
    return sent!==undefined&&at>=sent&&at-sent<120000&&active()
  }
  return {refresh,cadence,owns,automated:exclude,recall:exclude,
    verified(){
      const age=now()-verifiedAt
      return age>=0&&age<40000
    },
    references(id,at){
      return at>=until&&owns(id,at)
    },
    // A verified quote can wait for a handoff already in progress.
    // A newer manual answer supersedes it, including during that wait.
    replyAt(received){
      if(!active()||received>=until)return received
      if(received>=until-31000)return until
    },
    onTakeover(fn){onTakeover=fn},
    async guard(received){
      if(!await refresh()||!db.isOpen)return false
      return !active()||received>=until&&now()>=until
    }}
}
