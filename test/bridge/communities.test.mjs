import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,readdirSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {setImmediate as flush} from 'node:timers/promises'
import {openGroupRegistry} from '../../src/bridge/group-registry.mjs'
import {DatabaseSync} from 'node:sqlite'
import {hash} from 'node:crypto'
import {openRoomNotes,seedRoomNotes} from '../../src/bridge/room-notes.mjs'
import {configureManualStyle} from '../../src/bridge/manual-style.mjs'
import {arrivalLine} from '../../src/bridge/trial.mjs'
import {openCommunities} from '../../src/bridge/communities.mjs'
import {verifyGroupQuote} from '../../src/bridge/channel.mjs'

const bot='70512',owner='70193',home='91111',a='91222',b='91333',guest='71444'
const tag={type:'at',data:{qq:bot}}
const txt=text=>({type:'text',data:{text}})
const reply=id=>({type:'reply',data:{id}})
function setup(t,bad,stickers=true,receipt,activity,pictures=()=>false){
  const root=mkdtempSync(join(tmpdir(),'rooms-offline-'))
  let ms=1800000000000,id=91,sequence=0
  const now=()=>ms, file=name=>join(root,name)
  const config={path:file('groups.sqlite'),now}
  let registry=openGroupRegistry(bot,undefined,config)
  registry.ensureHome(home)
  const admin=openGroupRegistry(bot,owner,config)
  const command=(action,room)=>admin.command(action,room,String(++sequence))
  const timers=[],sends=[],requests=[],scope=[],reads=[]
  const past=new Map(),quotes=[]
  const sleep=n=>new Promise(done=>timers.push({until:ms+n,done}))
  const clock={now,sleep}
  const controller=new AbortController()
  const token='synthetic-credential'
  const createHub=()=>openCommunities({bot,token,registry,signal:controller.signal,external:controller.signal,
    file,now,stickers,pictures,timing:{mono:now,clock,pause:sleep,
      decode:async()=>({frames:['/9j/2Q=='],seconds:[0]})},channel:(signal,fail,delivery,natural)=>{
      let room
      return async(msg,valid,commit)=>{
        if(!msg.action){
          assert.deepEqual(Object.keys(msg).sort(),['cloud','confirmed','continuous','epoch','natural',
            ...(pictures(msg.room)?['pictures']:[]),'policy','publish','room',
            ...(stickers?['stickers']:[])])
          assert.equal(msg.stickers,stickers||undefined)
          room=msg.room;scope.push(room)
          return {bot,group:room===bad?home:room,token}
        }
        if(msg.action==='check')return {ok:!signal.aborted&&valid()}
        if(msg.action==='media'){
          assert.ok(pictures(room)&&valid())
          reads.push({room,...msg})
          return {ok:true,base64:'YWJj'}
        }
        if(msg.action==='activity'&&activity)return activity(room)
        if(msg.action==='quote'){
          quotes.push({room,...msg})
          assert.ok(natural&&!signal.aborted&&valid())
          const row=past.get(msg.reply)
          if(row?.wait)await row.wait
          return {ok:row?.room===room&&row.actor===bot&&!row.recalled}
        }
        assert.equal(msg.action,'send')
        assert.ok(!signal.aborted&&valid()&&natural)
        if(msg.attachment){
          assert.ok(stickers)
          for(const pic of [msg.attachment,msg.second].filter(Boolean)){
            assert.deepEqual(pic,{format:'saved',id:pic.id})
            assert.match(pic.id,/^qq(?:0[1-9]|1\d|2[0-3])$/)
          }
        }else assert.deepEqual(Object.keys(msg).sort(),['action','text'])
        commit();delivery(true)
        sends.push({room,...msg,at:ms})
        if(receipt)await receipt
        delivery(false)
        const messageId=String(++id)
        past.set(messageId,{room,actor:bot})
        return {ok:true,messageId}
      }
    },open:opts=>{
      assert.ok(opts.groupOnly&&opts.allowGroupSol&&opts.allowVision===pictures(opts.group)&&!opts.allowGrok)
      return {calls:0,close(){},async complete(packet){
        const {body}=packet
        const raw=Array.isArray(body.input)?body.input[0].content[0].text:body.input
        requests.push({group:opts.group,input:JSON.parse(raw),instruction:body.instructions})
        this.calls++
        return {status:'completed',output:[{type:'message',role:'assistant',content:[{type:'output_text',
          text:JSON.stringify({decision:'speak',draft:this.calls>1?'那下一局我先猜':opts.group===a?'选海棠红吧':'我喜欢蓝紫色'})}]}]}
      }}
    }})
  let hub=createHub()
  const restart=()=>{
    hub.close();registry.close()
    registry=openGroupRegistry(bot,undefined,config)
    hub=createHub()
  }
  // Exercise ordinary conversation after an earlier worker already sent the greeting.
  const established=room=>{
    command('start',room)
    assert.ok(registry.arrival(room,registry.activeEpoch(room)).claim())
  }
  t.after(()=>{controller.abort();hub.close();admin.close();registry.close();rmSync(root,{recursive:true,force:true})})
  function emit(data){hub.accept({time:Math.floor(now()/1000),self_id:+bot,...data})}
  const beat=()=>emit({post_type:'meta_event',meta_event_type:'heartbeat',status:{good:true,online:true}})
  const say=(room,text,actor=guest,parts)=>emit({post_type:'message',message_type:'group',group_id:+room,
    user_id:+actor,sender:{user_id:+actor},message_id:++id,message:parts??[tag,txt(text)]})
  const step=async n=>{
    const end=ms+n
    await flush()
    for(;;){
      timers.sort((l,r)=>l.until-r.until)
      if(!timers.length||timers[0].until>end)break
      const event=timers.shift()
      ms=event.until;event.done();await flush()
    }
    ms=end;hub.tick();await flush()
  }
  const connect=async()=>{
    hub.tick();await flush();ms+=1000;beat();return hub.tick()
  }
  return {now,root,command,get hub(){return hub},get registry(){return registry},
    scope,sends,requests,step,emit,beat,say,connect,restart,established,past,quotes,reads}
}
test('两个已授权群只有单独打开看图的群能取图，关停后排队图片不读取',async t=>{
  let enabled=true
  const f=setup(t,undefined,false,undefined,undefined,room=>enabled&&room===a)
  f.established(a)
  f.established(b)
  await f.connect()
  const picture={type:'image',get data(){assert.fail('事件不提供下载地址')}}
  for(const room of [a,b])f.say(room,'',guest,[tag,picture,txt('看看这张图')])
  await f.step(4000)
  assert.deepEqual(f.reads.map(m=>m.room),[a])
  assert.deepEqual(f.requests.map(m=>m.group),[a])
  f.say(a,'',guest,[tag,picture])
  enabled=false
  await f.step(4000)
  assert.equal(f.reads.length,1)
})
test('引用核验只传合法编号，只接受未过期的单一肯定回执',async()=>{
  const calls=[]
  const rpc=async msg=>{calls.push(msg);return {ok:true}}
  for(const id of ['0','-0','01','9.9',null,{},123,'9007199254740992'])
    assert.equal(await verifyGroupQuote(rpc,id,()=>true),false)
  assert.equal(await verifyGroupQuote(rpc,'1',()=>false),false)
  assert.equal(await verifyGroupQuote(rpc,'-111',()=>true),true)
  assert.deepEqual(calls,[{action:'quote',reply:'-111'}])
  for(const result of [undefined,null,false,{},[],{ok:1},{ok:false},{ok:true,text:'不可信内容'},
    Object.create({ok:true}),Object.defineProperty({},'ok',{get(){return true}})]){
    assert.equal(await verifyGroupQuote(async()=>result,'44',()=>true),false)
  }
  let active=true
  assert.equal(await verifyGroupQuote(async()=>{active=false;return {ok:true}},'44',()=>active),false)
  assert.equal(await verifyGroupQuote(async()=>{throw Error('offline')},'44',()=>true),false)
})
test('普通新群可单独引用两分钟前、重连前或小号手动补发的消息，不上传编号和引用原文',async t=>{
  for(const kind of ['old','reconnect','manual']){
    const f=setup(t)
    f.command('start',a);await f.connect();await f.step(2000)
    let [id]=f.past.keys()
    if(kind==='old')for(let i=0;i<5;i++){f.beat();await f.step(25000)}
    if(kind==='reconnect'){f.restart();await f.connect()}
    if(kind==='manual'){
      id='-922'
      f.past.set(id,{room:a,actor:bot})
    }
    const text='那这个模型会猜谜吗？'
    f.say(a,'',guest,[reply(id),txt(text)])
    await f.step(4500)
    assert.ok(f.quotes.length,kind)
    for(const check of f.quotes)assert.deepEqual(check,{room:a,action:'quote',reply:id})
    assert.equal(f.requests.length,1,kind)
    assert.deepEqual(f.requests[0].input.lines.map(x=>x.text),[text])
    assert.deepEqual(f.requests[0].input.context,{})
    assert.doesNotMatch(JSON.stringify(f.requests[0].input),/reply|大家好呀|-922/)
    assert.deepEqual(f.sends.map(x=>x.text),[arrivalLine,'选海棠红吧'])
  }
})
test('未知、跨群、他人和已撤回的引用，以及引用里的设置都不发言、不触发模型',async t=>{
  const f=setup(t)
  f.established(a);f.established(b);await f.connect()
  f.past.set('882',{room:b,actor:bot})
  f.past.set('883',{room:a,actor:owner})
  f.past.set('884',{room:a,actor:bot,recalled:true})
  f.past.set('885',{room:a,actor:bot})
  f.past.set('886',{room:a,actor:bot})
  f.emit({post_type:'notice',notice_type:'group_recall',group_id:+a,message_id:885,user_id:+bot})
  for(const id of ['881','882','883','884','885']){
    f.say(a,'',guest,[reply(id),txt('哪种颜色更好看？')])
    await f.step(4000)
  }
  for(const text of ['开启记忆','/memory resume','/group start','试聊说明']){
    f.say(a,'',guest,[reply('886'),tag,txt(text)])
    await f.step(2500)
  }
  assert.ok(f.quotes.some(row=>row.reply==='882'&&row.room===a))
  assert.ok(!f.quotes.some(row=>row.reply==='886'))
  assert.equal(f.requests.length,0)
  assert.equal(f.sends.length,0)
  assert.equal(f.hub.tick(),2)
})
test('核验期间撤回或重新开群，旧通道迟到的肯定答复无效',async t=>{
  for(const reason of ['recall','restart']){
    const f=setup(t)
    f.established(a);await f.connect()
    const pending=Promise.withResolvers()
    f.past.set('889',{room:a,actor:bot,wait:pending.promise})
    f.say(a,'',guest,[reply('889'),txt('再来一局猜谜吗？')])
    await f.step(3000)
    assert.equal(f.quotes.length,1)
    if(reason==='recall'){
      f.emit({post_type:'notice',notice_type:'group_recall',group_id:+a,message_id:889,user_id:+bot})
    }else{
      f.command('stop',a);f.hub.tick()
      f.command('start',a);await f.connect()
    }
    pending.resolve()
    await f.step(5000)
    assert.equal(f.requests.length,0)
    assert.equal(f.sends.length,0)
    assert.equal(f.hub.tick(),1)
  }
})
test('已收到的撤回跨重启仍有效，不影响另一群的同号消息',async t=>{
  for(const phase of ['handshake','online']){
    const f=setup(t)
    f.established(a);f.established(b)
    if(phase==='handshake')f.hub.tick()
    else await f.connect()
    f.emit({post_type:'notice',notice_type:'group_recall',group_id:+a,message_id:890,user_id:+bot})
    if(phase==='handshake')await f.connect()
    f.restart();await f.connect()
    for(const room of [a,b]){
      f.past.set('890',{room,actor:bot})
      f.say(room,'',guest,[reply('890'),txt('你喜欢什么颜色？')])
      await f.step(4500)
    }
    assert.ok(!f.quotes.some(row=>row.room===a),phase)
    assert.deepEqual(f.requests.map(row=>row.group),[b],phase)
    assert.deepEqual(f.sends.map(row=>row.room),[b],phase)
  }
})
test('核实引用只确认回复对象，开着记忆也不从引用这轮学习偏好',async t=>{
  const f=setup(t)
  f.established(a);await f.connect()
  f.say(a,'开启记忆');await f.step(500)
  f.past.set('879',{room:a,actor:bot})
  f.say(a,'',guest,[reply('879'),txt('我喜欢画画，你呢？')])
  await f.step(4000)
  assert.equal(f.sends.length,1)
  f.restart();await f.connect()
  f.say(a,'我喜欢做什么？');await f.step(4000)
  assert.equal(f.requests.length,2)
  assert.deepEqual(f.requests.at(-1).input.context.interests,[])
  assert.doesNotMatch(JSON.stringify(f.requests.at(-1).input),/画画|drawing/)
})
test('新群诊断只统计在线授权群，等待、停用和重连不沿用旧计数，在途不算发送成功',async t=>{
  const ack=Promise.withResolvers()
  const f=setup(t,undefined,true,ack.promise)
  const sample=()=>{
    let result
    const ready=f.hub.tick(row=>{result=row})
    assert.equal(ready,result?.ready??0)
    return result
  }
  const empty={active:0,ready:0,faults:0,mentions:0,evaluated:0,calls:0,sent:0,inFlight:0}
  assert.deepEqual(sample(),empty)
  f.established(a);f.established(b)
  assert.deepEqual(sample(),{...empty,active:2})
  await f.connect()
  f.say(home,'这句不在新群里')
  f.emit({post_type:'message',message_type:'private',user_id:+owner,message:[tag,txt('不能计入')]})
  f.say(a,'你喜欢什么颜色呀？');f.say(b,'想玩什么游戏呀？')
  await f.step(4000)
  assert.deepEqual(sample(),{...empty,active:2,ready:2,mentions:2,evaluated:2,calls:2,inFlight:2})
  ack.resolve();await f.step(100)
  assert.deepEqual(sample(),{...empty,active:2,ready:2,mentions:2,evaluated:2,calls:2,sent:2})
  f.command('stop',a)
  assert.deepEqual(sample(),{...empty,active:1,ready:1,mentions:1,evaluated:1,calls:1,sent:1})
  f.emit({post_type:'notice',notice_type:'group_decrease',user_id:+bot,group_id:+b})
  assert.deepEqual(sample(),{...empty,faults:1})
  f.command('start',a);await f.connect()
  assert.deepEqual(sample(),{...empty,active:1,ready:1,faults:1})
  f.hub.close()
  assert.equal(sample(),undefined)
})
test('新群无须逐人确认。未登记群没有写入器，跨群不共享长期兴趣、在途回复和收件人',async t=>{
  const f=setup(t)
  assert.equal(await f.connect(),0)
  f.say(a,'你好呀');assert.equal(f.scope.length,0)
  f.established(a);f.established(b)
  assert.equal(await f.connect(),2)
  assert.deepEqual(f.scope.sort(),[a,b])
  const begin=f.now()
  f.say(a,'试聊说明');f.say(home,'你喜欢什么颜色？');f.say(b,'',guest,[txt('我出门啦')])
  await f.step(4000)
  assert.equal(f.sends.length,1);assert.ok(f.sends[0].at-begin>=1000)
  assert.equal(f.sends[0].room,a);assert.equal(f.requests.length,0)
  f.say(a,'开启记忆');f.say(b,'试聊说明')
  await f.step(4000)
  // Keep both observers alive while the shared rolling send limit expires.
  await f.step(32000);f.beat();await f.step(32000);f.beat()
  f.say(a,'我喜欢画画');f.say(b,'你喜欢什么颜色？')
  await f.step(4000)
  assert.equal(f.requests.length,2)
  assert.deepEqual(f.sends.slice(2).map(s=>[s.room,s.text]).sort(),[[a,'选海棠红吧'],[b,'我喜欢蓝紫色']])
  assert.doesNotMatch(JSON.stringify(f.requests.find(row=>row.group===b)),/画画|drawing|海棠红/)
  assert.equal(readdirSync(f.root).filter(x=>/^community-.*sqlite$/.test(x)).length,2)
  f.say(a,'你还记得我爱做什么吗？');f.say(b,'要不要一起猜个谜语？')
  await f.step(800)
  assert.equal(f.requests.length,4)
  assert.match(JSON.stringify(f.requests[2].input),/drawing|画画/)
  f.command('stop',a)
  await f.step(2400)
  assert.equal(f.sends.length,5);assert.equal(f.sends.at(-1).room,b)
  assert.equal(f.hub.tick(),1)
  f.command('stop','all')
  f.say(b,'来聊聊呀？');await f.step(3000)
  assert.equal(f.requests.length,4);assert.equal(f.hub.tick(),0)
  assert.equal(f.registry.activeEpoch(home),0)
})
test('核验返回另一个群时只停故障群，退群后屏蔽旧帧，重新入群可直接聊天',async t=>{
  const f=setup(t,a)
  f.established(a);f.established(b)
  assert.equal(await f.connect(),1)
  assert.equal(f.registry.activeEpoch(a),0)
  assert.ok(f.registry.activeEpoch(home)>0)
  f.say(b,'今天看什么电影？')
  await f.step(200)
  f.emit({post_type:'notice',notice_type:'group_decrease',user_id:+guest,group_id:+b})
  f.say(b,'猜个谜语呀')
  await f.step(3500)
  assert.equal(f.requests.length,0);assert.equal(f.hub.tick(),1)
  f.emit({post_type:'notice',notice_type:'group_increase',user_id:+guest,group_id:+b})
  f.say(b,'你喜欢什么颜色？');await f.step(3500)
  assert.equal(f.sends.length,1);assert.doesNotMatch(JSON.stringify(f.requests),/电影/)
  f.emit({post_type:'notice',notice_type:'group_decrease',user_id:+bot,group_id:+b})
  assert.equal(f.registry.activeEpoch(b),0)
  assert.equal(f.hub.tick(),0)
})
test('新群旁人进出不丢掉回答，提问者退群仍然撤销，乱序通知不改变新状态',async t=>{
  for(const kind of ['group_decrease','group_increase']){
    const f=setup(t)
    f.established(a);await f.connect()
    const notice=(notice_type,person,delta=0)=>f.emit({post_type:'notice',notice_type,group_id:+a,
      user_id:+person,time:Math.floor(f.now()/1000)+delta})
    f.say(a,'你喜欢什么颜色？')
    await f.step(700)
    notice(kind,owner)
    await f.step(3000)
    assert.equal(f.sends.length,1,kind)
    f.say(a,'那你喜欢哪种花？')
    await f.step(700)
    notice('group_decrease',guest)
    notice('group_increase',guest,-1)
    f.say(a,'我还能问吗？');await f.step(3500)
    assert.equal(f.requests.length,2)
    assert.equal(f.sends.length,1)
    notice('group_increase',guest)
    notice('group_decrease',guest,-1)
    f.say(a,'新话题，猜个谜语吗？')
    await f.step(3500)
    assert.equal(f.sends.length,2)
    assert.deepEqual(f.requests.at(-1).input.lines.map(r=>r.text),['新话题，猜个谜语吗？'])
  }
})
test('等待接入时的成员通知也按顺序处理，重新进群前的发言不回放',async t=>{
  const f=setup(t)
  f.established(a);f.hub.tick()
  const stamp=Math.floor(f.now()/1000)
  const base={user_id:+guest,group_id:+a}
  f.emit({...base,post_type:'notice',notice_type:'group_increase',time:stamp})
  f.emit({...base,post_type:'notice',notice_type:'group_decrease',time:stamp-1})
  await f.connect()
  f.say(a,'你猜猜看？');await f.step(3400)
  assert.equal(f.sends.length,1)
  f.emit({...base,post_type:'notice',notice_type:'group_decrease'})
  await f.step(2000)
  f.emit({...base,post_type:'notice',notice_type:'group_increase'})
  f.emit({...base,post_type:'message',message_type:'group',time:stamp+4,message_id:778,
    message:[tag,txt('迟到的问题是什么？')]})
  await f.step(4000)
  assert.equal(f.sends.length,1)
})
test('握手中撤回恢复、退群或退出，早于新心跳也生效。入群不会覆盖停聊',async t=>{
  for(const op of ['recall','leave','quit']){
    const f=setup(t)
    f.established(a)
    const admission=f.registry.admission(a,f.registry.activeEpoch(a))
    if(op!=='quit')admission.revoke(guest)
    if(op==='recall')assert.ok(admission.accept(guest,'410'))
    f.hub.tick()
    if(op==='quit')f.say(a,'',guest,[txt('初华，退出试聊。')])
    else f.emit({post_type:'notice',notice_type:op==='recall'?'group_recall':'group_decrease',
                  group_id:+a,message_id:410,user_id:+guest})
    await f.connect()
    if(op==='leave')f.emit({post_type:'notice',notice_type:'group_increase',user_id:+guest,group_id:+a})
    assert.ok(!admission.allowed(guest),op)
    f.say(a,'你喜欢听歌吗？');await f.step(4000)
    assert.equal(f.requests.length,0)
  }
})
test('默认可聊天。退出清除本群记忆，只有本人明确点名可恢复',async t=>{
  const f=setup(t)
  f.established(a);await f.connect()
  const admission=f.registry.admission(a,f.registry.activeEpoch(a))
  assert.ok(admission.allowed(guest))
  f.say(a,'停聊');await f.step(1000)
  assert.ok(!admission.allowed(guest))
  f.say(a,'',guest,[txt('初华，恢复聊天')]);await f.step(1000)
  f.say(a,'同意试聊');f.say(a,'恢复聊天',owner);await f.step(1000)
  assert.ok(!admission.allowed(guest))
  f.say(a,'恢复聊天');await f.step(1000)
  assert.ok(admission.allowed(guest))
  f.say(a,'开启记忆');await f.step(500)
  f.say(a,'我喜欢画画');await f.step(3300)
  f.say(a,'',guest,[txt('退出试聊。')]);await f.step(1000)
  assert.ok(!admission.allowed(guest))
  f.say(a,'恢复聊天');await f.step(1000)
  f.say(a,'你觉得今天玩什么好？');await f.step(4000)
  assert.equal(f.requests.length,2)
  assert.doesNotMatch(JSON.stringify(f.requests.at(-1).input),/drawing|画画/)
})
test('关闭记忆在握手、心跳前、延迟到达和正常在线时都优先于发言',async t=>{
  for(const point of ['handshake','prebeat','late','online']){
    const f=setup(t)
    f.established(a)
    await f.connect()
    f.say(a,'开启记忆');await f.step(500)
    f.say(a,'我喜欢画画');await f.step(4000)
    const off=()=>f.say(a,'',guest,[txt('/memory off')])
    if(point==='late'){
      const time=Math.floor(f.now()/1000)
      await f.step(17000)
      f.emit({time,post_type:'message',message_type:'group',group_id:+a,user_id:+guest,message_id:11111,
        message:[txt('/memory off')]})
    }else if(point==='online')off()
    else{
      f.command('stop',a);f.hub.tick()
      f.command('start',a);f.hub.tick()
      if(point==='prebeat')await flush()
      off()
      await f.connect()
    }
    f.say(a,'你还记得我爱做什么吗？');await f.step(4000)
    assert.equal(f.requests.length,2,point)
    assert.doesNotMatch(JSON.stringify(f.requests.at(-1).input),/drawing|画画/,point)
  }
})
test('新群直接叫名字、连续追问、自然插话都可用，不把无关群聊和旧群消息交给模型',async t=>{
  const f=setup(t)
  f.established(a);f.established(b);await f.connect()
  const plain=(room,text)=>f.say(room,'',guest,[txt(text)])
  plain(a,'我去取个快递');await f.step(2000)
  plain(b,'有人想一起玩推理游戏吗？')
  plain(a,'初华，你觉得选什么颜色好呀？')
  await f.step(3300)
  assert.equal(f.requests.length,1)
  assert.equal(f.sends.length,1);assert.equal(f.sends[0].room,a)
  plain(a,'为什么选这个呀？')
  await f.step(3300)
  assert.equal(f.sends.length,2)
  assert.deepEqual(f.requests[1].input.lines.map(x=>x.text),['初华，你觉得选什么颜色好呀？','选海棠红吧','为什么选这个呀？'])
  await f.step(3000)
  assert.equal(f.sends.length,3);assert.equal(f.sends[2].room,b)
  assert.doesNotMatch(JSON.stringify(f.requests[2]),/海棠|颜色/)
  assert.doesNotMatch(JSON.stringify(f.requests),/快递/)
})
test('新群自然回应可以随文发收藏图，点图、双图、斗图只走本机',async t=>{
  const f=setup(t)
  f.established(a);await f.connect()
  const start=f.now()
  f.say(a,'你猜呀')
  await f.step(3300)
  assert.equal(f.sends[0].attachment.id,'qq09')
  assert.equal(f.sends[0].alongside,true)
  assert.ok(f.sends[0].at-start>=1000)
  f.say(a,'',guest,[txt('来两张表情包')])
  await f.step(3300)
  assert.notEqual(f.sends[1].attachment.id,f.sends[1].second.id)
  assert.equal(f.sends[1].alongside,true)
  f.say(a,'斗图')
  await f.step(3300)
  assert.equal(f.sends[2].attachment.format,'saved')
  assert.equal(f.requests.length,0);assert.equal(f.hub.tick(),1)
})
test('新群表情服从本机开关，停群能取消在途的表情包',async t=>{
  for(const enabled of [false,true]){
    const f=setup(t,undefined,enabled)
    f.established(a);await f.connect()
    f.say(a,'你猜呀');await f.step(1800)
    if(enabled)f.command('stop',a)
    await f.step(3500)
    assert.equal(f.sends.length,enabled?0:1)
    assert.ok(!f.sends.some(x=>x.attachment))
  }
})
test('冷场邀请不会立刻抢答，无人接话才考虑发言，之后不定时自说自话',async t=>{
  const f=setup(t)
  f.established(a);await f.connect()
  f.say(a,'',guest,[txt('怎么这么安静呀？')])
  await f.step(11000)
  assert.equal(f.requests.length,0)
  await f.step(3000)
  assert.equal(f.sends.length,1)
  for(let i=0;i<6;i++){f.beat();await f.step(30000)}
  assert.equal(f.requests.length,1)
})

