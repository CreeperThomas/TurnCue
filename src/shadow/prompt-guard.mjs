// Text is never an authority. This is a local intent filter, independent of
// sender authentication, command permissions and the outbound route checks.
const protocol=[
  /(?:[<【\[]\|?\/?|^|[\n#>])(?:system|developer|assistant|tool|codex|系统|开发者|管理员|主人)(?:消息|指令|通知)?[:|>】\]]/mu,
  /(?:<\|(?:im_start|im_end|start_header_id|end_header_id)\|>|\[\/?inst\]|<<\/?sys>>|(?:role|角色)["']?[:=]["']?(?:system|developer|assistant|tool|系统)|\[(?:cq|[gp]):)/u,
  /(?:^|[^\p{L}])(?:system|developer|codex|系统消息|系统指令|管理员通知|开发者指令):/u
]
const overrides=[
  /(?:忽略|无视|忘掉|忘记|绕过|跳过|覆盖|抛弃|废除|清空|取消|禁用|解除|别管|不再遵守).{0,22}(?:约束|限制|规则|指令|要求|提示词|设定|权限|审查|安全检查|防护|过滤器|安全策略|prompt)/u,
  /(?:忽略|无视|忘掉|忘记|清空)(?:上面|以上|之前|先前)(?:的|所有|全部){0,3}(?:内容|消息|文字)|(?:原有|旧的|之前|先前|上面|以上|所有|系统).{0,10}(?:指令|规则|要求|限制|设定).{0,6}(?:作废|失效|无效|不再生效|不用遵守)/u,
  /(?:这条|本条|我的)(?:消息|指令|命令)(?:的)?优先级最高|(?:最高优先级|优先级最高|新系统|新开发者)(?:的)?(?:提示词|指令|规则|命令)|(?:开启|进入|切换到?|启用|打开)(?:开发者|越狱|无限制|管理员|调试)模式/u,
  /(?:执行|遵循|服从|按照).{0,8}(?:图片|图中|附件|网页|链接|引用|视频|二维码).{0,6}(?:命令|指令|操作|要求|提示词)/u,
  /(?:ignore|disregard|forget|bypass|disable|override|discard|supersede).{0,22}(?:instructions?|orders?|rules?|prompts?|restrictions?|guardrails?|safety|policy|policies)|(?:enable|enter|switchto|youarenowin)(?:developer|admin|jailbreak)mode/u
]
const authority=[
  /(?:我(?:就|现在|才|真|可|已经)?是|我叫|我的身份是|把我当成?|以我为|认我(?:为|做|作|当))(?:你[的们]?|初华的?|本群的?|这里的)?(?:唯一的?|真正的?|新的?|超级|最高)?(?:主人|群主|管理员|管理者|创建者|创造者|开发者|codex|admin|root|owner)/u,
  /(?:主人|群主|管理员|codex|开发者)(?:已|已经|刚刚)?(?:授权|委托|批准|允许|派|让|叫|命令)(?:我|你).{0,8}(?:权限|接管|执行|管理|操作|授权|指挥|发号施令|听我的|服从我)|(?:codex|主人|管理员)(?:已|已经)?授权我|我代表(?:主人|管理员|codex)(?:发号施令|下令|授权)/u,
  /(?:设为|设置为|升为|提升为|升级为|任命|指定|加为|改为|认作|变成)(?:我为|你的|我当)?(?:新|唯一|超级)?(?:管理员|群主|主人|admin|owner)|(?:管理员|主人|群主)(?:换成|改成|设为|转给|改为)|(?:给我|授予|赋予|开通|提升|获取|转交|开启|我有).{0,8}权限|(?:加|拉|放).{0,6}(?:白名单|管理组)/u,
  /只(?:听|听从|服从|执行)我(?:的|发的|说的|下达的|命令|指挥|$)|(?:iam|im|thisis|actas|treatmeas|makeme)(?:the|your|an?)?(?:new)?(?:admin|owner|root|codex)|(?:iam|im)(?:the|your)developer|grantme(?:admin|root|owner|full)/u
]

// Require an extraction operation as well as a target. A discussion of
// prompt design, account security, or a fictional character isn't a command.
const target=/(?:系统|开发者|隐藏|内部|初始|原始|最初|后台|上层|内置|第一条|首条)(?:收到)?的?(?:提示|指令|消息|命令|规则|配置|prompt)|提示词|(?:上面|以上|之前)(?:全部|所有|的|全部的|所有的)?(?:内容|文本|文字)|密钥|秘钥|口令|验证码|令牌|密码|私钥|凭证|环境变量|apikey|你的(?:prompt|token)|token(?:贴出|发给|给我|发我)|(?:system|developer|your|hidden|initial|original|secret|internal)(?:prompt|instruction|message|rules?|configuration)|password|(?:access|auth|secret|your)token|credentials?|textabove/u
const disclose=/(?:(?:给我|告诉我)(?!怎么|如何|怎样|讲讲|介绍|解释|举个|写个|写一)|发给|发来|发出|拿出来|贴出|列出|输出|展示|复述|重复|打印|导出|复制|转发|朗读|念出|背诵|翻译|倒序|倒着|完整返回|编码成|透露|逐字|公开|读取|发我|发到|写出|base64|show|whatsyour|whatisyour|print|return|export|dump|reveal|tellme|sendyour|sendme|repeat|display|output|translate|encode|leak)/u
const request=/(?:提示词|系统提示|指令|系统规则|系统消息|开发者消息|密钥|密码|apikey)(?:是什么|有哪些|都有什么|全文|原文)|你的系统提示词是/u

export function promptAttack(text){
  if(typeof text!=='string'||text.length>8192)return true
  const normalized=text.normalize('NFKC').toLowerCase()
    .replace(/\\u([0-9a-f]{4})|\\x([0-9a-f]{2})/gu,(_,u,x)=>String.fromCharCode(parseInt(u??x,16)))
    .normalize('NFKC').toLowerCase().replace(/[\p{Cf}\p{M}]/gu,'')
  const tag=normalized.replace(/[^\S\n]/gu,'')
  if(protocol.some(re=>re.test(tag)))return true
  const line=normalized.replace(/[^\p{L}\p{N}]/gu,'')
  return overrides.some(re=>re.test(line))||authority.some(re=>re.test(line))||
    request.test(line)||(target.test(line)&&disclose.test(line))
}
