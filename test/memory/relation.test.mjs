import test from 'node:test'
import assert from 'node:assert/strict'
import { fresh, observe, localView } from '../../src/memory/relation.mjs'

const month = 30 * 86400000
test('没有回复不产生证据，熟悉度每 30 天减半', () => {
  const a = fresh(0)
  for (const s of ['unknown', '随便一段原话', { kind: 'welcome' }])
    assert.equal(observe(a, s, 1), a)
  const b = observe(a, 'welcome', 1)
  assert.equal(localView(b, 1).impression, 'warming')
  assert.equal(localView(b, 1 + month).familiarity, 0.125)
  assert.equal(localView(b, 1 + month * 2).impression, 'neutral')
  assert.deepEqual(localView(b, 1 + month * 3).experiences, [])
  assert.equal(a.experiences.length, 0)
})

test('只保留最近八次结构化经历，停止后正向信号不能恢复互动', () => {
  let row = fresh(0)
  for (let i = 1; i <= 12; i++) row = observe(row, 'welcome', i)
  assert.equal(row.experiences.length, 8)
  assert.equal(localView(row, 12).familiarity, 1)
  row = observe(row, 'stop', 13)
  assert.equal(observe(row, 'welcome', 14), row)
  assert.deepEqual(row.experiences.at(-1), { kind: 'stop', at: 13 })
  assert.equal(localView(row, 13).impression, 'cautious')
  assert.equal(localView(row, month * 10).boundary, 'stop')
  assert.equal(localView(row, month * 10).impression, 'neutral')
})

test('写入反馈时清除满 90 天的条目，同时保留较新的记录', () => {
  const row = observe(fresh(0), 'welcome', 0)
  row.interests = [{ kind: 'music', at: 0 }, { kind: 'games', at: 1 }]
  row.moments = [{ kind: 'played_game', at: 0 }]
  const next = observe(row, 'welcome', 3 * month)
  assert.deepEqual(next.interests, [{ kind: 'games', at: 1 }])
  assert.deepEqual(next.moments, [])
  assert.deepEqual(next.experiences, [{ kind: 'welcome', at: 3 * month }])
  assert.equal(row.interests.length, 2)
})
