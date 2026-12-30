import {aliasName} from './relationships.mjs'

const day = 86400000
const month = 30 * day
const weight = (at, now) => 2 ** (-Math.max(0, now - at) / month)
const automatic = kind => kind === 'direct' || kind === 'follow'
const credits = { direct: 0.1, follow: 0.15, welcome: 0.25 }

export function fresh(now) {
  return {
    name: null, preference: null, boundary: null,
    linked: false, shared: false, updated: now,
    learning: true, interests: [], moments: [],
    warmth: 0, score: 0, measured: now, experiences: []
  }
}

export function recent(row, now) {
  const live = entries => (entries ?? []).filter(e => now - e.at < 3 * month)
  return {
    interests: live(row.interests), moments: live(row.moments),
    experiences: live(row.experiences).slice(-8)
  }
}

// New, retractable evidence occupies one of eight slots. The QQ source is
// indexed separately and never enters the profile, its public view or a prompt.
// Pre-upgrade welcome/stop entries have no slot and are already in warmth/score.
export function record(row, kind, now) {
  if (!row?.learning || row.boundary === 'stop' || now < row.updated ||
      !Number.isSafeInteger(now) || typeof kind !== 'string' || !Object.hasOwn(credits, kind)) return row
  const history = recent(row, now).experiences
  // Even the smallest credit reaches the daily cap in three turns. Rotate
  // those slots within the day so a long conversation preserves earlier days.
  const today = automatic(kind) ? history.filter(e => automatic(e.kind) &&
    Math.floor(e.at / day) === Math.floor(now / day)) : []
  const superseded = today.slice(0, -2)
  const entries = history.filter(e => !superseded.includes(e)).slice(-7)
  let slot = 0
  while (entries.some(e => e.slot === slot)) slot++
  return { ...row, updated: now, experiences: [...entries, { kind, at: now, slot }] }
}

export function localView(row, now) {
  const { interests, moments, experiences } = recent(row, now)
  const decay = weight(row.measured, now)
  let familiarity = row.warmth * decay
  let score = row.score * decay
  const daily = new Map()
  for (const e of experiences) {
    if (e.slot === undefined || !Object.hasOwn(credits, e.kind)) continue
    const factor = weight(e.at, now)
    if (e.kind === 'welcome') {
      familiarity += credits.welcome * factor
      if (!e.neutral) score = factor
      continue
    }
    // A burst on one UTC day cannot by itself create a warm impression.
    // Invitations sent by the bot, non-replies and silence earn no credit.
    const bucket = Math.floor(e.at / day)
    const used = daily.get(bucket) ?? 0
    const amount = Math.min(credits[e.kind], 0.25 - used)
    daily.set(bucket, used + amount)
    familiarity += amount * factor
    if (!e.neutral && score >= 0) score += amount * factor
  }
  return {
    name: aliasName(row.name)??row.name, preference: row.preference, boundary: row.boundary,
    ...(row.banter?{banter:row.banter}:{}),
    familiarity: Math.min(1, familiarity),
    impression: score > 0.25 ? 'warming' : score < -0.25 ? 'cautious' : 'neutral',
    interests, moments, experiences: experiences.map(({ kind, at }) => ({ kind, at }))
  }
}

export function observe(row, signal, now) {
  if (now < row.updated || row.boundary === 'stop' ||
      (signal !== 'welcome' && signal !== 'stop')) return row
  const { interests, moments, experiences } = recent(row, now)
  const stop = signal === 'stop'
  const keep = stop ? experiences.filter(e => e.slot === undefined) : experiences
  return {
    ...row, updated: now, measured: now,
    boundary: stop ? 'stop' : null,
    warmth: stop ? 0 : Math.min(1, row.warmth * weight(row.measured, now) + 0.25),
    score: stop ? -1 : 1,
    interests, moments,
    experiences: [...keep, { kind: signal, at: now }].slice(-8)
  }
}
