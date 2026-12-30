import test from 'node:test'
import assert from 'node:assert/strict'
import {setImmediate as tick} from 'node:timers/promises'
import {openGateway} from '../../src/spend/gateway.mjs'
import {createDirect} from '../../src/private/relay.mjs'
import {privateOptions} from '../../src/bridge/direct.mjs'
import {deliveryMode} from '../../src/private/modes.mjs'
import {grokKey,hubPrices,hubCatalog,catalog,directory,responses,chat,key,models} from '../spend/packy-fixtures.mjs'
const [astra,grok,sol]=models
const features={sol:true,grok:true,textBackup:true,media:true,voice:false,proactive:false,stickers:false,adult:false}
const owner='73119',bot='73229'
const unavailable=()=>new Response('busy',{status:503})
const answer=(model,draft='给它取名叫栗子吧',decision='speak')=>{
  const text=JSON.stringify({decision,draft})
  return Response.json(model===grok?{model,usage:{prompt_tokens:12,completion_tokens:8,total_tokens:20},
    choices:[{finish_reason:'stop',message:{role:'assistant',content:text}}]}:
    {model,usage:{input_tokens:12,output_tokens:8,total_tokens:20},status:'completed',
      output:[{type:'message',role:'assistant',content:[{type:'output_text',text}]}]})
}
const flush=async()=>{for(let i=0;i<4;i++)await tick()}
function setup(t,{flags={},response,authorize,debounce=0,send,limit=20,rates}={}){
  const config={...features,...flags}
  const posts=[],sends=[],checks=[],stops=[],states=[],waiting=[]
  let seq=700,ms=0
  const now=()=>1700000000000+ms
  const controller=new AbortController()
  const gateway=openGateway({directOnly:true,allowSol:config.sol||config.textBackup===true,allowGrok:config.grok,allowVision:true,
    limit,grokCredential:async()=>grokKey,credential:async()=>key,fetcher:async(url,opts)=>{
      if(url===directory)return Response.json(catalog())
      if(url===hubCatalog)return Response.json(hubPrices(rates))
      assert.equal(opts.headers.Authorization,'Bearer '+(url===chat?grokKey:key.token))
      const body=JSON.parse(opts.body)
      posts.push({url,body,signal:opts.signal})
      return response?response(body,posts.length,opts):posts.length===1&&body.model!==grok?unavailable():answer(body.model)
    }})
  const relay=createDirect({bot,peer:owner,now,signal:controller.signal,features:config,debounce,gateway,
    clock:{now:()=>ms,sleep:async n=>{ms+=n}},
    wait:()=>new Promise(done=>waiting.push(done)),
    authorize:async valid=>{checks.push(valid());return authorize?authorize(checks.length):true},
    onChange:()=>states.push(relay.snapshot().reason),
    publish:async(text,valid,...other)=>{
      sends.push({text,valid:valid(),other,ms})
      return send?send():{ok:true,messageId:String(99000+sends.length)}
    },stop:()=>stops.push(true),
    readMedia:async()=>Buffer.from('test'),decode:async()=>({seconds:[0],frames:['/9j/3P/Z']})})
  t.after(()=>{controller.abort();relay.close();gateway.close()})
  const emit=frame=>relay.accept({self_id:+bot,time:Math.floor(now()/1000),...frame})
  const beat=()=>emit({post_type:'meta_event',meta_event_type:'heartbeat',status:{online:true,good:true}})
  beat()
  return {posts,sends,checks,states,stops,gateway,relay,controller,waiting,beat,
    say(text,extra={}){
      const message_id=++seq
      emit({post_type:'message',message_type:'private',sub_type:'friend',user_id:+owner,message_id,
        message:[{type:'text',data:{text}}],...extra})
      return message_id
    },
    recall:message_id=>emit({post_type:'notice',notice_type:'friend_recall',user_id:+owner,message_id}),
    advance:n=>{ms+=n;beat()},
    models:()=>posts.map(p=>p.body.model)}
}

