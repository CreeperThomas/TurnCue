import test from 'node:test'
import assert from 'node:assert/strict'
import { build } from '../../src/studio/build.mjs'
import { check } from '../../src/studio/check.mjs'

for (const kind of ['game', 'page']) {
  test(kind + ' self-checks every theme and palette using the exact offline script', () => {
    for (const theme of ['moon', 'rain']) {
      for (const color of ['blue', 'plum']) {
        const choice = Object.freeze({ kind, theme, color })
        const files = check(choice)
        assert.ok(Object.isFrozen(files))
        assert.deepEqual(files, build(choice))
      }
    }
  })
}

test('the checker accepts choices only, never script or HTML from a caller', () => {
  const choice = { kind: 'game', theme: 'rain', color: 'blue' }
  const payload = 'throw new Error("caller code")'
  for (const input of [
    { ...choice, script: payload },
    { ...choice, html: '<script>' + payload + '</script>' },
    { ...choice, kind: payload },
    build(choice),
    { ...choice, get color() { throw Error('caller code') } }
  ]) assert.throws(() => check(input), /choice/)
})
