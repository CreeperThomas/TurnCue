import {test} from 'node:test'
import assert from 'node:assert/strict'
import {conversation} from '../../src/shadow/conversation.mjs'

const turn=(text,ms,who='群友1')=>({who,text,ms,at:false})

test('先前草稿的回调与回执无法覆盖新草稿',()=>{
  const chat=conversation()
  const prior=chat.consider(turn('初华，你会玩吗',0))
  chat.attempted(prior)
  const next=chat.consider(turn('说的是推理游戏',2000))
  chat.waitForMore(prior)
  chat.finish(prior)
  assert.equal(chat.confirmed(prior,'迟到的回复','41',3500),false)
  assert.equal(chat.confirmed(next,'会一点儿','42',5500),true)
  assert.equal(chat.confirmed(next,'重复的回复','43',5800),false)
  const question=turn('再来一局吗',8000)
  assert.equal(chat.addressed(question,'41'),false)
  assert.equal(chat.addressed(question,'43'),false)
  assert.deepEqual(chat.consider(question).history.map(line=>line.text),[
    '初华，你会玩吗','说的是推理游戏','会一点儿','再来一局吗'
  ])
})

test('对话最长二十行，尽量保留最后的真实往返，历史不包含本地消息来源',()=>{
  const chat=conversation(),lines=[]
  for(let i=0;i<16;i++){
    const text=i===0?'初华你来定规则':'我走第'+i+'步'
    const draft='我接第'+(i+1)+'招'
    const plan=chat.consider({...turn(text,i*4000),source:'只在本地',actor:'真实来源',self:true})
    lines.push(text)
    assert.deepEqual(plan.history.map(line=>line.text),lines.slice(-20))
    assert.equal(plan.history.at(-1).self,undefined)
    assert.doesNotMatch(JSON.stringify(plan.history),/只在本地|真实来源/)
    assert.equal(chat.confirmed(plan,draft,String(i+1),i*4000+3000),true)
    lines.push(draft)
  }
})

test('两条会话即使代号和回执编号相同，引用也互不可见',()=>{
  const first=conversation(),second=conversation()
  const a=first.consider(turn('初华 今天玩什么',0))
  first.confirmed(a,'玩推理吧','1',2500)
  assert.equal(second.addressed(turn('玩什么',3000),'1'),false)
  const b=second.consider(turn('初华 你选哪个',3500))
  second.confirmed(b,'我选红色','1',6000)
  const question=turn('为什么',6500,'群友2')
  assert.deepEqual(first.consider(question,'1').history.map(r=>r.text),['玩推理吧','为什么'])
  assert.deepEqual(second.consider(question,'1').history.map(r=>r.text),['我选红色','为什么'])
})

test('本人清空时不能误撤无关成员正在回答的问题',()=>{
  const chat=conversation()
  const first=chat.consider(turn('初华 在吗',0))
  chat.confirmed(first,'嗯哼','1',2500)
  const second=chat.consider(turn('初华，你会折纸吗',4500,'群友2'))
  assert.equal(chat.interrupt('群友1'),false)
  assert.equal(chat.confirmed(second,'会折小船呀','2',7500),true)
  const follow=turn('教教我',8500,'群友2')
  assert.equal(chat.addressed(follow,'1'),false)
  assert.deepEqual(chat.consider(follow).history.map(r=>r.text),['初华，你会折纸吗','会折小船呀','教教我'])
})

test('同人追加中切换为谨慎时结束主动邀约',()=>{
  const chat=conversation()
  const plan=chat.consider(turn('有没有人来玩游戏',0),undefined,{familiarity:1})
  assert.equal(plan.kind,'join')
  assert.equal(chat.consider(turn('我想玩推理游戏',2000),undefined,{impression:'cautious'}).kind,undefined)
  assert.equal(chat.confirmed(plan,'来呀','2',7000),false)
})

test('一串未收到回执的群聊碎片不会提高熟悉度或绕过人多时的等待',()=>{
  const chat=conversation()
  for(const [i,text] of ['我先去','好呀','开门','我到了','等一下','还没好'].entries())
    assert.equal(chat.consider(turn(text,i*900)).kind,undefined)
  assert.equal(chat.consider(turn('谁能来一趟',5600)).kind,undefined)
  assert.equal(chat.consider(turn('我喜欢推理游戏',18000)).kind,undefined)
  assert.equal(chat.consider(turn('大家觉得要不要去',19000)).wait,7000)
})

test('持续补充不能延长首条问题的有效期，其他成员的独立问题仍可确认',()=>{
  const chat=conversation()
  const first=chat.consider(turn('初华，周六去露营吗？',0))
  chat.attempted(first)
  const second=chat.consider(turn('初华推荐一本书吧',8000,'群友2'))
  let plan
  for(let time=10000;time<45000;time+=10000){
    plan=chat.consider(turn('更正，改成周日',time))
    assert.equal(plan.first,0)
    assert.equal(chat.active(first),false)
    assert.equal(chat.active(second),true)
  }
  chat.prune(45000)
  assert.equal(chat.confirmed(plan,'周日去吧','10',45000),false)
  assert.equal(chat.confirmed(second,'试试短篇集','11',45000),true)
})

test('称呼和引用里的道别可以收尾，整句仍有问题时要答清问题',()=>{
  const chat=conversation()
  const first=chat.consider(turn('初华，这道题怎么解？谢谢',0))
  assert.equal(first.kind,'direct')
  assert.equal(first.light,undefined)
  assert.ok(chat.confirmed(first,'先求出两个差值','12',1200))
  const next=chat.consider(turn('谢谢呀',1500),'12')
  assert.match(next.light,/不客气|小事/)
  assert.equal(next.ending,true)
})
