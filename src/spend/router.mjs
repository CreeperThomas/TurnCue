import { randomUUID } from 'node:crypto'

const kinds = new Set(['chat', 'reason', 'code', 'memory', 'voice'])

export function route(ledger, providers) {
  let blocked = false
  return async function ask(kind, payload, task = null, id = randomUUID()) {
    if (kind === 'code' && !task) throw Error('job')
    if (blocked || !kinds.has(kind)) throw Error('disabled')

    const [provider] = providers
      .filter(p => p?.kind === kind && typeof p.run === 'function' &&
        Number.isSafeInteger(p.cap) && p.cap > 0)
      .sort((a, b) => a.cap - b.cap)
    if (!provider) throw Error('disabled')

    ledger.hold(id, task, provider.cap)
    // 请求失败时可能已计费，保留预约且不转发给其他后端。
    const answer = await provider.run(payload, id)
    try {
      ledger.settle(id, answer?.actual)
    } catch (error) {
      blocked = true
      throw error
    }
    return answer.value
  }
}
