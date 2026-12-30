const scalar=x=>typeof x==='string'||Number.isSafeInteger(x)
const id=x=>scalar(x)&&/^[1-9]\d*$/.test(x)
const mid=x=>scalar(x)&&/^-?\d+$/.test(x)
const validList=list=>Array.isArray(list)&&list.every(v=>typeof v==='string'&&id(v))
const isText=s=>s?.type==='text'&&typeof s.data?.text==='string'
export function allowed(origin,actor,c){
  if(!id(actor)||typeof origin!=='string')return false
  actor=String(actor)
  if(actor===c.bot||!/^[GP]:[1-9]\d*$/.test(origin))return false
  const target=origin.slice(2)
  if(origin.startsWith('G:'))return validList(c.groups)&&c.groups.includes(target)
  return target===actor&&validList(c.privateUsers)&&(actor===c.admin||c.privateUsers.includes(actor))
}
export function parse(r,c){
  if(r?.post_type!=='message'||!id(r.self_id)||String(r.self_id)!==c.bot||!id(r.user_id)||!mid(r.message_id))return null
  const actor=String(r.user_id)
  const origin=r.message_type==='group'&&id(r.group_id)?'G:'+r.group_id:
    r.message_type==='private'?'P:'+actor:''
  if(!allowed(origin,actor,c))return null
  const a=Array.isArray(r.message)?r.message:[]
  const at=a.some(s=>s?.type==='at'&&id(s.data?.qq)&&String(s.data.qq)===c.bot)
  const reply=a.find(s=>s?.type==='reply')?.data?.id
  const parts=a.filter(isText)
  const text=(typeof r.message==='string'?r.message:parts.map(s=>s.data.text).join('')).trim()
  if((!text&&!at)||text.length>3000)return null
  // text 用于聊天。命令和学习只用 memoryText，避免删除非文本段后拼出新的意思。
  const cq=/\[CQ:/i
  const hasCQ=cq.test(text)||(typeof r.raw_message==='string'&&cq.test(r.raw_message))
  const memoryText=parts.length===a.length&&!hasCQ?text:null
  const name=[r.sender?.card,r.sender?.nickname].find(v=>typeof v==='string'&&v)
    ?.replace(/[\r\n\[\]]/g,'').slice(0,30)||'群友'
  return {origin,actor,id:String(r.message_id),text,memoryText,at,reply:mid(reply)?String(reply):null,name}
}
export function trigger(e,c,count=0){
  const reason=e.origin.startsWith('P:')?'private':e.at?'@':
    c.triggerKeywords.some(k=>k&&e.text.includes(k))?'kw':
    c.every>0&&count+1>=c.every?'累计'+c.every+'条':'ordinary'
  return {reason,count:reason==='ordinary'&&c.every>0?count+1:0}
}
export function prompt(e,reason,quote=''){
  const flag=e.origin.startsWith('P:')?'':' '+reason
  return '['+e.origin+flag+'] '+e.name+'：'+e.text+(quote?' [引用 '+quote.slice(0,180)+']':'')
}
