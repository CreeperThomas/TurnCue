import assert from 'node:assert/strict'
import { runInNewContext } from 'node:vm'
import { build } from './build.mjs'

// A tiny DOM for the two fixed templates. Discover controls in the HTML so a
// missing button or a broken selector fails the check before any file is saved.
function controls(html) {
  const document = {}
  function element() {
    return {
      disabled: false,
      attributes: new Map(),
      setAttribute(key, value) { this.attributes.set(key, value) },
      focus() { if (!this.disabled) document.activeElement = this },
      click() { if (!this.disabled) this.onclick() },
      key(key) {
        let handled = false
        this.onkeydown({ key, preventDefault() { handled = true } })
        assert.ok(handled)
      }
    }
  }
  const byId = new Map()
  for (const [, id] of html.matchAll(/<[^>]+\sid="([\w-]+)"/g)) {
    assert.ok(!byId.has('#' + id))
    byId.set('#' + id, element())
  }
  const grid = html.match(/<div id="lamps"[^>]*>([\s\S]*?)<\/div>/)?.[1] ?? ''
  const cells = Array.from(grid.matchAll(/<button data-cell\b[^>]*>/g), element)
  document.querySelector = selector => byId.get(selector) ?? null
  document.querySelectorAll = selector => selector === '#lamps button' ? cells : []
  return document
}

function checkLights(document, status, action, moon) {
  const cells = document.querySelectorAll('#lamps button')
  const undo = document.querySelector('#undo')
  assert.equal(cells.length, 9)
  const lit = () => cells.flatMap((cell, i) => {
    const state = cell.attributes.get('aria-pressed')
    assert.ok(state === 'true' || state === 'false')
    return state === 'true' ? [i] : []
  })
  const initial = moon ? [0, 4, 8] : [2, 4, 6]
  function ready() {
    assert.deepEqual(lit(), initial)
    assert.equal(status.textContent, '已走0步')
    assert.ok(undo.disabled && cells.every(cell => !cell.disabled))
  }
  ready()
  for (const [from, key, to] of [[0, 'ArrowLeft', 0], [2, 'ArrowRight', 2],
    [0, 'ArrowDown', 3], [3, 'ArrowRight', 4], [4, 'ArrowUp', 1], [1, 'ArrowLeft', 0]]) {
    cells[from].focus()
    cells[from].key(key)
    assert.equal(document.activeElement, cells[to])
  }

  // Explicit neighborhoods, independent of the generator's distance formula.
  const neighbors = [
    [0, 1, 3], [0, 1, 2, 4], [1, 2, 5],
    [0, 3, 4, 6], [1, 3, 4, 5, 7], [2, 4, 5, 8],
    [3, 6, 7], [4, 6, 7, 8], [5, 7, 8]
  ]
  for (const [i, cell] of cells.entries()) {
    cell.click()
    assert.equal(status.textContent, '已走1步')
    const after = lit()
    const changed = cells.map((_, j) => j).filter(j => initial.includes(j) !== after.includes(j))
    assert.deepEqual(changed, neighbors[i])
    undo.click()
    ready()
  }
  for (const i of initial) cells[i].click()
  assert.equal(status.textContent, '全灭！3步')
  assert.deepEqual(lit(), [])
  assert.ok(cells.every(cell => cell.disabled))
  assert.equal(document.activeElement, action)
  action.click()
  ready()
}

function checkNote(document, status, action) {
  const folio = document.querySelector('#folio')
  const first = status.textContent
  assert.ok(first?.trim())
  assert.equal(folio.textContent, '01 / 02')
  action.click()
  const second = status.textContent
  assert.ok(second?.trim())
  assert.notEqual(second, first)
  assert.equal(folio.textContent, '02 / 02')
  action.click()
  assert.equal(status.textContent, first)
  action.key('ArrowRight')
  assert.equal(status.textContent, second)
  action.key('ArrowLeft')
  assert.equal(status.textContent, first)
}

export function check(choice) {
  const files = build(choice)
  const scripts = [...files.html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)]
  assert.deepEqual(scripts.map(match => match[0]), ['<script>' + files.script + '</script>'])
  const document = controls(files.html)
  // vm supplies browser globals for our own templates. It is not an isolation
  // boundary. Never accept an HTML string or script from the caller here.
  runInNewContext(files.script, { document }, {
    timeout: 500, contextCodeGeneration: { strings: false, wasm: false }
  })
  const status = document.querySelector('#status')
  const action = document.querySelector('#action')
  if (document.querySelector('#lamps')) checkLights(document, status, action, files.html.includes('<title>月夜熄灯</title>'))
  else checkNote(document, status, action)
  return files
}

export { check as checked }
