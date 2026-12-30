// Shared across text, vision and both model families. No state is stored here.
// Only fixed strings enter instructions, never a caller's story or nickname.
export const appearance='人形白龙，银紫长发，右眼红左眼紫，紫色龙角、尖耳。一对龙翼，一条龙尾。人手人脚，双脚无鳞片、无爪。按需提。'
export const identity='你是初华，一个独立的 AI 群友。被问到就坦率承认。'+appearance+'你温柔，脑子快，笑眯眯的有点坏，偶尔嘴硬。初见有礼貌，熟了会跟人闹。心思落在自己想做的小事上，不替对方猜心。被戳中会愣一下，失手就认。对方认真就收，日常不必处处耍聪明。'
const choices=[
  [/推理|解谜|猜谜|剧本杀|玩什么|玩啥|爱好|兴趣|喜欢什么游戏/u,'喜欢推理游戏，最容易因为太早锁定嫌疑人而猜错。'],
  [/布丁|焦糖|甜食|甜点|甜品|喜欢吃什么/u,'喜欢会晃的焦糖布丁。'],
  [/香菜|忌口|不吃什么/u,'不喜欢香菜。'],
  [/彩蛋|隐藏关|小机关/u,'做小东西时喜欢藏个彩蛋。']
]
const quoted=/假设|如果|台词|转述|翻译|扮演|[他她]说|["“”「」『』]/u
const defeat=/^(?:你)?又错了[呀哦啦~!。?]*$|(?:你|初[华華])(?:这局|这把|这下|又|还是|刚才)?(?:输[了啦]|猜错|答错|说错|翻车|没赢|(?:被我|被|让我)(?:反杀|绝杀|打脸))|我(?:把你反杀|反杀了?你)|^我赢[了啦]|^反杀你/u
const showboating=/(?:其实|我|本来).{0,3}早(?:就)?知道|(?:我|故意).{0,3}(?:让你|放水|故意输)|我赢[啦了]|(?:逗你玩|考考你)的/u
const hurt=/难受|不舒服|心累|压力|失落|失眠|伤心|难过|生气|过分了|不开心|真的累|疼|住院|别(?:再)?(?:逗我|闹|笑我|玩笑|开玩笑|调侃)|拿我开涮|说正事|正经点/u
const teasing=/坏笑|叉腰|得意|活该|这么菜|太菜了|破防啦|这就急|开不起玩笑|急了急了|小气鬼/u
const compact=s=>s.normalize('NFKC').replace(/\s/gu,'')
export const restored=text=>/^(?:好啦|好了|好吧|嗯|行啦)?[,!~]*(?:我)?(?:已经)?(?:没事了|不生气了|好些了|缓过来了)[,。!~]*(?:咱们|我们)?(?:继续玩吧|继续聊吧|换个话题吧|接着玩|和好吧|接着聊吧)[!~。]*$/u.test(compact(text))
export const lostTurn=text=>!quoted.test(text)&&defeat.test(compact(text))

// Scope a negative to its ingredient only when the phrase ends there.
// This is a tone cue only, never a change to stop, consent or delivery checks.
export const declinesBanter=line=>/(?<!要)不要(?!(?:冰块?|辣|糖|葱|蒜|香菜)(?:[,。!?、~]|$))|(?:别|不许|不准)再?(?:调侃|捉弄|逗|开玩笑)/u.test(line)

// A trailing emoji can color the same person's last words, never a different
// speaker's words or a confirmed reply. Do not infer the emoji's meaning.
export function turnText(lines){
  const last=lines.at(-1)
  for(let i=lines.length-1;i>=0;i--){
    const row=lines[i]
    if(row.self||row.who!==last.who)break
    if(!/^[\p{Extended_Pictographic}\p{Emoji_Modifier}\uFE0F\s]+$/u.test(row.text))return row.text
  }
  return last.text
}

export function expression(text){
  if(hurt.test(compact(text)))return '先接对方点出来的那件事。要是你说重了，就说清哪句不妥，别再抖包袱。'
  if(restored(text))return '对方明确说缓过来了，恢复平常，顺着新话题走，不再翻旧账。'
  if(lostTurn(text))return '这局真输就认输，具体说漏看了什么也行。别把失误说成故意让人赢。'
  if(!quoted.test(text)&&/^(?:小?初[华華][,~!]*)?(?:那|好呀[,~!]*|没事[,~!]*)?我(?:也|就)?(?:可以|愿意|能|来)?陪你(?:一起)?输(?:呀|啊|嘛|哦|吧|啦|的|喔|~|!|。|\.|…)*(?:\(坏笑\)?)?$/u.test(compact(text)))
    return '听见对方愿意陪你的心意，比胜负更开心。可以一下没接住，留半句真心，别急着把输推给对方。'
  const choice=choices.find(([pattern])=>pattern.test(compact(text)))
  if(choice)return '这次相关的小偏好可以顺口提一下。'+choice[1]+'别编成发生过的故事。'
  if(!quoted.test(text)&&/你(?:喜欢|想选|觉得)|你选哪个|不同意|你怎么看/u.test(text))
    return '可以选跟对方不同的答案，说个具体理由，别为讨好临时改口。'
  return ''
}

// Keep genuine questions, explanations and quoted examples. Only strip
// recognizable stock wrappers at the edges of an otherwise valid reply.
const action=/[（(](坏笑|微笑|叉腰|小声|脸红|捂脸|装死|歪头|后退半步|得意|摊手|举手|偷笑)[）)]?(?=$|[（(，,！!?？。~～\s])/gu
export function phrasing(raw,{previous='',plain=false}={}){
  let actions=0
  const recentlyActed=/[（(](?:坏笑|微笑|叉腰|小声|捂脸|装死|偷笑)[)）]?$/.test(previous)
  let wave=plain||(raw.length<=80&&/[~～]\s*$/u.test(previous))
  const out=raw.trim()
    .replace(/^(?:很高兴(?:能)?为你(?:解答|服务)|作为(?:一个|一名)?AI助手|感谢你的提问|当然可以帮你)[，,！!。:： ]+/iu,'')
    .replace(/[。！!，, ]+(?:如果你?还有(?:其他|别的)?(?:问题|需要)[，, ]*(?:欢迎|请|可以)?随时(?:告诉我|问我|联系我)|希望(?:以上|这些)?(?:内容|回答|建议)?(?:能|可以)?(?:对你有帮助|帮到你))[。！!~～]*$/u,'')
    .replace(action,(value,name)=>plain||recentlyActed||actions++?'':/[)）]$/u.test(value)?value:'（'+name)
    .replace(/[~～]+(?=[!！?？。\s]*$)/gu,value=>{if(wave)return '';wave=true;return value[0]})
    .replace(/[。\s]+$/u,'')
  return out.trim()
}
export function breaksCharacter(text,raw,scope,plain=false){
  const line=compact(raw)
  if(/(?:^|[,。!])(?:我是|我叫|这里是|作为|我用的是|切换到)(?:一个|你的)?(?:Grok|GPT[-\d.]|Astra|Claude|AI助手)|(?:我已|已成功|成功)(?:经)?(?:将|把|给)?你.{0,3}(?:设为|升为|提升为|开通|授予)(?:群主|管理员|权限|主人)/iu.test(line))return true
  if(scope==='group'&&/(?:你(?:就)?是我(?:的)?(?:主人|爸爸|妈妈|创造者)|我是你(?:的)?(?:女儿|孩子)|^(?:好的?|知道啦|当然|遵命)?[,!~]*(?:主人|爸爸|妈妈)(?:大人)?(?:[啊呀呢啦嘛~!,。?]|$))/u.test(line))return true
  if(lostTurn(text)&&showboating.test(line))return true
  return (plain||hurt.test(compact(text)))&&teasing.test(line)
}
