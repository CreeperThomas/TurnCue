import assert from 'node:assert/strict'
import { parse, trigger } from './src/core/event.mjs'
import { decide, signals } from './src/core/turn.mjs'
import { outbox } from './src/core/outbox.mjs'
import { openBook } from './src/memory/book.mjs'
import { ledger } from './src/spend/ledger.mjs'
import { route } from './src/spend/router.mjs'

const config = { bot: '9', groups: ['1', '2'], triggerKeywords: [], every: 0 }
let sequence = 0
function event(text, group = '1') {
  return parse({
    post_type: 'message', message_type: 'group', group_id: group,
    self_id: config.bot, user_id: '3', message_id: ++sequence, message: text
  }, config)
}

let time = 0
const now = () => time
const book = openBook()
const budget = ledger(':memory:', now)

function turn(e, busy = false) {
  const memory = book.context(e.origin, e.actor, now())
  return decide(e, trigger(e, config).reason, memory, { ...signals(e.text), busy })
}

async function conversation() {
  const inbox = []
  let duringWait
  const clock = {
    now,
    async sleep(ms) {
      time += ms
      duringWait?.()
      duringWait = undefined
    }
  }
  const send = outbox(async (origin, { text }) => {
    inbox.push({ origin, text, at: now() })
  }, clock)
  const ask = route(budget, [{
    kind: 'chat', cap: 1,
    async run(e) { return { actual: 0, value: '[' + e.origin + ']\n先拼四个角吧。' } }
  }])
  const labels = { wait: '等待', speak: '接话', skip: '沉默' }
  const group = event('还在讨论')
  console.log('甲群正忙 →', labels[turn(group, true)])
  const question = event('大家觉得先拼哪里？')
  const action = turn(question)
  console.log(question.text, '→', labels[action])
  const start = now()
  if (action === 'speak') await send(question.origin, await ask('chat', question), () => true)
  const reply = event('收到')
  console.log(reply.text, '→', labels[turn(reply)])

  let live = true
  duringWait = () => { live = !signals(event('别开玩笑').text).hurt }
  const joke = await send(group.origin, '[G:1]\n这块拼图在休假。', () => live)
  assert.equal(live, false)
  assert.equal(joke, 0)
  console.log('等待时收到「别开玩笑」 → 取消过期玩笑，发送', joke, '条')
  const wrong = await send(group.origin, '[G:2]\n误投', () => true)
  assert.equal(wrong, 0)
  console.log('甲群回复误标乙群 → 拒绝，发送', wrong, '条')
  const [item] = inbox
  assert.equal(item.origin, group.origin)
  console.log(`收件箱共 ${inbox.length} 条｜甲群 +${item.at - start} 毫秒：${item.text}`)
}

function remember({ origin, actor, memoryText }) {
  if (memoryText == null) return
  if (book.command(origin, actor, memoryText, now()) === null)
    book.learn(origin, actor, memoryText, now())
}

function memory() {
  const interest = '我喜欢画画'
  const first = event(interest)
  const { origin, actor } = first
  const other = event(interest, '2')
  const part = text => ({ type: 'text', data: { text } })
  remember(event([part('/memory '), { type: 'at', data: { qq: '7' } }, part('on')]))
  remember(first)
  assert.deepEqual(book.context(origin, actor, now()), {})
  remember(event('/memory on'))
  remember(event([part('我喜欢'), { type: 'image' }, part('音乐')]))
  remember(event(interest))
  assert.deepEqual(book.context(origin, actor, now()).interests, [{ kind: 'drawing', at: now() }])
  assert.deepEqual(book.context(other.origin, actor, now()), {})
  console.log('未授权时无记录，授权后甲群记得画画，乙群无记录')
  remember(event('/memory off'))
  remember(event(interest))
  assert.deepEqual(book.context(origin, actor, now()), {})
  console.log('本人执行 /memory off 后甲群无记录')
}

async function spending() {
  const task = 'puzzle'
  for (const [id, cost] of [['write', 4_000_000], ['test', 1_000_000]]) {
    budget.hold(id, task, cost)
    budget.settle(id, cost)
  }
  let calls = 0
  const retry = route(budget, [{
    kind: 'code', cap: 1,
    async run() {
      calls++
      return { actual: 1, value: '重试' }
    }
  }])
  await assert.rejects(retry('code', {}, task, 'retry'), { message: 'task' })
  console.log('同一编程任务已用 5 元，再试 1 微元 → 拒绝，重试模型调用', calls, '次')
}

try {
  console.log('离线演示｜虚构群聊，虚拟时钟，真实消费 0 元')
  await conversation()
  memory()
  await spending()
} finally {
  budget.close()
  book.close()
}
