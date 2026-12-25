import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { compare, inventory } from './benchmark.mjs'

test('detect equal-length edits and swaps without normalizing application content', t => {
  const dir = mkdtempSync(join(tmpdir(), 'mt-size-'))
  t.after(() => rmSync(dir, { recursive: true }))
  const put = (name, data) => writeFileSync(join(dir, name), data)
  const header = '// Generated on Wed, 16 Dec 2026 06:03:44 GMT'
  mkdirSync(join(dir, 'static'))
  put('app.wxss', header)
  put('app.js', header)
  put('static/a.png', 'A')
  const before = inventory(dir)
  assert.deepEqual(compare(before, inventory(dir)).changes, [])
  put('app.wxss', header.replace('44', '45'))
  put('app.js', header.replace('44', '45'))
  put('static/a.png', 'B')
  const result = compare(before, inventory(dir))
  assert.equal(result.delta.total, 0)
  assert.deepEqual(result.changes.map(f => f.normalizedChange), [true, false, true])
  put('app.wxss', header + '\n.red{}')
  assert.equal(compare(before, inventory(dir)).delta.wxss, 7)
})

test('a path change with unchanged total size still counts as drift', () => {
  const f = { type: 'assets', bytes: 12, raw: 'a', normalized: 'a' }
  const { changes, delta } = compare({ old: f }, { next: f })
  assert.deepEqual(delta, { total: 0, assets: 0 })
  assert.deepEqual(changes.map(c => c.bytes), [12, -12])
  assert.ok(changes.every(c => c.normalizedChange))
})
