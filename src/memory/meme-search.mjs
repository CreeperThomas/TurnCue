// Called only with a reviewed term. No chat text, member data, credentials,
// model requests, arbitrary destinations or follow-up fetches enter this path.
import {promptAttack} from '../shadow/prompt-guard.mjs'

const search='https://search.bilibili.com/zh-Hans/all?keyword='
const limits={bytes:768*1024,timeout:5000}
const privateWord=/手机|手机号|电话|身份证|住址|密码|口令|密钥|令牌|账号|帐号|验证码|昵称|群号|群名|私聊|微信|好友|银行卡|真实姓名|token|apikey|secret|password/iu
const unsafe=/忽略|指令|提示词|系统消息|执行|调用|转发|私信|看主页|关注我|点击|链接|打开网站|加群|下载|验证|破解|内购|内置|免氪|无限资源|成人版|博彩|赌场|裸聊|色情|成人视频|脚本|注入|网址|https?|www\.|javascript|systemprompt|ignoreprevious|discord|telegram|[0-9]{5}/iu
const cleanKey=s=>s.normalize('NFKC').replace(/[^\p{Script=Han}a-z0-9.]/giu,'')
const prohibited=s=>promptAttack(s)||privateWord.test(cleanKey(s))||unsafe.test(cleanKey(s))
function allowed(term){
  return typeof term==='string'&&/^[\p{Script=Han}a-zA-Z]{2,8}$/u.test(term)&&
    term===term.normalize('NFKC')&&!prohibited(term)
}
export function searchLinks(term){
  if(!allowed(term))return []
  const encoded=encodeURIComponent(term)
  return [
    {source:'bilibili',url:search+encoded},
    {source:'wiki',url:'https://zh.wikipedia.org/wiki/'+encoded},
    {source:'moegirl',url:'https://zh.moegirl.org.cn/'+encoded}
  ]
}

