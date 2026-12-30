import {authorizedWriter,deepseekRates,qwenChat,qwenRates,characterRequest,characterResponse} from './writers.mjs'
import {randomUUID} from 'node:crypto'
import {isDeepStrictEqual} from 'node:util'
import {privateWriter,groupWriter,dailyModel,privateModel,solModel,DIRECT_TIMEOUT_MS,GROK_TIMEOUT_MS} from '../core/models.mjs'
import {draftSchema,draftQuipSchema,schema,quipSchema,answerSchema,answerQuipSchema,pictureSchema} from '../shadow/decision.mjs'
import {recordOutcome,measure} from '../core/metrics.mjs'
import {ledger,pressure} from './ledger.mjs'
import {enabled} from '../bridge/capabilities.mjs'
import {lookup} from './search.mjs'
import {authorizedPacky,packyCatalog,parseRecord,packyRates} from './packy.mjs'
import {aiHubCatalog,aiHubChat,aiHubRates,readGrokKey} from './aihub.mjs'

const nativeFetch=globalThis.fetch
const shape={name:'turn',strict:true,schema}
// Grok chat can bill internal reasoning in addition to the
// visible completion. The allowance is a local hold, never a request option.
// Keep max_tokens and the visible draft checks unchanged.
const grokReasoningHold=16_384
const ceiling=5_000_000 // micro-CNY, a local estimate, not a provider invoice
const check=ok=>{if(!ok)throw Error('unavailable')}
const exact=(obj,keys)=>obj&&typeof obj==='object'&&!Array.isArray(obj)&&Object.keys(obj).sort().join(',')===keys

// Both signals are local to the exact object returned by this gateway.
// Never trust a caller-supplied flag, an error description or a draft.
const retryable=new WeakSet()
export function isRetryableModelFailure(error){return retryable.has(error)}
const refused=new WeakSet()
export function isExplicitModelRefusal(result){return refused.has(result)}
// Fixed local diagnostics only. Never infer a cause from an upstream message.
const issues=new WeakMap()
export function privateFailure(error){return issues.get(error)}
const overBudget=new WeakSet()
export function isBudgetFailure(error){return overBudget.has(error)}

// A refusal is an accounted model response, not an HTTP block or an outage.
// Only accept an unambiguous protocol marker with no competing reply or tool.
const refusalField=value=>value===true||typeof value==='string'&&value.trim().length>0
const interrupted=item=>item.incomplete_details||item.tool_calls||item.function_call||
  (item.finish_reason!=null&&item.finish_reason!=='stop')
function explicitRefusal(result){
  if(interrupted(result)||result.output_text||result.choices)return false
  const top=refusalField(result.refusal)
  if(result.output==null)return top&&(result.status===undefined||result.status==='completed')
  if(result.status!=='completed'||!Array.isArray(result.output))return false
  const entries=result.output.filter(item=>item?.type!=='reasoning')
  if(!entries.length)return top
  const [msg]=entries
  if(entries.length!==1||msg?.type!=='message'||msg.role!=='assistant'||interrupted(msg)||
    (msg.status!==undefined&&msg.status!=='completed'))return false
  const marked=top||refusalField(msg.refusal)
  if(msg.content==null)return marked
  if(!Array.isArray(msg.content)||msg.content.length>1)return false
  if(!msg.content.length)return marked
  const [part]=msg.content
  return (part?.type==='refusal'||part?.type==='output_text')&&!part.text&&(marked||refusalField(part.refusal))
}
const transient=Symbol()
const outages=new Set([408,429,500,502,503,504])
const disconnects=new Set(['ECONNRESET','ECONNREFUSED','ETIMEDOUT','EPIPE','EAI_AGAIN',
  'ENETUNREACH','EHOSTUNREACH','UND_ERR_SOCKET','UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT','UND_ERR_BODY_TIMEOUT','UND_ERR_RES_CONTENT_LENGTH_MISMATCH'])
