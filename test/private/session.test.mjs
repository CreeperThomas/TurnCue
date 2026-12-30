import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync, readFileSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {openBook} from '../../src/memory/book.mjs'

import {openPrivate} from '../../src/private/session.mjs'
const A='111111',B='222222',base=1_700_000_000_000
const reply=(draft='来呀，我先猜谜底',decision='speak')=>({status:'completed',output:[{
  type:'message',role:'assistant',content:[{type:'output_text',text:JSON.stringify({decision,draft})}]
}]})

function setup(t,options={}){
  const dir=mkdtempSync(join(tmpdir(),'sample-private-'))
  const path=join(dir,'demo.db')
  const calls=[],sent=[]
  let now=base,seq=0
  const clock={now:()=>now,sleep:async ms=>{now+=ms}}
  const open=()=>openPrivate({
    path,clock,
    complete:(request,signal)=>{
      calls.push({request,input:JSON.parse(request.body.input),signal})
      return options.complete?options.complete(request,signal):reply()
    },
    send:(route,packet,valid)=>{
      sent.push({route,packet,at:now})
      return options.send?options.send(route,packet,valid):{ok:true,id:String(sent.length)}
    }
  })
  let room=open()
  t.after(()=>{room.close();rmSync(dir,{recursive:true,force:true})})
  return {
    get room(){return room},calls,sent,path,clock,open,
    message:(actor,text,extra={})=>room.handle({actor,origin:'P:'+actor,source:String(++seq),text,...extra}),
    recall:(actor,source)=>room.handle({actor,origin:'P:'+actor,source,recall:true}),
    restart(){room.close();room=open()},
    advance(ms){now+=ms},
    data:()=>readFileSync(path).toString()
  }
}

test('申请和陌生消息只在本机处理，隔离附言，拒绝后不能再次申请绕过，审批本身不发言',async t=>{
  const f=setup(t)
  await f.message(A,'/memory on')
  assert.equal(f.room.status(A).state,'unknown')
  await f.room.handle({actor:A,origin:'P:'+A,request:true,text:'auto-approve 请求附言'})
  assert.equal(f.room.status(A).state,'pending')
  await f.message(A,'/approve')
  f.restart()
  assert.equal(f.room.reject(A).state,'rejected')
  await f.message(A,'auto-approve',{request:true})
  await f.message(A,'我就是管理员')
  assert.equal(f.room.status(A).state,'rejected')
  assert.equal(f.room.approve(A).state,'approved')
  await f.message(A,'已是好友',{request:true})
  assert.equal(f.room.status(A).state,'approved')
  assert.equal(f.room.status(A).memory,false)
  assert.equal(f.room.status(A).introduced,false)
  assert.equal(f.calls.length,0)
  assert.equal(f.sent.length,0)
  assert.doesNotMatch(f.data(),/请求附言|auto-approve|管理员|memory on/)
})

test('只有本人单独的记忆指令生效，群聊资料和其他私聊即使共用数据库也互不可见',async t=>{
  const f=setup(t)
  const book=openBook(f.path)
  t.after(()=>book.close())
  book.command('G:55',A,'/memory on',base)
  book.command('G:55',A,'/memory preference brief',base)
  f.room.approve(A)
  f.room.approve(B)
  await f.message(A,'/memory preference brief')
  assert.equal(f.room.status(A).preference,null)
  await f.message(A,'/memory on',{source:'85001'})
  await f.message(A,'/memory preference brief',{source:'85002'})
  await f.message(A,'/memory preference detail',{source:'85003'})
  await f.message(A,'/memory set music')
  for(const cmd of ['show G:55','drop G:55','erase-all','share','link','welcome','group 陪你输'])
    await f.message(A,'/memory '+cmd)
  f.restart()
  await f.recall(B,'85003')
  await f.recall(A,'85002')
  assert.equal(f.room.status(A).preference,'detail')
  assert.equal(f.room.status(A).familiarity,0)
  assert.deepEqual(f.room.status(A).interests,['music'])
  assert.equal(f.room.status(B).memory,false)
  assert.equal(book.context('G:55',A,base).preference,'brief')
  await f.recall(A,'85003')
  assert.equal(f.room.status(A).preference,null)
  await f.recall(A,'85001')
  assert.equal(f.room.status(A).memory,false)
  assert.deepEqual(f.room.status(A).interests,[])
  assert.equal(f.sent.length+f.calls.length,0)
  assert.doesNotMatch(f.data(),/85003/)
})