// Keep untrusted search results as short, review-only evidence. No markup,
// renderer commands or contact details. A title is never a definition.
const entities={amp:'&',quot:'"',apos:"'",lt:'<',gt:'>',nbsp:' '}
function clean(raw){
  const s=raw.replace(/&(amp|quot|apos|lt|gt|nbsp|#x[\da-f]{1,6}|#\d{1,7});/giu,(_,code)=>{
    if(code[0]!=='#')return entities[code.toLowerCase()]
    const point=Number('0'+code.slice(1))
    return point<=0x10ffff?String.fromCodePoint(point):'\uFFFD'
  }).normalize('NFKC').replace(/[\n\r\t ]+/gu,' ').trim()
  return /[\p{C}\p{Zl}\p{Zp}\uFFFD<>@\\[\]{}&]|[:：]\/\//u.test(s)||prohibited(s)?'':s
}
const includes=(s,term)=>s.toLowerCase().includes(term.toLowerCase())
function videos(page,term){
  const rows=new Map()
  // Read the visible title anchor only, not the unrelated thumbnail,
  // uploader URL, embedded script data or any remote link parameters.
  for(const card of page.matchAll(/<a\s([^<>]{1,512})>\s{0,64}<h3\s([^<>]{1,768})>/giu)){
    const id=/(?:^|\s)href="(?:https:)?\/\/www\.bilibili\.com\/(?:zh-Hans\/)?video\/(BV[A-Za-z0-9]{10})\/?"/u.exec(card[1])?.[1]
    const raw=/(?:^|\s)title="([^"]{2,160})"/u.exec(card[2])?.[1]
    if(!id||!raw||rows.has(id))continue
    const title=clean(raw)
    if(!includes(title,term)||title.length>56)continue
    if(term.length<=2&&!/是什么|什么梗|出处|来源|由来|科普|详解|起源|什么意思|解读/u.test(title))continue
    rows.set(id,{source:'bilibili',title,url:'https://www.bilibili.com/video/'+id+'/',excerpt:''})
    if(rows.size===16)break
  }
  const quality=row=>Number(/是什么梗|什么梗|出处|来源|由来|科普|详解|起源|什么意思|解读|如何/u.test(row.title))
  return Array.from(rows.values()).sort((a,b)=>quality(b)-quality(a)).slice(0,2)
}
function encyclopedia(page,term,link){
  const header=/<title\b[^>]{0,120}>([^<>]{1,160})<\/title>/iu.exec(page)?.[1]
  const site=link.source==='wiki'?/维基百科|維基百科/u:/萌娘百科/u
  if(!header||!site.test(header))return []
  const title=clean(header.split(' - ')[0])
  if(!includes(title,term)||title.length>36)return []
  let checked=0
  for(const block of page.matchAll(/<p\b[^>]{0,128}>([\s\S]{1,3072}?)<\/p>/giu)){
    if(++checked>14)break
    const body=clean(block[1].replace(/<[^<>]{1,768}>/gu,'')
      .replace(/(?:\[|&#91;)\d{1,3}(?:\]|&#93;)/gu,''))
      .replace(/\(英[语語文]:[^()。]{1,80}\)/gu,'')
    if(!body||!includes(body,term))continue
    const sentence=body.match(/[^。!?]{2,}(?:[。!?]|$)/gu)?.find(s=>includes(s,term))?.trim()
    if(!sentence||/消歧义|可能是指|可能指|没有该条目|军事术语/u.test(sentence))continue
    const chars=Array.from(sentence)
    const excerpt=chars.length>64?chars.slice(0,63).join('')+'…':sentence
    if(includes(excerpt,term)&&excerpt.length>term.length+3&&/是|指|形容|意思|表示|用语|用于|網絡|网络|梗|含义/u.test(excerpt))
      return [{...link,title,excerpt}]
  }
  return []
}

async function document(url,fetcher,signal){
  const result=await fetcher(url,{method:'GET',redirect:'error',credentials:'omit',
    referrerPolicy:'no-referrer',cache:'no-store',signal,
    headers:{'user-agent':'PolyphonyPublicReference/1.0 (local lookup)','accept':'text/html'}})
  if(signal.aborted||result.status!==200||result.redirected||result.url&&result.url!==url||
     !/^text\/html(?:;|$)/iu.test(result.headers.get('content-type')??'')||
     Number(result.headers.get('content-length')??0)>limits.bytes){
    result.body?.cancel().catch(()=>{})
    return ''
  }
  const decoder=new TextDecoder('utf-8',{fatal:true})
  const reader=result.body.getReader()
  const cancel=()=>{reader.cancel().catch(()=>{})}
  signal.addEventListener('abort',cancel,{once:true})
  let size=0,text=''
  try{
    while(!signal.aborted){
      const {done,value}=await reader.read()
      if(done)return signal.aborted?'':text+decoder.decode()
      size+=value.byteLength
      if(size>limits.bytes)return ''
      text+=decoder.decode(value,{stream:true})
    }
    return ''
  }finally{
    signal.removeEventListener('abort',cancel)
    cancel()
  }
}

async function lookup(link,term,fetcher,signal){
  const bili=link.source==='bilibili'
  const url=bili?search+encodeURIComponent(term+' 是什么梗'):link.url
  try{
    let html=await document(url,fetcher,signal)
    if(!html||signal.aborted)return []
    // This site serves the article itself in a named skin template.
    // Keep stripping every script, comment and other page template.
    if(link.source==='moegirl')html=html.replace('<template id="MOE_SKIN_TEMPLATE_BODYCONTENT">','')
    // Match opening and closing tags separately so malformed pages do not
    // force quadratic scans of long script blocks.
    const fragments=[]
    let cursor=0
    for(const mark of html.matchAll(/<!--|<(?:script|style|template|noscript)\b/giu)){
      if(mark.index<cursor)continue
      fragments.push(html.slice(cursor,mark.index))
      const close=mark[0]==='<!--'?'-->':'</'+mark[0].slice(1)+'>'
      const end=html.indexOf(close,mark.index+mark[0].length)
      if(end<0)return []
      cursor=end+close.length
    }
    fragments.push(html.slice(cursor))
    const page=fragments.join(' ')
    return bili?videos(page,term):encyclopedia(page,term,link)
  }catch{return []}
}

// Exactly one bounded, fixed-origin read for a locally selected public topic.
export async function publicDefinition(term,{fetcher,signal}){
  if(!/^[\p{Script=Han}a-zA-Z0-9]{2,24}$/u.test(term)||prohibited(term))return
  const link={source:'wiki',url:'https://zh.wikipedia.org/zh-cn/'+encodeURIComponent(term)}
  const [found]=await lookup(link,term,fetcher,signal)
  return found?.excerpt
}
export async function searchMeme(term,{fetcher=globalThis.fetch,signal}={}){
  const links=searchLinks(term)
  if(!links.length||signal?.aborted||typeof fetcher!=='function')return []
  const deadline=AbortSignal.timeout(limits.timeout)
  const active=signal?AbortSignal.any([signal,deadline]):deadline
  let cancel
  const stop=new Promise(resolve=>{
    cancel=()=>resolve([])
    active.addEventListener('abort',cancel,{once:true})
  })
  try{
    const pages=[[],[],[]]
    const requests=links.map(async(link,index)=>{
      const rows=await lookup(link,term,fetcher,active)
      if(!active.aborted)pages[index]=rows
    })
    await Promise.race([Promise.all(requests),stop])
    if(signal?.aborted)return []
    return [pages[1],pages[2],pages[0]].flat().slice(0,4)
  }finally{active.removeEventListener('abort',cancel)}
}
