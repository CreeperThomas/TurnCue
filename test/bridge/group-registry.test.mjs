import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {openGroupRegistry} from '../../src/bridge/group-registry.mjs'

const bot='77551',owner='77552',home='88333',extra='88444',other='91555',guest='61610'
function fixture(t,setup){
  const dir=mkdtempSync(join(tmpdir(),'community-test-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  let stamp=1800000000000
  const opts={path:join(dir,'test.sqlite'),now:()=>stamp}
  if(setup){
    const db=new DatabaseSync(opts.path)
    try{setup(db)}finally{db.close()}
  }
  const open=peer=>{
    const r=openGroupRegistry(bot,peer,opts)
    t.after(()=>r.close());return r
  }
  const admin=open(owner),group=open()
  group.ensureHome(home)
  return {group,admin,open,path:opts.path,advance:n=>{stamp+=n}}
}
test('只允许私聊入口授权，原群唯一，版本撤销和防重放穿过进程和重启',t=>{
  const {group,admin,open}=fixture(t)
  assert.equal(group.rooms().length,1)
  assert.throws(()=>group.ensureHome(other))
  assert.throws(()=>group.command('start',extra,'1'))
  assert.throws(()=>admin.command('start','all','2'))
  assert.equal(group.activeEpoch(extra),0)
  const receipt=admin.command('start',extra,'4')
  assert.match(receipt,/AI.*Packy/)
  assert.doesNotMatch(receipt,/同意试聊/)
  const old=group.activeEpoch(extra)
  assert.ok(old)
  const grants=group.admission(extra,old)
  assert.ok(grants.allowed(guest))
  admin.command('stop',extra,'5')
  assert.ok(!grants.allowed(guest)&&!grants.current())
  assert.equal(open().activeEpoch(extra),0)
  open(owner).command('start',extra,'4')
  assert.equal(group.activeEpoch(extra),0)
  admin.command('start',extra,'6')
  assert.ok(group.activeEpoch(extra)>old)
  assert.ok(group.admission(extra,group.activeEpoch(extra)).allowed(guest))
  group.fault(extra,old)
  assert.ok(group.activeEpoch(extra)>0)
  admin.command('remove',extra,'7')
  assert.equal(group.rooms().length,1)
  admin.command('start',extra,'8')
  assert.equal(grants.current(),false)
  admin.command('stop','all','9')
  assert.ok(open().rooms().every(x=>!x.active))
  assert.equal(open().ensureHome(home).active,0)
  admin.command('start',home,'10')
  assert.ok(group.activeEpoch(home))
  assert.equal(group.activeEpoch(extra),0)
})
test('已授权群默认可聊，无七天时限。群状态隐藏完整群号并有在线时效',t=>{
  const {group,admin,advance}=fixture(t)
  admin.command('start',extra,'1')
  const a=group.admission(extra,group.activeEpoch(extra))
  assert.ok(a.allowed(guest)&&a.allowed(owner))
  for(const id of [bot,'0','',guest+'x',Number(guest),undefined]){
    assert.equal(a.allowed(id),false)
    assert.equal(a.accept(id,'410'),false)
  }
  assert.equal(group.admission(home,group.activeEpoch(home)).allowed(guest),false)
  assert.equal(group.admission(other,0).allowed(guest),false)
  assert.throws(()=>admin.admission(extra,group.activeEpoch(extra)))
  group.pulse(extra,group.activeEpoch(extra))
  const status=admin.command('list','','3')
  assert.match(status,/尾号8444在线/);assert.doesNotMatch(status,/\d{5}/)
  advance(8*86400_000)
  assert.ok(a.allowed(guest));assert.doesNotMatch(admin.command('list','','4'),/在线/)
  group.fault(extra,group.activeEpoch(extra))
  assert.match(admin.command('list','','5'),/核验失败已停/)
})
test('个人停聊限本群本人，跨重启、暂停、移除再授权保留；旧写入器不能替本人恢复',t=>{
  const {group,admin,advance,open}=fixture(t)
  admin.command('start',extra,'1');admin.command('start',other,'2')
  const a=group.admission(extra,group.activeEpoch(extra)),b=group.admission(other,group.activeEpoch(other))
  a.revoke(guest)
  assert.ok(!a.allowed(guest)&&a.allowed(owner)&&b.allowed(guest))
  advance(90*86400_000)
  assert.ok(!open().admission(extra,group.activeEpoch(extra)).allowed(guest))
  admin.command('stop','all','3')
  admin.command('start',extra,'4')
  assert.ok(!group.admission(extra,group.activeEpoch(extra)).allowed(guest))
  admin.command('remove',extra,'5')
  admin.command('start',extra,'6')
  const reopened=open().admission(extra,group.activeEpoch(extra))
  assert.equal(a.accept(guest,'420'),false)
  assert.ok(!reopened.allowed(guest))
  assert.ok(reopened.accept(guest,'421')&&reopened.allowed(guest))
  advance(8*86400_000)
  assert.ok(open().admission(extra,group.activeEpoch(extra)).allowed(guest))
})
test('恢复可撤回，拒绝重放或先收到撤回的操作，未停聊时多余的恢复不应制造停聊',t=>{
  const {group,admin,open}=fixture(t)
  admin.command('start',extra,'1');admin.command('start',other,'2')
  const a=group.admission(extra,group.activeEpoch(extra)), b=group.admission(other,group.activeEpoch(other))
  a.accept(guest,'400');a.recall('400');assert.ok(a.allowed(guest))
  a.revoke(guest)
  for(const source of ['0','text','9999999999999999',405,null])assert.equal(a.accept(guest,source),false)
  assert.equal(a.accept(guest,'400'),false)
  a.recall('408');assert.equal(a.accept(guest,'408'),false)
  assert.ok(a.accept(guest,'410'));assert.ok(a.allowed(guest))
  b.recall('410');assert.ok(a.allowed(guest))
  open().admission(extra,group.activeEpoch(extra)).recall('410')
  assert.ok(!a.allowed(guest))
  assert.equal(a.accept(guest,'410'),false)
  a.accept(guest,'411');a.revoke(guest);a.accept(guest,'412')
  a.recall('411');assert.ok(a.allowed(guest))
  a.recall('412');assert.ok(!a.allowed(guest))
})
test('管理员首次登记新群自动获得一次纯文字介绍，跨进程争抢不能重复',t=>{
  const {admin,group,open,advance}=fixture(t)
  assert.equal(group.arrival(home,group.activeEpoch(home)),undefined)
  assert.equal(group.arrival(extra,0),undefined)
  assert.match(admin.command('start',extra,'1'),/文字.*自我介绍/u)
  const epoch=group.activeEpoch(extra)
  const first=group.arrival(extra,epoch)
  assert.equal(first.prepared,false)
  assert.equal(first.pending(),true)
  assert.equal(group.arrival(extra,epoch+1).pending(),false)
  assert.equal(group.prepareArrival(extra),false)
  assert.throws(()=>admin.arrival(extra,epoch))
  advance(1000)
  assert.doesNotMatch(admin.command('start',extra,'1'),/自我介绍/u)
  assert.doesNotMatch(admin.command('start',extra,'2'),/自我介绍/u)
  const otherWriter=open().arrival(extra,epoch)
  assert.equal(otherWriter.started,first.started)
  assert.equal(otherWriter.claim(),true)
  assert.equal(first.claim(),false)
  assert.equal(open().arrival(extra,epoch).claim(),false)
  admin.command('stop',extra,'3')
  const paused=group.rooms().find(row=>row.room===extra)
  assert.ok(group.prepareReturn(extra,paused.epoch))
  assert.match(admin.command('start',extra,'4'),/15 分钟/u)
  assert.equal(group.arrival(extra,group.activeEpoch(extra)).claim(),false)
  admin.command('remove',extra,'5')
  assert.doesNotMatch(admin.command('start',extra,'6'),/自我介绍/u)
  assert.equal(open().arrival(extra,group.activeEpoch(extra)).claim(),false)
})
test('尚未发送的介绍在暂停、故障、移除、过期后不补发，旧版预登记也一样',t=>{
  for(const prepared of [false,true])for(const action of ['stop','all','fault','remove','expire']){
    const {admin,group,open,advance}=fixture(t)
    if(prepared)assert.ok(group.prepareArrival(extra))
    admin.command('start',extra,'1')
    const epoch=group.activeEpoch(extra)
    const arrival=group.arrival(extra,epoch)
    assert.equal(arrival.prepared,prepared)
    assert.ok(arrival.pending())
    group.fault(extra,epoch+1)
    assert.ok(arrival.pending())
    if(action==='expire')advance(120000)
    else if(action==='fault')group.fault(extra,epoch)
    else if(action==='all')admin.command('stop','all','2')
    else admin.command(action,extra,'2')
    assert.equal(arrival.claim(),false)
    assert.doesNotMatch(open(owner).command('start',extra,'3'),/自我介绍/u)
    assert.equal(open().arrival(extra,group.activeEpoch(extra)).claim(),false)
  }
})
test('升级保留旧预登记，既有无介绍群与原群都不自动补发，旧群移除再加也不补发',t=>{
  const {group,admin,open}=fixture(t,db=>{
    db.exec(`CREATE TABLE chat_groups(
      bot TEXT,room TEXT,home INTEGER,active INTEGER,epoch INTEGER,pulse INTEGER DEFAULT 0,
      fault INTEGER DEFAULT 0,natural_epoch INTEGER,PRIMARY KEY(bot,room)) STRICT;
      CREATE TABLE group_arrivals(bot TEXT,room TEXT,epoch INTEGER DEFAULT 0,state TEXT,
        started INTEGER DEFAULT 0,PRIMARY KEY(bot,room)) STRICT;`)
    db.prepare('INSERT INTO chat_groups VALUES(?,?,0,0,7,0,0,6)').run(bot,extra)
    db.prepare("INSERT INTO group_arrivals(bot,room,state) VALUES(?,?,'armed')").run(bot,other)
  })
  assert.doesNotMatch(admin.command('start',extra,'1'),/自我介绍/u)
  assert.equal(group.arrival(extra,group.activeEpoch(extra)),undefined)
  admin.command('remove',extra,'2')
  assert.doesNotMatch(open(owner).command('start',extra,'3'),/自我介绍/u)
  assert.equal(group.arrival(extra,group.activeEpoch(extra))?.pending()??false,false)
  admin.command('stop',home,'4')
  assert.doesNotMatch(admin.command('start',home,'5'),/自我介绍/u)
  assert.equal(group.arrival(home,group.activeEpoch(home)),undefined)
  assert.match(admin.command('start',other,'6'),/自我介绍/u)
  const prior=open().arrival(other,group.activeEpoch(other))
  assert.equal(prior.prepared,true)
  assert.equal(prior.claim(),true)
})
function introduced(t){
  const f=fixture(t)
  const {group,admin}=f
  assert.equal(group.prepareArrival(extra),true)
  admin.command('start',extra,'1')
  assert.equal(group.arrival(extra,group.activeEpoch(extra)).claim(),true)
  return {...f,version:()=>group.rooms().find(row=>row.room===extra).epoch}
}
test('温和恢复只能在本机为已自我介绍、正常暂停且版本相符的额外群登记',t=>{
  const {group,admin,version}=introduced(t)
  assert.throws(()=>admin.prepareReturn(extra,version()))
  assert.throws(()=>group.prepareReturn(extra,String(version())))
  assert.throws(()=>group.prepareReturn(extra,0))
  assert.equal(group.prepareReturn(extra,version()),false)
  group.fault(extra,version())
  assert.equal(group.prepareReturn(extra,version()),false)
  assert.equal(group.prepareReturn(other,version()),false)
  group.prepareArrival(other)
  admin.command('start',other,'2')
  const stale=version()
  admin.command('stop','all','3')
  assert.equal(group.prepareReturn(home,version()),false)
  assert.equal(group.prepareReturn(other,version()),false)
  assert.equal(group.prepareReturn(extra,stale),false)
  assert.equal(group.prepareReturn(extra,version()),true)
  assert.equal(group.prepareReturn(extra,version()),false)
  assert.equal(group.activeEpoch(extra),0)
  assert.equal(group.admission(extra,version()).returnUntil,0)
})
test('温和恢复从管理员下次启动计时，重连或重复启动不延长，不重复介绍或重置停聊',t=>{
  const {group,admin,open,advance,version}=introduced(t)
  group.admission(extra,version()).revoke(guest)
  admin.command('stop',extra,'2')
  const paused=version()
  assert.ok(group.prepareReturn(extra,paused))
  advance(3600000)
  admin.command('start',extra,'1') // replay
  assert.equal(group.activeEpoch(extra),0)
  admin.command('start',other,'3')
  assert.equal(group.admission(other,group.activeEpoch(other)).returnUntil,0)
  assert.match(open(owner).command('start',extra,'4'),/15 分钟/)
  const expires=1800000000000+3600000+15*60000
  const active=group.admission(extra,version())
  assert.equal(active.returnUntil,expires)
  assert.equal(active.allowed(guest),false)
  assert.equal(group.arrival(extra,version()).pending(),false)
  assert.equal(group.admission(extra,paused).returnUntil,0)
  group.fault(extra,paused)
  assert.equal(open().admission(extra,version()).returnUntil,expires)
  advance(15*60000-1)
  admin.command('start',extra,'5')
  assert.equal(open().admission(extra,version()).returnUntil,expires)
  advance(1)
  assert.equal(active.returnUntil,0)
  assert.equal(open().admission(extra,version()).returnUntil,0)
})
test('管理员随时能看出待恢复和剩余时间，查询本身不会启动、延长或泄露完整群号',t=>{
  const {group,admin,advance,version}=introduced(t)
  let n=900
  function status(){
    const info=admin.command('list','',String(++n))
    assert.ok(info.length<=180)
    assert.doesNotMatch(info,/\d{5}|测试群[^，]*文字/u)
    return info
  }
  admin.command('stop',extra,'2')
  assert.ok(group.prepareReturn(extra,version()))
  assert.match(status(),/尾号8444已停.*下次.*15分钟/)
  advance(1800000)
  assert.equal(group.activeEpoch(extra),0)
  admin.command('start',extra,'3')
  assert.match(status(),/待连接.*文字.*15分钟/)
  advance(60100)
  group.pulse(extra,version())
  assert.match(status(),/在线.*文字.*14分钟/)
  advance(840000)
  group.pulse(extra,version())
  assert.doesNotMatch(status(),/文字|下次/)
})
test('暂停、全停、移除、故障都使恢复登记失效，重开不能沿用',t=>{
  const {group,admin,open,version}=introduced(t)
  let seq=2
  for(const start of [false,true])for(const step of ['stop','all','remove','fault']){
    const run=(action,target=extra)=>admin.command(action,target,String(seq++))
    run('stop')
    assert.ok(group.prepareReturn(extra,version()))
    if(start)run('start')
    if(step==='fault')group.fault(extra,version())
    else if(step==='all')run('stop','all')
    else run(step)
    run('start')
    assert.equal(open().admission(extra,version()).returnUntil,0)
  }
})
test('升级旧库保留原群，旧版授权不自动扩大为自然聊天，重新授权后可稳定重启',t=>{
  const {group,admin,open,path}=fixture(t,db=>{
    db.exec(`
      CREATE TABLE chat_groups(
        bot TEXT NOT NULL,room TEXT NOT NULL,home INTEGER NOT NULL,active INTEGER NOT NULL,
        epoch INTEGER NOT NULL,pulse INTEGER NOT NULL DEFAULT 0,fault INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY(bot,room)) STRICT;
      CREATE TABLE group_consent(bot TEXT,room TEXT,actor TEXT,source TEXT,stamp INTEGER);
    `)
    const save=db.prepare('INSERT INTO chat_groups(bot,room,home,active,epoch) VALUES(?,?,?,1,?)')
    save.run(bot,home,1,17);save.run(bot,extra,0,18)
  })
  assert.equal(group.activeEpoch(home),17)
  assert.equal(group.activeEpoch(extra),0)
  assert.ok(!group.admission(extra,18).allowed(guest))
  admin.command('start',extra,'20')
  const epoch=group.activeEpoch(extra)
  assert.ok(epoch>0&&epoch!==18)
  assert.ok(open().admission(extra,epoch).allowed(guest))
  const legacy=new DatabaseSync(path)
  try{
    // Older clients can still open the same file. Their new room grants
    // lack the current natural-chat scope and must not widen silently.
    legacy.prepare('UPDATE chat_groups SET epoch=19,active=1 WHERE room=?').run(extra)
    assert.equal(group.activeEpoch(extra),0)
    assert.equal(group.admission(extra,19).allowed(guest),false)
    assert.equal(open().activeEpoch(extra),0)
  }finally{legacy.close()}
  assert.equal(group.activeEpoch(home),17)
})
