import {DatabaseSync} from 'node:sqlite'
import {createBook} from './book.mjs'
import {openStore} from './store.mjs'
import {infer} from './learning.mjs'
import {groupInterests as interests,groupMoments as moments,regular,
  groupEvent,addEvent,eventKind,groupHighlights} from './group.mjs'
import {aliasKey,aliasName} from './relationships.mjs'
import {fresh,record,recent,localView} from './relation.mjs'

const actorId = s => typeof s === 'string' && /^[1-9]\d{0,19}$/.test(s)
const group = /^G:[1-9]\d{0,19}$/
export const quiet = /^(?:(?:小?云雀|雲雀)[，,\s]*)?(?:请)?(?:你)?(?:先)?(?:闭嘴|(?:别|不要)(?:再)?(?:理我|回我|回复我|打扰我|跟我说话|和我说话|说话|烦我))(?:了|啦|吧)?[。！!，,～~\s]*$/u
// Skip playacting, corrections and isolated gestures. A real back-and-forth
// earns the same credit regardless of tone. No intimacy is inferred.
const nonEvidence = /^(?:["“‘「『（(]|[他她]说|(?:亲亲|抱抱|摸摸)[~～！!。]*$)|角色设定|假装|台词|想象|扮演|不喜欢|不再喜欢|没有一起|没一起/u
const resumeWindow = 120_000
const validTime = now => Number.isSafeInteger(now) && now >= 0
const removal = /^(?:off|forget|pause|erase-all|drop|remove|clear|unlink|unshare|banter off)(?: |$)/
const kinds = view => [...(view.interests ?? []), ...(view.moments ?? [])]
const messageId = id => Number.isSafeInteger(id) ? String(id) :
  typeof id === 'string' && /^(?:0|-?[1-9]\d{0,19})$/.test(id) ? id : null

// Only these fields may cross the boundary to the model.
function context(view,local,text,now) {
  if (!view.interests) return {}
  const result = {
    interests: view.interests.map(v=>v.kind).filter(k=>interests.includes(k)),
    moments: view.moments.map(v=>v.kind).filter(k=>moments.includes(k)||eventKind(k)),
    familiarity: Math.min(1,Math.max(0,view.familiarity)),
    impression: ['warming','cautious'].includes(view.impression) ? view.impression : 'neutral'
  }
  // A linked group can supply ordinary familiarity but never the evidence
  // for personal banter, recollections, a nickname or special treatment.
  if (local?.learning && local.boundary!=='stop') {
    if (local.banter!=='off' && regular(localView(local,now))) result.regular = true
    if (['ok','off'].includes(local.banter)) result.banter = local.banter
    if (aliasName(local.name)) result.aliasKey = local.name
    const highlights=groupHighlights(view.moments,text)
    if (highlights.length) result.highlights=highlights
  }
  if (['brief','detail'].includes(view.preference)) result.preference = view.preference
  return result
}

export function openMembers(path=':memory:') {
  // One connection owns both the member transaction and any enclosing group transaction.
  const db = path instanceof DatabaseSync ? path : new DatabaseSync(path)
  const store = openStore(db)
  const book = createBook(store)
  db.exec(`
    CREATE TABLE IF NOT EXISTS member_stops(
      origin TEXT NOT NULL, actor TEXT NOT NULL, since INTEGER NOT NULL,
      PRIMARY KEY(origin,actor)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS member_resume_window(
      origin TEXT NOT NULL, actor TEXT NOT NULL, source TEXT NOT NULL, stamp INTEGER NOT NULL,
      PRIMARY KEY(origin,actor)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS member_sources(
      origin TEXT NOT NULL, actor TEXT NOT NULL, kind TEXT NOT NULL, source TEXT NOT NULL, stamp INTEGER NOT NULL,
      PRIMARY KEY(origin,actor,kind)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS source_lookup ON member_sources(origin,source);
  `)
  // Upgrade profiles written before stop preferences had an independent lifetime.
  db.exec(`INSERT INTO member_stops(origin,actor,since)
    SELECT origin,actor,json_extract(state,'$.updated') FROM profiles
    WHERE json_extract(state,'$.boundary')='stop'
    ON CONFLICT(origin,actor) DO UPDATE SET since=max(since,excluded.since)`)
  const stop = db.prepare('INSERT INTO member_stops VALUES(?,?,?) ON CONFLICT(origin,actor) DO UPDATE SET since=max(since,excluded.since)')
  const stopped = db.prepare('SELECT since FROM member_stops WHERE origin=? AND actor=?')
  const resume = db.prepare('DELETE FROM member_stops WHERE origin=? AND actor=? AND since<=?')
  const save = db.prepare('INSERT OR REPLACE INTO member_sources VALUES(?,?,?,?,?)')
  const drop = db.prepare('DELETE FROM member_sources WHERE origin=? AND actor=? AND kind=?')
  const clear = db.prepare('DELETE FROM member_sources WHERE origin=? AND actor=?')
  const clearAll = db.prepare('DELETE FROM member_sources WHERE actor=?')
  const sources = db.prepare('SELECT kind,stamp FROM member_sources WHERE origin=? AND actor=?')
  // A person who has never opted in can still recall a resume. Keep only the
  // source of an actual stop → resume transition, outside the profile tables.
  const keepResume = db.prepare('INSERT OR REPLACE INTO member_resume_window VALUES(?,?,?,?)')
  const dropResume = db.prepare('DELETE FROM member_resume_window WHERE origin=? AND actor=?')
  const expireResumes = db.prepare('DELETE FROM member_resume_window WHERE stamp<=?')
  const eraseResumes = db.prepare('DELETE FROM member_resume_window WHERE actor=?')
  const lookup = db.prepare(`SELECT actor,kind,stamp FROM (
    SELECT origin,actor,kind,source,stamp FROM member_sources
    UNION ALL SELECT origin,actor,'resume',source,stamp FROM member_resume_window
  ) WHERE origin=? AND source=?`)

  // Invalidate outstanding receipts even across concurrent handles. A new
  // consent epoch never inherits a ticket issued before deletion or a pause.
  const invalidate = db.prepare(`UPDATE profiles SET state=json_set(state,'$.epoch',hex(randomblob(16)))
    WHERE origin=? AND (actor=? OR ? IS NULL)`)
  const pending = new Map(), seen = new Set()
  const key = (origin,actor) => origin+'/'+actor
  function remember(origin,actor,id) {
    seen.add([origin,actor,id].join('/'))
    if (seen.size>1024) seen.delete(seen.keys().next().value)
  }

  function canLearn(origin,actor,now=Date.now()) {
    if (typeof origin!=='string' || !group.test(origin) || !actorId(actor) || !validTime(now)) return false
    const row = store.read(origin,actor)
    return row?.learning===true && row.boundary!=='stop' && now>=row.updated && !stopped.get(origin,actor)
  }

  // Each live value has at most one source pointer. Replacing a value in the
  // same millisecond still supersedes its old source. A negative correction,
  // stop or deletion is never undone by a late recall.
  const undoCommand = {
    on:'off', learn:'pause', link:'unlink', share:'unshare',
    name:'clear name', preference:'clear preference', banter:'banter off'
  }
  function live(row,kind,stamp) {
    if (!row) return false
    switch (kind) {
      case 'on': return true
      case 'learn': return row.learning
      case 'link': return row.linked
      case 'share': return row.shared
      case 'resume': return row.boundary!=='stop'
      case 'name': case 'preference': return !!row[kind]
      case 'banter': return row.banter==='ok'
    }
    return kinds(row).some(e=>e.kind===kind && e.at===stamp) ||
      (row.experiences??[]).some(e=>e.slot!==undefined && kind==='turn:'+e.slot && e.at===stamp)
  }
  function sync(origin,actor,now,changed,id) {
    let row = store.read(origin,actor)
    if (!row) {clear.run(origin,actor);return}
    const active = recent(row,now)
    if (kinds(active).length!==kinds(row).length || active.experiences.length!==(row.experiences?.length??0)) {
      store.change(origin,actor,now,r=>({...r,...active}))
      row = store.read(origin,actor)
    }
    for (const {kind,stamp} of sources.all(origin,actor))
      if (!live(row,kind,stamp)) drop.run(origin,actor,kind)
    if (!changed || !live(row,changed,now)) return
    if (id!==null) save.run(origin,actor,changed,id,now)
    else drop.run(origin,actor,changed)
  }

  function silence(origin,actor,now) {
    const since = Math.max(now,store.read(origin,actor)?.updated??0)
    dropResume.run(origin,actor)
    stop.run(origin,actor,since)
    book.feedback(origin,actor,'stop',since)
  }
  function recall(origin,actor,id,now) {
    expireResumes.run(now-resumeWindow)
    const rows = lookup.all(origin,id).filter(row=>actor===undefined || actor===row.actor)
    const authors = new Set(rows.map(row=>row.actor))
    for (const ticket of pending.values()) {
      if (ticket.origin===origin && ticket.id===id && (actor===undefined || actor===ticket.actor))
        authors.add(ticket.actor)
    }
    if (authors.size>1) return
    const author = actor ?? authors.values().next().value
    remember(origin,author,id)
    if (author) pending.delete(key(origin,author))
    invalidate.run(origin,author??null,author??null)
    for (const {actor,kind,stamp} of rows) {
      const row = store.read(origin,actor)
      if (kind==='resume') silence(origin,actor,Math.max(now,stamp))
      else if (live(row,kind,stamp)) {
        if (kind.startsWith('turn:')) {
          store.change(origin,actor,now,r=>({...r,
            experiences:r.experiences.filter(e=>'turn:'+e.slot!==kind)}))
        } else book.command(origin,actor,'/memory '+(undoCommand[kind]??'remove '+kind),now)
      }
      drop.run(origin,actor,kind)
    }
    if (author) sync(origin,author,now)
  }

  function rememberTurn(origin,actor,kind,now) {
    let slot
    store.change(origin,actor,now,row=>{
      const next = record(row,kind,now)
      if (next!==row) slot = next.experiences.at(-1).slot
      return next
    })
    if (slot!==undefined) return 'turn:'+slot
  }

  // Only the trusted bridge calls this after a valid QQ send receipt. Join
  // means we volunteered to speak, not that a member welcomed that contact.
  function confirm(event) {
    if (!event || typeof event!=='object' || Array.isArray(event)) return false
    const {origin,actor,source,kind,now=Date.now()} = event
    const id = messageId(source)
    if (typeof origin!=='string' || !actorId(actor) || !validTime(now) ||
        !group.test(origin) || id===null || !['direct','follow','join'].includes(kind)) return false
    const ticket = pending.get(key(origin,actor))
    if (!ticket || ticket.id!==id) return false
    pending.delete(key(origin,actor))
    if (kind==='join' || now<ticket.at || now-ticket.at>=45000) return false
    return store.transaction(()=>{
      if (!canLearn(origin,actor,now) || store.read(origin,actor).epoch!==ticket.epoch ||
          lookup.all(origin,id).some(r=>r.actor===actor && r.kind.startsWith('turn:'))) return false
      const changed = !ticket.event?.fix && rememberTurn(origin,actor,kind,now)
      if (ticket.event) {
        store.change(origin,actor,now,row=>addEvent(row,ticket.event,now))
        sync(origin,actor,now,ticket.event.kind,id)
      }
      sync(origin,actor,now,changed,id)
      return !!changed||!!ticket.event
    })
  }

  function handle(event) {
    const reject = {control:true,stopped:true,context:{}}
    if (!event || typeof event!=='object' || Array.isArray(event)) return reject
    const {origin,actor,text,now=Date.now(),at=false,otherAt=false,blocked=false,source,reply,recall:undo=false} = event
    const id = messageId(source)
    if (!validTime(now) || typeof origin!=='string' || typeof undo!=='boolean' ||
        !(group.test(origin) || (actorId(actor) && origin==='P:'+actor)) ||
        (!actorId(actor) && !(undo && actor===undefined))) return reject
    if (undo) {
      if (id===null) return reject
      store.transaction(()=>recall(origin,actor,id,now))
      return {control:true,stopped:!!actor && !!stopped.get(origin,actor),context:{}}
    }
    if (typeof text!=='string' || text.length>512 || blocked || otherAt ||
        (source!==undefined && id===null)) return reject
    const line = text.trim()
    const privateChat = origin==='P:'+actor
    const op = /^\/memory(?:\s|$)/.test(line) ? line.slice(7).trim() : null
    const quietNow = op==='stop' || ((at===true || privateChat) && quiet.test(line))
    return store.transaction(()=>{
      expireResumes.run(now-resumeWindow)
      const state = stopped.get(origin,actor)
      const row = store.read(origin,actor)
      if (id!==null) {
        const replay = [actor,undefined].some(a=>seen.has([origin,a,id].join('/'))) ||
          lookup.all(origin,id).some(r=>r.actor===actor)
        if (replay) return {control:true,stopped:!!state,context:state ? {} : context(book.context(origin,actor,now))}
        remember(origin,actor,id)
      }
      pending.delete(key(origin,actor))
      let changed,episode,correction=false
      if (quietNow) silence(origin,actor,now)
      else if (op==='resume') {
        if (reply===undefined && (!state || now>=state.since)) {
          book.command(origin,actor,line,now)
          if (book.context(origin,actor,now).boundary!=='stop') {
            resume.run(origin,actor,now)
            if (state && row) changed = 'resume'
            else if (state && id!==null) keepResume.run(origin,actor,id,now)
          }
        }
      } else if (op!==null) {
        // A new address or positive setting must remain retractable.
        const grant=op.startsWith('name ')||op==='banter ok'
        if ((!state && reply===undefined && (!grant||id!==null&&row?.learning)) || removal.test(op)) {
          if (op==='welcome') changed = rememberTurn(origin,actor,op,now)
          else {
            book.command(origin,actor,line,now)
            if (privateChat && op==='erase-all') {
              clearAll.run(actor)
              eraseResumes.run(actor)
              for (const [k,t] of pending) if (t.actor===actor) pending.delete(k)
            }
            if (privateChat && /^drop G:[1-9]\d{0,19}$/.test(op)) {
              clear.run(op.slice(5),actor)
              dropResume.run(op.slice(5),actor)
              pending.delete(key(op.slice(5),actor))
            }
            if (op==='off' || op==='forget' || (privateChat && op==='drop')) dropResume.run(origin,actor)
            if (!row || now>=row.updated) {
              if (/^(on|learn|link|share)$/.test(op)) changed = op
              else if (op.startsWith('name ') && aliasKey(op.slice(5))) changed = 'name'
              else if (op==='banter ok') changed='banter'
              else if (/^preference (brief|detail)$/.test(op)) changed = 'preference'
              else if (op.startsWith('set ') && [...interests,...moments].includes(op.slice(4)))
                changed = op.slice(4)
            }
          }
        }
      } else if (!state && row?.learning && reply===undefined) {
        if (!privateChat && id!==null && now>=row.updated) {
          episode=groupEvent(line,at===true)
          if (episode?.fix) {
            // Retract the disputed result immediately. Only a valid reply
            // receipt may attach the replacement, without increasing warmth.
            book.command(origin,actor,'/memory remove '+episode.kind,now)
            invalidate.run(origin,actor,actor)
          }
        }
        const fact = book.learn(origin,actor,line,now)
        correction = fact?.remove===true
        if (privateChat) changed = kinds(infer(fresh(now),line,now))[0]?.kind
        else if (!correction) changed = fact?.kind
      }
      const control = op!==null || quietNow
      if (control || correction) invalidate.run(origin,actor,actor)
      if (row || control) sync(origin,actor,now,changed,id)
      const view = book.context(origin,actor,now)
      const muted = !!stopped.get(origin,actor) || view.boundary==='stop'
      const local = !privateChat && !muted && view.interests ? store.read(origin,actor) : null
      if (!control && !muted && id!==null && line && !line.startsWith('/') &&
          !correction && !nonEvidence.test(line) && canLearn(origin,actor,now)) {
        pending.set(key(origin,actor),{origin,actor,id,at:now,epoch:local.epoch,event:episode})
        if (pending.size>1024) pending.delete(pending.keys().next().value)
      }
      const query=control||episode||reply!==undefined?'':line
      return {control,stopped:muted,context:muted ? {} : context(view,local,query,now)}
    })
  }
  return {handle,confirm,canLearn,close(){seen.clear();pending.clear();book.close()}}
}
