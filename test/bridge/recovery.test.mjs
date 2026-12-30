import test from 'node:test'
import assert from 'node:assert/strict'
import {supervise,unavailable} from '../../src/bridge/recovery.mjs'
import {createObserver} from '../../src/bridge/observer.mjs'
const ready={state:'ready',inFlight:false}
const stop={state:'stopped'}
const drop={state:'error',retryable:true}
const host={host:true,websocket:true,owner:'42'}
async function simulate(series,{enabled=true,inspect=()=>host,cancel=false,standby=false}={}){
  const replies=[],delays=[],controller=new AbortController()
  let n=0,ms=0
  await supervise({signal:controller.signal,enabled,standby,inspect,now:()=>ms,wallNow:()=>ms,
    pause:async delay=>{delays.push(delay);ms+=delay;if(cancel)controller.abort()},
    report:r=>replies.push(r),
    run:async send=>{
      const rows=series[n++]
      for(const r of rows)if(typeof r==='number')ms+=r;else send(r)
    }})
  assert.equal(replies.filter(r=>['error','stopped'].includes(r.state)).length,1)
  return {replies,delays,n}
}
test('同一窗口断线时先退旧会话，检查服务再建新会话，模型草稿不进重连提示',async()=>{
  const {replies,delays,n}=await simulate([[{...ready,trial:{draft:'secret'}},drop],[{state:'waiting'},ready,stop]])
  assert.equal(n,2)
  assert.deepEqual(delays,[5000])
  assert.equal(replies[1].recovering,true)
  assert.doesNotMatch(JSON.stringify(replies.slice(1)),/secret/)
  assert.equal(replies.at(-1).state,'stopped')
})
test('没有连成功过、回执未知、停聊、授权异常、发送中或手动关闭不重连',async()=>{
  for(const one of [[drop],[ready,stop],[ready,{...drop,inFlight:true}],[{...ready,inFlight:true},drop],
    [{...ready,stopped:true},drop],[ready,{state:'error'}]]){
    assert.deepEqual((await simulate([one])).delays,[])
  }
  assert.deepEqual((await simulate([[ready,drop]],{enabled:false})).delays,[])
  assert.equal((await simulate([[ready,drop]],{cancel:true})).replies.at(-1).state,'stopped')
})
test('服务暂不可用只等待，不盲目开启新会话。端口冲突直接停',async()=>{
  let calls=0
  const res=await simulate([[ready,drop],[ready,stop]],{inspect:()=>++calls<3?{host:true,websocket:false}:host})
  assert.deepEqual(res.delays,[5000,15000,30000])
  assert.equal(res.n,2)
  assert.equal((await simulate([[ready,drop]],{inspect:()=>({error:'owner'})})).n,1)
  assert.equal(unavailable({error:'mismatch'}),false)
})
test('快速反复断线最多 3 次，稳定十分钟后才重置次数',async()=>{
  const {n,delays}=await simulate(Array(4).fill([ready,drop]))
  assert.equal(n,4)
  assert.deepEqual(delays,[5000,15000,30000])
  const ok=await simulate([[ready,drop],[ready,600000,drop],[ready,stop]])
  assert.deepEqual(ok.delays,[5000,5000])
})
test('心跳停滞和账号变化不能混为一谈',()=>{
  let ms=1710000000000
  const open=()=>createObserver({bot:'12345',group:'12346'},()=>ms)
  const obs=open()
  const beat={post_type:'meta_event',meta_event_type:'heartbeat',time:ms/1000,status:{online:true,good:true},self_id:12345}
  obs.accept(beat)
  ms+=45001
  assert.throws(()=>obs.snapshot(),{code:'HEARTBEAT_TIMEOUT'})
  assert.throws(()=>open().accept({...beat,self_id:12347}),e=>e.code!=='HEARTBEAT_TIMEOUT')
})
test('启动时专属小号未就绪只读等待，验证就绪才进入原授权流程',async()=>{
  const signal=new AbortController().signal,rows=[]
  let n=0,ms=0,starts=0
  await supervise({signal,enabled:true,standby:true,now:()=>ms,pause:async x=>{ms+=x},
    report:r=>rows.push(r),inspect:async()=>++n<9?{host:true,websocket:false,waitingForQQ:true}:host,
    run:async send=>{starts++;send(ready);send(stop)}})
  assert.equal(ms,180000)
  assert.equal(starts,1)
  assert.deepEqual(rows.map(x=>x.state),['waiting','ready','stopped'])
  assert.equal(rows[0].standby,true)
})
test('等待登录中主动停止、超过时限或归属校验失败都不开始接话',async()=>{
  for(const kind of ['cancel','timeout','invalid']){
    const ctrl=new AbortController(),rows=[]
    let ms=0
    await supervise({signal:ctrl.signal,enabled:true,standby:true,now:()=>ms,
      pause:async()=>{if(kind==='cancel')ctrl.abort();ms+=43200000},
      report:r=>rows.push(r),inspect:async()=>kind==='invalid'?{host:true,error:'blocked'}:
        {host:true,waitingForQQ:true},run:()=>assert.fail('no chat')})
    assert.equal(rows.at(-1).state,kind==='cancel'?'stopped':'error')
  }
})