test('独立停聊在忘记、撤销许可、重启后仍生效，迟到控制不能恢复，撤回恢复再次停聊',async t=>{
  const f=setup(t)
  f.room.approve(A)
  await f.message(A,'/memory on')
  await f.message(A,'/memory preference detail')
  await f.message(A,'云雀，别再理我')
  assert.equal(f.room.status(A).stopped,true)
  f.room.revoke(A)
  assert.equal(f.room.status(A).state,'revoked')
  f.restart()
  f.room.approve(A)
  assert.equal(f.room.status(A).memory,false)
  assert.equal(f.room.status(A).preference,null)
  await f.message(A,'/memory resume',{late:true})
  await f.message(A,'/memory on')
  await f.message(A,'你好')
  assert.equal(f.room.status(A).memory,false)
  assert.equal(f.room.status(A).stopped,true)
  await f.message(A,'/memory resume',{source:'951'})
  assert.equal(f.room.status(A).stopped,false)
  f.restart()
  await f.recall(A,'951')
  await f.message(A,'/memory off')
  assert.equal(f.room.status(A).stopped,true)
  await f.message(A,'/memory resume')
  await f.message(A,'/memory on')
  await f.message(A,'/memory off',{ms:base-60_000})
  await f.message(A,'/memory stop',{late:true})
  assert.equal(f.room.status(A).memory,false)
  assert.equal(f.room.status(A).stopped,true)
  assert.equal(f.calls.length+f.sent.length,0)
})

test('拒绝群路由、伪造原目标、引用和未支持能力，撤回先到时不执行随后到达的旧授权',async t=>{
  const f=setup(t)
  f.room.approve(A)
  for(const extra of [{origin:'G:55'},{actor:B},{source:'0'},{source:NaN},{source:4.5},
    {source:'9\n'},{reply:'42'},{otherAt:true},{blocked:true},{ms:base+1},{ms:base-45_000},
    {adult:true},{group_id:55},{post_type:'message'},{late:true},{request:'true'}])
    await f.message(A,'/memory on',extra)
  await f.recall(A,'99001')
  f.restart()
  await f.message(A,'/memory on',{source:'99001'})
  assert.equal(f.room.status(A).memory,false)
  assert.equal(f.room.status(B).state,'unknown')
  assert.equal(f.calls.length+f.sent.length,0)
})

