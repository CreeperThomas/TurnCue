// Node 24 离线回放。只验证以下手工组装的输入、路由和发件箱条件。
// 两个后端只记录输入、返回固定文本。这里不测试真实模型的语气、QQ 收发或生产接线。
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { isDeepStrictEqual } from 'node:util'

const root = process.env.POLYPHONY_ROOT || resolve(import.meta.dirname, '../..')
const load = path => import(pathToFileURL(resolve(root, path)).href)
const { openBook } = await load('src/memory/book.mjs')
const { ledger } = await load('src/spend/ledger.mjs')
const { route } = await load('src/spend/router.mjs')
const { outbox } = await load('src/core/outbox.mjs')
const persona = await readFile(resolve(root, 'personas/chuhua-v1/初华-角色提示词.txt'), 'utf8')

const group = 'G:901'
const actor = '101'
const now = 1_700_000_000_000

function fixture(t) {
  const book = openBook(':memory:')
  const budget = ledger(':memory:', () => now)
  t.after(() => book.close())
  t.after(() => budget.close())
  const calls = []
  function mock(label, cap) {
    return {
      label, kind: 'chat', cap, refuse: false,
      async run(input) {
        calls.push({ label, input: structuredClone(input) })
        if (this.refuse) throw Error('模拟拒绝')
        return { actual: 1, value: { label, text: '模拟回复' } }
      }
    }
  }
  const a = mock('mock-A', 1)
  const b = mock('mock-B', 2)
  const ask = (providers, origin = group, person = actor) => route(budget, providers)('chat', {
    system: persona, memory: book.context(origin, person, now), user: '还记得我喜欢什么吗？'
  })
  return { book, calls, a, b, ask }
}

test('手动切换模拟后端后，初华提示词与本人本群授权的兴趣保持一致', async t => {
  const { book, calls, a, b, ask } = fixture(t)
  assert.match(persona, /你叫初华/)
  book.learn(group, actor, '我喜欢画画', now)
  await ask([a])
  assert.deepEqual(calls[0].input.memory, {})

  book.command(group, actor, '/memory on', now)
  book.learn(group, actor, '我喜欢画画', now)
  assert.equal((await ask([a])).label, 'mock-A')
  assert.equal((await ask([b])).label, 'mock-B')
  assert.equal(calls[1].input.system, persona)
  assert.deepEqual(calls[1].input.memory.interests, [{ kind: 'drawing', at: now }])
  assert.deepEqual(calls[2].input, calls[1].input)

  for (const [origin, person] of [[group, '102'], ['G:902', actor], ['P:101', actor]]) {
    book.command(origin, person, '/memory on', now)
    await ask([b], origin, person)
    assert.deepEqual(calls.at(-1).input.memory.interests, [], origin + '/' + person)
    book.learn(origin, person, '我喜欢听音乐', now)
  }
  await ask([a])
  assert.deepEqual(calls.at(-1).input, calls[1].input)
  book.command(group, actor, '/memory forget', now)
  for (const backend of [a, b]) {
    await ask([backend])
    assert.deepEqual(calls.at(-1).input.memory, {})
  }
})

test('首选后端抛出拒绝错误时，不把同一请求转送给备用后端', async t => {
  const { a, b, ask, calls } = fixture(t)
  a.refuse = true
  await assert.rejects(ask([a, b]), /模拟拒绝/)
  assert.deepEqual(calls.map(call => call.label), ['mock-A'])
})

test('虚拟时钟下至少等待 1000 ms，期间撤回授权则取消待发回复', async t => {
  const { book, b, ask, calls } = fixture(t)
  book.command(group, actor, '/memory on', now)
  book.learn(group, actor, '我喜欢画画', now)
  const { text } = await ask([b])
  const snapshot = calls[0].input.memory.interests
  assert.equal(snapshot[0].kind, 'drawing')
  let time = now
  let revoke = false
  const sent = []
  const enqueue = outbox((origin, body) => sent.push({ origin, body, time }), {
    now: () => time,
    async sleep(ms) {
      if (revoke) book.command(group, actor, '/memory off', time + 1)
      time += ms
    }
  })
  // 此检查由回放调用方提供。发件箱仅负责等待前后调用它。
  const valid = () => isDeepStrictEqual(book.context(group, actor, time).interests, snapshot)
  const reply = '[' + group + ']\n' + text
  assert.equal(await enqueue(group, reply, valid), 1)
  assert.equal(sent.length, 1)
  assert.ok(sent[0].time - now >= 1000)

  revoke = true
  const start = time
  assert.equal(valid(), true)
  assert.equal(await enqueue(group, reply, valid), 0)
  assert.ok(time - start >= 1000)
  assert.equal(valid(), false)
  assert.equal(sent.length, 1)
})
