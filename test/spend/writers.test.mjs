import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {draftFor} from '../../src/private/dialogue.mjs'
import {decodeDraft} from '../../src/shadow/decision.mjs'
import {privateWriter,groupWriter,solModel} from '../../src/core/models.mjs'
import {firstTextAttempt,handoff,solTakeover} from '../../src/spend/failover.mjs'
import {openGateway} from '../../src/spend/gateway.mjs'
import {writerPin,verifyWriter,installedWriter,qwenChat,qwenKey,qwenURL,deepseekRates} from '../../src/spend/writers.mjs'
import {key,directory,catalog,responses} from './packy-fixtures.mjs'

const writer=privateWriter.id
const rows=['哪顶帽子好看？','蓝色呀','改成橙色怎么样？','我想听你的理由'].map((text,i)=>({text,self:i===1,ms:i*1000}))
const draft=complete=>draftFor(rows,{introduced:true,memory:true,memories:['对方喜欢蓝色']},complete,
  new AbortController().signal,{bound:true,writer})
const qkey={token:'test-character-secret',baseURL:qwenURL}
const response=(text,extra={})=>Response.json({model:writer,usage:{prompt_tokens:100,completion_tokens:20,total_tokens:120},
  choices:[{finish_reason:'stop',message:{role:'assistant',content:text,...extra}}]})
function setup(t,fetcher,params={}){
  const gw=openGateway({directOnly:true,writer,allowSol:true,credential:async()=>key,
    writerCredential:async()=>qkey,fetcher,...params})
  t.after(()=>gw.close())
  return gw
}

test('Qwen 接收经过筛选的本人文字和真实说话顺序，合并补充，预算按人民币结算',async t=>{
  let body,target,auth
  const gw=setup(t,(url,opt)=>{
    target=url;body=JSON.parse(opt.body);auth=opt.headers.Authorization
    return response('橙色更醒目，拍照也好看')
  })
  const result=await draft(gw.complete)
  assert.equal(result.decision,'speak')
  assert.equal(target,qwenChat)
  assert.equal(auth,'Bearer '+qkey.token)
  assert.equal(body.model,writer)
  assert.equal(body.response_format,undefined)
  assert.equal(body.store,false)
  assert.deepEqual(body.messages.map(m=>m.role),['system','user','assistant','user'])
  assert.doesNotMatch(body.messages[0].content,/对方喜欢蓝色|\b(?:decision|speak|wait|skip)\b/)
  assert.match(body.messages[1].content,/对方喜欢蓝色/)
  assert.equal(body.messages.at(-1).content,'改成橙色怎么样？\n我想听你的理由')
  assert.equal(gw.usage().day,.00012)
})

test('角色文本不能代替本地决策，不能输出控制信息或工具',async t=>{
  for(const value of ['skip','{"decision":"skip"}','/shadow','密钥是秘密','我来选']){
    const gw=setup(t,()=>response(value,value==='我来选'?{tool_calls:[{}]}:{}))
    assert.equal((await draft(gw.complete)).decision,'skip')
  }
  assert.throws(()=>decodeDraft('{"draft":"好的","decision":"speak"}',180,false))
  assert.throws(()=>decodeDraft('{"draft":"好的","useQuip":true}',180,false))
})

test('千问绑定不跨群、不接媒体或其他角色，撤销发生在取凭据期间也不发包',async t=>{
  let req,live=true,posts=0
  await draft(async packet=>{req=packet})
  const gw=setup(t,()=>{posts++},{writerCredential:async()=>{live=false;return qkey}})
  for(const change of [x=>x.scope='group',x=>x.context.visualNote='照片',x=>x.lines[0].who='群友2']){
    const value=JSON.parse(req.body.input)
    change(value)
    await assert.rejects(gw.complete({...req,body:{...req.body,input:JSON.stringify(value)}}))
    assert.equal(live,true)
  }
  await assert.rejects(gw.complete(req,undefined,()=>live))
  assert.equal(live,false)
  assert.equal(posts,0)
  assert.equal(gw.usage().day,0)
  assert.throws(()=>openGateway({groupOnly:true,group:'72101',writer}))
  assert.throws(()=>openGateway({directOnly:true,writer:groupWriter.id}))
  assert.throws(()=>openGateway({directOnly:true,writer,credential:async()=>key,fetcher:async()=>{}}))
})

test('临时故障只用 Sol 接一次，双方凭据不混用，备用仅返回草稿',async t=>{
  const posts=[]
  const gw=setup(t,(url,opt)=>{
    if(url===directory)return Response.json(catalog())
    posts.push([url,opt.headers.Authorization])
    if(url===qwenChat)return new Response('busy',{status:503})
    const body=JSON.parse(opt.body)
    assert.equal(body.model,solModel.id)
    assert.deepEqual(body.text.format.schema.required,['draft'])
    return Response.json({model:solModel.id,usage:{input_tokens:10,output_tokens:8},
      status:'completed',output:[{type:'message',role:'assistant',content:[{type:'output_text',text:'{"draft":"橙色很精神"}'}]}]})
  })
  const result=await draft(async(req,signal)=>{
    if(await firstTextAttempt(gw,req,signal,()=>true,1000)===handoff)return gw.complete(solTakeover(req),signal)
  })
  assert.deepEqual(posts,[[qwenChat,'Bearer '+qkey.token],[responses,'Bearer '+key.token]])
  assert.equal(result.draft,'橙色很精神')
})

test('更换绑定、密钥、接口后原授权失效，千问地址不可重定向',t=>{
  const root=mkdtempSync(join(tmpdir(),'writer-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const put=(name,value)=>writeFileSync(join(root,name),value,{mode:0o600})
  put('direct-scope','a'.repeat(64))
  put('writer-direct.json',JSON.stringify(writerPin('private',qkey,root)))
  assert.equal(installedWriter('private',root),writer)
  verifyWriter('private',qkey,root)
  for(const change of [{token:'changed'},{baseURL:'https://fake.invalid'}])
    assert.throws(()=>verifyWriter('private',{...qkey,...change},root))
  put('direct-scope','b'.repeat(64))
  assert.throws(()=>verifyWriter('private',qkey,root))
  put('secrets.env','AIO_QWEN_BASE_URL=https://fake.invalid\nAIO_QWEN_API_KEY=fake-credential')
  assert.throws(()=>qwenKey(root))
})
test('DeepSeek 按最高组别和峰时价格估算，未知组别拒绝',()=>{
  const id=groupWriter.id
  const data={success:true,peak_active:{[id]:2},model_group_ratio:{'deepseek-sale':{[id]:.4},'deepseek-officially':{[id]:.8}},
    data:[{model_name:id,quota_type:0,price_currency:'CNY',model_ratio:.5,completion_ratio:4,
      supported_endpoint_types:['openai-response'],enable_groups:['deepseek-sale','deepseek-officially']}]}
  assert.equal(deepseekRates(data)(100,10),224)
  data.data[0].enable_groups.push('unknown')
  assert.throws(()=>deepseekRates(data))
})
