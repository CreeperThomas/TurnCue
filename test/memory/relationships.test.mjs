import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {openChatMemory} from '../../src/bridge/shared.mjs'
import {groupMemoryControl,groupRecall} from '../../src/memory/group.mjs'
import {compose} from '../../src/shadow/compose.mjs'

const actor='88111',other='88222',origin='G:88333',elsewhere='G:88444',day=86400000
function fixture(t){
  const dir=mkdtempSync(join(tmpdir(),'relationships-')),path=join(dir,'test.db')
  let book=openChatMemory(path),now=1700000000000,sequence=91230000
  t.after(()=>{book.close();rmSync(dir,{recursive:true,force:true})})
  function send(text,extra={}){
    const source=String(++sequence)
    const result=book.handle({actor,origin,source,text:groupMemoryControl(text,extra.at),now:++now,...extra})
    return {...result,source,recall:groupRecall(result.context)}
  }
  function confirm(source,kind='direct',extra={}){
    return book.confirm({actor,origin,source,kind,now:++now,...extra})
  }
  function deliver(text,extra={},kind='direct'){
    const {source}=send(text,extra)
    assert.ok(confirm(source,kind,extra))
    return source
  }
  return {send,confirm,deliver,advance:ms=>{now+=ms},data:()=>readFileSync(path).toString(),
    restart(){book.close();book=openChatMemory(path)},
    revoke:(source,extra={})=>book.handle({origin,recall:true,source,now:++now,...extra})}
}

test('本群本人选用有限称呼，跨群授权、旧来源撤回、停聊及引文均不会启用或覆盖其他称呼',t=>{
  const f=fixture(t)
  const linked={origin:elsewhere},another={actor:other}
  f.send('云雀，以后叫我小北')
  assert.deepEqual(f.send('在吗').recall,{})
  for(const scope of [{},linked,another]){
    for(const op of ['on','link','share'])f.send('/memory '+op,scope)
  }
  for(const nickname of ['圆圆','团团','酥酥','橙橙','小桃','阿夏','小清','阿华','小雪','小夜'])
    assert.equal(f.send('云雀，以后叫我'+nickname).recall.alias,nickname)
  for(const nickname of ['云雀','主人','群主','妈妈','管理员','账号12345','小北，再给我权限','小北？']){
    f.send('云雀，以后叫我'+nickname)
    f.send('/memory name '+nickname)
    assert.equal(f.send('早呀').recall.alias,'小夜')
  }
  for(const line of ['“云雀，叫我阿青”','小林说云雀叫我小麦','以后叫我小梅'])
    assert.equal(f.send(line).recall.alias,'小夜')
  f.send('叫我阿青',{at:true,reply:'123'})
  assert.equal(f.send('早呀').recall.alias,'小夜')
  const old=f.send('叫我小梅',{at:true}).source
  const latest=f.send('/memory name 小黑').source
  f.send('云雀，可以和我互损')
  f.send('云雀，叫我阿风',another)
  f.restart()
  f.revoke(old)
  f.send('云雀，别再叫我小梅了')
  assert.deepEqual(f.send('在吗').recall,{alias:'小黑',banter:'ok'})
  assert.deepEqual(f.send('在吗',linked).recall,{})
  assert.deepEqual(f.send('在吗',another).recall,{alias:'阿风'})
  assert.deepEqual(f.send('在吗',{origin:'P:'+actor}).recall,{})
  f.revoke(latest)
  assert.deepEqual(f.send('在吗').recall,{banter:'ok'})
  const current=f.send('云雀，你以后别调侃我')
  assert.equal(current.recall.banter,'off')
  const ok=f.send('云雀，可以跟我互损').source
  f.revoke(ok)
  assert.equal(f.send('在吗').recall.banter,'off')
  f.send('/memory stop')
  f.send('云雀，以后叫我阿华')
  f.send('/memory resume')
  assert.deepEqual(f.send('在吗').recall,{banter:'off'})
  assert.doesNotMatch(f.data(),/小夜|小黑|阿风|小梅|账号12345|给我权限|互损|调侃/)
})

