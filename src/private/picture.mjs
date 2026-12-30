import {serverAnswer} from '../spend/search.mjs'

// One authenticated private conversation. Keep the QQ source identifier only
// during assembly. URLs and image bytes never enter the text history.
export const canView=(features,kind)=>kind==='image'?
  features.images===true||features.media===true:kind==='video'&&features.media===true
export const visualPrompt=kind=>kind==='image'?'看看这张图，聊一个具体细节吧':'看看这段视频，聊一个具体细节吧'
export const newTopic=/^(?:换个话题|换话题|说点别的|先不说这个|重开话题|另起话题|题外话|不说这个)/u
export function declinePicture(text){
  // Remove only the question form. Keep any refusal that follows it.
  const line=text.normalize('NFKC').replace(/[\p{Z}\p{C}\p{P}]/gu,'').replace(/能不能|可不可以/gu,'')
  return /(?:只|仅)(?:能|可(?:以)?|限|准|许|允许|用)?(?:在|于|用)?本[机地]|本[机地](?:看|读|处理|识别|分析|解码|查看|预览)/u.test(line)||
    /发错|取消|撤回|隐私|别存|不(?:发给|交给|外发|看|读|上传|外传|转发|识别|上云|联网)/u.test(line)||
    /(?:勿|别|禁止|拒绝|谢绝|(?:不|没)(?:要|准|许|用|愿意?|想|同意|允许|能|可|让|必|需要?|得|希望)).*(?:看|读|传|发|交给|分享|识别|分析|处理|转给|存图|保存|放到|上云|云端|联网|模型|AI|第三方)/iu.test(line)
}
// A bounded album or one video. Never read an event's untrusted image URL.
export function pictureParts(parts,enhanced=false){
  if(!Array.isArray(parts)||!parts.length||parts.length>(enhanced?260:8))return
  let kind,caption='',count=0
  for(const part of parts){
    if(!kind&&(part?.type==='image'||part?.type==='video')){kind=part.type;count++}
    else if(enhanced&&kind==='image'&&part?.type==='image')count++
    else if(part?.type==='text'&&typeof part.data?.text==='string'&&
      caption.length+part.data.text.length<=180)caption+=part.data.text
    else return
  }
  if(!kind||/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(caption))return
  if(parts.length>8&&count<=3)return
  return {kind,caption:caption.trim(),...(count>1?{count}:{})}
}

export const pictureTTL=120_000
export const recentRow=(row,at,age)=>row.ms<=at&&at-row.ms<age&&
  (!row.visual||at-row.ms<pictureTTL)

// An unfinished shot may change hands between successive text turns. Reuse
// its decode and any already submitted request. Never upload it a second time.
const ordinal=/第[一二三四五六七八九十\d]+张|图[一二三四五六七八九十\d]+/u
export function pictureSummary(asset,caption){
  return {at:asset.summary?.at??asset.at,observations:asset.observations,needsServer:asset.needsServer===true,focus:caption.match(ordinal)?.[0]}
}
const redirect=/^(?:不对|不是|我说错了?|说错了?|说反了|我指的是|我说的是|更正|改成|换成)[，,。！!\s]*/u
function revised(caption,text){
  if(!redirect.test(text))return [caption,text].filter(Boolean).join('，')
  const correction=text.replace(redirect,'').trim()
  const number=caption?.match(ordinal)?.[0]
  return correction?(number&&!ordinal.test(correction)?number:'')+correction:text
}
const aboutPicture=text=>ordinal.test(text)||
  /图里|图上|这张|那张|上张|上一张|照片|截图|画面|图中|右上|右下|左上|左下|左边|右边|中间那个|这几张|这两张|刚才那张|那你想吃哪个|你会选哪个/u.test(text)

