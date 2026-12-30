import test from 'node:test'
import assert from 'node:assert/strict'
import {createWorkshop,bindGroup} from '../../src/harness/runtime.mjs'
import {setImmediate as flush} from 'node:timers/promises'

const pick=()=>({kind:'game',theme:'moon',color:'blue'})
const work=()=>({html:'<script>game()</script>',script:'game()'})
function setup(t,extra={}){
  let now=0,started=0,checked=0
  const workshop=createWorkshop({runSandbox:async choice=>{
    started++
    assert.ok(Object.isFrozen(choice))
    assert.deepEqual(choice,pick())
    return work()
  },check:()=>{checked++;return work()},now:()=>now,...extra})
  t.after(workshop.close)
  return {...workshop,advance:ms=>{now+=ms},counts:()=>[started,checked]}
}

test('本地创建单次许可，只能执行已选模板；消息、复制凭据及猜测编号不能获得创作权限',async t=>{
  const f=setup(t)
  const choice=pick()
  const token=f.issue(choice)
  choice.theme='rain'
  for(const fake of [null,{},structuredClone(token),{owner:true},'owner',42,{role:'admin',token}]){
    await assert.rejects(f.build(fake),/denied/)
  }
  const run=f.build(token)
  await assert.rejects(f.build(token),/denied/)
  const result=await run
  assert.ok(Object.isFrozen(result))
  assert.deepEqual(result,{html:work().html})
  assert.deepEqual(f.counts(),[1,1])
  await assert.rejects(f.build(token),/denied/)
})

test('创作能力不接受自由输入、来源身份、任意代码、数组或额外属性，禁用时不降级',async t=>{
  const f=setup(t)
  for(const change of [{theme:'my theme'},{color:'red'},{kind:['game']},{kind:'code'},
    {origin:'G:10001'},{price:0},{script:'hello'},{owner:true},{text:'群聊'},{url:'https://example.invalid'}])
    assert.throws(()=>f.issue({...pick(),...change}),/choice/)
  for(const v of [null,[],new Date(),new Proxy(pick(),{get:assert.fail}),Object.create(pick()),Object.defineProperty(pick(),'secret',{value:1})])
    assert.throws(()=>f.issue(v),/choice/)
  assert.throws(()=>f.issue(Object.defineProperty(pick(),'theme',{get:assert.fail})),/choice/)
  assert.deepEqual(f.counts(),[0,0])
  assert.throws(()=>createWorkshop({check:work}),/unavailable/)
  const missing=setup(t,{runSandbox:async()=>{throw Error('internal file path')}})
  const token=missing.issue(pick())
  await assert.rejects(missing.build(token),/^Error: sandbox$/)
  assert.equal(missing.counts()[1],0)
  await assert.rejects(missing.build(token),/denied/)
})

test('过期、撤销、被中止、属于别的进程或沙箱产物不匹配都不允许发布',async t=>{
  const a=setup(t),b=setup(t)
  const expired=a.issue(pick())
  await assert.rejects(b.build(expired),/denied/)
  a.advance(60_000)
  await assert.rejects(a.build(expired),/denied/)
  const revoked=a.issue(pick())
  a.revoke(revoked)
  await assert.rejects(a.build(revoked),/denied/)
  for(const bad of [null,{...work(),html:'wrong'},{...work(),script:'wrong'},{...work(),route:'P:101'}]){
    const broken=setup(t,{runSandbox:async()=>bad})
    await assert.rejects(broken.build(broken.issue(pick())),/verification/)
  }
  for(const end of ['close','revoke','abort','expired']){
    const gate=Promise.withResolvers(),controller=new AbortController()
    let sig
    const f=setup(t,{signal:controller.signal,runSandbox:async(_,{signal})=>{sig=signal;return gate.promise}})
    const token=f.issue(pick())
    const result=f.build(token)
    await flush()
    assert.throws(()=>f.issue(pick()),/busy/)
    if(end==='close')f.close()
    if(end==='revoke')f.revoke(token)
    if(end==='abort')controller.abort()
    if(end==='expired')f.advance(60_000)
    else assert.equal(sig.aborted,true)
    gate.resolve(work())
    await assert.rejects(result,/denied/)
    assert.equal(f.counts()[1],0)
  }
})

test('群聊入口不把好友申请、私聊或跨群消息交给业务模块，关闭后无法复用',()=>{
  let accepted=0,closed=0
  const controller=new AbortController()
  const bridge=bindGroup({bot:'10001',group:'20002',signal:controller.signal,
    open:()=>({accept(){accepted++},snapshot:()=>({ready:true}),close(){closed++}})})
  const base={post_type:'message',message_type:'group',group_id:20002,self_id:10001}
  for(const patch of [{post_type:'request'},{message_type:'private'},{group_id:'10002'},{group_id:[20002]},
    {post_type:'notice',notice_type:'friend_recall'},{post_type:'message_sent'}]){
    bridge.accept({...base,...patch,get message(){assert.fail('不可读取消息')}})
  }
  assert.equal(accepted,0)
  bridge.accept(base)
  bridge.accept({post_type:'meta_event',meta_event_type:'heartbeat',self_id:10001})
  bridge.accept({...base,post_type:'notice',notice_type:'group_decrease'})
  assert.equal(accepted,3)
  controller.abort()
  assert.throws(bridge.snapshot)
  bridge.accept(base)
  bridge.close()
  assert.equal(accepted,3)
  assert.equal(closed,1)
})

test('群绑定的错误账号和失联信息即使夹在非群体帧中也会终止工作',()=>{
  for(const frame of [{post_type:'meta_event',meta_event_type:'heartbeat'}, {post_type:'notice',notice_type:'group_recall',group_id:20002}]){
    const c=new AbortController()
    const f=bindGroup({bot:'10001',group:'20002',signal:c.signal,open:()=>({accept:assert.fail,close(){}})})
    assert.throws(()=>f.accept(frame),/scope/)
  }
  for(const bad of [{self_id:12346},{self_id:[10001]},{},{status:{online:false}},{sub_type:'offline'}]){
    let closed=0
    const c=new AbortController()
    const f=bindGroup({bot:'10001',group:'20002',signal:c.signal,open:()=>({accept:assert.fail,close(){closed++}})})
    assert.throws(()=>f.accept({post_type:'message',message_type:'private',...bad}),/scope/)
    assert.throws(f.snapshot)
    assert.equal(closed,1)
  }
})
