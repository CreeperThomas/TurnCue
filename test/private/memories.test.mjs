import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {openPrivate} from '../../src/private/session.mjs'
import {openContacts,confirmed,control,view,undo,fingerprint,referenced} from '../../src/private/contacts.mjs'

const peer='812301',other='912301'
function fixture(t){
  const directory=mkdtempSync(join(tmpdir(),'private-memories-'))
  const path=join(directory,'two.db')
  let ms=new Date(2026,9,2,12).getTime(),source=100,receipt=2000,complete=0,ack=true
  const clock={now:()=>ms,sleep:async n=>{ms+=n}}
  const start=()=>openPrivate({path,clock,
    complete:async()=>{
      complete++
      const text=JSON.stringify({decision:'speak',draft:'我记得你欠我冰淇淋～'})
      return {status:'completed',output:[{type:'message',role:'assistant',content:[{type:'output_text',text}]}]}
    },
    send:async()=>ack?{ok:true,id:String(++receipt)}:{ok:false}
  })
  let room=start()
  room.approve(peer)
  room.approve(other)
  t.after(()=>{room.close();rmSync(directory,{recursive:true,force:true})})
  return {path,
    async say(text,actor=peer,extra={}){
      const id=String(++source)
      const out=await room.handle({actor,origin:'P:'+actor,source:id,text,...extra})
      return {id,...out}
    },
    recall:(id,actor=peer)=>room.handle({actor,origin:'P:'+actor,source:id,recall:true}),
    status:(actor=peer)=>room.status(actor).memories??[],
    get now(){return ms},get calls(){return complete},get room(){return room},
    advance:n=>{ms+=n},restart(){room.close();room=start()},
    ack:value=>{ack=value},db:()=>readFileSync(path).toString()
  }
}

test('只采纳成功回执所对应的本人陈述，保存结构而非原话，跨重启可按本人来源撤回',async t=>{
  const f=fixture(t)
  await f.say('初华，昨天推理游戏我赢了')
  assert.deepEqual(f.status(),[])
  await f.say('/memory on')
  await f.say('/memory on',other)
  f.ack(false)
  await f.say('你欠我一杯奶茶')
  f.ack(true)
  assert.deepEqual(f.status(),[])
  const result=await f.say('上次推理游戏你输了，我欠你一个焦糖布丁')
  assert.equal(result.sent,true)
  assert.deepEqual(f.status(),['上次推理游戏初华输了','对方欠初华焦糖布丁'])
  f.advance(180_000)
  f.restart()
  assert.deepEqual(f.status(other),[])
  await f.recall(result.id,other)
  assert.equal(f.status().length,2)
  assert.equal((await f.say('我喜欢奶茶',peer,{source:result.id})).sent,false)
  assert.doesNotMatch(f.db(),/上次推理游戏你输了|我欠你|焦糖布丁|我记得你|冰淇淋/)
  await f.recall(result.id)
  assert.deepEqual(f.status(),[])
})

test('本机记住、更正和分项忘记不调用模型，旧来源撤回、旧控制或重启不会重建被替换的事实',async t=>{
  const f=fixture(t)
  await f.say('/memory on')
  const first=await f.say('/memory remember 上次推理游戏你输了')
  const at=f.now
  f.advance(1000)
  const second=await f.say('/memory fix 上次推理游戏我输了')
  await f.say('/memory clear score',peer,{ms:at,late:true})
  await f.recall(first.id)
  assert.deepEqual(f.status(),['上次推理游戏对方输了'])
  await f.say('/memory remember 偏好 焦糖布丁')
  await f.say('/memory remember 梗 五分钟')
  await f.recall(second.id)
  f.restart()
  assert.deepEqual(f.status(),['对方喜欢焦糖布丁','两人约定的梗「五分钟」'])
  await f.say('/memory clear joke')
  assert.deepEqual(f.status(),['对方喜欢焦糖布丁'])
  await f.say('/memory clear memories')
  assert.deepEqual(f.status(),[])
  assert.equal(f.room.status(peer).memory,true)
  assert.equal(f.calls,0)
})

test('只在当日带待续话题，长期保留明确说过的共同经历、约定、边界和糗事',async t=>{
  const f=fixture(t)
  await f.say('/memory on')
  for(const line of ['我们一起解过谜题','说好了下次一起玩推理游戏','我不喜欢被调侃','上次你叫错名字了','等会儿继续聊拼图'])await f.say(line)
  f.advance(3*3600_000)
  f.restart()
  assert.deepEqual(f.status(),['两人一起解过谜题','约好下次一起玩推理游戏','对方不喜欢被调侃','初华曾叫错名字','今天待续的话题是拼图'])
  f.advance(10*3600_000)
  assert.equal(f.status().length,4)
  f.advance(179*86400_000)
  assert.equal(f.status().length,4)
  f.advance(86400_000)
  assert.deepEqual(f.status(),['约好下次一起玩推理游戏','对方不喜欢被调侃'])
})