test('普通文字互备不依赖 Grok 授权，旧的跨服务接力开关失效',()=>{
  const opts={confirmed:true,cloud:true,publish:true,tail:'1234'}
  assert.equal(privateOptions({...opts,features:{...features,grok:false}}).features.textBackup,true)
  for(const f of [{...features,grokFallback:true},{...features,textBackup:1},{...features,textBackup:'true'}])
    assert.throws(()=>privateOptions({...opts,features:f}))
  assert.ok(Buffer.byteLength(JSON.stringify({...opts,features,reconnect:true})+'\n')<=256)
})
test('Sol 与 Astra 双向切换只走 Packy，保留原文与语气，重新核验且最多发送一次',async t=>{
  for(const primary of [sol,astra])for(const enable of [true,false]){
    const next=primary===sol?astra:sol
    const f=setup(t,{flags:{sol:primary===sol,grok:enable}})
    const id=f.say('这只小猫取什么名字好呀')
    await flush()
    assert.deepEqual(f.models(),[primary,next])
    assert.deepEqual(f.posts.map(p=>p.url),[responses,responses])
    assert.deepEqual(f.posts[1].body,{...f.posts[0].body,model:next})
    assert.match(f.posts[0].body.instructions,/银紫长发.*右眼红左眼紫.*紫色龙角.*尖耳.*一对龙翼.*一条龙尾.*人手人脚.*双脚无鳞片/)
    assert.deepEqual(f.checks,[true,true,true])
    assert.equal(f.gateway.calls,2)
    assert.ok(f.gateway.usage().day>0)
    assert.equal(f.sends.length,1)
    assert.equal(f.sends[0].ms,1000)
    assert.equal(f.sends[0].valid,true)
    assert.equal(f.relay.snapshot().model,next)
    assert.ok(f.states.includes((next===sol?'Sol':'Astra')+' 正在接手本条私聊'))
    assert.deepEqual(f.stops,[])
    f.say('这只小猫取什么名字好呀',{message_id:id});await flush()
    assert.equal(f.posts.length,2)
  }
})
test('日常接力延续历史，/grok 只见当条，前后不串',async t=>{
  const f=setup(t,{response:(body,n)=>n===2?unavailable():answer(body.model,n===1?'前天的那只猫呀':n===4?'长颈鹿':'取名小橙子吧')})
  for(const text of ['昨晚看到一只虎斑猫','要不取个可爱的名字吧','/grok 说个脖子长的动物','今天午饭吃什么']){f.say(text);await flush()}
  assert.deepEqual(f.models(),[sol,sol,astra,grok,sol])
  assert.match(f.posts[2].body.input,/虎斑猫/)
  assert.equal(f.posts[3].url,chat)
  const isolated=JSON.parse(f.posts[3].body.messages[1].content)
  assert.deepEqual(isolated.context,{})
  assert.deepEqual(isolated.lines.map(r=>r.text),['说个脖子长的动物'])
  assert.match(f.posts[4].body.input,/小橙子/)
  assert.doesNotMatch(f.posts[4].body.input,/长颈鹿|脖子长/)
})
test('不接话、等下文、普通婉拒、缺计费、错误模型、服务商限制和非临时错误均不接力',async t=>{
  for(const response of [()=>answer(sol,'','skip'),()=>answer(sol,'','wait'),()=>answer(sol,'这段我就不展开啦'),
    ()=>new Response('forbidden',{status:403}),()=>Response.json({model:sol,status:'completed',output:[]}),
    ()=>answer(astra),()=>new Response('content_filter',{status:503}),()=>new Response('quota',{status:429})]){
    const f=setup(t,{response})
    f.say('要不要喝奶茶');await flush()
    assert.deepEqual(f.models(),[sol])
  }
})