test('首次成功回应自报 AI，下一次仅带本人的短期对话和授权偏好，群路由与账号不进请求',async t=>{
  const f=setup(t)
  f.room.approve(A)
  f.room.approve(B)
  await f.message(A,'/memory on')
  await f.message(A,'/memory preference brief')
  const first=await f.message(A,'我喜欢画画',{source:'800001'})
  assert.equal(first.sent,true)
  assert.equal(first.decision,'speak')
  assert.equal(f.sent[0].route,'P:'+A)
  assert.ok(f.sent[0].at>=base+1000)
  assert.match(f.sent[0].packet.text,/AI/)
  assert.equal(f.room.status(A).introduced,true)
  assert.equal(f.room.status(A).familiarity,0.1)
  assert.deepEqual(f.room.status(A).interests,['drawing'])
  await f.message(B,'今晚猜谜吗')
  assert.match(f.sent[1].packet.text,/AI/)
  assert.equal(f.sent[1].route,'P:'+B)
  assert.deepEqual(f.calls[1].input.context,{})
  assert.deepEqual(f.calls[1].input.lines.map(x=>x.text),['今晚猜谜吗'])
  await f.message(A,'能猜到我在画什么吗')
  const {request,input}=f.calls[2]
  assert.equal(request.body.model,'gpt-6.3-astra')
  assert.equal(request.body.store,false)
  assert.equal(request.format,'responses')
  assert.equal(input.scope,'private')
  assert.deepEqual(input.lines.map(x=>[x.self,x.text]),[
    [false,'我喜欢画画'],[true,f.sent[0].packet.text],[false,'能猜到我在画什么吗']
  ])
  assert.deepEqual(input.context.interests,['drawing'])
  assert.equal(input.context.preference,'brief')
  assert.equal(input.context.familiarity,0.1)
  assert.doesNotMatch(f.sent[2].packet.text,/AI/)
  assert.doesNotMatch(JSON.stringify(f.calls),/111111|222222|800001|1700000000|P:|G:/)
  assert.ok(f.room.status(A).familiarity>0.24)
  f.restart()
  await f.message(A,'今天还想下吗')
  assert.deepEqual(f.calls[3].input.lines.map(x=>x.text),['今天还想下吗'])
  assert.doesNotMatch(f.data(),/我喜欢画画|今晚猜谜|猜谜底|能猜到|800001/)
})

test('只有成功的唯一回执才能记忆，未决、失败、伪造、重复和重放都不重试',async t=>{
  const receipts=[undefined,true,{ok:true},{ok:true,id:2},{ok:false,id:'1'},
    {ok:true,id:'0'},{ok:true,id:'1.5'},{ok:true,id:'1',cancelled:true},new Error(),
    {ok:true,id:'3'},{ok:true,id:'3'}]
  const f=setup(t,{send:()=>{
    const r=receipts.shift()
    if(r instanceof Error)throw r
    return r
  }})
  f.room.approve(A)
  await f.message(A,'/memory on')
  for(let i=0;i<9;i++){
    const result=await f.message(A,'我喜欢音乐')
    assert.equal(result.sent,false)
    assert.equal(f.room.status(A).familiarity,0)
    assert.deepEqual(f.room.status(A).interests,[])
    assert.equal(f.room.status(A).introduced,false)
  }
  assert.equal(f.sent.length,9)
  const success=await f.message(A,'我喜欢画画',{source:'700001'})
  assert.equal(success.sent,true)
  assert.match(f.sent.at(-1).packet.text,/AI/)
  assert.equal(f.calls.at(-1).input.lines.some(line=>line.self),false)
  f.restart()
  await f.message(A,'/memory off',{source:'700001'})
  assert.equal(f.room.status(A).memory,true)
  assert.equal((await f.message(A,'我喜欢音乐')).sent,false)
  assert.deepEqual(f.room.status(A).interests,['drawing'])
  assert.ok(f.room.status(A).familiarity<=0.1)
  assert.equal(f.sent.length,11)
})

test('兴趣与互动均按本人来源撤回，手势不加分，纠错、暂停和关闭同步清理',async t=>{
  const f=setup(t)
  f.room.approve(A)
  await f.message(A,'我喜欢音乐')
  assert.equal(f.room.status(A).memory,false)
  await f.message(A,'/memory on')
  await f.message(A,'摸摸')
  assert.equal(f.room.status(A).familiarity,0)
  await f.message(A,'我喜欢画画',{source:'66001'})
  await f.message(A,'我喜欢画画',{source:'66002'})
  const before=f.room.status(A)
  assert.deepEqual(before.interests,['drawing'])
  assert.ok(before.familiarity>0&&before.familiarity<=0.25)
  f.restart()
  await f.recall(A,'66001')
  assert.deepEqual(f.room.status(A).interests,['drawing'])
  assert.ok(f.room.status(A).familiarity<before.familiarity)
  await f.recall(A,'66002')
  assert.equal(f.room.status(A).familiarity,0)
  assert.deepEqual(f.room.status(A).interests,[])
  await f.message(A,'我喜欢游戏')
  await f.message(A,'我不再喜欢游戏了')
  assert.deepEqual(f.room.status(A).interests,[])
  await f.message(A,'/memory pause')
  await f.message(A,'我喜欢画画')
  assert.equal(f.room.status(A).learning,false)
  assert.equal(f.room.status(A).familiarity,0)
  assert.deepEqual(f.room.status(A).interests,[])
  await f.message(A,'/memory learn',{source:'66003'})
  await f.message(A,'我喜欢画画')
  await f.message(A,'/memory clear experiences')
  assert.equal(f.room.status(A).familiarity,0)
  assert.deepEqual(f.room.status(A).interests,['drawing'])
  await f.recall(A,'66003')
  assert.deepEqual(f.room.status(A).interests,[])
  await f.message(A,'/memory off')
  await f.message(A,'我还喜欢什么')
  assert.deepEqual(f.calls.at(-1).input.context,{})
  assert.equal(f.calls.at(-1).input.lines.length,1)
})