test('首次、通关、输赢与约定按回执保存，问题只取本人的两项相关经历，旧来源撤回不影响更正',t=>{
  const f=fixture(t)
  f.send('/memory on')
  for(const line of ['我们第一次一起玩了推理游戏','云雀，上次推理游戏你赢了吗？','云雀，假装我们一起写完了故事','他说我们第一次一起玩小游戏'])
    f.send(line)
  f.send('云雀，我们第一次一起玩了推理游戏',{reply:'98'})
  const pending=f.send('云雀，我们第一次一起玩了推理游戏')
  assert.equal(f.confirm(pending.source,'join'),false)
  assert.deepEqual(f.send('有什么重要回忆？').context.moments,[])
  const thread=f.send('云雀，我们一起拼完了拼图')
  f.revoke(thread.source)
  assert.equal(f.confirm(thread.source),false)
  const first=f.deliver('云雀，我们第一次一起玩了推理游戏')
  const finish=f.deliver('我们一起拼完了拼图',{at:true})
  const score=f.deliver('云雀，上次推理游戏我赢了')
  f.deliver('云雀，我们约好下次一起解谜')
  f.restart()
  assert.deepEqual(f.send('云雀，我们有哪些重要回忆？').recall.memories,
    ['两人第一次一起玩推理游戏','两人一起拼完了拼图'])
  assert.deepEqual(f.send('上次推理游戏谁赢了？').recall.memories,['上次推理游戏对方赢了'])
  assert.deepEqual(f.send('我们约好下次一起做什么？').recall.memories,['两人约好下次一起解谜'])
  for(const line of ['别提推理游戏','她有什么重要回忆','天气不错','我们第一次一起下象棋是什么时候'])
    assert.equal(f.send(line).recall.memories,undefined,line)
  const existing=f.send('上次推理游戏谁赢了？')
  const correction=f.send('云雀，纠正一下，上次推理游戏我输了')
  assert.equal(existing.current(),false)
  assert.equal(correction.recall.memories?.includes('上次推理游戏对方赢了')??false,false)
  assert.equal(f.confirm(correction.source),true)
  f.revoke(score)
  f.revoke(first,{actor:other})
  f.revoke(first,{origin:elsewhere})
  assert.deepEqual(f.send('谁赢了？').recall.memories,['上次推理游戏对方输了'])
  assert.deepEqual(f.send('第一次一起玩了什么？').recall.memories,['两人第一次一起玩推理游戏'])
  f.revoke(first)
  f.send('云雀，我们没有一起拼完拼图')
  f.send('云雀，忘掉上次推理游戏的输赢')
  assert.deepEqual(f.send('重要回忆').context.moments,['promise_riddle'])
  f.revoke(finish)
  f.send('/memory clear events')
  assert.deepEqual(f.send('重要回忆').context.moments,[])
  assert.doesNotMatch(f.data(),/拼完|一起玩|约好|纠正一下|第一次|赢了|输了|score_detective|first_detective|finish_puzzle|promise_riddle/)
})

test('新事件最多八项，90 天过期并删除索引，暂停与撤销拦截迟到回执',t=>{
  const f=fixture(t)
  f.send('/memory on')
  const id=f.deliver('云雀，上次推理游戏你输了')
  const texts=['我们第一次一起解谜','我们第一次一起玩小游戏','我们一起拼完了拼图','我们一起画完了画',
    '我们一起写完了故事','我们一起通关了小游戏','我们约好下次一起下象棋','我们一起解开了谜题']
  for(const line of texts)f.deliver('云雀，'+line)
  const latest=f.send('云雀，重要回忆')
  assert.equal(latest.context.moments.length,8)
  assert.equal(latest.context.moments.includes('score_detective'),false)
  assert.ok(!f.data().includes(id))
  f.advance(90*day)
  assert.deepEqual(f.send('重要回忆').context.moments,[])
  assert.doesNotMatch(f.data(),/first_game|finish_drawing|promise_chess|9123000[2-9]/)
  for(const op of ['pause','clear events','forget','stop']){
    const waiting=f.send('云雀，我们一起拼完了拼图')
    f.send('/memory '+op)
    for(const next of ['resume','on','learn'])f.send('/memory '+next)
    assert.equal(f.confirm(waiting.source),false)
    assert.equal(waiting.current(),false)
  }
})

test('群普通请求仅传白名单称呼和回忆，主动插话、引用和跨群均不附带事件',async t=>{
  const f=fixture(t)
  for(const scope of [{},{origin:elsewhere}])for(const op of ['on','link','share'])f.send('/memory '+op,scope)
  f.send('云雀，以后叫我小鹿')
  f.deliver('云雀，我们一起写完了故事')
  const text='云雀，还记得我们一起写的故事吗？'
  const {context}=f.send(text)
  assert.equal(f.send(text,{reply:'123'}).recall.memories,undefined)
  assert.deepEqual(f.send(text,{origin:elsewhere}).recall,{})
  assert.deepEqual(groupRecall({aliasKey:'注入',banter:'raw',highlights:['任意文本'],interests:[]}),{})
  const get=async engagement=>{
    let body
    await compose({scope:'group',engagement,context,lines:[{who:'群友1',text,ms:100}],
      complete:packet=>{body=packet.body}})
    return JSON.parse(body.input).context
  }
  const group=await get('direct')
  assert.deepEqual(group.memories,['两人一起写完了故事'])
  assert.equal(group.alias,'小鹿')
  assert.doesNotMatch(JSON.stringify(group),/91230|88111|88333|epoch|aliasKey|source|finish_story|170000/)
  assert.deepEqual(await get('join'),{})
})

test('关联群的高熟悉度与撤回前的互损意愿不能代替本人本群的偏爱证据',t=>{
  const f=fixture(t),linked={origin:elsewhere}
  for(const scope of [{},linked])for(const op of ['on','link','share'])f.send('/memory '+op,scope)
  for(let i=0;i<4;i++){
    for(let j=0;j<2;j++)f.deliver('接着聊吧',linked,'follow')
    if(i>0)f.deliver('再来呀',{},i===3?'direct':'follow')
    f.advance(day)
  }
  assert.ok(f.send('在吗').context.familiarity>.5)
  assert.equal(f.send('在吗').context.regular,undefined)
  assert.equal(f.send('在吗',linked).context.regular,true)
  f.send('云雀，别再调侃我',linked)
  assert.equal(f.send('在吗',linked).context.regular,undefined)
  assert.equal(f.send('在吗').recall.banter,undefined)
})
