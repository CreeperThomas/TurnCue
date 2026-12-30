import {savedId,savedAttachment,savedPick,lightExchange} from './saved.mjs'
import {stickerDraft} from './stickers.mjs'
import {pairSticker} from './pairing.mjs'

// Each pair is a small sequence, in order. The host checks both originals
// and their combined size before it will commit a single QQ message.
const scenes=[
  ['qq10','qq08','第一张是我准备使坏，第二张是我以为自己藏得很好'],
  ['qq09','qq14','刚才没看懂，等我戴个眼镜再看一遍'],
  ['qq17','qq02','这朵给你，后面那张算附赠的～'],
  ['qq07','qq12','我装无辜的时候，你是不是就这个眼神']
]
const shortLines={
  qq01:'那这把我先来啦',qq02:'好耶，给你比个心～',qq05:'还戳，脸都要歪啦',
  qq07:'你看我像会干这种事的吗',qq08:'等一下，先让我把嘴角压下去',
  qq09:'给点提示嘛',qq10:'那我可要使坏了哦',qq12:'嗯嗯，我差一点就信了',
  qq13:'好吧，这局我认',qq14:'等我再看一眼',qq15:'话别说太早哦',
  qq16:'那我偷偷回你一个～',qq17:'这朵给你呀',qq18:'来，给我挪个位置',
  qq19:'这边这边～',qq20:'给我的？',qq21:'……一点点而已',qq22:'嗯，再摸两下嘛'
}
const greeting=/^(?:(?:你好|嗨|哈喽|在吗|晚上好|早上好|早安|下午好)[呀啊嘛]?[~,!。?]*)?(?:(?:小?初[华華](?:酱|同学)?|小宝贝?|宝贝|宝宝|宝|小可爱)[呀啊嘛]?[~,!。?]*)?/u
const count=/(?:俩|仨|[几两二三四五六七八九十2-9][个张只幅款枚]|一?[组套些波]|一?点)/u
// Parse the entire invitation. A mention of a sticker in an unrelated
// sentence, a quotation, or an instruction to send it elsewhere is not one.
const invitation=/^(?:麻烦你?|请你?|我想看(?:看)?|我想要|想看(?:看)?|让我|能不能|可不可以|可以|能|给我|帮我|给咱|你|也|先|就|只|快|再|随便|随机|挑|换|来|整|回|发给我|发|送|看一?看|展示一下|晒|秀一下|试着|一下){1,9}$/u
const action=/发|来|看|展示|晒|秀|挑|换|整|回|送|想要/u
const examples=/^(?:[一几两二三四五六七八九十1-9]?[个张只幅款枚组套波]|一些|一?点|俩|仨)?(?:你的?|收藏的|可爱的?|好玩的?|好看的?|搞笑的?|有趣的?|随机的?|喜欢的?|最喜欢的?){0,3}(?:表情包?|梗图)(?:给我|给我发|发给我|发来|来|让我|给咱|康康|看一?看|瞅瞅|看下|瞧瞧|欣赏一下|试试|试一下|好不好|行不行|好吗|行吗|吧|呀|啊|呗|啦|嘛|吗|哦|呢){0,8}$/u
const browse=/^(?:我?想看(?:看)?)?(?:你)?(?:有啥|有什么|有哪些|都有哪些|还有什么|还有啥|还有|都有什么)(?:好玩的?|可爱的?|有趣的?)?表情包?(?:发来|发给我|给我|让我|看一?看|呀|嘛|呢|啊|吗)*$/u
const more=/^(?:再来|再发|换|再给我发|还想看|还有吗|还有呢|表情包呢|继续发|来几张|来几个)(?:[一几两二123]?[张个组]|一点|一些)?(?:图|给我看看)?[呀啊吧呗嘛吗呢]*$/u
function directOrder(line){
  if(!/表情|梗图/u.test(line))return false
  for(let n=1;n<=Math.min(24,line.length-2);n++){
    if(!examples.test(line.slice(n)))continue
    const prefix=line.slice(0,n)
    if(action.test(prefix)&&invitation.test(prefix))return true
  }
  return false
}
const requested=/(?:顺便|顺带|记得|也|再|然后|一起|加上|带上|配上|搭配|附上|加|带|配|附|配合)(?:给我)?(?:发|回|配|加|带|上)?(?:一?[个张])?(?:合适的?|可爱的?|应景的?)?(?:表情包?|梗图)[吧呀啊呗嘛吗呢~!?。]*$/u
function normalize(text){
  if(typeof text!=='string'||text.length>96||/[\p{C}]/u.test(text))return ''
  return text.normalize('NFKC').replace(/\s/gu,'').replace(greeting,'').replace(/[~!?。]+$/u,'')
}
function showcase(line,recent,following){
  if(!line)return
  const browseAll=browse.test(line)
  const imagesOnly=/^(?:只发图|只要图|用图回我|给我来一组图|来一组图|来几张图)[呀吧嘛呗]*$/u.test(line)
  if(!imagesOnly&&!directOrder(line)&&!browseAll&&!(following&&more.test(line)))return
  const plural=browseAll||count.test(line)
  const from=scenes.findIndex(([a,b])=>[a,b].includes(recent.at(-1)))+1
  const [id,next,caption]=[...scenes.slice(from),...scenes.slice(0,from)]
    .find(([a,b])=>!recent.includes(a)&&!recent.includes(b))
  if(/^(?:只发|只要|用图)/u.test(line))return {id}
  return plural?{id,next,caption}:{id,caption:id==='qq09'?'这张是我没跟上梗又想装懂的时候':shortLines[id]}
}

