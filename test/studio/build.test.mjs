import test from 'node:test'
import assert from 'node:assert/strict'
import { build } from '../../src/studio/build.mjs'

const valid = { kind: 'game', theme: 'moon', color: 'blue' }

test('eight distinct, deterministic single-file works are ready for offline use', () => {
  const works = new Set()
  for (const [kind, genre] of [['game', '熄灯'], ['page', '短笺']]) {
    for (const [theme, scene] of [['moon', '月夜'], ['rain', '雨巷']]) {
      for (const color of ['blue', 'plum']) {
        const files = build({ kind, theme, color })
        const { html, script } = files
        works.add(html)
        assert.ok(Object.isFrozen(files))
        assert.deepEqual(files, build({ theme, color, kind }))
        assert.match(html, /^<!doctype html>\s*<html lang="zh-CN">/i)
        assert.match(html, /<meta charset="utf-8">/i)
        assert.match(html, /<meta name="viewport" content="width=device-width/)
        assert.ok(html.includes('<title>' + scene + genre + '</title>'))
        assert.match(html, /aria-live="polite"/)
        assert.match(html, /:focus-visible/)
        assert.match(html, /prefers-reduced-motion/)
        assert.equal(html.match(/<button data-cell\b/g)?.length ?? 0, kind === 'game' ? 9 : 0)
        assert.doesNotMatch(html, /https?:|\bsrc=|\bhref=|@import|fetch\(|XMLHttpRequest|eval\(/i)
        assert.ok(script.length > 0)
        assert.deepEqual([...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)].map(m => m[1]), [script])
      }
    }
  }
  assert.equal(works.size, 8)
})

test('only three own, enumerated string choices are accepted, without running getters', () => {
  let read = false
  const getter = { ...valid, get kind() { read = true; return 'game' } }
  for (const input of [
    undefined, null, false, 'game', [], Object.assign([], valid), Object.create(valid),
    { kind: 'game', color: 'blue' }, { ...valid, kind: ['game'] },
    { ...valid, color: '</style><script>attack()</script>' }, { ...valid, theme: 'constructor' },
    { ...valid, kind: 'page ' }, { ...valid, prompt: '自由输入' }, { ...valid, [Symbol()]: 1 },
    Object.defineProperty({ ...valid }, 'html', { value: '<script>' }),
    Object.defineProperty({ ...valid }, 'theme', { enumerable: false }), getter
  ]) assert.throws(() => build(input), /choice/)
  assert.equal(read, false)
})
