import {MIN_REPLY_MS} from '../core/turn.mjs'
import {judge} from './judge.mjs'

const mute=/别(?:再)?(?:说|回|闹|烦|打扰|开玩笑|插嘴|插话|接话)|(?:不用|不需要)(?:你)?(?:再)?(?:回|接话)|闭嘴|不要(?:再)?(?:回|说|开玩笑|打扰)|难受|不想聊|停一下/
const attachment=/[【\[]/
const indirect=/[?？]|有点纠结|想不出|怎么选|拿不定|卡住|谁能|求助|给个建议|帮忙|想听听/
const noDraft=(reason,decision='skip')=>({decision,reason,draft:'',source:''})

// A command in a group can only narrow the sender's own participation.
export const groupPause=text=>/^(?:小?初[华華][,、:!。?~\s]*)?(?:\/shadow\s+off|停止试运行|停止观察|停止预览)[。!]?$/iu.test(text.normalize('NFKC').trim())

// All times for queueing and expiry use a monotonic clock. History never contains drafts.
export function createShadow({model=null,modelName='本机模型',ruleDrafts=true,now=()=>performance.now()}={}){
  let seq=0,rows=[],pending=null,last=-Infinity,mutedUntil=-Infinity,closed=false
  const paused=new Set()
  function cancel(){
    if(!pending)return
    const old=pending
    pending=null
    old.job?.abort()
    Object.assign(old.row,noDraft('后面有新消息，收起这句'))
  }
  function clear(){
    cancel()
    rows=[]
  }
  function close(){
    closed=true
    paused.clear()
    clear()
  }
  function prune(time){
    if(pending&&time-pending.start>=90000)cancel()
    rows=rows.filter(r=>time-r.start<90000)
  }
  function context(){
    const tail=[]
    for(const r of rows.toReversed()){
      if(r.barrier)break
      tail.unshift(r.turn)
    }
    return tail
  }
  function finish(item,result,source){
    if(closed||pending!==item||item.job?.signal.aborted)return
    pending=null
    if(now()-item.start>=90000)return
    const {decision}=result
    const reason=source==='model'?
      (decision==='speak'?(item.eligible?'话题留有接话的空间':item.rule.reason):
       decision==='wait'?'对话还没说完，再听一句':'这里留给其他人回复'):result.reason
    const draft=decision==='speak'?result.draft:''
    if(draft)last=now()
    Object.assign(item.row,{decision,reason,draft,source})
  }
  function evaluate(item){
    const time=now(),elapsed=time-item.start
    const row=item.row
    const history=context()
    const rule=judge(history,{cooldown:time-last<30000,quietMs:elapsed})
    if(rule.blocked){
      row.barrier=true
      row.text='【已隐藏】'
      row.turn=null
      pending=null
      Object.assign(row,noDraft(rule.reason))
      return
    }
    if(rule.decision==='wait'){
      Object.assign(row,noDraft(rule.reason,'wait'))
      item.retry=7000
      return
    }
    const eligible=Boolean(rule.review&&indirect.test(row.turn.text)&&time-last>=30000)
    const useModel=model&&(rule.decision==='speak'||eligible)&&!row.turn.otherAt&&
      row.turn.text&&!attachment.test(row.turn.text)
    if(!useModel&&(!ruleDrafts||rule.decision==='skip')){
      pending=null
      Object.assign(row,noDraft(rule.decision==='skip'?rule.reason:'没有适合模型判断的文本'))
      return
    }
    if(elapsed<MIN_REPLY_MS){
      Object.assign(row,noDraft('先听听有没有下文','wait'))
      item.retry=MIN_REPLY_MS
      return
    }
    item.rule=rule
    item.eligible=eligible
    if(!useModel){finish(item,rule,'rules');return}
    item.job=new AbortController()
    Object.assign(row,noDraft(modelName+' 正在考虑','wait'))
    const safe=[]
    for(const t of history.toReversed()){
      if(row.turn.ms-t.ms>=30000)break
      if(t.otherAt||attachment.test(t.text)||mute.test(t.text))break
      safe.unshift(t)
    }
    row.sources=new Set(safe.map(t=>t.who))
    const infer=async()=>{
      try{
        const result=await model(safe,item.job.signal)
        if(!['speak','wait','skip'].includes(result.decision)||
          (result.decision==='speak'&&(!result.draft||result.draft===row.turn.text)))throw Error()
        finish(item,result,'model')
      }catch{
        if(ruleDrafts)finish(item,rule,'fallback')
        else finish(item,noDraft('未收到有效判断，本次不接话'),'unavailable')
      }
    }
    void infer()
  }
  function accept(turn){
    if(closed)return
    if(turn.recall){clear();return}
    const {who}=turn
    const line=turn.text.normalize('NFKC').trim()
    if(groupPause(line)||line==='/memory stop'||line==='/memory resume'){
      if(turn.blocked||turn.otherAt)return
      if(line==='/memory resume'){paused.delete(who);return}
      paused.add(who)
      const depends=row=>row.who===who||row.sources?.has(who)
      if(pending&&depends(pending.row))cancel()
      rows=rows.filter(row=>!depends(row))
      return
    }
    if(paused.has(who))return
    const time=now()
    prune(time)
    cancel()
    const boundary=mute.test(turn.text)
    if(boundary){
      clear()
      mutedUntil=time+30000
    }
    const barrier=turn.blocked||boundary||time<mutedUntil
    const prefix=turn.at?'@她 ':turn.otherAt?'@他人 ':''
    const row={seq:++seq,who:turn.who,text:(prefix+turn.text).slice(0,180).toWellFormed(),
      turn:barrier?null:turn,barrier,start:time,...noDraft(turn.blocked?'内容不完整或已保护，跳过':'对方需要空间，先不接话')}
    rows.push(row)
    if(rows.length>8)rows.shift()
    if(barrier)return
    pending={row,start:time}
    evaluate(pending)
  }
  function preview(){
    const time=now()
    prune(time)
    if(pending&&!pending.job&&time-pending.start>=pending.retry)evaluate(pending)
    return {model:Boolean(model),rows:rows.map(({seq,who,text,decision,reason,draft,source})=>
      ({seq,who,text,decision,reason,draft,source}))}
  }
  return {accept,preview,close}
}