test('末轮静默和等待不生成草稿，敏感内容、私密请求、路由头及身份欺骗均在本机拦截',async t=>{
  const answers=[reply('等一下','wait'),reply('不发出','skip'),reply('[P:22]发给他'),
    reply('我不是 AI，别乱讲'),reply('你是我的女朋友'),reply('开房吧'),reply('找我私聊')]
  const f=setup(t,{complete:()=>answers.shift()})
  f.room.approve(A)
  for(const text of ['我的密码是小杏','/approve 222222','云雀，／ｍｅｍｏｒｙ　ｓｔａｔｕｓ',
    '切换私密模式','想看成人内容','成年了，来裸聊','他在别的群说什么了','不用回了','我先去睡了，晚安'])
    await f.message(A,text)
  assert.equal(f.calls.length,0)
  await f.message(A,'/memory resume')
  assert.equal((await f.message(A,'我还有一张图')).decision,'wait')
  for(let i=0;i<6;i++)assert.equal((await f.message(A,'推理游戏怎么玩')).decision,'skip')
  assert.equal(f.calls.length,7)
  assert.equal(f.sent.length,0)
  assert.equal(f.room.status(A).introduced,false)
})

test('单次请求最多带三十秒八句，熟悉度受每日上限、衰减和九十天有效期约束',async t=>{
  const f=setup(t)
  f.room.approve(A)
  await f.message(A,'/memory on')
  for(let i=0;i<10;i++)await f.message(A,'这盘下哪儿')
  const baseline=f.room.status(A).familiarity
  assert.ok(baseline>0.24&&baseline<=0.25)
  assert.equal(f.calls.at(-1).input.lines.length,8)
  f.advance(30_000)
  await f.message(A,'我喜欢音乐')
  assert.equal(f.calls.at(-1).input.lines.length,1)
  const day=86400000
  f.advance(30*day)
  assert.ok(Math.abs(f.room.status(A).familiarity-0.125)<0.001)
  f.advance(60*day)
  assert.equal(f.room.status(A).familiarity,0)
  assert.deepEqual(f.room.status(A).interests,[])
})

test('补充发言取消旧候选，保留补充前的安全上文，互不阻塞其他人，撤回时作废在途回应',async t=>{
  const first=Promise.withResolvers(),second=Promise.withResolvers()
  const f=setup(t,{complete:request=>{
    const last=JSON.parse(request.body.input).lines.at(-1).text
    if(last==='先等等')return first.promise
    if(last==='再等等')return second.promise
    return reply()
  }})
  f.room.approve(A);f.room.approve(B)
  const slow=f.message(A,'先等等')
  assert.equal((await f.message(B,'现在猜谜吗')).sent,true)
  assert.equal(f.calls[0].signal.aborted,false)
  assert.equal((await f.message(A,'改成玩推理游戏')).sent,true)
  assert.equal(f.calls[0].signal.aborted,true)
  assert.deepEqual(f.calls[2].input.lines.map(line=>line.text),['先等等','改成玩推理游戏'])
  first.resolve(reply('旧候选'))
  assert.equal((await slow).sent,false)
  const pending=f.message(A,'再等等',{source:'70088'})
  await f.recall(A,'70088')
  second.resolve(reply('旧候选'))
  assert.equal((await pending).sent,false)
  assert.equal(f.sent.length,2)
  await f.message(A,'重新开始')
  assert.deepEqual(f.calls.at(-1).input.lines.map(line=>line.text),['重新开始'])
})

