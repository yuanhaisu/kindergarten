import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  copyFileSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, realpathSync,
  rmSync, symlinkSync, unlinkSync, writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'

// Exercise the actual CLI in a disposable tree, never the operator's _verify.
function sandbox(t) {
  const base = realpathSync(tmpdir())
  const root = mkdtempSync(join(base, 'demo-story-test-'))
  t.after(() => {
    assert.equal(dirname(realpathSync(root)), base)
    assert.match(basename(root), /^demo-story-test-/)
    rmSync(root, { recursive: true, force: true })
  })
  const script = join(root, 'deploy', 'demo', 'story-kit.mjs')
  mkdirSync(dirname(script), { recursive: true })
  copyFileSync(new URL('./story-kit.mjs', import.meta.url), script)
  const kits = join(root, '_verify', 'story-kits')
  const file = (name, school = 'sprout') => join(kits, school, name)
  function run(status, ...args) {
    const result = spawnSync(process.execPath, [script, ...args], {
      cwd: base, encoding: 'utf8', windowsHide: true, timeout: 15000
    })
    assert.ifError(result.error)
    assert.equal(result.status, status, args.join(' ') + '\n' + result.stderr + result.stdout)
    return result.stdout + result.stderr
  }
  const read = name => readFileSync(file(name), 'utf8')
  const save = kit => writeFileSync(file('draft.json'), JSON.stringify(kit))
  return { root, kits, file, run, read, save }
}

test('创建、检查、分角色排练，修改受控选卡并保留旧版', t => {
  const { run, read, save } = sandbox(t)
  assert.match(run(0, 'init', 'sprout'), /还差一个转弯/)
  const initial = read('draft.json')
  assert.doesNotMatch(initial, /桃园|taoyuan|https?:|\.png|\.jpg|appid|password|\d{11}/i)
  assert.match(run(1, 'init', 'sprout'), /已存在/)
  assert.equal(read('draft.json'), initial)
  assert.match(run(0, 'check', 'sprout'), /班级 3，教师 3，幼儿 4，监护人 4，来源 3，事件 3，合影脚本 1，缺项 0/)
  run(0, 'guide', 'sprout')
  const first = read('guide-v1.md')
  for (const part of ['内部试讲', '不登录', '## 3 分钟', '## 10 分钟', '## 30 分钟',
    '班级观察', '家庭邀请', '家庭发现', '教师回应', '下一次观察', '合影只作内部讨论',
    '书脊上的月亮', '小兔借座', '影子走了几步', 'sprout-K02、sprout-K03']) assert.ok(first.includes(part), part)
  const changed = JSON.parse(initial)
  changed.sources[0].card = '还差一个转弯'
  changed.sources[1].card = '给袜子找朋友'
  changed.sources[2].card = '听得懂的说明书'
  save(changed)
  assert.match(run(1, 'guide', 'sprout'), /递增 version/)
  changed.version++
  save(changed)
  run(0, 'guide', 'sprout')
  assert.equal(read('guide-v1.md'), first)
  const second = read('guide-v2.md')
  for (const { card } of changed.sources) assert.ok(second.includes(card), card)
  assert.doesNotMatch(second, /书脊上的月亮/)
})

test('最小试讲仅需一班一师一户一事，重复字段不能隐藏额外资料', t => {
  const { run, read, save, file } = sandbox(t)
  run(0, 'init', 'sprout')
  const kit = JSON.parse(read('draft.json'))
  for (const key of ['classes', 'families', 'sources', 'events']) kit[key] = kit[key].slice(0, 1)
  save(kit)
  assert.match(run(0, 'guide', 'sprout'), /班级 1，教师 1，幼儿 1，监护人 1，来源 1，事件 1，合影脚本 0/)
  assert.doesNotMatch(read('guide-v1.md'), /sprout-K02/)
  const shadowed = read('draft.json').replace('"card":', '"card":"private","card":')
  writeFileSync(file('draft.json'), shadowed)
  const error = run(1, 'check', 'sprout')
  assert.match(error, /重复字段/)
  assert.doesNotMatch(error, /private/)
})

test('拒绝跨园、错班、错误监护人、漏选、非模板资料及未使用的关系', t => {
  const { run, read, save, file } = sandbox(t)
  run(0, 'init', 'sprout')
  run(0, 'init', 'fern')
  const initial = read('draft.json')
  writeFileSync(file('draft.json', 'fern'), initial)
  assert.match(run(1, 'check', 'fern'), /归属不符/)
  for (const [change, expected] of [
    [d => { d.classes[0].teacher = 'fern-T01' }, /本园 T/],
    [d => { d.events[0].key = 'sprout-E1' }, /本园 E/],
    [d => { d.classes[0].teacher = 'sprout-T02' }, /编号重复/],
    [d => { d.events[0].source = 'fern-S01' }, /本园故事来源/],
    [d => { d.events[0].teacher = 'sprout-T02' }, /教师不属于/],
    [d => { d.events[1].guardian = 'sprout-P03' }, /监护人不匹配/],
    [d => { d.events[1].recipients.pop() }, /出镜和接收/],
    [d => { d.events[1].cast.push('sprout-K02') }, /出镜和接收/],
    [d => { d.events[1].cast[1] = d.events[1].recipients[1] = 'sprout-K01' }, /出镜和接收/],
    [d => { d.sources[0].card = '小兔借座' }, /年龄/],
    [d => { d.sources[0].origin = 'https://private.invalid' }, /原创虚构卡/],
    [d => { d.sources[0].card = 'private' }, /原创虚构卡/],
    [d => { d.classes[0].dbId = 123 }, /非模板/],
    [d => { d.families[0].phone = 'private' }, /非模板/],
    [d => { delete d.events[0].source }, /缺少 source/],
    [d => { d.events.pop() }, /尚未安排事件.*\n.*尚未参与事件.*\n.*尚未引用/],
    [d => { d.version = '../private' }, /version/]
  ]) {
    const data = JSON.parse(initial)
    change(data)
    save(data)
    const error = run(1, 'guide', 'sprout')
    assert.match(error, expected)
    assert.doesNotMatch(error, /private/)
  }
  assert.equal(existsSync(file('guide-v1.md')), false)
})

test('限制本地目录及文件类型，损坏草稿不回显原文', t => {
  const { root, kits, run, file } = sandbox(t)
  for (const code of ['../outside', '..\\other', 'aux', 'ABC', 'sprout:other', 'aa\n']) {
    assert.match(run(1, 'init', code), /用法/)
  }
  assert.equal(existsSync(kits), false)
  run(0, 'init', 'sprout')
  const outside = join(root, 'outside')
  mkdirSync(outside)
  const link = join(kits, 'fern')
  symlinkSync(outside, link, 'junction')
  try {
    assert.match(run(1, 'check', 'fern'), /拒绝目录链接/)
  } finally {
    unlinkSync(link)
  }
  const draft = file('draft.json')
  const alias = join(outside, 'alias.json')
  linkSync(draft, alias)
  assert.match(run(1, 'check', 'sprout'), /独立 JSON/)
  unlinkSync(alias)
  writeFileSync(draft, 'private invalid JSON')
  assert.doesNotMatch(run(1, 'check', 'sprout'), /private/)
  writeFileSync(draft, ' '.repeat(128 * 1024 + 1))
  assert.match(run(1, 'check', 'sprout'), /128 KiB/)
})
