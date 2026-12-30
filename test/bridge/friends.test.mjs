import test from 'node:test'
import assert from 'node:assert/strict'
import {createHmac} from 'node:crypto'
import {mkdtempSync,rmSync,readdirSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {setImmediate as flush} from 'node:timers/promises'
import {openFriends} from '../../src/bridge/friends.mjs'
import {createDirect} from '../../src/private/relay.mjs'
import {privateWriter} from '../../src/core/models.mjs'

const bot='12345',admin='23456',a='93456',b='34567',seed='c'.repeat(64)
const options={confirmed:true,publish:true,cloud:true,tail:'3456'}
const answer={status:'completed',output:[{type:'message',role:'assistant',content:[
  {type:'output_text',text:JSON.stringify({draft:'我在听呢。'})}]}]}
function setup(t,{pause,online=true}={}){
  const root=mkdtempSync(join(tmpdir(),'poly-friends-'))
  let ms=1700000000000,next=101,active=true
  const now=()=>ms
  const clock={now,sleep:async n=>{ms+=n}}
  const peers=new Set([a,b]),sent=[],calls=[],opened=[],relays=new Map()
  const life=new AbortController()
  const gateway={writer:privateWriter.id,complete:async r=>{calls.push(r.body);return answer},close(){}}
  function channel(signal,fail,deliver,natural,role){
    assert.equal(role,'friend')
    let peer
    return async(data,current)=>{
      if(!peer){
        peer=data.peer
        opened.push(peer)
        assert.deepEqual(data,{...options,peer})
        if(pause)await pause
        if(!peers.has(peer))throw Error('not friend')
        const key=createHmac('sha256',seed).update(JSON.stringify(['friend-v1',bot,admin,peer])).digest('hex')
        return {bot,peer,key}
      }
      if(!current())return {cancelled:true}
      if(!peers.has(peer)){fail();throw Error('removed')}
      if(data.action==='check')return {ok:true}
      assert.deepEqual(Object.keys(data),['action','text'])
      assert.equal(data.action,'send')
      sent.push({peer,text:data.text})
      return {ok:true,messageId:String(5000+sent.length)}
    }
  }
  const router=openFriends({bot,admin,seed,options,gateway,now,channel,signal:life.signal,
    path:file=>join(root,file),grant:()=>active,connectedAt:ms-300000,onChange(){},
    create:config=>{
      const relay=createDirect({...config,now,clock,debounce:0,groupCommand(){throw Error('privileged')}})
      relays.set(config.peer,relay)
      return relay
    }})
  const emit=data=>router.accept({self_id:+bot,time:Math.floor(ms/1000),...data})
  const beat=()=>emit({post_type:'meta_event',meta_event_type:'heartbeat',status:{online:true,good:true}})
  function say(id,text,extra={}){
    const message_id=++next
    emit({post_type:'message',message_type:'private',sub_type:'friend',user_id:+id,sender:{user_id:id},
      message_id,message:[{type:'text',data:{text}}],...extra})
    return message_id
  }
  if(online)beat()
  t.after(()=>{life.abort();rmSync(root,{recursive:true,force:true})})
  return {say,beat,emit,opened,sent,calls,router,relays,peers,remove:()=>{active=false},
    files:()=>readdirSync(root),advance:n=>{ms+=n}}
}
test('同尾号的好友与管理员严格分开，多人并行私聊只向各自回复，跨会话记忆互不相通',async t=>{
  const f=setup(t)
  f.advance(21000)
  f.say(admin,'你认识我吗')
  f.say(a,'上次推理游戏你输了，我欠你一个焦糖布丁')
  f.say(b,'我养了两只白猫')
  await flush()
  assert.deepEqual(f.sent.map(x=>x.peer).sort(),[a,b].sort())
  assert.ok(f.sent.every(x=>x.text.includes('关闭记忆')))
  assert.deepEqual(f.router.snapshot(),{received:2,calls:2,sent:2,inFlight:false})
  assert.ok(f.calls.every(r=>r.model===privateWriter.id))
  assert.equal(f.files().filter(file=>/^friend-[a-f0-9]{64}\.sqlite$/.test(file)).length,2)
  assert.ok(!f.files().includes('direct.sqlite'))
  f.emit({post_type:'notice',notice_type:'friend_delete',user_id:a})
  f.beat()
  f.say(a,'还记得我欠你什么吗？')
  f.say(b,'你觉得我养什么好？')
  await flush()
  const calls=f.calls.slice(2).map(r=>r.input)
  assert.match(calls.find(x=>x.includes('欠你什么')),/焦糖布丁/)
  assert.doesNotMatch(calls.find(x=>x.includes('养什么')),/焦糖布丁|推理游戏/)
  f.say(a,'关闭记忆')
  await flush()
  f.emit({post_type:'notice',notice_type:'friend_delete',user_id:a})
  f.say(a,'还记得我欠你什么吗？')
  await flush()
  assert.equal(f.relays.get(a).snapshot().memory,false)
  assert.equal(f.relays.get(b).snapshot().memory,true)
  assert.doesNotMatch(f.calls.at(-1).input,/焦糖布丁/)
})
test('好友不能停服务、管理授权或切换特殊模型，停聊只影响本人',async t=>{
  const f=setup(t)
  for(const cmd of ['/shadow off','/friend auto off','/friend add 45678','/groups','/group stop all','/admin','/grok 今天吃啥']){
    f.say(a,cmd)
    await flush()
  }
  assert.equal(f.sent.length,0)
  assert.equal(f.calls.length,0)
  assert.equal(f.opened.length,1)
  f.say(a,'停聊')
  f.say(a,'吃什么好呢')
  f.say(b,'午饭吃什么好呢')
  await flush()
  assert.deepEqual(f.sent.map(r=>r.peer),[b])
  f.say(a,'/memory resume')
  f.say(a,'吃什么好呢')
  await flush()
  assert.equal(f.sent.at(-1).peer,a)
})
test('申请、临时会话、旧消息、身份不符、好友验证失败均不开库，不发送',async t=>{
  const f=setup(t,{online:false})
  f.say(a,'心跳之前')
  f.beat()
  for(const extra of [{post_type:'request'},{sub_type:'group'},{temp_source:1},{time:1},{group_id:12345},
    {sender:{user_id:b}},{sender:undefined},{target_id:b},{self_id:a},{message_id:0}])f.say(a,'你好',extra)
  f.say('81234','还没通过申请')
  await flush()
  assert.deepEqual(f.opened,['81234'])
  assert.deepEqual(f.files(),['friend-control.sqlite'])
  assert.deepEqual(f.calls,[])
})
test('首次核验期间的撤回、自动开关与单独停用立即阻止未提交的发送',async t=>{
  const gate=Promise.withResolvers()
  const f=setup(t,{pause:gate.promise})
  const source=f.say(a,'上次你赢了那局')
  f.emit({post_type:'notice',notice_type:'friend_recall',message_id:source,user_id:a})
  f.say(b,'这条不会发')
  f.router.command('friend-remove',b)
  gate.resolve()
  await flush()
  assert.deepEqual(f.sent,[])
  assert.deepEqual(f.calls,[])
  f.router.command('friend-off','')
  f.say(a,'暂停期间')
  f.say(b,'暂停期间')
  await flush()
  assert.deepEqual(f.sent,[])
  f.router.command('friend-add',a)
  f.say(a,'想听首歌呀')
  await flush()
  assert.equal(f.sent.length,1)
  f.peers.delete(a)
  f.say(a,'删好友以后')
  await flush()
  assert.equal(f.calls.length,1)
  f.router.command('friend-on','')
  f.say(b,'自动授权不能解除单独停用')
  await flush()
  assert.equal(f.sent.length,1)
  f.remove()
  f.say(b,'本机关闭')
  await flush()
  assert.equal(f.sent.length,1)
})
