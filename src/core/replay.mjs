import {decide,signals} from './turn.mjs'
export function replay(rows){
  const r={decisions:[],interruptions:0,misses:0,ambiguous:0}
  for(const e of rows){
    const d=decide(e,e.reason,e.memory,{...signals(e.text),...e.state})
    r.decisions.push(d)
    if(e.want.length>1)r.ambiguous++
    if(d==='speak'&&!e.want.includes('speak'))r.interruptions++
    if(d!=='speak'&&e.want.length===1&&e.want[0]==='speak')r.misses++
  }
  return r
}
