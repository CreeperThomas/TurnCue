import {setTimeout as delay} from 'node:timers/promises'
import {setTimeout as schedule} from 'node:timers'
import {MIN_REPLY_MS} from './turn.mjs'
export function splitReply(origin,raw){
  if(typeof origin!=='string'||!/^[GP]:[1-9]\d*$/.test(origin)||typeof raw!=='string'||raw.length>4096)return []
  const [head,...tail]=raw.replaceAll('\r\n','\n').split('\n'), body=tail.join('\n').trim()
  if(head!=='['+origin+']'||!body||/^\s*\[[GP]:/m.test(body))return []
  const [a,...rest]=body.split(/\n[ \t]*\n+/)
  return [a,rest.join('\n\n')].map(x=>x.trim()).filter(Boolean)
}
// A completed queue can be empty while its destination is still cooling
// down. Keep only the timestamp, never the job, draft or callback.
function recordFinish(recent,origin,clock){
  const at=clock.now()
  recent.set(origin,at)
  schedule(()=>{
    if(recent.get(origin)===at&&clock.now()-at>=MIN_REPLY_MS)recent.delete(origin)
  },MIN_REPLY_MS+1).unref()
}
export function outbox(send,clock={now:()=>performance.now(),sleep:delay}){
  const tails=new Map(),recent=new Map()
  // receivedAt is an optional timestamp from this same monotonic clock.
  return function enqueue(origin,raw,valid,audio,receivedAt){
    const items=splitReply(origin,raw)
    const job=(tails.get(origin)??Promise.resolve()).catch(()=>{}).then(async()=>{
      let n=0
      for(const text of items){
        if(!valid())break
        const head=clock.now()
        let start=head
        if(n===0&&Number.isFinite(receivedAt)&&receivedAt>=0&&receivedAt<=head){
          start=Math.min(head,Math.max(receivedAt,recent.get(origin)??receivedAt))
        }
        let remaining=MIN_REPLY_MS-(head-start)
        while(remaining>0){
          await clock.sleep(Math.ceil(remaining))
          remaining=MIN_REPLY_MS-(clock.now()-start)
        }
        if(!valid())break
        try{await send(origin,audio&&items.length===1?{audio}:{text},valid)}
        finally{recordFinish(recent,origin,clock)}
        n++
      }
      return n
    })
    tails.set(origin,job)
    const done=()=>{if(tails.get(origin)===job)tails.delete(origin)}
    job.then(done,done)
    return job
  }
}
