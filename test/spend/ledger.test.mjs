import test from 'node:test'
import assert from 'node:assert/strict'
import {ledger} from '../../src/spend/ledger.mjs'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
test('两个调用方共享预留，崩溃后不释放，重试跨日同一任务',()=>{
  const root=mkdtempSync(join(tmpdir(),'poly-')), path=join(root,'test.db')
  let t=Date.UTC(2026,3,1)
  const a=ledger(path,()=>t),b=ledger(path,()=>t)
  try{
    a.hold('a','game',5e6)
    assert.throws(()=>b.hold('b','game',1),/task/)
    a.settle('a',4e6);b.hold('b','game',1e6)
    assert.throws(()=>a.settle('a',0),/settlement/)
    assert.throws(()=>b.settle('b',1e6+1),/settlement/)
    a.hold('c',null,10e6)
    assert.throws(()=>b.hold('d',null,1),/day/)
    const reopened=ledger(path,()=>t)
    try{assert.throws(()=>reopened.hold('e',null,1),/day/)}finally{reopened.close()}
    t+=86400000
    assert.throws(()=>b.hold('f','game',1),/task/)
    assert.throws(()=>a.hold('a',null,1))
  }finally{a.close();b.close();rmSync(root,{recursive:true})}
})
test('月初重置，前月订单不挪动',()=>{
  let d=1
  const l=ledger(':memory:',()=>Date.UTC(2026,0,d))
  for(;d<=20;d++)l.hold(String(d),null,1e7)
  assert.throws(()=>l.hold('x',null,1),/month/)
  d=32;l.hold('y',null,1);l.close()
})
test('错误的标识或金额不能释放其他订单的预留', () => {
  const l = ledger()
  try {
    l.hold('1', null, 5e6)
    l.hold('a�', null, 10e6)
    for (const id of [1n, 'a\udfff', 'unknown']) {
      assert.throws(() => l.settle(id, 0), /settlement/)
    }
    for (const amount of [-1, 0.5, NaN, Infinity, '1', Number.MAX_SAFE_INTEGER + 1]) {
      assert.throws(() => l.settle('1', amount), /settlement/)
      assert.throws(() => l.hold('bad', null, amount), /quote/)
    }
    assert.throws(() => l.hold('extra', null, 1), /day/)
    l.settle('1', 0)
    l.hold('extra', null, 5e6)
  } finally { l.close() }
})

test('本地单日上限对两个在线端同时生效，保留预留与月用量，UTC 跨日失效',async()=>{
  const {DatabaseSync}=await import('node:sqlite')
  const root=mkdtempSync(join(tmpdir(),'poly-budget-')),path=join(root,'usage.sqlite')
  let time=Date.UTC(2026,11,29,23,59,59,999)
  const direct=ledger(path,()=>time), group=ledger(path,()=>time), db=new DatabaseSync(path)
  try{
    direct.hold('unsettled',null,1e6)
    group.hold('spent',null,14e6)
    group.settle('spent',14e6)
    assert.throws(()=>group.hold('early',null,1),/day/)
    assert.equal(direct.usage().dayLimit,15)
    const grant=db.prepare('INSERT INTO daily_budget(day,cap) VALUES(?,?)')
    for(const invalid of [0,-1,10_000_000.5,100_000_001])
      assert.throws(()=>grant.run('2026-12-29',invalid))
    grant.run('2026-12-29',20e6)
    assert.throws(()=>grant.run('2026-12-29',20e6))
    assert.deepEqual(direct.usage(),{day:15,month:15,dayLimit:20})
    group.hold('group',null,0)
    direct.hold('task','one',5e6)
    assert.throws(()=>group.hold('task2','one',1),/task/)
    assert.throws(()=>group.hold('over',null,1),/day/)
    const restarted=ledger(path,()=>time)
    try{assert.deepEqual(restarted.usage(),{day:20,month:20,dayLimit:20})}finally{restarted.close()}
    time++
    assert.deepEqual(group.usage(),{day:0,month:20,dayLimit:15})
    direct.hold('new',null,15e6)
    assert.throws(()=>group.hold('next',null,1),/day/)
    direct.settle('unsettled',.5e6)
    assert.deepEqual(group.usage(),{day:15,month:34.5,dayLimit:15})
  }finally{db.close();direct.close();group.close();rmSync(root,{recursive:true,force:true})}
})
test('当日额外授权不放宽月上限',async()=>{
  const {DatabaseSync}=await import('node:sqlite')
  const root=mkdtempSync(join(tmpdir(),'poly-budget-')),path=join(root,'usage.sqlite')
  let day=1
  const book=ledger(path,()=>Date.UTC(2026,11,day)),db=new DatabaseSync(path)
  try{
    for(;day<=19;day++)book.hold(String(day),null,1e7)
    db.prepare('INSERT INTO daily_budget(day,cap) VALUES(?,?)').run('2026-12-20',2e7)
    book.hold('last',null,1e7)
    assert.throws(()=>book.hold('over',null,1),/month/)
  }finally{db.close();book.close();rmSync(root,{recursive:true,force:true})}
})
