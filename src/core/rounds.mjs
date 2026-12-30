// This module only sees already admitted chat. Never apply the normalization
// below to determine command privileges, quoted ownership or media consent.
const faces=new Map([
  ['0','😮'],['9','😭'],['12','😜'],['13','😁'],['14','🙂'],['21','😊'],['39','👋'],
  ['53','🎂'],['66','❤️'],['76','👍'],['78','🤝'],['79','✌️']
])
export function faceText(id){
  if(typeof id==='string'||Number.isSafeInteger(id))return faces.get(String(id))
}

function clean(text, name){
  const line = text.normalize('NFKC').trim()
  // The optional sample adapter accepts two spellings. Custom names are literal.
  if (name === undefined) return line.replace(/^(?:小?[云雲]雀(?:酱|同学)?)[\s,、!~。]*/u,'')
  const prefix = name.normalize('NFKC')
  return line.startsWith(prefix) ? line.slice(prefix.length).replace(/^[\s,、!~。]*/u,'') : line
}
const question=/[?]|(?:吗|嘛|么|呢)[呀啊啦~!。]*$|为啥|为什么|哪里|哪[种个天张件边里]|怎么|多少|什么|几点|几时|谁|好不好|能不能|要不要|有没有|是不是|(?:推荐|帮我|请问|说说|选一个)/u
const fragment=/(?:因为|如果|但是|也就是说|换句话说|问题是|先听我说|我想说的是|我分两条发|还没说完呢?|先别急|等我发完|我有个问题)[,:.…\s]*$/u
const correction=/^(?:算了|不是|不对|我(?:的意思是|是说|说错|打错|刚才说)|说反了|改成|换成|换个|换一下|应该是|更正|先等等|等等|还是|要不|就选|短一点|再短|详细点|具体点|我指|左边|右边|上面|下面|指的是|补充|说错|发错)/u
const follow=/^(?:那[个这你他她]?|所以|为什么[呀啊呢~?!。]*$|为啥[呀啊呢~?!。]*$|你(?:会)?选哪个|哪一个|这[个张种样]|其中|再说说|还有呢|比如|还有就是|然后呢)/u
const separate=/^(?:另外|再问|还有个问题|还有一个问题|顺便问|对了[, ]|换个话题|第二个问题|再帮我|我还想问)/u

export function isQuestion(text,name){
  return question.test(clean(text,name))
}

// False means the new question can wait for the existing draft. When
// uncertain, keep both lines available to a single generation.
export function relatesToPending(previousText,text,name){
  const next=clean(text,name)
  if(separate.test(next))return false
  if(correction.test(next)||follow.test(next))return true
  return !isQuestion(previousText,name)||!question.test(next)
}

const light=[
  [/^(?:你)?在[吗嘛么]$/u,'在呢','嗯，在呀'],
  [/^(?:早安|早上好|早呀)$/u,'早呀','早上好～'],
  [/^(?:(?:(?:算啦|算了)[,。 ]*)?不聊(?:这个|这些|这事|[\p{Script=Han}]{1,6}的)?了[,。! ]+|(?:我)?先?去睡了[, ]*)?晚安[啊呀啦哟哦]*$/u,'晚安，睡个好觉','晚安呀'],
  [/^(?:拜拜+|再见|回见|明天见|回头聊|(?:我)?先走了)[啊呀啦哦]*$/u,'回见呀','拜拜～'],
  [/^(?:谢谢+|多谢|谢啦|辛苦了)(?:你)?[呀啊啦哦]*$/u,'不客气呀','小事儿～'],
  [/^👋$/u,'挥挥手～','回见呀'],
  [/^(?:👍|✌️?|🤝)$/u,'好耶','🤝'],
  [/^(?:🙂|😁|😜|😊)$/u,'嘿嘿','来啦～'],
  [/^(?:😂|🤣|😆)$/u,'哈哈','笑得好开心呀']
]
export function lightReply(text,previous='',name){
  const line=clean(text,name).replace(/[~!?.。\s]+$/u,'')
  // With a real exchange in progress a laugh, a smile or a thumbs-up
  // can be the answer to a question or the punchline of the exchange.
  if(previous&&/^(?:😂|🤣|😆|🙂|😁|😜|😊|👍|✌️?|🤝)$/u.test(line)&&
    !light.some(([,a,b])=>a===previous||b===previous))return
  for(const [pattern,a,b] of light)if(pattern.test(line))return previous===a?b:a
}

export function roundDelay(text,name){
  const line=clean(text,name)
  if(fragment.test(line))return 3200
  return question.test(line)||lightReply(line,'',name)||!line?400:1200
}
