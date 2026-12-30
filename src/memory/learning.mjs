const topics = new Map([
  ['玩游戏', 'games'], ['游戏', 'games'], ['听音乐', 'music'],
  ['音乐', 'music'], ['画画', 'drawing']
])

function changeTag(row, kind, add, now) {
  const key = ['games', 'music', 'drawing'].includes(kind) ? 'interests' : 'moments'
  const next = (row[key] ?? []).filter(item => item.kind !== kind)
  if (add) next.push({ kind, at: now })
  return { ...row, [key]: next, updated: now }
}

export function infer(row, text, now) {
  if (!row?.learning || row.boundary === 'stop' ||
      !Number.isSafeInteger(now) || now < 0 || now < row.updated ||
      typeof text !== 'string' || text.length > 40) return row
  const line = text.trim().replace(/^云雀[，, ]+/, '').replace(/[。！!]$/, '')
  const match = /^我(不再|不)?喜欢(玩游戏|游戏|听音乐|音乐|画画)了?$/.exec(line)
  if (match) return changeTag(row, topics.get(match[2]), !match[1], now)
  const moment = /^我们(没有|没|从没)?一起((?:做过|玩过)小游戏|解过谜题)$/.exec(line)
  if (moment) return changeTag(row, moment[2] === '解过谜题' ? 'solved_puzzle' : 'played_game', !moment[1], now)
  return row
}

export function edit(row, op, now) {
  if (!row || typeof op !== 'string' || !Number.isSafeInteger(now) || now < 0) return row
  // 延迟的撤回仍然生效，但不能让旧命令恢复学习或覆盖较新的分类。
  const updated = Math.max(row.updated, now)
  if (op === 'pause') return { ...row, learning: false, interests: [], moments: [], updated,
    experiences: (row.experiences ?? []).filter(e => e.slot === undefined) }
  if (now < row.updated && !op.startsWith('remove ')) return row
  if (op === 'learn') return { ...row, learning: true, updated: now }
  const match = /^(set|remove) (games|music|drawing|played_game|solved_puzzle)$/.exec(op)
  if (!match || (!row.learning && match[1] === 'set')) return row
  return changeTag(row, match[2], match[1] === 'set', updated)
}
