import {randomUUID} from 'node:crypto'
import {session} from './session.mjs'
import {writer} from './model.mjs'

// OneBot 11 universal forward WebSocket. Requests and events share one socket.
export function connect(config, {open=(url,options)=>new WebSocket(url,options),
  write=writer(config), report=console.log, signal, timing={}}={}) {
  return new Promise((resolve,reject) => {
    if (signal?.aborted) return resolve()
    const socket = open('ws://127.0.0.1:'+config.port+'/',{
      headers:{Authorization:'Bearer '+config.token}
    })
    const pending = new Map()
    let ready = false, done = false, started
    const room = session(config,{...timing,write,report,send})
    const stop = () => finish(true)
    const deadline = setTimeout(() => finish(false), 12000)
    signal?.addEventListener('abort',stop,{once:true})
    function finish(clean) {
      if (done) return
      done = true
      ready = false
      clearTimeout(deadline)
      signal?.removeEventListener('abort',stop)
      room.close()
      for (const req of pending.values()) {
        clearTimeout(req.timer)
        req.fail(Error('closed'))
      }
      pending.clear()
      socket.close()
      if (clean) resolve()
      else reject(Error('OneBot session ended. Check account, connection and receipts before restarting.'))
    }
    function call(action,params={}) {
      const echo = randomUUID()
      return new Promise((ok,fail) => {
        const timer = setTimeout(() => finish(false), 8000)
        pending.set(echo,{timer,ok,fail})
        try { socket.send(JSON.stringify({action,params,echo})) }
        catch { finish(false) }
      })
    }
    async function send(origin,{text},valid) {
      if (!ready || !valid()) return
      if (config.mode === 'preview') {
        report('[preview] '+text)
        return
      }
      const group = origin.startsWith('G:')
      const id = origin.slice(2)
      if (config.mode !== 'live' || !(group ? config.groups : config.privateUsers).includes(id))
        throw Error('scope')
      // Never interpret the generated text as CQ codes or let it choose a recipient.
      const params = {[group?'group_id':'user_id']:Number(id),message:[{type:'text',data:{text}}]}
      const result = await call(group?'send_group_msg':'send_private_msg',params)
      if (!result || !Number.isSafeInteger(result.message_id) || !result.message_id) {
        finish(false)
        throw Error('receipt')
      }
      report('Delivered')
    }
    socket.onopen = async () => {
      if (done) return
      try {
        const account = await call('get_login_info')
        if (done || String(account?.user_id) !== config.bot) return finish(false)
        clearTimeout(deadline)
        started = Math.floor(Date.now()/1000)
        ready = true
        report('OneBot ready · '+config.mode)
      } catch { finish(false) }
    }
    socket.onmessage = ({data}) => {
      if (done) return
      try {
        if (typeof data !== 'string' || Buffer.byteLength(data) > 65536) return finish(false)
        const frame = JSON.parse(data)
        if (frame.post_type) {
          if (String(frame.self_id) !== config.bot || frame.status?.online === false ||
              frame.status?.good === false || frame.sub_type === 'disable') return finish(false)
          if (ready && (frame.post_type !== 'message' || frame.time >= started)) room.accept(frame)
          return
        }
        const req = pending.get(frame.echo)
        if (!req) return
        if (frame.status !== 'ok' || frame.retcode !== 0) return finish(false)
        clearTimeout(req.timer)
        pending.delete(frame.echo)
        req.ok(frame.data)
      } catch { finish(false) }
    }
    socket.onerror = socket.onclose = () => finish(false)
  })
}
