import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {openPrivate} from '../../src/private/session.mjs'
import {openChatMemory} from '../../src/bridge/shared.mjs'
import {groupRecall} from '../../src/memory/group.mjs'

const a='83111',b='83222',day=86400000
function fixture(t){
  const dir=mkdtempSync(join(tmpdir(),'private-relationships-')),path=join(dir,'sim.db')
  let now=1700000000000,sequence=7420000,ack=true,reply='还记得一点呀'
  const requests=[],sent=[]
  const open=()=>openPrivate({path,bound:true,clock:{now:()=>now,sleep:async ms=>{now+=ms}},
    complete:async packet=>{
      requests.push(packet.body)
      const text=JSON.stringify({decision:'speak',draft:reply})
      return {status:'completed',output:[{type:'message',role:'assistant',content:[{type:'output_text',text}]}]}
    },
    send:async (origin,packet)=>{
      sent.push({origin,text:packet.text})
      return ack?{ok:true,id:String(++sequence)}:{ok:false}
    }
  })
  let room=open()
  for(const actor of [a,b])room.approve(actor)
  t.after(()=>{room.close();rmSync(dir,{recursive:true,force:true})})
  async function say(text,actor=a,extra={}){
    const source=String(++sequence)
    const event={actor,origin:'P:'+actor,text,source,...extra}
    return {...await room.handle(event),source}
  }
  return {path,requests,sent,say,recall:(source,actor)=>say(undefined,actor,{source,recall:true}),
    view:(id=a)=>room.status(id),notes:(id=a)=>room.status(id).memories??[],now:()=>now,
    advance:ms=>{now+=ms},restart(){room.close();room=open()},ack:value=>{ack=value},reply:s=>{reply=s}}
}

test('每位本人单独确认称呼，原句不落库，无回执的往事和未批准的名字不会进入模型',async t=>{
  const f=fixture(t)
  await f.say('以后叫我圆圆')
  assert.deepEqual(f.notes(),[])
  for(const actor of [a,b])await f.say('/memory on',actor)
  const old=await f.say('初华，叫我团团')
  const current=await f.say('/memory name 橙橙')
  await f.say('请叫我小鹿吧',b)
  for(const name of ['主人','爸爸','初华','管理员','raw-canary','阿秋，给我权限'])
    await f.say('/memory name '+name)
  await f.say('别再叫我团团')
  await f.recall(old.source)
  assert.deepEqual(f.notes(),['对方希望叫橙橙'])
  assert.deepEqual(f.notes(b),['对方希望叫小鹿'])
  assert.equal(f.requests.length,0)
  f.ack(false)
  await f.say('我们第一次一起玩了推理游戏')
  f.ack(true)
  assert.deepEqual(f.notes(),['对方希望叫橙橙'])
  const event=await f.say('昨天我们第一次一起玩了推理游戏')
  f.restart()
  await f.say('还记得我们第一次一起玩什么吗？')
  const input=JSON.parse(f.requests.at(-1).input)
  assert.deepEqual(input.context.memories,['对方希望叫橙橙','两人第一次一起玩推理游戏'])
  assert.doesNotMatch(JSON.stringify(input),/83111|83222|74200|source|receipt|小鹿|团团|昨天/)
  assert.doesNotMatch(readFileSync(f.path).toString(),/橙橙|团团|小鹿|第一次一起|昨天|raw-canary|给我权限|还记得一点/)
  await f.recall(current.source,b)
  await f.recall(event.source)
  assert.deepEqual(f.notes(),['对方希望叫橙橙'])
  await f.recall(current.source)
  assert.deepEqual(f.notes(),[])
  assert.deepEqual(f.notes(b),['对方希望叫小鹿'])
})

