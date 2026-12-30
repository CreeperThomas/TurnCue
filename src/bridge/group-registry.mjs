// The two signed desktop workers share only room permissions and liveness.
// Neither message bodies, nicknames, credentials nor private conversations belong here.
import {DatabaseSync} from 'node:sqlite'
import {hash} from 'node:crypto'
import {privateFile} from './channel.mjs'

const account=id=>typeof id==='string'&&/^[1-9]\d{4,11}$/.test(id)
const digest=value=>hash('sha256',value)
const maxExtra=6
const returnWindow=15*60_000
const message=id=>typeof id==='string'&&/^-?[1-9]\d{0,15}$/.test(id)&&Number.isSafeInteger(Number(id))

export function openGroupRegistry(bot,peer,{path=privateFile('group-control.sqlite'),now=Date.now}={}){
  if(!account(bot)||(peer!==undefined&&(!account(peer)||peer===bot)))throw Error('scope')
  const db=new DatabaseSync(path)
  db.exec(`
    PRAGMA busy_timeout=1200;
    PRAGMA secure_delete=ON;
    CREATE TABLE IF NOT EXISTS chat_groups(
      bot TEXT NOT NULL,room TEXT NOT NULL,home INTEGER NOT NULL CHECK(home IN(0,1)),
      active INTEGER NOT NULL CHECK(active IN(0,1)),epoch INTEGER NOT NULL CHECK(epoch>0),
      pulse INTEGER NOT NULL DEFAULT 0, fault INTEGER NOT NULL DEFAULT 0,
      natural_epoch INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(bot,room)) STRICT;
    CREATE UNIQUE INDEX IF NOT EXISTS only_home ON chat_groups(bot) WHERE home=1;
    CREATE TABLE IF NOT EXISTS group_commands(
      seq INTEGER PRIMARY KEY AUTOINCREMENT, fingerprint TEXT NOT NULL UNIQUE, stamp INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS group_optouts(
      actor TEXT PRIMARY KEY, resume_source TEXT UNIQUE, stamp INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS group_arrivals(
      bot TEXT NOT NULL, room TEXT NOT NULL, epoch INTEGER NOT NULL DEFAULT 0,
      state TEXT NOT NULL CHECK(state IN('armed','pending','attempted','cancelled')),
      started INTEGER NOT NULL DEFAULT 0,
      prepared INTEGER NOT NULL DEFAULT 1 CHECK(prepared IN(0,1)), PRIMARY KEY(bot,room)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS group_returns(
      bot TEXT NOT NULL, room TEXT NOT NULL, epoch INTEGER NOT NULL,
      deadline INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(bot,room)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS consent_events(
      source TEXT PRIMARY KEY, stamp INTEGER NOT NULL
    ) STRICT;
  `)
  // An older registration only authorized addressed text from opted-in members.
  // Preserve the home and require a fresh admin start before widening any other room.
  transact(()=>{
    if(!db.prepare('PRAGMA table_info(chat_groups)').all().some(c=>c.name==='natural_epoch'))
      db.exec('ALTER TABLE chat_groups ADD COLUMN natural_epoch INTEGER NOT NULL DEFAULT 0')
    // All pre-upgrade arrival rows came from explicit local preparation.
    if(!db.prepare('PRAGMA table_info(group_arrivals)').all().some(c=>c.name==='prepared'))
      db.exec('ALTER TABLE group_arrivals ADD COLUMN prepared INTEGER NOT NULL DEFAULT 1 CHECK(prepared IN(0,1))')
    db.exec(`
      UPDATE chat_groups SET active=0,pulse=0 WHERE home=0 AND active=1 AND natural_epoch<>epoch;
      DROP TRIGGER IF EXISTS consent_revoked;
      DROP TRIGGER IF EXISTS consent_removed;
      DROP TABLE IF EXISTS group_consent;
    `)
  })
  // A still-running old private worker could change the epoch after migration.
  const select=`SELECT bot,room,home,CASE WHEN home=1 OR natural_epoch=epoch THEN active ELSE 0 END active,
    epoch,pulse,fault FROM chat_groups WHERE bot=?`
  const room=db.prepare(select+' AND room=?')
  const home=db.prepare(select+' AND home=1')
  const all=db.prepare(select+' ORDER BY home DESC,room')
  const mark=db.prepare('UPDATE chat_groups SET pulse=? WHERE bot=? AND room=? AND epoch=? AND active=1')
  const disable=db.prepare('UPDATE chat_groups SET active=0,pulse=0,fault=1 WHERE bot=? AND room=? AND epoch=? AND home=0')
  const insert=db.prepare('INSERT INTO chat_groups(bot,room,home,active,epoch,natural_epoch) VALUES(?,?,?,1,?,?)')
  // The one-shot greeting is independent of local permission to load room notes.
  const offered=db.prepare('SELECT epoch,state,started,prepared FROM group_arrivals WHERE bot=? AND room=?')
  const cancelArrival=db.prepare("UPDATE group_arrivals SET state='cancelled' WHERE bot=? AND (room=? OR ?='all') AND state='pending'")
  const cancelReturn=db.prepare("DELETE FROM group_returns WHERE bot=? AND (room=? OR ?='all')")
  const returnState=db.prepare('SELECT deadline FROM group_returns WHERE bot=? AND room=? AND epoch=?')
  function transact(fn){
    db.exec('BEGIN IMMEDIATE')
    try{const result=fn();db.exec('COMMIT');return result}
    catch(e){if(db.isTransaction)db.exec('ROLLBACK');throw e}
  }
  const rooms=()=>all.all(bot)
  const label=g=>g.home?'测试群':'尾号'+g.room.slice(-4)
  function command(action,target,source){
    if(!peer||!['list','start','stop','remove'].includes(action)||
       !(action==='list'?target==='':account(target)||action==='stop'&&target==='all')||
       !message(source))
      throw Error('scope')
    return transact(()=>{
      const stamp=now()
      db.prepare('DELETE FROM group_commands WHERE stamp<?').run(stamp-86400_000)
      const seen=db.prepare('INSERT OR IGNORE INTO group_commands(fingerprint,stamp) VALUES(?,?)')
        .run(digest([bot,peer,source].join('/')),stamp)
      if(!seen.changes)return '这条指令已处理'
      // Distinct, monotone versions invalidate every old worker, including on delete + re-enrol.
      const epoch=Number(seen.lastInsertRowid)+1
      if(!home.get(bot))return '请先连接原测试群'
      if(action==='list'){
        return rooms().map(g=>{
          const state=label(g)+(g.fault?'核验失败已停':!g.active?'已停':
            g.pulse&&stamp>=g.pulse&&stamp-g.pulse<25000?'在线':'待连接')
          if(g.home||g.fault)return state
          const deadline=returnState.get(bot,g.room,g.epoch)?.deadline
          if(!g.active&&deadline===0)return state+'（下次仅文字15分钟）'
          if(g.active&&deadline>stamp&&deadline-stamp<=returnWindow)
            return state+'（仅文字还剩'+Math.ceil((deadline-stamp)/60000)+'分钟）'
          return state
        }).join('，')
      }
      if(target==='all'){
        cancelArrival.run(bot,target,target)
        cancelReturn.run(bot,target,target)
        db.prepare('UPDATE chat_groups SET active=0,epoch=?,pulse=0,fault=0 WHERE bot=?').run(epoch,bot)
        return '所有群已停，私聊保留，已提交的消息可能仍会送达'
      }
      const current=room.get(bot,target)
      if(action==='start'){
        if(current?.active)return label(current)+'已开启，请查群状态'
        if(!current){
          if(rooms().length>=maxExtra+1)return '新群已达上限，请先移除不用的群'
          insert.run(bot,target,0,epoch,epoch)
          if(target!==bot){
            db.prepare("INSERT OR IGNORE INTO group_arrivals(bot,room,state,prepared) VALUES(?,?,'armed',0)")
              .run(bot,target)
            if(db.prepare(`UPDATE group_arrivals SET state='pending',epoch=?,started=?
                WHERE bot=? AND room=? AND state='armed'`).run(epoch,stamp,bot,target).changes)
              return label({room:target})+'已登记，核验通过后我会用纯文字自我介绍一次。请告知群友我是 AI，相关文字由 Packy 处理，可随时停聊'
          }
        }else db.prepare('UPDATE chat_groups SET active=1,epoch=?,natural_epoch=?,pulse=0,fault=0 WHERE bot=? AND room=?')
          .run(epoch,epoch,bot,target)
        // Only the next start from this exact paused epoch consumes the local request.
        if(current&&!current.home&&!current.fault&&
          db.prepare('UPDATE group_returns SET epoch=?,deadline=? WHERE bot=? AND room=? AND epoch=? AND deadline=0')
            .run(epoch,stamp+returnWindow,bot,target,current.epoch).changes)
          return label(current)+'已登记，等待核验。前 15 分钟只接点名和续聊，先不发图。请告知群友我是 AI，相关文字由 Packy 处理，可随时停聊'
        return label(current??{room:target})+(current?.home?'已恢复，请等在线确认':'已登记，等待核验。请告知群友我是 AI，会自然接话，相关文字由 Packy 处理，可随时停聊')
      }
      if(!current)return '该群未登记'
      cancelArrival.run(bot,target,target)
      cancelReturn.run(bot,target,target)
      if(action==='remove'&&!current.home){
        // Remember a legacy room without ever granting a retrospective greeting.
        db.prepare("INSERT OR IGNORE INTO group_arrivals(bot,room,state,prepared) VALUES(?,?,'cancelled',0)")
          .run(bot,target)
        db.prepare('DELETE FROM chat_groups WHERE bot=? AND room=?').run(bot,target)
        return label(current)+'已移出白名单，不会退出QQ群'
      }
      db.prepare('UPDATE chat_groups SET active=0,epoch=?,pulse=0,fault=0 WHERE bot=? AND room=?')
        .run(epoch,bot,target)
      return label(current)+'已停，保留绑定，已提交的消息可能仍会送达'
    })
  }
  return {
    command,rooms,
    // Only the original host channel can establish the authenticated home.
    ensureHome(id){
      if(peer||!account(id))throw Error('scope')
      return transact(()=>{
        const prior=home.get(bot)
        if(prior&&prior.room!==id)throw Error('scope')
        if(!prior)insert.run(bot,id,1,1,0)
        return home.get(bot)
      })
    },
    activeEpoch(id){
      const row=room.get(bot,id)
      return row?.active===1?row.epoch:0
    },
    current(id,epoch){
      const row=room.get(bot,id)
      return row?.active===1&&row.epoch===epoch
    },
    prepareArrival(id){
      if(peer||!account(id)||id===bot)throw Error('scope')
      return transact(()=>{
        if(!home.get(bot)||room.get(bot,id)||offered.get(bot,id))return false
        return db.prepare("INSERT INTO group_arrivals(bot,room,state) VALUES(?,?,'armed')").run(bot,id).changes===1
      })
    },
    prepareReturn(id,pausedEpoch){
      if(peer||!account(id)||id===bot||!Number.isSafeInteger(pausedEpoch)||pausedEpoch<=0)throw Error('scope')
      return transact(()=>db.prepare(`INSERT OR IGNORE INTO group_returns(bot,room,epoch)
        SELECT g.bot,g.room,g.epoch FROM chat_groups g JOIN group_arrivals a USING(bot,room)
        WHERE g.bot=? AND g.room=? AND g.epoch=? AND g.home=0 AND g.active=0 AND g.fault=0
          AND a.state='attempted'`).run(bot,id,pausedEpoch).changes===1)
    },
    arrival(id,epoch){
      if(peer||!account(id))throw Error('scope')
      const initial=offered.get(bot,id)
      if(!initial||!initial.started)return
      const pending=()=>{
        const grant=offered.get(bot,id),active=room.get(bot,id)
        const age=now()-grant?.started
        return grant?.state==='pending'&&grant.epoch===epoch&&age>=0&&age<120_000&&
          active?.home===0&&active.active===1&&active.epoch===epoch
      }
      return {
        pending,
        prepared:initial.prepared===1,
        started:initial.started,
        claim:()=>transact(()=>pending()&&db.prepare(`UPDATE group_arrivals SET state='attempted'
          WHERE bot=? AND room=? AND epoch=? AND state='pending'`).run(bot,id,epoch).changes===1)
      }
    },
    admission(id,epoch){
      if(peer||!account(id))throw Error('scope')
      const current=()=>{
        const row=room.get(bot,id)
        return row?.home===0&&row.active===1&&row.epoch===epoch
      }
      const key=value=>digest([bot,id,value].join('/'))
      // Default participation requires no per-person record. A durable opt-out is
      // keyed to this bot, room and speaker, independent of restarts and room epochs.
      // Only a successful resume needs a temporary pointer for recall.
      const blocked=db.prepare('SELECT 1 FROM group_optouts WHERE actor=? AND resume_source IS NULL')
      const block=db.prepare('INSERT OR REPLACE INTO group_optouts(actor,stamp) VALUES(?,?)')
      const resume=db.prepare('UPDATE group_optouts SET resume_source=?,stamp=? WHERE actor=? AND resume_source IS NULL')
      const undo=db.prepare('UPDATE group_optouts SET resume_source=NULL WHERE resume_source=?')
      const remember=db.prepare('INSERT OR IGNORE INTO consent_events(source,stamp) VALUES(?,?)')
      const cutoff=now()-86400_000
      db.prepare('DELETE FROM group_optouts WHERE resume_source IS NOT NULL AND stamp<=?').run(cutoff)
      db.prepare('DELETE FROM consent_events WHERE stamp<=?').run(cutoff)
      const deadline=returnState.get(bot,id,epoch)?.deadline
      return {
        current,
        get returnUntil(){
          const ms=now()
          return deadline>ms&&deadline-ms<=returnWindow&&current()?deadline:0
        },
        allowed(actor){
          return account(actor)&&actor!==bot&&current()&&!blocked.get(key(actor))
        },
        accept(actor,source){
          if(!account(actor)||actor===bot||!message(source))return false
          return transact(()=>{
            if(!current()||!remember.run(key(source),now()).changes)return false
            resume.run(key(source),now(),key(actor));return true
          })
        },
        revoke(actor){
          if(account(actor)&&actor!==bot)transact(()=>{if(current())block.run(key(actor),now())})
        },
        recall(source){
          if(!message(source))return
          transact(()=>{
            if(!current())return
            remember.run(key(source),now())
            undo.run(key(source))
          })
        }
      }
    },
    pulse(id,epoch,online=true){mark.run(online?now():0,bot,id,epoch)},
    fault(id,epoch){
      transact(()=>{
        if(!disable.run(bot,id,epoch).changes)return
        cancelArrival.run(bot,id,id)
        cancelReturn.run(bot,id,id)
      })
    },
    close(){db.close()}
  }
}