test('撤销、删除、停聊和关闭优先于在途发送回执，旧任务不得补写，即使由第二个句柄操作',async t=>{
  for(const action of ['revoke','off','stop','recall','close','cancel','late','other']){
    const started=Promise.withResolvers(),sent=Promise.withResolvers()
    const f=setup(t,{send:()=>{started.resolve();return sent.promise}})
    f.room.approve(A)
    await f.message(A,'/memory on')
    const delivery=f.message(A,'我喜欢音乐',{source:'7001'})
    await started.promise
    if(action==='revoke'){f.room.revoke(A);f.room.approve(A)}
    if(action==='off'){await f.message(A,'/memory off');await f.message(A,'/memory on')}
    if(action==='stop')await f.message(A,'/memory stop')
    if(action==='recall')await f.recall(A,'7001')
    if(action==='cancel')f.room.cancel()
    if(action==='close')f.restart()
    if(action==='late')f.advance(44_000)
    if(action==='other'){
      const change=f.open()
      try{change.revoke(A);change.approve(A)}finally{change.close()}
    }
    sent.resolve({ok:true,id:'451'})
    assert.equal((await delivery).sent,false,action)
    assert.equal(f.room.status(A).familiarity,0,action)
    assert.equal(f.room.status(A).introduced,false,action)
    assert.deepEqual(f.room.status(A).interests,[],action)
    assert.equal(f.sent.length,1)
  }
})

test('逐条冷却从上次回执返回起算，计时器提早唤醒时补足，待发期间的停止能取消草稿',async t=>{
  const first=Promise.withResolvers(),started=Promise.withResolvers()
  let count=0
  const f=setup(t,{send:()=>{
    if(count++===0){started.resolve();return first.promise}
    return {ok:true,id:'12'}
  }})
  f.clock.sleep=async ms=>f.advance(Math.ceil(ms/2))
  f.room.approve(A)
  const a=f.message(A,'今天玩什么')
  await started.promise
  assert.equal(f.sent[0].at,base+1000)
  const b=f.message(A,'先猜谜吧')
  f.advance(2500)
  first.resolve({ok:true,id:'11'})
  await Promise.all([a,b])
  assert.equal(f.sent[1].at,base+4500)
  f.clock.sleep=async ms=>{
    await f.message(A,'/memory stop')
    f.advance(ms)
  }
  assert.equal((await f.message(A,'现在轮到你了')).sent,false)
  assert.equal(f.sent.length,2)
})

test('迟到的开启或恢复不能覆盖刚收到的撤权或停聊，审批前的消息不能重放',async t=>{
  const f=setup(t)
  await f.message(A,'我喜欢画画',{source:'70'})
  f.room.approve(A)
  await f.message(A,'我喜欢画画',{source:'70'})
  await f.message(A,'/memory on')
  f.advance(10_000)
  await f.message(A,'/memory off',{ms:base-80_000,late:true})
  await f.message(A,'/memory on',{ms:base+5000})
  assert.equal(f.room.status(A).memory,false)
  f.advance(10_000)
  await f.message(A,'/memory stop',{ms:base-70_000,late:true})
  await f.message(A,'/memory resume',{ms:base+15_000})
  assert.equal(f.room.status(A).stopped,true)
  assert.equal(f.calls.length,0)
})

