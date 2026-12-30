import test from 'node:test'
import assert from 'node:assert/strict'
import {heartbeat} from '../../src/bridge/heartbeat.mjs'

const input={bot:'12345',token:'x'.repeat(43)}
const live=()=>new AbortController().signal
const owner=async()=>true
const beat=()=>({post_type:'meta_event',meta_event_type:'heartbeat',time:Math.floor(Date.now()/1000),
  self_id:12345,status:{online:true,good:true}})
const feed=(...frames)=>async(_token,signal,accept,_port,verify)=>{
  if(await verify(signal))frames.forEach(accept)
}
const never=()=>new Promise(()=>{})

test('收到新鲜在线心跳立即断开，发送令牌前和返回成功前都要核对归属',async()=>{
  const trail=[]
  let stopped=false
  const verify=async signal=>{trail.push(signal.aborted?'aborted':'owned');return true}
  const ok=await heartbeat(input,live(),verify,async(key,signal,accept,port,beforeAuth)=>{
    trail.push(port,key===input.token)
    if(!await beforeAuth(signal))return
    trail.push('connected')
    accept({...beat(),self_id:input.bot})
    stopped=signal.aborted
    accept({...beat(),self_id:99999})
  })
  assert.equal(ok,true)
  assert.equal(stopped,true)
  assert.deepEqual(trail,['owned',13001,true,'owned','connected','owned'])
})

test('群聊、私聊和连接通知不算心跳，不读取正文、群号或发送者',async()=>{
  const frames=['group','private'].map(message_type=>({post_type:'message',message_type,self_id:12345,
    get message(){throw Error()},get group_id(){throw Error()},get sender(){throw Error()}}))
  frames.push({...beat(),meta_event_type:'lifecycle',sub_type:'connect'})
  assert.equal(await heartbeat(input,live(),owner,feed(...frames)),false)
  assert.equal(await heartbeat(input,live(),owner,feed(...frames,beat())),true)
})

test('无效心跳、断开通知和混用账号立即终止，迟到的好心跳不能恢复',async t=>{
  t.mock.timers.enable({apis:['Date'],now:1712345678000})
  for(const patch of [
    {self_id:'012345'},{self_id:[12345]},{self_id:54321},{self_id:undefined},
    {time:beat().time-1},{time:beat().time+16},{time:String(beat().time)},{time:beat().time+0.5},
    {status:null},{status:{online:true}},{status:{online:true,good:1}},{status:{online:false,good:true}},
    {status:{online:true,good:false}},{meta_event_type:'lifecycle',sub_type:'disconnect'},
    {post_type:'message',self_id:54321}
  ])assert.equal(await heartbeat(input,live(),owner,feed({...beat(),...patch},beat())),false)
})

test('缺少或改变归属、匿名拒绝检查失败和连接异常都返回 false',async()=>{
  for(const failAt of [1,2,3]){
    let count=0
    const ok=await heartbeat(input,live(),async()=>++count!==failAt,feed(beat()))
    assert.equal(ok,false)
    assert.equal(count,failAt)
  }
  assert.equal(await heartbeat(input,live(),owner,async(_k,_s,accept)=>accept(beat())),false)
  assert.equal(await heartbeat(input,live(),owner,async()=>{throw Error(input.token)}),false)
  assert.equal(await heartbeat(input,live(),()=>{throw Error(input.bot)},feed(beat())),false)
})

test('不接受额外字段、无效账号和令牌，取消后不连接',async()=>{
  let calls=0
  const connect=async()=>{calls++}
  for(const cfg of [null,{}, {...input,bot:12345},{...input,bot:'012345'},
    {...input,token:'short'},{...input,group:'54321'},{...input,port:3001}])
    assert.equal(await heartbeat(cfg,live(),owner,connect),false)
  assert.equal(await heartbeat(input,AbortSignal.abort(),owner,connect),false)
  assert.equal(await heartbeat(input,live(),undefined,connect),false)
  assert.equal(calls,0)
})

test('45 秒上限覆盖归属检查、等待心跳和最后核对',async t=>{
  t.mock.timers.enable({apis:['setTimeout','Date'],now:1712345678000})
  for(const stall of ['before','connection','after']){
    let checks=0,signal
    const verify=async sig=>{
      signal=sig
      checks++
      if(stall==='before'||(stall==='after'&&checks===3))return never()
      return true
    }
    const operation=heartbeat(input,live(),verify,stall==='connection'?never:feed(beat()))
    await new Promise(resolve=>setImmediate(resolve))
    assert.equal(checks,{before:1,connection:1,after:3}[stall])
    t.mock.timers.tick(44999)
    assert.equal(signal.aborted,false)
    t.mock.timers.tick(1)
    assert.equal(await operation,false)
    assert.equal(signal.aborted,true)
  }
})

test('在等待或成功前取消，均不报告在线',async()=>{
  const ctrl=new AbortController()
  const pending=heartbeat(input,ctrl.signal,never,never)
  ctrl.abort()
  assert.equal(await pending,false)
  const last=new AbortController()
  let checks=0
  assert.equal(await heartbeat(input,last.signal,async()=>{
    if(++checks===3)last.abort()
    return true
  },feed(beat())),false)
})

test('系统休眠推迟计时器时，迟到心跳或核对结果仍会失效',async t=>{
  t.mock.timers.enable({apis:['Date'],now:1712345678000})
  for(const when of ['wire','after']){
    let checks=0
    const ok=await heartbeat(input,live(),async()=>{
      if(++checks===3&&when==='after')t.mock.timers.tick(45001)
      return true
    },async(_key,signal,accept,_port,verify)=>{
      if(!await verify(signal))return
      if(when==='wire')t.mock.timers.tick(45001)
      accept(beat())
    })
    assert.equal(ok,false)
  }
})