test('互备关掉、非本人、媒体及后补配文均不改投',async t=>{
  for(const flags of [{textBackup:false},{textBackup:false,grok:false},{textBackup:undefined}]){
    const f=setup(t,{flags})
    f.say('猜猜看呀');await flush()
    assert.deepEqual(f.models(),[sol])
  }
  const f=setup(t,{response:unavailable})
  f.say('你在吗',{user_id:99331}); f.say('嘿',{message_type:'group',group_id:44123});await flush()
  assert.equal(f.posts.length,0)
  for(const kind of ['image','video']){
    f.say('',{message:[{type:kind,data:{}}]});await flush()
    f.say('这张图好看吗');await flush()
  }
  assert.ok(f.posts.length>=3)
  assert.ok(f.posts.every(p=>p.body.model===astra&&p.url===responses))
  assert.equal(f.sends.length,0)
})
test('中途撤回、停聊、掉线、授权消失或主请求完成前收到新消息均中止旧任务',async t=>{
  for(const kind of ['recall','stop','offline','new']){
    const hold=Promise.withResolvers()
    const f=setup(t,{response:(b,n)=>n===1?hold.promise:answer(b.model)})
    const id=f.say('想去看海');await flush()
    if(kind==='recall')f.recall(id)
    if(kind==='stop')f.say('/memory stop')
    if(kind==='offline')f.controller.abort()
    if(kind==='new')f.say('另一个话题啦')
    hold.resolve(unavailable());await flush()
    assert.ok(f.models().every(m=>m===sol))
    assert.equal(f.sends.length,kind==='new'?1:0)
  }
  const f=setup(t,{authorize:n=>n<2})
  f.say('猜谜吗');await flush()
  assert.deepEqual(f.models(),[sol])
  assert.equal(f.sends.length,0)
})
test('接力期间撤回、超时或无授权都不发，已提交的备用模型故障只给本地提示',async t=>{
  for(const kind of ['recall','expired','deny','down','limit']){
    const hold=Promise.withResolvers()
    const f=setup(t,{limit:kind==='limit'?1:6,authorize:n=>kind!=='deny'||n<3,
      response:(_,n)=>n===1?unavailable():hold.promise})
    const id=f.say('帮我起个名字吧');await flush()
    if(kind==='recall')f.recall(id)
    if(kind==='expired'){f.advance(35000);f.advance(35000);f.advance(31000)}
    hold.resolve(kind==='down'?unavailable():answer(astra));await flush()
    assert.deepEqual(f.models(),kind==='limit'?[sol]:[sol,astra])
    assert.equal(f.sends.length,kind==='down'?1:0)
    if(kind==='down')assert.match(f.sends[0].text,/卡住了/)
  }
})
test('按已启用的亲密话题权限直接分流，普通词不误触',()=>{
  for(const flags of [{grok:false,adult:false},{grok:true,adult:false}]){
    assert.equal(deliveryMode('能描述一下足交场景嘛',flags).kind,'skip')
  }
  const flags={grok:true,adult:true}
  assert.equal(deliveryMode('能描述一下足交场景嘛',flags).adult,true)
  assert.equal(deliveryMode('满足交易条件了吗',flags).kind,'text')
  assert.equal(deliveryMode('已经缴足交易费了',flags).kind,'text')
  assert.equal(deliveryMode('未成年 足交',flags).kind,'skip')
})

