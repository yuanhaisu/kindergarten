import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { affected, fingerprint, sha, verify } from './evidence.mjs'

// Local PNG stand-ins only. The reference hashes are pinned outside the trial manifest.
const pins = [
  ['classic', '01-home', 'ClassicHome', 'muted/icon-home.png', '213e1e9f7e8168a0ba704b709d520e61b80105b0c49e103cab06e47a3ff08b5a'],
  ['forest', '01-home', 'ForestHome', 'pine/icon-home.png', '33aeb64f76124ab952df210261444ab87eaa1c3fde685ced818978e9fe889c90'],
  ['classic', '11-growth', 'GrowthFeed', 'muted/icon-growth.png', 'c4768c53ccaa47cb2abf893d4e50891b47137b72126d8f5cf8a1f799c4ec9cbb'],
  ['forest', '11-growth', 'GrowthTimeline', 'pine/icon-growth.png', '4746483a2cc3b147c8b73455ff533dd24f6ed7165a0833cc5c1d64ee54497112']
]
const images = new Map(pins.map(([, , , path]) => [
  path, readFileSync(new URL('../../parent/src/static/icons/dna/' + path, import.meta.url))
]))
const inputs = Object.fromEntries(pins.map(([kit, , , path]) => [kit + '/' + path, images.get(path)]))
inputs['shared/tokens.json'] = readFileSync(new URL('../../shared-design-tokens/tokens.json', import.meta.url))
const baseline = fingerprint(inputs)
const expected = pins.map(([kit, page, component, capture, image]) => ({
  surface: 'parent', build: baseline.build, page, state: 'ready', capture, image,
  requested: kit, effective: kit, version: '1', revision: 12, fallback: false, component,
  profile: sha(kit + '@1/test/12'), assets: baseline[kit]
}))
const trial = () => ({ build: baseline.build, targets: structuredClone(expected) })
const check = (doc, files = images) => verify(doc, expected, files, baseline.build)

test('TC-MT-0009 同名页面按套件独立核验，回退须明确预期', () => {
  check(trial())
  const target = { ...expected[0], requested: 'forest', fallback: true, state: 'offline' }
  const doc = { build: baseline.build, targets: [structuredClone(target)] }
  verify(doc, [target], images, baseline.build)
  doc.targets[0].component = 'ForestHome'
  assert.throws(() => verify(doc, [target], images, baseline.build), /capture mismatch/)
})

test('TC-MT-0009 交换图像并重算清单仍失败', () => {
  const doc = trial()
  const [a,b] = doc.targets
  const swapped = new Map(images)
  swapped.set(a.capture, images.get(b.capture))
  swapped.set(b.capture, images.get(a.capture))
  assert.throws(() => check(doc, swapped), /image mismatch/)
  for (const row of [a,b]) row.image = sha(swapped.get(row.capture))
  assert.throws(() => check(doc, swapped), /capture mismatch/)
})

test('TC-MT-0009 空、漏、重复、错配及意外回退均拒绝', () => {
  for (const targets of [[], expected.slice(1), [...expected, expected[0]]]) {
    assert.throws(() => check({ ...trial(), targets }), /missing|duplicate/)
  }
  for (const patch of [
    { effective: 'forest', fallback: true }, { state: 'empty' }, { component: 'ForestHome' },
    { revision: 13 }, { version: '2' }, { profile: sha('other') }, { assets: sha('other') },
    { build: sha('other') }, { capture: expected[1].capture }
  ]) {
    const doc = trial()
    Object.assign(doc.targets[0], patch)
    assert.throws(() => check(doc), /mismatch|unknown/)
  }
})

test('TC-MT-0010 依赖编辑、新增、删除和重命名均阻止构建复用，并列出影响范围', () => {
  const path = 'forest/pine/icon-home.png'
  const removed = { ...inputs }
  delete removed[path]
  for (const [files, kits] of [
    [{ ...inputs, [path]: 'changed' }, ['forest']],
    [{ ...inputs, 'classic/new': 'new' }, ['classic']],
    [removed, ['forest']],
    [{ ...removed, 'forest/new': inputs[path] }, ['forest']],
    [{ ...inputs, 'shared/tokens.json': 'new' }, ['classic', 'forest']]
  ]) {
    const current = fingerprint(files)
    assert.deepEqual(affected(baseline, current), kits)
    assert.throws(() => verify(trial(), expected, images, current.build), /stale build/)
  }
})

test('TC-MT-0009 参考记录自身缺字段、错误组件或重复捕获也拒绝', () => {
  const reject = targets => assert.throws(() =>
    verify({ build: baseline.build, targets }, targets, images, baseline.build))
  for (const key of Object.keys(expected[0])) {
    const row = { ...expected[0] }
    delete row[key]
    reject([row])
  }
  reject([{ ...expected[1], component: 'ClassicHome' }])
  reject([expected[0], { ...expected[1], capture: expected[0].capture, image: expected[0].image }])
})
