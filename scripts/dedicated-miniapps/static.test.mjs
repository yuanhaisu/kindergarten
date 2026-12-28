import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import * as compiler from './compile.mjs'
import { roles, root } from './config.mjs'

const git = args => execFileSync('git', args, { cwd: root })
const commit = git(['rev-parse', 'HEAD']).toString().trim()
const source = compiler.staticSources(commit)
const logo = Buffer.from('synthetic approved brand')
const brand = 'static/dedicated/logo.png'

function staging(t) {
  const dir = mkdtempSync(join(tmpdir(), 'static-test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('专属双端按固定提交补齐漏复制的图标、样式、图片和本园标志，并列出缺项', t => {
  for (const role of roles) {
    const dir = staging(t)
    const icon = role === 'parent' ? 'static/icons/dna/icon-check.svg' : 'static/icons/dna/nav-home.svg'
    const missing = [icon, 'static/fonts/remixicon.css', 'static/icons/album.png', brand].sort()
    const tracked = git(['ls-tree', '-r', '--name-only', commit, '--', role + '/src/static/'])
      .toString().trim().split('\n').map(name => name.slice((role + '/src/').length))
    assert.deepEqual([...source[role].keys()].sort(), tracked.sort())
    for (const [name, bytes] of source[role]) {
      if (missing.includes(name)) continue
      mkdirSync(join(dir, name, '..'), { recursive: true })
      writeFileSync(join(dir, name), bytes)
    }
    assert.deepEqual(compiler.completeStatic(dir, source[role], logo).sort(), missing)
    assert.deepEqual(compiler.completeStatic(dir, source[role], logo), [])
    for (const [name, bytes] of source[role]) assert.deepEqual(readFileSync(join(dir, name)), bytes)
    assert.deepEqual(readFileSync(join(dir, icon)), git(['show', commit + ':' + role + '/src/' + icon]))
    assert.deepEqual(readFileSync(join(dir, brand)), logo)
  }
})

test('静态文件已存在但字节冲突时停止，禁止覆盖编译输出或沿目录链接补写', t => {
  const dir = staging(t)
  const other = staging(t)
  const file = join(dir, 'static/icons/dna/icon-check.svg')
  mkdirSync(join(dir, 'static/icons/dna'), { recursive: true })
  writeFileSync(file, 'conflict')
  assert.throws(() => compiler.completeStatic(dir, source.parent, logo), /受控输入/)
  assert.equal(readFileSync(file, 'utf8'), 'conflict')
  const linked = staging(t)
  symlinkSync(other, join(linked, 'static'), process.platform === 'win32' ? 'junction' : 'dir')
  assert.throws(() => compiler.completeStatic(linked, source.teacher, logo), /链接/)
  assert.deepEqual(readdirSync(other), [])
  assert.throws(() => compiler.completeStatic(dir, new Map([['static/../outside.svg', logo]]), logo), /路径/)
})

test('历史提交不存在时拒绝复验，禁止从当前工作区猜测静态清单', () => {
  assert.throws(() => compiler.staticSources('0'.repeat(40)), /原始提交/)
  assert.throws(() => compiler.staticSources('HEAD'), /来源提交/)
})