test('主模型已经提交后遇到 15 秒超时，换用新信号；迟到的初稿不可重复发送',async t=>{
  const real=globalThis.setTimeout
  let deadline
  t.mock.method(globalThis,'setTimeout',(func,ms,...args)=>{
    if(ms===15000)deadline=func
    return real(func,ms,...args)
  })
  const pending=Promise.withResolvers()
  const f=setup(t,{response:(req,n)=>n===1?pending.promise:answer(astra)})
  f.say('午饭吃什么呢');await flush()
  assert.equal(f.posts.length,1)
  f.advance(15000)
  deadline();await flush()
  assert.equal(f.posts[0].signal.aborted,true)
  assert.deepEqual(f.models(),[sol,astra])
  assert.equal(f.sends.length,1)
  pending.resolve(answer(sol,'去吃面怎么样'));await flush()
  assert.equal(f.sends.length,1)
  assert.equal(f.sends[0].ms,15000)
})
test('合并连发后可以互备，发送回执不明不重投，直接 Grok 失败也不发起第三次请求',async t=>{
  const burst=setup(t,{debounce:1200})
  burst.say('我想了一下');await flush()
  burst.say('应该选橙汁');await flush()
  for(let n=0;n<5;n++){for(const finish of burst.waiting.splice(0))finish();await flush()}
  assert.deepEqual(burst.models(),[sol,astra])
  const failed=setup(t,{send:()=>({ok:false})})
  failed.say('今天吃什么');await flush()
  assert.deepEqual(failed.models(),[sol,astra])
  assert.equal(failed.sends.length,1)
  assert.equal(failed.stops.length,1)
  const direct=setup(t,{response:unavailable})
  direct.say('/grok 喝点什么');await flush()
  assert.deepEqual(direct.models(),[grok])
  assert.equal(direct.sends.length,1)
  assert.match(direct.sends[0].text,/卡住了/)
})

const refusal=model=>Response.json({model,usage:{input_tokens:10,output_tokens:3},status:'completed',
  output:[{type:'message',role:'assistant',content:[{type:'refusal',refusal:'cannot comply'}]}]})

