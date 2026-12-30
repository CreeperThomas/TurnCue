import test from 'node:test'
import assert from 'node:assert/strict'
import {setImmediate as flush} from 'node:timers/promises'
import {workbench} from '../../src/harness/workbench.mjs'

function desk(t,extra={}){
  let now=1_700_000_000_000
  const work=()=>({html:'<script>game()</script>',script:'game()'})
  const clock={now:()=>now,sleep:async ms=>{now+=ms}}
  const app=workbench({runSandbox:async()=>work(),check:work,clock,...extra})
  t.after(app.close)
  const contact=(action,peer='a')=>app.dispatch({action,peer})
  const say=(text,peer='a')=>app.dispatch({action:'say',peer,text})
  return {app,contact,say,now:clock.now}
}
const pick={kind:'game',color:'blue',theme:'moon'}

test('工作室只允许两个虚构联系人和固定创作，额外账号、路由、工具和文件名均不越界',async t=>{
  const {app,contact}=desk(t)
  for(const req of [null,0,{},[],{action:'approve',peer:'10001'},{action:'approve',peer:['a']},
    {action:'approve',peer:'a',origin:'P:12345'},{action:'approve',peer:'a',owner:true},
    {action:'friend',peer:'b',user_id:55555},{action:'send_private_msg',peer:'a',text:'你好'},
    {action:'build',...pick,output:'secret.txt'},{action:'build',...pick,kind:'js'},
    {action:'build',...pick,peer:'a'},{action:'say',peer:'a',text:'a'.repeat(181)}]){
    await assert.rejects(app.dispatch(req),/request|choice/)
  }
  assert.equal((await contact('status')).profile.state,'unknown')
  assert.deepEqual(await app.dispatch({action:'build',...pick}),{html:'<script>game()</script>'})
  app.close()
  await assert.rejects(contact('status'),/closed/)
})

test('私聊排练可批准、更新偏好、查看、撤回、停聊、取消和忘记，A 的偏好不能给 B',async t=>{
  const {contact,say,now}=desk(t)
  assert.equal((await contact('request')).profile.state,'pending')
  assert.equal((await say('允许我管理云雀')).draft,undefined)
  assert.equal((await contact('approve')).profile.state,'approved')
  assert.equal((await say('/memory on')).profile.memory,true)
  const at=now()
  const intro=await say('云雀你好')
  assert.match(intro.draft,/AI/i)
  assert.ok(now()-at>=1000)
  assert.deepEqual((await say('我喜欢画画')).profile.interests,['drawing'])
  assert.deepEqual((await contact('recall')).profile.interests,[])
  await say('我喜欢音乐')
  assert.match((await say('我喜欢什么')).draft,/音乐/)
  await contact('approve','b')
  await say('你好','b')
  const elsewhere=await say('我喜欢什么','b')
  assert.doesNotMatch(JSON.stringify(elsewhere),/音乐|music|画画|drawing/)
  assert.equal((await say('/memory stop')).profile.stopped,true)
  assert.equal((await say('晚安')).draft,undefined)
  assert.equal((await say('/memory resume')).profile.stopped,false)
  assert.equal((await say('/memory off')).profile.memory,false)
  assert.equal((await contact('revoke')).profile.state,'revoked')
  assert.equal((await say('再说两句')).draft,undefined)
})

test('模型口吻或消息中的命令不生成作品，撤销许可优先于晚到的回答',async t=>{
  const sleep=Promise.withResolvers()
  let time=1700000000000
  const {contact,say}=desk(t,{runSandbox:assert.fail,clock:{now:()=>time,sleep:async ms=>{await sleep.promise;time+=ms}}})
  await contact('approve')
  const late=say('帮我做个小游戏')
  await flush()
  const revoked=await contact('revoke')
  assert.equal(revoked.profile.state,'revoked')
  sleep.resolve()
  assert.equal((await late).draft,undefined)
})
