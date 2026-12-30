import {serverAnswer} from '../spend/search.mjs'

// Per authenticated room. Before a trigger retain only source locators.
// Never keep event payloads, URLs or decoded bytes here.
const reference=/(?:上[一两二三]?|刚才那?|刚刚那?|第[一二三123]|这[一两二三几]?|那[一两二三几]?)张(?!票|纸|桌)|(?:刚才|刚刚|上面|之前|我刚?发)(?:我)?(?:发的?|的|那组)?(?:截图|照片|图)|这组图|这幅画|这图|(?:图(?:片)?|照片|截图)[上里中]|看(?:一下|看)?(?:图片|截图|照片|图)(?:$|[?。!呀啊吧~])/u
const detail=/[左右][上下]角|[左右](?:边|侧|面)|[上下]面那个|第[一二三123]个|放大|画面|角落|中间那|看清|图标|配色|读字|这(?:个|只|件)?是(?:什么|啥|谁)|这[个只件]呢/u
const name=/^(?:(?:喂|欸|诶|哎|嘿|嗨|你好)[~!,。?、\s]*)?小?初[华華](?:酱|同学|姐姐?)?(?:$|[\s~,!?.。…、呀啊呢你我能可有要会来帮好怎猜快选看喜请还真给问]|说说|觉得呢|是不是)/u
const locator=(source,at)=>({source:source.source,time:source.stamp,at,...(source.reply?{reply:source.reply}:{})})
const expired=(ms,start,ttl)=>ms<start||ms-start>=ttl
export function groupPictures({extra,permitted,contextual=permitted,now}){
  const pending=new Map(),replies=new Map()
  function forget(who){
    if(who===undefined){
      for(const key of pending.keys())forget(key)
      replies.clear()
      return
    }
    const item=pending.get(who)
    pending.delete(who)
    item?.abort.abort()
    replies.delete(who)
  }
  function prune(){
    if(!pending.size&&!replies.size)return
    if(!permitted()){forget();return}
    const stamp=now()
    for(const [who,item] of pending){
      if(item.cross&&!contextual()||expired(stamp,item.started,item.summary?120000:item.reading?45000:15000))forget(who)
    }
    for(const [who,reply] of replies)if(expired(stamp,reply.ms,120000))replies.delete(who)
  }
  function confirmed(plan,id,ms){
    if(!extra&&!plan.ending&&plan.kind!=='join'&&permitted())replies.set(plan.who,{id,ms})
  }
  function observe(who){
    for(const [owner,item] of pending)if(owner!==who&&!item.trigger&&!item.summary)forget(owner)
  }
  function finish(who,item,plan){
    if(!item||item.plan!==plan)return
    delete item.valid
    delete item.plan
    if(pending.get(who)!==item)return
    if(!item.summary){forget(who);return}
    // Acknowledged images are no longer eligible for a second read. The
    // observer clears all room summaries on any later recall.
    delete item.trigger
    delete item.refs
    delete item.context
  }
  function expect(plan,source,at,text){
    if(extra||!contextual()||plan.kind!=='direct'||!/(?:看看|帮我看|看下|看一下|看图|看这)/u.test(text))return
    if(!at&&!source.reply&&!name.test(text.normalize('NFKC').trim()))return
    replies.set(plan.who,{request:locator(source,at),ms:plan.ms})
  }
  function consider({who,text,at,source,received,addressed}){
    prune()
    const incoming=source.media?.enhanced
    const line=text.normalize('NFKC').trim()
    const explicit=at||!!source.reply||name.test(line)
    const cross=contextual()
    if(!cross)forget(who)
    const previous=pending.get(who)
    const refers=reference.test(line)
    const related=refers||detail.test(line)||previous?.needsServer&&serverAnswer(line)
    if(incoming&&!cross&&!explicit)return {hold:true}
    const prior=cross&&!extra&&addressed&&replies.get(who)
    const before=incoming&&prior?.request&&!expired(received,prior.ms,15000)&&prior.request
    const direct=explicit||prior?.id||before
    let item=previous
    if(incoming){
      // Never mix a new file into a request already sent to the decoder.
      const together=!source.media.bare&&/(?:这[几两三]|上[一两二三]?|第[一二三123])张|这组图|刚才的图|刚刚的图/u.test(line)
      if(item?.reading||item?.trigger&&extra&&!explicit||item&&!item.trigger&&explicit&&!together){
        forget(who)
        item=undefined
      }
      if(!item){
        item={started:received,refs:[],abort:new AbortController()}
        pending.set(who,item)
      }
      const {count,bare}=source.media
      if(!direct&&!item.trigger&&!bare){forget(who);return {hold:true}}
      if(item.refs.length+count>3)item.overflow=true
      if(!item.overflow){
        for(let index=0;index<count;index++)
          item.refs.push({...locator(source,at),actor:source.actor,kind:'image',index,count})
      }
      if(!item.trigger&&direct){
        item.trigger=!explicit&&before||locator(source,at)
        if(!explicit&&prior?.id)item.context=prior.id
      }
      if(!item.trigger)return {hold:true}
    }else if(item&&!item.trigger&&!item.summary&&refers&&direct){
      item.trigger=locator(source,at)
      if(!explicit)item.context=prior.id
    }else if(!(item&&(item.trigger||item.summary)&&related&&addressed)){
      if(item)forget(who)
      if(explicit&&refers&&!/发|生成|画一|做一|找一/u.test(line))
        return {notice:'我没看到你说的那张图，能把图片和问题一起发给我吗？'}
      return {unrelated:!!item&&!refers}
    }
    if(item.context||item.summary||item.refs.some(ref=>ref.source!==item.trigger.source))item.cross=true
    if(item.overflow){
      forget(who)
      return {notice:'我一次最多看三张图，分批发给我吧～'}
    }
    const caption=source.media?.bare?'':text
    if(!item.reading&&caption)item.caption=[item.caption,caption].filter(Boolean).join('，').slice(-180)
    return {visual:{kind:'image',enhanced:true,batch:item}}
  }
  return {forget,prune,confirmed,consider,observe,expect,finish,has:who=>pending.has(who)}
}

export async function readPictures(batch,readMedia,decode,combine,current,now){
  const {refs,trigger,context,abort}=batch
  const decoded=[]
  for(const ref of refs){
    const cross=ref.source!==trigger.source
    const fresh=()=>current()&&!abort.signal.aborted&&(!cross||!expired(now(),batch.started,15000))
    if(!fresh())return
    const bytes=await readMedia({...ref,...(cross?{trigger}:{}),...(context?{context}:{})},fresh)
    if(!bytes||!fresh())return
    const image=await decode('image',bytes,abort.signal,{caption:batch.caption??'',count:refs.length})
    if(!current()||!image?.frames?.length)return
    decoded.push(image)
  }
  return combine(decoded)
}