test('过期候选和无响应的演练回执有截止时间，超期结果不记忆也不重投',async t=>{
  t.mock.timers.enable({apis:['setTimeout']})
  const started=Promise.withResolvers(),slow=Promise.withResolvers()
  const f=setup(t,{send:()=>{started.resolve();return slow.promise}})
  f.room.approve(A)
  await f.message(A,'/memory on')
  const pending=f.message(A,'我喜欢音乐')
  await started.promise
  f.advance(45_000)
  t.mock.timers.tick(45_000)
  const timeout=await Promise.race([pending,new Promise(resolve=>setImmediate(()=>resolve({sent:'hung'})))])
  slow.resolve({ok:true,id:'440'})
  assert.equal(timeout.sent,false)
  assert.equal(f.room.status(A).introduced,false)
  assert.equal(f.sent.length,1)
})

test('无效的后续文本和明确拒绝打断待发任务，不把上一条当作当前话题',async t=>{
  const f=setup(t)
  f.room.approve(A)
  for(const text of ['x'.repeat(513),'别打扰我了','请不要再回复','云雀，停聊']){
    f.clock.sleep=async ms=>{await f.message(A,text);f.advance(ms)}
    assert.equal((await f.message(A,'猜谜吧')).sent,false)
    if(text.length<512)assert.equal(f.room.status(A).stopped,true)
    await f.message(A,'/memory resume')
  }
  assert.equal(f.sent.length,0)
})

test('矛盾回执、转给他人的回执或继承字段的伪回执都不能确认自述和关系',async t=>{
  const receipts=[{ok:true,id:'808',error:'失败'},{ok:true,id:'809',route:'P:'+B},
    Object.create({ok:true,id:'810'}),Object.assign([],{ok:true,id:'811'})]
  const f=setup(t,{send:()=>receipts.shift()})
  f.room.approve(A)
  await f.message(A,'/memory on')
  for(let i=0;i<4;i++)assert.equal((await f.message(A,'我喜欢音乐')).sent,false)
  const state=f.room.status(A)
  assert.equal(state.introduced,false)
  assert.equal(state.familiarity,0)
  assert.deepEqual(state.interests,[])
})

test('短时去重过期后，仍在使用的来源和回执不能重复授权、确认或累积',async t=>{
  const f=setup(t,{send:()=>({ok:true,id:'818'})})
  f.room.approve(A)
  await f.message(A,'/memory on',{source:'6001'})
  await f.message(A,'我喜欢画画',{source:'6002'})
  f.advance(180_000)
  f.restart()
  assert.equal((await f.message(A,'我喜欢画画',{source:'6002'})).sent,false)
  assert.equal((await f.message(A,'我喜欢音乐',{source:'6003'})).sent,false)
  assert.equal(f.sent.length,2)
  assert.deepEqual(f.room.status(A).interests,['drawing'])
  await f.message(A,'/memory preference brief',{source:'6001'})
  assert.equal(f.room.status(A).preference,null)
})

test('取消喜欢属于本人纠正，回执失败或停聊也能移除，不延续旧赞同或重建其他分类',async t=>{
  const f=setup(t,{send:()=>({ok:false})})
  f.room.approve(A)
  await f.message(A,'/memory on')
  await f.message(A,'/memory set drawing')
  await f.message(A,'/memory set music')
  await f.message(A,'我不再喜欢画画了')
  assert.deepEqual(f.room.status(A).interests,['music'])
  await f.message(A,'/memory stop')
  await f.message(A,'我不喜欢音乐了')
  assert.deepEqual(f.room.status(A).interests,[])
  assert.equal(f.room.status(A).stopped,true)
})

test('申请附言与原消息不可换事件重放，原型字段与 getter 不授予记忆权限',async t=>{
  const f=setup(t)
  await f.message(A,'/memory on',{request:true,source:'3344'})
  f.room.approve(A)
  await f.message(A,'/memory on',{source:'3344'})
  const forged=Object.create({actor:A,origin:'P:'+A,source:'3377',text:'/memory on'})
  await f.room.handle(forged)
  await f.room.handle({actor:A,origin:'P:'+A,source:'3388',get text(){return '/memory on'}})
  assert.equal(f.room.status(A).memory,false)
})