export function combinePicture({previous,media,source,text,at,ms,kind,count=1,enhanced=false}){
  const asset=previous?.asset
  const assembling=asset&&!asset.submitted&&at>=asset.at&&at-asset.at<15_000
  if(media){
    const caption=text===visualPrompt(media)?'':text
    // Only text still collecting a caption belongs to the photo. Never
    // reuse an earlier model request, submitted turn or other media.
    const collecting=previous?.active&&!previous.started&&!previous.submitted&&previous.missedAt===undefined
    const prefix=collecting?previous.pending.filter(x=>at>=x.ms&&at-x.ms<3000&&!x.row.mediaContext)
      .map(x=>x.row.text):[]
    const full=[...prefix,caption].filter(Boolean).join('，')
    if(full.length>180||declinePicture(full))return {cancelled:true}
    if(enhanced&&media==='image'){
      const append=assembling&&asset.enhanced&&!asset.draft&&!asset.integration&&!newTopic.test(full)
      if(count+(append?asset.items.length:0)>3)return {overflow:true}
      const next=append?asset:{kind:media,source:String(source),items:[],enhanced:true,at,ms,controller:new AbortController()}
      const combined=append?revised(previous.caption,full):full
      if(combined.length>180||declinePicture(combined))return {cancelled:true}
      for(let index=0;index<count;index++)
        next.items.push({source:String(source),part:count===1?undefined:{index,count}})
      return {asset:next,caption:combined}
    }
    return {asset:{source:String(source),kind:media,at,ms,controller:new AbortController()},
      caption:full}
  }
  if(kind!=='text'||newTopic.test(text)||declinePicture(text))return
  const note=previous?.summary
  if(enhanced&&note&&at>=note.at&&at-note.at<pictureTTL&&(aboutPicture(text)||note.needsServer&&serverAnswer(text))){
    const caption=note.needsServer&&serverAnswer(text)?'图里这个角色现在能抽到吗，'+text:note.focus&&!ordinal.test(text)&&/(?:[左右][上下边侧]|中间)/u.test(text)?
      note.focus+'，'+text:text
    return {asset:{kind:'image',enhanced:true,at,ms,controller:new AbortController(),
      summary:note,observations:note.observations,draft:Promise.resolve({decision:'speak',draft:note.observations})},caption}
  }
  if(!assembling||asset.enhanced&&!enhanced)return
  const caption=asset.enhanced?revised(previous.caption,text):[previous.caption,text].filter(Boolean).join('，')
  if(caption.length<=180)return {asset,caption}
}

export const photoHint='把画面和这轮紧挨着的文字当成同一次分享。对方随手晒日常时，挑一个确实看得见的细节，像朋友一样给个自己的反应。不要逐项报菜名、像做图像描述一样开头，也别重复问画面已经回答的事情。看不清时别猜。'
export const unseenHint='这轮没有可看的画面。只接住对方文字里已经说的事，别猜画面，也不要让对方再描述一次、报菜单或重发。只有对方明确问画面时才自然地说没看清。'
export const followHint='刚才你发过的那句也属于这段对话。先沿着已聊到的具体细节接话，短追问里的「哪个」「那你呢」优先联系刚才的选择。现在没有新画面，别补造之前没说过的细节。'

// A shared meal is an update, not a request for a menu. Only intervene
// for an unmistakable redundant question or an invented look at the photo.
export function groundedReply(result,text,unseen){
  if(result?.decision!=='speak'||!/^(?:我|我们)?(?:要|去|在|开始|准备|来)?(?:吃(?:早|午|中|晚)?(?:餐|饭)|开饭|开吃|干饭)[啦了咯呀喽喔啊哦~～！!。]*$/u.test(text.trim()))return result
  const ask=/吃(?:了|的|点|些|的是|了点)?(?:啥|什么)|(?:报|听|看看|说).{0,6}菜单|都有(?:些)?什么菜/u
  const guess=/图里|图上|照片里|照片上|看[着见到]|看起来|那[道盘碗锅杯]|这[盘锅碗杯]|火锅|烤肉|面条|寿司|披萨/u
  if(ask.test(result.draft)||unseen&&guess.test(result.draft)){
    const first=result.draft.split(/[，,。！？!?]/u)[0].trim()
    if(!unseen&&first.length>5&&!ask.test(first))return {...result,draft:first}
    return {...result,draft:'好好吃饭呀～ 等你吃完我再听这顿能打几分'}
  }
  return result
}
