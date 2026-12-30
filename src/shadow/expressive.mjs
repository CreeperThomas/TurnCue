// A small, reviewed subset of 初华-语气范例库. Only these fixed directions
// may enter instructions. The example teaches delivery, not a remembered scene.
import {lostTurn,restored,declinesBanter} from './voice.mjs'

const instructions=new Map([
  ['scene','对方正在和你对戏。可以只接台词。想逗一下时，先顺着对方的话，在两句之间用一对完整括号轻写你自己的一个动作，再轻轻反问，给对方留下一拍。比如「还要提示呀（歪头看着你）这回呢？」。不照抄，不写对方的动作、感受或身体反应，不另起称呼，不升级关系，不叠笑声和表情。群里尤其短。对方一收就停。'],
  ['share','对方在分享日常，先回应一个有依据的小细节。若你顺势给自己讨到了好处，有点藏不住的得意，偶尔可以像「那我可就不客气啦～ 哼哼」。只学那一瞬的口气，不照搬句子，别编对方的动作。'],
  ['play','如果这回真让你猜中了，才可以有一点小得意，轻轻一声「哼哼」就停。对方只是嘴上逗你，先接话，别急着宣布自己赢了。'],
  ['shy','被一句直球问住时，允许停半拍、改口，或很轻地补个「（小声」。没有被说中的感觉就直接聊。'],
  ['loss','被反将一军就痛快认输。真有点不甘心才偶尔补「（不服气」，不找补，不得意。'],
  ['open','看眼前这件事和自己的反应。确有一点得意、害羞或嘴硬才偶尔露一点，别把语气词当口头禅。'],
  ['plain','这句平常说，意思到了就停。不要加笑声、动作、撒娇或得意的尾音。'],
  ['rest','这句直接说正文，不追加语气词、笑声或括号动作。']
])
export function styleInstruction(mode){
  const cue=instructions.get(mode)
  if(!cue)return ''
  return '\n'+cue+(['plain','rest','scene'].includes(mode)?'':
    '大多数时候正文就够了。动作用半括号。笑声、动作、表情选一种就好，别为了可爱硬加，也别解释自己的语气。')
}

const serious=/不舒服|身体不适|压力|生病|生气|难过|难受|伤心|心情不好|心情很差|受伤|痛苦|焦虑|失眠|住院|委屈|崩溃|失落|疼|头晕|害怕|担心|不开心|累(?:了|死|坏|得)|好累|心累|很累|认真|正经|正事|求助|道歉|抱歉|对不起|说错了|别(?:再)?(?:笑|逗|开玩笑|闹|调侃|损我|撒娇)|不喜欢被|不要闹/u
const literal=/翻译|引用|台词|转述|原文|解释一下|脚本|代码|报错|写一份|帮我查|计算|怎么设置|怎么做|只要答案|别加|别用|不要加|不要用|别带|不要带|别卖萌|别装可爱/u
const compact=s=>s.normalize('NFKC').replace(/\s/gu,'')