const matchesModel=(actual,model)=>actual===model||typeof actual==='string'&&actual.startsWith(model+'-')
function disconnected(error){
  // Node fetch also throws TypeError on redirects, TLS and invalid requests.
  return error instanceof Error&&error.name!=='AbortError'&&
    (error.name==='TimeoutError'||disconnects.has(error.cause?.code??error.code))
}
function temporaryBody(response,text){
  // A proxy can wrap permanent failures in 5xx, or truncate the envelope.
  if(/refus|filter|moderation|unsafe|safety|policy|forbidden|blocked|拒绝|审核|违规|敏感|拦截/iu.test(text)||
     /quota|billing|balance|budget|insufficient|"usage"\s*:|额度|余额|欠费|预算/iu.test(text)||
     /credential|api[_ -]?key|authenticat|unauthorized|permission|invalid[_ -]?request|model[_ -]?not[_ -]?found|redirect|鉴权|权限/iu.test(text))return false
  return response.status!==429||/rate[_ -]?limit|too many requests|限流|请求过于频繁/iu.test(text)||
    /^\d+$/u.test(response.headers?.get('retry-after'))
}

// Validate the same immutable bytes that will go over the wire. No caller URL,
// arbitrary API parameters, tool schemas, persisted conversations, or streaming.
// The only visual input is a bounded, locally decoded JPEG. A remote URL,
// a model-selected file or a second conversation is never valid here.
function scopedPayload(raw,scope,vision,grok){
  const body=JSON.parse(raw)
  if(body.model===privateModel.id){
    check(scope==='private'&&grok===true&&Array.isArray(body.messages))
    const one=JSON.parse(body.messages[1].content)
    check(exact(one,'context,lines,scope')&&one.scope==='private'&&exact(one.context,'')&&
      Array.isArray(one.lines)&&one.lines.length===1)
    const [line]=one.lines
    check(line?.who==='群友1'&&typeof line.text==='string'&&line.text.trim()&&line.text.length<=180&&
      Object.keys(line).every(k=>k==='who'||k==='text'||k==='at'&&typeof line.at==='boolean'||
        (k==='otherAt'||k==='self')&&line[k]===false))
    return one
  }
  if(typeof body.input==='string'){
    const value=JSON.parse(body.input)
    check(value.scope===scope)
    return value
  }
  check(vision===true&&Array.isArray(body.input)&&body.input.length===1)
  const [user]=body.input
  check(exact(user,'content,role')&&user.role==='user'&&Array.isArray(user.content)&&user.content.length>=2&&user.content.length<=4)
  const [msg,...frames]=user.content
  check(exact(msg,'text,type')&&msg.type==='input_text'&&typeof msg.text==='string')
  const input=JSON.parse(msg.text)
  check(exact(input,'context,lines,scope')&&input.scope===scope&&Array.isArray(input.lines)&&
    input.lines.length===1&&exact(input.context,''))
  if(scope==='group'){
    const line=input.lines[0]
    check(exact(line,'at,self,text,who')&&line.self===false&&typeof line.at==='boolean'&&
      typeof line.who==='string'&&/^群友[1-9]\d{0,3}$/.test(line.who)&&
      typeof line.text==='string'&&line.text.trim()&&line.text.length<=180)
  }
  for(const part of frames){
    check(exact(part,'detail,image_url,type')&&part.type==='input_image'&&part.detail==='low'&&
      typeof part.image_url==='string'&&part.image_url.length<=131096&&
      /^data:image\/jpeg;base64,\/9j\/[a-z0-9+/]+={0,2}$/i.test(part.image_url))
    const data=Buffer.from(part.image_url.slice(23),'base64')
    check(data.length<=98304&&data.readUIntBE(0,3)===0xffd8ff&&data.readUInt16BE(data.length-2)===0xffd9&&
      data.toString('base64')===part.image_url.slice(23))
  }
  return input
}
function solText(input){
  check(exact(input,'context,lines,scope')&&input.scope==='private'&&input.context&&
    !Array.isArray(input.context)&&typeof input.context==='object'&&Object.keys(input.context).every(
      key=>['interests','moments','preference','impression','memories'].includes(key)||
        key==='reference'&&typeof input.context.reference==='string'&&input.context.reference.length<=160))
  check(Array.isArray(input.lines)&&input.lines.length>0&&input.lines.length<=40&&input.lines.at(-1).self===false)
  for(const line of input.lines)check(exact(line,'self,text,who')&&typeof line.self==='boolean'&&
    line.who===(line.self?'云雀':'群友1')&&typeof line.text==='string'&&line.text.trim())
}
function pack(request,visual=false,writer){
  check(exact(request,'body,format'))
  const {format}=request
  const raw=JSON.stringify(request.body)
  let bytes=Buffer.byteLength(raw)
  check(bytes<=(visual?420000:16384))
  const body=JSON.parse(raw)
  check(body.store===false&&body.stream===false)
  if(visual){
    scopedPayload(raw,visual,true,false)
    const [msg,...frames]=body.input[0].content
    const size=Buffer.byteLength(JSON.stringify({...body,input:msg.text}))
    check(size<=16384)
    // Base64 bytes are transport overhead. Reserve 2048 tokens per downsampled frame.
    bytes=size+2048*frames.length
  }
  let max
  if(format==='responses'){
    check(exact(body,'input,instructions,max_output_tokens,model,reasoning,store,stream,text'))
    const writing=!!writer&&body.model===writer&&!visual
    const schemas=writing?[draftSchema,draftQuipSchema]:visual?[schema,answerSchema,pictureSchema]:
      [schema,answerSchema,quipSchema,answerQuipSchema,...(writer&&body.model===solModel.id?[draftSchema,draftQuipSchema]:[])]
    check((writing||body.model===dailyModel.id||(!visual&&body.model===solModel.id))&&typeof body.instructions==='string'&&body.instructions.trim()&&
      (visual||typeof body.input==='string'&&body.input.trim())&&isDeepStrictEqual(body.reasoning,{effort:writing&&writer===groupWriter.id?'none':'low'})&&
      schemas
        .some(allowed=>isDeepStrictEqual(body.text,{format:{type:'json_schema',...shape,schema:allowed}})))
    max=body.max_output_tokens
  }else{
    check(format==='chat'&&exact(body,'max_tokens,messages,model,response_format,store,stream'))
    check(body.model===privateModel.id&&Array.isArray(body.messages)&&body.messages.length===2&&
      body.messages.every((m,i)=>exact(m,'content,role')&&m.role===(i===0?'system':'user')&&
        typeof m.content==='string'&&m.content.trim())&&
      isDeepStrictEqual(body.response_format,{type:'json_schema',json_schema:shape}))
    max=body.max_tokens
  }
  check(Number.isInteger(max)&&max>0&&max<=320)
  return {chat:format==='chat',model:body.model,max,bytes,raw}
}

