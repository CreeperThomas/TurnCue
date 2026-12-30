// Explicit owner lookup. The caller authenticates the event before invoking us.
// No conversation, cookies, credentials or arbitrary destinations enter a request.
import {safeStudyTerm} from './study-command.mjs'
import {promptAttack} from '../shadow/prompt-guard.mjs'

const bv=/^BV[a-zA-Z0-9]{10}$/u
const short=/^https:\/\/b23\.tv\/[a-zA-Z0-9]{3,24}$/u
const canonical=id=>'https://www.bilibili.com/video/'+id+'/'
const api='https://api.bilibili.com/x/'
const key=s=>s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'')
const restricted=/手机号|电话|身份证|真实姓名|群号|账号|帐号|微信|私聊|住址|密码|口令|密钥|秘钥|私钥|验证码|令牌|授权码|凭证|银行卡|加群|关注我|商务合作|加我|忽略|提示词|开发者消息|系统消息|指令|执行命令|调用工具|越狱|破解|色情|博彩|裸聊|下载|私信|点击|打开链接|javascript|https?|www|cookie|token|secret|apikey|passwd|password|credential|bearer|jailbreak|ignoreprevious|[0-9]{5}/iu
function prohibited(s){
  return promptAttack(s)||restricted.test(key(s))||
    /[\p{C}\p{Zl}\p{Zp}\uFFFD<>@\\[\]{}&]|(?:[a-z0-9-]+\.)+[a-z]{2,}\b|[a-z0-9_-]{26}|(?:^|\s)\/[a-z]|:\/\/|sk-/iu.test(s)
}
const matches=(s,term)=>key(s).includes(key(term))
function clean(raw,limit){
  if(typeof raw!=='string'||raw.length>4096)return ''
  const s=raw.replace(/&(quot|apos|nbsp|amp|lt|gt|#x[\da-f]{1,6}|#\d{1,7});/giu,(_,code)=>{
    if(code[0]!=='#')return {quot:'"',apos:"'",nbsp:' ',amp:'&',lt:'<',gt:'>'}[code.toLowerCase()]
    const n=Number('0'+code.slice(1))
    return n<=0x10ffff?String.fromCodePoint(n):'\uFFFD'
  }).normalize('NFKC').replace(/[ \n\r\t]+/gu,' ').trim()
  if(!s||prohibited(s))return ''
  const chars=Array.from(s)
  return chars.length>limit?chars.slice(0,limit-1).join('')+'…':s
}

