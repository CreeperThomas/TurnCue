import test from 'node:test'
import assert from 'node:assert/strict'
import {compose} from '../../src/shadow/compose.mjs'
import {openGateway} from '../../src/spend/gateway.mjs'

import {key,directory,responses,chat,models,catalog,grokKey,hubCatalog,hubPrices} from './packy-fixtures.mjs'
const lines=[{who:'群友1',text:'推理游戏再来一局？',at:true}]
const privateFlags={scope:'private',adult:true,verifiedAdult:true,privateOptIn:true}
const output=JSON.stringify({decision:'speak',draft:'猜猜我这次把线索藏哪了'})
const answers={
  [responses]:{model:models[0],status:'completed',output:[{type:'message',role:'assistant',content:[{type:'output_text',text:output}]}],
    usage:{input_tokens:123,output_tokens:18,total_tokens:141}},
  [chat]:{model:models[1],choices:[{finish_reason:'stop',message:{role:'assistant',content:output}}],
    usage:{prompt_tokens:123,completion_tokens:18,total_tokens:141}}
}
async function sample(opts={}){
  let captured
  await compose({lines,...opts,complete:async data=>{captured=data}})
  assert.ok(captured)
  return captured
}
function setup(t,{direct=false,rates=catalog(),hub=hubPrices(),answer=url=>Response.json(answers[url]),limit,credential}={}){
  const trace=[],keys=[]
  const gw=openGateway({limit,directOnly:direct,allowGrok:direct,
    grokCredential:async signal=>{keys.push(signal);return grokKey},
    credential:async signal=>{keys.push(signal);return credential?credential(signal):key},
    fetcher:async(url,opts)=>{
      trace.push({url,opts})
      if(url===directory)return Response.json(rates)
      if(url===hubCatalog)return Response.json(hub)
      return answer(url,opts)
    }})
  t.after(()=>gw.close())
  return {gw,trace,keys}
}

test('两种合成消息完整贯穿 compose 与网关，目录无鉴权，模型只用指定固定地址',async t=>{
  const {gw,trace,keys}=setup(t,{direct:true})
  for(const opts of [{scope:'private'},privateFlags]){
    assert.deepEqual(await compose({...opts,lines,complete:gw.complete}),JSON.parse(output))
  }
  assert.deepEqual(trace.map(x=>x.url),[directory,responses,hubCatalog,chat])
  assert.equal(Object.hasOwn(JSON.parse(trace[3].opts.body),'reasoning_effort'),false)
  for(const {opts} of trace.filter(r=>r.opts.method==='GET')){
    assert.equal(opts.headers,undefined)
    assert.equal(opts.body,undefined)
  }
  assert.equal(keys.length,2)
  assert.equal(gw.calls,2)
  for(const {opts} of trace){
    assert.equal(opts.credentials,'omit')
    assert.equal(opts.redirect,'error')
    assert.ok(opts.signal instanceof AbortSignal)
  }
  for(const {url,opts} of trace.filter(r=>r.opts.method==='POST')){
    assert.equal(opts.headers.Authorization,'Bearer '+(url===chat?grokKey:key.token))
    assert.equal(opts.method,'POST')
    assert.equal(JSON.parse(opts.body).store,false)
    assert.doesNotMatch(opts.body,/fake-(?:grok-)?credential/)
  }
})

test('拒绝伪造路由、模型、工具、未知参数和超限请求，拒绝时不读取凭据',async t=>{
  const {gw,trace,keys}=setup(t)
  const standard=await sample()
  const pm=await sample(privateFlags)
  const changes=[
    ...['low','high','none',true,{effort:'low'}].map(reasoning_effort=>({...pm,body:{...pm.body,reasoning_effort}})),
    {...standard,url:'http://example.invalid'}, {...standard,format:'chat'},
    {format:'chat',body:{...pm.body,messages:[...pm.body.messages,{role:'tool',content:'x'}]}},
    ...[{store:true},{model:models[1]},{stream:true},{tools:[]},{previous_response_id:'x'},
      {input:'字'.repeat(5500)},{text:{format:{type:'text'}}},{max_output_tokens:321},
      {reasoning:{effort:'low',tools:[]}}].map(extra=>({...standard,body:{...standard.body,...extra}}))
  ]
  for(const req of changes)await assert.rejects(gw.complete(req),/unavailable/)
  assert.equal(trace.length,0)
  assert.equal(keys.length,0)
  assert.equal(gw.calls,0)
})