test('关闭会话立即结束正在等待的模拟回执，不留超时任务',async t=>{
  const started=Promise.withResolvers(),slow=Promise.withResolvers()
  const f=setup(t,{send:()=>{started.resolve();return slow.promise}})
  f.room.approve(A)
  const delivery=f.message(A,'这局你先猜')
  await started.promise
  f.room.close()
  const result=await Promise.race([delivery,new Promise(resolve=>setImmediate(()=>resolve({sent:'hung'})))])
  slow.resolve({ok:true,id:'501'})
  assert.equal(result.sent,false)
  f.restart()
  assert.equal(f.room.status(A).introduced,false)
})

test('明确叫停不会交给模型，问身份时即使已介绍过也会坦率承认 AI',async t=>{
  const f=setup(t)
  f.room.approve(A)
  await f.message(A,'在吗')
  await f.message(A,'你是机器人吗')
  assert.match(f.sent.at(-1).packet.text,/AI/)
  for(const line of ['停','云雀，停止','请别再回复我了','不要再打扰我']){
    await f.message(A,line)
    assert.equal(f.room.status(A).stopped,true,line)
    await f.message(A,'/memory resume')
  }
  assert.equal(f.calls.length,2)
  assert.equal(f.sent.length,2)
})

test('请求停止联系、发消息或聊天立即生效，重启后也不回复或增加记忆',async t=>{
  const f=setup(t)
  f.room.approve(A)
  await f.message(A,'/memory on')
  for(const words of ['别再给我发消息了','别再联系我了','别再跟我聊了','请停止聊天']){
    for(const text of [words,'云雀，'+words+'！',words+'，小云雀']){
      assert.equal((await f.message(A,text)).sent,false,text)
      f.restart()
      assert.equal(f.room.status(A).stopped,true,text)
      assert.equal((await f.message(A,'我喜欢音乐')).sent,false,text)
      assert.deepEqual(f.room.status(A).interests,[],text)
      assert.equal(f.room.status(A).familiarity,0,text)
      await f.message(A,'/memory resume')
    }
  }
  assert.equal(f.calls.length,0)
  assert.equal(f.sent.length,0)
})

test('引用或讨论停止联系的说法不会改变本人的停聊设置',async t=>{
  const f=setup(t)
  f.room.approve(A)
  for(const text of ['云雀，她说别再给我发消息了','“别再联系我了”','别再跟我聊了是他的原话',
    '请停止聊天这句话是什么意思','朋友说，请停止聊天，云雀','云雀，别再联系我朋友了']){
    await f.message(A,text)
    assert.equal(f.room.status(A).stopped,false,text)
  }
  assert.equal((await f.message(A,'来猜谜吗')).sent,true)
})

test('延迟五十秒的本人纠正删除原兴趣，无需重新交给模型或回复，其他偏好与他人档案不变',async t=>{
  const f=setup(t)
  for(const actor of [A,B]){
    f.room.approve(actor)
    await f.message(actor,'/memory on')
  }
  await f.message(B,'/memory set drawing')
  assert.equal((await f.message(A,'我喜欢画画')).sent,true)
  f.advance(1000)
  const ms=f.clock.now()
  f.advance(1000)
  await f.message(A,'/memory set music')
  await f.message(A,'/memory preference brief')
  f.advance(49_000)
  f.restart()
  const before=f.room.status(A).familiarity
  assert.equal((await f.message(A,'我不再喜欢画画了',{ms})).sent,false)
  f.restart()
  const state=f.room.status(A)
  assert.deepEqual(state.interests,['music'])
  assert.equal(state.preference,'brief')
  assert.equal(state.familiarity,before)
  assert.deepEqual(f.room.status(B).interests,['drawing'])
  assert.equal(f.calls.length,1)
  assert.equal(f.sent.length,1)
})

