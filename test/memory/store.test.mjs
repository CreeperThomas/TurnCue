import test from 'node:test'
import assert from 'node:assert/strict'
import { fresh } from '../../src/memory/relation.mjs'
import { openStore } from '../../src/memory/store.mjs'

test('两边先关联，再另行授权偏好，永不复制称呼、事件、印象和私聊', t => {
  const db = openStore(':memory:')
  t.after(() => db.close())
  const put = (o, patch, id = '42') =>
    db.change(o, id, 1, r => ({ ...(r ?? fresh(1)), ...patch }))
  const target = () => db.context('G:2', '42', 1)
  put('G:1', { linked: true, shared: true, name: '小北',
    warmth: 0.5, score: 1, preference: 'brief', experiences: [{ kind: 'welcome', at: 1 }] })
  put('G:1', { linked: true, shared: true, warmth: 1, preference: 'detail' }, '43')
  put('P:42', { linked: true, shared: true, warmth: 1, preference: 'detail' })
  assert.deepEqual(target(), {})
  put('G:2', {})
  assert.equal(target().familiarity, 0)
  put('G:2', { linked: true })
  assert.deepEqual(target(), { name: null, preference: null, boundary: null,
    familiarity: 0.5, impression: 'neutral', experiences: [], interests: [], moments: [] })
  put('G:2', { shared: true })
  assert.equal(target().preference, 'brief')
  put('G:1', { shared: false })
  assert.equal(target().preference, null)
  put('G:1', { shared: true })
  put('G:3', { linked: true, shared: true, preference: 'detail' })
  assert.equal(target().preference, null)
  put('G:2', { preference: 'brief', boundary: 'stop' })
  assert.equal(target().preference, 'brief')
  assert.equal(target().familiarity, 0)
  assert.equal(target().boundary, 'stop')
  assert.equal(db.read('G:2', '42').warmth, 0)
})

test('事务异常回滚，全域删除限定本人', t => {
  const db = openStore(':memory:')
  t.after(() => db.close())
  for (const id of ['42', '43']) db.change('G:1', id, 1, () => fresh(1))
  assert.throws(() => db.change('G:1', '42', 2, () => { throw Error('abort') }), /abort/)
  assert.ok(db.read('G:1', '42'))
  db.erase('42')
  assert.equal(db.read('G:1', '42'), null)
  assert.ok(db.read('G:1', '43'))
})

test('原地撤销关联立即生效，删除仅限当前会话', t => {
  const db = openStore(':memory:')
  t.after(() => db.close())
  for (const origin of ['G:1', 'G:2']) {
    db.change(origin, '42', 1, () => ({ ...fresh(1), linked: true, shared: true,
      preference: origin === 'G:1' ? 'brief' : null }))
  }
  const target = () => db.context('G:2', '42', 2)
  assert.equal(target().preference, 'brief')
  db.change('G:1', '42', 2, row => {
    row.linked = false
    return row
  })
  assert.equal(target().preference, null)
  db.change('G:1', '42', 3, () => null)
  assert.equal(db.read('G:1', '42'), null)
  assert.ok(db.read('G:2', '42'))
})
