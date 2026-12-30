import test from 'node:test'
import assert from 'node:assert/strict'
import { fresh, localView } from '../../src/memory/relation.mjs'
import { infer, edit } from '../../src/memory/learning.mjs'

test('只匹配已授权的完整陈述，拒绝猜测、引用和附加内容', () => {
  const row = fresh(1)
  assert.equal(infer(null, '我喜欢听音乐', 1), null)
  for (const text of ['他说我喜欢听音乐', '“我喜欢画画”', '我喜欢玩游戏吗？',
    '我喜欢画画，我的病历是 raw-canary', '我们一起做过小游戏，手机号 raw-canary', null])
    assert.equal(infer(row, text, 1), row)
  const a = infer(row, '我喜欢听音乐！', 2)
  const b = infer(a, '我喜欢音乐', 3)
  assert.deepEqual(b.interests, [{ kind: 'music', at: 3 }])
  assert.equal(infer(b, '我喜欢画画', 2), b)
  assert.deepEqual(infer(b, '我不再喜欢听音乐了', 4).interests, [])
  assert.deepEqual(localView(b, 3 + 90 * 86400000).interests, [])
})

test('共同经历只保留分类和时间，允许单项更正、暂停及重新授权', () => {
  let a = infer(fresh(1), '我们一起做过小游戏。', 2)
  assert.deepEqual(a.moments, [{ kind: 'played_game', at: 2 }])
  a = edit(a, 'remove played_game', 3)
  a = edit(a, 'set solved_puzzle', 4)
  assert.deepEqual(a.moments, [{ kind: 'solved_puzzle', at: 4 }])
  assert.equal(edit(a, 'set raw-canary', 5), a)
  assert.deepEqual(localView(a, 4 + 90 * 86400000).moments, [])
  a = edit(a, 'pause', 5)
  assert.deepEqual(a.moments, [])
  assert.equal(infer(a, '我喜欢玩游戏', 6), a)
  a = edit(a, 'learn', 7)
  assert.deepEqual(infer(a, '我喜欢玩游戏', 8).interests, [{ kind: 'games', at: 8 }])
  const stopped = { ...a, boundary: 'stop' }
  assert.equal(infer(stopped, '我喜欢画画', 9), stopped)
})

test('较早的命令无法重开学习或覆盖新记录，撤回不回拨更新时间', () => {
  const row = infer(fresh(1), '我喜欢画画', 5)
  assert.equal(edit(row, 'set drawing', 4), row)
  assert.equal(edit(row, ['set games'], 6), row)
  assert.equal(infer(row, '我喜欢音乐', NaN), row)
  const removed = edit(row, 'remove drawing', 4)
  assert.deepEqual(removed.interests, [])
  assert.equal(removed.updated, 5)
  const paused = edit(row, 'pause', 4)
  assert.equal(paused.learning, false)
  assert.equal(paused.updated, 5)
  assert.equal(edit(paused, 'learn', 4), paused)
  assert.equal(edit(paused, 'set games', 6), paused)
})
