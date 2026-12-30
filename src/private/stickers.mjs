import {savedOrder,savedCaption,savedId} from './saved.mjs'
// The original 18 drawn replies are catalogued here. Swift accepts these keys
// only. Neither a filename in chat nor the model's prose becomes render input.
const descriptions=Object.freeze({
  yay:'好耶～',smug:'这把我赢啦（叉腰',shy:'……不许笑（捂脸',oops:'好吧我认输啦',hug:'抱一下～',sleep:'困啦，先睡啦',
  suspects:'全员凶手.png（叉腰',clue:'我找到线索啦',challenge:'接招！',bounce:'反弹！',reversal:'……被反杀了',
  faint:'（原地装死',revive:'满血复活！',rematch:'再来一局！',pudding:'布丁护体！',melon:'（前排吃瓜',
  laugh:'噗，绷不住了',puzzled:'啊？（歪头'
})
export const stickerIds=Object.freeze(Object.keys(descriptions))
export function stickerDraft(id){
  const caption=savedCaption(id)
  if(caption)return caption
  if(typeof id==='string'&&Object.hasOwn(descriptions,id))return descriptions[id]
}

// Specific jokes take precedence over a generic expression or stage direction.
const picks=[
  [/全员(?:都是?|皆是?|是)?凶手(?:\(叉腰\)?)?/u,'suspects'],
  [/(?:原地)?装死中?|倒地不起|躺平/u,'faint'],
  [/被?反杀了?|惨败|秒杀我|打败我了/u,'reversal'],
  [/(?:满血)?复活|满血归来/u,'revive'],
  [/反弹|反击|反手|挡回去/u,'bounce'],
  [/再来一局|再战|再比一次|再开一把/u,'rematch'],
  [/接招|出招|放马过来|应战/u,'challenge'],
  [/(?:找到)?线索|破案|证据|真相只有|侦探/u,'clue'],
  [/(?:焦糖)?布丁(?:护体)?/u,'pudding'],
  [/吃瓜中?|围观/u,'melon'],
  [/绷不住了?|笑死(?:我了)?|笑喷|笑出声|哈哈哈+|憋不住笑/u,'laugh'],
  [/^啊$|歪头|疑惑|懵了|看懵|问号|什么情况/u,'puzzled'],
  [/晚安|困啦|困了喔?|好困|睡啦|睡觉|打哈欠|早睡/u,'sleep'],
  [/抱抱|抱一下|摸摸|安慰|辛苦|给你抱|打气/u,'hug'],
  [/害羞|脸红|才没有|不许笑|捂脸|不好意思/u,'shy'],
  [/认输|投降|输了|对不起|我?错啦|错了|翻车|尴尬|无语/u,'oops'],
  [/叉腰|就这嘛?|得意|不服|我赢|拿下|骄傲/u,'smug'],
  [/好耶|太好啦|耶+|开心|好棒|好厉害|庆祝|太棒|高兴/u,'yay']
]
const matchFace=line=>picks.find(([pattern])=>pattern.test(line))?.[1]
// Named orders must consume the entire requested name. A word in a reported
// sentence, an unrelated filename, or a URL is not a local sticker order.
const names=picks.map(([pattern,id])=>[new RegExp('^(?:'+pattern.source+')$','u'),id])
const duel=['challenge','bounce','reversal','faint','pudding','revive','rematch']
const assorted=['yay','smug','shy','laugh','melon','pudding','puzzled','clue','revive']
// Default callers (including the offline workshop) can still ask for just
// the drawn deck. The messaging apps mix in public faces on longer runs.
const mixDuel=['challenge','bounce','qq01','reversal','qq13','faint','qq07','pudding','revive','qq10','rematch']
const mixAssorted=['yay','smug','qq09','shy','qq14','laugh','qq17','melon','qq18','pudding','puzzled','qq19','clue','qq02','revive']
const stop=/别|勿|禁止|拒绝|不要|不用|不想|不许(?!笑)|不准|不需要|不必|不可以|不发|不斗|停|取消|算了|生病|住院|去世|难受|难过|伤心|不开心|崩溃|自杀|不想活|出事|严肃|认真|正事|受伤|不舒服/u
function words(raw){
  if(typeof raw!=='string'||raw.length>320)return ''
  const line=raw.normalize('NFKC').replace(/\s/gu,'')
  if(stop.test(line.replace(/可不可以/gu,'')))return ''
  return line.replace(/^小?[云雲]雀(?:酱|同学)?[,~!、]*/u,'').replace(/[~!?。]+$/u,'')
}
const battle=/^(?:请|你|来|能不能|可不可以|敢不敢|和我|跟我|一起|陪我|继续|再|快)*(?:斗(?:个|一?场|一?轮|一?波|一?次)?图|斗图(?:大战|挑战|一轮|一下|一局|一把|来一张)|接图|接招|用表情包(?:回我|接招|接梗)|(?:看图|看这张图|看完|按这张图|给我)?回我?一?[张个]?表情包)[吧呀啦吗嘛啊呗喽]*$/u
const orderPrefix=/^(?:请|你|能不能|可不可以|我?想[看要]|给我|给|来|再来(?!一局)|换|发|送|整|回|一?[个张]|一只|可爱|随机|搞笑|的|[,~!])*/u
const order=/^(.*?)(?:的)?表情包?[吧呀啦吗嘛啊呗]*$/u
const file=/^(.*?)\.png(?:\(叉腰\)?)?$/iu
const reaction=/^(?:哈哈哈+|摸摸|抱抱|好耶|太棒啦|不许笑|害羞|全员凶手(?:\(叉腰\)?)?|你?被反杀了?|装死|原地装死|满血复活|反弹|吃瓜|绷不住了?|笑死我了|布丁护体)[呀啊啦]*$/u
function request(line){
  if(!line||line.length>32)return
  const saved=savedOrder(line)
  if(saved)return {kind:'sticker',face:saved}
  if(battle.test(line))return {kind:'sticker',cycle:duel}
  const item=line.replace(orderPrefix,'')
  const name=order.exec(item)?.[1]
  if(name==='')return {kind:'sticker',cycle:assorted}
  const title=name??file.exec(item)?.[1]
  if(title){
    const label=title.replace(/[!?]+$/u,'')
    const face=names.find(([pattern])=>pattern.test(label))?.[1]
    if(face)return {kind:'sticker',face}
  }
  if(reaction.test(line))return {kind:'reaction',face:matchFace(line)}
}
export function stickerMode(text){
  return request(words(text))?.kind
}

