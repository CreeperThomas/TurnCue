import test from 'node:test'
import assert from 'node:assert/strict'
import {planOutreach} from '../../src/private/outreach.mjs'

const state={state:'approved',introduced:true,memory:true,learning:true,stopped:false,
  interests:[],preference:null}
const time=(hour,minute=0,day=7)=>new Date(2026,3,day,hour,minute,0,0).getTime()
const today='2026-04-07'
const prior={day:'2026-04-06',at:time(17,0,6)}
const plan=(override={},now=time(14),last=time(11),prev)=>planOutreach({...state,...override},now,last,prev)

test('真实互动后两到八小时内、当地上午十点至晚九点前，才有单条候选',()=>{
  for(const [now,last,allowed] of [
    [time(10)-1,time(7),false],[time(10),time(8),true],[time(10),time(8)+1,false],
    [time(20,59),time(18),true],[time(21),time(18),false],
    [time(18),time(10)-1,false],[time(18),time(10),true],[time(18),time(19),false],
    [time(13),time(23,55,6),false],[time(13),undefined,false],[Infinity,time(14),false]
  ]){
    const output=planOutreach(state,now,last)
    assert.equal(!!output,allowed)
    if(allowed){
      assert.deepEqual(Object.keys(output).sort(),['day','text'])
      assert.equal(output.day,today)
      assert.ok(output.text.length<100)
      assert.doesNotMatch(output.text,/[\n@<>\[\]。]|等你|不回|想你|为什么不/)
    }
  }
})

test('缺少任何许可、停聊、担心被催以及异常收据都不建议主动',()=>{
  for(const override of [{state:'pending'},{memory:false},{learning:false},{introduced:false},
    {stopped:true},{stopped:undefined},{proactive:false},{boundary:'stop'},
    {memories:['对方不喜欢被催']},{memories:['对方不想被打扰']}]){
    assert.equal(plan(override),null)
  }
  assert.equal(planOutreach(null,time(14),time(10)),null)
  for(const previous of [{},{day:today,at:time(10)},{day:'2026-04-06',at:time(10)},
    {day:today,at:time(13)}, {day:today,at:time(17)}, {day:'broken',at:time(9,0,5)}]){
    assert.equal(plan({},time(14),time(11),previous),null)
  }
  assert.deepEqual(plan({},time(14),time(11),prior),plan())
})

test('只取已知话题和偏好，避免披露原句、糗事、讨厌的项目或付款内容',()=>{
  assert.match(plan({memories:['今天待续的话题是画画','对方喜欢推理游戏']}).text,/画/)
  assert.match(plan({memories:['约好下次一起玩推理游戏']}).text,/推理|谜/)
  assert.match(plan({memories:['对方喜欢推理游戏']}).text,/谜|侦探/)
  assert.match(plan({interests:['music']}).text,/旋律|歌|音乐/)
  const poisoned={interests:['music'],memories:['今天待续的话题是画画@全体','上次推理游戏云雀输了','对方不喜欢推理游戏',
    '对方欠云雀布丁','对方曾叫错名字','两人约定的梗「别催」','今天待续的话题是意外秘密']}
  assert.doesNotMatch(plan(poisoned).text,/推理|画画|布丁|欠|名字|秘密|全体|别催/)
  assert.ok(plan({preference:'brief'}).text.length<=36)
  assert.deepEqual(plan(poisoned),plan(poisoned))
})

test('主动分享是一条可读完的原创片段，题材来自本人，同天重检不变，次日换一个',()=>{
  for(const [topic,pattern] of [['画画',/画/],['电影',/片|电影/],['编程',/代码|程序|按钮/],
    ['拼图',/拼图/],['小说',/故事|小说/],['布丁',/布丁/],['音乐',/音|歌|旋律/]]){
    const status={memories:['今天待续的话题是'+topic]}
    const a=plan(status),b=plan(status,time(15)),c=plan(status,time(14,0,8),time(11,0,8))
    assert.deepEqual(a,b)
    assert.notEqual(a.text,c.text)
    for(const item of [a,c]){
      assert.match(item.text,pattern)
      assert.doesNotMatch(item.text,/？|\?|等你|我看到|我刚|链接|做完|刷到|不回|欠|输了|吃醋|偏心/)
    }
  }
  assert.equal(plan({introduced:undefined}),null)
  assert.equal(plan({memories:['对方不喜欢画画'],interests:['drawing']}),null)
  assert.equal(plan({memories:['对方不喜欢推理游戏'],interests:['games']}),null)
})
