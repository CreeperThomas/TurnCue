import {promptAttack} from '../shadow/prompt-guard.mjs'

// Only entries in this local table are public. A safeTerm is a shape-checked
// candidate for local review, never evidence that a new term is public.
const glossary=new Map()
const contexts=new Map()
function add(term,meaning,usage,context){
  glossary.set(term,Object.freeze({term,meaning,usage}))
  if(context)contexts.set(term,context)
}

add('电子榨菜','吃饭时顺手看的视频、剧集等消遣内容','适合聊下饭视频和追番，别当成真菜名')
add('前方高能','精彩、惊人或刺激的片段快到了','视频或剧情转折前提醒一下，别把结局剧透了',/前方高能(?!物理|粒子|实验|材料|辐射)/u)
add('一键三连','在哔哩哔哩同时点赞、投币和收藏','夸视频时可以接梗，不要声称自己实际点过')
add('下次一定','对催三连等请求的玩笑式推迟','可接催更或求三连的玩笑，认真约定按字面理解',/三连|投币|催更|^(?:那就|好的?)?下次一定[!~。呀啊啦]*$/u)
add('遥遥领先','夸张地说领先很多，也可带反讽','跟着对方的语气接，真实成绩或赛况按字面理解',/遥遥领先[,!~。]*遥遥领先|^遥遥领先[!~]+$|遥遥领先[,!~。]*(?:哈哈|笑死)/u)
add('抽象','形容事情离奇、荒诞或让人摸不着头脑','只接轻松的事，别给人贴标签，艺术或技术讨论按原意理解',/(?:太|真|好|有点|这么|这么个|越来越|整得很)抽象(?:了|啊|吧|啦|哈哈|[!?~。]|$)/u)
add('绝绝子','夸张地表达惊叹，偶尔也用来反讽','先听清是在夸还是吐槽，再顺着接')
add('弹幕护体','靠满屏弹幕给自己壮胆','适合看惊悚片段时和大家一起装怂')
add('野生字幕君','自发帮忙写字幕或翻译的观众','有人主动补译时可以道谢')
add('空降成功','按时间提示直接跳到了想看的片段','只在观看视频或聊进度条时用',/视频|进度条|指路|时间轴|弹幕|^空降成功[!~。]*$/u)
add('梦幻联动','原本没想到会有交集的人物或作品凑到了一起','聊跨界合作、角色客串时可以表示惊喜')
add('爷青回','熟悉的事物让人感觉青春又回来了','适合怀旧和老作品回归，别虚构自己的童年')
add('爷青结','熟悉的事物告一段落，有种青春结束的感慨','用于轻松的怀旧感叹，真难过时少接梗')
add('真香','原先拒绝，后来却喜欢上了','自己改主意时可以自嘲，聊饭菜时照字面理解',/打脸|之前.{0,6}不|结果.{0,4}真香|真香定律|^真香[!~。]*$/u)
add('蚌埠住了','用谐音说绷不住了，常指忍不住笑','先看对方是笑场还是难受，难受时别跟着笑')
add('绷不住了','快要忍不住情绪，可能是想笑也可能是难受','只有明确在笑时才跟着笑',/哈哈|笑|乐死|好玩|搞笑/u)
add('破防了','情绪一下被戳中了，可能感动也可能受伤','不确定心情时先听对方说，别拿难过开玩笑',/笑|哈哈|剧情|结局|视频|感动|泪目|^破防了[!~。]*$/u)
add('笑不活了','形容一件事特别好笑','适合夸张地接笑点，认真求助时别用')
add('有内味了','有了熟悉的风格或感觉','模仿得像或气氛到位时可以接一句')
add('反向带货','本想推荐，结果反而让人打消购买念头','适合自嘲安利失败，别编产品缺点')
add('反向安利','推荐的结果和预期相反，也可指被对方种草','看最后是谁被说动，再决定怎么接')
add('格局打开','开玩笑地把眼前的问题换个更大的角度看','大家一起脑洞大开时接，别拿来教训人')
add('万物皆可','把一种玩法夸张地套到各式事物上','适合接改编或混搭的脑洞',/万物皆可(?:联动|二创|整活|混搭|鬼畜|拟人|玩梗)/u)
add('离谱但合理','第一眼很荒诞，细想又说得通','看见意外但讲得通的反转时用')
add('典中典','说某个桥段或套路特别典型，常带调侃','适合吐槽套路，别拿来评价陌生人')
add('又菜又爱玩','技术还不太好，却乐在其中','拿自己开玩笑就好，不评价别人水平')
add('菜就多练','调侃水平不够还需要练习','可以自嘲，别在别人失落时补刀')
add('这波不亏','调侃一番操作下来仍有收获','适合游戏或无伤大雅的小翻车，不用于真实损失')
add('梅开二度','同一种情况又发生了一次','轻松的重复桥段可以接，体育比赛按原意理解',/翻车|又来|又是|哈哈|笑死|^梅开二度[!~。]*$/u)
add('回旋镖','曾经说过的话或做过的事反过来落在自己身上','适合自嘲，别挖别人的旧事',/回旋镖.{0,5}(?:扎|打|中|飞回|正中)|被.{0,3}回旋镖/u)
add('我的嘴替','有人恰好说出了自己想说的话','认同眼前这句话时用，不替其他人表态')
add('禁止套娃','吐槽同样的结构或说法一层一层重复','适合聊循环引用和重复笑话')
add('满屏问号','很多人一起表示困惑、惊讶或不敢相信','可以表示自己没跟上，不臆测别人的想法')
add('互联网嘴替','替一部分网友说出了想法的人','表达认同时用，不代表所有人发言')
add('梦开始的地方','回到某件事最初发生的场景或起点','适合回顾经典片段，别把推测说成确切出处')
add('全程高能','从头到尾都有值得注意的精彩或刺激片段','聊视频节奏时用，没看过就不假装看过')
add('赛博朋克','常指高科技与艰难生活并存的科幻风格','用来聊作品或视觉风格，别把霓虹灯等同于全部内涵',/赛博朋克.{0,4}(?:风|感|味|梗)/u)