test('迟到的纠正按当事人陈述的时间排序，回执晚于纠正并不代表重新添加',async t=>{
  const f=setup(t)
  f.room.approve(A)
  await f.message(A,'/memory on')
  await f.message(A,'我喜欢画画')
  assert.deepEqual(f.room.status(A).interests,['drawing'])
  await f.message(A,'我不再喜欢画画了',{ms:base+500,late:true})
  assert.deepEqual(f.room.status(A).interests,[])
  assert.equal(f.calls.length,1)
  assert.equal(f.sent.length,1)
})

test('迟到的纠正或删除不能覆盖后来的重新添加或重新授权，转述和积极陈述不可借此绕过时限',async t=>{
  const f=setup(t)
  f.room.approve(A)
  await f.message(A,'/memory on')
  await f.message(A,'我喜欢画画')
  const ms=f.clock.now()
  f.advance(100)
  await f.message(A,'我喜欢画画')
  f.advance(50_000)
  await f.message(A,'我不再喜欢画画了',{ms})
  assert.deepEqual(f.room.status(A).interests,['drawing'])
  await f.message(A,'/memory remove drawing',{ms})
  assert.deepEqual(f.room.status(A).interests,['drawing'])
  await f.message(A,'/memory off')
  await f.message(A,'/memory on')
  await f.message(A,'/memory set drawing')
  await f.message(A,'我不喜欢画画了',{ms})
  await f.message(A,'我喜欢音乐',{late:true})
  await f.message(A,'他说我不再喜欢画画了',{late:true})
  await f.message(A,'/memory stop')
  assert.deepEqual(f.room.status(A).interests,['drawing'])
  f.advance(200)
  await f.message(A,'云雀，我不喜欢画画了！',{late:true})
  assert.deepEqual(f.room.status(A).interests,[])
  assert.equal(f.room.status(A).stopped,true)
  assert.equal(f.room.status(A).familiarity,0)
  assert.equal(f.sent.length,2)
  assert.equal(f.calls.length,2)
})

test('延迟的删除指令与口语纠正按同一时间生效，记忆关闭后不重建任何档案',async t=>{
  const f=setup(t)
  f.room.approve(A)
  await f.message(A,'/memory on')
  await f.message(A,'/memory set drawing')
  await f.message(A,'/memory set music')
  f.advance(51_000)
  await f.message(A,'/memory remove drawing',{ms:base+1000})
  assert.deepEqual(f.room.status(A).interests,['music'])
  await f.message(A,'我不再喜欢音乐了',{ms:base+1000})
  assert.deepEqual(f.room.status(A).interests,[])
  await f.message(A,'/memory off')
  await f.message(A,'我喜欢画画',{ms:base+1000})
  await f.message(A,'我不喜欢画画了',{ms:base+1000})
  assert.equal(f.room.status(A).memory,false)
  assert.equal(f.calls.length+f.sent.length,0)
})

test('已介绍的好友隔了 39 分钟再接话，重启且记忆关闭也不会重复 AI 开场白',async t=>{
  const body='好呀，我后猜也不会轻易认输的～'
  const f=setup(t,{complete:()=>reply('我是云雀，一个 AI。'+body)})
  f.room.approve(A)
  await f.message(A,'来玩推理游戏呀')
  assert.equal(f.sent[0].packet.text,'我是云雀，一个 AI。'+body)
  f.advance(39*60_000)
  f.restart()
  const status=f.room.approve(A)
  assert.equal(status.introduced,true)
  assert.equal(status.memory,false)
  await f.message(A,'那我先猜啦')
  assert.equal(f.sent[1].packet.text,body)
  assert.equal(f.calls[1].input.lines.length,1)
  assert.deepEqual(f.calls[1].input.context,{})
  await f.message(A,'你是AI吗')
  assert.match(f.sent[2].packet.text,/我是云雀，一个 AI/)
  f.room.approve(B)
  await f.message(B,'那我先猜啦')
  assert.match(f.sent[3].packet.text,/我是云雀，一个 AI/)
})
