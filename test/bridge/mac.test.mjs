import {test} from 'node:test'
import assert from 'node:assert/strict'
import {randomBytes} from 'node:crypto'
import {spawnSync} from 'node:child_process'
import {listeners,panel} from '../../src/bridge/mac.mjs'

const input={mode:'observe',confirmed:true,group:'54321',bot:'12345',token:randomBytes(32).toString('base64url')}
const ports='p3\nf10\nn127.0.0.1:15099\nf11\nn127.0.0.1:13001\n'
const inventory=async()=>listeners(ports)
const probe=async port=>assert.equal(port,13001)
test('云雀端口只能由同一进程监听回环地址，拒绝 HTTP、通配监听、端口复用和错误环境',()=>{
  const info=listeners(ports)
  assert.deepEqual(info,{host:true,websocket:true,owner:'3'})
  for(const lines of [ports.replace('127.0.0.1','*'),ports.replace('f11','p4'),ports+'n127.0.0.1:13000\n',ports+ports,
    ports.replace('13001','3001'),ports.replace('15099','5099')])assert.ok(listeners(lines).error)
  assert.equal(listeners('').host,false)
})
test('参数错误和未确认的小号不探测端口，不回显输入',async()=>{
  const cfg=[{confirmed:false},{mode:'shadow'},{port:3001},{group:''},{bot:12345},{token:'bad'},{model:true},{confirmed:'true'}]
  for(const patch of cfg){
    let called=false
    const rows=[]
    await panel({...input,...patch},new AbortController().signal,r=>rows.push(r),{inventory:()=>{called=true}})
    assert.equal(called,false)
    assert.equal(rows.at(-1).state,'error')
    assert.ok(!JSON.stringify(rows).includes(input.token))
  }
})
test('自检不会正式连接，缺少独立宿主或匿名访问未拒绝时不能提交 token',async()=>{
  for(const [settings,check] of [
    [{mode:'check'},{inventory,probe}],
    [input,{inventory:async()=>listeners('')}],
    [input,{inventory,probe:async()=>{throw Error('公开事件流')}}]
  ]){
    let calls=0
    const rows=[]
    await panel(settings,new AbortController().signal,r=>rows.push(r),{...check,connect:()=>{calls++}})
    assert.equal(calls,0)
    assert.equal(rows.at(-1).state,settings.mode==='check'?'checked':'error')
  }
})
test('匿名检查期间监听归属改变，自检和观察都停止，不提交令牌',async()=>{
  for(const settings of [{mode:'check'},input]){
    let current=ports,calls=0
    const rows=[]
    await panel(settings,new AbortController().signal,r=>rows.push(r),{
      inventory:async()=>listeners(current),
      probe:async()=>{current=ports.replace('p3','p4')},
      connect:async()=>{calls++}
    })
    assert.equal(calls,0)
    assert.equal(rows.at(-1).state,'error')
    assert.equal(rows.at(-1).events,false)
  }
})
test('向传输层提供最终归属校验，拒绝在第二轮匿名检查时切换的监听进程',async()=>{
  let current=ports,verified
  const rows=[]
  await panel(input,new AbortController().signal,r=>rows.push(r),{
    inventory:async()=>listeners(current),probe,
    connect:async(_key,signal,_accept,_port,verifyOwner)=>{
      current=ports.replace('p3','p4')
      verified=await verifyOwner(signal)
    }
  })
  assert.equal(verified,false)
  assert.equal(rows.at(-1).state,'error')
  assert.match(rows.at(-1).detail,/端口/)
})
test('Mac 只读观察必须收到健康心跳，汇报中无私聊、标识符、口令或消息正文',async t=>{
  t.mock.timers.enable({apis:['setInterval','setTimeout']})
  const events=[],ctrl=new AbortController()
  const promise=panel(input,ctrl.signal,x=>events.push(x),{inventory,probe,connect:async(key,signal,accept,port)=>{
    assert.equal(port,13001)
    assert.equal(key,input.token)
    const event={self_id:12345,time:Math.floor(Date.now()/1000)}
    accept({...event,post_type:'meta_event',meta_event_type:'heartbeat',status:{online:true,good:true}})
    accept({...event,post_type:'message',message_type:'group',group_id:54321,user_id:67890,message_id:99,
      message:[{type:'at',data:{qq:'12345'}},{type:'text',data:{text:'private body'}}]})
    t.mock.timers.tick(1000)
    ctrl.abort()
  }})
  await promise
  assert.deepEqual(events.map(x=>x.state),['checking','waiting','ready','stopped'])
  assert.equal(events[2].mentions,1)
  assert.doesNotMatch(JSON.stringify(events),/private body|12345|54321|67890|Bearer|token|preview/)
  assert.ok(!JSON.stringify(events).includes(input.token))
})
test('面板子进程拒绝额外配置，不向控制台输出输入信息',()=>{
  const child=spawnSync(process.execPath,['qq-panel.mjs','--stdio'],{
    input:JSON.stringify({...input,path:'/api'})+'\n',encoding:'utf8',timeout:4000})
  assert.equal(child.status,1)
  assert.equal(JSON.parse(child.stdout).state,'error')
  assert.equal(child.stderr,'')
  assert.ok(!child.stdout.includes(input.token))
})