test('普通私聊明确拒答、协议拒绝和服务商拦截都不再转给另一模型或另一家服务',async t=>{
  for(const primary of [sol,astra]){
    for(const rejected of [()=>refusal(primary),()=>answer(primary,'抱歉，我无法满足这个请求。'),()=>new Response('content_policy_violation',{status:401})]){
      const f=setup(t,{flags:{sol:primary===sol},response:rejected})
      f.say('给你取个昵称好不好');await flush()
      assert.deepEqual(f.models(),[primary])
      assert.deepEqual(f.posts.map(p=>p.url),[responses])
      assert.equal(f.sends.length,1)
      assert.equal(f.sends[0].ms,1000)
    }
  }
})
test('Grok 自己拒答、服务故障、无用量、格式错误会给一次本地提示，等下文与主动沉默照旧',async t=>{
  const result=(msg,finish_reason='stop')=>Response.json({model:grok,usage:{prompt_tokens:12,completion_tokens:8},
    choices:[{finish_reason,message:{role:'assistant',...msg}}]})
  for(const [reply,status] of [
    [()=>result({refusal:'redacted',content:null}),'Grok 本轮婉拒'],
    [()=>result({content:'bad payload'}),'Grok 本轮未取得有效回复'],
    [()=>result({content:'partial'},'length'),'Grok 本轮未取得有效回复'],
    [()=>Response.json({model:grok}),'Grok 本轮用量异常'],
    [unavailable,'Grok 服务请求失败'],
    [()=>answer(grok,'','skip'),null],[()=>answer(grok,'','wait'),null]
  ]){
    const f=setup(t,{response:reply})
    f.say('/grok 你喜欢什么颜色');await flush()
    assert.deepEqual(f.models(),[grok])
    assert.equal(f.sends.length,status?1:0)
    if(status){
      assert.equal(f.relay.snapshot().reason,status)
      assert.equal(f.sends[0].ms,1000)
      assert.doesNotMatch(f.sends[0].text,/redacted|partial|payload|Grok|额度|模型|。$/u)
    }
  }
})
test('私聊临时故障后接手失败只给一次本地回应，不泄漏到下一轮，旧消息被撤回则完全取消',async t=>{
  for(const cancel of [true,false]){
    const hold=Promise.withResolvers()
    const f=setup(t,{response:(_,n)=>n===1?unavailable():n===2?hold.promise:answer(sol)})
    const id=f.say('今天的橘猫可爱吗');await flush()
    if(cancel)f.recall(id)
    hold.resolve(unavailable());await flush()
    assert.deepEqual(f.models(),[sol,astra])
    assert.equal(f.sends.length,cancel?0:1)
    f.say('你吃了吗');await flush()
    assert.doesNotMatch(f.posts.at(-1).body.input,/橘猫|卡住|接上/u)
  }
})
test('本人熟悉度达标后的单轮分流遇到缺用量，给一句本地提示，下一轮仍由原模型回复',async t=>{
  const f=setup(t,{flags:{adult:true},response:b=>b.model===grok?Response.json({model:grok}):answer(sol,'来猜吧')})
  for(const line of ['/memory on','猜谜吗','我先猜吧','聊聊成人话题']){f.say(line);await flush()}
  assert.deepEqual(f.models(),[sol,sol,grok])
  assert.match(f.sends.at(-1).text,/没能接上/)
  assert.equal(f.relay.snapshot().reason,'Grok 本轮用量异常')
  f.say('这个谜底是什么');await flush()
  assert.deepEqual(f.models(),[sol,sol,grok,sol])
  assert.doesNotMatch(f.posts.at(-1).body.input,/成人话题|没能接上/)
})
test('已经发起的 Grok 超时后只提示一次，迟到的模型结果、关闭日常互备也独立生效',async t=>{
  const real=globalThis.setTimeout
  let deadline
  t.mock.method(globalThis,'setTimeout',(func,ms,...args)=>{
    if(ms===85000)deadline=func
    return real(func,ms,...args)
  })
  const pending=Promise.withResolvers()
  const f=setup(t,{response:()=>pending.promise})
  f.say('/grok 周末去哪玩');await flush()
  f.advance(35000);f.advance(35000);f.advance(15000)
  deadline();await flush()
  assert.equal(f.sends.length,1)
  assert.equal(f.relay.snapshot().reason,'Grok 本轮超时')
  assert.equal(f.posts[0].signal.aborted,true)
  pending.resolve(answer(grok));await flush()
  assert.equal(f.sends.length,1)
  const off=setup(t,{flags:{textBackup:false},response:unavailable})
  off.say('/grok 周末去哪玩');await flush()
  assert.equal(off.sends.length,1)
})
test('本机日限额不足只给本地提示，不再提交，不挤占新额度',async t=>{
  const f=setup(t,{response:unavailable,rates:{cache_write:325}})
  for(let i=0;i<3;i++){f.say('/grok 你喜欢什么颜色');await flush()}
  const spent=f.gateway.usage().day
  assert.ok(spent>11.25&&spent<15,spent)
  f.say('/grok 今天尝点什么');await flush()
  assert.equal(f.relay.snapshot().reason,'私聊额度不足')
  assert.equal(f.gateway.usage().day,spent)
  assert.deepEqual(f.models(),[grok,grok,grok])
  assert.match(f.sends.at(-1).text,/额度不够/)
})

test('两次尝试共用原 30 秒时限，迟来的回答不会再发送',async t=>{
  const a=Promise.withResolvers(),b=Promise.withResolvers(),real=globalThis.setTimeout
  let first,all
  t.mock.method(globalThis,'setTimeout',(fn,ms,...args)=>{
    if(ms===15000)first=fn
    if(ms===30000)all=fn
    return real(fn,ms,...args)
  })
  const f=setup(t,{response:(_,n)=>n===1?a.promise:b.promise})
  f.say('奶茶还是水果茶');await flush()
  f.advance(15000);first();await flush()
  f.advance(15000);all();await flush()
  assert.deepEqual(f.models(),[sol,astra])
  assert.equal(f.sends.length,1)
  assert.equal(f.sends[0].ms,30000)
  assert.equal(f.relay.snapshot().reason,'日常模型本轮未完成')
  a.resolve(answer(sol));b.resolve(answer(astra));await flush()
  assert.equal(f.sends.length,1)
})
