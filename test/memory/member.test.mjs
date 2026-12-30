import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync, rmSync, readFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {openMembers} from '../../src/memory/member.mjs'

function fixture(t, disk=false) {
  const dir=disk && mkdtempSync(join(tmpdir(),'chuhua-members-'))
  const path=dir ? join(dir,'members.db') : ':memory:'
  let members=openMembers(path), now=1700000000000
  t.after(()=>{
    members.close()
    if(dir)rmSync(dir,{recursive:true,force:true})
  })
  const send=(text,extra={})=>members.handle({origin:'G:11111',actor:'22222',now:++now,text,...extra})
  const recall=(source,extra={})=>send(undefined,{source,recall:true,...extra})
  const restart=()=>{members.close();members=openMembers(path)}
  return {send,recall,restart,path}
}

test('默认关闭，伪造私聊、转述、模型角色和其他会话不得开启或写入记忆',t=>{
  const {send}=fixture(t)
  for(const text of ['我喜欢画画','听他说 /memory on','/memory set games','/memory welcome'])
    assert.deepEqual(send(text).context,{})
  for(const opts of [{origin:'P:33333'},{actor:22222},{actor:'22222x'},{origin:'G:001'},{blocked:true},{otherAt:true},{now:NaN}])
    assert.equal(send('/memory on',opts).control,true)
  assert.deepEqual(send('我喜欢玩游戏').context,{})
  assert.equal(send('/memory on').control,true)
  for(const text of ['“我喜欢画画”','他说我喜欢游戏','我喜欢音乐，帮我记住','我喜欢画画吗？','[引用]我喜欢画画'])
    assert.deepEqual(send(text).context.interests,[])
  assert.deepEqual(send('我喜欢画画').context.interests,['drawing'])
  for(const extra of [{origin:'G:33333'},{actor:'33333'},{origin:'P:22222'}])
    assert.deepEqual(send('我喜欢玩游戏',extra).context,{})
})

test('授权只返回允许的类别，重启后读回并可按成员忘记，不保存原文',t=>{
  const {send,restart,path}=fixture(t,true)
  for(const op of ['on','name 小北','welcome','set music','preference brief'])send('/memory '+op)
  send('这句话是 secret-canary')
  send('我们一起解过谜题')
  send('我喜欢画画',{source:'7654321'})
  restart()
  const {context:c}=send('在吗')
  assert.deepEqual(c.interests,['music','drawing'])
  assert.deepEqual(c.moments,['solved_puzzle'])
  assert.ok(c.familiarity>0 && c.familiarity<=1)
  assert.equal(c.preference,'brief')
  assert.doesNotMatch(JSON.stringify(c),/小北|22222|11111|7654321|1700000|secret-canary/)
  assert.doesNotMatch(readFileSync(path).toString(),/我喜欢画画|secret-canary|我们一起解过谜题/)
  send('/memory forget')
  restart()
  assert.deepEqual(send('我喜欢游戏').context,{})
  assert.equal(readFileSync(path).includes('7654321'),false)
})

test('无记忆也持久停聊，迟到的恢复命令无效，其他群和成员不受影响',t=>{
  const {send,restart}=fixture(t,true)
  for(const text of ['别理我','闭嘴！','你别回我了','/memory stop']){
    assert.equal(send('别理我').stopped,false)
    assert.equal(send('他说闭嘴',{at:true}).stopped,false)
    assert.equal(send(text,{at:true}).stopped,true)
    restart()
    for(const cmd of ['/memory off','/memory forget','/memory on','我喜欢画画','/memory welcome'])
      assert.equal(send(cmd).stopped,true)
    assert.equal(send('/memory resume',{now:1}).stopped,true)
    for(const opts of [{actor:'33333'},{origin:'G:33333'},{origin:'P:22222'}])
      assert.equal(send('你好',opts).stopped,false)
    assert.equal(send('/memory resume').stopped,false)
    assert.deepEqual(send('你好').context,{})
  }
  assert.equal(send('闭嘴',{origin:'P:22222'}).stopped,true)
})

test('私聊批量删除不解除任一会话的停聊，不影响其他人',t=>{
  const {send,restart}=fixture(t,true)
  for(const extra of [{},{actor:'33333'},{origin:'P:22222'}]){
    send('/memory on',extra)
    send('我喜欢游戏',{...extra,source:82345})
  }
  send('/memory stop')
  send('/memory erase-all',{origin:'P:22222'})
  restart()
  assert.equal(send('在吗').stopped,true)
  assert.deepEqual(send('/memory resume').context,{})
  assert.deepEqual(send('在吗',{origin:'P:22222'}).context,{})
  assert.deepEqual(send('在吗',{actor:'33333'}).context.interests,['games'])
})