test('自动读取账号前验证用户输入、专属端口和匿名拒绝，检查失败不放行',async()=>{
  const scenarios=[
    [{mode:'local',group:'54321',confirmed:false},{}],
    [{mode:'local',group:'0',confirmed:true},{}],
    [{mode:'heartbeat',group:'54321'},{}],
    [{mode:'heartbeat'},{inventory:async()=>listeners('')}],
    [{mode:'heartbeat'},{probe:async()=>{throw Error()}}],
  ]
  for(const [request,overrides] of scenarios){
    const reports=[]
    let calls=0
    await panel(request,new AbortController().signal,r=>reports.push(r),{
      inventory,probe,...overrides,credentials:async()=>{calls++},connect:async()=>{calls++}})
    assert.equal(calls,0)
    assert.equal(reports.at(-1).state,'error')
  }
})

test('验证在线只接收一次匹配心跳，成功不会计群消息，也不输出机密',async()=>{
  for(const good of [true,false]){
    const rows=[]
    await panel({mode:'heartbeat'},new AbortController().signal,r=>rows.push(r),{
      inventory,probe,credentials:async()=>({bot:input.bot,token:input.token}),
      connect:async (token,signal,accept,port,verify)=>{
        assert.equal(port,13001)
        assert.equal(await verify(signal),true)
        assert.equal(token,input.token)
        const event={self_id:12345,time:Math.floor(Date.now()/1000)}
        accept({...event,post_type:'message',message_type:'group',group_id:54321,message:'hidden body'})
        accept({...event,post_type:'meta_event',meta_event_type:'heartbeat',status:{online:true,good}})
        assert.equal(signal.aborted,true)
      }})
    assert.deepEqual(rows.map(x=>x.state),['checking','waiting',good?'checked':'error'])
    assert.ok(rows.every(x=>x.mentions===0))
    assert.doesNotMatch(JSON.stringify(rows),/hidden body|12345|54321/)
    assert.ok(!JSON.stringify(rows).includes(input.token))
  }
})

test('自动单群观察只接受本次确认的群号，凭据提供方不能改写群号',async t=>{
  t.mock.timers.enable({apis:['setInterval','setTimeout']})
  const rows=[],ctrl=new AbortController()
  await panel({mode:'local',group:input.group,confirmed:true},ctrl.signal,r=>rows.push(r),{
    inventory,probe,credentials:async()=>({...input,group:'11111'}),
    connect:async(key,signal,accept,port,verify)=>{
      assert.equal(await verify(signal),true)
      const base={self_id:12345,time:Math.floor(Date.now()/1000)}
      accept({...base,post_type:'meta_event',meta_event_type:'heartbeat',status:{online:true,good:true}})
      for(const id of [11111,54321])accept({...base,post_type:'message',message_type:'group',
        message_id:id,group_id:id,user_id:98765,message:[{type:'at',data:{qq:'12345'}}]})
      t.mock.timers.tick(1000)
      ctrl.abort()
    }})
  assert.equal(rows.find(x=>x.state==='ready')?.mentions,1)
  assert.equal(rows.at(-1).state,'stopped')
  assert.ok(!JSON.stringify(rows).includes(input.token))
})

test('面板离线演练同时验证记忆、续聊和撤回，终端只返回汇总',()=>{
  const child=spawnSync(process.execPath,['qq-panel.mjs','--stdio'],{
    input:'{"mode":"demo"}\n',encoding:'utf8',timeout:15000,env:{}})
  assert.equal(child.status,0)
  const rows=child.stdout.trim().split('\n').map(line=>JSON.parse(line))
  assert.deepEqual(rows.map(x=>x.state),['checking','checked'])
  assert.match(rows[1].detail,/记忆/)
  assert.match(rows[1].detail,/续聊/)
  assert.doesNotMatch(child.stdout,/12345|全员凶手|爱你呀|84202|96303|54321/)
})

test('只有控制台转发时也要核对容器，不能把事件端口缺失当作已在线',async()=>{
  const {checkForwarding}=await import('../../src/bridge/ownership.mjs')
  const one=listeners(ports.split('f11')[0])
  let checks=0
  const verify=async state=>{checks++;return state}
  assert.deepEqual(await checkForwarding(one,()=>verify('waiting')),{host:true,websocket:false,waitingForQQ:true})
  assert.ok((await checkForwarding(one,()=>verify('invalid'))).error)
  assert.equal((await checkForwarding(one,()=>verify('online'))).websocket,false)
  assert.deepEqual(await checkForwarding(listeners(ports),()=>verify('online')),listeners(ports))
  assert.deepEqual(await checkForwarding(listeners(ports),()=>verify('waiting')),{host:true,websocket:false,waitingForQQ:true})
  const unsafe=listeners(ports+'n127.0.0.1:13000\n')
  assert.deepEqual(await checkForwarding(unsafe,()=>verify('waiting')),unsafe)
  assert.deepEqual(await checkForwarding(listeners(''),()=>verify('waiting')),listeners(''))
  assert.equal(checks,5)
})
