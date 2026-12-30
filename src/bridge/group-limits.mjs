import {createHash} from 'node:crypto'
import {DatabaseSync} from 'node:sqlite'

const account=id=>typeof id==='string'&&/^[1-9]\d{4,11}$/.test(id)
const digest=(type,id)=>createHash('sha256').update('qq-rate:'+type+':'+id).digest()
const windowMs=60_000

// Each attempt has one rolling window. Compare the actor's total across all
// rooms to the threshold for the destination, including on a room switch.
// Unknown outcomes keep their slots. Calls and sends never charge each other.
export function openGroupLimits(path,{extra=false,now=Date.now}={}){
  if(typeof path!=='string'||!path||typeof extra!=='boolean'||typeof now!=='function')
    throw Error('group limits')
  const caps={
    call:{person:extra?4:6,room:extra?8:10,total:20},
    send:{person:extra?3:5,room:extra?6:8,total:16}
  }
  const db=new DatabaseSync(path)
  try{
    db.exec(`
      PRAGMA busy_timeout = 500;
      PRAGMA secure_delete = ON;
      CREATE TABLE IF NOT EXISTS group_rate (
        kind TEXT NOT NULL CHECK(kind IN ('call','send')),
        room BLOB NOT NULL CHECK(length(room)=32),
        person BLOB NOT NULL CHECK(length(person)=32),
        at INTEGER NOT NULL CHECK(at>=0)
      ) STRICT;
    `)
    const prune=db.prepare('DELETE FROM group_rate WHERE at <= ?')
    const usage=db.prepare(`
      SELECT COUNT(*) FILTER (WHERE person=?) AS person,
             COUNT(*) FILTER (WHERE room=?) AS room,
             COUNT(*) AS total, MAX(at) AS latest
      FROM group_rate WHERE kind=?
    `)
    const add=db.prepare('INSERT INTO group_rate(kind,room,person,at) VALUES(?,?,?,?)')
    return {
      take(kind,group,actor){
        if(!db.isOpen||(kind!=='call'&&kind!=='send')||!account(group)||!account(actor))return false
        try{
          // Read the clock and check all three counters under the same writer
          // lock. A rollback of the system clock cannot age out a newer slot.
          db.exec('BEGIN IMMEDIATE')
          const ms=now()
          if(!Number.isSafeInteger(ms)||ms<0)throw Error('clock')
          prune.run(ms-windowMs)
          const room=digest('room',group),person=digest('person',actor)
          const used=usage.get(person,room,kind),cap=caps[kind]
          const allowed=(used.latest===null||used.latest<=ms)&&used.person<cap.person&&
            used.room<cap.room&&used.total<cap.total&&add.run(kind,room,person,ms).changes===1
          db.exec('COMMIT')
          return allowed
        }catch{
          if(db.isTransaction)db.exec('ROLLBACK')
          return false
        }
      },
      close(){if(db.isOpen)db.close()}
    }
  }catch(error){
    db.close()
    throw error
  }
}
