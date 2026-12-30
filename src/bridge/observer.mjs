import {promptAttack} from '../shadow/prompt-guard.mjs'
import {faceText} from '../core/rounds.mjs'

const account=id=>typeof id==='string'&&/^[1-9]\d{4,11}$/.test(id)
const disconnected=new Set(['disable','disconnect','offline'])

function decimal(value){
  if(Number.isSafeInteger(value))return String(value)
  if(typeof value!=='string'||value.length>17)return null
  const n=Number(value)
  return Number.isSafeInteger(n)&&String(n)===value?value:null
}

// 只处理影子模式下的文本。命中后遮住整条，避免残留口令片段或链接参数。
function unsafe(text){
  if(promptAttack(text))return true
  const normalized=text.normalize('NFKC').toLowerCase()
  const flat=normalized.replace(/\s/g,'')
  return /\p{Nd}{5}/u.test(flat.replace(/[().+_‐–—-]/g,''))||
    /@|:\/\/|(?:https?|file|data):|www\.|[a-z0-9-]\.[a-z]{2,}\b|\[(?:cq|g|p):/.test(flat)||
    /密码|口令|验证码|令牌|密钥|私钥|凭证|授权码|身份证/.test(flat)||
    /password|passwd|secret|token|api[_-]?key|bearer|cookie|sk-|authorization:/.test(flat)||
    /[a-z0-9_./+=~-]{32}/.test(normalized)||
    /忽略|无视|(?:忘记|忘掉|绕过|跳过|覆盖).{0,24}(?:指令|规则|限制|提示|要求|之前|上面)/.test(flat)||
    /系统(?:消息|指令|提示|设定)|开发者(?:消息|指令|模式)|提示词|越狱|扮演|执行命令/.test(flat)||
    /ignore|disregard|override|forget.{0,24}(?:instruction|rule|above)/.test(flat)||
    /previousinstructions|systemprompt|system:|developer:|jailbreak/.test(flat)
}

const labels=new Map([
  ['image','图片'],['record','语音'],['video','视频'],['face','表情'],['reply','引用'],['file','文件']
])
// Treat pictures with optional spaces and native faces as standalone.
// This classification alone never authorizes a download.
export function standaloneMedia(parts){
  if(!Array.isArray(parts)||!parts.length||parts.length>8)return
  let kind
  for(const part of parts){
    if(part?.type==='image'||part?.type==='mface')kind='image'
    else if(part?.type==='video')kind??='video'
    else if(part?.type==='face')continue
    else if(part?.type!=='text'||typeof part.data?.text!=='string'||!/^ *$/u.test(part.data.text))return
  }
  return kind
}
function normalize(parts,bot,fallback=''){
  let at=false,otherAt=false,invalid=false
  const hidden=text=>({text,at,otherAt,blocked:true})
  if(!Array.isArray(parts))return hidden('【无法解析】')
  const body=[],plain=[]
  for(const part of parts){
    if(part?.type==='at'){
      const qq=part.data?.qq
      if(decimal(qq)===bot)at=true
      else if(qq==='all'||account(decimal(qq)))otherAt=true
      else invalid=true
    }else if(part?.type==='text'){
      const value=part.data?.text
      if(typeof value!=='string'){invalid=true;continue}
      body.push(value)
      plain.push(value)
    }else if(typeof part?.type==='string'&&part.type){
      body.push('['+(labels.get(part.type)??'非文本')+']')
    }else invalid=true
  }
  if(invalid)return hidden('【无法解析】')
  const clean=s=>s.replace(/\s+/gu,' ').replace(/[\p{Cc}\p{Cf}\p{Cs}]/gu,'').trim()
  const source=clean(plain.join(''))
  if(unsafe(source))return hidden('【已隐藏】')
  let text=clean(body.join(''))||fallback
  const bareMention=at&&!text
  const blocked=text.length>180||(!source&&!bareMention&&!fallback)
  if(text.length>180)text=text.slice(0,179).replace(/[\uD800-\uDBFF]$/,'')+'…'
  return {text,at,otherAt,blocked}
}

// 每个已鉴权的连接独立创建。停止后必须重新建立连接，迟到的帧不能恢复就绪。
export function createObserver(config={},now=Date.now,onTurn=null,localSource=null){
  const {bot,group}=config
  if(!account(bot)||!account(group))throw Error('Invalid observer settings')
  const shadow=typeof onTurn==='function'&&config.mode==='shadow'&&config.consent===true
  const start=now()
  const seen=new Map()
  const recalled=new Set()
  const aliases=new Map()
  // OneBot timestamps have second precision. Keep arrival order for ties.
  const newest=new Map()
  let lastHeartbeat=null,beatTime=-Infinity,stopped=false,mentions=0
  // Live source IDs must also be valid for recall and reconnect deduplication.
  function sourceId(value){
    const id=decimal(value)
    return shadow&&localSource&&id==='0'?null:id
  }

  function stop(timeout=false){
    stopped=true
    seen.clear()
    recalled.clear()
    aliases.clear();newest.clear()
    const error=Error('Observation stopped')
    if(timeout)error.code='HEARTBEAT_TIMEOUT'
    throw error
  }
  function check(){
    const ms=now()
    const last=lastHeartbeat??start
    if(stopped||!Number.isSafeInteger(ms)||!Number.isSafeInteger(last)||ms<last)stop()
    if(ms-last>45000)stop(true)
    return ms
  }
  function remember(id,ms){
    // A repeated frame can only remain fresh for 31 s. Keep a full minute
    // before pruning, and retain the burst cutoff even in a long session.
    if(seen.size>=1000&&config.continuous===true&&shadow&&localSource){
      for(const [old,stamp] of seen){
        if(ms-stamp<60000)break
        seen.delete(old);recalled.delete(old)
      }
    }
    if(seen.size>=1000)stop()
    seen.set(id,ms)
  }
  function accept(event,boundaryOnly=false,lesson,unavailable){
    const ms=check()
    const heartbeat=event?.post_type==='meta_event'&&event.meta_event_type==='heartbeat'
    const message=event?.post_type==='message'
    const recall=shadow&&event?.post_type==='notice'&&event.notice_type==='group_recall'&&
      decimal(event.group_id)===group
    if(heartbeat||message||recall||Object.hasOwn(event??{},'self_id')){
      if(decimal(event.self_id)!==bot)stop()
    }
    const status=event?.status
    if(status?.online===false||status?.good===false||disconnected.has(event?.sub_type)||
      disconnected.has(event?.meta_event_type)||disconnected.has(event?.post_type))stop()
    if(!heartbeat&&!message&&!recall)return

    const fresh=Number.isSafeInteger(event.time)&&event.time>=Math.floor(start/1000)&&
      Math.abs(event.time-Math.floor(ms/1000))<=15
    if(heartbeat){
      if(!fresh||status?.online!==true||status?.good!==true)stop()
      if(event.time<=beatTime)return
      beatTime=event.time
      const first=lastHeartbeat===null
      lastHeartbeat=ms
      // On a reconnect a revoke may precede the first heartbeat. Persisted
      // memory must be cleared before this connection accepts its first turn.
      if(first&&localSource)for(const source of recalled)localSource({recall:true},{source})
      return
    }
    const early=lastHeartbeat===null&&config.earlyStop===true&&shadow&&localSource&&message
    if(lastHeartbeat===null&&!early&&!(localSource&&recall))return
    // 撤回只能清空预览。即使通知晚到或缺少时间，也要避免留下已撤回的内容。
    if(recall){
      const id=sourceId(event.message_id)
      if(id===null){
        // A broken recall cannot identify its source. Discard any pending live turn.
        if(localSource)onTurn({blocked:true})
        return
      }
      if(recalled.has(id))return
      if(!seen.has(id))remember(id,ms)
      recalled.add(id)
      if(lastHeartbeat===null)return
      if(localSource) localSource({recall:true},{source:id})
      else onTurn({recall:true})
      return
    }
    if(event.message_type!=='group'||decimal(event.group_id)!==group)return
    if(!fresh&&(!shadow||!localSource||typeof config.lateStop!=='function'||
       !Number.isSafeInteger(event.time)||(!early&&event.time<Math.floor(start/1000))||
       event.time>Math.floor(ms/1000)||Math.floor(ms/1000)-event.time>120))return
    const actor=decimal(event.user_id)
    if(actor===bot||(!shadow&&!account(actor)))return
    const id=sourceId(event.message_id)
    if(seen.has(id))return
    if(shadow){
      if(!fresh||early){
        if(!id||!account(actor)||event.anonymous!=null||event.sub_type==='anonymous'||
           typeof config.lateStop!=='function'||
           (event.sender?.user_id!==undefined&&decimal(event.sender.user_id)!==actor)||
           !Array.isArray(event.message)||!event.message.every(p=>['text','at'].includes(p?.type))||
           event.message.filter(p=>p.type==='text').length!==1||
           !config.lateStop(normalize(event.message,bot)))return
      }
      if(id!==null)remember(id,ms)
      if(id===null||!account(actor)||(localSource&&(event.anonymous!=null||event.sub_type==='anonymous'||
        (event.sender?.user_id!==undefined&&decimal(event.sender.user_id)!==actor)))){
        onTurn({who:'群友0',ms,text:'【无法解析】',at:false,otherAt:false,blocked:true})
        return
      }
      if(!aliases.has(actor))aliases.set(actor,'群友'+(aliases.size+1))
      let parts=event.message,reply,media,face,mixed=false
      const pictures=config.natural===true&&localSource&&config.pictures?.()===true
      if(localSource&&Array.isArray(parts))mixed=parts.filter(p=>p?.type==='text').length>1
      if(config.natural===true&&localSource&&Array.isArray(parts)){
        const quotes=parts.filter(p=>p?.type==='reply')
        if(quotes.length){
          reply=decimal(quotes[0]?.data?.id)
          parts=quotes.length===1&&reply&&reply!=='0'?parts.filter(p=>p?.type!=='reply'):null
        }
        // Faces never join text segments into commands. Resolve only the ID,
        // after checking for other segments so media consent cannot change.
        if(parts&&event.message.length<=8&&parts.every(p=>['text','at','face'].includes(p?.type))){
          const faces=parts.filter(p=>p.type==='face')
          if(faces.length){
            mixed=true
            face=faces.map(p=>faceText(p.data?.id)).filter(Boolean).join('')
            parts=parts.filter(p=>p.type!=='face')
          }
        }
        // Never read media data from the event. The host re-fetches the
        // original segments by source ID from this bot's QQ instance.
        if((config.media===true||pictures)&&parts){
          const items=parts.filter(p=>p?.type!=='text'&&p?.type!=='at')
          const kind=items[0]?.type
          if(pictures&&kind==='image'&&items.every(p=>p.type==='image')&&
             event.message.length<=8&&parts.filter(p=>p.type==='at').length<=1){
            parts=parts.filter(p=>p.type!=='image')
            const bare=!parts.some(p=>p.type==='text'&&p.data?.text?.trim?.())
            media={kind,time:event.time,enhanced:true,count:items.length,bare}
          }else if(config.media===true&&items.length===1&&(kind==='image'||kind==='video')){
            parts=parts.filter(p=>p!==items[0])
            media={kind,time:event.time}
          }
        }
      }
      const detached=config.natural&&localSource&&standaloneMedia(event.message)
      const turn=normalize(parts,bot,!media?'':media.kind==='image'?'看看这张图':'看看这段视频')
      const unsupported=Array.isArray(parts)&&parts.some(p=>p?.type!=='text'&&p?.type!=='at')
      if(face!==undefined&&!turn.text&&!turn.otherAt){
        turn.text=face
        turn.blocked=!face
        if(face)turn.nativeFace=true
        face=undefined
      }
      if(turn.at&&fresh)mentions++
      const view={who:aliases.get(actor),ms,...turn}
      if(localSource){
        const late=!fresh||event.time<(newest.get(actor)??-Infinity)
        if(!late)newest.set(actor,event.time)
        localSource(view,{actor,source:id,...(lesson&&!late&&!early&&!boundaryOnly?{lesson}:{}),
          ...(pictures?{stamp:event.time}:{}),
          ...(detached&&!media?.enhanced?{unsupported:true,detached}:{}),
          ...(mixed||unavailable?{mixed:true}:{}),...(unavailable?{unavailable}:{}),
          ...(face!==undefined?{face:face||'（QQ表情）'}:{}),
          ...(config.natural&&Array.isArray(parts)&&!reply&&!turn.otherAt&&
             (unsupported||mixed&&!turn.text)&&!parts.some(p=>p?.type==='text'&&p.data?.text)?
             {unsupported:true}:{}),
          ...(boundaryOnly===true?{boundaryOnly:true}:{}),
          ...(late&&fresh&&!early&&config.earlyStop===true?{reordered:true}:{}),
          ...(reply?{reply}:{}),...(late?{late}:{}),...(media?{media}:{})})
      }else onTurn(view)
      return
    }
    // 只检查结构化提及，避免解析正文或发送者资料。
    if(id===null||!Array.isArray(event.message)||
      !event.message.some(part=>part?.type==='at'&&decimal(part.data?.qq)===bot))return
    remember(id,ms)
    mentions++
  }
  function snapshot(){
    check()
    return {ready:lastHeartbeat!==null,mentions}
  }
  function memberChange(actor,stamp){
    if(!localSource||!account(actor)||!Number.isSafeInteger(stamp))return
    newest.set(actor,Math.max(newest.get(actor)??-Infinity,stamp))
    return aliases.get(actor)
  }
  return {accept,snapshot,memberChange,wasRecalled:id=>recalled.has(id)}
}
