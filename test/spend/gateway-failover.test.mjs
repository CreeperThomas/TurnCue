import test from 'node:test'
import assert from 'node:assert/strict'
import {openGateway,isRetryableModelFailure,isExplicitModelRefusal,privateFailure} from '../../src/spend/gateway.mjs'
import {packyRates} from '../../src/spend/packy.mjs'
import {schema} from '../../src/shadow/decision.mjs'
import {catalog,directory,key,models,grokKey,hubCatalog,hubPrices} from './packy-fixtures.mjs'

const [astra,grok,sol]=models
const shape={name:'turn',strict:true,schema}
function turn(model=sol,scope='private'){
  const input=JSON.stringify({scope,context:{},lines:[{text:'周末好',who:'群友1',self:false}]})
  const common={model,stream:false,store:false}
  if(model===grok)return {format:'chat',body:{...common,max_tokens:320,
    response_format:{type:'json_schema',json_schema:shape},
    messages:[{role:'system',content:'测试'},{role:'user',content:input}]}}
  return {format:'responses',body:{...common,input,instructions:'测试',reasoning:{effort:'low'},
    max_output_tokens:320,text:{format:{type:'json_schema',...shape}}}}
}
const response=(status,text='')=>new Response(text,{status})
const success={model:sol,usage:{input_tokens:10,output_tokens:2}}
const reset=()=>new TypeError('fetch failed',{cause:Object.assign(Error('private detail'),{code:'ECONNRESET'})})

function mock(t,post,options={}){
  const state={pending:false},trace=[]
  const gateway=openGateway({directOnly:true,allowSol:true,allowVision:true,allowGrok:true,
    grokCredential:async()=>grokKey,
    credential:async()=>{trace.push(['credential',state.pending]);return key},
    fetcher:async(url,init)=>{
      trace.push([init.method,state.pending])
      return url===directory?Response.json(catalog()):url===hubCatalog?Response.json(hubPrices()):post()
    },...options})
  t.after(()=>gateway.close())
  const run=(request=turn(),signal,current)=>gateway.complete(request,signal,current,state)
  return {gateway,run,trace,state}
}
async function failure(result,expected,provider='Packy'){
  let found
  await assert.rejects(result,error=>{
    assert.equal(error.message,provider+' unavailable')
    assert.deepEqual(Reflect.ownKeys(error).sort(),['message','stack'])
    assert.equal(isRetryableModelFailure(error),expected)
    assert.equal(isExplicitModelRefusal(error),false)
    found=error
    return true
  })
  return found
}

test('本人无图 Astra 和 Sol 仅把临时 POST 故障标在本地错误实例，单次预约不退不重投',async t=>{
  for(const model of [astra,sol]){
    for(const post of [
      ...[408,500,502,503,504].map(status=>()=>response(status,'upstream error')),
      ()=>response(503,null),()=>Response.json({error:{code:'rate_limit_exceeded'}},{status:429}),
      ()=>new Response(null,{status:429,headers:{'Retry-After':'3'}}),
      ()=>{throw reset()},()=>{throw new DOMException('timeout','TimeoutError')},
      ()=>new Response(new ReadableStream({start(c){c.error(reset())}})),
      ()=>response(200,null),()=>response(200),()=>response(200,'{"status":'),
    ]){
      const {gateway,run,trace,state}=mock(t,post)
      const error=await failure(run(turn(model)),true)
      assert.deepEqual(trace,[['GET',false],['credential',false],['POST',true]])
      assert.equal(state.pending,false)
      assert.equal(gateway.calls,1)
      assert.ok(gateway.usage().day>0)
      assert.equal(isRetryableModelFailure(Object.create(error)),false)
      assert.equal(isRetryableModelFailure(structuredClone(error)),false)
    }
  }
  for(const fake of [undefined,null,'Packy unavailable',{retryable:true,status:503},Object.assign(Error('Packy unavailable'),{code:'ECONNRESET'})])
    assert.equal(isRetryableModelFailure(fake),false)
})

