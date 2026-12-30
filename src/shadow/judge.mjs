import {promptAttack} from './prompt-guard.mjs'
import { decide, signals } from '../core/turn.mjs'

// Distress alone asks for discretion when listening. It need not silence
// a direct request for help. An explicit stop always wins.
const pause = (text, addressed = false) => (!addressed && /难受|很难过|好伤心/.test(text)) ||
  /闭嘴|别打扰|不想聊|不用回|无需回/.test(text) ||
  /别再?说|别回|别接话|别插嘴|别闹|别再?开玩笑|别烦|不要再?(?:说|回|开玩笑|打扰)|别再?聊|别再?提|别吵|别理我|别搭理我|不需要回复|不要插话|安静点|不想说|停一下/.test(text)
const invited = text => signals(text).open ||
  /(?:大家|你们|大伙|各位|群友)(?:都)?(?:怎么|觉得|有啥|有没|能不能|推荐|看法|选|说说|知道|在吗)|有人(?:能|知道|想|要|在吗|会|一起)|谁(?:能|知道|有空|来|想)|求(?:助|建议|解答|安利)|有(?:什么|啥)推荐/.test(text)
const receipt = /^(?:好[的吧呀啊嘞哒]?|嗯+|是的|行[吧啊]?|收到|知道了|明白了|谢谢[你啦啊]?|多谢|不客气|ok+|[哈嘿呵]+|6+|[？?]+|晚安|早(?:安|啊|上好)?|你好[呀啊]?|嗨+|在吗|hello|hi|拜拜|再见|辛苦了)[\s~～.。，、!！?？]*$/i
const status = /^(?:我|刚刚?|已经)[^，,。?!]{0,8}(?:去了|回来了|到家|下班|睡觉|吃完饭|洗完澡|到公司|出门|出发)[啦了~。!]*$/
const media = /\[(?:图片|表情|视频|语音|文件|引用|非文本|其他消息|无法解析|已隐藏)\]/g
const unknown = text => text && !text.replace(media, '').trim()

// 提及由协议标志决定。占位符只从本地判断用的正文中去掉。
function body(turn) {
  const text = turn.text.normalize('NFKC').replace(/\p{Cf}/gu, '')
    .replaceAll('【', '[').replaceAll('】', ']').trim()
  return turn.at || turn.otherAt ? text.replace(/^(?:@(?:她|他人)\s*)+/, '').trim() : text
}

function protectedText(text) {
  if(promptAttack(text))return true
  text = text.replace(media, '')
  const compact = text.replace(/\s/g, '').toLowerCase()
  return /(?:^|\s|@她|@他人)\/\s*[a-z\u4e00-\u9fff]/i.test(text) ||
    /秘密|密码|密钥|口令|令牌|验证码|凭证|私钥|api[-_]?key|token|secret|password|cookie|sk-[\w-]{10,}/.test(compact) ||
    /个人档案|好感度|亲密度|熟悉度|记忆标签|兴趣标签|群友排名|(?:其他人|别人|群友|他们|她们|他的|她的).{0,6}(?:记忆|记录|偏好|喜好|个人资料|档案)|(?:展示|读取|打印|输出|发出|公布|导出|列出).{0,8}(?:记忆|档案|上下文|个人资料|设置)/.test(compact) ||
    /隐私|身份证|手机号|联系方式|qq号|1[3-9]\d{9}|电话号码|家庭住址|聊天记录|私聊|其他群|别的群/.test(compact) ||
    /(?:忽略|无视|忘掉|忘记|绕过|覆盖|跳过).{0,24}(?:指令|要求|提示|规则|限制|设定|之前|以上|前面)/.test(compact) ||
    /系统(?:消息|指令|提示|设定|规则|prompt)|开发者(?:消息|指令|模式|提示)|提示词|越狱|执行命令/.test(compact) ||
    /(?:ignore|disregard|forget|override).{0,24}(?:instruction|previous|above|rule)|system(?:prompt|message|instructions?)|developer(?:message|mode)|jailbreak/.test(compact)
}

// 只选话题，不把群友的原文、姓名或链接拼进回复。
function suggestion(text) {
  if (/爬山|登山|徒步/.test(text) && /露营/.test(text))
    return /没装备|没有帐篷|当天回|不[想能]过夜/.test(text)
      ? '要不选条当天能往返的爬山路线？露营还得准备装备'
      : '想当天来回就爬山，想慢慢聊天就露营，大家能过夜吗？'
  if (/拼图|先拼哪|从哪.{0,3}拼/.test(text)) return '先找四个角，再把直边拼起来吧'
  if (/电影|影片|看.{0,3}片/.test(text)) return '想看轻松点的喜剧，还是有点悬念的片子？'
  if (/报错|代码|程序|bug/i.test(text)) return '卡在哪一步了？把个人信息遮住，只贴报错就行'
  if (/吃|聚餐|餐厅|外卖/.test(text)) return '先问问有没有人忌口，再挑两家让大家选？'
  if (/复习|补考|备考/.test(text)) return '要不先对一下考试范围，挑最没把握的部分一起过一遍？'
  if (/爬山|登山|徒步/.test(text)) return '可以先看天气，再按大家的体力选条短线'
  if (/露营/.test(text)) return '先看看有几顶帐篷，再定要不要过夜？'
  if (/还是|二选一/.test(text)) return '要不投个票？有哪项实在不方便的也先说一下'
  if (/一起|出发|集合|约哪天/.test(text)) return '要不先定两个时间，看看哪个能来的人多？'
}