test('报价按可用分组最高倍率与缓存写入价估算，超单次上限或价格不完整时不出站',async t=>{
  const req=await sample()
  for(const rates of [
    {data:[]},catalog({model_ratio:0}),catalog({completion_ratio:null}),
    catalog({cache_creation_ratio_5m:-1}),catalog({cache_creation_ratio_5m:1e6}),
    catalog({tiers:[{threshold:500,ratio:2}]}),catalog({completion_ratio:1e6}),
    {...catalog(),data:[...catalog().data,...catalog().data]}
  ]){
    const {gw,trace,keys}=setup(t,{rates})
    await assert.rejects(gw.complete(req),/unavailable/)
    assert.equal(gw.calls,0)
    assert.equal(keys.length,0)
    assert.deepEqual(trace.map(x=>x.url),[directory])
  }
})

test('没有 usage 保留预约，完整 usage 按估算结算，超过每日预算不再发送',async t=>{
  for(const [request,url] of [[await sample(),responses],[await sample(privateFlags),chat]]){
    const bytes=Buffer.byteLength(JSON.stringify(request.body))+256
    const rates=catalog({cache_creation_ratio_5m:4_000_000/bytes/(url===chat?5:40)})
    const options={direct:url===chat,rates,hub:hubPrices({cache_write:4_000_000/bytes/10})}
    const {gw}=setup(t,{...options,answer:()=>Response.json({...answers[url],usage:undefined})})
    await assert.rejects(gw.complete(request),/unavailable/)
    await assert.rejects(gw.complete(request),/unavailable/)
    await assert.rejects(gw.complete(request),/unavailable/)
    await assert.rejects(gw.complete(request),/unavailable/)
    assert.equal(gw.calls,3)
    const settled=setup(t,options).gw
    for(let i=0;i<6;i++)await settled.complete(request)
    await assert.rejects(settled.complete(request),/disabled/)
    assert.equal(settled.calls,6)
  }
})

test('错误、重定向、异常用量和过大响应均不重试、无凭据或响应正文泄露',async t=>{
  const req=await sample()
  for(const answer of [
    ()=>{throw Error('fake-credential')},()=>new Response('fake-credential',{status:403}),
    ()=>new Response('',{status:302,headers:{location:'https://example.invalid/'}}),
    ()=>new Response('invalid'),()=>Response.json({error:{message:'fake-credential'}}),
    ()=>Response.json({content:'a'.repeat(131073)}),
    ()=>new Response('{}',{headers:{'content-length':'900000'}}),
    ()=>Response.json({usage:{input_tokens:1_000_000,output_tokens:1}})
  ]){
    const {gw,trace}=setup(t,{answer})
    await assert.rejects(gw.complete(req),{message:'Packy unavailable'})
    assert.equal(gw.calls,1)
    assert.equal(trace.length,2)
  }
  const {gw,trace}=setup(t,{credential:()=>{throw Error('fake-credential')}})
  await assert.rejects(gw.complete(req),{message:'Packy unavailable'})
  assert.equal(trace.length,1)
  assert.equal(gw.calls,0)
})

test('取消、并发请求上限、已关闭网关与异步阶段修改输入',async t=>{
  const req=await sample()
  const {gw,trace}=setup(t,{limit:1})
  await assert.rejects(gw.complete(req,AbortSignal.abort()))
  assert.equal(trace.length,0)
  const first=gw.complete(req)
  await assert.rejects(gw.complete(req),/disabled/)
  req.body.model='unknown'
  req.body.tools=['unexpected']
  await first
  assert.equal(JSON.parse(trace[1].opts.body).model,models[0])
  assert.equal(JSON.parse(trace[1].opts.body).tools,undefined)
  gw.close()
  gw.close()
  await assert.rejects(gw.complete(req),/disabled/)
  assert.equal(gw.calls,1)
})

test('私聊专用网关的 Astra 请求允许 30 秒，拒绝群聊和其他模型',async t=>{
  const deadlines=[]
  const timeout=AbortSignal.timeout.bind(AbortSignal)
  t.mock.method(AbortSignal,'timeout',ms=>{deadlines.push(ms);return timeout(ms)})
  const gw=openGateway({directOnly:true,credential:async()=>key,fetcher:async url=>
    Response.json(url===directory?catalog():answers[url])})
  t.after(()=>gw.close())
  await gw.complete(await sample({scope:'private'}))
  assert.equal(deadlines[0],30000)
  await assert.rejects(gw.complete(await sample()))
  await assert.rejects(gw.complete(await sample(privateFlags)))
  assert.equal(gw.calls,1)
})