async function receive(response,bound,signal,model){
  const stream=response?.body
  const outage=model&&outages.has(response?.status)
  if((!response?.ok&&!outage)||response.redirected||Number(response.headers?.get('content-length'))>bound||
     (!stream?.getReader&&!(model&&stream===null))){
    void stream?.cancel?.()?.catch(()=>{})
    throw Error('response')
  }
  const reader=stream?.getReader()
  const stop=()=>{void reader?.cancel().catch(()=>{})}
  signal.addEventListener('abort',stop,{once:true})
  const chunks=[]
  let bytes=0
  try{
    while(reader){
      signal.throwIfAborted()
      const {done,value}=await reader.read().catch(error=>{
        if(model&&response.ok&&disconnected(error)&&temporaryBody(response,Buffer.concat(chunks,bytes).toString()))throw transient
        throw error
      })
      if(done)break
      bytes+=value.byteLength
      check(bytes<=bound)
      chunks.push(value)
    }
    signal.throwIfAborted()
    const data=Buffer.concat(chunks,bytes)
    let result
    try{result=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(data))}
    catch(error){
      if(model&&temporaryBody(response,data.toString()))throw transient
      throw error
    }
    if(outage){
      if(result?.model!==undefined)check(matchesModel(result.model,model))
      if(temporaryBody(response,JSON.stringify(result)))throw transient
      throw Error('response')
    }
    return result
  }finally{
    signal.removeEventListener('abort',stop)
    stop()
    reader?.releaseLock()
  }
}

