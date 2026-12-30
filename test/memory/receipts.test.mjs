import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync, rmSync, readFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {openMembers} from '../../src/memory/member.mjs'

const day=86400000, base=1700000000000
const member={origin:'G:11111',actor:'22222'}
function fixture(t){
  const dir=mkdtempSync(join(tmpdir(),'sample-receipts-'))
  const path=join(dir,'members.db')
  let db=openMembers(path), now=base
  t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true})})
  return {
    send:(text,source,extra={})=>db.handle({...member,now:++now,source,text,...extra}),
    confirm:(source,kind='direct',extra={})=>db.confirm({...member,now:++now,source,kind,...extra}),
    recall:(source,extra={})=>db.handle({...member,actor:undefined,now:++now,source,recall:true,...extra}),
    canLearn:(extra={})=>db.canLearn(extra.origin??member.origin,extra.actor??member.actor,extra.now??now),
    restart(){db.close();db=openMembers(path)},
    data:()=>readFileSync(path).toString(),path
  }
}

test('只记已授权、有效期内本人最近一条的成功回执，不把主动插话、重复和未送达当证据',t=>{
  const {send,confirm,canLearn,restart,data}=fixture(t)
  send('你好',80000001)
  assert.equal(canLearn(),false)
  send('/memory on',80000002)
  assert.equal(confirm(80000001),false)
  assert.equal(canLearn(),true)
  for(const opts of [{origin:'G:33333'},{actor:'33333'},{origin:'P:22222'},{now:NaN}])
    assert.equal(canLearn(opts),false)
  send('聊一聊',80000003)
  assert.equal(confirm(80000003,'join'),false)
  send('不要记原文 raw-canary',80000004)
  send('这周去玩什么',80000005)
  assert.equal(confirm(80000004),false)
  assert.equal(confirm(80000005,'direct',{actor:'33333'}),false)
  assert.equal(confirm(80000005,'direct',{origin:'G:33333'}),false)
  assert.equal(confirm(80000005,'system'),false)
  assert.equal(confirm(80000005,'direct',{now:base+50000}),false)
  assert.equal(send('在吗').context.familiarity,0)
  send('留个 raw-canary',80000006)
  assert.equal(confirm('80000006'),true)
  assert.equal(confirm(80000006),false)
  const first=send('早').context
  assert.ok(first.familiarity>0 && first.familiarity<0.25)
  assert.equal(first.impression,'neutral')
  restart()
  send('留个 raw-canary',80000006)
  assert.equal(confirm(80000006),false)
  assert.ok(send('早').context.familiarity<=first.familiarity)
  assert.deepEqual(send('早',1,{origin:'G:33333'}).context,{})
  assert.doesNotMatch(JSON.stringify(first),/8000000|1700000|22222|11111|raw-canary|source|direct/)
  assert.doesNotMatch(data(),/raw-canary|8000000[1345]/)
})

test('少量跨日互动会逐渐熟悉，单日刷屏受限，按月衰减，满 90 天清掉证据与来源',t=>{
  const {send,confirm,restart,data}=fixture(t)
  send('/memory on')
  for(let i=0;i<16;i++){
    const source=91000000+i
    send('来猜猜',source)
    confirm(source,'follow')
  }
  const first=send('早').context
  assert.ok(first.familiarity>0&&first.familiarity<=0.25)
  assert.equal(first.impression,'neutral')
  assert.doesNotMatch(data(),/9100000[0-7]/)
  for(let i=1;i<=4;i++){
    const now=base+i*day
    send('我们接着聊',92000000+i,{now})
    confirm(92000000+i,'follow',{now})
  }
  const at=n=>send('嗨',undefined,{now:base+n*day}).context
  const warm=at(4)
  assert.equal(warm.impression,'warming')
  restart()
  assert.ok(Math.abs(at(34).familiarity-warm.familiarity/2)<1e-8)
  assert.equal(at(94).familiarity,0)
  assert.equal(at(94).impression,'neutral')
  assert.doesNotMatch(data(),/9[12]0000\d\d/)
})

