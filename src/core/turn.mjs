export const MIN_REPLY_MS=1000

export function signals(text,interests=[]){
  return {open:/还有谁|大家觉得|有没有人|求推荐/.test(text),
    hurt:/难受|别开玩笑|别说了|不想聊|闭嘴|别打扰/.test(text),
    interest:interests.some(k=>k&&text.includes(k))}
}
export function decide(e,reason,m={},s={}){
  if(m.boundary==='stop'||s.hurt)return 'skip'
  if(reason==='private'||reason==='@')return 'speak'
  if(s.cooldown)return 'skip'
  if(s.busy&&!s.open)return 'wait'
  if(s.open)return 'speak'
  if(m.impression==='cautious')return 'wait'
  if(reason==='kw'||(s.interest&&(m.familiarity??0)>=.5))return 'speak'
  return reason==='ordinary'?'skip':'wait'
}
