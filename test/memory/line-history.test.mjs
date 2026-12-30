import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { openLineHistory } from '../../src/memory/line-history.mjs'

const key = 'element-001', now = 1_700_000_000_000
const week = 7 * 86400_000, hold = 120_000
function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'sample-lines-'))
  const path = join(dir, 'lines.sqlite')
  const connections = []
  t.after(() => {
    for (const history of connections) history.close()
    rmSync(dir, { recursive: true, force: true })
  })
  return { path, open() {
    const history = openLineHistory(path)
    connections.push(history)
    return history
  } }
}

test('群和私聊同时看中一句时仅一个能占位，冷却从回执起算并跨重启保留', t => {
  const { open } = fixture(t)
  const group = open(), dm = open()
  assert.ok(group.allowed(key, now) && dm.allowed(key, now))
  const ticket = group.reserve(key, now)
  assert.ok(typeof ticket === 'string' && ticket.length >= 32)
  assert.equal(dm.reserve(key, now), null)
  assert.equal(dm.allowed(key, now + hold - 1), false)
  assert.equal(group.confirm(key, ticket, now + 3500), true)
  assert.equal(group.confirm(key, ticket, now + 4000), false)
  assert.equal(group.release(key, ticket), false)
  assert.equal(dm.allowed('element-002', now + 4000), true)
  group.close()
  dm.close()
  const next = open(), expires = now + 3500 + week
  assert.equal(next.allowed(key, now - 1), false)
  assert.equal(next.reserve(key, expires - 1), null)
  assert.equal(next.allowed(key, expires), true)
  const later = next.reserve(key, expires)
  assert.ok(later && later !== ticket)
  assert.equal(next.release(key, later), true)
  assert.equal(next.allowed(key, expires - 1), false)
})

test('撤回只释放本次预留，超时票据不能改动新预留，时钟回拨不能提前解锁', t => {
  const { open } = fixture(t)
  const first = open(), second = open()
  const old = first.reserve(key, now)
  assert.equal(second.reserve(key, now - 1), null)
  assert.equal(second.allowed(key, now + hold), true)
  const active = second.reserve(key, now + hold)
  assert.ok(active && active !== old)
  assert.equal(first.release(key, old), false)
  assert.equal(first.confirm(key, old, now + hold), false)
  assert.equal(second.allowed(key, now + hold), false)
  assert.equal(second.release(key, active), true)
  assert.equal(second.release(key, active), false)
  const again = first.reserve(key, now + hold)
  assert.ok(again && again !== active)
  assert.equal(first.confirm(key, again, now - 9000), true)
  assert.equal(first.allowed(key, now + hold + week - 1), false)
  assert.equal(first.allowed(key, now + hold + week), true)
})

test('拒绝正文、账号、异常时间和伪造票据，数据库仅保留编号与时间、临时票据', t => {
  const { path, open } = fixture(t)
  const store = open()
  for (const bad of ['', null, {}, 1, '0', 'P:99999', 'G:99999', '99999', 'qq-999999', 'a'.repeat(65),
    '原始消息', "abc' OR 1=1", 'element-001\n']) {
    assert.equal(store.allowed(bad, now), false)
    assert.equal(store.reserve(bad, now), null)
  }
  for (const bad of [null, NaN, Infinity, 1.5, -1, 2**53, String(now)]) {
    assert.equal(store.allowed(key, bad), false)
    assert.equal(store.reserve(key, bad), null)
  }
  const ticket = store.reserve(key, now)
  for (const bad of [null, {}, 'fake', 'f'.repeat(32), [ticket]]) {
    assert.equal(store.confirm(key, bad, now), false)
    assert.equal(store.release(key, bad), false)
  }
  assert.equal(store.confirm(key, ticket, now + 10), true)
  store.close()
  const db = new DatabaseSync(path, { readOnly: true })
  try {
    const rows = db.prepare('SELECT * FROM line_history').all()
    assert.equal(rows.length, 1)
    assert.deepEqual({ ...rows[0] }, { key, sent_at: now + 10, held_at: null, ticket: null })
  } finally { db.close() }
})