// This transient state is scoped to one connection. An attempted or
// retracted answer never advances either the deck or its cooldown.
export function afterReceipt(last,job,at,actor){
  if(!job.sticker)return last?{...last,intervening:true}:undefined
  const ids=[...(last?.recent??[]),job.sticker]
  if(job.second)ids.push(job.second.id)
  return {at,actor,recent:ids.slice(-2),intervening:false,explicit:job.explicit===true}
}
export function stickerPlan({text,mode,rows,ms,at,actor,last,group=false,allowed,familiar,regular,direct=true,pick}){
  if(!['sticker','reaction','text'].includes(mode))return {}
  const recent=last?.recent??[]
  const age=last?at-last.at:Infinity
  if(mode==='sticker'){
    // Always rotate generic requests. A named sticker may have appeared
    // automatically earlier, which should never make it unavailable by name.
    let id=pick?.(text,recent,{saved:true})
    const burst=last?.explicit&&last.actor===actor&&!last.intervening&&age<10000
    if(!id&&recent.length&&!burst)id=pick?.(text,[],{saved:true})
    return {order:{id}}
  }
  const line=normalize(text)
  const following=last?.explicit&&last.actor===actor&&age>=0&&age<30000&&!last.intervening&&rows.at(-2)?.self===true
  const order=showcase(line,recent,following)
  if(order)return {order}
  if(!allowed||!lightExchange(rows,ms)||rows.some(row=>!row.self&&ms-row.ms<120000&&
    /只(?:要|用|回|发)?(?:纯)?文字|(?:不要|不用|别|停止|禁止|不许|不想).{0,10}(?:图|表情)/u.test(row.text)))return {}
  const asked=requested.test(line)
  if(!asked&&(age<(group?90000:45000)||(!last?.intervening&&age<180000)))return {}
  const opts={recent,familiar,regular,requested:asked}
  const id=savedPick(text,opts)??(mode==='reaction'&&direct?pick?.(text,recent):null)
  if(id)return {reaction:{id,caption:shortLines[id]}}
  return {pair:draft=>{
    const id=pairSticker(text,draft,opts)
    if(id)return {id,caption:draft}
  }}
}

export const matchesFace=(file,id)=>savedId(id)?savedAttachment(file,id):file?.format==='png'&&!!file.base64
export async function renderSticker({id,caption,next},render,signal){
  if(signal.aborted||!stickerDraft(id))return
  const attachment=await render('sticker',id,signal)
  if(signal.aborted||!matchesFace(attachment,id))return
  const file={attachment,sticker:id}
  if(caption)file.alongside=true
  if(next){
    if(!caption||!savedId(id)||!savedId(next)||id===next)return
    const second=await render('sticker',next,signal)
    if(signal.aborted||!savedAttachment(second,next))return
    file.second=second
  }
  return file
}

// Across the node/host boundary plain attachments keep their old schema.
// Only a locally validated picture may be accompanied by visible text.
export function mediaFields(attachment,alongside,second){
  if(alongside!==undefined&&(alongside!==true||!(attachment?.format==='png'||savedAttachment(attachment))))throw Error('scope')
  if(second!==undefined&&(!alongside||!savedAttachment(attachment)||!savedAttachment(second)||attachment.id===second.id))throw Error('scope')
  return {...(attachment?{attachment}:{}),...(alongside?{alongside}:{}),...(second?{second}:{})}
}
