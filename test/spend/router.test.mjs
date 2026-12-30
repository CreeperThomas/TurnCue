import test from 'node:test'
import assert from 'node:assert/strict'
import {ledger} from '../../src/spend/ledger.mjs'
import {route} from '../../src/spend/router.mjs'
test('同能力只选一次，未知或无界报价不执行',async()=>{
  const l=ledger(),seen=[]
  const p=cap=>({kind:'chat',cap,run:async x=>{seen.push(cap);return {actual:2,value:x.persona}}})
  const ask=route(l,[p(40),p(20),p(NaN)])
  assert.equal(await ask('chat',{persona:'v1'}),'v1')
  await assert.rejects(ask('code',{}),/job/)
  await assert.rejects(ask('voice',{}),/disabled/)
  assert.deepEqual(seen,[20]);l.close()
})
test('超时不白送第二次，异常账单熔断本次路由',async()=>{
  const l=ledger(),ask=route(l,[{kind:'code',cap:3e6,run:async()=>{throw Error('timeout')}},
    {kind:'chat',cap:4,run:async()=>({actual:5})}])
  await assert.rejects(ask('code',{},'same'),/timeout/)
  await assert.rejects(ask('code',{},'same'),/task/)
  await assert.rejects(ask('chat',{}),/settlement/)
  await assert.rejects(ask('chat',{}),/disabled/);l.close()
})

test('无效后端不占额度，重试沿用任务但生成独立调用号，不自动换后端', async t => {
  const l = ledger()
  t.after(() => l.close())
  const ids = []
  let backups = 0
  const ask = route(l, [
    { kind: 'code', cap: 1, run: null },
    { kind: 'code', cap: 2_500_000, async run(payload, id) {
      ids.push(id)
      if (ids.length === 1) throw Error('timeout')
      return { actual: 2_500_000, value: 'ok' }
    } },
    { kind: 'code', cap: 3_000_000, async run() { backups++; return { actual: 1 } } }
  ])
  const payload = { task: 'other', cap: 1, id: 'fake' }
  await assert.rejects(ask('code', payload, 'job'), /timeout/)
  assert.equal(await ask('code', payload, 'job'), 'ok')
  await assert.rejects(ask('code', payload, 'job'), /task/)
  assert.equal(ids.length, 2)
  assert.notEqual(ids[0], ids[1])
  assert.ok(!ids.includes('fake'))
  assert.equal(backups, 0)
})