test('本人专用入口分别授权视觉与 Grok，拒绝外链、历史和隐藏标签，账本可查',async t=>{
  const gw=openGateway({directOnly:true,allowVision:true,allowGrok:true,credential:async()=>key,
    grokCredential:async()=>grokKey,
    fetcher:async url=>Response.json(url===directory?catalog():url===hubCatalog?hubPrices():answers[url])})
  t.after(()=>gw.close())
  const req=await sample({scope:'private'})
  const picture={type:'input_image',detail:'low',image_url:'data:image/jpeg;base64,'+Buffer.from([255,216,255,220,255,217]).toString('base64')}
  const content=[{type:'input_text',text:req.body.input},picture]
  req.body.input=[{role:'user',content}]
  await gw.complete(req)
  assert.ok(gw.usage().day>0)
  assert.ok(gw.usage().month>=gw.usage().day)
  picture.image_url='https://invalid.test/qq.png'
  await assert.rejects(gw.complete(req))
  const personal=await sample(privateFlags)
  await gw.complete(personal)
  const value=JSON.parse(personal.body.messages[1].content)
  value.context={memories:['不要给第二个模型']}
  personal.body.messages[1].content=JSON.stringify(value)
  await assert.rejects(gw.complete(personal))
  assert.equal(gw.calls,2)
})

test('熟人吐槽只给 Astra 本轮多一个布尔选项，不增加调用，不能指定正文或目标',async t=>{
  const reply=structuredClone(answers[responses])
  const chosen={...JSON.parse(output),useQuip:true}
  reply.output[0].content[0].text=JSON.stringify(chosen)
  const {gw,trace}=setup(t,{answer:()=>Response.json(reply)})
  const opts={engagement:'direct',quip:true,context:{regular:true,familiarity:.8},
    lines:[{who:'群友1',text:'我把闹钟调到下班时间，这样每天一睁眼就下班了',ms:5000,at:true}]}
  assert.deepEqual(await compose({...opts,complete:gw.complete}),chosen)
  assert.equal(gw.calls,1)
  const body=JSON.parse(trace.at(-1).opts.body)
  assert.deepEqual(body.text.format.schema.required,['decision','draft','useQuip'])
  assert.doesNotMatch(body.instructions,/我自认为是一个相当优秀/)
  body.text.format.schema.properties.useQuip.type='string'
  await assert.rejects(gw.complete({format:'responses',body}))
  assert.equal(gw.calls,1)
  for(const options of [privateFlags,{engagement:'join'},{engagement:'direct',context:{banter:'off'}}]){
    const packet=await sample({...options,lines:opts.lines,quip:true})
    assert.doesNotMatch(JSON.stringify(packet),/useQuip/)
  }
})

test('给出非法台词标志、回显开关、试图复读或选择沉默时均不外发',async()=>{
  const answer=structuredClone(answers[responses])
  const complete=async()=>answer
  for(const [offer,row] of [[true,{useQuip:'true'}],[false,{useQuip:true}],[true,{draft:'useQuip = true'}],
    [true,{decision:'wait',draft:'',useQuip:true}],[false,{draft:'冒昧地问一句，你是基于哪种元素进行思考的？😅'}]]){
    answer.output[0].content[0].text=JSON.stringify({...JSON.parse(output),...row})
    const result=await compose({scope:'private',bound:true,lines,quip:offer,complete})
    assert.notEqual(result.decision,'speak')
    assert.equal(result.useQuip,undefined)
  }
})

test('Grok 4.6 将推理计入总输出，按实际量结算且不放大可见回复上限',async t=>{
  const req=await sample(privateFlags)
  const {gw,trace}=setup(t,{direct:true,answer:()=>Response.json({...answers[chat],usage:{
    prompt_tokens:403,completion_tokens:3393,total_tokens:3796,
    completion_tokens_details:{reasoning_tokens:3336}
  }})})
  await gw.complete(req)
  assert.equal(gw.usage().day,(403*5+3393*15)/1e6)
  assert.equal(JSON.parse(trace[1].opts.body).max_tokens,320)
  for(const hidden of [undefined,5000,3000,-1,3336.2]){
    const {gw}=setup(t,{direct:true,answer:()=>Response.json({...answers[chat],usage:{
      prompt_tokens:403,completion_tokens:3393,total_tokens:3796,
      completion_tokens_details:{reasoning_tokens:hidden}
    }})})
    await assert.rejects(gw.complete(req),/AIHubMix unavailable/)
    assert.equal(gw.calls,1)
  }
})

