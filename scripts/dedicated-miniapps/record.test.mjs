import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { record } from './config.mjs'

test('发行输入与服务端无符号整数和 UTF-8 格式一致，不受版本号字符串影响', t => {
  const dir = mkdtempSync(join(tmpdir(), 'dmp-int-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'row.json')
  const parse = (garden, revision, prefix = '') => {
    writeFileSync(file, prefix + '{"kindergarten_id":' + garden + ',"revision":' + revision + ',"label":"v1.0:1.7e1"}')
    return record(file, ['kindergarten_id', 'revision', 'label'])
  }
  assert.deepEqual(parse('17', '1'), { kindergarten_id: 17, revision: 1, label: 'v1.0:1.7e1' })
  for (const text of ['17.0', '1.7e1', '17E+0', '-0', '9007199254740993']) {
    assert.throws(() => parse(text, '1'), text)
    assert.throws(() => parse('17', text), text)
  }
  assert.throws(() => parse('17', '1', '\uFEFF'))
})
