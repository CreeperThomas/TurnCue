import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,writeFileSync,chmodSync,rmSync,symlinkSync,unlinkSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {createHmac} from 'node:crypto'
import {join} from 'node:path'
import {pinFor,checkPin,parseRecord,packyRates,packyCatalog,qqGrants,checkRoute} from '../../src/spend/packy.mjs'
import {openGateway} from '../../src/spend/gateway.mjs'
import {draftFor} from '../../src/private/dialogue.mjs'

const sol='gpt-6.2-sol'
const baseURL='https://packy.invalid:8443/v1'
const fake={id:'aaaaaaaa-0000-0000-0000-bbbbbbbbbbbb',token:'fake-key-no-access',baseURL}
const quote=()=>({success:true,group_ratio:{'azure-officially':5,codex:.5},peak_active:{},data:[{
  model_name:sol,model_ratio:1,completion_ratio:5,price_currency:'USD',quota_type:0,
  enable_groups:['azure-officially','codex'],supported_endpoint_types:['openai-response']}]})
async function turn(){
  let req
  await draftFor([{self:false,text:'小猫叫什么名字好呢',ms:1}],{introduced:true,memory:true,memories:['对方喜欢画画']},
    async r=>{req=r},undefined,{bound:true})
  req.body.model=sol
  return req
}
const success={model:sol,status:'completed',usage:{input_tokens:120,output_tokens:30,total_tokens:150}}
function harness(t,options={},respond=()=>Response.json(success)){
  const trace=[],keys=[]
  const gw=openGateway({directOnly:true,allowSol:true,credential:async()=>{keys.push('packy');return fake},
    fetcher:async(url,opts)=>{
      trace.push({url,opts})
      if(url===packyCatalog)return Response.json(quote())
      return respond(url,opts)
    },...options})
  t.after(()=>gw.close())
  return {gw,trace,keys}
}

