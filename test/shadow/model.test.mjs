import {test} from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import {localModel} from '../../src/shadow/model.mjs'

const line={who:'群友1',text:'大家觉得周末去哪里？',at:false,otherAt:false}
const valid={decision:'speak',draft:'找个能看晚霞的地方吧？'}
async function fixture(t,handler){
  const server=http.createServer(handler)
  await new Promise(r=>server.listen(0,'127.0.0.1',r))
  t.after(()=>{server.closeAllConnections();server.close()})
  return (turns=[line],signal=new AbortController().signal)=>localModel(turns,signal,server.address().port)
}
function reply(res,value){
  res.writeHead(200,{'Content-Type':'application/json'})
  res.end(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify(value)}}]}))
}
test('模型只收到最近八条化名文本，明确限制输出结构且没有工具或凭据',async t=>{
  const call=await fixture(t,async (req,res)=>{
    assert.equal(req.method,'POST')
    assert.equal(req.url,'/v1/chat/completions')
    assert.equal(req.headers.authorization,undefined)
    let raw=''
    for await(const chunk of req)raw+=chunk
    const body=JSON.parse(raw)
    assert.equal(body.tools,undefined)
    assert.equal(body.stream,false)
    assert.equal(body.cache_prompt,false)
    assert.equal(body.messages.length,13)
    assert.deepEqual(body.messages.slice(-8),Array(8).fill({role:'user',content:'群友1：'+line.text}))
    assert.doesNotMatch(raw,/HIDDEN|真实昵称/)
    reply(res,valid)
  })
  const result=await call([{...line,text:'HIDDEN'},...Array(8).fill({...line,token:'HIDDEN',name:'真实昵称'})])
  assert.deepEqual(result,valid)
})
test('模型选择沉默或等待时永不显示私有草稿',async t=>{
  for(const decision of ['wait','skip']){
    const call=await fixture(t,(_,res)=>reply(res,{...valid,decision}))
    assert.deepEqual(await call(),{decision,draft:''})
  }
})
test('拒绝路由、联系方式、内嵌命令、异常结构、重定向和过大响应，无第二次请求',async t=>{
  let calls=0
  for(const value of ['[G:12345]hi','[CQ:at,qq=all]','www.bad.invalid','abc@example.org','13800138000','<think>hidden','\u202e','', 'x'.repeat(181),{},'redirect','huge']){
    const call=await fixture(t,(req,res)=>{
      calls++
      if(value==='redirect'){res.writeHead(307,{Location:'/elsewhere'});res.end()}
      else if(value==='huge')res.end('x'.repeat(65537))
      else reply(res,{...valid,draft:value})
    })
    const before=calls
    await assert.rejects(call(),{message:'local model unavailable'})
    assert.equal(calls,before+1)
  }
})
test('会话中止立即关闭正在生成的请求',async t=>{
  const controller=new AbortController()
  const call=await fixture(t,()=>controller.abort())
  await assert.rejects(call([line],controller.signal),{message:'local model unavailable'})
})