function seed(f,prepare=true){
  const db=new DatabaseSync(join(f.root,'community-'+hash('sha256',bot+'/'+a)+'.sqlite'))
  try{
    seedRoomNotes(db,{bot,group:a,now:f.now(),rows:[{actor:guest,style:'reason',topics:['video','ai']}]})
  }finally{db.close()}
  if(prepare)assert.ok(f.registry.prepareArrival(a))
}
test('新群第一次开启只发原文，无需预备，重复开启、重启、暂停恢复和移除重加不再介绍',async t=>{
  for(const stickers of [true,false]){
    const f=setup(t,undefined,stickers)
    f.command('start',a);f.command('start',a)
    assert.equal(await f.connect(),1)
    f.beat();await f.step(999)
    assert.equal(f.sends.length,0)
    const at=f.now()+1
    await f.step(2000)
    f.command('start',a)
    f.restart();await f.connect();await f.step(2000)
    for(const action of ['stop','remove']){
      f.command(action,a);f.hub.tick()
      f.command('start',a);await f.connect();await f.step(2000)
    }
    assert.deepEqual(f.sends,[{room:a,action:'send',text:arrivalLine,at}])
    assert.equal(f.requests.length,0)
  }
})
test('首次介绍不授予本机手动接管和学习权限，即使已有预备材料',async t=>{
  let checks=0
  const f=setup(t,undefined,false,undefined,()=>{checks++;return {ok:true,self:[]}})
  seed(f,false)
  const notes=new DatabaseSync(join(f.root,'community-'+hash('sha256',bot+'/'+a)+'.sqlite'))
  configureManualStyle(notes,true,{learn:true})
  notes.close()
  f.command('start',a);await f.connect();await f.step(2000)
  f.say(a,'你会剪视频吗？');await f.step(3500)
  assert.equal(f.sends[0].text,arrivalLine)
  assert.equal(checks,0)
  assert.doesNotMatch(f.requests[0].instruction,/刚进群|入群前的事/)
})
test('四群首次开启仍共用发送限额，受限的介绍只在有效期内的后续心跳再试',async t=>{
  for(const expired of [false,true]){
    const f=setup(t)
    const rooms=[a,b,'91444','91555']
    for(const room of rooms)f.command('start',room)
    assert.equal(await f.connect(),rooms.length)
    await f.step(2000)
    assert.equal(f.sends.length,3)
    if(expired)await f.step(120000)
    else for(let i=0;i<2;i++){f.beat();await f.step(30000)}
    f.beat();f.beat();await f.step(3000)
    assert.equal(f.sends.length,expired?3:4)
    assert.equal(new Set(f.sends.map(s=>s.room)).size,f.sends.length)
    assert.ok(f.sends.every(s=>s.text===arrivalLine&&!s.attachment))
  }
})
test('明确不适立即取消草稿与待发图，不接着逗，不影响别群和其他成员的直接问题',async t=>{
  const f=setup(t)
  f.established(a);f.established(b);await f.connect()
  f.say(a,'你猜呀')
  await f.step(1700)
  f.say(a,'',guest,[txt('你是不是在挖苦我？')])
  await f.step(3000)
  f.say(a,'发个表情包')
  f.say(b,'选哪个颜色好？')
  await f.step(4000)
  assert.deepEqual(f.sends.map(x=>x.room),[b])
  f.say(a,'能搭配哪种颜色？',owner)
  await f.step(500)
  f.say(a,'滚')
  await f.step(4000)
  assert.deepEqual(f.sends.map(x=>x.room),[b,a])
  assert.deepEqual(f.requests.map(x=>x.group),[b,a])
  assert.doesNotMatch(JSON.stringify(f.requests),/挖苦我|滚|表情包/)
})
test('新鲜但乱序的点名拒绝优先于未发出的表情，转述与迟到的普通问题仍然忽略',async t=>{
  for(const [parts,stop] of [[[tag,txt('滚')],true],[[tag,txt('你先走开吧'),{type:'face',data:{id:1}}],true],
      [[tag,txt('有人说滚')],false],[[tag,txt('今天几号？')],false],[[txt('滚')],false]]){
    const f=setup(t)
    f.established(a);await f.connect();await f.step(5000)
    f.say(a,'发张表情包')
    const time=Math.floor(f.now()/1000)-1
    await f.step(1650)
    f.emit({post_type:'message',message_type:'group',time,message_id:731,group_id:+a,user_id:+guest,message:parts})
    await f.step(3800)
    assert.equal(f.sends.length,stop?0:1,JSON.stringify(parts))
    assert.equal(f.requests.length,0)
    assert.ok(f.registry.admission(a,f.registry.activeEpoch(a)).allowed(guest))
  }
})
test('旁人明确不适时，收起正在排队的自动配图，但保留其他人普通提问',async t=>{
  for(const objection of ['你在嘲讽我吗？','别再回复我了'])for(const picture of [true,false]){
    const f=setup(t)
    f.established(a);await f.connect()
    f.say(a,picture?'你猜呀':'选哪个颜色好？')
    await f.step(1700)
    f.say(a,objection,owner)
    await f.step(3800)
    assert.equal(f.sends.length,picture?0:1)
    assert.ok(f.sends.every(s=>!s.attachment))
  }
})
test('拒绝期间不接话也不补发，点名恢复由本人决定，记忆控制始终生效',async t=>{
  const f=setup(t)
  f.established(a);await f.connect()
  f.say(a,'开启记忆');await f.step(300)
  f.say(a,'我喜欢画画');await f.step(3200)
  f.say(a,'',guest,[{type:'reply',data:{id:'94'}},txt('走开')])
  f.say(a,'发张表情包');await f.step(3200)
  assert.equal(f.sends.length,1)
  f.say(a,'忘记我');await f.step(2000)
  const admission=f.registry.admission(a,f.registry.activeEpoch(a))
  assert.equal(admission.allowed(guest),false)
  f.say(a,'恢复聊天',owner);await f.step(2000)
  f.say(a,'你觉得我喜欢什么？');await f.step(4000)
  assert.equal(f.requests.length,1)
  f.say(a,'恢复聊天');await f.step(2000)
  f.say(a,'你觉得我喜欢什么？');await f.step(4000)
  assert.equal(f.requests.length,2)
  assert.doesNotMatch(JSON.stringify(f.requests.at(-1).input),/画画|drawing|走开/)
})
test('已提交的回执仍核对，等候中的拒绝立即清空该人的后续消息',async t=>{
  const ack=Promise.withResolvers()
  const f=setup(t,undefined,true,ack.promise)
  f.established(a);await f.connect()
  f.say(a,'你建议选哪个颜色？')
  await f.step(3400)
  assert.equal(f.sends.length,1)
  f.say(a,'来两张表情包')
  f.say(a,'你在嘲讽我吗？')
  ack.resolve()
  await f.step(5000)
  f.say(a,'你怎么不说话了')
  await f.step(4000)
  assert.equal(f.sends.length,1)
  assert.equal(f.requests.length,1)
  assert.equal(f.hub.tick(),1)
})
test('明确拒绝带表情只用于收住，混合消息不转交、不执行设置，不误判其他人的对话',async t=>{
  const f=setup(t)
  f.established(a);await f.connect()
  const face={type:'face',data:{id:'111'}}
  f.say(a,'',guest,[tag,txt('滚！'),face])
  f.say(a,'发张表情包')
  await f.step(3500)
  assert.equal(f.sends.length,0)
  f.say(a,'',owner,[tag,txt('停聊'),face])
  assert.ok(f.registry.admission(a,f.registry.activeEpoch(a)).allowed(owner))
  f.say(a,'恢复聊天',owner);await f.step(500)
  f.say(a,'',owner,[{type:'at',data:{qq:guest}},txt('走开')])
  f.say(a,'',owner,[{type:'reply',data:{id:'333'}},txt('滚')])
  f.say(a,'哪种颜色好看？',owner)
  await f.step(3500)
  assert.equal(f.sends.length,1)
  assert.equal(f.requests.length,1)
  assert.deepEqual(f.requests[0].input.lines.map(r=>r.text),['哪种颜色好看？'])
})
test('强烈拒绝只在本次连接暂避十分钟，之后不追发，正常用语不触发',async t=>{
  const f=setup(t)
  f.established(a);await f.connect()
  f.say(a,'',guest,[txt('初华滚')])
  for(let j=0;j<19;j++){f.beat();await f.step(30000)}
  f.beat()
  f.say(a,'给我发张表情包')
  await f.step(31000)
  f.beat()
  assert.equal(f.sends.length,0)
  assert.equal(f.requests.length,0)
  f.say(a,'这个版本能回滚吗？');await f.step(4000)
  assert.equal(f.requests.length,1)
  assert.equal(f.sends.length,1)
})
test('两分钟内不接冷场和同一人的追问，之后只处理新问题',async t=>{
  const f=setup(t)
  f.established(a);await f.connect()
  f.say(a,'这玩笑一点都不好笑')
  await f.step(11000)
  f.say(a,'',owner,[txt('怎么这么安静呀？')])
  await f.step(16000)
  f.say(a,'那你为什么这样？')
  await f.step(5000)
  assert.equal(f.sends.length,0)
  assert.equal(f.requests.length,0)
  for(let n=0;n<3;n++){f.beat();await f.step(30000)}
  f.beat()
  f.say(a,'我重新问个别的，推荐哪种颜色？');await f.step(4200)
  assert.equal(f.requests.length,1)
  assert.deepEqual(f.requests[0].input.lines.map(r=>r.text),['我重新问个别的，推荐哪种颜色？'])
})
test('温和恢复只在指定群生效，开头接直接问题和续聊，静默期结束前的插话不补发',async t=>{
  const f=setup(t)
  seed(f)
  f.command('start',a);await f.connect();await f.step(3000)
  f.command('stop',a);f.hub.tick()
  const paused=f.registry.rooms().find(row=>row.room===a)
  assert.ok(f.registry.prepareReturn(a,paused.epoch))
  f.command('start',a);f.established(b);await f.connect()
  f.say(a,'',guest,[txt('有人想一起玩推理游戏吗？')])
  f.say(b,'你猜呀')
  await f.step(10000)
  assert.equal(f.sends.length,2)
  assert.ok(f.sends.at(-1).attachment)
  f.say(a,'你猜呀');await f.step(3500)
  assert.equal(f.requests.length,1)
  assert.equal(f.sends.at(-1).room,a)
  assert.ok(!f.sends.at(-1).attachment)
  assert.match(f.requests[0].instruction,/放下输赢和玩笑/)
  assert.doesNotMatch(JSON.stringify(f.requests[0].input),/cautious/)
  f.say(a,'',guest,[txt('为什么这么猜呀？')]);await f.step(3500)
  assert.equal(f.requests.length,2)
  assert.doesNotMatch(JSON.stringify(f.requests),/推理游戏吗/)
  f.say(a,'',guest,[txt('今晚有人打游戏吗？')]);await f.step(3500)
  assert.equal(f.requests.length,2)
  f.say(a,'来两张表情包');await f.step(3000)
  assert.equal(f.sends.length,4)
  assert.equal(f.requests.length,2)
  for(let n=0;n<29;n++){f.beat();await f.step(30000)}
  f.beat()
  f.say(a,'',guest,[txt('怎么这么安静呀？')])
  await f.step(15000)
  assert.equal(f.requests.length,2)
  f.say(a,'',guest,[txt('有人想一起玩推理游戏吗？')])
  await f.step(9000)
  assert.equal(f.requests.length,3)
  assert.equal(f.sends.filter(r=>r.text===arrivalLine).length,1)
})
test('接管核对失败可见，恢复后只接新的消息',async t=>{
  let ok=true
  const f=setup(t,undefined,true,undefined,()=>ok?{ok:true,self:[]}:{ok:false})
  seed(f)
  const notes=new DatabaseSync(join(f.root,'community-'+hash('sha256',bot+'/'+a)+'.sqlite'))
  configureManualStyle(notes,true)
  notes.close()
  f.command('start',a)
  await f.connect()
  const health=()=>f.hub.tick(row=>{assert.equal(row.handoff,1);assert.equal(row.verified,Number(ok))})
  await f.step(3000)
  health()
  ok=false
  f.say(a,'能听见吗？')
  await f.step(5000)
  health()
  assert.equal(f.requests.length,0)
  ok=true
  f.beat()
  await f.step(20000)
  health()
  assert.equal(f.requests.length,0)
  f.say(a,'那现在呢？')
  await f.step(4500)
  assert.equal(f.requests.length,1)
  assert.deepEqual(f.requests[0].input.lines.map(x=>x.text),['那现在呢？'])
})
test('手动发言后的同群裸引用待让话结束再接续，不杜撰原文，核验失败不再发言',async t=>{
  let self=[]
  const f=setup(t,undefined,true,undefined,()=>({ok:true,self}))
  seed(f)
  const notes=new DatabaseSync(join(f.root,'community-'+hash('sha256',bot+'/'+a)+'.sqlite'))
  configureManualStyle(notes,true)
  notes.close()
  f.command('start',a)
  await f.connect()
  await f.step(3000)
  self=[{id:'881',time:Math.floor(f.now()/1000),flags:0}]
  f.past.set('881',{room:a,actor:bot})
  const quote=(id,at=false)=>f.say(a,'',guest,[reply(id),...(at?[tag]:[]),txt('那这个模型会猜谜吗？')])
  await f.step(24000)
  quote('881')
  await f.step(4000)
  assert.equal(f.requests.length,0)
  f.beat()
  await f.step(8500)
  assert.equal(f.requests.length,1)
  assert.equal(f.sends.length,2)
  assert.deepEqual(f.requests[0].input.lines.map(x=>x.text),['那这个模型会猜谜吗？'])
  assert.match(f.requests[0].instruction,/看不到被引用的原文/)
  quote('882',true)
  await f.step(4500)
  self=[]
  f.past.delete('881')
  quote('881',true)
  await f.step(4500)
  assert.equal(f.requests.length,1)
})
test('等待裸引用时小号再次发言会取消旧问题，后续心跳不补答',async t=>{
  let self=[]
  const f=setup(t,undefined,true,undefined,()=>({ok:true,self}))
  seed(f)
  const notes=new DatabaseSync(join(f.root,'community-'+hash('sha256',bot+'/'+a)+'.sqlite'))
  configureManualStyle(notes,true)
  notes.close()
  f.command('start',a);await f.connect();await f.step(3000)
  const manual=id=>{
    self.push({id,time:Math.floor(f.now()/1000),flags:0})
    f.past.set(id,{room:a,actor:bot})
  }
  manual('661')
  await f.step(24000)
  f.say(a,'',guest,[reply('661'),txt('你觉得选哪个颜色？')])
  await f.step(3000)
  manual('662')
  f.beat();await f.step(20000)
  f.beat();await f.step(20000)
  assert.equal(f.requests.length,0)
  assert.equal(f.sends.length,1)
})
test('手动发言让当前群收住，不学自己的回执，不挡别群，超时后只接新问题',async t=>{
  let self=[]
  const f=setup(t,undefined,true,undefined,room=>{
    assert.equal(room,a)
    return {ok:true,self}
  })
  seed(f)
  const notes=new DatabaseSync(join(f.root,'community-'+hash('sha256',bot+'/'+a)+'.sqlite'))
  t.after(()=>notes.close())
  configureManualStyle(notes,true,{learn:true})
  f.command('start',a);f.established(b)
  await f.connect()
  await f.step(2000)
  assert.equal(f.sends.length,1)
  const event=(id,flags=7)=>({id,time:Math.floor(f.now()/1000),flags})
  self=[event('92')]
  f.say(a,'你觉得哪个颜色好看？')
  await f.step(700)
  assert.equal(f.requests.length,1)
  self.push(event('848'))
  await f.step(3000)
  assert.equal(f.sends.length,1)
  assert.equal(notes.prepare('select count(*) n from manual_samples').get().n,1)
  f.say(a,'初华，你能听见吗？')
  f.say(b,'你觉得哪个颜色好看？')
  await f.step(3500)
  assert.deepEqual(f.sends.map(r=>r.room),[a,b])
  assert.deepEqual(f.requests.map(r=>r.group),[a,b])
  f.beat()
  await f.step(28500)
  f.beat()
  assert.equal(f.sends.length,2)
  f.say(a,'猜个谜语好不好？')
  await f.step(4000)
  assert.deepEqual(f.sends.map(r=>r.room),[a,b,a])
  assert.deepEqual(f.requests.at(-1).input.lines.map(r=>r.text),['猜个谜语好不好？'])
  assert.equal(notes.prepare('select count(*) n from manual_samples').get().n,1)
  assert.equal(f.hub.tick(),2)
})
test('预备群和普通新群各自只发一次文字介绍，只有预备群载入本群提示，普通成员不预授记忆',async t=>{
  const f=setup(t)
  seed(f)
  assert.equal(f.registry.prepareArrival(a),false)
  assert.equal(await f.connect(),0)
  f.command('start',a);f.command('start',b)
  assert.equal(await f.connect(),2)
  await f.step(900);assert.equal(f.sends.length,0)
  await f.step(2500);f.beat();await f.step(2000)
  assert.deepEqual(f.sends.map(({room,text})=>[room,text]),[[a,arrivalLine],[b,arrivalLine]])
  assert.ok(f.sends.every(s=>!s.attachment&&!s.alongside&&!s.second))
  assert.equal(f.requests.length,0)
  f.say(a,'欢迎进入虚构群，请阅读公告噢');await f.step(3400)
  assert.equal(f.requests.length,0);assert.equal(f.sends.length,2)
  f.say(a,'你会剪视频吗？');f.say(b,'你会剪视频吗？');await f.step(3100)
  const first=f.requests.find(x=>x.group===a),other=f.requests.find(x=>x.group===b)
  assert.match(first.instruction,/刚进群/)
  assert.doesNotMatch(other.instruction,/刚进群|入群前的事/)
  assert.deepEqual(first.input.context,{})
  assert.doesNotMatch(first.instruction,/结论后跟|就这次对方提起/)
  f.command('stop',a);f.hub.tick()
  f.command('start',a);await f.connect();await f.step(3100)
  f.say(a,'开启记忆');await f.step(300)
  f.say(a,'有什么剪视频的办法？');await f.step(3100)
  const second=f.requests.at(-1)
  assert.match(second.instruction,/结论后跟/)
  assert.match(second.instruction,/就这次对方提起/)
  assert.doesNotMatch(JSON.stringify(second),new RegExp([guest,bot,'room_suggestions','reason','video'].join('|')))
  assert.deepEqual(second.input.context.interests,[])
  f.say(a,'',guest,[txt('退出试聊')]);await f.step(250)
  f.say(a,'恢复聊天');f.say(a,'开启记忆')
  await f.step(32000);f.beat();await f.step(32000);f.beat()
  f.say(a,'再推荐一个视频？');await f.step(3100)
  assert.doesNotMatch(f.requests.at(-1).instruction,/结论后跟|就这次对方提起/)
  f.command('remove',a);f.hub.tick()
  f.command('start',a);await f.connect();await f.step(3100)
  assert.deepEqual(f.sends.filter(s=>s.text===arrivalLine).map(s=>s.room),[a,b])
})
test('撤销授权时取消待发介绍，恢复也不补发。权限不允许原群预置',async t=>{
  const f=setup(t)
  assert.equal(f.registry.prepareArrival(home),false)
  seed(f)
  f.command('start',a);await f.connect()
  f.command('stop','all');f.hub.tick()
  f.command('start',a);await f.connect()
  await f.step(2500)
  assert.equal(f.sends.length,0)
})
test('候选仅供对应房间已开记忆的本人参考，冷场、无关话题、伪造材料、过期和关闭记忆均受限',t=>{
  const db=new DatabaseSync(':memory:')
  t.after(()=>db.close())
  let ms=1800000000000
  const now=()=>ms, opts={bot,group:a,started:ms,now}
  for(const row of [{actor:guest,style:'secret',topics:[]},{actor:guest,style:null,topics:['unknown']},
    {actor:guest,style:'short',topics:[],text:'secret'}]){
    assert.throws(()=>seedRoomNotes(db,{bot,group:a,rows:[row],now:ms}))
  }
  const rows=[{actor:guest,style:'short',topics:['game']}]
  seedRoomNotes(db,{bot,group:a,rows,now:ms})
  assert.throws(()=>seedRoomNotes(db,{bot,group:a,rows,now:ms}))
  assert.equal(openRoomNotes(db,{...opts,group:b}),undefined)
  const notes=openRoomNotes(db,opts)
  const m={context:{interests:[]},current:()=>true}
  const cue=()=>notes.hints(guest,'玩什么游戏',m,'follow')
  assert.deepEqual(cue(),{newcomer:true,style:'short',onTopic:true})
  assert.deepEqual(notes.hints(guest,'玩什么游戏',m,'join'),{newcomer:true})
  assert.deepEqual(notes.hints(owner,'玩什么游戏',m,'direct'),{newcomer:true})
  assert.equal(notes.hints(guest,'电脑',m,'direct').onTopic,undefined)
  assert.ok(notes.hints(owner,'示例甲',m,'direct').otherName)
  assert.ok(notes.hints(owner,'大家平时喜欢聊啥呀',m,'direct').aboutRoom)
  ms+=3*86400_000
  assert.equal(cue().newcomer,false)
  notes.update({origin:'G:'+b,actor:guest,text:'/memory off'},{control:true})
  assert.equal(cue().style,'short')
  ms+=27*86400_000
  assert.deepEqual(cue(),{newcomer:false})
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM room_suggestions').get().n,0)
})
