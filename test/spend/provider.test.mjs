import test from 'node:test'
import assert from 'node:assert/strict'
import { provider, synthesize } from '../../src/spend/provider.mjs'

const config = { kind: 'chat', model: 'local', cap: 12 }

test('离线模式要求显式注入传输替身', () => {
  assert.throws(() => provider(config, 'test'), /unconfigured/)
  assert.throws(() => provider(config, 'test', {}), /unconfigured/)
})

test('离线模式拒绝直接传入全局 fetch', () => {
  assert.throws(() => provider(config, 'test', globalThis.fetch), /unconfigured/)
})

test('缺少凭据或模型时拒绝创建后端', () => {
  const fake = () => assert.fail('不应调用传输')
  for (const token of [undefined, '', '  ', {}]) {
    assert.throws(() => provider(config, token, fake), /unconfigured/)
  }
  assert.throws(() => provider({ ...config, model: '' }, 'test', fake), /unconfigured/)
})

test('假网关校验请求和超时', async () => {
  const payload = { text: '好' }
  const answer = { actual: 3, value: '[P:3]\n好' }
  const p = provider(config, 'test', async (url, o) => {
    assert.equal(url, 'http://127.0.0.1:43191/v1/run')
    assert.equal(o.method, 'POST')
    assert.equal(o.redirect, 'error')
    assert.ok(o.signal instanceof AbortSignal)
    assert.deepEqual(JSON.parse(o.body), { ...config, id: 'one', payload })
    assert.equal(o.headers.Authorization, 'Bearer test')
    assert.equal(o.headers['Content-Type'], 'application/json')
    return Response.json(answer)
  })
  assert.deepEqual(await p.run(payload, 'one'), answer)
})

test('假网关失败时向调用方报告错误', async () => {
  const p = provider(config, 'test', async () => new Response(null, { status: 503 }))
  await assert.rejects(p.run({}, 'one'), /provider/)
})

test('语音输入只含正文，失败时返回 null 且不重试', async () => {
  const bytes = Buffer.alloc(128, 1)
  const b = await synthesize(async (kind, payload) => {
    assert.equal(kind, 'voice')
    assert.deepEqual(payload, { text: '好' })
    return bytes.toString('base64')
  }, '好')
  assert.deepEqual(b, bytes)
  let attempts = 0
  const offline = async () => { attempts++; throw Error('offline') }
  for (const text of ['', '好'.repeat(121), { text: '好' }]) {
    assert.equal(await synthesize(offline, text), null)
  }
  assert.equal(attempts, 0)
  assert.equal(await synthesize(offline, '好'), null)
  assert.equal(attempts, 1)
})

test('语音拒绝非规范 base64 和长度不合格的内容', async () => {
  const encoded = n => Buffer.alloc(n).toString('base64')
  for (const value of [null, 'bad', encoded(63), encoded(64) + ' ', encoded(1000001)]) {
    assert.equal(await synthesize(async () => value, '好'), null)
  }
  for (const size of [64, 1000000]) {
    assert.equal((await synthesize(async () => encoded(size), '好')).length, size)
  }
})