test('响应头一到就结束 pending，读取流、成功结算和拒答均不能伪造临时失联',async t=>{
  let ready,finish
  const headers=new Promise(resolve=>{ready=resolve})
  const {run,state}=mock(t,()=>{
    const reply=new Response(new ReadableStream({start(c){finish=()=>{
      c.enqueue(new TextEncoder().encode(JSON.stringify({...success,refusal:true})))
      c.close()
    }}}))
    setImmediate(ready)
    return reply
  })
  const result=run()
  await headers
  assert.equal(state.pending,false)
  finish()
  const reply=await result
  assert.equal(reply.refusal,true)
  assert.equal(isRetryableModelFailure(reply),false)
  assert.equal(isExplicitModelRefusal(reply),true)
})

const refusalPart={type:'refusal',refusal:'不能提供'}
const refusalMessage={type:'message',role:'assistant',status:'completed',content:[refusalPart]}
const refused={...success,status:'completed',output:[{type:'reasoning'},refusalMessage]}

test('完成并结算的本人纯文字拒答只标注原响应，不把拒答当作失联或修改响应',async t=>{
  for(const model of [sol,astra])for(const body of [
    refused,{...refused,output:[],refusal:'不能提供'},
    {...refused,output:[{...refusalMessage,content:null,refusal:'不能提供'}]},
    {...refused,output:[{...refusalMessage,content:[{type:'output_text',text:'',refusal:true}]}]}
  ]){
    const expected={...body,model:model+'-test'}
    const {gateway,run}=mock(t,()=>Response.json(expected))
    const result=await run(turn(model))
    assert.deepEqual(result,expected)
    assert.equal(isExplicitModelRefusal(result),true)
    assert.equal(isRetryableModelFailure(result),false)
    for(const copy of [structuredClone(result),Object.create(result),expected])
      assert.equal(isExplicitModelRefusal(copy),false)
    assert.equal(gateway.calls,1)
    assert.equal(gateway.usage().day,packyRates(catalog(),model)(10,2)/1e6)
  }
})

test('正文、沉默、截断、过滤、角色错误、工具调用和混合输出均不能标记模型拒答',async t=>{
  const prose={type:'output_text',text:JSON.stringify({decision:'speak',draft:'这段我就不展开啦'})}
  for(const patch of [
    {status:'incomplete'},{status:'failed'},{incomplete_details:{reason:'content_filter'}},{finish_reason:'content_filter'},
    {output:[refusalMessage,refusalMessage]},{output:[refusalMessage,{type:'function_call'}]},
    {output:[{type:'reasoning',refusal:true}]},{output:[],refusal:' '},
    ...[{role:'user'},{status:'incomplete'},{finish_reason:'content_filter'},{tool_calls:[{}]},{function_call:{}},
      {content:[{type:'refusal',refusal:''}]},{content:[{type:'refusal',refusal:{}}]},
      {content:[prose]},{content:[prose,refusalPart]},{content:[prose],refusal:true},
      ...['skip','wait'].map(decision=>({content:[{type:'output_text',text:JSON.stringify({decision,draft:'拒答'})}]}))
    ].map(fields=>({output:[{...refusalMessage,...fields}]}))
  ]){
    const {run}=mock(t,()=>Response.json({...refused,...patch}))
    assert.equal(isExplicitModelRefusal(await run()),false)
  }
  for(const reply of [{...refused,model:astra},{...refused,usage:null},{...refused,error:{code:'content_filter'}}]){
    const {run}=mock(t,()=>Response.json(reply))
    await failure(run(),false)
  }
})

