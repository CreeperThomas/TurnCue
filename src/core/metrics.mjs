// One worker, no identifiers or payloads. Summaries leave the worker only
// over its existing local status pipe. Replacing it clears every sample.
const outcomes=new Set([
  'sent','merged','revised','cancelled','skip','blocked','wait','invalid','failed','timeout',
  'unavailable','uncertain','handoff','rate','budget','withdrawn','expired','mediaMissing',
  'headerTimeout','bodyTimeout','prepareTimeout','providerFailure','abandoned','manual',
  'standaloneMedia','afterMedia','sentAfterMedia','verifiedSearch','unverifiedSearch','cancelledSearch','progress'
])
const stages=new Set([
  ...['startup','login','environment','account','relationship','commit','receipt','cleanup'].map(k=>'host_'+k),
  'queue','check','media','quote','send','ack','prepare','delivery','sinceFirst','light','visual','ordinary','inputSpan','search','webReply','visionWeb','complexVisual',
  ...['sol','astra','vision','grok','qwen','deepseek'].flatMap(model=>['Headers','Body','Total'].map(s=>model+s))
])
const counts=new Map(),times=new Map()
// A failure in a secondary room can leave all visible panel counters unchanged.
export let outcomeRevision=0
export function recordOutcome(category){
  if(!outcomes.has(category))return
  counts.set(category,Math.min(2147483647,(counts.get(category)??0)+1))
  outcomeRevision++
}
export function measure(stage,ms){
  if(!stages.has(stage)||!Number.isFinite(ms)||ms<0||ms>300_000)return
  const samples=times.get(stage)??[]
  if(samples.length===128)samples.shift()
  samples.push(Math.round(ms))
  times.set(stage,samples)
}
export function delivered(kind,first,last,at){
  recordOutcome('sent')
  measure('inputSpan',last-first)
  measure('sinceFirst',at-first)
  measure('delivery',at-last)
  measure(kind,at-last)
}
export function metrics(){
  const data=Object.fromEntries(counts)
  for(const [stage,samples] of times){
    const ordered=samples.slice().sort((a,b)=>a-b)
    const n=ordered.length
    const median=Math.round((ordered[(n-1)>>1]+ordered[n>>1])/2)
    data[stage]=[n,median,ordered[Math.ceil(n*.95)-1]]
  }
  return data
}