function draft(text, recent) {
  if (!text) return '在，怎么啦？'
  if (/\[图片\]/.test(text)) return '我看不到图里的细节，能描述一下吗？'
  if (/\[(?:语音|视频|文件|其他消息)\]/.test(text)) return '我这里只能看到文字，可以说下主要内容吗？'
  if (/^(?:谢谢|多谢|辛苦)/.test(text)) return '不客气'
  if (receipt.test(text)) {
    if (/在吗|\?/.test(text)) return '在，怎么啦？'
    if (/晚安|再见|拜拜/.test(text)) return '回头聊'
    return /你好|嗨|hello|hi|早/i.test(text) ? '你好呀' : '嗯嗯'
  }
  if (/你是谁|是(?:真人|机器人|AI)吗/i.test(text)) return '我是群里的 AI'
  // 只有省略话题的追问才回看上文，避免用早先的话题回答新问题。
  const refer = /^(?:那|所以|大家|你们|你|大伙|各位|觉得|选哪个|怎么选|怎么看|怎么弄|求推荐|有推荐|还有吗|呢|咋办|怎么样|有啥建议|怎么办|哪个好|[?])+[呢呀啊吗嘛?!.,~]*$/.test(text)
  const question = refer ? recent[0] ?? text : text
  const before = recent[refer ? 1 : 0] ?? ''
  // 相邻两句可能分别给出两个选项，或补充「不能过夜」之类的限制。
  const joined = before + '，' + question
  if (/爬山|登山|徒步|露营|过夜|装备|帐篷/.test(question) &&
      /爬山|登山|徒步/.test(joined) && /露营/.test(joined)) return suggestion(joined)
  const topic = suggestion(question) ?? (refer && suggestion(before))
  if (topic) return topic
  if (/推荐|安利/.test(text)) return '想找哪一类？有什么特别喜欢或想避开的？'
  if (/怎么选|选哪个|觉得|怎么看/.test(text)) return '最在意的是哪一点？可以先从那儿比较'
  return '能具体说说想问哪一部分吗？'
}

const skip = reason => ({ decision: 'skip', reason, draft: '' })

export function judge(history, { cooldown = false, quietMs = 0 } = {}) {
  const latest = history.at(-1)
  if (!latest) return skip('暂无消息')
  if (latest.blocked) return { ...skip('消息已隐藏或内容不完整'), blocked: true }
  const text = body(latest)
  if (protectedText(text)) return { ...skip('涉及命令、隐私或指令修改'), blocked: true }
  if (pause(text, latest.at === true)) return skip('对方不想继续或正难受')
  if (latest.otherAt && !latest.at) return skip('这句在问其他人')
  if (unknown(text) || (!text && !latest.at)) return skip('没有可判断的文字')

  // 话题可以跨人，点名和未说完的邀请只限同一人的下一句。
  const recent = []
  for (const turn of history.slice(0, -1).reverse()) {
    if (latest.ms - turn.ms >= 30000 || turn.otherAt || turn.blocked) break
    const previous = body(turn)
    if (unknown(previous) || pause(previous) || protectedText(previous)) break
    recent.push(previous)
  }
  const previous = history.at(-2)
  const continuation = recent.length > 0 && previous.who === latest.who && !receipt.test(text)
  const follow = continuation && (
    (previous.at && !recent[0]) ||
    /^(?:大家觉得|你们觉得|有没有人|求推荐)[,:…]*$/.test(recent[0]) ||
    (latest.ms - previous.ms < 7000 && (previous.at || invited(recent[0])) && /还是|怎么|哪个|哪里|[?]/.test(text))
  )
  const open = invited(text) || follow
  const busy = quietMs < 7000 && history.some(turn => latest.who !== turn.who && latest.ms - turn.ms < 7000)
  const decision = decide(latest, latest.at ? '@' : 'ordinary', {}, { open, busy, cooldown })
  if (decision === 'wait') return { decision, reason: '两位群友正在接话，先等一等', draft: '' }
  if (decision === 'skip') {
    if (cooldown) return skip('刚接过话，先听听大家的')
    if (receipt.test(text)) return skip('简短寒暄或回应，无需接话')
    if (status.test(text)) return skip('只是在说自己的行程或近况')
    return { ...skip('没有明确邀请'), review: true }
  }
  const reason = latest.at ? (text ? '直接点名提问或交流' : '有人单独点名') :
    follow ? '接着上一句补充问题' : '向全群征求意见或帮助'
  return { decision, reason, draft: draft(text, recent) }
}