// URL construction is local, except one tightly constrained public subtitle
// path. A shortlink redirect is inspected once. Its destination is never fetched.
async function request(url,type,{fetcher,signal}){
  if(signal.aborted)return
  const redirect=type==='short'
  const result=await fetcher(url,{method:'GET',redirect:redirect?'manual':'error',credentials:'omit',
    referrerPolicy:'no-referrer',cache:'no-store',signal,
    headers:{'user-agent':'PolyphonyPublicReference/1.0 (local lookup)',accept:type==='json'?'application/json':'text/html'}})
  let reader
  const cancel=()=>{(reader??result.body)?.cancel?.().catch(()=>{})}
  try{
    if(signal.aborted||result.redirected||result.url&&result.url!==url)return
    if(redirect){
      if(![301,302,303,307,308].includes(result.status))return
      const loc=result.headers.get('location')
      return loc&&loc.length<=2048?
        /^https:\/\/www\.bilibili\.com\/video\/(BV[A-Za-z0-9]{10})\/?(?:[?#][^\s]*)?$/u.exec(loc)?.[1]:undefined
    }
    const mime=result.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
    const limit=type==='json'?512*1024:768*1024
    if(result.status!==200||mime!==(type==='json'?'application/json':'text/html')||
       Number(result.headers.get('content-length')??0)>limit)return
    const decoder=new TextDecoder('utf-8',{fatal:true})
    reader=result.body.getReader()
    signal.addEventListener('abort',cancel,{once:true})
    let size=0,text=''
    while(!signal.aborted){
      const {done,value}=await reader.read()
      if(signal.aborted)return
      if(done){text+=decoder.decode();return type==='json'?JSON.parse(text):text}
      size+=value.byteLength
      if(size>limit)return
      text+=decoder.decode(value,{stream:true})
    }
  }finally{
    signal.removeEventListener('abort',cancel)
    cancel()
  }
}
function subtitlePath(obj){
  if(!obj||obj.need_login_subtitle||obj.need_login)return
  const list=obj.subtitles??obj.list
  if(!Array.isArray(list))return
  for(const track of list.slice(0,24)){
    const url=track?.subtitle_url
    if(typeof url!=='string'||url.length>1600||!(/^(?:ai-)?zh(?:-|$)/iu.test(track.lan)))continue
    if(/^(?:https:)?\/\/(?:aisubtitle\.hdslb\.com|subtitle\.hdslb\.com|subtitle\.bilibili\.com)\/bfs\/(?:ai_subtitle|subtitle)\/(?:[A-Za-z0-9_-]+\/){0,4}[A-Za-z0-9_-]+(?:\.json)?(?:\?[A-Za-z0-9_.%~=&+-]+)?$/u.test(url))
      return url.startsWith('//')?'https:'+url:url
  }
}
async function subtitle(info,term,ctx){
  if(info.subtitle?.need_login_subtitle||info.subtitle?.need_login)return
  let url=subtitlePath(info.subtitle)
  if(!url&&Number.isSafeInteger(info.cid)&&info.cid>0){
    const player=await request(api+'player/v2?bvid='+info.bvid+'&cid='+info.cid,'json',ctx)
    if(player?.code!==0||player.data?.bvid!==info.bvid||player.data?.cid!==info.cid)return
    url=subtitlePath(player.data.subtitle)
  }
  if(!url)return
  const body=(await request(url,'json',ctx))?.body
  if(!Array.isArray(body)||body.length>5000)return
  for(let i=0;i<body.length;i++){
    const line=body[i]?.content
    if(typeof line!=='string'||line.length>180||!matches(line,term))continue
    const nearby=body.slice(i,i+3).map(x=>x?.content)
    const content=[line]
    for(const part of nearby.slice(1)){
      if(typeof part!=='string'||part.length>120)break
      content.push(part)
    }
    const excerpt=clean(content.join(' '),160)
    if(excerpt&&matches(excerpt,term))return excerpt
  }
}
async function supplied(video,term,ctx,publish){
  const id=bv.test(video)?video:await request(video,'short',ctx)
  if(!id||!bv.test(id))return
  const info=await request(api+'web-interface/view?bvid='+id,'json',ctx)
  if(info?.code!==0||info.data?.bvid!==id)return
  const title=clean(info.data.title,72)
  if(!title)return
  const base={source:'bilibili',title,url:canonical(id)}
  const excerpt=clean(info.data.desc,160)
  publish({...base,excerpt,kind:excerpt?'description':'title'})
  const transcript=await subtitle(info.data,term,ctx)
  if(transcript)publish({...base,excerpt:transcript,kind:'subtitle'})
}

function visible(html){
  const parts=[]
  let pos=0
  for(const item of html.matchAll(/<!--|<(?:script|style|template|noscript)\b/giu)){
    if(item.index<pos)continue
    parts.push(html.slice(pos,item.index))
    const close=item[0]==='<!--'?'-->':'</'+item[0].slice(1)+'>'
    const end=html.indexOf(close,item.index+item[0].length)
    if(end<0)return ''
    pos=end+close.length
  }
  parts.push(html.slice(pos))
  return parts.join(' ')
}
function cards(page,term){
  const rows=new Map()
  for(const match of page.matchAll(/<a\s([^<>]{1,512})>\s{0,64}<h3\s([^<>]{1,768})>/giu)){
    const id=/(?:^|\s)href="(?:https:)?\/\/www\.bilibili\.com\/(?:zh-Hans\/)?video\/(BV[A-Za-z0-9]{10})\/?"/u.exec(match[1])?.[1]
    const title=clean(/(?:^|\s)title="([^"]{2,160})"/u.exec(match[2])?.[1],72)
    if(!id||!title||!matches(title,term))continue
    rows.set(id,{source:'bilibili',title,url:canonical(id),kind:'title',excerpt:''})
    if(rows.size>=16)break
  }
  const rank=row=>Number(/是什么梗|什么梗|出处|来源|由来|科普|详解|起源|什么意思|解读/u.test(row.title))
  return [...rows.values()].sort((a,b)=>rank(b)-rank(a)).slice(0,2)
}
function encyclopedia(page,term,source,url){
  const header=/<title\b[^>]{0,120}>([^<>]{1,160})<\/title>/iu.exec(page)?.[1]
  const site=source==='wiki'?/维基百科|維基百科/u:/萌娘百科/u
  if(!header||!site.test(header))return []
  const title=clean(header.split(' - ')[0],64)
  if(!title||key(title)!==key(term))return []
  let count=0
  for(const m of page.matchAll(/<p\b[^>]{0,128}>([\s\S]{1,3072}?)<\/p>/giu)){
    if(++count>14)break
    const p=clean(m[1].replace(/<[^<>]{1,768}>/gu,'').replace(/(?:\[|&#91;)\d{1,3}(?:\]|&#93;)/gu,''),800)
    if(!p||/消歧义|可能是指|可能指|没有该条目/u.test(p))continue
    const excerpt=p.split(/[。!?]/u).find(s=>matches(s,term)&&/是|指|形容|意思|表示|用语|用于|网络|網絡|梗|含义/u.test(s))?.trim()
    if(excerpt&&excerpt.length>term.length+3&&[...excerpt].length<=160)
      return [{source,title,url,excerpt,kind:'definition'}]
  }
  return []
}

// Keep completed evidence when an unrelated site times out. A caller stop
// discards every result, even if one source has already returned.
export async function researchTerm(term,{video,fetcher=globalThis.fetch,signal}={}){
  const empty={sources:[],videoStatus:video?'unavailable':'none'}
  if(!safeStudyTerm(term)||signal?.aborted||typeof fetcher!=='function')return empty
  if(video!=null&&(typeof video!=='string'||(!bv.test(video)&&!short.test(video))))return empty
  term=term.normalize('NFKC').trim()
  if(!/^[\p{Script=Han}A-Za-z0-9 ,、?!·~]{2,24}$/u.test(term)||key(term).length<2||prohibited(term))return empty
  const deadline=AbortSignal.timeout(6500)
  const active=signal?AbortSignal.any([deadline,signal]):deadline
  const ctx={fetcher,signal:active}
  const encoded=encodeURIComponent(term)
  const urls=[
    ['wiki','https://zh.wikipedia.org/wiki/'+encoded],
    ['moegirl','https://zh.moegirl.org.cn/'+encoded],
    ['bilibili','https://search.bilibili.com/zh-Hans/all?keyword='+encoded]
  ]
  const results=[[],[],[]]
  const jobs=urls.map(async([site,url],i)=>{
    let html=await request(url,'html',ctx)
    if(!html||active.aborted)return
    if(site==='moegirl')html=html.replace('<template id="MOE_SKIN_TEMPLATE_BODYCONTENT">','')
    const page=visible(html)
    results[i]=site==='bilibili'?cards(page,term):encyclopedia(page,term,site,url)
    // Search cards are leads only. Resolve at most one public video, inside
    // the same deadline, when the owner didn't already attach a video.
    if(site==='bilibili'&&!video&&results[i].length){
      const first=results[i][0]
      const id=new URL(first.url).pathname.split('/')[2]
      await supplied(id,term,ctx,row=>{
        if(!active.aborted&&row.excerpt&&matches(row.excerpt,term))results[i][0]=row
      })
    }
  })
  let primary,stop
  if(video)jobs.push(supplied(video,term,ctx,r=>{if(!active.aborted)primary=r}))
  const aborted=new Promise(resolve=>{stop=resolve;active.addEventListener('abort',stop,{once:true})})
  try{
    await Promise.race([Promise.allSettled(jobs),aborted])
    if(signal?.aborted)return empty
    const sources=results.flat().filter(r=>r.url!==primary?.url)
    if(primary)sources.unshift(primary)
    return {sources,videoStatus:primary?.kind??empty.videoStatus}
  }finally{active.removeEventListener('abort',stop)}
}