test('纠错和撤回分开处理兴趣、关系证据和命令，不能重建被遗忘的内容',t=>{
  const {send,confirm,recall,canLearn,restart,data}=fixture(t)
  send('/memory on',93000001)
  send('/memory preference brief',93000002)
  send('/memory preference detail',93000003)
  send('/memory welcome',93000004)
  send('我喜欢音乐',93000005)
  confirm(93000005)
  send('帮我挑一首',93000006)
  confirm(93000006,'follow')
  restart()
  recall(93000002)
  assert.equal(send('嗨').context.preference,'detail')
  recall(93000003)
  recall(93000004)
  const a=send('嗨').context
  assert.equal(a.preference,undefined)
  assert.ok(a.familiarity>0&&a.familiarity<=0.25)
  recall(93000005)
  const b=send('嗨').context
  assert.deepEqual(b.interests,[])
  assert.ok(b.familiarity>0&&b.familiarity<a.familiarity)
  restart()
  assert.doesNotMatch(data(),/9300000[2-5]/)
  recall(93000001)
  assert.equal(canLearn(),false)
  assert.deepEqual(send('嗨').context,{})
  assert.doesNotMatch(data(),/9300000[1-6]/)
})

test('停聊、修正、删除并重新开启、撤回和跨进程迟到回执都不能增加熟悉度',t=>{
  const {send,confirm,recall,canLearn,restart,path}=fixture(t)
  send('/memory on')
  let source=0
  for(const command of ['stop','off','forget','pause','clear experiences','clear impression','remove games']){
    send('早',++source)
    send('/memory '+command)
    if(['stop','pause','off','forget'].includes(command))assert.equal(canLearn(),false)
    for(const op of ['resume','on','learn'])send('/memory '+op)
    assert.equal(confirm(source),false)
    assert.equal(send('嗨').context.familiarity,0)
  }
  send('早',++source)
  recall(source)
  assert.equal(confirm(source),false)
  send('早',++source)
  const second=openMembers(path)
  try{
    for(const text of ['/memory off','/memory on'])
      second.handle({...member,now:base+70,text})
  }finally{second.close()}
  assert.equal(confirm(source,'direct',{now:base+71}),false)
  send('/memory preference brief',undefined,{now:base+90})
  send('/memory stop',undefined,{now:base+80})
  send('/memory off')
  restart()
  assert.equal(send('/memory resume',undefined,{now:base+85}).stopped,true)
  assert.equal(send('/memory resume',undefined,{now:base+91}).stopped,false)
})

test('引用、角色设定与暧昧不作为事实。明确纠错、暂停和清空经历也删除来源',t=>{
  const {send,confirm,data}=fixture(t)
  send('/memory on')
  send('我喜欢画画',94000001,{reply:'12'})
  send('我们一起解过谜题',94000002,{reply:'15'})
  for(const text of ['想象我们一起做过小游戏','角色设定：我喜欢画画','爱你呀','他说我喜欢游戏','假装我们一起解过谜题']){
    const c=send(text).context
    assert.deepEqual(c.interests,[])
    assert.deepEqual(c.moments,[])
  }
  send('我喜欢画画',94000003)
  send('我们一起玩过小游戏',94000004)
  assert.deepEqual(send('我不再喜欢画画了').context.interests,[])
  assert.deepEqual(send('我们没有一起玩过小游戏').context.moments,[])
  send('最近如何',94000005)
  confirm(94000005)
  assert.equal(send('/memory clear experiences').context.familiarity,0)
  send('继续',94000006)
  confirm(94000006,'follow')
  assert.equal(send('/memory pause').context.familiarity,0)
  assert.doesNotMatch(data(),/9400000[1-6]/)
})

test('未授权不落盘，停聊状态独立，开启后撤回学习、共享、偏好或手动欢迎只影响对应项',t=>{
  const {send,recall,restart,data,path,canLearn}=fixture(t)
  send('这句不应保存',95000001)
  const check=new DatabaseSync(path)
  try{
    for(const table of ['profiles','member_sources','member_stops'])
      assert.equal(check.prepare('SELECT count(*) AS n FROM '+table).get().n,0)
  }finally{check.close()}
  const other={origin:'G:33333'}
  for(const target of [{},other]){
    send('/memory on',undefined,target)
    send('/memory link',95000002,target)
    send('/memory share',95000003,target)
  }
  send('/memory preference detail',95000004)
  send('/memory welcome',95000005)
  send('/memory welcome',95000006)
  restart()
  recall(95000006)
  assert.equal(send('早',undefined,other).context.preference,'detail')
  assert.ok(send('早',undefined,other).context.familiarity>0)
  recall(95000003)
  assert.equal(send('早',undefined,other).context.preference,undefined)
  recall(95000002)
  assert.equal(send('早',undefined,other).context.familiarity,0)
  send('/memory pause')
  send('/memory learn',95000007)
  send('我喜欢游戏',95000008)
  recall(95000007)
  assert.equal(canLearn(),false)
  assert.deepEqual(send('早').context.interests,[])
  assert.doesNotMatch(data(),/9500000[1678]/)
})

