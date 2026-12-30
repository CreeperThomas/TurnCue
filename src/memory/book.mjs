import { fresh, localView, observe } from './relation.mjs'
import { openStore } from './store.mjs'
import { infer, edit } from './learning.mjs'
import { groupFact, editGroupFact } from './group.mjs'
import { aliasKey, aliasName } from './relationships.mjs'

const group = /^G:[1-9][0-9]{0,19}$/
function valid(origin, actor, now) {
  return typeof origin === 'string' && typeof actor === 'string' &&
    /^[1-9][0-9]{0,19}$/.test(actor) &&
    (origin === 'P:' + actor || group.test(origin)) &&
    Number.isSafeInteger(now) && now >= 0
}

const help = [
  '/memory on 开启本会话，off 或 forget 停用并删除。',
  '开启后会从本人明确陈述中记录游戏、音乐、绘画兴趣及一起玩游戏、解谜的类别和时间，只用于本会话。pause 停止并清除这些记录，learn 恢复。',
  'set 或 remove 后接 games、music、drawing、played_game 或 solved_puzzle，可更正单项。',
  '群聊还可记住本人明确提及的解谜、电影、阅读、摄影、旅行、宠物、甜点等兴趣和一起聊过的电影、音乐或故事类别。',
  '群聊试运行中，只对已确认送达的点名和续聊累计熟悉度，每 30 天减半。最近 8 次互动、兴趣和共同经历仅使用 90 天内的记录。',
  '称呼可用 name 小北/小禾/阿青等，banter off 拒绝互损、banter ok 允许熟悉后接梗。另有 preference brief/detail、welcome、stop、resume。',
  '群内点名提到第一次一起玩、一起完成的事、上局输赢或下次约定，发送确认后可留 8 条。clear events 单独清除这些经历。',
  'clear 后接 name、preference、impression 或 experiences。',
  '两群分别 link 共享熟悉度，另行 share 才共享偏好。用 unlink 或 unshare 撤回。',
  '本人私聊用 /memory show 查私聊，show G:群号 查群，drop G:群号 删除该群，erase-all 删除所有会话。'
].join('\n')

function update(row, op, now, isGroup) {
  if (op === 'off' || op === 'forget') return null
  if (op === 'on') return row ?? fresh(now)
  if (!row) return null
  // 允许延迟撤回，但旧命令不能再授权或恢复已清除的字段。
  if (op === 'stop') return observe(row, op, Math.max(now, row.updated))
  if (isGroup && op === 'unlink') return { ...row, linked: false, shared: false }
  if (isGroup && op === 'unshare') return { ...row, shared: false }
  if (op === 'clear name' || row.name && op==='clear name '+(aliasName(row.name)??row.name)) return { ...row, name: null }
  if (op === 'banter off') return { ...row, banter: 'off' }
  if (op === 'clear preference') return { ...row, preference: null }
  if (op === 'clear impression') return { ...row, score: 0,
    experiences: (row.experiences ?? []).map(e => e.slot === undefined ? e : { ...e, neutral: true }) }
  if (op === 'clear experiences') return { ...row, experiences: [], moments: [], warmth: 0, score: 0 }
  if (op === 'clear events') return { ...row, moments: [] }
  if (isGroup) {
    const tag = /^(set|remove) ([a-z_]+)$/.exec(op)
    if (tag) return editGroupFact(row, tag[2], tag[1] === 'remove', now)
  }
  if (now < row.updated) return edit(row, op, now)

  if (isGroup && op === 'link') return { ...row, linked: true }
  if (isGroup && op === 'share' && row.linked) return { ...row, shared: true }
  if (op === 'welcome') return observe(row, op, now)
  if (op === 'resume') return { ...row, boundary: null }
  if (row.learning && row.boundary!=='stop') {
    if (op.startsWith('name ') && aliasKey(op.slice(5))) return { ...row, name: aliasKey(op.slice(5)) }
    if (op === 'banter ok') return { ...row, banter:'ok' }
  }
  if (/^preference (brief|detail)$/.test(op)) return { ...row, preference: op.slice(11) }
  return edit(row, op, now)
}

export function openBook(path = ':memory:') {
  return createBook(openStore(path))
}

export function createBook(db) {
  function command(origin, actor, text, now) {
    if (typeof text !== 'string' || !/^\/memory(?:\s|$)/.test(text)) return null
    if (!valid(origin, actor, now)) return ''
    const op = text.slice(7).trim()
    if (!op || op === 'help') return help
    const isGroup = group.test(origin)
    if (/^(?:show|drop|erase-all)(?:\s|$)/.test(op)) {
      if (isGroup) return '请在本人私聊使用 /memory help 查看操作方式。'
      if (op === 'erase-all') {
        db.erase(actor)
        return '本人所有会话的记忆已删除并停用。'
      }
      const match = /^(show|drop)(?: (G:[1-9][0-9]{0,19}))?$/.exec(op)
      if (!match) return help
      const target = match[2] ?? origin
      if (match[1] === 'drop') {
        db.change(target, actor, now, () => null)
        return '指定会话的本人记忆已删除并停用。'
      }
      const row = db.read(target, actor)
      if (!row) return '该会话未开启记忆。'
      return JSON.stringify({
        本地: localView(row, now), 自动学习: !!row.learning, 关联: row.linked, 共享偏好: row.shared,
        当前生效: db.context(target, actor, now)
      })
    }
    let accepted = false
    db.change(origin, actor, now, row => {
      const next = update(row, op, now, isGroup)
      accepted = next !== row || ['on','off','forget'].includes(op)
      return next
    })
    return isGroup ? '请在本人私聊用 /memory show G:群号 核对设置。'
      : accepted ? '已处理。' : help
  }
  return {
    command,
    context(origin, actor, now) {
      return valid(origin, actor, now) ? db.context(origin, actor, now) : {}
    },
    learn(origin, actor, text, now) {
      if (!valid(origin, actor, now)) return
      if (group.test(origin)) {
        const fact = groupFact(text)
        if (!fact) return
        db.change(origin, actor, now, row => editGroupFact(row, fact.kind, fact.remove, now))
        return fact
      }
      db.change(origin, actor, now, row => infer(row, text, now))
    },
    feedback(origin, actor, signal, now) {
      if (!valid(origin, actor, now) || !['welcome', 'stop'].includes(signal)) return
      db.change(origin, actor, now, row => update(row, signal, now, group.test(origin)))
    },
    close() { db.close() }
  }
}
