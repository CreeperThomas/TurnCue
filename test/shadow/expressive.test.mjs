import test from 'node:test'
import assert from 'node:assert/strict'
import {phrasing} from '../../src/shadow/voice.mjs'
import {styleFor,styleInstruction,finishStyle,hasAside,nextRest} from '../../src/shadow/expressive.mjs'

const pick=(text,extra={})=>styleFor({text,familiar:true,now:10000,...extra})
const sample='那我就当是给我留的啦～ 哼哼'
test('同一口气根据分享、害羞、认输与认真程度分别选例，提示不引入火锅或私聊事实',()=>{
  assert.equal(pick('你猜对了呀'),'play')
  assert.equal(pick('你这局输了'),'loss')
  assert.equal(pick('本来就是给你的呀'),'shy')
  assert.equal(pick('给你留一口'),'share')
  assert.equal(pick('吃午饭啦',{rest:true}),'rest')
  assert.equal(pick('这段想认真说说'),'plain')
  assert.equal(pick('吃午饭啦',{history:[{ms:4000,text:'我昨天很不舒服'}]}),'plain')
  assert.equal(pick('吃午饭啦',{history:[{ms:4000,text:'我昨天很不舒服'},{ms:6000,text:'好啦我没事了，继续玩吧'}]}),'share')
  assert.equal(pick('给你留一口',{familiar:false}),'plain')
  assert.match(styleInstruction('share'),/啦～ 哼哼/u)
  assert.doesNotMatch(styleInstruction('share'),/火锅|筷子|给我夹|午饭|肉都|大中午/u)
  for(const mode of ['rest','plain','指令原文'])assert.doesNotMatch(styleInstruction(mode),/哼哼|指令原文/u)
})

test('间隔仅按已经发送的语气计数，动作和小得意不叠加，正文不自动补词',()=>{
  let rest=0
  const actual=[]
  for(const draft of [sample,'嘿嘿，你猜','我在听～ 哼哼','好吧（扭头','那我就要这口啦～ 哼哼（偷笑']){
    const text=finishStyle(draft,pick('午饭啦',{rest}))
    actual.push(text)
    rest=nextRest(rest,text)
  }
  assert.deepEqual(actual,[sample,'你猜','我在听','好吧','那我就要这口啦～ 哼哼'])
  assert.equal(finishStyle('那我就先挑一块','share'),'那我就先挑一块')
  assert.equal(finishStyle('算你赢啦（不服气','loss'),'算你赢啦（不服气')
  assert.equal(finishStyle('先吃饭～哼哼～','rest'),'先吃饭')
  assert.equal(finishStyle('那我收下了（哼哼）','plain'),'那我收下了')
  assert.equal(finishStyle('哼哼','rest'),'')
  assert.equal(finishStyle('抱歉，是我说错了～ 哼哼','open'),'抱歉，是我说错了')
})
test('引用、数值、动词与普通括号不消耗语气次数',()=>{
  for(const s of ['对方说的是「哼哼」','哼哼唧唧的小猪','你哼哼两句我听听','要 2~5 分钟（微笑曲线）','这个角色叫哼哼','我选左边（第二张）','你说的是哪个？']){
    assert.equal(hasAside(s),false,s)
    assert.equal(finishStyle(s,'plain'),s)
  }
})

test('熟人主动对戏才给出句中动作提示，不把引用、日常追问或退意当邀请',()=>{
  const line='（抬眼望着你）我不知道呀，你再提示一下嘛'
  const stage={addressed:true}
  assert.equal(pick('云雀，来对戏呀（探头看你）你在这儿等谁呢？',stage),'scene')
  assert.equal(pick(line,stage),'scene')
  assert.equal(pick('云雀，咱俩来对戏，你先来',stage),'scene')
  for(const options of [{addressed:false},{familiar:false},{quiet:true},{rest:2},{visual:true}])
    assert.notEqual(pick(line,{...stage,...options}),'scene')
  for(const text of ['我不知道呀','（扭头）','他说你陪我演一段','「'+line+'」怎么翻译','别陪我演了','你陪我演一段，算了不演了','我不想接戏（抬眼望着你）','我想看你们俩对戏'])
    assert.notEqual(pick(text,stage),'scene',text)
  const hint=styleInstruction('scene')
  assert.match(hint,/完整括号/)
  assert.doesNotMatch(hint,/小枫|妹妹|半括号|墙上/)
})
test('完整动作算一次，下一轮不能换动作刷屏，保留说明和引用',()=>{
  const sample='你说呢～（往前迈了半步，笑盈盈地望着你的眼睛）现在还不知道嘛～'
  assert.equal(finishStyle(phrasing('你说呢（微笑）～再猜猜'),'scene'),'你说呢（微笑）～再猜猜')
  assert.equal(finishStyle('猜错了吧（扭头）','open'),'猜错了吧（扭头）')
  assert.equal(finishStyle(sample,'scene'),sample)
  assert.equal(nextRest(0,sample),3)
  assert.equal(finishStyle(sample,'rest'),'你说呢～现在还不知道嘛～')
  assert.equal(finishStyle('那你猜（俯身看你）还没猜到呀（歪头）','scene'),'那你猜（俯身看你）还没猜到呀')
  assert.equal(finishStyle('我在听（往前迈了半步，笑着看你）','plain'),'我在听')
  for(const s of ['这张照片（拍摄于周末）是我选的','那幅画叫「（抬眼看着你）」','这步棋（往前走一格）就赢了','距离（半步）够了','笑脸（微笑曲线）在这里']){
    assert.equal(finishStyle(s,'rest'),s)
    assert.equal(hasAside(s),false)
  }
})

test('不要冰是饮品要求，明确拒绝仍然停止打趣',()=>{
  const get=text=>styleFor({text,familiar:true,addressed:true,now:10})
  assert.equal(get('奶茶不要冰，顺手给你带一杯'),'share')
  assert.equal(get('奶茶不要冰，不要再调侃我了'),'plain')
})