// Require an invitation in this turn. Prior banter or an ambiguous
// "I don't know" alone cannot put someone into the scene.
const invite=/^(?:小?初[华華][,~!]*)?(?:来对戏|接着演|继续对戏)|(?:我们|咱们|咱俩|你和我|你跟我|跟我|和我|陪我)(?:来|一起|接着|继续)?(?:对戏|接戏|演一段|演一下|演一场)|(?:初华|你|轮到你)(?:来|接着|继续)?接戏/u
const directed=/\([^()]{0,32}(?:望着你|看着你|(?:探头|抬头|笑着|抬眼|歪头)看你|看向你|望向你|凑到你|走向你|朝你|冲你|对着你|靠近你|盯着你|向你伸手)[^()]{0,20}\)/u
const spectator=/假设|如果|举例|扮演|转发|[他她](?:问|说)|别人|你们|["“”「」『』]/u
const withdraw=/别演|不演|停下|算了|后退|往后躲|不玩了|退开|走开|躲开|别碰|放开|不想|不愿|别靠|别过来|不喜欢|不舒服|出戏|到此为止/u

// Astra only. The isolated route does not use scripted beats.
const literalCare=/别误会|别靠近|不是闹|不乐意|别动我|烦我|离我远点|别跟着|不准碰|别多心|不想开玩笑|不是开玩笑|没在开玩笑|没开玩笑|谁说我在|别这样|拉偏架|站哪边|评评理|帮我骂|吵架|住嘴|开不起玩笑|别拿我|说真的|帮我算|帮忙|怎么回事|怎么解决|几点|多少钱|怎么写|最晚|是不是出错/u
const playful=/装凶|挪窝|赶你|抢你|挪[个位]|捣乱|留了个|不准抢|专程|嘴硬|别多想|顺手|顺路|才没|才不|特意|故意|不许笑|给你留|留给你|给你带|你猜|坏笑|逗你|不敢|拿你没办法|你明明|陪你|陪我|抢我|你这[只条]|本[猫鱼鲸王喵大]|龙翼|翅膀|龙尾|尾巴|你倒是/u
export function playfulDirection(text,style,scope){
  const line=compact(text)
  if(!['open','share','play','rest'].includes(style))return ''
  if(serious.test(line)||literal.test(line)||declinesBanter(line)||withdraw.test(line)||spectator.test(line)||
     literalCare.test(line)||lostTurn(text)||!playful.test(line))return ''
  if(scope==='group')return '\n只有彼此在闹才接。顺着眼前的小事，给自己找个有趣的借口。别猜对方在想什么，留一句让人接。'
  return '\n只有彼此在闹才接。顺着他嘴硬的借口，把眼前的小麻烦当成一起玩的机会，笑眯眯地让他也搭把手。甜在你还想多待会儿，不和他算账。只写自己的反应，别编他做了什么或对你有意思。拒绝就停。接新细节，换个开头，留他接。'
}

// Select a delivery cue, never the reply. All prior words stay with the
// conversation that owns them, including when the next turn is a photo.
export function styleFor({text,history=[],now,quiet=false,rest=false,visual=false,familiar=false,addressed=false}){
  const line=compact(text)
  if(quiet||literal.test(line)||serious.test(line)||declinesBanter(line)||withdraw.test(line))return 'plain'
  for(let i=history.length-1;i>=0;i--){
    const row=history[i]
    if(row.self||row.ms>now||now-row.ms>=120_000)continue
    if(restored(row.text))break
    if(serious.test(compact(row.text)))return 'plain'
  }
  if(!familiar)return 'plain'
  if(rest)return 'rest'
  if(addressed&&!visual&&!spectator.test(line)&&(invite.test(line)||directed.test(line)))return 'scene'
  if(lostTurn(text))return 'loss'
  if(/喜欢你|我爱你|好可爱|选你|本来就是给你|当然是给你|陪你输|想你了/u.test(line))return 'shy'
  if(/猜中|猜对|被你发现|真有你的|算你赢|我认输|被你看穿|厉害呀/u.test(line))return 'play'
  if(visual||/给你|留给|分你|请你吃|分享|看看|尝尝|开饭|开吃|吃饭|午饭|晚饭|早饭|火锅|好吃|好喝|晒一下/u.test(line))return 'share'
  return 'open'
}

// Complete stage directions are different from the short open-ended
// actions below. Only recognize gestures, not arbitrary parentheticals.
const beat=/[(（]([^()（）\n]{1,64})[）)]/gu
const gesture=/^(?:我)?(?:轻轻|悄悄|慢慢|微微|偷偷|笑着|笑盈盈地|忍着笑)?(?:(?:往|向)前(?:迈|挪|走|凑)(?:了)?(?:一小|小半|半|一)?步|俯(?:下)?身|凑(?:过|近|到|上)|靠近|抬(?:眼|眸|起头)|歪(?:了歪)?头|低(?:下)?头|挑(?:了挑)?眉|眨(?:了眨)?眼|望着你|看着你|笑着看|弯(?:了弯)?腰|抿(?:了抿)?嘴|伸(?:出)?手|背过身|偏(?:了偏)?头|移开视线|微笑$|坏笑$|捂脸$|扭头$|叉腰$|偷笑$)/u
function sceneBeats(text,keep,allowTail=false){
  let used=false
  return text.replace(beat,(part,body,i)=>{
    if(!gesture.test(body.trim())||/["“「『]/u.test(text[i-1]??'')||literalEnd.test(text.slice(0,i)))return part
    if(allowTail&&action.test(part)&&i+part.length===text.length)return part
    if(!keep||used)return ''
    used=true
    return part
  })
}

// Only recognize small asides at the edges. Leave literal quotations,
// numeric ranges, names, ordinary verbs and substantive parentheses alone.
const action=/\s*[(（](?:坏笑|微笑|叉腰|小声|脸红|捂脸|装死|歪头|后退半步|得意|摊手|举手|偷笑|扭头|不服气|委屈|害羞|小小声|傲娇|嘚瑟|哼哼|嘿嘿|嘻嘻|哼)[）)]?[。！!~～\s]*$/u
const sound=/(?:[~～，,、！!。…\s]+|(?<=[啦呀嘛哦喽哟吧呢了哇诶噢哒]))(?:哼哼+|嘿嘿+|嘻嘻+|哼)[~～!！。…\s]*$/u
const lead=/^(?:哼哼+|嘿嘿+|嘻嘻+|哼)[，,！!。~～\s]+/u
const literalEnd=/(?:[叫念写读唱]|怎么说|名字是|昵称是|台词是|原话是|意思是|比如|例如)[，,：:\s]*$/u
const onlySound=/^(?:哼哼+|嘿嘿+|嘻嘻+|哼)[~～!！。…\s]*$/u

function withoutAside(text){
  const match=action.exec(text)??sound.exec(text)
  if(!match)return text
  const main=text.slice(0,match.index)
  return literalEnd.test(main)?text:main.replace(/[，,~～\s]+$/u,'')
}
export function hasAside(text){
  return !!text&&(onlySound.test(text)||lead.test(text)||withoutAside(text)!==text||sceneBeats(text,false)!==text)
}

// No chance roll, auto-appending, or forced replacement text. Keep the
// author's first choice when the provider stacks several flourishes.
export function finishStyle(text,mode){
  if(!mode||!hasAside(text))return text
  const plain=mode==='rest'||mode==='plain'||/对不起|抱歉|是我说错|是我误会|我刚才说重了/u.test(text)
  const leading=lead.test(text)
  let out=sceneBeats(text,!plain&&!leading&&mode==='scene',!plain&&mode!=='scene')
  if(plain)out=out.replace(lead,'')
  if(plain&&onlySound.test(out))return ''
  for(;;){
    const main=withoutAside(out)
    if(main===out||!plain&&!leading&&!hasAside(main))break
    out=main
  }
  return out.trim()
}

// A per-conversation counter. Advance only on a validated QQ receipt.
export const nextRest=(remaining,text)=>hasAside(text)?3:Math.max(0,(remaining??0)-1)