test('两种凭据、价格缓存、账单及报价异常分开处理，Grok 不读取 Packy',async t=>{
  const pm=await sample(privateFlags),normal=await sample({scope:'private'})
  const seen=[]
  const gw=openGateway({directOnly:true,allowGrok:true,
    credential:async()=>{seen.push('packy');return key},
    grokCredential:async()=>{seen.push('hub');return grokKey},
    fetcher:async(url,opts)=>{
      seen.push(url)
      if(url===hubCatalog)return Response.json(hubPrices({input:2,output:6,tiers:[{input:3,output:8,cache_write:4}]}))
      if(url===directory)return Response.json(catalog())
      assert.equal(opts.headers.Authorization,'Bearer '+(url===chat?grokKey:key.token))
      return Response.json(answers[url])
    }})
  t.after(()=>gw.close())
  await gw.complete(pm)
  assert.deepEqual(seen,[hubCatalog,'hub',chat])
  assert.equal(gw.usage().day,Math.ceil((123*4+18*8)*10)/1e6)
  await gw.complete(normal)
  await gw.complete(pm)
  await gw.complete(normal)
  assert.deepEqual(seen,[hubCatalog,'hub',chat,directory,'packy',responses,'hub',chat,'packy',responses])
  for(const broken of [responses,chat]){
    const {gw,trace}=setup(t,{direct:true,answer:url=>Response.json(url!==broken?answers[url]:
      {...answers[url],usage:{prompt_tokens:1e8,completion_tokens:1,input_tokens:1e8,output_tokens:1}})})
    const bad=broken===chat?pm:normal,good=broken===chat?normal:pm
    await assert.rejects(gw.complete(bad))
    await assert.rejects(gw.complete(bad))
    await gw.complete(good)
    assert.equal(gw.calls,2)
    assert.equal(trace.filter(x=>x.url===broken).length,1)
  }
})

test('模拟网络无法读取生产密钥，Grok 必须单独授权，不接受历史、隐藏字段和跨服务代理',async t=>{
  const fetcher=async()=>{throw Error('no I/O')}
  assert.throws(()=>openGateway({directOnly:true,allowGrok:true,credential:async()=>key,fetcher}))
  assert.throws(()=>openGateway({directOnly:true,allowGrok:true,grokCredential:async()=>grokKey,fetcher}))
  const req=await sample(privateFlags)
  const unbound=setup(t)
  await assert.rejects(unbound.gw.complete(req),/AIHubMix unavailable/)
  assert.equal(unbound.trace.length,0)
  const f=setup(t,{direct:true})
  for(const invalid of [{who:'群友2'},{text:'测'.repeat(181)},{caption:'隐藏信息'},{self:true},{media:true}]){
    const packet=structuredClone(req)
    const body=JSON.parse(packet.body.messages[1].content)
    Object.assign(body.lines[0],invalid)
    packet.body.messages[1].content=JSON.stringify(body)
    await assert.rejects(f.gw.complete(packet),/AIHubMix unavailable/)
  }
  assert.equal(f.trace.length,0)
  const denied=openGateway({directOnly:true,allowGrok:true,credential:async()=>key,
    grokCredential:async()=>key,fetcher:async url=>url===hubCatalog?Response.json(hubPrices()):fetcher()})
  t.after(()=>denied.close())
  await assert.rejects(denied.complete(req),/AIHubMix unavailable/)
  assert.equal(denied.calls,0)
})

test('Grok 报价无效、超单次上限或目录缺失时不读取密钥，不尝试 Packy',async t=>{
  const pm=await sample(privateFlags)
  for(const hub of [catalog(),{data:[]},hubPrices({input:-1}),hubPrices({output:0}),
    hubPrices({input:2,output:1000}),hubPrices({tiers:[{input:2,output:null}]}),
    {data:[...hubPrices().data,...hubPrices().data]}]){
    const {gw,trace,keys}=setup(t,{direct:true,hub})
    await assert.rejects(gw.complete(pm),{message:'AIHubMix unavailable'})
    assert.deepEqual(trace.map(r=>r.url),[hubCatalog])
    assert.equal(keys.length,0)
    assert.equal(gw.calls,0)
  }
})

test('AIHubMix 单列推理时按总量核对并计入输出，账单差额和超长正文不能放行',async t=>{
  const request=await sample(privateFlags)
  const usage={prompt_tokens:1484,completion_tokens:33,total_tokens:2178,completion_tokens_details:{reasoning_tokens:661}}
  const make=u=>setup(t,{direct:true,answer:()=>Response.json({...answers[chat],usage:u})}).gw
  const gw=make(usage)
  await gw.complete(request)
  assert.equal(gw.usage().day,(1484*5+(33+661)*15)/1e6)
  for(const change of [{total_tokens:2177},{total_tokens:2179},{completion_tokens_details:{}},
    {completion_tokens:321,total_tokens:2466},{completion_tokens_details:{reasoning_tokens:'661'}},
    {completion_tokens_details:{reasoning_tokens:-1},total_tokens:1516}]){
    await assert.rejects(make({...usage,...change}).complete(request),/AIHubMix unavailable/)
  }
})