test('群聊在回执后状态刷新前掉线，按真实投递结果判断能否重连',async()=>{
  const {groupResult}=await import('../../src/bridge/live.mjs')
  const committed={...ready,inFlight:true}
  const terminal=inFlight=>groupResult({inFlight,failed:true,retryable:true,atLimit:false})
  const known=await simulate([[ready,committed,terminal(false)],[ready,stop]])
  assert.deepEqual(known.delays,[5000])
  assert.equal(known.n,2)
  const unknown=await simulate([[ready,committed,terminal(true)]])
  assert.deepEqual(unknown.delays,[])
  assert.equal(unknown.replies.at(-1).inFlight,true)
  assert.equal(unknown.replies.at(-1).retryable,undefined)
})

test('授权等待与重连期间锁定完整的原绑定，合法但不同的绑定不能继承窗口授权',async t=>{
  const {boundInventory}=await import('../../src/bridge/ownership.mjs')
  const {mkdtempSync,writeFileSync,rmSync}=await import('node:fs')
  const {join}=await import('node:path')
  const {tmpdir}=await import('node:os')
  const dir=mkdtempSync(join(tmpdir(),'chuhua-scope-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const change=(p,n)=>writeFileSync(join(dir,p+'-scope'),n.repeat(64),{mode:0o600})
  change('test','1')
  change('direct','2')
  const group=boundInventory('group',()=>host,dir)
  const priv=boundInventory('direct',()=>host,dir)
  assert.equal(await priv(),host)
  change('direct','3')
  assert.ok((await priv()).error)
  change('direct','2')
  assert.ok((await priv()).error)
  assert.equal(await group(),host)
  const now=boundInventory('direct',()=>{change('test','0');return host},dir)
  assert.ok((await now()).error)
  assert.ok((await group()).error)
})

test('迁移后私聊不依赖群票据，两个窗口分别锁定名单和管理员，删票据不能降级',async t=>{
  const {boundInventory}=await import('../../src/bridge/ownership.mjs')
  const {mkdtempSync,writeFileSync,rmSync}=await import('node:fs')
  const {join}=await import('node:path')
  const {tmpdir}=await import('node:os')
  const dir=mkdtempSync(join(tmpdir(),'chuhua-pins-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const change=(name,n)=>writeFileSync(join(dir,name),n.repeat(64),{mode:0o600})
  change('test-scope','1')
  change('direct-scope','2')
  const old=boundInventory('direct',()=>host,dir)
  change('test-members','3')
  change('direct-admin','4')
  assert.ok((await old()).error)
  const group=boundInventory('group',()=>host,dir)
  const priv=boundInventory('direct',()=>host,dir)
  change('test-members','5')
  assert.ok((await group()).error)
  rmSync(join(dir,'test-scope'))
  assert.equal(await priv(),host)
  change('test-scope','1')
  const home=boundInventory('group',()=>host,dir)
  const latest=boundInventory('direct',()=>{change('direct-admin','6');return host},dir)
  assert.ok((await latest()).error)
  change('direct-admin','4')
  rmSync(join(dir,'direct-admin'))
  assert.ok((await priv()).error)
  assert.equal(await home(),host)
  rmSync(join(dir,'test-members'))
  assert.ok((await home()).error)
})

test('持续授权首个心跳前短暂中断也复核，反复断线三次后每分钟核验，稳定后恢复快重试',async()=>{
  const sequence=[[drop],[{state:'waiting'},drop],[ready,drop],[ready,drop],[drop],[ready,600000,drop],[ready,stop]]
  let checks=0
  const result=await simulate(sequence,{standby:true,inspect:()=>{checks++;return host}})
  assert.equal(checks,sequence.length)
  assert.equal(result.n,sequence.length)
  assert.deepEqual(result.delays,[5000,15000,30000,60000,60000,5000])
  assert.equal(result.replies.at(-1).state,'stopped')
})

test('曾在线才可等待宿主恢复，事件未就绪只检查不启动，归属不明立即停',async()=>{
  const absent={host:false,websocket:false}
  const pending={host:true,websocket:false,waitingForQQ:true}
  const offline=[host,absent,absent,absent,pending,pending,host]
  const result=await simulate([[ready,drop],[ready,stop]],{standby:true,inspect:()=>offline.shift()})
  assert.equal(result.n,2)
  assert.deepEqual(result.delays,[5000,15000,30000,60000,60000,60000])
  for(const invalid of [absent,{host:true,websocket:false},{...host,owner:undefined},
    {...host,error:'scope'},{...host,waitingForQQ:true},{...pending,error:'owner'},{...pending,host:false}]){
    const initial=await simulate([],{standby:true,inspect:()=>invalid})
    assert.equal(initial.n,0)
    assert.equal(initial.replies.at(-1).state,'error')
  }
  const changed=[host,absent,pending,{...host,error:'scope'},host]
  const end=await simulate([[ready,drop]],{standby:true,inspect:()=>changed.shift()})
  assert.equal(end.n,1)
  assert.deepEqual(end.delays,[5000,15000,30000])
  assert.equal(end.replies.at(-1).state,'error')
})

test('持续重连不覆盖停聊、主动停止、回执未知或非暂时性错误',async()=>{
  for(const terminal of [stop,{...drop,stopped:true},{...drop,inFlight:true},{state:'error'}]){
    const {delays,replies}=await simulate([[ready,drop],[ready,terminal]],{standby:true})
    assert.deepEqual(delays,[5000])
    assert.equal(replies.at(-1),terminal)
  }
  const cancelled=await simulate([[ready,drop]],{standby:true,cancel:true})
  assert.equal(cancelled.replies.at(-1).state,'stopped')
})

test('持续断线与启动等待共用 12 小时，短暂就绪不续期，最后一次等待截断到剩余时长',async()=>{
  const rows=[],delays=[]
  let ms=0,checks=0,runs=0
  await supervise({signal:new AbortController().signal,enabled:true,standby:true,
    now:()=>ms,wallNow:()=>ms,report:r=>rows.push(r),
    inspect:()=>{
      if(++checks===1){
        ms+=43200000-76000
        return {host:true,websocket:false,waitingForQQ:true}
      }
      return host
    },
    pause:async wait=>{ms+=wait;delays.push(wait)},
    run:async send=>{runs++;send(ready);send(drop)}})
  assert.equal(runs,2)
  assert.equal(checks,3)
  assert.deepEqual(delays,[60000,5000,11000])
  assert.equal(ms,43200000)
  assert.equal(rows.at(-1).state,'error')
  assert.match(rows.at(-1).detail,/12 小时/)
})

test('休眠或时钟倒退后复核期限，超时后即使服务恢复也不重新授权',async()=>{
  for(const phase of ['standby','backoff','inspect','rollback','online']){
    let wall=0,ms=0,runs=0,checks=0
    const rows=[]
    await supervise({signal:new AbortController().signal,enabled:true,standby:true,
      now:()=>ms,wallNow:()=>wall,report:r=>rows.push(r),
      inspect:()=>{
        if(++checks===1&&phase==='standby')return {host:true,websocket:false,waitingForQQ:true}
        if(checks===2&&phase==='inspect')wall+=43200000
        return host
      },
      pause:async wait=>{
        ms+=wait
        wall+=phase==='rollback'?-1:phase==='inspect'?wait:43200000
      },
      run:async send=>{
        assert.equal(++runs,1)
        send(ready)
        if(phase==='online'){ms+=600000;wall+=600000+43200000}
        send(drop)
      }})
    assert.equal(checks,phase==='inspect'?2:1,phase)
    assert.equal(runs,phase==='standby'?0:1,phase)
    assert.equal(rows.at(-1).state,'error',phase)
    assert.match(rows.at(-1).detail,/12 小时/,phase)
  }
})

test('真实重连计时和端口检查可随时取消，检查异常不泄露详情也不再重试',{timeout:2000},async()=>{
  for(const phase of ['timer','inspect','failure']){
    const ctrl=new AbortController(),rows=[]
    let checks=0,runs=0
    await supervise({signal:ctrl.signal,enabled:true,standby:true,
      report:row=>{
        rows.push(row)
        if(row.recovering)queueMicrotask(()=>ctrl.abort())
      },
      inspect:async()=>{
        checks++
        if(phase==='timer')return host
        if(phase==='inspect')ctrl.abort()
        throw Error('secret')
      },
      run:async send=>{runs++;send(ready);send(drop)}})
    assert.equal(checks,1)
    assert.equal(runs,phase==='timer'?1:0)
    assert.equal(rows.at(-1).state,phase==='failure'?'error':'stopped')
    assert.doesNotMatch(JSON.stringify(rows),/secret/)
  }
})