test('鉴权、内容、重定向、费用、用量和模型错误均不标记，即使上游包装为故障',async t=>{
  for(const post of [
    ...[302,400,401,403,404,409,422,429,451].map(status=>()=>response(status)),
    ()=>{throw new TypeError('fetch failed',{cause:Error('unexpected redirect')})},
    ()=>{throw Error('fetch failed')},()=>{throw new DOMException('stop','AbortError')},
    ()=>Object.defineProperty(response(503),'redirected',{value:true}),
    ()=>response(503,'a'.repeat(131073)),()=>response(200,'{"refusal":'),
    ()=>Response.json({error:{code:'insufficient_quota'}},{status:429,headers:{'Retry-After':'5'}}),
    ()=>Response.json({error:{code:'content_filter'}},{status:500}),
    ()=>Response.json({error:{code:'invalid_api_key'}},{status:503}),
    ()=>Response.json({model:astra},{status:503}),()=>Response.json(success,{status:503}),
    ()=>Response.json({error:{code:'rate_limit_exceeded',retryable:true,status:503}}),
    ()=>Response.json({model:sol}),()=>Response.json({...success,model:astra}),
    ()=>Response.json({...success,usage:{...success.usage,total_tokens:99}}),
    ()=>Response.json({...success,usage:{input_tokens:100000000,output_tokens:1}})
  ]){
    const {run,state}=mock(t,post)
    await failure(run(),false)
    assert.equal(state.pending,false)
  }
})

test('目录、报价、凭据、预算及授权阶段不能开启接力，撤回和关闭优先',async t=>{
  for(const options of [
    {fetcher:async()=>response(503)},{fetcher:async()=>{throw reset()}},
    {fetcher:async()=>Response.json(catalog({model_ratio:0}))},
    {fetcher:async()=>Response.json(catalog({model_ratio:1e9}))},
    {credential:async()=>{throw reset()}},{credential:async()=>null},{allowSol:false}
  ]){
    const {gateway,run,state}=mock(t,()=>response(503),options)
    await failure(run(),false)
    assert.equal(gateway.calls,0)
    assert.equal(state.pending,false)
  }
  for(const stop of ['abort','stale','close']){
    const ctrl=new AbortController()
    let fresh=true
    const {gateway,run,state}=mock(t,()=>{
      if(stop==='abort')ctrl.abort()
      if(stop==='stale')fresh=false
      if(stop==='close')gateway.close()
      throw reset()
    })
    await failure(run(turn(),ctrl.signal,()=>fresh),false)
    assert.equal(state.pending,false)
  }
})

test('上次脱敏异常不能通过凭据阶段重用，已预约满额后不再判为模型故障',async t=>{
  const request=turn()
  const bytes=Buffer.byteLength(JSON.stringify(request.body))+256
  const rates=catalog({cache_creation_ratio_5m:4_000_000/bytes/10})
  const {gateway,run,state}=mock(t,null,{fetcher:async url=>url===directory?Response.json(rates):response(502)})
  const first=await failure(run(request),true)
  const denied=mock(t,null,{credential:async()=>{throw first}})
  await failure(denied.run(),false)
  assert.equal(denied.gateway.calls,0)
  await failure(run(request),true)
  await failure(run(request),true)
  const spent=gateway.usage().day
  assert.ok(spent>12)
  await failure(run(request),false)
  assert.equal(gateway.calls,3)
  assert.equal(gateway.usage().day,spent)
  assert.equal(state.pending,false)
})

test('群、未限定来源、图片和 Grok 均不启用 pending 或接力',async t=>{
  const image=turn(astra)
  const jpg=Buffer.from([255,216,255,220,255,217]).toString('base64')
  image.body.input=[{role:'user',content:[{type:'input_text',text:image.body.input},
    {type:'input_image',detail:'low',image_url:'data:image/jpeg;base64,'+jpg}]}]
  const unbound={directOnly:false,allowSol:false,allowGrok:false}
  for(const [request,options] of [[turn(astra,'group'),{...unbound,groupOnly:true}],
    [turn(astra),unbound],[image,{}],[turn(grok),{}]]){
    const {run,trace,state}=mock(t,()=>response(503),options)
    await failure(run(request),false,request.body.model===grok?'AIHubMix':'Packy')
    assert.deepEqual(trace.at(-1),['POST',false])
    assert.equal(state.pending,false)
    const result={...refused,model:request.body.model}
    if(result.model===grok)result.usage={prompt_tokens:10,completion_tokens:2}
    const fromOtherScope=mock(t,()=>Response.json(result),options)
    assert.equal(isExplicitModelRefusal(await fromOtherScope.run(request)),false)
  }
})

