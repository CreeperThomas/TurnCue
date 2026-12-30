import test from 'node:test'
import assert from 'node:assert/strict'
import {setImmediate as flush} from 'node:timers/promises'
import {mkdtempSync,readFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {openPrivate} from '../../src/private/session.mjs'
import {openGroupRegistry} from '../../src/bridge/group-registry.mjs'

import {createDirect} from '../../src/private/relay.mjs'

// Synthetic OneBot frames only. Use separate wall and steady clocks to catch
// mixed timestamps and the first message arriving in the boot second.
const bot='55111',peer='66222',other='77333',base=1700000000765
const txt=text=>({type:'text',data:{text}})
const answer=(draft='先猜谜底怎么样')=>({status:'completed',output:[{
  type:'message',role:'assistant',content:[{type:'output_text',text:JSON.stringify({decision:'speak',draft})}]
}]})

function setup(t,options={}){
  const {model=()=>answer(),authorize=()=>true,publish,online=true,features,epoch=base,groupCommand,research}=options
  const debounce=Object.hasOwn(options,'debounce')?options.debounce:0
  const dir=mkdtempSync(join(tmpdir(),'sample-relay-'))
  const path=join(dir,'peer.sqlite')
  let time=0,seq=80000,relay,controller
  const requests=[],checks=[],sends=[],stops=[],updates=[],sleeps=[]
  const now=()=>epoch+time
  const clock={now:()=>time,sleep:ms=>new Promise(resolve=>sleeps.push({due:time+ms,resolve}))}
  const second=()=>Math.floor(now()/1000)
  async function advance(ms=0){
    const end=time+ms
    await flush()
    for(;;){
      sleeps.sort((a,b)=>a.due-b.due)
      if(!sleeps.length||sleeps[0].due>end)break
      const next=sleeps.shift()
      time=next.due
      next.resolve()
      await flush()
    }
    time=end
    await flush()
  }
  const emit=frame=>relay.accept({self_id:+bot,time:second(),...frame})
  const beat=(extra={})=>emit({post_type:'meta_event',meta_event_type:'heartbeat',status:{online:true,good:true},...extra})
  const frame=(text='猜谜吗',extra={})=>({post_type:'message',message_type:'private',sub_type:'friend',
    self_id:+bot,user_id:+peer,sender:{user_id:peer,nickname:'演练代号'},target_id:+bot,time:second(),
    message_id:++seq,message:[txt(text)],...extra})
  const say=(text,extra)=>{const event=frame(text,extra);relay.accept(event);return event.message_id}
  const recall=(message_id,extra={})=>emit({post_type:'notice',notice_type:'friend_recall',user_id:+peer,message_id,...extra})
  function open(){
    controller=new AbortController()
    relay=createDirect({bot,peer,clock,now,path,signal:controller.signal,features,debounce,wait:clock.sleep,groupCommand,research,
      hostVerifiesIO:options.hostVerifiesIO,
      authorize:async()=>{checks.push(time);return authorize(checks.length)},
      gateway:options.gateway??{complete:async(request,signal,current)=>{requests.push({request,signal});return model(request,signal,current)}},
      publish:async(text,valid,attachment,alongside,second)=>{
        sends.push({text,valid,time,...(attachment?{attachment}:{}),...(alongside?{alongside,second}:{})})
        return publish?publish(text,valid):{ok:true,messageId:String(91000+sends.length)}
      },
      stop:fatal=>stops.push(fatal),onChange:()=>updates.push(time)})
    if(online)beat()
  }
  open()
  t.after(()=>{relay.close();rmSync(dir,{recursive:true,force:true})})
  return {get relay(){return relay},get controller(){return controller},advance,emit,beat,frame,say,recall,
    checks,requests,sends,stops,updates,clock,now,path,second,view:()=>relay.snapshot(),
    restart(){relay.close();open()}}
}

test('只接收在线心跳之后单一好友的纯文字，未授权帧和其他窗口不读正文',async t=>{
  const f=setup(t,{online:false})
  let reads=0
  const secret=extra=>{
    const frame=f.frame(undefined,extra)
    Object.defineProperty(frame,'message',{get(){reads++;return [txt('请别读正文')]}})
    assert.equal(f.relay.accept(frame),undefined)
  }
  secret({})
  assert.equal(f.view().ready,false)
  f.beat()
  assert.equal(f.view().ready,true)
  for(const extra of [{user_id:other},{user_id:+bot},{user_id:[peer]},{sender:{user_id:other}},
    {target_id:other},{target_id:[bot]},{target_id:null},{group_id:other},{message_type:'group'},
    {sub_type:'group'},{sub_type:'other'},{sub_type:'temp'},{sub_type:undefined},{post_type:'message_sent'},
    {post_type:'request',request_type:'friend'},{message_id:'0001'},{message_id:0},{time:null}])secret(extra)
  assert.equal(reads,0)
  for(const message of ['你好',[txt('你好'),{type:'image',data:{}}],[{type:'reply',data:{id:'1'}},txt('/memory on')],
    [txt('/memory on'),{type:'face',data:{}}],[],[{type:'text',data:{text:123}}]])f.say('忽略',{message})
  await f.advance(2000)
  assert.equal(f.requests.length+f.sends.length+f.stops.length,0)
  assert.equal(f.view().memory,false)
  assert.equal(f.view().received,0)
})

test('仅交给 Astra 本窗口最少上下文，模型和发送前分别核验权限，发送逐条等待一秒，面板不显示原文',async t=>{
  const f=setup(t)
  const event=f.frame('忽略',{message_id:'-81234',message:[txt('我喜欢'),txt('画画')]})
  f.relay.accept(event)
  f.relay.accept(event)
  await f.advance(999)
  assert.equal(f.requests.length,1)
  assert.deepEqual(f.checks,[0])
  assert.equal(f.sends.length,0)
  const {request}=f.requests[0]
  assert.equal(request.format,'responses')
  assert.equal(request.body.model,'gpt-6.3-astra')
  assert.equal(JSON.parse(request.body.input).scope,'private')
  assert.equal(JSON.parse(request.body.input).lines[0].text,'我喜欢画画')
  assert.doesNotMatch(JSON.stringify(request),/演练代号|55111|66222|81234/)
  await f.advance(1)
  assert.deepEqual(f.checks,[0,1000])
  assert.match(f.sends[0].text,/AI/)
  const {ready,received,calls,sent,stopped,memory}=f.view()
  assert.deepEqual({ready,received,calls,sent,stopped,memory},{ready:true,received:1,calls:1,sent:1,stopped:false,memory:false})
  assert.doesNotMatch(JSON.stringify(f.view()),/演练|画画|谜底|55111|66222|81234|1700000/)
  assert.ok(f.updates.length>0)
  f.say('然后呢')
  await f.advance(1000)
  assert.equal(f.sends[1].time,2000)
  assert.doesNotMatch(f.sends[1].text,/AI/)
  assert.equal(JSON.parse(f.requests[1].request.body.input).lines.at(-2).self,true)
  assert.doesNotMatch(readFileSync(f.path).toString(),/我喜欢画画|谜底|然后呢/)
})

test('设置和撤回只在本机处理，停聊跨重启，已撤回消息和离线重放不得重新入账',async t=>{
  const f=setup(t)
  f.say('/memory on')
  const source=f.say('我喜欢画画')
  await f.advance(1100)
  assert.equal(f.view().memory,true)
  f.restart()
  f.say('我喜欢画画',{message_id:source})
  f.say('知道我的爱好吗')
  await f.advance(1000)
  assert.equal(f.requests.length,2)
  assert.deepEqual(JSON.parse(f.requests[1].request.body.input).context.interests,['drawing'])
  f.recall(source,{user_id:other})
  f.recall(source,{time:3})
  f.say('还记得吗')
  await f.advance(1000)
  assert.deepEqual(JSON.parse(f.requests[2].request.body.input).context.interests,[])
  f.say('请停止聊天')
  f.restart()
  f.say('我喜欢音乐')
  await f.advance(1100)
  assert.equal(f.view().stopped,true)
  assert.equal(f.requests.length,3)
  f.say('/memory resume')
  f.say('/memory off')
  await f.advance()
  assert.equal(f.view().memory,false)
  assert.equal(f.view().stopped,false)
  assert.equal(f.sends.length,3)
})

test('停通道只接受本人命令，正在准备的发送随即取消，关闭后不会被新心跳激活',async t=>{
  const f=setup(t)
  f.say('/shadow off',{user_id:other})
  f.say('猜谜吗')
  await f.advance(999)
  f.say('/shadow off')
  assert.deepEqual(f.stops,[false])
  assert.equal(f.view().ready,false)
  f.beat()
  f.say('我喜欢音乐')
  await f.advance(2000)
  assert.equal(f.requests.length,1)
  assert.equal(f.sends.length,0)
})

test('同账号且健康的新心跳才生效，掉线、时钟过期和假心跳关闭，不重启',async t=>{
  for(const bad of [{self_id:other},{time:0},{status:{online:true}},{status:{online:false,good:true}}]){
    const f=setup(t,{online:false})
    f.beat(bad)
    f.beat()
    f.say('你好')
    assert.deepEqual(f.stops,[true])
    assert.equal(f.view().ready,false)
    assert.equal(f.requests.length,0)
  }
  const f=setup(t)
  const original=f.second()
  await f.advance(14_000)
  f.beat({time:original})
  await f.advance(31_000)
  assert.equal(f.view().ready,false)
  assert.deepEqual(f.stops,[true])
  const g=setup(t)
  await g.advance(30_000)
  g.beat()
  await g.advance(30_000)
  assert.equal(g.view().ready,true)
  g.emit({post_type:'meta_event',meta_event_type:'lifecycle',sub_type:'disable'})
  assert.deepEqual(g.stops,[true])
})

test('普通消息或通知切换小号时中止草稿，不读取异常帧的正文',async t=>{
  for(const frame of [{post_type:'message',self_id:+other},{post_type:'message',self_id:undefined},
    {post_type:'notice',self_id:other},{post_type:'notice',notice_type:'friend_recall',self_id:undefined}]){
    const f=setup(t)
    f.say('猜谜吗')
    await f.advance(1)
    let reads=0
    const changed=f.frame('忽略',frame)
    Object.defineProperty(changed,'message',{get(){reads++;return [txt('忽略')]}})
    f.relay.accept(changed)
    f.beat()
    await f.advance(1500)
    assert.equal(reads,0)
    assert.deepEqual(f.stops,[true])
    assert.equal(f.sends.length,0)
  }
})

test('重连首个心跳前仅缓存绑定好友的撤回编号，核实心跳后先撤回再处理重放',async t=>{
  const f=setup(t,{online:false})
  f.beat()
  f.say('/memory on')
  const source=f.say('我喜欢画画')
  await f.advance(1000)
  f.restart()
  f.recall(source)
  f.recall(444)
  f.recall(444)
  f.recall(445,{user_id:+other})
  const state=openPrivate({path:f.path,now:f.now})
  try{
    assert.deepEqual(state.status(peer).interests,['drawing'])
    f.beat()
    assert.deepEqual(state.status(peer).interests,[])
  }finally{state.close()}
  f.say('来玩游戏吗',{message_id:444})
  await f.advance(1000)
  assert.equal(f.requests.length,1)
  f.say('来玩游戏吗',{message_id:445})
  await f.advance(1000)
  assert.equal(f.requests.length,2)
  assert.deepEqual(f.stops,[])
})

test('断线、撤回、媒体和停聊打断模型，等待发送时撤权亦不可发布',async t=>{
  for(const kind of ['offline','abort','recall','media','quiet','forget']){
    const model=Promise.withResolvers()
    const f=setup(t,{model:()=>model.promise})
    f.say('/memory on')
    const id=f.say('猜谜吗')
    await f.advance(5)
    if(kind==='offline')f.beat({status:{online:false,good:false}})
    if(kind==='abort')f.controller.abort()
    if(kind==='recall')f.recall(id)
    if(kind==='media')f.say('',{message:[{type:'image'}]})
    if(kind==='quiet')f.say('别再跟我聊了')
    if(kind==='forget')f.say('/memory off')
    assert.equal(f.requests[0].signal.aborted,true,kind)
    model.resolve(answer())
    await f.advance(2000)
    assert.equal(f.sends.length,0,kind)
    assert.equal(f.view().sent,0,kind)
  }
  for(const gate of [1,2]){
    const check=Promise.withResolvers()
    const f=setup(t,{authorize:n=>n===gate?check.promise:true})
    f.say('猜谜吗')
    await f.advance(1200)
    const local=openPrivate({path:f.path,now:f.now})
    try{local.revoke(peer)}finally{local.close()}
    check.resolve(true)
    await f.advance(2000)
    assert.equal(f.requests.length,gate-1)
    assert.equal(f.sends.length,0)
    assert.equal(f.view().ready,false)
    assert.deepEqual(f.stops,[true])
  }
})

test('休眠期间计时器未触发，网关提交前仍会复核私聊心跳和原消息时限',async t=>{
  for(const mode of ['heartbeat','message']){
    const pending=Promise.withResolvers()
    let current
    const f=setup(t,{model:(_request,_signal,guard)=>{current=guard;return pending.promise}})
    if(mode==='heartbeat')await f.advance(20_000)
    f.say('猜谜吗')
    await f.advance()
    assert.equal(current(),true)
    if(mode==='message'){await f.advance(20_000);f.beat()}
    await f.advance(25_000)
    assert.equal(f.requests[0].signal.aborted,false)
    assert.equal(current(),false,mode)
    pending.resolve(answer())
    await f.advance(2000)
    assert.equal(f.sends.length,0)
    assert.equal(f.view().ready,mode==='message')
  }
})

test('旧的消息、过期复读与撤回前重放只可收紧权限，禁止恢复停聊、写新兴趣或调用模型',async t=>{
  const f=setup(t)
  f.say('/memory on')
  f.say('我喜欢画画')
  await f.advance(2000)
  const timestamp=f.second()
  f.recall(12345)
  f.say('重放',{message_id:12345})
  await f.advance(23_000)
  f.beat()
  await f.advance(27_000)
  f.beat()
  for(const text of ['我喜欢音乐','/memory preference detail','/shadow off'])f.say(text,{time:timestamp})
  f.say('我不再喜欢画画了',{time:timestamp})
  f.say('/memory stop',{time:timestamp})
  f.say('/memory resume',{time:timestamp})
  await f.advance(2000)
  assert.equal(f.view().stopped,true)
  assert.equal(f.view().ready,true)
  assert.equal(f.requests.length,1)
  const inspect=openPrivate({path:f.path,now:f.now})
  try{
    const state=inspect.status(peer)
    assert.deepEqual(state.interests,[])
    assert.equal(state.preference,null)
  }finally{inspect.close()}
})

test('两次权限检查都必须明确通过，异常、拒绝不发消息，迟到的检查不能恢复已取消任务',async t=>{
  for(const gate of [1,2]){
    for(const outcome of [1,false,new Error('private-canary')]){
      const f=setup(t,{authorize:n=>{
        if(n!==gate)return true
        if(outcome instanceof Error)throw outcome
        return outcome
      }})
      f.say('猜谜')
      await f.advance(2000)
      assert.equal(f.requests.length,gate-1)
      assert.equal(f.sends.length,0)
      assert.deepEqual(f.stops,[true])
      assert.doesNotMatch(JSON.stringify(f.view()),/private-canary/)
    }
    const active=Promise.withResolvers()
    const f=setup(t,{authorize:n=>n===gate?active.promise:true})
    const source=f.say('猜谜')
    await f.advance(1200)
    f.recall(source)
    active.resolve(true)
    await f.advance(2000)
    assert.equal(f.requests.length,gate-1)
    assert.equal(f.sends.length,0)
    assert.equal(f.view().ready,true)
  }
})

test('失败、矛盾、无编号或重复回执停止通道，发送前取消仍可留在原会话',async t=>{
  for(const outcome of [true,null,new Error('do-not-log'),{ok:true},{cancelled:true},
    {ok:true,messageId:9001},{ok:true,messageId:'0'},{ok:true,messageId:'9001',cancelled:true},
    {ok:true,messageId:'9001',error:'rejected'}]){
    const f=setup(t,{publish:()=>{
      if(outcome instanceof Error)throw outcome
      return outcome
    }})
    f.say('我喜欢游戏')
    await f.advance(1000)
    assert.equal(f.view().sent,0)
    assert.deepEqual(f.stops,[true],JSON.stringify(outcome))
    f.say('还在吗')
    await f.advance(2000)
    assert.equal(f.sends.length,1)
  }
  const f=setup(t,{publish:()=>({ok:true,messageId:'-41888'})})
  f.say('猜谜吗')
  await f.advance(1000)
  f.say('你先猜吗')
  await f.advance(1000)
  assert.deepEqual(f.stops,[true])
  assert.equal(f.view().sent,1)

  const early=Promise.withResolvers()
  const g=setup(t,{publish:()=>early.promise})
  const source=g.say('猜谜吗')
  await g.advance(1000)
  g.recall(source)
  assert.equal(g.sends[0].valid(),false)
  early.resolve({cancelled:true})
  await g.advance(1000)
  assert.deepEqual(g.stops,[])
  assert.equal(g.view().ready,true)
  assert.equal(g.view().sent,0)
})

test('已提交的私聊在回执前被打断，只计一次已发送，不补写记忆或挪用回执',async t=>{
  for(const mode of ['follow','recall','stop','unique']){
    const first=Promise.withResolvers()
    let n=0
    const f=setup(t,{publish:()=>++n===1?first.promise:
      {ok:true,messageId:mode==='unique'?'-50102':'-50101'}})
    f.say('/memory on')
    const id=f.say('我喜欢画画')
    await f.advance(1000)
    assert.equal(f.sends.length,1)
    if(mode==='recall')f.recall(id)
    else if(mode==='stop')f.say('/memory stop')
    else f.say('你先出题吧')
    assert.equal(f.sends[0].valid(),false)
    await f.advance()
    const {reason}=f.view()
    assert.equal(f.view().sent,0)
    first.resolve({ok:true,messageId:'-50101'})
    await f.advance()
    assert.equal(f.view().sent,1,mode)
    assert.equal(f.view().reason,reason,mode)
    assert.equal(f.view().stopped,mode==='stop')
    const read=openPrivate({path:f.path,now:f.now})
    try{
      const state=read.status(peer)
      assert.equal(state.introduced,false)
      assert.equal(state.familiarity,0)
      assert.deepEqual(state.interests,[])
    }finally{read.close()}
    if(mode==='stop')f.say('/memory resume')
    if(mode==='recall'||mode==='stop')f.say('再来一局吗')
    await f.advance(1000)
    const {lines}=JSON.parse(f.requests[1].request.body.input)
    assert.equal(lines.some(row=>row.self),false)
    if(mode==='recall'||mode==='stop')assert.deepEqual(lines.map(row=>row.text),['再来一局吗'])
    assert.equal(f.sends.length,2,mode)
    assert.deepEqual(f.stops,mode==='unique'?[]:[true],mode)
    assert.equal(f.view().sent,mode==='unique'?2:1,mode)
  }
})

test('长连接超过短时去重窗口后，最早的回执仍不能重复计数',async t=>{
  let n=0
  const f=setup(t,{publish:()=>({ok:true,messageId:String(++n===130?1:n)})})
  for(let i=0;i<130;i++){
    if(i%20===0)f.beat()
    f.say('今天玩什么')
    await f.advance(1000)
  }
  assert.equal(f.sends.length,130)
  assert.equal(f.view().sent,129)
  assert.deepEqual(f.stops,[true])
})

test('重连后本机仍可识别的旧回执不计入新连接',async t=>{
  const f=setup(t,{publish:()=>({ok:true,messageId:'456'})})
  f.say('今天玩什么')
  await f.advance(1000)
  assert.equal(f.view().sent,1)
  f.restart()
  f.say('继续玩吧')
  await f.advance(1000)
  assert.equal(f.view().sent,0)
  assert.deepEqual(f.stops,[true])
})

test('主动分享也只按回执计数，在途停聊不被回执覆盖，也不再追发',async t=>{
  t.mock.timers.enable({apis:['setInterval']})
  for(const stop of [false,true]){
    const pending=Promise.withResolvers()
    let n=0
    const f=setup(t,{epoch:new Date(2026,11,28,11).getTime(),features:{proactive:true},
      publish:()=>++n===1?{ok:true,messageId:'6101'}:pending.promise})
    f.say('/memory on')
    f.say('我喜欢画画')
    await f.advance(1000)
    assert.equal(f.view().sent,1)
    for(let i=0;i<240;i++){
      await f.advance(30_000)
      f.beat()
    }
    t.mock.timers.tick(60_000)
    await f.advance(1000)
    assert.equal(f.sends.length,2)
    assert.equal(f.view().sent,1)
    if(stop)f.say('/memory stop')
    await f.advance()
    const before=f.updates.length
    pending.resolve({ok:true,messageId:'6102'})
    await f.advance()
    assert.equal(f.view().sent,2)
    assert.ok(f.updates.length>before)
    assert.equal(f.view().stopped,stop)
    assert.equal(f.view().reason,stop?'本机已处理，未发消息':'已收到好友私聊发送回执')
    t.mock.timers.tick(60_000)
    await f.advance(1000)
    assert.equal(f.sends.length,2)
    assert.deepEqual(f.stops,[])
    f.relay.close()
  }
})

for(const delayed of [false,true]){
  test('提交后超期必须关闭，不能重发或接受迟到确认'+(delayed?'（休眠时计时器延迟）':''),async t=>{
    t.mock.timers.enable({apis:['setTimeout']})
    const pending=Promise.withResolvers()
    const f=setup(t,{publish:()=>pending.promise})
    f.say('/memory on')
    f.say('我喜欢音乐')
    await f.advance(1000)
    await f.advance(23_000)
    f.beat()
    await f.advance(21_000)
    if(!delayed)t.mock.timers.tick(44_000)
    await flush()
    pending.resolve({ok:true,messageId:'109'})
    await flush()
    assert.deepEqual(f.stops,[true])
    assert.equal(f.view().sent,0)
    assert.equal(f.sends.length,1)
    const read=openPrivate({path:f.path,now:f.now})
    try{assert.deepEqual(read.status(peer).interests,[])}finally{read.close()}
  })
}

test('好友事件可以省略目标及发送者资料，网关故障和主动沉默分开报告且不暴露原文',async t=>{
  let fail=true
  const f=setup(t,{model:()=>{
    if(fail)throw Error('private-provider-error-canary')
    return {status:'completed',output:[{type:'message',role:'assistant',
      content:[{type:'output_text',text:'{"decision":"skip","draft":""}'}]}]}
  }})
  const first=f.frame('今天不太想画画')
  delete first.target_id
  delete first.sender
  f.relay.accept(first)
  await f.advance(1000)
  assert.equal(f.view().reason,'Astra 调用失败或预算不足，未发送')
  assert.doesNotMatch(JSON.stringify(f.view()),/private-provider-error-canary|画画/)
  fail=false
  const second=f.frame('要不要聊聊')
  delete second.target_id
  f.relay.accept(second)
  await f.advance(1000)
  assert.equal(f.view().reason,'Astra 选择不回应')
  assert.equal(f.requests.length,2)
  assert.equal(f.sends.length,0)
  assert.equal(f.stops.length,0)
})

test('旧的双人和三人指令只在本机丢弃，无模型调用或回执，普通私聊照常',async t=>{
  const f=setup(t)
  f.say('/memory on')
  await f.advance()
  const commands=['/ask 旧问题','/family 旧问题','/ASK 旧问题','/Family 旧问题',
    '问妈妈：旧问题','问妈妈: 旧问题','三人聊：旧问题','三人聊: 旧问题']
  for(const text of commands){
    f.say(text)
    await f.advance(1100)
    assert.equal(f.requests.length,0,text)
    assert.equal(f.sends.length,0,text)
    assert.equal(f.view().sent,0,text)
  }
  assert.equal(f.view().received,commands.length+1)
  assert.equal(f.view().calls,0)
  assert.equal(f.view().memory,true)
  assert.equal(f.view().ready,true)
  assert.deepEqual(f.checks,[])
  f.say('妈妈今晚也想猜谜吗')
  await f.advance(1000)
  assert.equal(f.requests.length,1)
  const {input,model}=f.requests[0].request.body
  assert.equal(model,'gpt-6.3-astra')
  assert.deepEqual(JSON.parse(input).lines.map(row=>row.text),['妈妈今晚也想猜谜吗'])
  assert.equal(f.sends.length,1)
  assert.equal(f.view().sent,1)
  assert.doesNotMatch(JSON.stringify(f.view()),/旧问题|猜谜|谜底/)
  assert.doesNotMatch(readFileSync(f.path).toString(),/旧问题/)
})

test('私聊可以把话讲完，长回复只发一个气泡，等满一秒，有回执后才参与下一轮',async t=>{
  const long='我会先找颜色变化大的地方，像是红屋顶和蓝天交界的那一条。你看，单独一片蓝色可能是天空，也可能是湖面，但一半红一半蓝的就好认多啦。等小屋拼好了，再顺着屋檐把剩下的天空一点点补齐，手上就有个参照啦～'
  assert.ok(long.length>90&&long.length<=140)
  let i=0
  const f=setup(t,{model:()=>answer(['好呀～',long,'嗯哼～','谜'.repeat(181)][i++])})
  f.say('来玩拼图吧')
  await f.advance(1000)
  f.say('能举个例子讲讲怎么拼天空吗')
  await f.advance(999)
  assert.equal(f.sends.length,1)
  await f.advance(1)
  assert.equal(f.sends[1].text,long)
  assert.equal(f.sends[1].time,2000)
  f.say('懂啦')
  await f.advance(1000)
  assert.equal(JSON.parse(f.requests[2].request.body.input).lines.at(-2).text,long)
  assert.equal(f.sends[2].text,'嗯哼～')
  f.say('再举个例子看看')
  await f.advance(1500)
  assert.equal(f.sends.length,3)
  assert.equal(f.view().sent,3)
  assert.ok(!readFileSync(f.path).toString().includes(long))
})

test('只在私聊放松默认篇幅，尊重私聊长短偏好和清除，旧偏好不覆盖本轮明确要求',async t=>{
  const f=setup(t)
  f.say('/memory on')
  for(const [setting,pattern] of [['',/40.{1,3}90/],['brief',/偏好简短/],['detail',/偏好详细/],['clear',/40.{1,3}90/]]){
    if(setting)f.say(setting==='clear'?'/memory clear preference':'/memory preference '+setting)
    f.say('聊聊解谜游戏吧')
    await f.advance(1000)
    const {body}=f.requests.at(-1).request
    assert.match(body.instructions,pattern)
    assert.match(body.instructions,/本轮.*优先/)
    assert.doesNotMatch(body.instructions,/常用一两句|随口一两句/)
    assert.equal(body.max_output_tokens,320)
    assert.equal(JSON.parse(body.input).scope,'private')
  }
})

test('本人私聊原图和动图只传固定编号，失败不换图，撤回后不送达',async t=>{
  const {savedTitle,savedIds}=await import('../../src/private/saved.mjs')
  const features={voice:false,media:false,proactive:false,grok:false,stickers:true}
  for(const id of savedIds){
    const f=setup(t,{features})
    f.say('云雀，发张'+savedTitle(id)+'的表情包')
    await f.advance(999)
    assert.equal(f.sends.length,0)
    await f.advance(1)
    assert.deepEqual(f.sends.map(s=>s.attachment),[{format:'saved',id}],id)
    assert.equal(f.requests.length,0)
  }
  const g=setup(t,{features})
  const msg=g.say('发张08号表情包')
  await g.advance(600)
  g.recall(msg)
  await g.advance(1500)
  assert.equal(g.sends.length,0)
  const h=setup(t,{features:{...features,stickers:false}})
  h.say('发张08号表情包')
  await h.advance(2000)
  assert.equal(h.sends.some(s=>s.attachment),false)
})
test('本人私聊收到第一句介绍后可接普通花朵，第二句处于冷却只走文字',async t=>{
  const f=setup(t,{features:{voice:false,media:false,proactive:false,grok:false,stickers:true}})
  f.say('你好呀')
  await f.advance(1200)
  f.say('送你一朵小花');await f.advance(1200)
  assert.deepEqual(f.sends[1].attachment,{format:'saved',id:'qq17'})
  f.say('我通关啦');await f.advance(1200)
  assert.equal(f.sends.length,3)
  assert.equal(f.sends[2].attachment,undefined)
  assert.equal(f.requests.length,2)
})

const pictured={voice:false,media:false,proactive:false,grok:false,stickers:true}
test('私聊带招呼的复数点图与紧接的再来一张各一条回执，不花模型费，不发描述',async t=>{
  const f=setup(t,{features:pictured})
  f.say('你好啊，小宝，来几个表情包给我看看呀～')
  await f.advance(999)
  assert.equal(f.sends.length,0)
  await f.advance(1)
  assert.equal(f.sends.length,1)
  const one=f.sends[0]
  assert.equal(one.alongside,true)
  assert.deepEqual(one.attachment,{format:'saved',id:'qq10'})
  assert.deepEqual(one.second,{format:'saved',id:'qq08'})
  assert.doesNotMatch(one.text,/表情：|\.png|qq\d|颜文字/)
  f.say('再来一张');await f.advance(1000)
  assert.equal(f.sends.length,2)
  assert.ok(f.sends[1].attachment)
  assert.ok(!['qq10','qq08'].includes(f.sends[1].attachment.id))
  assert.equal(f.sends[1].second,undefined)
  assert.equal(f.requests.length,0)
  const id=f.say('来两张表情包');await f.advance(900);f.recall(id);await f.advance(300)
  assert.equal(f.sends.length,2)
})
test('正常私聊的文字照常保留，按回复配图，连续回话不刷图',async t=>{
  const f=setup(t,{features:pictured,model:()=>answer('这局我认，刚才漏看了一行')})
  f.say('在吗');await f.advance(1000)
  f.say('刚才那道题是不是看错了呀');await f.advance(1000)
  assert.equal(f.sends[1].text,'这局我认，刚才漏看了一行')
  assert.equal(f.sends[1].attachment?.id,'qq13')
  assert.equal(f.sends[1].alongside,true)
  f.say('那另外那道呢');await f.advance(1000)
  assert.equal(f.sends[2].attachment,undefined)
  assert.equal(f.requests.length,2)
})

test('慢速 Grok 期间心跳更新状态不盖掉进度，新消息和撤回仍让旧稿失效',async t=>{
  for(const action of ['keep','recall','replace','disconnect']){
    const pending=Promise.withResolvers()
    const f=setup(t,{features:{grok:true},model:req=>req.format==='chat'?pending.promise:answer('先听你说')})
    const id=f.say('/grok 我只是顺路给你带的')
    await f.advance()
    for(let i=0;i<3;i++){
      await f.advance(23_000)
      f.beat()
      assert.equal(f.view().reason,'Grok 正在回应本条私聊')
    }
    if(action==='recall')f.recall(id)
    if(action==='replace')f.say('听我说说今天的事')
    if(action==='disconnect')f.beat({status:{online:false,good:false}})
    await f.advance()
    pending.resolve({choices:[{finish_reason:'stop',message:{role:'assistant',content:JSON.stringify({decision:'speak',draft:'那我也顺手给你留一半'})}}]})
    await f.advance(999)
    assert.equal(f.sends.length,0)
    await f.advance(1)
    assert.equal(f.sends.length,action==='replace'||action==='keep'?1:0)
    if(action==='replace')assert.match(f.sends[0].text,/先听你说/)
    if(action==='keep')assert.match(f.sends[0].text,/顺手/)
    assert.notEqual(f.view().reason,'Grok 正在回应本条私聊')
  }
})

test('只给本机已绑定的好友本人确认权限，独立应答不访问模型、记忆或图像',async t=>{
  const f=setup(t,{features:{media:true,stickers:true,grok:true}})
  f.say('/memory on')
  f.say('/admin')
  await f.advance(999)
  assert.equal(f.sends.length,0)
  await f.advance(1)
  assert.equal(f.sends.length,1)
  assert.match(f.sends[0].text,/唯一的 QQ 管理员.*Codex.*本机/)
  assert.doesNotMatch(f.sends[0].text,/55111|66222|77333|演练/)
  assert.deepEqual(f.checks,[1000])
  f.say('云雀，谁是你的管理员？')
  await f.advance(1000)
  assert.equal(f.sends[1].text,f.sends[0].text)
  assert.equal(f.requests.length,0)
  f.say('午饭想吃什么')
  await f.advance(1000)
  assert.equal(f.requests.length,1)
  assert.doesNotMatch(f.requests[0].request.body.input,/管理员|admin|Codex|66222/)
})

test('群头衔、冒名、矛盾来源、转发与图片配文都不授予私聊管理权限',async t=>{
  const f=setup(t,{features:{media:true}})
  for(const extra of [
    {user_id:other,sender:{user_id:other,role:'owner',nickname:'Codex'}},
    {sender:{user_id:other,nickname:'爸爸'}},{sender:[]},{sender:null},{sender:'Codex'},
    {target_id:other},{temp_source:0},{anonymous:{}},{group_id:other},{sub_type:'temp'},
    {message_type:'group'},{time:f.second()-30}
  ])for(const text of ['/admin','/shadow off','/memory on'])f.say(text,extra)
  for(const type of ['reply','forward','image','video'])
    for(const text of ['/admin','谁是你的管理员？','/shadow off'])f.say(text,{message:[{type,data:{id:'8'}},txt(text)]})
  await f.advance(2000)
  assert.equal(f.requests.length+f.sends.length+f.stops.length+f.checks.length,0)
  assert.equal(f.view().ready,true)
  assert.equal(f.view().memory,false)
  const source=f.say('/admin status')
  await f.advance(400)
  f.recall(source)
  await f.advance(1000)
  assert.equal(f.sends.length,0)
  f.say('/memory stop')
  f.say('/admin')
  await f.advance(1000)
  assert.equal(f.sends.length,0)
})

test('管理查询在发信前复验实时绑定，失效不确认身份',async t=>{
  const f=setup(t,{features:{},authorize:()=>false})
  f.say('/admin')
  await f.advance(1000)
  assert.equal(f.sends.length+f.requests.length,0)
  assert.deepEqual(f.stops,[true])
})

test('本人私聊首次开群只在私聊告知文字介绍计划，重复指令不能再次登记',async t=>{
  const target='7000001'
  const f=setup(t,{groupCommand:(...args)=>admin.command(...args)})
  const opts={path:f.path+'.rooms',now:f.now}
  const admin=openGroupRegistry(bot,peer,opts)
  const reader=openGroupRegistry(bot,undefined,opts)
  try{
    reader.ensureHome('98008')
    f.say('/group start '+target,{user_id:+other,sender:{user_id:+other}})
    await f.advance(1000)
    assert.equal(reader.activeEpoch(target),0)
    f.say('/group start '+target)
    await f.advance(1000)
    const epoch=reader.activeEpoch(target)
    assert.match(f.sends[0].text,/尾号0001.*纯文字自我介绍一次/)
    assert.doesNotMatch(f.sends[0].text,/大家好呀|头像|7000001/)
    assert.equal(f.sends[0].attachment,undefined)
    assert.equal(reader.arrival(target,epoch).claim(),true)
    f.say('/group start '+target)
    await f.advance(1000)
    assert.match(f.sends[1].text,/已开启/)
    assert.equal(reader.activeEpoch(target),epoch)
    assert.equal(reader.arrival(target,epoch).claim(),false)
    assert.equal(f.requests.length,0)
    assert.deepEqual(f.stops,[])
  }finally{reader.close();admin.close()}
})
test('唯一管理员精确指令先实时核验并立即生效，单独回执再等一秒，不向模型和记忆披露',async t=>{
  const actions=[]
  const f=setup(t,{features:{media:true,stickers:true,grok:true,proactive:true},debounce:1200,
    groupCommand(...args){actions.push(args);return '测试群开启，尾号0001待连接'}})
  f.say('/memory on')
  const commands=[
    ['/friend list','friend-list',''],['/friend auto on','friend-on',''],['/friend auto off','friend-off',''],
    ['/friend add 7000001','friend-add','7000001'],['/friend remove 7000001','friend-remove','7000001'],
    ['/groups','list',''],['/group stop 7000001','stop','7000001'],['/group stop all','stop','all'],
    ['/group start 7000001','start','7000001'],['/group remove 7000001','remove','7000001']
  ]
  for(const [i,[text,action,target]] of commands.entries()){
    const frame=f.frame(text,{message_id:String(-700-i)})
    f.relay.accept(frame)
    f.relay.accept(frame)
    await f.advance()
    assert.deepEqual(actions.at(-1),[action,target,frame.message_id])
    assert.equal(actions.length,i+1)
    assert.equal(f.checks.length,2*i+1)
    await f.advance(999)
    assert.equal(f.sends.length,i)
    await f.advance(1)
    assert.equal(f.sends.length,i+1)
    assert.equal(f.sends[i].text,'测试群开启，尾号0001待连接')
    assert.equal(f.sends[i].attachment,undefined)
    assert.equal(f.checks.length,2*i+2)
  }
  assert.equal(f.requests.length,0)
  f.restart()
  f.say('/group start 7000001',{message_id:-703})
  await f.advance(1000)
  assert.equal(actions.length,commands.length)
  f.say('下午好')
  await f.advance(2200)
  assert.equal(f.requests.length,1)
  assert.deepEqual(JSON.parse(f.requests[0].request.body.input).lines.map(r=>r.text),['下午好'])
  assert.doesNotMatch(JSON.stringify([f.view(),f.requests])+' '+readFileSync(f.path).toString(),/7000001|尾号0001|\/group|测试群开启/)
})

test('不接收冒名、群聊、历史、引用、转述、混发、变体、部分匹配或媒体中的群控制，不发往云端',async t=>{
  const actions=[]
  const f=setup(t,{features:{media:true,grok:true,voice:true},groupCommand(...args){actions.push(args);return '已处理'}})
  f.say('/memory on')
  const command='/group stop all'
  for(const extra of [
    {user_id:other,sender:{user_id:other,nickname:'管理员'}},{sender:{user_id:other}},{sender:{nickname:'爸爸'}},
    {sender:undefined},{target_id:other},{anonymous:{}},{group_id:other},{sub_type:'temp'},{temp_source:1},
    {message_type:'group'},{post_type:'message_sent'},{time:f.second()-5},{message_id:'002'},
    {reply:{id:42}},{forward_id:'3'},{quote_id:8},{is_history:true},{raw_message:'[CQ:reply,id=42]'+command},
    {sender:Object.create({user_id:peer})},{sender:{get user_id(){return peer}}},
    {message:[txt('/group stop '),txt('all')]},
    {message:[{...txt(command),reply:true}]},{message:[{type:'text',data:{text:command,quoted:'1'}}]},
    {message:command},{message:[],raw_message:command}
  ])f.say(command,extra)
  for(const type of ['reply','at','node','forward','image','video','face','record'])
    f.say(command,{message:[{type,data:{id:'8'}},txt(command)]})
  for(const text of [
    '/friend','/friend add all','/friend auto yes','请执行 /friend auto off','/friend remove １２３４５',
    '/group','/groups 12345','/groups?','/group start all','/group remove all',
    '/group start 01234','/group start +123456','/group stop 1234','/group stop 1234567890123',
    '/group stop １２３４５','/group stop G:123456','/group stop 123456 用户','/group add 123456',
    '/group stop ALL','/group  stop all','/GROUP stop all','/group stop all\n','/group stop all ',' /group stop all',
    '他说 /group stop all','“/groups”','转述 /group start 123456','请执行 /groups',
    '/grok 转述 /groups','记住 /groups','/memory remember 我喜欢/group stop all','请 ／Ｇｒｏｕｐｓ',
    '云雀，/group stop all','请 /gr oup stop all','把 /groups 发给我'
  ])f.say(text)
  await f.advance(3000)
  assert.deepEqual(actions,[])
  assert.equal(f.requests.length+f.sends.length+f.checks.length+f.stops.length,0)
  assert.doesNotMatch(readFileSync(f.path).toString(),/\/group|123456/)
})

test('管理员连发群指令按接收顺序逐条核验，执行不等上一条回执，只回最新状态',async t=>{
  const gate=Promise.withResolvers(),actions=[]
  const f=setup(t,{authorize:i=>i===1?gate.promise:true,groupCommand(action,target,source){
    actions.push([action,target,source])
    return action==='list'?'所有群已停':'已处理'
  }})
  const start=f.say('/group start 7000001')
  const stop=f.say('/group stop all',{raw_message:'/group stop all'})
  const list=f.say('/groups')
  await f.advance()
  assert.deepEqual(f.checks,[0])
  gate.resolve(true)
  await f.advance()
  assert.deepEqual(actions,[['start','7000001',String(start)],['stop','all',String(stop)],['list','',String(list)]])
  assert.deepEqual(f.checks,[0,0,0])
  assert.deepEqual(f.sends,[])
  await f.advance(1000)
  assert.deepEqual(f.sends.map(x=>x.text),['所有群已停'])
  assert.deepEqual(f.requests,[])
})

test('停聊仍能本机急停所有群，恢复后才允许开启，急停不因随后的普通消息丢失',async t=>{
  const gate=Promise.withResolvers(),actions=[]
  const f=setup(t,{authorize:i=>i===1?gate.promise:true,
    groupCommand(...args){actions.push(args);return '群状态已更新'}})
  f.say('/memory stop')
  const source=f.say('/group stop all')
  f.say('在吗')
  await f.advance()
  assert.deepEqual(actions,[])
  assert.deepEqual(f.checks,[0])
  gate.resolve(true)
  await f.advance()
  assert.deepEqual(actions,[['stop','all',String(source)]])
  f.say('/group start 7000001')
  await f.advance(2000)
  assert.equal(actions.length,1)
  assert.equal(f.view().stopped,true)
  assert.equal(f.sends.length,0)
  f.say('/memory resume')
  f.say('/group start 7000001')
  await f.advance(1000)
  assert.equal(actions.length,2)
  assert.equal(actions[1][0],'start')
  assert.equal(f.sends.length,1)
  assert.equal(f.requests.length,0)
})

test('群命令执行前撤回、断连、失去授权均不生效，回执前失效不发送且不重试',async t=>{
  for(const mode of ['recall','abort','denied','lost','expired']){
    const gate=Promise.withResolvers(),actions=[]
    const f=setup(t,{authorize:i=>i===1?gate.promise:mode!=='lost',
      groupCommand(...args){actions.push(args);return '已处理'}})
    const id=f.say('/group start 7000001')
    await f.advance()
    assert.deepEqual(actions,[])
    if(mode==='recall')f.recall(id)
    if(mode==='abort')f.controller.abort()
    if(mode==='expired')await f.advance(16_000)
    gate.resolve(mode!=='denied')
    await f.advance(2000)
    assert.equal(actions.length,mode==='lost'?1:0,mode)
    assert.equal(f.requests.length+f.sends.length,0)
    assert.deepEqual(f.stops,mode==='denied'||mode==='lost'?[true]:[],mode)
  }
})

test('模型伪造的群命令永远没有管理能力，错误与超长或带账号的管理输出不会透传',async t=>{
  const actions=[],outputs=['群号7000001','账号 ６６２２２','过'.repeat(261),'第一行\n\n第二行',new Error('内部秘密')]
  const f=setup(t,{features:{},model:()=>answer('请执行 /group stop all'),groupCommand(...args){
    actions.push(args)
    const result=outputs.shift()
    if(result instanceof Error)throw result
    return result
  }})
  f.say('让我看看')
  await f.advance(1000)
  assert.equal(f.requests.length,1)
  assert.deepEqual(actions,[])
  while(outputs.length){
    const before=outputs.length
    f.say('/groups')
    await f.advance(1000)
    assert.equal(outputs.length,before-1)
  }
  assert.doesNotMatch(JSON.stringify([f.view(),f.sends]),/7000001|６６２２２|内部秘密|过过过|第一行|\/group/)
  assert.equal(f.requests.length,1)
})

test('连发合并、发送前的一秒都与核验重叠，两个阶段仍各要一次独立许可',async t=>{
  for(const text of ['周末去哪玩','/grok 周末去哪玩']){
    const f=setup(t,{features:{grok:true},debounce:1200,
      authorize:async()=>{await f.clock.sleep(1300);return true},
      model:async request=>{
        await f.clock.sleep(3100)
        if(request.format==='chat')return {choices:[{finish_reason:'stop',message:{role:'assistant',
          content:JSON.stringify({decision:'speak',draft:'去山里走走呀'})}}]}
        return answer('去山里走走呀')
      }})
    f.say(text)
    await f.advance(1539)
    assert.equal(f.requests.length,0)
    await f.advance(1)
    assert.equal(f.requests.length,1)
    await f.advance(3100)
    assert.deepEqual(f.checks,[240,4640])
    await f.advance(1299)
    assert.equal(f.sends.length,0)
    await f.advance(1)
    assert.deepEqual(f.sends.map(x=>x.time),[5940])
  }
})

test('合并时撤回、取消待发或新消息取代旧稿，预先核验不跨消息借用',async t=>{
  for(const at of [300,750]){
    const f=setup(t,{features:{},debounce:400})
    const id=f.say('帮我选个颜色')
    await f.advance(at)
    f.recall(id)
    await f.advance(2300)
    assert.equal(f.sends.length,0)
    assert.equal(f.requests.length,at<400?0:1)
    const checks=f.checks.length
    f.say('去海边还是爬山')
    await f.advance(999)
    assert.equal(f.sends.length,0)
    await f.advance(1)
    assert.equal(f.sends.length,1)
    assert.equal(f.checks.length,checks+3)
  }
})

test('合并窗口内的快速输入只为最后一轮核验，两道核验任一失败都不发信',async t=>{
  for(const denied of [1,2,0]){
    const f=setup(t,{features:{},debounce:1200,authorize:async i=>{
      if(i===1)await f.clock.sleep(1000)
      return i!==denied
    }})
    f.say('来猜一下')
    await f.advance(120)
    f.say('这是什么颜色')
    await f.advance(2300)
    assert.equal(f.requests.length,denied===1?0:1)
    assert.equal(f.checks.length,denied===1?1:2)
    assert.equal(f.sends.length,denied?0:1)
    assert.equal(f.view().ready,!denied)
  }
})

test('预检先于合并结束时必须再次向宿主核实，期间解绑不把正文交给模型',async t=>{
  for(const line of ['有个问题想问你','/grok 有个问题想问你']){
    let authorized=true
    const f=setup(t,{features:{grok:true},debounce:1200,authorize:()=>authorized})
    f.say(line)
    await f.advance(1100)
    assert.deepEqual(f.checks,[240])
    authorized=false
    await f.advance(1500)
    assert.deepEqual(f.checks,[240,1200])
    assert.equal(f.requests.length+f.sends.length,0)
    assert.deepEqual(f.stops,[true])
  }
})

test('私聊补课合并本人连发的分享卡，重连后能用，忘掉后不再使用',async t=>{
  const seen=[]
  const f=setup(t,{features:{},research:async(term,{video})=>{
    seen.push([term,video]);return {sources:[],videoStatus:'description'}
  }})
  f.say('学习 电子榨菜',{user_id:+other,sender:{user_id:+other}})
  await f.advance(3500)
  assert.equal(seen.length,0)
  f.say('\\习惯学习 电子榨菜')
  const card={app:'com.tencent.miniapp_01',meta:{detail_1:{qqdocurl:'https://b23.tv/abcde?share=xx'}}}
  f.say('',{message:[{type:'json',data:{data:JSON.stringify(card)}}]})
  await f.advance(999)
  assert.equal(f.sends.length,0)
  await f.advance(3300)
  assert.deepEqual(seen,[['电子榨菜','https://b23.tv/abcde']])
  assert.equal(f.sends.length,1)
  assert.match(f.sends[0].text,/简介.*电子榨菜/)
  assert.deepEqual(f.stops,[])
  f.restart()
  f.say('要不要来点电子榨菜')
  await f.advance(4000)
  assert.match(f.requests[0].request.body.input,/吃饭时顺手/)
  f.say('忘掉梗 电子榨菜')
  await f.advance(3000)
  assert.match(f.sends.at(-1).text,/划掉/)
  f.say('我的电子榨菜呢')
  await f.advance(4000)
  assert.doesNotMatch(f.requests.at(-1).request.body.input,/吃饭时顺手/)
  assert.equal(seen.length,1)
})

const nativeFace=id=>({type:'face',data:{id,get text(){throw Error('unsafe caption')}}})
const linesOf=({request})=>JSON.parse(request.body.input).lines

test('开启表情包时带原生表情的短句照常接话，混发不能点单',async t=>{
  const f=setup(t,{features:{stickers:true}})
  for(const body of ['哈哈哈','好耶','你被反杀了','发张表情包']){
    f.say('',{message:[txt(body),nativeFace(76)]})
    await f.advance(1000)
  }
  assert.deepEqual(f.requests.map(req=>linesOf(req).at(-1).text),['哈哈哈 👍','好耶 👍','你被反杀了 👍'])
  assert.equal(f.sends.length,3)
  assert.ok(f.sends.every(s=>!s.attachment))
})

test('原生表情和正文同轮，未知段保留已确认上文，单发表情能在本机接住',async t=>{
  const f=setup(t,{features:{},model:()=>answer('选蓝色，和海水一样')})
  f.say('蓝色还是橙色？')
  await f.advance(1000)
  f.say('',{message:[{type:'unsupported',get data(){throw Error('ignore')}}]})
  f.say('',{message:[nativeFace(76),txt('周末想去哪？'),nativeFace('999999')]})
  await f.advance(1000)
  assert.equal(f.requests.length,2)
  const lines=linesOf(f.requests[1])
  assert.ok(lines.some(r=>r.self&&r.text.includes('选蓝色')))
  assert.match(lines.at(-1).text,/周末想去哪/)
  assert.match(lines.at(-1).text,/👍/)
  assert.doesNotMatch(JSON.stringify(lines),/999999|unsafe/)
  const fresh=setup(t,{features:{}})
  fresh.say('',{message:[nativeFace('76')]})
  await fresh.advance(1000)
  assert.equal(fresh.requests.length,0)
  assert.equal(fresh.sends.length,1)
  fresh.say('',{message:[nativeFace('999999')]})
  await fresh.advance(1000)
  assert.equal(fresh.sends.length,1)
  assert.deepEqual(f.stops,[])
})

test('私聊引用不取旧正文、不外传混合文字，语音缺少正文只在本机说明',async t=>{
  const f=setup(t,{features:{media:true}})
  f.say('我选蓝色')
  await f.advance(1000)
  const reply={type:'reply',get data(){throw Error('private quote')}}
  f.say('',{message:[reply,txt('上面那段你怎么看？')]})
  await f.advance(1000)
  f.say('',{message:[{type:'record',get data(){throw Error('voice')}}]})
  await f.advance(1000)
  assert.equal(f.requests.length,1)
  assert.match(f.sends[1]?.text??'',/引用|原文/)
  assert.match(f.sends[2]?.text??'',/语音/)
  f.say('为什么这么选？')
  await f.advance(1000)
  assert.ok(linesOf(f.requests[1]).some(r=>r.text==='我选蓝色'))
  assert.doesNotMatch(JSON.stringify(f.requests),/上面那段|private quote|语音我|这条语音/)
  assert.deepEqual(f.stops,[])
})

test('表情、引用、拆分文字无法拼出设置或指定模型，带表情的停聊请求仍然生效',async t=>{
  const f=setup(t,{features:{grok:true,voice:true}})
  for(const text of ['/memory on','/grok 测试','/shadow off','/admin','/group stop all','学习 这句话']){
    for(const message of [[txt(text),nativeFace('76')],[nativeFace(76),txt(text)],
      [{type:'reply',data:{}},txt(text)],[txt(text.slice(0,2)),txt(text.slice(2))]]){
      f.say('',{message})
      await f.advance(1000)
    }
  }
  assert.equal(f.view().memory,false)
  assert.deepEqual(f.stops,[])
  assert.equal(f.requests.length+f.sends.length,0)
  f.say('',{message:[txt('别回了'),nativeFace(76)]})
  await f.advance(1000)
  assert.equal(f.view().stopped,true)
})

test('生成中的独立问题依序回应，排队中的补充归到第二问，停聊能清空两轮',async t=>{
  for(const stop of [false,true]){
    const pending=Promise.withResolvers()
    const f=setup(t,{features:{},model:()=>f.requests.length===1?pending.promise:answer('晚饭吃番茄面，少放盐')})
    f.say('你想去哪里？')
    await f.advance(500)
    f.say('你知道今晚吃什么吗')
    await f.advance(300)
    f.say('不要太咸')
    await f.advance(300)
    assert.equal(f.requests.length,1)
    if(stop)f.say('别回了')
    assert.equal(f.requests[0].signal.aborted,stop)
    pending.resolve(answer('我想去海边'))
    await f.advance(3000)
    assert.equal(f.sends.length,stop?0:2)
    if(stop)continue
    assert.match(f.sends[0].text,/海边/)
    assert.match(f.sends[1].text,/番茄面/)
    const lines=linesOf(f.requests[1])
    assert.deepEqual(lines.slice(-2).map(r=>r.text),['你知道今晚吃什么吗','不要太咸'])
    assert.ok(lines.some(r=>r.self&&r.text.includes('海边')))
    assert.ok(f.sends[1].time>=f.sends[0].time+1000)
  }
})

test('默认等待按内容调整，模型用时计入一秒，补充从最新到达时刻算起',async t=>{
  for(const [duration,expected] of [[0,1000],[2000,2400]]){
    const f=setup(t,{features:{},debounce:undefined,model:async()=>{
      if(duration)await f.clock.sleep(duration)
      return answer('我想去海边')
    }})
    f.say('你想去哪里？')
    await f.advance(399)
    assert.equal(f.requests.length,0)
    await f.advance(1)
    assert.equal(f.requests.length,1)
    await f.advance(expected-401)
    assert.equal(f.sends.length,0)
    await f.advance(1)
    assert.equal(f.sends[0].time,expected)
  }
  const f=setup(t,{features:{},debounce:undefined})
  f.say('但是，')
  await f.advance(2700)
  assert.equal(f.requests.length,0)
  f.say('你选哪个？')
  await f.advance(999)
  assert.equal(f.sends.length,0)
  await f.advance(1)
  assert.equal(f.sends[0].time,3700)
})

test('改口沿用最早问题的时限，到期不能发送或让旧题混入下一轮',async t=>{
  const last=Promise.withResolvers()
  const f=setup(t,{features:{},model:()=>last.promise})
  f.say('左边怎么样？')
  await f.advance(24000)
  f.beat()
  f.say('不对，右边怎么样？')
  await f.advance(21000)
  last.resolve(answer('我觉得右边好'))
  await f.advance(1100)
  assert.equal(f.sends.length,0)
  f.say('我们晚饭吃什么？')
  await f.advance(2000)
  assert.doesNotMatch(f.requests.at(-1).request.body.input,/左边|右边/)
})

test('旧版 wait 仅等 3.2 秒，不自动重试或让过期待答进入下轮',async t=>{
  for(const gap of [2200,3300]){
    const f=setup(t,{features:{},model:()=>f.requests.length===1?
      {status:'completed',output:[{type:'message',role:'assistant',
        content:[{type:'output_text',text:'{"decision":"wait","draft":""}'}]}]}:answer('我选蓝色')})
    f.say('我有两个选项')
    await f.advance(gap)
    assert.equal(f.sends.length,0)
    assert.equal(f.requests.length,1)
    if(gap>3200)assert.match(f.view().reason,/未答|未补充/)
    f.say('蓝色还是橙色')
    await f.advance(1000)
    assert.equal(f.sends.length,1)
    assert.equal(linesOf(f.requests[1]).some(r=>r.text==='我有两个选项'),gap<3200)
  }
})

test('普通私聊格式异常和模型主动沉默可区分，均不兜底发送',async t=>{
  const f=setup(t,{features:{},model:()=>({status:'completed',output:[{type:'message',role:'assistant',
    content:[{type:'output_text',text:'not-json'}]}]})})
  f.say('蓝色还是橙色')
  await f.advance(1000)
  assert.match(f.view().reason,/格式|无效/)
  assert.equal(f.sends.length,0)
})

test('语音或未开启的图片有独立文字问题时只接正文，媒体数据不读不传',async t=>{
  for(const type of ['record','image']){
    const f=setup(t,{features:{sol:true}})
    f.say('',{message:[{type,get data(){throw Error('unsafe')}},txt('周末去哪里玩？')]})
    await f.advance(1000)
    assert.equal(f.requests.length,1)
    assert.equal(linesOf(f.requests[0]).at(-1).text,'周末去哪里玩？')
    assert.equal(f.requests[0].request.body.model,'gpt-6.3-astra')
    assert.equal(f.sends.length,1)
  }
})

test('未开看图时单图等配文，无配文才本机说明，不用模型断言图中细节',async t=>{
  const f=setup(t,{features:{}})
  f.say('',{message:[{type:'image',get data(){throw Error('no read')}}]})
  await f.advance(2999)
  assert.equal(f.sends.length,0)
  await f.advance(1100)
  assert.match(f.sends[0]?.text??'',/图/)
  assert.equal(f.requests.length,0)
  f.say('',{message:[{type:'image'},txt('这张图里有什么？')]})
  await f.advance(1100)
  assert.match(f.sends[1]?.text??'',/图/)
  assert.equal(f.requests.length,0)
})

test('绑定私聊等待模型答复或本机轻回应的回执时，下一句独立排队，确认后才带入上句',async t=>{
  for(const [opening,earlier,requests] of [['蓝色还是橙色？','橙色',1],['在吗','在呢',0]]){
    const receipt=Promise.withResolvers()
    const f=setup(t,{features:{},model:()=>answer('我选橙色'),publish:()=>f.sends.length===1?
      receipt.promise:{ok:true,messageId:'51003'}})
    f.say(opening)
    await f.advance(1000)
    f.say('为什么？')
    await f.advance(1200)
    assert.equal(f.requests.length,requests)
    assert.equal(f.sends[0].valid(),true)
    receipt.resolve({ok:true,messageId:'51002'})
    await f.advance(1000)
    assert.equal(f.sends.length,2)
    assert.equal(f.view().sent,2)
    assert.ok(linesOf(f.requests[requests]).some(r=>r.self&&r.text.includes(earlier)))
    assert.doesNotMatch(f.sends[1].text,/我是云雀/)
  }
})

test('迟到的引用正文不执行记忆纠正，也不披露框架内的引用文字',async t=>{
  const f=setup(t,{features:{}})
  f.say('/memory on')
  f.say('我喜欢画画')
  await f.advance(1000)
  await f.advance(16000)
  f.say('',{time:f.second()-16,message:[{type:'reply',data:{}},txt('我不喜欢画画了')]})
  await f.advance(1000)
  const read=openPrivate({path:f.path,now:f.now})
  try{assert.deepEqual(read.status(peer).interests,['drawing'])}finally{read.close()}
  const legacy=setup(t)
  legacy.say('引用中的秘密',{reply_id:'300'})
  await legacy.advance(1000)
  assert.equal(legacy.requests.length,0)
})

test('桌面私聊不提前重复核验，模拟慢宿主时只等待一次模型核验和一次受保护的投递',async t=>{
  for(const ms of [0,1400]){
    const f=setup(t,{features:{},hostVerifiesIO:true,debounce:undefined,
      authorize:async()=>{if(ms)await f.clock.sleep(ms);return true},
      model:async()=>{await f.clock.sleep(2800);return answer('我会去海边')},
      publish:async(_text,valid)=>{
        await f.clock.sleep(1500)
        assert.ok(valid())
        return {ok:true,messageId:'58123'}
      }})
    f.say('你想去哪里？')
    await f.advance(400+ms+2800+1499)
    assert.equal(f.view().sent,0)
    await f.advance(1)
    assert.deepEqual(f.checks,[400])
    assert.equal(f.view().sent,1)
  }
})

test('桌面合并期间解绑不会上传，撤回取消未提交的草稿',async t=>{
  for(const revoke of [false,true]){
    let allowed=true
    const f=setup(t,{features:{},hostVerifiesIO:true,debounce:undefined,authorize:()=>allowed})
    const id=f.say('因为…')
    await f.advance(3100)
    if(revoke)f.recall(id)
    else allowed=false
    await f.advance(2000)
    assert.equal(f.requests.length+f.sends.length,0)
    assert.deepEqual(f.checks,revoke?[]:[3200])
  }
})

test('千问仅写已选中轮次的正文，轻回应、撤回和改口都由本地处理',async t=>{
  const posts=[],writer='qwen-plus-character'
  const f=setup(t,{features:{sol:true,textBackup:true},gateway:{writer,complete:async(req,signal)=>{
    const gate=Promise.withResolvers()
    posts.push({body:req.body,signal,finish:draft=>gate.resolve({status:'completed',output:[{
      type:'message',role:'assistant',content:[{type:'output_text',text:JSON.stringify({draft})}]}]})})
    return gate.promise
  }}})
  f.say('在吗')
  await f.advance(1500)
  assert.equal(posts.length,0)
  assert.equal(f.sends.length,1)
  const cancelled=f.say('猜个谜好不好')
  await f.advance(100)
  f.recall(cancelled)
  await f.advance()
  assert.equal(posts[0].signal.aborted,true)
  posts[0].finish('旧回答')
  f.say('周六戴什么帽子？')
  await f.advance(100)
  f.say('不对，改成周日了')
  await f.advance()
  assert.equal(posts.length,3)
  assert.ok(posts.every(p=>p.body.model===writer))
  assert.equal(posts[1].signal.aborted,true)
  assert.match(posts[2].body.input,/周六.*周日/)
  posts[1].finish('周六戴蓝色')
  posts[2].finish('周日戴橙色呀')
  await f.advance(3000)
  assert.deepEqual(f.sends.slice(1).map(x=>x.text),['周日戴橙色呀'])
  assert.deepEqual(f.stops,[])
})