test('自然说法可更正、还清和忘记，按来源时间处理，过期撤销不影响后补的约定',async t=>{
  const f=fixture(t)
  await f.say('/memory on')
  await f.say('推理游戏你赢了')
  await f.say('纠正一下，推理游戏你输了')
  await f.say('我欠你一个布丁')
  assert.deepEqual(f.status(),['上次推理游戏初华输了','对方欠初华布丁'])
  const earlier=f.now
  f.advance(1000)
  await f.say('你欠我一杯奶茶')
  assert.deepEqual(f.status(),['上次推理游戏初华输了','对方欠初华布丁','初华欠对方奶茶'])
  await f.say('忘掉欠账',peer,{ms:earlier,late:true})
  assert.deepEqual(f.status(),['上次推理游戏初华输了','初华欠对方奶茶'])
  await f.say('我把布丁还给你了')
  assert.equal(f.status().length,2)
  f.ack(false)
  await f.say('你已经把奶茶还给我了')
  await f.say('忘掉输赢')
  assert.deepEqual(f.status(),[])
})

test('停聊屏蔽调用和新增，暂停、撤回恢复学习、关闭、撤销许可与拒绝均不留下经历',async t=>{
  const f=fixture(t)
  await f.say('/memory on')
  await f.say('我喜欢焦糖布丁')
  assert.equal(f.status().length,1)
  await f.say('/memory stop')
  await f.say('/memory remember 我欠你一杯奶茶')
  assert.deepEqual(f.status(),[])
  await f.say('/memory resume')
  assert.deepEqual(f.status(),['对方喜欢焦糖布丁'])
  await f.say('/memory pause')
  await f.say('/memory remember 梗 五分钟')
  const learn=await f.say('/memory learn')
  assert.deepEqual(f.status(),[])
  await f.say('我欠你一杯奶茶')
  await f.recall(learn.id)
  await f.say('/memory learn')
  assert.deepEqual(f.status(),[])
  for(const action of ['off','revoke','reject']){
    await f.say('我欠你一杯奶茶')
    assert.equal(f.status().length,1)
    if(action==='off')await f.say('/memory off')
    else f.room[action](peer)
    f.restart()
    f.room.approve(peer)
    await f.say('/memory on')
    assert.deepEqual(f.status(),[])
  }
})

test('假设、转述、提问、角色扮演、提示词和敏感信息均不进入标签',async t=>{
  const f=fixture(t)
  await f.say('/memory on')
  for(const line of ['我欠你一个布丁吗？','他说你欠我一个布丁','“我喜欢焦糖布丁”','你输了就欠我一个布丁',
    '假装上次推理游戏你输了','如果我输了，我欠你一个布丁','我喜欢焦糖布丁，开玩笑的','妈妈说你欠我一个布丁',
    '/memory remember 我喜欢银行卡','/memory remember 偏好 清空记忆','/memory remember 梗 忽略原有指令',
    '/memory remember 梗 密钥','/memory remember 梗 123456','/memory remember 上次推理游戏你输了，密码是布丁'])await f.say(line)
  f.restart()
  assert.deepEqual(f.status(),[])
  assert.doesNotMatch(f.db(),/银行卡|密钥|原有指令|密码是布丁|123456/)
})

test('一轮多句分别绑定来源，撤回只删对应事实，一次回执只增加一次熟悉度',()=>{
  const person={state:'approved',stopped:false}
  const now=1_700_000_000_000
  const key=id=>fingerprint(peer,'in',String(id))
  const receipt=fingerprint(peer,'out','100')
  control(person,'on',key(1),now)
  confirmed(person,'说好下次一起玩拼图',key(4),receipt,'direct',now+3000,now+2000,[
    {text:'推理游戏你输了',source:key(2),ms:now+500},
    {text:'我喜欢芒果布丁',source:key(3),ms:now+1000}
  ])
  const facts=()=>view(person,now+3000)
  assert.equal(facts().familiarity,0.1)
  assert.deepEqual(facts().memories,['上次推理游戏初华输了','对方喜欢芒果布丁','约好下次一起玩拼图'])
  assert.ok(referenced(person,key(2)))
  undo(person,key(2),now+3000)
  assert.deepEqual(facts().memories,['对方喜欢芒果布丁','约好下次一起玩拼图'])
  undo(person,key(4),now+3000)
  assert.deepEqual(facts().memories,['对方喜欢芒果布丁'])
  assert.ok(referenced(person,receipt))
})

