import {setTimeout as sleep} from 'node:timers/promises'
import {parse} from '../core/event.mjs'
import {relatesToPending, roundDelay} from '../core/rounds.mjs'
import {outbox} from '../core/outbox.mjs'

// This starter accepts only text and an actual mention segment targeting this bot.
// In particular, an image caption or quoted command never becomes a plain command.
export function incoming(frame, config) {
  const group = frame.message_type === 'group'
  if (!group && frame.sub_type !== 'friend') return
  const parts = frame.message
  if (!Array.isArray(parts) || !parts.length || parts.length > 32) return
  for (const part of parts) {
    if (part?.type === 'text' && typeof part.data?.text === 'string') continue
    if (group && part?.type === 'at' && String(part.data?.qq) === config.bot) continue
    return
  }
  const event = parse(frame, config)
  if (!event || (group && !event.at) || !event.text || event.text.length > 1000 ||
      /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]|\[CQ:/iu.test(event.text)) return
  return event
}

export function session(config, {write, send, report, clock, wait=sleep, now=Date.now}) {
  const rooms = new Map(), seen = new Map()
  const submitting = new WeakMap()
  const enqueue = outbox((origin,packet,valid) => {
    submitting.get(valid).sending = true
    return send(origin,packet,valid)
  },clock)
  let closed = false
  function clear(room) {
    room.job?.controller.abort()
    room.job = null
    room.queue = []
    room.history = []
  }
  function prune() {
    const at = now()
    for (const [key,time] of seen) if (at-time > 120000) seen.delete(key)
    for (const [key,room] of rooms) {
      if (!room.job && !room.paused && at-room.updated > 300000) rooms.delete(key)
    }
  }
  const timer = setInterval(prune, 30000).unref()
  function close() {
    closed = true
    clearInterval(timer)
    for (const room of rooms.values()) clear(room)
    rooms.clear()
    seen.clear()
  }
  async function run(room, batch) {
    const controller = new AbortController()
    const job = room.job = {batch,controller,sending:false}
    const valid = () => !closed && room.job === job && !controller.signal.aborted
    const text = batch.map(e => e.text).join('\n')
    try {
      await wait(roundDelay(batch.at(-1).text,config.name), undefined, {signal:controller.signal})
      if (!valid()) return
      const answer = await write(text, room.history, controller.signal)
      if (!valid()) return
      submitting.set(valid, job)
      const n = await enqueue(room.origin, '['+room.origin+']\n'+answer, valid)
      if (valid() && n === 1) {
        room.history = [...room.history,{role:'user',content:text},
          {role:'assistant',content:answer}].slice(-8)
        room.updated = now()
      }
    } catch {
      if (valid()) report(job.sending ? 'Delivery uncertain. No retry.' : 'Draft unavailable. Check model or quota.')
    } finally {
      if (valid()) {
        room.job = null
        if (room.queue.length) void run(room, room.queue.shift())
      }
    }
  }
  function accept(frame) {
    if (closed || !frame || String(frame.self_id) !== config.bot) return
    prune()
    if (frame.post_type === 'notice' && ['group_recall','friend_recall'].includes(frame.notice_type)) {
      const origin = frame.notice_type === 'group_recall' ? 'G:'+frame.group_id : 'P:'+frame.user_id
      if (!/^-?\d+$/.test(String(frame.message_id))) return
      const id = origin+'/'+frame.message_id
      if (!seen.has(id) && seen.size < 4096) seen.set(id,now())
      // Drop derived context as well as any in-flight draft for this speaker.
      const room = rooms.get(origin+'/'+frame.user_id)
      if (room) clear(room)
      return
    }
    if (!Number.isSafeInteger(frame.time) || Math.abs(now()/1000-frame.time) > 60) return
    const event = incoming(frame, config)
    if (!event) return
    const id = event.origin+'/'+event.id
    if (seen.has(id) || seen.size >= 4096) return
    seen.set(id,now())
    const key = event.origin+'/'+event.actor
    if (!rooms.has(key)) {
      if (rooms.size >= 128) return
      rooms.set(key,{origin:event.origin, queue:[], history:[], paused:false})
    }
    const room = rooms.get(key)
    room.updated = now()
    if (['/stop','/resume','/reset'].includes(event.text)) {
      clear(room)
      if (event.text !== '/reset') room.paused = event.text === '/stop'
      return
    }
    if (room.paused || event.text.startsWith('/')) return
    const current = room.job
    if (!current) return void run(room,[event])
    const pending = room.queue.at(-1) ?? current.batch
    if ((!current.sending || room.queue.length) &&
        relatesToPending(pending.at(-1).text,event.text,config.name)) {
      if (pending.length >= 4) return clear(room)
      if (room.queue.length) pending.push(event)
      else {
        current.controller.abort()
        void run(room,[...pending,event])
      }
    } else if (room.queue.length < 4) room.queue.push([event])
  }
  return {accept,close}
}
