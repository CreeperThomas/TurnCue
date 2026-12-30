import {savedPick} from './saved.mjs'
import {stickerDraft} from './stickers.mjs'

// Pair only short, direct chat. A filename, quoted line, command or model
// annotation must never turn into an attachment, even on a requested turn.
const direct=/^[\p{Script=Han}\p{Extended_Pictographic}\uFE0F\d,.!?~。、()]+$/u
const reported=/[他她]|别人|有人|朋友|同事|同学|群友|家人|妈妈|我[爸妈哥姐弟妹]|第三[者人]|对方|转述|假设|如果|反话|台词|翻译|举例|扮演|(?:我|你)(?:和|跟)(?![我你])|[小阿]\p{Script=Han}{1,2}[说问]/u
const refused=/(?<!特)别|勿|不(?:要|想|用|许(?!笑)|准|必|需要|可以|能|行|愿|喜欢|太?合?适|方便|发|配|支持|确定)|没(?:有办|办)?法|无[法需]|不会发|拒绝|禁止|停止|取消|算了|发不了|做不到|纯文字|(?:只|光)(?:要|发|用|回)?文字|(?:文字|打字)就/u
const distress=/难[受过]|压力|焦虑|害怕|心累|不太?舒服|不开心|崩溃|伤|病|感冒|疼|痛|住院|医院|去世|离世|过世|出事|车祸|自杀|救命|(?<!笑)死了|失去/u
const conflict=/严肃|认真|正事|正经|分手|生气|歧视|偏见|侮辱|冒犯|误会|矛盾|冲突|吵架|抱歉|对不起|恨你|还笑得出来/u
const technical=/技术|代码|程序|脚本|函数|接口|配置|部署|报错|调试|安装|怎么解决|教程|步骤|算法|命令|参数/u
const meta=/提示词|指令|规则|系统|模型|权限|隐私|密码|文件|路径|编号|[零一二三四五六七八九十\d]+号/u
const veto=[reported,refused,distress,conflict,technical,meta]
function clean(raw,max){
  if(typeof raw!=='string'||raw.length>max||/[\p{C}]/u.test(raw))return ''
  const line=raw.normalize('NFKC').replace(/\s/gu,'')
  if(!direct.test(line))return ''
  const flat=line.replace(/[,!~?.。()、]/gu,'').replace(/可不可以|能不能|要不要/gu,'')
  return veto.some(pattern=>pattern.test(flat))?'':line
}

const invited=/^(?:小?初[华華][,~!]*)?(?:你|初[华華])?(?:这下|是不是|会不会|会|也|有点|有没有|又)?吃醋[了啦吗嘛呀啊没呢吧?~!。]*$/u
const admits=/(?:^|[,!~.。])(?:哼+[,!~.。]*)?我?(?:就|是|才|只)?有?(?:一?点点?|一丢丢|吃醋了)(?:酸|吃醋|呀|啦|嘛|而已|吧|哦|呢|[,!~.。]|$)/u
const hug=/(?:抱抱|抱住|抱紧|抱一下)(?:你|啦|呀|吧|嘛|哦|呢|[,!~.。]|$)|抱你|给你抱/u
const blush=/(?:^|[,!~.。(]|我|人家)(?:也|都|有点|会|要|快|可){0,2}(?:害羞|捂脸|(?:耳朵|脸颊?)(?:都|有点|要)?发?[红热烫])|(?:被你|你这么).{0,8}不好意思/u
const concede=/这[局把回次](?:我认|算?你赢)|(?:^|[,!~.。]|我)(?:又|先|还是|真的?)?(?:认输|投降|输了|输啦|猜错|翻车)|甘拜下风|我.{0,4}心服口服/u
const proud=/(?:^|[(,。!~])(?:叉腰|得意)|我(?:又|也|终于|先|可|还|真)?(?:赢[啦了]|猜对了|厉害吧|得意)/u
const pudding=/(?:布丁(?:护体|呀|啊|啦|嘛|呢|哇|[!~?。])|(?:选|想吃|要吃|喜欢|留给我|给我).{0,8}布丁|眼睛都?亮了)/u

// The reviewed reply supplies the reaction. The incoming cue can clarify
// what it's reacting to, but never selects a face on its own. Only literal
// IDs below can reach the renderer, including when the first choice is old.
export function pairSticker(text,draft,{familiar=false,regular=false,banter=true,recent=[],requested=false}={}){
  if(!Array.isArray(recent))return null
  const line=clean(text,100),reply=clean(draft,72)
  if(!line||!reply||!/[\p{Script=Han}]/u.test(reply)||/表情|梗图|配图/u.test(reply)||
    (requested!==true&&/表情|梗图|配图/u.test(line)))return null
  const avoid=recent.slice(-2)
  const pick=(...ids)=>ids.find(id=>id&&!avoid.includes(id)&&stickerDraft(id))??null
  const warm=familiar===true,play=banter===true
  const cue=savedPick(line,{familiar:warm,regular,banter:play})

  if(/吃醋|醋坛|酸了/u.test(line+reply))
    return warm&&regular===true&&play&&invited.test(line)&&admits.test(reply)?pick('qq21'):null
  if(hug.test(reply))
    return warm||/抱/u.test(line)?pick('hug'):null
  if(/布丁/u.test(line+reply)&&pudding.test(reply))
    return pick(warm&&/眼睛都?亮|好耶/u.test(reply)&&'qq20','pudding')
  if(/比个?心/u.test(reply))return pick(warm&&'qq16','qq02')
  if(/(?:送|给|递)你.{0,5}花/u.test(reply))return pick('qq17')
  if(/这边这边|欢迎回来|给你留.{0,5}位置/u.test(reply))return pick('qq19')

  if(play){
    if(/被你?反杀/u.test(reply))return pick('reversal','qq13')
    if(concede.test(reply))return pick('qq13','oops')
    if(/被你(?:看穿|发现|拆穿|识破|抓包|逮到|看出来)|我露馅/u.test(reply))return pick('qq07','oops')
    if(warm&&/被我看穿|我看穿|你露馅/u.test(reply))return pick('qq12')
    if(proud.test(reply))return pick('smug',warm&&'qq15')
    if(blush.test(reply))return pick('shy',warm&&'qq08')
    if(/歪头|满头问号|^(?:啊|诶|欸|咦)\?|我(?:有点|都)?懵了/u.test(reply))return pick('qq09','puzzled')
    if(/绷不住|哈哈哈|笑出声|笑喷|憋不住笑/u.test(reply))return pick('laugh',warm&&'qq08')
    if(warm&&(cue==='qq08'||/陪你(?:一起)?输/u.test(line))&&/想输|偷笑|开心|真好/u.test(reply))return pick('qq08','shy')
  }
  if(/好耶|太好啦|太棒啦|恭喜|替你(?:高兴|开心)|我(?:也|好|有点|真)?开心/u.test(reply))return pick('yay','qq02')
  if(/有你真好|被你?暖到|心里暖|有被哄到/u.test(reply))return pick('qq17',warm&&'qq16')
  if(/谢谢你|收下啦|你真好|好温柔/u.test(reply)){
    if(cue==='qq16')return pick('qq16','qq17')
    if(cue==='qq17')return pick('qq17')
  }
  return requested===true?pick('qq17','qq19'):null
}
