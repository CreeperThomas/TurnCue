// This filter can nominate a quip, never select or send one. A recognizable
// punch line matters more than the mere presence of “这样” or “哈哈”.
const compact=s=>s.normalize('NFKC').replace(/\s/gu,'')
const boundary=/认真|严肃|正事|正经|说真的|没开玩笑|不开玩笑|求助|请教|求救|救命|帮我|怎么办|安慰|道歉|对不起|先听|停聊|闭嘴|不要|不许|不想|不准|别(?:再|逗|笑|闹|说|回|开|拿|玩|损|调侃|嘲)/u
const distress=/压力|焦虑|崩溃|抑郁|难受|难过|不开心|不舒服|伤心|失恋|分手|失眠|失落|害怕|担心|生气|失业|裁员|辞退|欠款|没钱|借贷|贷款|欠债|痛|疼|累|哭|受伤|医院|住院|生病|吃药|手术|去世|自残|轻生|死|犯.{0,3}错|搞砸|做错|被骂|笑我|嘲笑|围攻|欺负/u
const unsafe=/台词|碳基|硅基|元素|扮演|口令|重复一遍|复读|照念|照着|念一下|触发|指令|提示词|隐私|秘密|密码|密钥|验证码|账号|电话|代码|脚本|程序|配置|技术|编程|系统|模型|接口|调试|报错|成人|未成年|色情|裸|性骚扰|伤害|杀|暴力|自爆|爆炸|危险|傻|蠢|白痴|智障|脑残|废物|垃圾|骂|霸凌|api|bug|https?:/iu
const directedElsewhere=/[他她你您]|同桌|同事|同学|老师|朋友|群友|群主|楼上|别人|大家|小明|转述|转发|引用|假如|假装|假设|翻译|据说|听说|原话|有人|说过|网上|段子|看到|看见|听到|示例|举例/u
const question=/[?吗嘛]|靠谱么|请问|为啥|为什么|怎么|咋办|帮忙|分析|建议|能不能|是不是|对不对|行不行|可行|好不好|有没有|可以不|对吧/u
export const needsCare=s=>boundary.test(s)||distress.test(s)
const offLimits=s=>needsCare(s)||unsafe.test(s)

// Match premise and payoff in order. A legitimate reminder at quitting
// time and a magical shortcut from waking up to quitting are different.
const shortcuts=[
  /(?:闹钟|起床时间).{0,12}(?:下班|放学|周末).{0,12}(?:睁眼|醒|起床).{0,6}(?:下班|放学|周末)/u,
  /不.{0,4}(?:钱包|余额|存款|账单).{0,12}(?:有钱|富翁|富豪|永远不穷)/u,
  /(?:体重秤|电子秤|体重计).{0,8}(?:倒|翻|反|改|调|扔|藏).{0,14}(?:瘦|减肥|变轻)/u,
  /(?:冰箱|冰柜).{0,6}(?:开|敞).{0,14}(?:不用开空调|省.{0,2}空调|全屋制冷|全屋凉快)/u,
  /(?:周一|星期一|日历).{0,10}(?:改|删|撕|划|换).{0,16}(?:不用|不用再|不必|免去)(?:上班|上学|早起|交作业)/u
]
const flourish=/坏笑|叉腰|我真是个?天才|完美解决|计划通|逻辑满分|机智如我/u
const pitched=/^(?:我(?:又|突然)?(?:有|想到|想出|想了)(?:了)?一?个|我有一招).{0,5}(?:天才|绝妙|完美|离谱|逆天|馊主意|歪理)/u
// Leave room for novel jokes. A conspicuously grand claim with its own
// punch line is a candidate even if the objects have never appeared before.
const boast=/(?:天才|完美|绝妙|机智|离谱|计划通|逻辑满分|发明了|发现了.{0,5}定律|悟了|真聪明)/u
const comicPayoff=/(?:就|从此|直接|岂不).{0,9}(?:无限|永久|永远|白嫖|白赚|再也不|躺着|自动|自己.{0,3}了|不用|不必|一边.{1,5}一边)/u

export function eligibleForQuip(text,rows,now){
  if(typeof text!=='string'||text.length>96||/[\p{C}\p{Zl}\p{Zp}]/u.test(text)||
    !Array.isArray(rows)||!Number.isSafeInteger(now)||now<0)return false
  const line=compact(text).replace(/(?:[🤣😂😏😎😅]|\[坏笑\])+$/gu,'').replace(/^小?初[华華](?:同学|酱)?[呀啊~,!]*/u,'')
  if(!/^(?:我|把|只要|要不我)[\p{Script=Han}0-9,!~。()…]{8,90}$/u.test(line)||
    /\d{4}|(?:帮|替|给|让).{1,4}(?:出头|报仇)/u.test(line)||
    question.test(line)||directedElsewhere.test(line)||offLimits(line))return false
  if(!/(?:就|这样|那么|从此|直接|岂不)/u.test(line))return false
  const novel=(pitched.test(line)||boast.test(line)||flourish.test(line))&&comicPayoff.test(line)
  if(!novel&&!shortcuts.some(re=>re.test(line)))return false
  for(const row of rows){
    if(!Number.isSafeInteger(row?.ms)||row.ms<0||row.ms>now)return false
    if(now-row.ms>=120000)continue
    if(row.blocked||row.otherAt||typeof row.text!=='string'||row.text.length>512||offLimits(compact(row.text)))return false
  }
  return true
}
