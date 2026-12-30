import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { outbox } from '../src/core/outbox.mjs'

test('离线演示串起群聊、记忆和预算，只有一条回复进入收件箱', () => {
  const output = execFileSync(process.execPath, ['demo.mjs'], {
    cwd: new URL('../', import.meta.url),
    encoding: 'utf8'
  })
  assert.deepEqual(output.trim().split('\n'), [
    '离线演示｜虚构群聊，虚拟时钟，真实消费 0 元',
    '甲群正忙 → 等待',
    '大家觉得先拼哪里？ → 接话',
    '收到 → 沉默',
    '等待时收到「别开玩笑」 → 取消过期玩笑，发送 0 条',
    '甲群回复误标乙群 → 拒绝，发送 0 条',
    '收件箱共 1 条｜甲群 +1000 毫秒：先拼四个角吧。',
    '未授权时无记录，授权后甲群记得画画，乙群无记录',
    '本人执行 /memory off 后甲群无记录',
    '同一编程任务已用 5 元，再试 1 微元 → 拒绝，重试模型调用 0 次'
  ])
})

test('甲群发送挂起不挡乙群，甲群首条失败后已排队的下一条继续发送', async () => {
  let time = 0
  const clock = { now: () => time, sleep: async ms => { time += ms } }
  const first = Promise.withResolvers()
  const started = Promise.withResolvers()
  const calls = []
  const put = outbox(async (origin, { text }) => {
    calls.push([origin, text])
    if (text === '首条') {
      started.resolve()
      await first.promise
    }
  }, clock)
  const enqueue = (origin, text) => put(origin, '[' + origin + ']\n' + text, () => true)
  const pending = enqueue('G:1', '首条')
  await started.promise
  const next = enqueue('G:1', '下一条')
  assert.equal(await enqueue('G:2', '独立消息'), 1)
  assert.deepEqual(calls, [['G:1', '首条'], ['G:2', '独立消息']])
  first.reject(Error('模拟发送失败'))
  await assert.rejects(pending, /模拟发送失败/)
  assert.equal(await next, 1)
  assert.deepEqual(calls.at(-1), ['G:1', '下一条'])
})