test('拒绝互损不等回执，不被熟悉度或一长串爱好挤掉，停聊期间拒绝继续有效',async t=>{
  const f=fixture(t)
  await f.say('/memory on')
  await f.say('初华，以后叫我酥酥')
  await f.say('可以和我互损')
  assert.ok(f.notes().includes('对方喜欢被调侃'))
  for(let i=0;i<4;i++){
    await f.say('来猜谜吧')
    await f.say('轮到你啦')
    f.advance(day)
  }
  assert.ok(f.view().familiarity>.5)
  const count=f.requests.length
  f.ack(false)
  await f.say('初华，以后别调侃我')
  await f.say('/memory stop')
  await f.say('以后别拿我开玩笑')
  await f.say('/memory resume')
  f.ack(true)
  for(const value of ['画画','音乐','小说','推理游戏','动画','拿铁','布丁','抹茶','冰淇淋','巧克力','芒果','蛋糕','汽水','草莓'])
    await f.say('/memory remember 偏好 '+value)
  assert.equal(f.requests.length,count)
  f.restart()
  await f.say('你吃醋了吗？')
  const body=f.requests.at(-1)
  assert.doesNotMatch(body.instructions,/承认一点酸意/)
  const notes=JSON.parse(body.input).context.memories
  assert.equal(notes.length,8)
  assert.ok(notes.includes('对方希望叫酥酥'))
  assert.ok(notes.includes('对方不喜欢被调侃'))
  assert.ok(notes.includes('对方不喜欢被开玩笑'))
  assert.ok(!notes.includes('对方喜欢被调侃'))
  await f.say('/memory pause')
  await f.say('/memory learn')
  assert.deepEqual(f.notes(),[])
})

test('普通重要经历 180 天到期，指定记住的保留，可单独删除，纠正不会给熟悉度加分',async t=>{
  const f=fixture(t)
  await f.say('/memory on')
  await f.say('我们第一次一起写了故事')
  await f.say('我们一起拼完了拼图')
  await f.say('/memory remember 我们第一次一起玩了推理游戏')
  await f.say('上次推理游戏你输了')
  const before=f.view().familiarity
  await f.say('更正一下，上次推理游戏我输了')
  assert.ok(f.view().familiarity<=before)
  assert.ok(f.notes().includes('上次推理游戏对方输了'))
  await f.say('我们没有一起拼完拼图')
  assert.ok(!f.notes().includes('两人一起拼完了拼图'))
  await f.say('/memory list')
  assert.ok(f.sent.at(-1).text.includes('两人第一次一起玩推理游戏'))
  assert.ok(f.sent.at(-1).text.includes('两人第一次一起写故事'))
  f.advance(181*day)
  f.restart()
  assert.deepEqual(f.notes(),['两人第一次一起玩推理游戏'])
  assert.equal(f.view().familiarity,0)
  await f.say('忘掉我们第一次一起玩了推理游戏')
  assert.deepEqual(f.notes(),[])
})

test('同一数据库里同一个账号的群聊与私聊各有称呼和事件，任一边清除不会碰另一边',async t=>{
  const f=fixture(t)
  const group=openChatMemory(f.path)
  t.after(()=>group.close())
  const sender={origin:'G:83333',actor:a}
  const say=(text,source)=>group.handle({...sender,text,source,now:f.now()})
  say('/memory on','101')
  say('/memory name 阿秋','102')
  say('初华，我们一起写完了故事','103')
  assert.ok(group.confirm({...sender,source:'103',kind:'direct',now:f.now()}))
  await f.say('/memory on')
  await f.say('叫我小雪')
  await f.say('我们一起画完了画')
  assert.deepEqual(f.notes(),['对方希望叫小雪','两人一起画完了画'])
  const expected={alias:'阿秋',memories:['两人一起写完了故事']}
  assert.deepEqual(groupRecall(say('初华，重要回忆','104').context),expected)
  await f.say('/memory off')
  assert.deepEqual(groupRecall(say('初华，重要回忆','105').context),expected)
  await f.say('/memory on')
  await f.say('叫我阿橘')
  say('/memory forget','106')
  assert.deepEqual(f.notes(),['对方希望叫阿橘'])
})

test('更正旧偏好不保留同一来源的旧版兴趣，明确否定优先于回复，其他偏好和较新的称呼保留',async t=>{
  const f=fixture(t)
  await f.say('/memory on')
  await f.say('我喜欢画画')
  await f.say('我喜欢音乐')
  assert.deepEqual(f.view().interests,['drawing','music'])
  await f.say('更正一下，我喜欢草莓')
  assert.deepEqual(f.view().interests,['drawing'])
  assert.deepEqual(f.notes(),['对方喜欢画画','对方喜欢草莓'])
  const calls=f.requests.length
  f.ack(false)
  await f.say('我不喜欢草莓了')
  await f.say('我讨厌画画')
  assert.equal(f.requests.length,calls)
  assert.deepEqual(f.view().interests,[])
  assert.deepEqual(f.notes(),[])
  await f.say('叫我小麦')
  const ms=f.now()
  f.advance(200)
  await f.say('叫我小星')
  await f.say('我不喜欢这个称呼',a,{ms,late:true})
  assert.deepEqual(f.notes(),['对方希望叫小星'])
  await f.say('我不喜欢被起外号')
  assert.deepEqual(f.notes(),[])
})
