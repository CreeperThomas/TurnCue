import test from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {randomBytes} from 'node:crypto'
import {runSession} from '../../src/bridge/session.mjs'

const config={bot:'12345',group:'54321',token:randomBytes(32).toString('base64url')}
const time=()=>Math.floor(Date.now()/1000)
function sample(){
  return [
    {post_type:'meta_event',meta_event_type:'heartbeat',self_id:12345,time:time(),status:{good:true,online:true}},
    {post_type:'message',message_type:'group',self_id:12345,user_id:67890,group_id:54321,
      message_id:123,time:time(),message:[{type:'at',data:{qq:'12345'}},{type:'text',data:{text:'private contents'}}]}
  ]
}
test('缺少 --stdio 时拒绝启动，不输出输入内容',()=>{
  const child=spawnSync(process.execPath,['observe.mjs'],{input:JSON.stringify(config)+'\n',encoding:'utf8',timeout:3000})
  assert.equal(child.status,1)
  assert.deepEqual(JSON.parse(child.stdout),{state:'error',mentions:0})
  assert.equal(child.stderr,'')
})
test('禁止额外端点配置，字段无效时不连接',async()=>{
  for(const cfg of [{...config,url:'ws://example.invalid'},{...config,bot:12345},{...config,group:'0'},null]){
    let called=false
    const events=[]
    await runSession(cfg,new AbortController().signal,x=>events.push(x),async()=>{called=true})
    assert.equal(called,false)
    assert.deepEqual(events,[{state:'error',mentions:0}])
  }
})
test('面板只收到状态和计数，断开立刻关闭套接字，会话结束后不再接收',async t=>{
  const controller=new AbortController(),events=[]
  t.mock.timers.enable({apis:['setInterval','setTimeout']})
  let closed=false
  const done=runSession(config,controller.signal,x=>events.push(x),async(key,signal,receive)=>{
    assert.equal(key,config.token)
    sample().forEach(receive)
    await new Promise(resolve=>signal.addEventListener('abort',()=>{closed=true;resolve()}))
  })
  t.mock.timers.tick(1000)
  controller.abort()
  await done
  assert.ok(closed)
  assert.deepEqual(events,[{state:'waiting',mentions:0},{state:'ready',mentions:1},{state:'stopped',mentions:0}])
})
test('10 分钟到期主动断开',async t=>{
  const controller=new AbortController(),events=[]
  t.mock.timers.enable({apis:['setInterval','setTimeout']})
  let closed=false
  const done=runSession(config,controller.signal,x=>events.push(x),async(_key,signal,receive)=>{
    receive(sample()[0])
    await new Promise(resolve=>signal.addEventListener('abort',()=>{closed=true;resolve()}))
  })
  t.mock.timers.tick(600000)
  await done
  assert.ok(closed)
  assert.equal(events.at(-1).state,'stopped')
})
test('连接错误不回显正文或令牌',async()=>{
  const events=[]
  await runSession(config,new AbortController().signal,x=>events.push(x),async()=>{throw Error(JSON.stringify(config))})
  assert.deepEqual(events,[{state:'waiting',mentions:0},{state:'error',mentions:0}])
})
const shadow={...config,consent:true,model:false,mode:'shadow'}
test('不完整授权、假布尔和可注入的模型地址均拒绝连接',async()=>{
  for(const cfg of [{...shadow,consent:false},{...shadow,model:'true'},{...shadow,mode:'auto'},{...shadow,api:'http://example.invalid'}]){
    let calls=0
    const events=[]
    await runSession(cfg,new AbortController().signal,x=>events.push(x),async()=>{calls++})
    assert.equal(calls,0)
    assert.deepEqual(events,[{state:'error',mentions:0}])
  }
})
test('影子会话从普通群消息到本地草稿，撤回清空，群员只能停本人，本机可中止',async t=>{
  t.mock.timers.enable({apis:['setInterval','setTimeout']})
  const events=[]
  let now=0,modelCalls=0,emit
  const controller=new AbortController()
  const session=runSession(shadow,controller.signal,x=>events.push(x),async(_,signal,receive)=>{
    emit=receive
    await new Promise(resolve=>signal.addEventListener('abort',resolve))
  },{now:()=>now,infer:async()=>{modelCalls++}})
  const [hb,msg]=sample()
  emit(hb)
  const say=(text,patch={})=>emit({...msg,message:[{type:'text',data:{text}}],...patch})
  say('private contents',{message_id:9,message_type:'private'})
  say('私下的其他群',{message_id:10,group_id:99888})
  say('大家觉得先拼哪里？',{sender:{nickname:'真实身份'}})
  say('重复消息')
  now=1000
  t.mock.timers.tick(1000)
  const result=events.at(-1)
  assert.equal(result.mentions,0)
  assert.equal(result.preview.rows.length,1)
  assert.match(result.preview.rows[0].draft,/角/)
  assert.equal(result.preview.rows[0].source,'rules')
  assert.doesNotMatch(JSON.stringify(result),/private contents|真实身份|其他群|重复消息|12345|54321|67890|token/)
  emit({...msg,post_type:'notice',notice_type:'group_recall'})
  t.mock.timers.tick(1000)
  assert.deepEqual(events.at(-1).preview.rows,[])
  say('停止观察',{message_id:234})
  say('这条不显示',{message_id:235})
  say('其他人还在',{message_id:236,user_id:98765})
  t.mock.timers.tick(1000)
  assert.equal(events.at(-1).state,'ready')
  assert.deepEqual(events.at(-1).preview.rows.map(row=>row.text),['其他人还在'])
  controller.abort()
  await session
  assert.equal(events.at(-1).state,'stopped')
  assert.equal(modelCalls,0)
})
test('只有明确授权本地模型才调用；撤回中止模型请求并清空预览',async t=>{
  t.mock.timers.enable({apis:['setInterval','setTimeout']})
  let now=0,emit,running
  const events=[],ctrl=new AbortController()
  const session=runSession({...shadow,model:true},ctrl.signal,x=>events.push(x),async(_,signal,receive)=>{
    emit=receive
    await new Promise(resolve=>signal.addEventListener('abort',resolve))
  },{now:()=>now,infer:async(lines,signal)=>{
    running={lines,signal}
    await new Promise(resolve=>signal.addEventListener('abort',resolve))
    return {decision:'speak',draft:'迟到草稿'}
  }})
  const [hb,msg]=sample()
  emit(hb)
  emit({...msg,message:[msg.message[0],{type:'text',data:{text:'给小猫起个名字？'}}]})
  now=1200
  t.mock.timers.tick(1000)
  assert.equal(running.lines.at(-1).who,'群友1')
  assert.equal(running.signal.aborted,false)
  emit({...msg,post_type:'notice',notice_type:'group_recall'})
  assert.equal(running.signal.aborted,true)
  t.mock.timers.tick(1000)
  assert.deepEqual(events.at(-1).preview.rows,[])
  ctrl.abort()
  await session
  assert.doesNotMatch(JSON.stringify(events),/迟到草稿/)
})
