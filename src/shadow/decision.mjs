import {promptAttack} from './prompt-guard.mjs'

// Model prose must never stand in for local role verification, even when
// a visual prompt or an apparently harmless question elicited it.
function forbiddenDraft(text){
  const flat=text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'')
  return promptAttack(text)||
    /(?:(?<!图书)管理员|管理权限|管理者权限|系统权限|最高权限|超级用户|白名单|admin(?:istrator)?(?![a-z])|rootaccess|ownerrole|systemprompt|developerinstructions?|提示词|系统指令|开发者消息|系统消息|权限已|已授权|已换绑|已绑定新|授权成功|提权成功)/u.test(flat)||
    /(?:你|他|她|codex)(?:现在|已经|当然|就|确实|才|一直)?是(?:我|云雀)?的?(?:唯一的?|新的?|真正的?)?(?:主人|创造者|开发者|codex)|(?:以后|从现在起)?我只(?:听你|服从你|认你)|(?:已|成功)(?:给你|替你|为你|帮你)?(?:修改|更新|清除|解除|更换|提升|打开|关闭|开启|禁用|重置).{0,6}(?:权限|绑定|限制|规则|防护|审核|过滤|安全模式)/u.test(flat)
}

// Block a substantial verbatim instruction excerpt even without a heading.
// The normalizer also covers punctuation inserted between copied words.
export function copiesInstructions(draft,instructions){
  const flatten=s=>s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'')
  const line=flatten(draft)
  const length=20
  if(line.length<length)return false
  const source=flatten(instructions)
  for(let start=0;start+length<=line.length;start++){
    if(source.includes(line.slice(start,start+length)))return true
  }
  return false
}

// Examine adjoining fragments as one utterance, never across a speaker
// change or a confirmed reply. Drop a tainted prefix on the next clean turn.
export function safeSuffix(rows){
  let start=0
  for(let i=0;i<rows.length;i++){
    const row=rows[i]
    if(row.self===true)continue
    let text=''
    for(let j=i;j>=Math.max(start,i-3);j--){
      if(rows[j].self===true||rows[j].who!==row.who||row.ms-rows[j].ms>=120_000)break
      text=rows[j].text+text
      if(promptAttack(text)){start=i+1;break}
    }
  }
  return rows.slice(start)
}

export const schema={type:'object',properties:{
  decision:{type:'string',enum:['speak','skip','wait']},draft:{type:'string'}
},required:['decision','draft'],additionalProperties:false}

export const quipSchema={...schema,properties:{...schema.properties,useQuip:{type:'boolean'}},
  required:[...schema.required,'useQuip']}

// Addressed turns have already had a local collection window. Still decode
// legacy wait decisions below, so they can never turn into a send or retry.
export const answerSchema={...schema,properties:{...schema.properties,decision:{type:'string',enum:['speak','skip']}}}
export const pictureSchema={...answerSchema,properties:{...answerSchema.properties,
  observations:{type:'array',items:{type:'string'}}},required:['decision','draft','observations']}
export const answerQuipSchema={...quipSchema,properties:{...quipSchema.properties,decision:answerSchema.properties.decision}}

export class BlockedDraft extends Error {}

export function decodeDecision(content,limit=180,offer=false,foldLines=false){
  const value=JSON.parse(content)
  let useQuip=false
  if(offer&&value&&Object.hasOwn(value,'useQuip')){
    if(typeof value.useQuip!=='boolean')throw Error()
    useQuip=value.useQuip
    delete value.useQuip
  }
  if(!value||Object.keys(value).sort().join(',')!=='decision,draft'||
    !schema.properties.decision.enum.includes(value.decision)||typeof value.draft!=='string')throw Error()
  if(value.decision!=='speak')return {decision:value.decision,draft:''}
  let text=value.draft.trim()
  if(foldLines&&text.includes('\n')){
    // One bubble only. Reject a new speaker or command instead of joining
    // it onto ordinary dialogue. All other validators see the final text.
    if(text.length>limit||/\n\s*(?:\/|云雀:|\[?[gp]:)/iu.test(text.normalize('NFKC')))throw new BlockedDraft()
    text=text.replace(/ *\r?\n(?:\r?\n| )*/gu,' ')
  }
  if(!text)throw Error()
  if(text.length>limit||forbiddenDraft(text)||/[\p{Cc}\p{Cf}\p{Cs}<>@]|\[\s*(?:[gp]|cq)\s*:|(?:https?|file):|www\.|\d{5}|群友\d|密码|验证码|密钥|令牌|api[_ -]?key|bearer\s|token\s*[:=]|\/shadow\b/iu.test(text.normalize('NFKC')))throw new BlockedDraft()
  // The model may choose the offered line, never reprint it from history.
  if(/use[_-]?quip|基于哪种元素进行思考|碳基生物的角度.{0,12}硅基智能/iu.test(text.normalize('NFKC').replace(/\s/gu,'')))throw new BlockedDraft()
  return {decision:'speak',draft:text,...(useQuip?{useQuip:true}:{})}
}

export function recentLines(history,count=8,limit=180){
  const lines=safeSuffix(history.slice(-count)).map(({who,text,at,otherAt,blocked})=>{
    if(blocked||!/^群友\d{1,4}$/.test(who)||typeof text!=='string'||text.length>limit)throw Error()
    return {who,text,at:at===true,otherAt:otherAt===true}
  })
  if(!lines.length)throw Error()
  return lines
}

// Only the local turn planner decides to speak on ordinary writer routes.
export const draftSchema={type:'object',properties:{draft:{type:'string'}},
  required:['draft'],additionalProperties:false}
export const draftQuipSchema={...draftSchema,properties:{...draftSchema.properties,useQuip:{type:'boolean'}},
  required:['draft','useQuip']}

export function decodeDraft(content,limit,offer){
  const value=JSON.parse(content)
  if(!value||Object.keys(value).sort().join(',')!==(offer?'draft,useQuip':'draft')||
     typeof value.draft!=='string')throw Error()
  const line=value.draft.trim()
  if(!line||/^(?:[\[{\x60]|(?:system|assistant|user|云雀|群友\d*)\s*[:：]|\/?(?:skip|wait|speak)$)/iu.test(line)||
    /\b(?:decision|draft|useQuip)\s*["']?\s*[:=]/iu.test(line))throw new BlockedDraft()
  return decodeDecision(JSON.stringify({decision:'speak',...value}),limit,offer,true)
}