test('个人记忆、停聊和来源加入外层事务，撤销或失败时一起回滚',t=>{
  const db=new DatabaseSync(':memory:')
  const members=openMembers(db)
  t.after(()=>members.close())
  const send=(text,source)=>members.handle({...member,now:base+source,source,text,at:true})
  db.exec('BEGIN IMMEDIATE')
  send('/memory on',1)
  send('云雀，我喜欢画画',2)
  send('小云雀，别再理我',3)
  db.exec('ROLLBACK')
  for(const table of ['profiles','member_sources','member_stops'])
    assert.equal(db.prepare('SELECT count(*) AS n FROM '+table).get().n,0)
  send('/memory on',4)
  db.exec("CREATE TRIGGER fail_save BEFORE INSERT ON member_sources BEGIN SELECT RAISE(ABORT,'failed'); END")
  assert.throws(()=>send('我喜欢音乐',5),/failed/)
  assert.deepEqual(send('你好',6).context.interests,[])
  assert.equal(send('雲雀，别再理我',7).stopped,true)
})

test('无效命令不抢占授权来源，角色扮演、单次动作与明确纠错不会增加熟悉度',t=>{
  const {send,confirm,recall}=fixture(t)
  send('/memory on',1)
  send('/memory set on',2)
  recall(2)
  let source=3
  for(const text of ['假装我们一起解过谜题','抱抱','摸摸','角色扮演','我不再喜欢游戏了']){
    send(text,source)
    assert.equal(confirm(source++),false)
  }
  assert.equal(send('早').context.familiarity,0)
  recall(1)
  assert.deepEqual(send('早').context,{})
})

test('未开记忆时撤回有效恢复会重新停聊，跨重启仍有效，不建档案、不影响他人',t=>{
  const {send,recall,restart,canLearn,path,data}=fixture(t)
  send('/memory stop',96000001)
  assert.equal(send('/memory resume',96000002).stopped,false)
  assert.deepEqual(send('在吗',96000003,{at:true}).context,{})
  restart()
  const check=new DatabaseSync(path)
  try{
    for(const table of ['profiles','member_sources','member_stops'])
      assert.equal(check.prepare('SELECT count(*) AS n FROM '+table).get().n,0)
  }finally{check.close()}
  assert.doesNotMatch(data(),/9600000[13]|在吗|\/memory/)
  recall(96000002,{actor:'33333'})
  recall(96000002,{origin:'G:33333'})
  assert.equal(send('你好').stopped,false)
  recall(96000002)
  restart()
  assert.equal(send('在吗',96000004,{at:true}).stopped,true)
  assert.equal(send('在吗',96000005,{actor:'33333',at:true}).stopped,false)
  assert.equal(canLearn(),false)
  assert.doesNotMatch(data(),/96000002/)
})

test('未开记忆时只留最近一次有效恢复的短期撤回凭据，过期或再次停聊就清掉',t=>{
  const {send,recall,data}=fixture(t)
  send('/memory resume',97000000)
  send('/memory stop',97000001)
  send('/memory resume',97000002)
  send('/memory stop',97000003)
  assert.doesNotMatch(data(),/9700000[0-3]/)
  send('/memory resume',97000004)
  recall(97000002)
  assert.equal(send('早').stopped,false)
  recall(97000004,{now:base+120005})
  assert.equal(send('早',undefined,{now:base+120010}).stopped,false)
  assert.doesNotMatch(data(),/97000004/)
})

test('多日熟悉后同一天长聊不会占满全部八条互动，旧证据仍可撤回',t=>{
  const {send,confirm,recall,restart,data}=fixture(t)
  send('/memory on')
  for(let i=1;i<=4;i++){
    const now=base+i*day
    send('接着聊',98000000+i,{now})
    assert.ok(confirm(98000000+i,'follow',{now}))
  }
  const now=base+5*day
  const read=()=>send('早',undefined,{now}).context
  const before=read().familiarity
  assert.ok(before>0.5)
  for(let i=0;i<40;i++){
    send('下一步呢',98100000+i,{now})
    assert.ok(confirm(98100000+i,i%2?'direct':'follow',{now}))
  }
  restart()
  const after=read()
  assert.equal(after.impression,'warming')
  assert.ok(Math.abs(after.familiarity-before-0.25)<1e-8)
  assert.doesNotMatch(data(),/981000(?:[0-2]\d|3[0-6])/)
  recall(98000001,{now})
  assert.ok(read().familiarity<after.familiarity)
  for(let i=37;i<=39;i++)recall(98100000+i,{now})
  const legacy=read()
  assert.ok(legacy.familiarity>0.4 && legacy.familiarity<before)
})
