import { randomBytes } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'

const cooldown = 7 * 86400_000
const hold = 120_000
const validKey = key => typeof key === 'string' && key.length <= 64 &&
  /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(key) && !/\d{5}/.test(key)
const validTime = now => Number.isSafeInteger(now) && now >= 0
const validTicket = ticket => typeof ticket === 'string' && /^[0-9a-f]{32}$/.test(ticket)

// A line has one clock across both QQ adapters. No conversation or sender
// identity is needed. Use elapsed time so a clock rollback stays blocked.
export function openLineHistory(path = ':memory:') {
  const db = new DatabaseSync(path)
  try {
    db.exec(`
      PRAGMA busy_timeout = 1500;
      PRAGMA secure_delete = ON;
      CREATE TABLE IF NOT EXISTS line_history (
        key TEXT PRIMARY KEY, sent_at INTEGER, held_at INTEGER, ticket TEXT,
        CHECK ((held_at IS NULL) = (ticket IS NULL))
      ) STRICT;
    `)
    const available = `(sent_at IS NULL OR ? - sent_at >= ${cooldown})
      AND (held_at IS NULL OR ? - held_at >= ${hold})`
    const check = db.prepare(`SELECT 1 FROM line_history WHERE key=? AND NOT (${available})`)
    // allowed() is advisory. This single conditional write is the only
    // operation that can win the reservation, even across two processes.
    const claim = db.prepare(`INSERT INTO line_history(key,held_at,ticket) VALUES (?,?,?)
      ON CONFLICT(key) DO UPDATE SET held_at=excluded.held_at,ticket=excluded.ticket
      WHERE ${available}`)
    const sent = db.prepare(`UPDATE line_history SET sent_at=max(held_at,?),held_at=NULL,ticket=NULL
      WHERE key=? AND ticket=? AND ? - held_at < ${hold}`)
    const drop = db.prepare('UPDATE line_history SET held_at=NULL,ticket=NULL WHERE key=? AND ticket=?')
    return {
      allowed(key, now) {
        return db.isOpen && validKey(key) && validTime(now) && !check.get(key, now, now)
      },
      reserve(key, now) {
        if (!db.isOpen || !validKey(key) || !validTime(now)) return null
        const ticket = randomBytes(16).toString('hex')
        return claim.run(key, now, ticket, now, now).changes === 1 ? ticket : null
      },
      confirm(key, ticket, now) {
        return db.isOpen && validKey(key) && validTicket(ticket) && validTime(now) &&
          sent.run(now, key, ticket, now).changes === 1
      },
      release(key, ticket) {
        return db.isOpen && validKey(key) && validTicket(ticket) && drop.run(key, ticket).changes === 1
      },
      close() { if (db.isOpen) db.close() }
    }
  } catch (error) {
    db.close()
    throw error
  }
}