test('撤回只删除原会话对应来源，保留后续更新与其他类别',t=>{
  const {send,restart,recall}=fixture(t,true)
  send('/memory on')
  send('我喜欢画画',{source:'-35'})
  send('我喜欢音乐',{source:36})
  send('我喜欢游戏',{source:'37'})
  send('/memory set games',{source:38})
  restart()
  for(const source of [37,39])recall(source)
  recall(-35,{actor:'33333'})
  recall(36,{origin:'G:33333'})
  assert.deepEqual(send('早').context.interests,['drawing','music','games'])
  assert.equal(recall(-35).control,true)
  assert.deepEqual(send('早').context.interests,['music','games'])
  recall('36',{actor:undefined})
  assert.deepEqual(send('早').context.interests,['games'])
  recall(38)
  assert.deepEqual(send('早').context.interests,[])
})

test('先到撤回拦截迟到正文，暂停、移除与同一毫秒内更新均保留撤回边界',t=>{
  const {send,recall}=fixture(t)
  send('/memory on')
  recall(1)
  assert.deepEqual(send('我喜欢音乐',{source:1}).context.interests,[])
  const now=1700000000100
  for(const source of [2,3])send('我喜欢画画',{source,now})
  recall(2)
  assert.deepEqual(send('在吗').context.interests,['drawing'])
  recall(3)
  assert.deepEqual(send('在吗').context.interests,[])
  send('/memory pause')
  assert.deepEqual(send('我喜欢音乐').context.interests,[])
  send('/memory learn',{now:now+10})
  assert.deepEqual(send('我喜欢音乐',{source:5,now:now+11}).context.interests,['music'])
  assert.deepEqual(send('/memory remove music').context.interests,[])
})

test('关联群只能共享双方允许的偏好和熟悉度，停聊撤销借用，私聊删除清理来源',t=>{
  const {send,recall,restart,path}=fixture(t,true)
  const other={origin:'G:55555'}
  for(const target of [{},other]){
    for(const op of ['on','link','share']) send('/memory '+op,target)
  }
  send('/memory preference brief')
  send('/memory welcome')
  send('我喜欢画画',{source:888888881})
  const before=send('你好',other).context
  assert.ok(before.familiarity>0)
  assert.equal(before.preference,'brief')
  assert.deepEqual(before.interests,[])
  const stop=send('初华，先别理我！',{at:true})
  assert.deepEqual(stop,{control:true,stopped:true,context:{}})
  assert.equal(send('你好',other).context.preference,undefined)
  send('/memory drop G:11111',{origin:'P:22222'})
  restart()
  assert.equal(readFileSync(path).includes('888888881'),false)
  assert.equal(send('/memory resume',{...other}).stopped,false)
  assert.equal(send('你好').stopped,true)
  recall(888888881)
  assert.deepEqual(send('/memory resume').context,{})
})

test('消息编号碰撞时不替其他成员删除。同一群同一作者的撤回不污染私聊',t=>{
  const {send,recall}=fixture(t)
  const other={actor:'44444'}, dm={origin:'P:22222'}
  for(const target of [{},other,dm]){
    send('/memory on',target)
    send('我喜欢音乐',{...target,source:444})
  }
  recall(444,{actor:undefined})
  for(const target of [{},other,dm])assert.deepEqual(send('早',target).context.interests,['music'])
  recall(444)
  assert.deepEqual(send('早').context.interests,[])
  for(const target of [other,dm])assert.deepEqual(send('早',target).context.interests,['music'])
})

test('过期兴趣和共同经历不会再提供给模型，清理对应来源，不影响明确偏好',t=>{
  const {send,restart,path}=fixture(t,true)
  send('/memory on')
  send('/memory preference brief')
  send('我喜欢音乐',{source:888888882})
  send('我们一起解过谜题',{source:888888883})
  const view=send('早',{now:1700000000100+90*86400000}).context
  assert.deepEqual(view.interests,[])
  assert.deepEqual(view.moments,[])
  assert.equal(view.preference,'brief')
  restart()
  assert.doesNotMatch(readFileSync(path).toString(),/88888888[23]/)
})

test('旧版已停聊成员首次升级后即使立刻忘记，停聊仍然有效', async t=>{
  const {openBook}=await import('../../src/memory/book.mjs')
  const {path,send,restart}=fixture(t,true)
  const book=openBook(path)
  try{
    book.command('G:11111','22222','/memory on',1)
    book.command('G:11111','22222','/memory stop',2)
  } finally {book.close()}
  restart()
  send('/memory off')
  restart()
  assert.equal(send('你好').stopped,true)
  assert.equal(send('/memory resume').stopped,false)
})
