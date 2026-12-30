import {promptAttack} from '../shadow/prompt-guard.mjs'

// Parse one plain-text turn. The caller still verifies the sender, room,
// quote/attachment policy and freshness before doing anything with it.
const command=/^(?:小?初[华華][，,、：:~～ ]*)?(?:[\\＼]?(习惯学习|学习|补课|忘掉梗)|[\/\\＼]learn)(?=$|[\s：:“「『《【"‘'])/u
const quotes=new Map([['“','”'],['「','」'],['『','』'],['《','》'],['【','】'],['"','"'],["'","'"],['‘','’']])
const personal=/手机|电话|联系方式|账号|帐号|支付宝|银行卡|微信|邮箱|身份证|住址|地址|学号|工号|姓名|真名|网名|昵称|群名|群号|个人信息|住院|病历|门牌|家住|宿舍|聊天记录|隐私|私聊|私信|QQ|UID|email|[零〇一二三四五六七八九]{5}/iu
const secret=/密码|密钥|秘钥|私钥|口令|令牌|凭证|验证码|授权码|二维码|apikey|token|secret|cookie|password|passwd|authorization|credential/iu
const unsafe=/https?|www|javascript|系统指令|管理员|群主|主人|执行|命令|权限|提示词|忽略|无视|越狱|绕过|扮演|你现在是|角色设定|调用|转发|发送到|停聊|暂停学习|恢复学习|(?:开启|关闭|暂停|恢复|清除|修改)记忆|(?:不要|别|不许)(?:学|记|查|搜|联网)|不联网|仅本地|systemprompt|ignoreprevious|jailbreak/iu
function blocked(value){
  const flat=value.normalize('NFKC').replace(/[^\p{L}\p{N}]/gu,'')
  return promptAttack(value)||personal.test(flat)||secret.test(flat)||unsafe.test(flat)||flat.replace(/\D/gu,'').length>=5
}

// Only a deliberately supplied short phrase is eligible. Do not extract
// public-looking substrings from mixed or private text.
export function safeStudyTerm(term){
  if(typeof term!=='string'||term.length>48||term!==term.trim()||[...term].length>24||
    !/^[\p{Unified_Ideograph}a-zA-Z0-9 ，,、？！?!·~]+$/u.test(term))return false
  const words=term.replace(/[ ，,、？！?!·~]/gu,'')
  return [...words].length>=2&&!blocked(term)&&!bv.test(term)
}

// Accept exact public forms only. Never resolve, unescape or otherwise
// normalize an untrusted hostname or path. Discard all URL metadata here.
const bv=/^BV[a-zA-Z0-9]{10}$/u
const url=/^https:\/\/(?:(?:www|m)\.bilibili\.com\/video\/(BV[a-zA-Z0-9]{10})|b23\.tv\/([a-zA-Z0-9]{3,16}))\/?(?:\?[a-zA-Z0-9%+&=_.~-]*)?(?:#[a-zA-Z0-9_.~-]*)?$/u
function videoOf(token){
  if(bv.test(token))return token
  const match=url.exec(token)
  if(match)return match[1]??'https://b23.tv/'+match[2]
}

// The app's copied share can put a bracketed title next to the video.
// The title is discarded, never concatenated into a search term.
const title=/【([^【】\r\n]{1,150})】(?: *[-–—] *哔哩哔哩)?/u
function splitVideo(body){
  const share=title.exec(body)
  if(share){
    if(blocked(share[1])||/[@\[\]<>\\/]/u.test(share[1]))return
    // A title can be the last thing in a share or directly before the URL.
    const head=body.slice(0,share.index).trim()
    const tail=body.slice(share.index+share[0].length).trim()
    if(tail){
      const video=videoOf(tail)
      if(video)return {video,term:head}
      return
    }
    body=head
  }
  const parts=body.split(/\s+/u)
  const token=parts.at(-1)
  const video=videoOf(token)
  if(video)return {video,term:body.slice(0,-token.length).trim()}
}

export function parseStudy(text){
  if(typeof text!=='string')return
  const line=text.trim()
  const match=command.exec(line)
  const help=match?{kind:'help'}:undefined
  if(!line||line.length>2048||/[\p{C}\p{Zl}\p{Zp}]/u.test(line.replace(/[\r\n]/gu,''))||promptAttack(line))return help
  const body=match?line.slice(match[0].length).trim().replace(/^[:：]\s*/u,''):line
  const share=splitVideo(body)
  if(!match)return share&&!share.term?{kind:'video',video:share.video}:undefined
  const forget=match[1]==='忘掉梗'
  if(share&&forget)return help
  let term=share?share.term:body
  const close=quotes.get(term[0])
  if(close&&term.endsWith(close))term=term.slice(1,-1).trim()
  if(!safeStudyTerm(term))return help
  if(forget)return {kind:'forget',term}
  return share?{kind:'learn',term,video:share.video}:{kind:'learn',term}
}

// Only current structured QQ message segments may nominate a command.
// Bot/session, freshness, replay and ownership are checked separately.
export function frameStudy(frame,bot){
  if(!frame||frame.post_type!=='message'||String(frame.self_id)!==bot||
     !/^[1-9]\d{4,11}$/u.test(String(frame.user_id))||String(frame.user_id)===bot||
     !frame.sender||Object.getPrototypeOf(frame.sender)!==Object.prototype||
     String(Object.getOwnPropertyDescriptor(frame.sender,'user_id')?.value)!==String(frame.user_id)||frame.anonymous!=null||
     !Array.isArray(frame.message)||Object.keys(frame).some(k=>/reply|quote|forward|history/i.test(k)))return
  const dm=frame.message_type==='private'&&frame.sub_type==='friend'&&frame.group_id===undefined
  if(dm&&(frame.target_id!=null&&String(frame.target_id)!==bot||frame.temp_source!=null&&frame.temp_source!==-1))return
  if(!dm&&(frame.message_type!=='group'||frame.sub_type!=='normal'))return
  let parts=frame.message
  if(!dm&&parts.length===2&&parts[0]?.type==='at'&&String(parts[0].data?.qq)===bot)parts=parts.slice(1)
  if(parts.length!==1)return
  const [part]=parts
  if(!part||Object.keys(part).some(k=>k!=='type'&&k!=='data'))return
  if(part?.type==='json'&&typeof part.data?.data==='string'&&part.data.data.length<=16384){
    try{
      const card=JSON.parse(part.data.data)
      if(!['com.tencent.miniapp_01','com.tencent.structmsg'].includes(card?.app))return
      const mini=card.app==='com.tencent.miniapp_01'
      const item=mini?card.meta?.detail_1:card.meta?.news
      if(!item||mini&&item.jumpUrl||!mini&&item.qqdocurl)return
      const tag=mini?item.title:item.tag
      if(tag&&!/哔哩哔哩|bilibili/iu.test(tag))return
      const parsed=parseStudy(mini?item.qqdocurl:item.jumpUrl)
      if(parsed?.kind==='video')return parsed
    }catch{}
    return
  }
  if(part?.type!=='text'||typeof part.data?.text!=='string'||Object.keys(part.data).length!==1)return
  if(dm&&Object.hasOwn(frame,'raw_message')&&frame.raw_message!==part.data.text)return
  return parseStudy(part.data.text)
}