// Advance from the last confirmed face, even when the relay retains only two
// ids. Repeating a specific request never silently substitutes another mood.
function rotate(cycle,avoid){
  const from=avoid.length<2?0:cycle.indexOf(avoid.at(-1))+1
  return [...cycle.slice(from),...cycle.slice(0,from)].find(id=>!avoid.includes(id))??null
}
export function selectSticker(text,recent=[],{saved=false,catalogOnly=false}={}){
  if(!Array.isArray(recent))return null
  const line=words(text),pick=request(line),avoid=recent.slice(-2)
  if(pick?.cycle){
    const cycle=catalogOnly?(pick.cycle===duel?['qq01','qq13','qq07','qq10']:['qq09','qq14','qq17','qq18','qq19','qq02']):
      saved?(pick.cycle===duel?mixDuel:mixAssorted):pick.cycle
    return rotate(cycle,avoid)
  }
  if(!pick&&/表情|\.png|["“”「」/\\]|[他她]说/iu.test(line))return null
  const face=pick?.face??matchFace(line)
  if(catalogOnly&&!savedId(face))return null
  return face&&!avoid.includes(face)?face:null
}

// Visual recognition is not permission to respond with a picture. Only an
// invitation on this very message and an accepted, confident reply qualify.
export function selectStickerFromReply(caption,draft,recent=[],{saved=false}={}){
  if(!Array.isArray(recent)||request(words(caption))?.cycle!==duel)return null
  const line=words(draft)
  if(!/\p{Script=Han}/u.test(line)||/不确定|没看|看不|没法看|没认出|不清楚|无法|不知道|不方便|不适合|不太好|抱歉|隐私|个人信息|不接|不玩|不行|不懂|别玩了/u.test(line))return null
  const visual=saved&&[
    [/推(?:推|了|上|一下)?眼镜|眼镜推|扶(?:了|一下)?眼镜/u,'qq14'],
    [/歪头|满头问号/u,'qq09'],[/送你一朵|送花|递花/u,'qq17'],
    [/喝(?:口|茶|一口)|端起茶/u,'qq18'],[/探头|左右张望/u,'qq01'],
    [/我(?:真的?|非常|很)?单纯|一脸无辜/u,'qq07']
  ].find(([re])=>re.test(line))?.[1]
  const face=visual||matchFace(line),avoid=recent.slice(-2)
  if(!face)return rotate(duel,avoid)
  return avoid.includes(face)?null:face
}
