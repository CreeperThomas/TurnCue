// Session-only state. Only a valid delivery receipt can open a two-minute
// exchange. Message IDs and the owners of quoted replies stay out of history.
import {roundDelay,lightReply,relatesToPending,isQuestion} from '../core/rounds.mjs'
import {judge} from './judge.mjs'
import {groupBoundary} from './group-boundary.mjs'
import {sharedTopic} from '../memory/group.mjs'
import {stickerMode} from '../private/stickers.mjs'

const horizon=120_000
const continuation=15_000
const lifetime=45_000
const shareCooldown=180_000
const skip=(reason,keep=false)=>({reason,keep})
const userLine=({who,text,at,ms,face})=>({who,text:face&&text.length+face.length<=180?text+face:text,at:!!at,ms})
const normalize=text=>text.normalize('NFKC').trim().replace(/雲雀/gu,'云雀')

// Distinguish calling someone from mentioning them in a story. Do not infer
// a QQ mention from text. Work with normalized text only for local matching.
const greeting=/^(?:(?:喂|欸|诶|哎|嘿|嗨|哈[啰喽]|你好|早安|早呀|在吗|在嘛|hi|hello)[~!,。?、\s]*)?小?云雀(?:酱|同学|同學|姐姐?)?/iu
const callEnd=/(?:[,。!?、~\s]+|^(?:我?爱你[呀啊啦]?|我?想你了?|早上好|晚上好|你好|嗨|在[吗嘛]|晚安))小?云雀(?:酱|同学)?[~!?呀啊啦呢。\s]*$/u
const mention=/^(?:发过|发的|发了|说的|说过|说了|说话|说要|说她|说[:,"“「]|刚才?|之前|昨天|是不是在|在群|在和|在跟|在说|在聊|也在|的|和|跟|被|让|这(?:个|人)|不在(?![吗嘛么?])|要来(?![吗嘛么?])|回(?:复|答)了|觉得(?!呢)|好像|都|又在)/u
const callStart=/^(?:$|[\s~,!?.。…、呀啊呢哇在你我爱想能可有要会来帮陪好听早晚今明怎干做猜快选看喜请敢还真别不停闭先等喂聊给问醒吃玩打发]|说说|觉得呢|回答我|回我|是不是|一起|推荐(?!的|过|了)|谢谢|拜拜|再见)/u
// A standalone challenge can be a call. “云雀斗图输了” is still a report.
const playCall=/^(?:接梗|服不服|认输吧|再来一局|再猜一次|来战)[~!。?吧嘛呀啦啊]*$/u
const directLaugh=/^(?:哈哈哈+|绷不住了?|笑死我了)[~!。呀啊啦]*$/u
// A standalone English greeting followed by spaces can look like a nickname.
// Keep the exception narrow: "hello, Bob?" is still directed elsewhere.
const quotedGreeting=/^(?:hi|hello)(?:[,!~。?\s]+(?:你好[呀啊]?|在[吗嘛]))?[~!?.。\s]*$/iu
// Two clusters of pinyin initials look like handles on both sides of a comma.
// Only a structured mention or a checked quote can disambiguate this shape.
const pairedInitials=/^[bcdfghjklmnpqrstvwxyz]{3,10}(?:\s*[,、]\s*|\s+)[bcdfghjklmnpqrstvwxyz]{3,10}[?!.。~]*$/iu
const timeLead=/^(?:(?:这|下)?周[一二三四五六日天末]|这周|下周|今天|明天|后天|今晚|明晚|早上|上午|中午|下午|晚上|现在|等会儿?|一会儿?)(?:早上|上午|中午|下午|晚上)?/u
function vocative(text){
  const first=greeting.exec(text)
  if(first){
    const rest=text.slice(first[0].length)
    if((callStart.test(rest)||timeLead.test(rest)||playCall.test(rest)||stickerMode(rest)==='sticker'||directLaugh.test(rest))&&!mention.test(rest.trimStart()))
      return rest.replace(/^[\s~,!?.。…、呀啊哇]+/u,'')
  }
  const last=callEnd.exec(text)
  if(last)return (text.slice(0,last.index)+last[0].split(/小?云雀/u)[0]).replace(/[,、\s]+$/u,'')
}

// Speaker labels, quoted lines and third-person reports do not establish a
// dialogue with the bot, even when their content sounds like a direct reply.
const quotation=/^(?:["“「『《‘']|转发|转达|转述|复读|引用|原话|听说|据说|回复.{1,8}:|.{1,10}:["“「『‘'])|(?:说|问|写|喊|发)(?:了|的)?[,:\s]*["“「『‘']|(?:原话是|这是.+(?:说|写)的|是歌词)/u
const reported=/^(?:昨天|刚才?|之前|我(?:的)?)?(?:[他她]们?|有人|别人|人家|朋友|同学|群主|[小阿老]\p{Script=Han}{1,3})(?:刚才?|之前|还|也|跟我|对我|又|在|昨天|说过)*(?:说|问|喊|叫|发|回|让|觉得|告诉我|喜欢|爱你|想你|夸|害羞|脸红)/u
const gameReport=/^(?:[他她]们?|群主|楼上|[小阿老]\p{Script=Han}{1,3})(?:刚才?|昨晚|昨天|今天|也|又|被|在){0,4}(?:斗图|反杀|翻盘|赢了|输了|猜错|认输)/u
const exclude=/(?:不是|没有?)(?:在)?(?:问|叫|喊|找|说|跟|和|对)你|不是你[,!。]?是|没人问你|你们?俩|你们两[个位]|楼上(?:说|讲|猜|答|选|赢|输)/u
const redirect=/(?:(?:我|这句|刚才)(?:是|在|正|刚才)*(?:跟|和|对|问|叫|回|找|说)|我(?:问|说)的是|[(,]对|让|等)(?:他|她|别人|[小阿老]\p{Script=Han}|群主)/u
const handle=/^(?:(?:[小老阿]|大(?!家|伙))\p{Script=Han}{1,3}|\p{Script=Han}{1,3}[哥姐酱总]|群主|管理员|楼上|楼主|同桌|班长|[a-z]{2,12})$/iu
const lead=/^([\p{Script=Han}a-z]{1,6})[,:、\s]+(.*)$/iu
const connectives=/^(?:嗯+|好[的吧啦呀]?|行吧|那.*|这[回下次局把波]|所以|就|啊+|诶|欸|对[了啊]?|是吗|可是|但是|然后|怎么|为什么|原来|不是|没有|等[等下]|哈+|嘿+|不过|其实|谢谢|没事|你.*|我.*|哎呀|对不起|说真的|没想到|还有|如果|真的|当然|快|来|好像|可以|等等|比如|话说|还有呢|顺便|大家|各位|大伙|群友)$/u
const secondPerson=/^(?:你|怎么|打游戏|打球|在[吗嘛不]|爱你|想你|今晚|今[天晚]|周[一二三四五六日末]|晚上|明天|来[吗不]|出来|有空|忙[吗不]|到哪|一起|还来|说句话|帮我|等我|别忘|快来|几点|走[吗不]|吃饭|接招|斗图|接图|服不服|认输)/u
function otherPerson(text){
  if(exclude.test(text)||redirect.test(text))return true
  const parts=lead.exec(text)
  if(parts&&timeLead.exec(parts[1])?.[0]===parts[1])return otherPerson(parts[2])
  if(parts&&!connectives.test(parts[1])&&(handle.test(parts[1])||secondPerson.test(parts[2])))return true
  // 小林你来吗 has no punctuation separating the nickname from the request.
  for(let n=2;n<=Math.min(12,text.length-1);n++){
    const word=text.slice(0,n)
    if(handle.test(word)&&!connectives.test(word)&&secondPerson.test(text.slice(n)))return true
  }
  const end=/(?:[,、\s]|爱你|想你|谢谢)[呀啦啊]?([^,、\s]+?)[~!?.。]*$/u.exec(text)
  return !!end&&handle.test(end[1])&&!connectives.test(end[1])
}

const stop=/^停[了下吧~!。]*$|^(?:大家|请|都)?安静(?:一下)?[吧~!。]*$|滚开|有病吧|吵架|(?:别|不要|不用|不必|不许|不准|无需|不需要)(?:再|继续|来|给我|跟我|和我)*(?:回|接|理|答|说|聊|打扰|搭理|插|管|烦|闹|叫|提|开玩笑|刷屏|斗图|发图|发表情)|别吵|停聊|停止|不想(?:再|跟你|和你)?聊|到此为止|安静点|住嘴/u
const farewell=/(?:^|[,.。!~、]|我|那|好[的了吧啦]?|嗯+|就|先)(?:晚安|拜+|再见|回见|明天见|下次(?:再)?[聊见说]|改天(?:再)?聊|回头聊|先?不聊了?|先?走了|先?下(?:线)?了|先?去睡(?:觉)?了?|睡了|去忙了|就?先?这样|聊到这[里儿]?|不用了?|(?:算[了啦])+|到这吧|结束了|散了)(?:拜+)?[呢呀啦吧哈哦咯哟啊喽~.!。]*$/iu
const resolved=/(?:已经|都|我|这边|自己|那|这事|^|[,。!])(?:自己|已经|刚才?|刚刚)?(?:解决了?|搞定了?|找到了|弄好了|修好了|处理好了|好了(?:好了)?|没事了?|想通了|明白了|懂了|知道了|有人(?:帮|回|接|答)(?:过?我)?了)[啦哈呀吧呢~.!。]*$/u
const thanks=/^(?:谢+|谢谢(?:你|大家|各位)?|谢了|多谢|辛苦了|感谢(?:你|大家)?|收到|了解|不客气|知道了|明白了|懂了|原来如此|好[的嘞哒])(?:啦|呀|啊|哈|哦|了|哇|喽)*$/u
const reaction=/^(?:嗯+|哦+|好[呀啊吧]?|行[吧啊]?|ok+|[哈嘿呵]+|6+|👌|👍|😂|🤣)$/iu
const silence=/^(?:[.。~!、,—]+|[\p{Extended_Pictographic}\p{Emoji_Modifier}\uFE0F]+|(?:有点|好|太|真)?尴尬[了啊呀]*|尬住了?|笑死我?了?|绷不住了?)$/u
const closing=/(?:到此结束|先?打住|散会|散场|你们(?:接着|继续)?聊|(?:聊|玩|说)到这[里儿]?|(?:就|我就是?)随口一说|我(?:先|去|先去)(?:忙|吃饭|洗澡|上课|开会|撤)|算了[,。]?尴尬)[了吧啦呀哈~!。]*$/u
const affirmative=/^(?:嗯+|好[呀啊]?|行[啊]?|ok+)$/iu
const group=/^(?:那|顺便|另外|话说|换个话题|请问|问问|问下)?[,\s]*(?:大家|你们|各位|群友|大伙|兄弟们|家人们|群里|有没有人|有人(?:来|想|要|能|会|知道|一起|玩|在|吗)|有?谁(?:来|想|有空|知道|能)|求(?:推荐|安利|助|建议|解答))/u
// During a quiet return the same speaker may turn to the room mid-thread.
// Require an invitation after 谁 so a question like 还有谁是嫌疑人 still follows.
const invitationPrefix=/^(?:(?:那|顺便|另外|话说|请问|问问|问下|现在|一会儿?|等会儿?|等下|晚点|今天|明天|后天|今晚|明晚|晚上|下午|周末|周[一二三四五六日天])[,、~]*){0,3}/u
const roomInvitation=/^(?:还?有(?:没有|木有)人|(?:还?有)?(?:人|谁)(?:还)?(?:想|要|能|有空|一起|来|玩|打|开黑|组队|上线|上号|再来|参加|报名|缺人))/u
const shift=/^(?:接下来聊点别的|我问个别的|换(?:个|一下)?话题|另起一题|题外话|说点别的|扯远了|插播|通知一下|说个正事|不说这个|我(?:刚刚?)?(?:到家|到公司|下班|出门|出发|上班|下课|洗完澡|吃完饭)了?[啦啊哈呀~!。]*$)/u

// Without a structured address, a name embedded in a sentence is usually
// about her. A real @ or verified reply is stronger than that weak signal.
const nameReport=/云雀(?:刚才?|之前|昨天|也|又|曾经|曾)?(?:说(?:过|了|的|她|他|自己|[,:“「"])|问(?:过|了|的)|发(?:过|的|了)|告诉我|回(?:复)?(?:了|过))/u
function classify(turn,quoted=false){
  const text=normalize(turn.text),called=vocative(text)
  const named=called!==undefined
  const body=(called??text).replace(/\s/gu,'')
  const words=body.replace(/[~.!。]+$/u,'')
  const guard=judge([{...turn,at:true}])
  const unsafe=(!turn.at&&!named&&!quoted&&/难受/u.test(text))||turn.otherAt||guard.decision!=='speak'||(!text&&!turn.at)||/[@\p{Cc}\p{Cf}]/u.test(text)||
    stop.test(body)||stop.test(text.replace(/\s/gu,''))
  const destination=turn.at||quoted?text.replace(/^(?:小白龙|小龙|白龙)云雀[\s,!~。?、]*/u,''):text
  const initials=(turn.at||quoted)&&pairedInitials.test(text)
  const elsewhere=(!initials&&otherPerson(called??destination))||quotation.test(text)||reported.test(text)||
    (!named&&(gameReport.test(text)||nameReport.test(text)||(!turn.at&&!quoted&&text.includes('云雀'))))
  const clauses=words.split(/[,。!~]+/u).filter(Boolean)
  const ending=words.replace(/(?:谢+|多谢)(?:你|大家)?[呀啦啊]*$/u,'')
  const laugh=(turn.at||named)&&directLaugh.test(body)
  const light=lightReply(body)
  const ended=!laugh&&(silence.test(body)||closing.test(words)||farewell.test(ending)||resolved.test(ending)||thanks.test(ending)||
    (clauses.length>0&&clauses.every(part=>thanks.test(part)||reaction.test(part)||resolved.test(part)||farewell.test(part))))
  return {text,body,named,unsafe,elsewhere,ended,light,affirmative:affirmative.test(words),
    publicTurn:group.test(text),shift:shift.test(body),opening:lull.test(body)||share.test(body)}
}

// A stop, a switch to someone else or a closing must invalidate old work now,
// even while the bridge is waiting for a delivery receipt. The caller verifies
// a structured reply's ID against this session via addressed().
export function deferredSafe(turn,reply){
  if(reply!==undefined&&!reply)return false
  // This check only buffers the turn. Authorship is checked before use.
  const cue=classify(turn,reply!==undefined)
  return !cue.unsafe&&!cue.elsewhere&&(!cue.ended||cue.affirmative||!!cue.light||!!turn.nativeFace)&&!cue.shift
}

// Only an explicit reference to the speaker's own thread can restore the
// exchange after another person speaks. A new greeting never imports it.
const refer=/(?:刚才|刚刚|之前|前面|上面)(?:咱们|我们|你|我)?(?:聊|说|提|讲|问|选|猜|推荐|那|这个)|接着(?:说|聊|讲|刚才|上次)|继续(?:刚才|上面|说|讲|聊)/u
// A bystander can break implicit focus. A question referring to a specific
// detail of this speaker's last acknowledged response can restore it.
function refersBack(cue,thread){
  if(!thread||thread.ending||thread.kind==='join'||cue.shift||cue.publicTurn||cue.opening)return false
  if(!/^(?:那你|为什么|为啥|怎么|你刚才|你说|你选|你猜)/u.test(cue.body))return false
  const reply=thread.history.at(-1)?.text??''
  for(const [,word] of cue.body.matchAll(/(?=([\p{L}\p{N}]{2}))/gu))
    if(reply.includes(word)&&!/^(?:什么|怎么|为什|为啥|今天|你说|你选|这个|那个|那你|我们|你猜|刚才)$/u.test(word))return true
  return false
}
// An explicit opening or an observed lull around a concrete unanswered
// topic. Never initiate on a clock tick, a routine greeting or a sad status.
const lull=/^(?:怎么|今天|这群|这就|群里|大家|这里|突然|又|好像|都|这么|那么|有点|也太|好|太|这么久|真|现在){0,5}(?:安静|冷清|冷场|没人说话|没人聊天|都不说话|没人接话|没人接梗|没人冒泡)[了啦啊呢呀吧吗嘛诶哎哦~!。?]*$/u
const share=/^(?:(?:有点无聊|冷场了|好尴尬),?)?(?:(?:有没有人|有人|谁)(?:能|可以)?来?)?(?:来个话题|聊点什么|聊点啥|说点有趣的|讲个笑话|来个谜语|来个脑筋急转弯|活跃一下|分享点好玩的|起个话题|(?:暖|救)(?:个|一下)?场|接个梗)[~!。?呀吧嘛呢啊]*$/u
const reflective=/纠结|卡住|选不出|好难|没灵感|想试试|想推荐|有点意思|真好看|好好看|太好看|真不错|有点无聊|求个建议/u
const personal=/想你|爱你|喜欢你|吃醋|恋爱|分手|生病|住院|不开心|好累|焦虑|难过|伤心|压力|失眠|崩溃|害怕|很烦|别提|不想|不喜欢|不再喜欢|严肃|认真|正事/u
const interest=/推理游戏|剧本杀|猜凶手|解谜|谜题|焦糖布丁|藏彩蛋|小游戏/u
const challenge=/有没有人|有人(?:来|玩|比我|一起)|缺一|来一局|谁敢|求带|求推荐|来不来|敢不敢|挑战/u
const open=/大家有(?:什么|啥)|有人(?:玩|来|帮|懂)|有谁(?:能|想|会|知道)|哪位(?:能|想|会|知道|懂)|求(?:带|帮忙|指点)|群里有(?:人|没有)|谁(?:会|懂|帮忙)|能不能来个人/u
const setup=/还是|或者|选哪个|二选一|一个是|另一个是|求推荐|帮我选|大家觉得|你们觉得/u
const answerExpected=/(?:吗|嘛|要不要|行不行|能不能|好不好|可以不|对不对)[呀啊呢~!?.。？！～]*$/u

// A public suggestion is not yet a one-to-one conversation. Look for an
// answer to our line, a challenge or a reference to a concrete detail.
const pickup=/^(?:那(?:你|[上下]面|还有|[这那]个呢)|你(?:说|猜|选|来|先|觉得|输了|错了|赢了)|为啥|为什么|怎么|然后呢|还有|真[的假]|有道理|说得对|再来一[局题]|我(?:猜|选|来(?:猜|试|解|[!。~]|$))|答案是|谜底是|是.+吗|能不能|可以吗|不对|猜错|服不服)|被你猜中|你被我反杀/u
function picksUp(cue,previous){
  const {body}=cue
  if(cue.elsewhere||cue.shift||cue.publicTurn||cue.opening||(cue.ended&&!cue.affirmative)||personal.test(body))return false
  if(pickup.test(body)||refer.test(body))return true
  if(answerExpected.test(previous)&&/^(?:喜欢|可以|想|要|行|好|嗯|对|是|没错)[啊呀哦呢!~。]*$/u.test(body))return true
  if(/谜[语面]|猜|哪[个位种]|什么|还是/u.test(previous)&&/^(?![我你他她])[\p{L}\p{N}]{1,6}[?~!。]*$/u.test(body))return true
  for(const [,word] of body.matchAll(/(?=([\p{L}\p{N}]{2}))/gu)){
    if(previous.includes(word)&&!/^(?:什么|怎么|这个|那个|不是|一个|今天|现在|我们)$/u.test(word))return true
  }
  return false
}

// Ignore a burst of identical sticker requests from this speaker. Leave
// room for a different move in the game and never cache the image itself.
function repeatedSticker(cue,prior,ms){
  if(!prior||ms-prior.ms>=4000||stickerMode(cue.body)!=='sticker')return false
  const text=normalize(prior.history.findLast(line=>!line.self)?.text??'')
  const key=t=>t.replace(/[\s~!。?吧嘛呀啦啊]+$/gu,'')
  return key(cue.body)===key(vocative(text)??text)
}

export function conversation(){
  let activity=[],focus,options,lastJoin,lastAttempt=-Infinity,lastShare=-Infinity,lastSpeak=-Infinity,lastTilde=-Infinity
  // Distinct questions can coexist during generation. Identity is the
  // version token. Only a supplement invalidates the previous revision.
  const pendingPlans=new Set()
  const latest=who=>Array.from(pendingPlans).findLast(plan=>plan.who===who)
  const active=plan=>pendingPlans.has(plan)
  const replies=new Map(),warmth=new Map(),threads=new Map(),grants=new Map()
  const detached=new Map()
  // A quote can cross participants. Track dependencies out of band, including
  // answers to quotes, so withdrawing the source also invalidates derivatives.
  const owners=new WeakMap()
  const depends=(plan,who)=>plan?.who===who||plan?.history.some(line=>owners.get(line)?.has(who))
  // A grant can query SQLite. Keep it only while that speaker can still
  // influence a turn. A quote can outlive the original speaker's thread.
  function pruneGrants(){
    if(!grants.size)return
    const needed=new Set(warmth.keys())
    function retainLine(line){
      const ids=owners.get(line)
      if(ids)for(const who of ids)needed.add(who)
    }
    function retain(plan){
      if(!plan)return
      needed.add(plan.who)
      for(const line of plan.history)retainLine(line)
    }
    retain(options);retain(focus)
    for(const plan of pendingPlans)retain(plan)
    for(const thread of threads.values())retain(thread)
    for(const line of replies.values())retainLine(line)
    for(const who of grants.keys())if(!needed.has(who))grants.delete(who)
  }
  function prune(ms){
    for(const [who,item] of detached)if(ms-item.ms>=continuation)detached.delete(who)
    activity=activity.filter(x=>ms-x.ms<10_000)
    for(const [who,thread] of threads){
      if(ms-thread.ms>=horizon)threads.delete(who)
      else thread.history=thread.history.filter(line=>ms-line.ms<horizon)
    }
    if(focus&&ms-focus.ms>=horizon)focus=undefined
    if(options&&ms-options.ms>=30_000)options=undefined
    else if(options)options.history=options.history.filter(line=>ms-line.ms<30_000)
    for(const plan of pendingPlans)if(ms-plan.first>=lifetime||ms>=plan.waitUntil)pendingPlans.delete(plan)
    for(const [id,line] of replies)if(ms-line.ms>=horizon)replies.delete(id)
    for(const [who,state] of warmth)if(ms-state.ms>=1_800_000)warmth.delete(who)
    pruneGrants()
  }
  function reset(){
    activity=[];focus=options=lastJoin=undefined;pendingPlans.clear()
    lastAttempt=lastShare=lastSpeak=lastTilde=-Infinity
    replies.clear();warmth.clear();threads.clear();grants.clear();detached.clear()
  }
  function leave(who,personal=false){
    detached.delete(who)
    if(options?.who===who)options=undefined
    for(const [id,line] of replies)if(owners.get(line).has(who))replies.delete(id)
    for(const [key,thread] of threads)if(depends(thread,who))threads.delete(key)
    if(depends(focus,who))focus=undefined
    for(const plan of pendingPlans){
      if(depends(plan,who)||(!personal&&plan.kind==='join'))pendingPlans.delete(plan)
    }
    return !pendingPlans.size
  }
  // A message filtered by the bridge still counts as someone taking the
  // floor. Retain only the pseudonym and time, never the filtered content.
  function observe(who,ms){
    if(focus?.who!==who)focus=undefined
    if(options?.who!==who)options=undefined
    for(const plan of pendingPlans){
      if(plan.who!==who&&(plan.kind==='join'||plan.kind==='follow'&&!plan.question))pendingPlans.delete(plan)
    }
    activity.push({who,ms})
    if(activity.length>12)activity.shift()
  }
  function interrupt(who,ms){
    if(!who){reset();return true}
    // A permission change on another connection is not a chat message.
    if(Number.isFinite(ms)){prune(ms);observe(who,ms)}
    warmth.delete(who);grants.delete(who)
    return leave(who,ms===undefined)
  }
  // An unsupported segment is activity, not evidence of a topic change.
  // Keep confirmed replies available but cancel speculative joins.
  function unsupported(who,ms,kind){
    prune(ms)
    observe(who,ms)
    if(kind)detached.set(who,{ms,kind})
    options=undefined
    for(const plan of pendingPlans)if(plan.kind==='join')pendingPlans.delete(plan)
  }
  // A second connection can also withdraw consent. Never reuse an old
  // thread or a quoted answer (including indirect quotes) after that.
  function revalidate(){
    for(const [who,current] of grants)if(!current())interrupt(who)
  }
  function consider(turn,reply,context={},grant,restrained=false,verifiedQuote=false){
    const {who,ms,at}=turn
    prune(ms)
    revalidate()
    if(grant)grants.set(who,grant)
    const busy=activity.some(r=>r.who!==who&&ms-r.ms<7000)
    const crowded=activity.length>=6
    observe(who,ms)

    const quoted=replies.get(reply)
    // A trusted, one-turn authorship check grants no access to the quoted
    // content or an unrelated conversation. Never cache this ID as a receipt.
    const unseen=verifiedQuote===true&&!quoted&&typeof reply==='string'&&
      /^-?[1-9]\d{0,15}$/.test(reply)&&Number.isSafeInteger(Number(reply))
    const cue=classify(turn,!!quoted||unseen)
    const direct=at||cue.named||!!quoted||unseen
    const pending=latest(who)
    const thread=threads.get(who)
    const focused=focus?.who===who?focus:refersBack(cue,thread)?thread:undefined
    const current=!unseen&&!!focused
    const answering=current&&cue.affirmative&&
      answerExpected.test(focused.history.at(-1).text)
    if(cue.unsafe||context.boundary==='stop'||context.stopped===true||
      (unseen&&(!cue.text||groupBoundary(cue.text))))
      return skip('已收住，不再接这句',!interrupt(who))
    if(reply!==undefined&&!quoted&&!unseen)return skip('这条引用没有指向本轮的云雀',!leave(who))
    if(cue.elsewhere&&!(unseen&&quotedGreeting.test(cue.text)))return skip('转述或在和别人说话',!leave(who))
    const light=(cue.light||turn.nativeFace)&&(direct||current&&focused.kind!=='join'||pending&&pending.kind!=='join')
    if(cue.ended&&!answering&&!light)return skip('这句就聊到这里',!leave(who))
    if(!direct&&!current&&!pending&&pendingPlans.size)return skip('保留正在回答的问题',true)

    if(restrained&&!direct){
      const body=cue.body.replace(invitationPrefix,'')
      if(cue.opening||group.test(body)||roomInvitation.test(body)){
        // End implicit continuity without dropping confirmed, quotable replies.
        focus=options=undefined
        if(pending)pendingPlans.delete(pending)
        return skip('先听群友聊')
      }
    }
    const nearby=pending&&!pending.ending&&!unseen&&ms-pending.ms<continuation&&
      !(pending.kind==='join'&&(pending.attempted||direct))
    const separate=nearby&&pending.attempted&&!pending.waiting&&!relatesToPending(pending.history.at(-1)?.text??'',cue.text)
    const continuing=nearby&&!separate
    const resume=direct&&thread&&(quoted?thread.history.includes(quoted):refer.test(cue.text))
    const previous=unseen?undefined:continuing?pending:current?focused:resume?thread:undefined
    const {opening}=cue
    const newTopic=cue.shift||(!direct&&(opening||cue.publicTurn&&!(continuing&&pending.kind==='join')))
    if(!newTopic&&!quoted&&repeatedSticker(cue,previous,ms))return skip('刚接过同一张图',continuing)
    if(newTopic&&(previous||thread))leave(who)
    const familiar=(warmth.get(who)?.count??0)>=2||context.impression==='warming'||
      (Number.isFinite(context.familiarity)&&context.familiarity>=0.5)
    const allowed=context.impression!=='cautious'
    const canJoin=!restrained&&allowed&&!personal.test(cue.body)&&!crowded&&!busy&&!cue.shift
    const pickedUp=previous?.kind!=='join'||continuing||quoted||picksUp(cue,previous.history.at(-1).text)
    let kind,wait,reason,ambient=false,history=[]
    if(!newTopic&&previous&&pickedUp)history=previous.history
    if(direct){
      kind='direct';reason=unseen?'在回复云雀的旧消息':quoted?'在回云雀刚说的话':'有人在叫云雀'
      if(quoted&&!newTopic&&!history.includes(quoted))history=[quoted]
      if(!reply&&!history.length&&options?.who===who&&/选|哪个|哪种|哪边|怎么挑|你觉得/u.test(cue.body))history=options.history
    }else if(continuing&&!newTopic&&(pending.kind!=='join'||canJoin)){
      kind=pending.kind;wait=pending.wait;reason='等对方把这几句说完'
      ambient=pending.ambient
    }else if((current||separate)&&!newTopic&&pickedUp){
      kind='follow';reason='还在和同一位群友聊'
    }else{
      const topic=interest.test(cue.text)
      const shared=context.regular&&sharedTopic(context.interests,cue.text)&&reflective.test(cue.text)
      // Invitation and setup must come from this speaker. An old mention or a
      // bystander's message must never turn an unrelated question into a join.
      const rule=judge([turn])
      const invited=rule.decision==='speak'||open.test(cue.text)||(topic&&challenge.test(cue.text))
      const cooldown=lastJoin?.answered?(familiar?60_000:90_000):180_000
      ambient=opening||!invited
      const shareReady=!ambient||ms-lastShare>=shareCooldown
      const ready=canJoin&&shareReady&&ms-lastSpeak>=30_000&&ms-lastAttempt>=30_000&&
        (!lastJoin||ms-lastJoin.ms>=cooldown)
      const prior=options?.who===who?options.history:[]
      focus=options=undefined
      if(pending?.kind==='join')pendingPlans.delete(pending)
      if(!ready||(!invited&&!opening&&!((topic||shared)&&familiar&&!cue.shift))){
        if(ready&&rule.review&&setup.test(cue.text))
          options={who,ms,history:[...prior,userLine(turn)].slice(-3)}
        return skip(busy||crowded?'群友正聊得起劲':'先听大家聊')
      }
      history=opening?[]:prior
      kind='join';wait=opening?12000:invited?(familiar?4200:7000):15000
      reason=opening?'等一等，还没人接就分享一个小话题':invited?'先让群友接，没人接再看看':'有感兴趣的话题，等大家说完'
    }
    if(kind!=='join'){
      wait=roundDelay(cue.body)
      if(wait===3200)reason='这句话还没说完，再等一下'
    }
    history=history.filter(line=>ms-line.ms<horizon)
    if(cue.text)history.push(userLine(turn))
    options=focus=undefined
    const merge=continuing&&!newTopic&&(!quoted||pending.history.includes(quoted))
    if(merge||pending?.kind==='join')pendingPlans.delete(pending)
    const plan={who,ms,first:merge?pending.first:ms,kind,wait,reason,ambient,history:history.slice(-20)}
    // A prior turn can be deferred during QQ delivery. Never attach a
    // picture that arrived after the turn which is being replayed.
    const item=detached.get(who)
    const eligible=item&&item.ms<=ms
    const unseenMedia=eligible?item.kind:merge&&pending.detached
    if(eligible)detached.delete(who)
    if(unseenMedia&&!reply&&kind!=='join'&&!newTopic)plan.detached=unseenMedia
    if(merge)plan.merged=true
    if(merge&&pending.unseen||unseen)plan.unseen=true
    if(!merge&&light&&!answering){
      plan.light=lightReply(cue.body,history.findLast(row=>row.self)?.text)
      if(farewell.test(cue.body)||thanks.test(cue.body))plan.ending=true
    }
    if(!plan.light&&(isQuestion(cue.body)||merge&&pending.question))plan.question=true
    if(busy||crowded)plan.busy=true
    if(kind!=='join'&&familiar)plan.familiar=true
    const checks=new Set()
    for(const line of plan.history)for(const owner of owners.get(line)??[]){
      if(owner!==who&&grants.has(owner))checks.add(grants.get(owner))
    }
    if(checks.size)plan.current=()=>[...checks].every(check=>check())
    pendingPlans.add(plan)
    return plan
  }
  function attempted(plan){
    if(!active(plan))return
    plan.attempted=true
    if(plan.kind==='join'){
      lastAttempt=plan.ms
      if(plan.ambient)lastShare=plan.ms+plan.wait
    }
  }
  function waitForMore(plan,ms=plan?.ms){
    if(active(plan)&&plan.kind!=='join'){
      plan.waiting=true
      plan.waitUntil=ms+3200
    }
  }
  function finish(plan){
    if(!plan?.waiting)pendingPlans.delete(plan)
  }
  function rememberReply(text,id,ms,origins){
    const line={who:'云雀',self:true,text,ms}
    owners.set(line,origins)
    replies.set(id,line)
    if(replies.size>20)replies.delete(replies.keys().next().value)
    lastSpeak=ms
    if(/[~～]/u.test(text))lastTilde=ms
    return line
  }
  // A delivered public introduction can be quoted but never opens a
  // personal thread or increases anyone's familiarity.
  function introduced(text,id,ms){
    if(!id||!text||!Number.isFinite(ms)||replies.has(id))return false
    rememberReply(text,id,ms,new Set())
    return true
  }
  function confirmed(plan,text,id,ms){
    if(!active(plan)||plan.waiting||!id||!text||!Number.isFinite(ms)||ms<plan.ms||ms-plan.first>=lifetime)return false
    const {who,kind}=plan
    const origins=new Set([who])
    for(const item of plan.history)for(const owner of owners.get(item)??[])origins.add(owner)
    const line=rememberReply(text,id,ms,origins)
    plan.delivered=true
    if(plan.ending){
      threads.delete(who)
      if(focus?.who===who)focus=undefined
    }else{
      focus={who,ms,kind,history:[...plan.history,line].slice(-20)}
      threads.set(who,focus)
    }
    if(lastJoin&&plan.history.some(row=>row.self&&row.ms===lastJoin.ms))lastJoin.answered=true
    if(kind==='join'){
      lastJoin={ms,answered:false}
      if(plan.ambient)lastShare=ms
    }
    if(kind==='follow')warmth.set(who,{count:Math.min(4,(warmth.get(who)?.count??0)+1),ms})
    finish(plan)
    return true
  }
  function style(text){
    const single=text.replace(/[~～]+(?=[！!?？]*$)/u,'~')
    if(lastTilde!==lastSpeak||!Number.isFinite(lastSpeak))return single
    return single.replace(/~(?=[！!?？]*$)/u,'').trimEnd()
  }
  function addressed(turn,reply){
    prune(turn.ms)
    revalidate()
    if(reply!==undefined)return replies.has(reply)
    if(turn.at||vocative(normalize(turn.text))!==undefined)return true
    const previous=latest(turn.who)??focus
    const cue=classify(turn)
    if(previous?.who!==turn.who)return refersBack(cue,threads.get(turn.who))
    if(previous.ending)return false
    if(cue.elsewhere||cue.shift||cue.publicTurn||cue.opening)return false
    return previous.kind!=='join'||(previous===focus&&picksUp(cue,previous.history.at(-1).text))
  }
  return {active,consider,confirmed,introduced,attempted,waitForMore,finish,interrupt,unsupported,reset,prune,addressed,style}
}