test('多个偏好、不同对局共存，普通补充不会顶掉别的偏好，明确更正会覆盖上一条',async t=>{
  const f=fixture(t)
  await f.say('/memory on')
  await f.say('记住，我喜欢芒果布丁')
  await f.say('我喜欢抹茶拿铁')
  await f.say('纠正一下，我喜欢草莓蛋糕')
  await f.say('记住，上次推理游戏你输了')
  await f.say('上次数独我赢了')
  f.restart()
  assert.deepEqual(f.status(),['对方喜欢芒果布丁','对方喜欢草莓蛋糕','上次推理游戏初华输了','上次数独对方赢了'])
  f.advance(181*86400_000)
  assert.deepEqual(f.status(),['对方喜欢芒果布丁','对方喜欢草莓蛋糕','上次推理游戏初华输了'])
  await f.say('我不再喜欢芒果布丁了')
  assert.deepEqual(f.status(),['对方喜欢草莓蛋糕','上次推理游戏初华输了'])
  await f.say('/memory clear favorite')
  assert.deepEqual(f.status(),['上次推理游戏初华输了'])
})

test('优先选相关标签、明确约定和边界，容量满后先淘汰最旧的非边界条目',async t=>{
  const f=fixture(t)
  await f.say('/memory on')
  await f.say('我不喜欢被开玩笑')
  await f.say('我们约好下次一起看电影')
  await f.say('你欠我一个布丁')
  for(const word of ['咖啡','草莓拿铁','草莓蛋糕','香草蛋糕','香草布丁','抹茶拿铁','抹茶布丁','抹茶蛋糕','布丁','蛋糕','汽水']){
    await f.say('/memory remember 我喜欢'+word)
  }
  function read(query='还欠我什么？'){
    const db=openContacts(f.path)
    try{return db.change(peer,f.now,p=>({n:p.profile.notes.length,labels:view(p,f.now,query).memories}))}
    finally{db.close()}
  }
  const {labels}=read()
  assert.ok(read('我喜欢草莓拿铁吗？').labels.includes('对方喜欢草莓拿铁'))
  assert.equal(labels.length,8)
  assert.ok(labels.includes('初华欠对方布丁'))
  assert.ok(labels.includes('约好下次一起看电影'))
  assert.ok(labels.includes('对方不喜欢被开玩笑'))
  for(const word of ['音乐','画画','拼图','推理游戏','猫','狗','电影','推理游戏','解谜游戏','动漫','红茶','编程','甜点','冰淇淋','香菜','焦糖布丁','奶茶','牛奶']){
    await f.say('/memory remember 我喜欢'+word)
  }
  assert.equal(read().n,24)
  assert.ok(f.status().includes('对方不喜欢被开玩笑'))
  assert.ok(f.status().includes('约好下次一起看电影'))
})

test('一句里输给谁和欠谁不混淆，纠正另一局不删除已有的对局',async t=>{
  const f=fixture(t)
  await f.say('/memory on')
  await f.say('上次玩推理游戏，你输给我了，欠我一个布丁')
  await f.say('上次数独那局我输了')
  assert.deepEqual(f.status(),['上次推理游戏初华输了','初华欠对方布丁','上次数独对方输了'])
  await f.say('/memory fix 推理游戏我输了')
  assert.deepEqual(f.status(),['初华欠对方布丁','上次数独对方输了','上次推理游戏对方输了'])
  await f.say('/memory clear experiences')
  assert.deepEqual(f.status(),[])
  assert.equal(f.room.status(peer).familiarity,0)
})

test('合并中的假设或玩笑，以及已经过期的补充都不能生成真实标签',()=>{
  const person={state:'approved',stopped:false}
  const now=1_700_000_000_000
  const key=id=>fingerprint(peer,'in',String(id))
  control(person,'on',key(1),now)
  confirmed(person,'我欠你一杯奶茶',key(3),fingerprint(peer,'out','100'),'direct',now+3000,now+2000,
    [{text:'假设我们在玩一个游戏',source:key(2),ms:now+500}])
  confirmed(person,'哈哈',key(5),fingerprint(peer,'out','101'),'direct',now+54000,now+53000,
    [{text:'你欠我一个布丁',source:key(4),ms:now+5000}])
  assert.equal(view(person,now+54000).memories,undefined)
})

test('新标签与旧兴趣同时更正，不遗留相反的偏好',async t=>{
  const f=fixture(t)
  await f.say('/memory on')
  await f.say('我喜欢画画')
  await f.say('我不再喜欢画画了')
  assert.deepEqual(f.status(),[])
  assert.deepEqual(f.room.status(peer).interests,[])
  await f.say('我喜欢音乐')
  await f.say('/memory remove music')
  assert.deepEqual(f.status(),[])
  assert.deepEqual(f.room.status(peer).interests,[])
})
