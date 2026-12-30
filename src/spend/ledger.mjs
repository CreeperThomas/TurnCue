import { DatabaseSync } from 'node:sqlite'
import { createHash } from 'node:crypto'

export const monthlyLimit = 200_000_000
export function pressure({day,month,dayLimit}){
  const ratio=Math.max(day/dayLimit,month/(monthlyLimit/1e6))
  return ratio>=.9?90:ratio>=.8?80:0
}

// 避免 SQLite 类型转换或 UTF-8 替换字符让不同订单匹配同一行。
function validId(id) {
  return typeof id === 'string' && id.length > 0 && id.isWellFormed()
}

function validAmount(amount) {
  return Number.isSafeInteger(amount) && amount >= 0
}

// Bind a group once for the lifetime of the gateway. No chat field, task
// name or model can choose a different pool at reservation time.
export function ledger(path = ':memory:', now = Date.now, group = null) {
  const room = group === null ? null : createHash('sha256').update('qq-budget:').update(group).digest()
  const db = new DatabaseSync(path)
  db.exec(`
    PRAGMA busy_timeout = 3000;
    CREATE TABLE IF NOT EXISTS charge (
      id TEXT PRIMARY KEY, job TEXT, day TEXT NOT NULL,
      cap INTEGER NOT NULL, paid INTEGER
    ) STRICT;
    CREATE TABLE IF NOT EXISTS charge_scope (
      id TEXT PRIMARY KEY REFERENCES charge(id),
      room BLOB CHECK(room IS NULL OR length(room)=32)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS daily_budget (
      day TEXT PRIMARY KEY CHECK(length(day)=10 AND day=date(day,'+0 days') AND date(day) IS NOT NULL),
      cap INTEGER NOT NULL CHECK(cap BETWEEN 10000000 AND 100000000)
    ) STRICT;
  `)
  const sum = where => db.prepare(
    'SELECT COALESCE(SUM(COALESCE(paid, cap)), 0) AS n FROM charge WHERE ' + where
  )
  const taskSum = sum('job = ?')
  const daySum = sum('day = ?')
  // Only a local operator can set a UTC day's absolute cap. No chat/API
  // command can write it. Never offset charges or release outstanding holds.
  const override = db.prepare('SELECT cap FROM daily_budget WHERE day = ?')
  const dayLimit = day => override.get(day)?.cap ?? 15_000_000
  const monthSum = sum('substr(day, 1, 7) = ?')
  // Preserve the original charge schema. No scope row means a legacy
  // charge whose source is unknown. A NULL room is a known non-group hold.
  const groups = db.prepare(`
    SELECT
      COALESCE(SUM(COALESCE(paid, cap)) FILTER (WHERE s.id IS NULL), 0) AS legacy,
      COALESCE(SUM(COALESCE(paid, cap)) FILTER (WHERE s.room IS NOT NULL), 0) AS pooled,
      COALESCE(SUM(COALESCE(paid, cap)) FILTER (WHERE s.room = ?), 0) AS single
    FROM charge c LEFT JOIN charge_scope s ON c.id = s.id WHERE c.day = ?
  `)
  const reserve = db.prepare('INSERT INTO charge (id, job, day, cap) VALUES (?, ?, ?, ?)')
  const stamp = db.prepare('INSERT INTO charge_scope (id, room) VALUES (?, ?)')
  const pay = db.prepare('UPDATE charge SET paid = ? WHERE id = ? AND paid IS NULL AND cap >= ?')

  return {
    usage() {
      const day = new Date(now()).toISOString().slice(0, 10)
      return {day:daySum.get(day).n/1e6,month:monthSum.get(day.slice(0, 7)).n/1e6,dayLimit:dayLimit(day)/1e6}
    },
    hold(id, task, max) {
      if (!validId(id) || (task !== null && !validId(task)) || !validAmount(max)) {
        throw Error('quote')
      }
      db.exec('BEGIN IMMEDIATE')
      try {
        const day = new Date(now()).toISOString().slice(0, 10)
        if (task !== null && taskSum.get(task).n + max > 5_000_000) throw Error('task')
        const today = daySum.get(day).n, limit = dayLimit(day)
        if (today + max > limit) throw Error('day')
        const month = monthSum.get(day.slice(0, 7)).n
        if (month + max > monthlyLimit) throw Error('month')
        if (room !== null) {
          const {legacy, pooled, single} = groups.get(room, day)
          // Split today's usable allowance after pre-upgrade charges. The
          // same day's new private spend already counts in the total limits.
          const available = Math.min(limit, monthlyLimit - month + today) - legacy
          if ((pooled + max) * 5 > available * 3 || (single + max) * 2 > available) {
            throw Error('group')
          }
        }
        if (reserve.run(id, task, day, max).changes !== 1 || stamp.run(id, room).changes !== 1) {
          throw Error('quote')
        }
        db.exec('COMMIT')
      } catch (error) {
        if (db.isTransaction) db.exec('ROLLBACK')
        throw error
      }
    },
    settle(id, actual) {
      if (!validId(id) || !validAmount(actual) || pay.run(actual, id, actual).changes !== 1) {
        throw Error('settlement')
      }
    },
    close() { db.close() }
  }
}