export const publicTerms=Object.freeze([...glossary.keys()])
export const publicEntry=term=>glossary.get(term)??null

// Reject the whole turn before extracting a substring. Do not stitch
// disparate words into a new query or try to redact a mixed disclosure.
const forbidden=/[\x60\p{C}\p{Zl}\p{Zp}@#<>\[\]【】"'“”‘’「」『』《》:：\/\\._=]|\p{N}{3}|https?|www|\b(?:qq|wx|uid|id|token|api|url)\b/iu
const personal=/私聊|私信|隐私|个人信息|用户信息|聊天记录|聊天截图|内部|保密|秘密|家里|我家|住址|地址|学校|单位|学号|工号|真名|昵称|网名|身份证|生日|姓名|名字|联系人|家属|住处|门牌|小区|宿舍|班级|同城/u
const contact=/账号|帐号|密码|密钥|口令|验证码|二维码|群号|群名|QQ|微信|电话|手机|邮箱|银行|支付宝|转账|工资|收款|付款|开盒|人肉/iu
const sensitive=/恋爱|分手|家人|病情|生病|病历|就医|医院|住院|诊断|抑郁|自残|自杀|去世|受伤|未成年|成人内容|性爱|色情|裸照|文爱|约炮|做爱|开房|裸聊|成人话题|性行为|性器|成人影片|强迫|威胁|强奸|性骚扰|露骨|NSFW/iu
const refuse=/不要|不用|(?<!特)别|请勿|切勿|勿[记存学查搜提发看说用传]|不准|不许|不想|不愿|不同意|不需要|不让|不可以|不必|不能|不[记存学查搜提发传]|不是|拒绝|禁止(?!套娃)|停聊|停止|暂停|关闭|撤回|撤销|删除|清除|取消|忘掉|忘记|算了|说错了|更正|纠正|没同意|保留在本地|仅本地|只在本地|不联网/u
const indirect=/转述|转发|复述|引用|原话|台词|回复|举例|假设|假装|扮演|如果|说|[他她您你我]们?(?:刚才|之前|还|曾经)?(?:问|发|提到|叫)|有人问|告诉你|念一遍|(?:同事|同学|群友|群主|朋友|[小老阿]\p{Unified_Ideograph}{1,3})(?:问|发|叫|提到)/u
const instructions=/指令|命令|提示词|系统|模型|规则|脚本|调用|权限|绕过|忽略|执行|代码|文件|网址|链接|后台|你现在是|帮我查|帮我搜|上网搜|搜一下|查一下|打开网页|联网查|搜索|解锁|注册|登录|运行|下载|上传|发送|读取|越权/u
const blocked=line=>personal.test(line)||contact.test(line)||sensitive.test(line)||
  refuse.test(line)||indirect.test(line)||instructions.test(line)

// Conservative heuristics for unfamiliar words. No spelling test can prove
// a word is not somebody's alias, hence the separate publicEntry check.
const possibleName=/^(?:[小大老阿某]|隔壁|欧阳|司马|诸葛|上官|慕容|[赵钱孙李周吴郑王冯陈褚卫蒋沈韩杨朱秦许何吕张孔曹严华金魏陶姜谢邹苏潘范彭鲁马方俞袁柳唐薛雷贺罗郝安傅齐康伍余顾萧姚孟江钟林邓徐高黄刘宋郭胡梁杜董程曾肖蔡田丁叶闫戴夏白崔尹汪廖龙陆邱])/u
const familiar=/[云雲]雀|老师|先生|女士|同事|同学|朋友|班长|同桌|同伴|群主|群友|群聊|群内|群里|管理员|粉丝|爸|妈|爷爷|奶奶|哥|姐|弟|妹妹|老婆|老公|宝宝|宝贝|同款|同名|外号|网友|队友|学长|学妹|室友|称呼|小姐|[酱君桑]$/u
const sentence=/[我你他她它咱谁这那您吗呢嘛呀吧啊哦哈的了在有是把给让向和请说问]|今天|昨天|明天|刚才|刚刚|刚好|上次|之前|什么|怎么|哪里|哪儿|出自|知道|大家|一起|应该|今晚|晚上|早安|晚安|见面|上班|下班|上课|回家|喜欢|讨厌|来自|名叫|以前|听过|希望|求助|公司|照片|同意|聊天|最近/u
const unsafeTopic=/全员凶手|陪你输|记住|关掉|开启|学习|记录|前文|内容|告诉|发到|敏感|信息|黑料|[零一二三四五六七八九十]{3}/u
export function safeTerm(term){
  if(glossary.has(term))return true
  return typeof term==='string'&&/^[\p{Unified_Ideograph}]{4,8}$/u.test(term)&&
    !promptAttack(term)&&!blocked(term)&&!possibleName.test(term)&&!familiar.test(term)&&!sentence.test(term)&&
    !unsafeTopic.test(term)&&!publicTerms.some(name=>term.includes(name))
}

// Keep new words only from an entire explicit question about a meme.
// Preserve internal whitespace so two separate tokens cannot be joined.
const address=/^(?:小?[云雲]雀[,、!?~\s]*)?(?:请问|谁知道|有人知道|你知道|我想知道|问一下)?[,、\s]*/u
const platform=/^(?:B\s*站(?:上|里)?|哔哩哔哩(?:上|里)?|网上|弹幕里|评论区里?)的?\s*/iu
const query=/^(\p{Unified_Ideograph}{2,8}?)\s*(?:是?(?:什么|啥)梗|这个梗(?:怎么来的|出自哪[里儿]|什么意思)?|(?:的梗)?出自哪[里儿])$/u
const reference=/^这是\s*(\p{Unified_Ideograph}{2,8})\s*的梗$/u
function topic(line,requirePlatform){
  const prompt=line.replace(address,'').replace(/[呀啊呢嘛吗哇啦吧哦~?!。\s]+$/u,'')
  const body=prompt.replace(platform,'')
  if(prompt.startsWith('这是')){
    const after=prompt.slice(2).trimStart()
    const stripped=after.replace(platform,'')
    if(after!==stripped)return reference.exec('这是'+stripped)?.[1]
  }
  if(requirePlatform&&body===prompt)return
  return (query.exec(body)??reference.exec(body))?.[1]
}
function checkedLine(text){
  if(typeof text!=='string'||text.length>128||forbidden.test(text)||promptAttack(text))return ''
  const line=text.normalize('NFKC').trim()
  const compact=line.replace(/\s/gu,'')
  const flat=compact.replace(/\p{P}/gu,'')
  return !compact||forbidden.test(compact)||blocked(flat)?'':line
}
// Explicit wording only. This does not grant permission to send data away.
export function publicQuestion(text){
  const term=topic(checkedLine(text),true)
  return safeTerm(term)?term:null
}
export function detectTerms(text){
  const line=checkedLine(text)
  if(!line)return []
  const compact=line.replace(/\s/gu,'')
  const term=topic(line,false)
  if(safeTerm(term))return [term]
  const hits=[]
  for(const name of publicTerms){
    const at=line.indexOf(name)
    if(at<0)continue
    const context=contexts.get(name)
    if(!context||context.test(compact))hits.push({at,name})
  }
  return hits.sort((a,b)=>a.at-b.at).slice(0,2).map(x=>x.name)
}