test('群聊必须另行开启 Sol 文字备用；不授权群图、私聊、Grok 或拒答接力',async t=>{
  const options={directOnly:false,groupOnly:true,allowSol:false,allowGroupSol:true,allowGrok:false}
  assert.throws(()=>openGateway({directOnly:true,allowGroupSol:true}))
  assert.throws(()=>openGateway({groupOnly:true,allowGrok:true}))
  const denied=mock(t,()=>response(503),{...options,allowGroupSol:false})
  await failure(denied.run(turn(sol,'group')),false)
  assert.equal(denied.trace.length,0)
  const enabled=mock(t,()=>response(503),options)
  for(const m of [astra,sol]){
    const req=turn(m,'group')
    // Group authorship and speaker tags need not match the owner's Sol input.
    req.body.input=JSON.stringify({scope:'group',context:{regular:true},lines:[{text:'早上好',who:'群友3',at:true,self:false}]})
    await failure(enabled.run(req),true)
    assert.deepEqual(enabled.trace.at(-1),['POST',true])
    const ok=mock(t,()=>Response.json({...refused,model:m}),options)
    assert.equal(isExplicitModelRefusal(await ok.run(req)),false)
  }
  const image=turn(sol,'group')
  const caption=JSON.stringify({scope:'group',context:{},lines:[{who:'群友1',self:false,at:true,text:'看图'}]})
  image.body.input=[{role:'user',content:[{type:'input_text',text:caption},
    {type:'input_image',detail:'low',image_url:'data:image/jpeg;base64,/9j/3P/Z'}]}]
  await failure(enabled.run(image),false)
  await failure(enabled.run(turn(sol)),false)
  await failure(enabled.run(turn(grok)),false,'AIHubMix')
  assert.equal(enabled.gateway.calls,2)
  image.body.model=astra
  await failure(enabled.run(image),false)
  assert.deepEqual(enabled.trace.at(-1),['POST',false])
})

test('私聊服务明确拒绝请求时只报本机错误，不向另一服务重试',async t=>{
  for(const model of [astra,sol,grok]){
    for(const status of [401,403,503]){
      const {run,gateway}=mock(t,()=>Response.json({error:{code:'content_policy_violation'}},{status}))
      const e=await failure(run(turn(model)),false,model===grok?'AIHubMix':'Packy')
      assert.equal(privateFailure(e),'service')
      assert.equal(privateFailure(structuredClone(e)),undefined)
      assert.equal(gateway.calls,1)
    }
  }
})

test('模型响应头与正文分别计时，卡住的正文可以立即取消，不到另一模型重发',{timeout:2000},async t=>{
  const {metrics}=await import('../../src/core/metrics.mjs')
  const ctrl=new AbortController(),started=Promise.withResolvers()
  let cancelled=false
  const {run}=mock(t,()=>new Response(new ReadableStream({
    pull(){started.resolve()},
    cancel(){cancelled=true}
  })))
  const before=metrics().bodyTimeout??0
  const result=run(turn(),ctrl.signal)
  await started.promise
  await new Promise(resolve=>setImmediate(resolve))
  ctrl.abort(new DOMException('deadline','TimeoutError'))
  const error=await failure(result,false)
  assert.equal(privateFailure(error),'timeout')
  assert.equal(cancelled,true)
  assert.equal(metrics().bodyTimeout,before+1)
  assert.ok(metrics().solHeaders[0]>=1)
})

test('普通回复仅额外允许明确对话使用的两种严格格式',async t=>{
  const {answerSchema,answerQuipSchema}=await import('../../src/shadow/decision.mjs')
  const {run,gateway}=mock(t,()=>Response.json(success))
  const request=turn()
  for(const allowed of [answerSchema,answerQuipSchema]){
    request.body.text.format.schema=structuredClone(allowed)
    await run(request)
    request.body.text.format.schema.properties.decision.enum.push('sendAnyway')
    await failure(run(request),false)
  }
  assert.equal(gateway.calls,2)
})