test('Sol 只从本地凭据取地址和令牌，目录不带密钥，按用量结算且不重复查价',async t=>{
  const {gw,trace,keys}=harness(t)
  const req=await turn()
  await gw.complete(req)
  await gw.complete(req)
  assert.deepEqual(keys,['packy','packy'])
  assert.deepEqual(trace.map(x=>x.url),[packyCatalog,baseURL+'/responses',baseURL+'/responses'])
  assert.equal(trace[0].opts.headers,undefined)
  for(const {opts} of trace.slice(1)){
    assert.equal(opts.redirect,'error')
    assert.equal(opts.headers.Authorization,'Bearer '+fake.token)
    assert.equal(opts.body,JSON.stringify(req.body))
    assert.ok(!opts.body.includes(fake.token))
  }
  assert.equal(gw.usage().day,.006)
})
test('未授权群聊、媒体摘要、伪造 URL 或账号字段不触发 Packy',async t=>{
  const req=await turn()
  for(const params of [{allowSol:false},{directOnly:false,allowSol:false,groupOnly:true}]){
    const {gw,keys,trace}=harness(t,params)
    await assert.rejects(gw.complete(req))
    assert.deepEqual([keys.length,trace.length],[0,0])
  }
  assert.throws(()=>openGateway({allowSol:true,groupOnly:true}))
  assert.throws(()=>openGateway({allowSol:true,directOnly:true,fetcher:async()=>{}}))
  const {gw,keys,trace}=harness(t)
  for(const change of [
    x=>x.context.visualNote='隐去',x=>x.lines[0].id='a',x=>x.scope='group',
    x=>x.lines[0].who='初华',x=>x.baseURL='https://example.org'
  ]){
    const input=JSON.parse(req.body.input)
    change(input)
    await assert.rejects(gw.complete({...req,body:{...req.body,input:JSON.stringify(input)}}))
  }
  await assert.rejects(gw.complete({...req,body:{...req.body,input:[]}}))
  assert.deepEqual([keys.length,trace.length],[0,0])
})
test('单次错误不重发、不切换线路、不回显，模型不符或缺用量不放行',async t=>{
  for(const respond of [
    ()=>Response.redirect('https://other.invalid'),
    ()=>{throw Error(fake.token)},
    ()=>Response.json({...success,usage:undefined}),
    ()=>Response.json({...success,model:'other'})
  ]){
    const {gw,keys,trace}=harness(t,{},respond)
    await assert.rejects(gw.complete(await turn()),{message:'Packy unavailable'})
    assert.equal(trace.length,2)
    assert.deepEqual(keys,['packy'])
    assert.ok(gw.usage().day>0)
  }
  let active=true
  const {gw,trace}=harness(t,{credential:async()=>{active=false;return fake}})
  await assert.rejects(gw.complete(await turn(),undefined,()=>active))
  assert.deepEqual(trace.map(x=>x.url),[packyCatalog])
  assert.equal(gw.usage().day,0)
})
test('新密钥、换地址、重绑、宽权限、符号链接均不能继承验收',t=>{
  const root=mkdtempSync(join(tmpdir(),'chuhua-test-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const scope=join(root,'direct-scope'),pin=join(root,'packy-sol.json')
  writeFileSync(scope,'1'.repeat(64),{mode:0o600})
  const data=JSON.stringify(pinFor(fake,root))
  assert.ok(!data.includes(fake.token)&&!data.includes(baseURL))
  writeFileSync(pin,data,{mode:0o600})
  checkPin(fake,root)
  assert.throws(()=>checkPin({...fake,baseURL:'https://elsewhere.invalid/v1'},root))
  assert.throws(()=>checkPin({...fake,token:fake.token+'new'},root))
  writeFileSync(scope,'2'.repeat(64))
  assert.throws(()=>checkPin(fake,root))
  writeFileSync(scope,'1'.repeat(64))
  chmodSync(pin,0o644)
  assert.throws(()=>checkPin(fake,root))
  unlinkSync(pin)
  symlinkSync(scope,pin)
  assert.throws(()=>checkPin(fake,root))
})
test('拒绝地址内的密钥、参数、片段、明文外网和异常价格',()=>{
  for(const url of ['https://a:b@foo/v1','http://foo/v1','https://foo/v1?x','https://foo/v1#',
    'https://foo:65536/v1','https://foo/secret/v1','https://foo/v1/../v1']){
    assert.throws(()=>parseRecord({...fake,baseURL:url}))
  }
  for(const change of [
    p=>p.data[0].completion_ratio=0,p=>p.group_ratio.codex=undefined,p=>p.peak_active[sol]=2,
    p=>p.data[0].tiers=[{threshold:50}],p=>p.data[0].enable_groups=['unknown']
  ]){
    const q=quote();change(q)
    assert.throws(()=>packyRates(q,sol))
  }
})

import {catalog,models} from './packy-fixtures.mjs'
const [astra,grok]=models
test('Packy 的群聊、本人私聊分别授权 Astra 与 Sol，旧授权不能扩大模型范围',t=>{
  const root=mkdtempSync(join(tmpdir(),'chuhua-grants-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const write=(file,content)=>writeFileSync(join(root,file),content,{mode:0o600})
  const auth=(scope,model,record=fake)=>checkRoute(record,scope,model,root)
  const direct='a'.repeat(64),group='b'.repeat(64)
  write('direct-scope',direct)
  write('test-scope',group)
  const pin=JSON.stringify(pinFor(fake,root))
  write('packy-sol.json',pin)
  for(const scope of ['private','group'])for(const model of models)assert.throws(()=>auth(scope,model))

  const legacy=(scope,binding,ids)=>createHmac('sha256',fake.token)
    .update(JSON.stringify(['packy-qq-v1',scope,binding,ids,fake.id,baseURL])).digest('hex')
  write('packy-qq.json',JSON.stringify({group:legacy('group',group,[astra]),private:legacy('private',direct,[astra,grok,sol])}))
  for(const scope of ['private','group'])for(const model of models)assert.throws(()=>auth(scope,model))

  const pins=qqGrants(fake,root)
  assert.ok(!JSON.stringify(pins).includes(fake.token))
  assert.notEqual(pins.group,pins.private)
  write('packy-qq.json',JSON.stringify(pins))
  for(const scope of ['group','private']){
    for(const id of [astra,sol]){
      auth(scope,id)
      assert.throws(()=>auth(scope,id,{...fake,baseURL:'https://other.invalid/v1'}))
      assert.throws(()=>auth(scope,id,{...fake,token:'replacement'}))
    }
    for(const id of [grok,'unlisted'])assert.throws(()=>auth(scope,id))
  }
  assert.throws(()=>auth('other',sol))
  unlinkSync(join(root,'packy-sol.json'))
  assert.throws(()=>auth('private',sol))
  auth('private',astra)
  for(const id of [astra,sol])auth('group',id)
  write('packy-sol.json',pin)
  write('test-scope','c'.repeat(64))
  for(const id of [astra,sol]){
    assert.throws(()=>auth('group',id))
    auth('private',id)
  }
  write('test-scope',group)
  unlinkSync(join(root,'direct-scope'))
  for(const id of [astra,sol]){
    auth('group',id)
    assert.throws(()=>auth('private',id))
  }
  write('direct-scope',direct)
  write('packy-qq.json',JSON.stringify({group:pins.private,private:pins.group}))
  for(const scope of ['private','group'])for(const id of [astra,sol])assert.throws(()=>auth(scope,id))
  assert.throws(()=>openGateway({}))
})
test('Packy 按 Astra 和 Sol 的较高分组及缓存写入估算，即使目录有 Grok 也拒绝报价',()=>{
  const prices=catalog()
  assert.deepEqual([astra,sol].map(id=>packyRates(prices,id)(1000,100)),[70000,17500])
  assert.throws(()=>packyRates(prices,grok))
  prices.data.find(row=>row.model_name===astra).enable_groups=['grok-sale']
  assert.throws(()=>packyRates(prices,astra))
  prices.peak_active[sol]=2
  assert.throws(()=>packyRates(prices,sol))
})
