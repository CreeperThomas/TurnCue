import { DatabaseSync } from 'node:sqlite'
import { localView, recent } from './relation.mjs'

export function openStore(path) {
  const db = path instanceof DatabaseSync ? path : new DatabaseSync(path)
  db.exec(`
    PRAGMA secure_delete = ON;
    PRAGMA busy_timeout = 3000;
    CREATE TABLE IF NOT EXISTS profiles (
      origin TEXT NOT NULL, actor TEXT NOT NULL, state TEXT NOT NULL,
      PRIMARY KEY (actor, origin)
    ) STRICT;
  `)
  const get = db.prepare('SELECT state FROM profiles WHERE origin=? AND actor=?')
  const groups = db.prepare("SELECT origin,state FROM profiles WHERE actor=? AND origin GLOB 'G:*'")
  const save = db.prepare('INSERT OR REPLACE INTO profiles VALUES(?,?,?)')
  const remove = db.prepare('DELETE FROM profiles WHERE origin=? AND actor=?')
  const removeAll = db.prepare('DELETE FROM profiles WHERE actor=?')
  function read(origin, actor) {
    const result = get.get(origin, actor)
    return result ? JSON.parse(result.state) : null
  }
  // Member controls, source pointers and the profile must commit together.
  function transaction(fn) {
    if (db.isTransaction) return fn()
    db.exec('BEGIN IMMEDIATE')
    try {
      const result = fn()
      db.exec('COMMIT')
      return result
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }
  function change(origin, actor, now, fn) {
    transaction(() => {
      const stored = get.get(origin, actor)
      const before = stored ? JSON.parse(stored.state) : null
      const next = fn(before)
      if (next === null) remove.run(origin, actor)
      else if (next !== before || JSON.stringify(next) !== stored.state) {
        const updated = Math.max(now, next.updated)
        save.run(origin, actor, JSON.stringify({ ...next, updated, ...recent(next, updated) }))
      }
    })
  }
  function context(origin, actor, now) {
    if (!origin.startsWith('G:')) {
      const row = read(origin, actor)
      return row ? localView(row, now) : {}
    }
    const rows = new Map(groups.all(actor).map(r => [r.origin, JSON.parse(r.state)]))
    const here = rows.get(origin)
    if (!here) return {}
    const view = localView(here, now)
    if (!here.linked || !here.learning || here.boundary === 'stop') return view
    const choices = new Set()
    rows.delete(origin)
    for (const other of rows.values()) {
      if (!other.linked || !other.learning || other.boundary === 'stop') continue
      view.familiarity = Math.max(view.familiarity, localView(other, now).familiarity)
      if (here.shared && other.shared && other.preference) choices.add(other.preference)
    }
    if (choices.size === 1) view.preference ??= [...choices][0]
    return view
  }
  return {
    read, change, context, transaction,
    erase(actor) { removeAll.run(actor) },
    close() { db.close() }
  }
}