export function openGateway({path=':memory:',limit=6,directOnly=false,groupOnly=false,group,allowVision=false,
  allowGrok=false,allowSol=false,allowGroupSol=false,credential=authorizedPacky,
  writer,writerCredential=authorizedWriter,grokCredential=readGrokKey,fetcher=nativeFetch}={}){
  check(Number.isSafeInteger(limit)&&limit>=0&&typeof fetcher==='function'&&typeof credential==='function')
  check(typeof groupOnly==='boolean'&&typeof directOnly==='boolean'&&!(groupOnly&&directOnly))
  // Only fully injected offline tests can omit the room on a group gateway.
  if(group!==undefined)check(groupOnly&&typeof group==='string'&&/^[1-9]\d{4,11}$/.test(group))
  else if(groupOnly)check(credential!==authorizedPacky&&fetcher!==nativeFetch)
  const scope=directOnly?'private':groupOnly?'group':undefined
  check(writer===undefined||(directOnly&&writer===privateWriter.id||groupOnly&&writer===groupWriter.id)&&
    typeof writerCredential==='function'&&(writerCredential!==authorizedWriter||fetcher===nativeFetch))
  check(credential!==authorizedWriter&&grokCredential!==authorizedWriter&&writerCredential!==authorizedPacky&&writerCredential!==readGrokKey)
  check(credential!==authorizedPacky||scope&&fetcher===nativeFetch)
  check(typeof allowGrok==='boolean'&&(!allowGrok||directOnly&&typeof grokCredential==='function'&&
    (grokCredential!==readGrokKey||fetcher===nativeFetch)))
  check(credential!==readGrokKey&&grokCredential!==authorizedPacky)
  check(typeof allowGroupSol==='boolean'&&(!allowGroupSol||groupOnly))
  check(typeof allowSol==='boolean'&&(!allowSol||directOnly))
  const book=ledger(path,Date.now,groupOnly?group??'':null)
  const life=new AbortController()
  let calls=0,preparing=0,cached,hubPrice
  const disabled=new Set()
  async function rates(model,signal){
    if(model===privateWriter.id)return qwenRates
    const quoteFor=model===groupWriter.id?deepseekRates:packyRates
    if(model===privateModel.id){
      if(!hubPrice||performance.now()-hubPrice.at>=300_000){
        const res=await fetcher(aiHubCatalog,{method:'GET',redirect:'error',credentials:'omit',signal})
        const rows=await receive(res,16*1024*1024,signal)
        const estimate=aiHubRates(rows?.data,model)
        hubPrice={at:performance.now(),estimate}
      }
      return hubPrice.estimate
    }
    if(!cached||performance.now()-cached.at>=300_000){
      const res=await fetcher(packyCatalog,{method:'GET',redirect:'error',credentials:'omit',signal})
      const rows=await receive(res,2*1024*1024,signal)
      const quote=quoteFor(rows,model)
      cached={at:performance.now(),rows}
      return quote
    }
    return quoteFor(cached.rows,model)
  }
  async function complete(request,signal,current=()=>true,transportState){
    if(life.signal.aborted||calls+preparing>=limit)throw Error('Gateway disabled')
    preparing++
    let held=false,retry=false,issue,provider='Packy',stage='prepare',active,budget=false
    const began=performance.now()
    try{
      const visual=allowVision===true&&request?.format==='responses'&&Array.isArray(request.body?.input)&&scope
      const packed=pack(request,visual,writer)
      const {chat,model,max}=packed
      let {bytes,raw}=packed
      const writing=!!writer&&model===writer
      const character=writing&&directOnly
      let quip=false
      const sol=model===solModel.id
      if(character)provider='Qwen'
      if(chat){
        provider='AIHubMix'
        check(directOnly&&allowGrok)
      }
      check(!disabled.has(provider))
      const content=scope&&!visual&&scopedPayload(raw,scope,false,allowGrok)
      if(character){
        solText(content)
        const body=JSON.parse(raw)
        quip=!!body.text.format.schema.properties.useQuip
        raw=characterRequest(body,content)
        bytes=Buffer.byteLength(raw)
        check(bytes<=16384)
      }
      if(sol){
        check(!visual&&(scope==='private'&&allowSol||scope==='group'&&allowGroupSol))
        if(directOnly)solText(content)
      }
      const timeout=chat?GROK_TIMEOUT_MS:directOnly?DIRECT_TIMEOUT_MS:20_000
      active=AbortSignal.any([life.signal,AbortSignal.timeout(timeout),...(signal?[signal]:[])])
      active.throwIfAborted()
      const estimate=await rates(model,active)
      const cap=estimate(bytes+256,max+(chat?grokReasoningHold:0))
      check(Number.isSafeInteger(cap)&&cap>0&&cap<=ceiling)
      active.throwIfAborted()
      check(current())
      // Choose the credential and URL together. Only the fixed AIHubMix
      // endpoint can receive a Grok key. Never consult the other keychain.
      const record=chat?null:await (writing?writerCredential:credential)(active,scope,model)
      const token=chat?await grokCredential(active):record.token
      const endpoint=chat?aiHubChat:character?qwenChat:parseRecord(record).baseURL+'/responses'
      check(typeof token==='string'&&/^[!-~]{10,4096}$/.test(token)&&!disabled.has(provider))
      active.throwIfAborted()
      // A concurrent stop or withdrawal may not own this AbortController.
      // Recheck the local grant after every asynchronous preparation step.
      check(current())
      const id=randomUUID()
      try{book.hold(id,null,cap)}
      catch(error){
        budget=['day','month','group'].includes(error.message)
        if(budget)recordOutcome('budget')
        if(directOnly&&!visual&&(error.message==='day'||error.message==='month'))issue='budget'
        throw error
      }
      held=true
      preparing--
      calls++
      const eligible=(directOnly||allowGroupSol)&&!visual&&!chat&&(writing||sol||model===dailyModel.id)
      const kind=writing?(character?'qwen':'deepseek'):visual?'vision':sol?'sol':chat?'grok':'astra'
      const posted=performance.now()
      measure('prepare',posted-began)
      stage='header'
      let response,result
      try{
        if(directOnly&&!visual){
          issue='service'
          if(chat&&transportState)transportState.submitted=true
        }
        // pending covers only fetch-to-headers, not preparation or body reads.
        if(eligible&&transportState)transportState.pending=true
        try{
          response=await fetcher(endpoint,{method:'POST',redirect:'error',credentials:'omit',signal:active,
            headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:raw})
        }catch(error){
          if(eligible&&disconnected(error))throw transient
          throw error
        }finally{
          if(eligible&&transportState)transportState.pending=false
        }
        const received=performance.now()
        measure(kind+'Headers',received-posted)
        stage='body'
        result=await receive(response,128*1024,active,eligible?model:undefined)
        measure(kind+'Body',performance.now()-received)
      }catch(error){
        if(issue==='service'&&(active.reason?.name==='TimeoutError'||error?.name==='TimeoutError'))issue='timeout'
        if(error===transient&&!active.aborted&&!disabled.has(provider)&&current())retry=true
        throw error
      }
      active.throwIfAborted()
      check(result&&typeof result==='object'&&!Array.isArray(result)&&!result.error)
      const usage=result.usage
      if(directOnly&&!visual)issue='usage'
      const n=chat||character?usage?.prompt_tokens:usage?.input_tokens
      const m=chat||character?usage?.completion_tokens:usage?.output_tokens
      // AIHubMix can report reasoning separately from completion_tokens.
      // Accept that convention only when all three amounts balance exactly.
      check(Number.isSafeInteger(n)&&n>0&&Number.isSafeInteger(m)&&m>=0)
      const hidden=chat?usage.completion_tokens_details?.reasoning_tokens:undefined
      if(hidden!=null)check(Number.isSafeInteger(hidden)&&hidden>=0)
      const apart=chat&&hidden>0&&usage.total_tokens===n+m+hidden
      const output=apart?m+hidden:m
      check(Number.isSafeInteger(n+output)&&(usage.total_tokens==null||usage.total_tokens===n+output))
      if(chat&&hidden>0)check(usage.total_tokens!=null&&hidden<=output)
      const amount=estimate(n,output)
      if(!Number.isSafeInteger(amount)||amount>cap){disabled.add(provider);throw Error('over cap')}
      book.settle(id,amount)
      if(chat)check(output-(hidden??0)<=max)
      if(directOnly&&!visual)issue='unusable'
      check(matchesModel(result.model,model))
      if(character){
        check(output<=max)
        result=characterResponse(result,quip)
      }else if(directOnly&&eligible&&explicitRefusal(result))refused.add(result)
      measure(kind+'Total',performance.now()-posted)
      return result
    }catch(cause){
      if(active?.reason?.name==='TimeoutError'||cause?.name==='TimeoutError')recordOutcome(stage+'Timeout')
      else if(held)recordOutcome(active?.aborted?'abandoned':'providerFailure')
      // Do not let error bodies, command output, arguments or keys escape.
      const error=Error(provider+' unavailable')
      if(budget)overBudget.add(error)
      if(retry)retryable.add(error)
      if(issue)issues.set(error,issue)
      throw error
    }finally{
      if(!held)preparing--
    }
  }
  const capable=feature=>!!writer&&fetcher===nativeFetch&&writerCredential===authorizedWriter&&
    !life.signal.aborted&&enabled(scope,group,feature)
  const tools=writer&&fetcher===nativeFetch?{capable,pressure:()=>pressure(book.usage()),
    lookup:(text,opts)=>lookup(text,{...opts,fetcher:nativeFetch,signal:AbortSignal.any([life.signal,opts.signal]),
      pressure:pressure(book.usage()),current:()=>opts.current()&&capable('search')})}:undefined
  return {writer,tools,complete,usage:()=>book.usage(),get calls(){return calls},close(){
    if(life.signal.aborted)return
    life.abort()
    cached=null
    hubPrice=null
    book.close()
  }}
}
