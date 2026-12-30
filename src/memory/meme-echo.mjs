import {createHmac,randomBytes} from 'node:crypto'
import {publicEntry,safeTerm} from './meme-terms.mjs'

const day=86400000
const actorId=value=>typeof value==='string'&&/^[1-9]\d{4,11}$/u.test(value)
const sourceId=value=>typeof value==='string'&&/^-?[1-9]\d{0,15}$/u.test(value)&&Number.isSafeInteger(Number(value))

// This supplements safeTerm only for passive echoes. Ordinary replies and
// ambiguous personal names are poor candidates even when two people agree.
// A match still means local review, never permission to search the web.
const routine=/收到|感谢|谢谢|恭喜|辛苦|干杯|欢迎|恭候|祝福|早上好|晚上好|拜拜|再见|早睡|休息|睡觉|快乐|愉快|平安|顺利|加油|多谢|理解|明白|好好|可以|确实|当然|好像|真假|看不懂|不太|清楚|立刻|马上|现在|然后/u
const conversation=/可爱|好看|好听|精彩|不错|厉害|感觉|想要|估计|建议|等[个一下会]|稍等|帮忙|来个|赶紧|来一|再来|开饭|吃饭|出门|回来|路上|打卡|上线|下线|比赛|恍然大悟|没问题|没关系|没毛病|不客气|不好意思|[啦喔喽哇哒哟呗嗯哼唉诶欸嘻嘿]/u
const personalName=/^(?:司徒|西门|东方|南宫|独孤|长孙|宇文|公孙|令狐|皇甫|夏侯|司空|尉迟|轩辕|拓跋|百里|克里斯|亚历|丽莎|艾米|约翰|[邵邢裴祁苗滕殷阮卢郎葛常戚任汤欧刁庞翁贾赫闵阎龚毛于韦辛黎柏武冉赖文])|某|员工|师傅|家长|[同老]乡/u
const privateData=/真实|外卖|路口|门口|公寓|街道|楼号|家庭|定位|坐标|位置|医疗|病假|药物|住校|简历|证件|转钱|收钱|账单|群员|联系方式|暗号|暗语|密语|秘钥|密令|指纹|凭证|好友|项目|客户/u
const abuse=/傻|蠢|垃圾|废物|白痴|笨蛋|脑残|脑子|智障|弱智|臭|贱|狗屎|畜|去死|有病|人渣|死全家|滚|操|辱骂|骂人|攻击|搞死|杀人|强暴|卖淫|偷拍|霸凌|歧视|裸体|约架|非法/u
const directive=/请求|开关|关机|开机|重启|操作|控制|隐身|按键|转给|发给|发布|授权|查找|查阅|加群|置顶|保存|查询|安装|搜查|消息|设置|提示|通知|查看|诈骗|点击|订阅|开通|提醒|表情包|验证/u
const exclusions=[routine,conversation,personalName,privateData,abuse,directive]
function candidate(text){
  if(typeof text!=='string'||text.length>28||/[\p{C}\p{Zl}\p{Zp}]/u.test(text))return
  // Trim the edges only. No partial sentence, punctuation or space inside.
  const term=/^(\p{Unified_Ideograph}{4,8})[!！。~～]{0,3}$/u.exec(text.trim())?.[1]
  if(!term||publicEntry(term)||!safeTerm(term)||exclusions.some(re=>re.test(term)))return
  if(/^(..+?)\1+$/u.test(term)||/(.)\1{2}/u.test(term))return
  return term
}

// One instance per group session. Retain just a keyed digest of a whole
// token and structured receipt metadata, never the token or original text.
export function echoDetector(){
  const entries=new Map()
  let key=randomBytes(32),latest=0
  function notice(event){
    if(!event||typeof event!=='object')return null
    const {text,actor,source,now,uncertain=false}=event
    if(!actorId(actor)||!sourceId(source)||!Number.isSafeInteger(now)||now<0||typeof uncertain!=='boolean')return null
    latest=Math.max(latest,now)
    for(const [id,entry] of entries)if(latest-entry.now>=day)entries.delete(id)
    if(latest-now>=day)return null
    const term=candidate(text)
    if(!term)return null
    const digest=createHmac('sha256',key).update(term).digest('base64url')
    const original=entries.get(source)
    if(original){
      // A confirmed "没看懂" can upgrade the very same observation once.
      if(!uncertain||original.reported||original.digest!==digest||original.actor!==actor||original.now>now)return null
      original.reported=true
      return {term,samples:[{actor,source,now:original.now}]}
    }
    let previous
    for(const [id,entry] of entries){
      if(entry.actor!==actor&&entry.digest===digest&&entry.now<=now&&(!previous||entry.now>=previous.now))
        previous={actor:entry.actor,source:id,now:entry.now}
    }
    const reported=uncertain||!!previous
    entries.set(source,{actor,digest,now,reported})
    if(entries.size>256)entries.delete(entries.keys().next().value)
    if(!reported)return null
    const sample={actor,source,now}
    return {term,samples:previous?[previous,sample]:[sample]}
  }
  function forget(event){
    if(!event||typeof event!=='object')return
    const {actor,source}=event
    if(actor!==undefined&&!actorId(actor))return
    if(source!==undefined){
      if(sourceId(source)&&(actor===undefined||entries.get(source)?.actor===actor))entries.delete(source)
    }else if(actor!==undefined){
      for(const [id,entry] of entries)if(entry.actor===actor)entries.delete(id)
    }
  }
  function reset(){
    entries.clear()
    latest=0
    key.fill(0)
    key=randomBytes(32)
  }
  return {notice,forget,reset}
}
