import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { application, hash, inspectBrand, roles } from './config.mjs'
import { inspectPackage } from './artifact.mjs'
import { verify } from './store.mjs'
import { checkRollback } from './rollback.mjs'
import { checkPublication, checkUpgrade } from './issuance.mjs'
import { staticSources } from './compile.mjs'

const source_commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: import.meta.dirname, encoding: 'utf8' }).trim()
const assets = staticSources(source_commit)

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAIAAAD8GO2jAAAAKklEQVR4nGMQN1KgKWIYtWDUglELRi0YtWDUglELRi0YtWDUglELhooFAL1OpBDFyRWCAAAAAElFTkSuQmCC', 'base64')
const brand = { kindergarten_id: 17, environment: 'staging', teacher_app_id: 'wx0000000000000011',
  parent_app_id: 'wx0000000000000012', teacher_name: '甲园老师', parent_name: '甲园家长',
  brand_version: 'a1', theme_version: 'default-v1', color: '#173220' }
function testBrand(garden) {
  if (garden === 17) return brand
  assert.equal(garden, 18)
  return { ...brand, kindergarten_id: 18, teacher_app_id: 'wx0000000000000021',
    parent_app_id: 'wx0000000000000022', teacher_name: '乙园老师', parent_name: '乙园家长' }
}
const put = (file, value) => writeFileSync(file, JSON.stringify(value))
const read = file => JSON.parse(readFileSync(file, 'utf8'))
const at = '2025-02-10T12:30:00Z'

// 只构造本地目录与公开清单。正向对照必须能通过实际 verify 和双端证据检查。
function archive(options, teacher, parent, revision) {
  const { theme_version, color, ...identity } = testBrand(options.garden)
  const { logo_sha256, brand_sha256 } = inspectBrand(options)
  const pair = { ...identity, revision, teacher_version: teacher, parent_version: parent, brand_sha256 }
  put(join(options.registry, `staging-${options.garden}.pair.json`), pair)
  const row = { ...pair, theme_version, color, logo_sha256, source_commit, node_version: process.version }
  const dir = join(options.store, `staging-${options.garden}-` + hash(JSON.stringify([teacher, parent])))
  for (const role of roles) {
    const app = application(row, role, color)
    const root = join(dir, role)
    const write = (name, data) => {
      mkdirSync(join(root, name, '..'), { recursive: true })
      writeFileSync(join(root, name), data)
    }
    const pages = ['pages/index/index', 'pages/auth/login', 'pages/profile/index', 'pages/tasks/detail']
    if (role === 'teacher') pages.push('pages/tasks/create', 'pages/more/index')
    for (const page of pages) {
      write(page + '.js', 'Page({})')
      write(page + '.wxml', '<view/>')
    }
    write('app.js', 'App({})')
    write('pages/auth/login.json', JSON.stringify({ navigationBarTitleText: role === 'teacher' ? '老师登录' : '家长登录' }))
    write('app.json', JSON.stringify({ pages, window: { navigationBarTitleText: role === 'teacher' ? '老师端' : '家长端' },
      navigateToMiniProgramAppIdList: role === 'teacher' ? [app.peer_app_id] : [] }))
    write('project.config.json', JSON.stringify({ projectname: app.name, appid: app.app_id, setting: { urlCheck: true } }))
    write('dedicated.js', 'const app=Object.freeze(' + JSON.stringify(app) + ')')
    write('config/env.js', JSON.stringify(['https://test-api.nurtureplanet.cn/api/v1',
      'https://test-api.nurtureplanet.cn/api/v1/common/upload', 'https://test-www.nurtureplanet.cn', app.app_id, app.release_version]))
    write('static/dedicated/logo.png', png)
    for (const [file, bytes] of assets[role]) write(file, bytes)
    row[role + '_build_sha256'] = inspectPackage(root, app, logo_sha256, assets[role])
  }
  put(join(dir, 'candidate.json'), row)
  return verify({ ...options, teacher, parent, fingerprint: hash(JSON.stringify(row)) })
}

function fixture(t, garden = 17) {
  const current = testBrand(garden)
  const registry = mkdtempSync(join(tmpdir(), 'issuance-test-'))
  t.after(() => rmSync(registry, { recursive: true, force: true }))
  const options = { registry, store: join(registry, 'archive'), evidence: join(registry, 'synthetic'),
    environment: 'staging', garden, teacher: '1.1', parent: '2.1' }
  mkdirSync(options.store)
  mkdirSync(options.evidence)
  put(join(registry, `staging-${garden}.brand.json`), current)
  writeFileSync(join(registry, `staging-${garden}.png`), png)
  const before = archive(options, '1.0', '2.0', 1)
  const after = archive(options, '1.1', '2.1', 2)
  return syntheticEvidence(options, before, after)
}

test('交换对照 · 乙园可作为升级目标，甲园记录和跨园版本不得替代', t => {
  const { options, before, after } = fixture(t, 18)
  assert.equal(checkPublication({ ...options, fingerprint: after.candidate_sha256 }).kindergarten_id, 18)
  assert.equal(existsSync(join(options.registry, 'staging-17.live.json')), false)
  assert.equal(existsSync(join(options.registry, 'staging-18.live.json')), true)
  assert.throws(() => syntheticEvidence(options, { ...before, kindergarten_id: 17 }, after))
  assert.throws(() => syntheticEvidence(options, before, { ...after, parent_app_id: brand.parent_app_id }))
  assert.throws(() => syntheticEvidence({ ...options, garden: 17 }, before, after))
  assert.throws(() => fixture(t, 19))
})

function syntheticEvidence(options, before, after) {
  const { registry } = options
  const expected = testBrand(options.garden)
  const liveFile = join(registry, `staging-${options.garden}.live.json`)
  const { kindergarten_id, environment, teacher_app_id, parent_app_id, brand_version, brand_sha256 } = after
  assert.equal(environment, 'staging')
  for (const row of [before, after]) {
    for (const key of ['kindergarten_id', 'teacher_app_id', 'parent_app_id', 'environment']) {
      assert.equal(row[key], expected[key])
    }
  }
  assert.equal(before.brand_sha256, brand_sha256)
  const live = { kindergarten_id, environment, teacher_app_id, parent_app_id, revision: after.revision + 6 }
  const evidence = name => join(options.evidence, name + '.json')
  put(evidence(`brand-${kindergarten_id}-` + brand_version), { kindergarten_id, environment, teacher_app_id, parent_app_id, brand_version, brand_sha256 })
  for (const role of roles) {
    live[role + '_version'] = after[role + '_version']
    live[role + '_build_sha256'] = after[role + '_build_sha256']
    live[role + '_rollback_version'] = before[role + '_version']
    for (const row of [before, after]) {
      const { logo, color, ...app } = application(row, role, row.color)
      put(evidence(app.app_id + '.' + app.release_version), { ...app, build_sha256: row[role + '_build_sha256'],
        review_ref: 'synthetic-only', published_at: at })
    }
  }
  put(liveFile, live)
  for (const t of [before, after]) for (const p of [before, after]) {
    const teacher_build_sha256 = t.teacher_build_sha256
    const parent_build_sha256 = p.parent_build_sha256
    put(evidence('compat-' + teacher_build_sha256 + '-' + parent_build_sha256), {
      kindergarten_id, environment, teacher_build_sha256, parent_build_sha256, compatible: true,
      checked_at: at, evidence_ref: 'synthetic-only' })
  }
  return { options, before, after, live, liveFile, evidence }
}

test('TC-DMP-0023 残缺静态包即使产物和清单指纹自洽也不能复验，复验不补写旧归档', t => {
  const { options, after } = fixture(t)
  const dir = join(options.store, after.directory)
  const manifest = join(dir, 'candidate.json')
  const candidate = read(manifest)
  const parent = join(dir, 'parent')
  const icon = join(parent, 'static/icons/dna/icon-check.svg')
  rmSync(icon)
  const files = readdirSync(parent, { recursive: true, withFileTypes: true }).filter(f => f.isFile())
    .map(f => join(f.parentPath, f.name).slice(parent.length + 1).replaceAll('\\', '/')).sort()
  candidate.parent_build_sha256 = hash(files.map(f => hash(readFileSync(join(parent, f))) + '  ' + f + '\n').join(''))
  put(manifest, candidate)
  const fingerprint = hash(JSON.stringify(candidate))
  assert.throws(() => verify({ ...options, fingerprint }), /静态/)
  assert.equal(existsSync(icon), false)
  assert.deepEqual(read(manifest), candidate)
})

test('TC-DMP-0025 两端各自可回退，现行端指纹错配时不能通过预检', t => {
  const { options, before, after, live, liveFile } = fixture(t)
  for (const role of roles) {
    const run = () => checkRollback({ ...options, role, target: before[role + '_version'] })
    put(liveFile, live)
    const result = run()
    assert.equal(result.status, 'rollback-check-only')
    for (const key of roles) assert.equal(result[key + '_build_sha256'], (role === key ? before : after)[key + '_build_sha256'])
    put(liveFile, { ...live, [role + '_build_sha256']: 'f'.repeat(64) })
    assert.throws(run, /现行.*指纹/)
  }
})

test('TC-DMP-0025 无效日历日期不能作为审核实发或兼容证据', t => {
  const { options, before, after, evidence } = fixture(t)
  const run = () => checkRollback({ ...options, role: 'teacher', target: before.teacher_version })
  for (const [file, field] of [
    [evidence(before.teacher_app_id + '.' + before.teacher_version), 'published_at'],
    [evidence('compat-' + before.teacher_build_sha256 + '-' + after.parent_build_sha256), 'checked_at']
  ]) {
    const row = read(file)
    for (const date of ['2025-02-29T12:30:00Z', '2025-04-31T01:00:00+08:00', '2025-01-31T24:00:00Z', '2999-01-01T00:00:00Z']) {
      put(file, { ...row, [field]: date })
      assert.throws(run, /审核|兼容/)
    }
    put(file, { ...row, [field]: '2024-02-29T18:00:55.123+08:00' })
    assert.equal(run().status, 'rollback-check-only')
    put(file, row)
  }
})

test('TC-DMP-0023 同端同版本多份归档冲突不得按目录顺序选取', t => {
  const { options, before, after } = fixture(t)
  const pairFile = join(options.registry, 'staging-17.pair.json')
  const pair = read(pairFile)
  const extra = archive(options, before.teacher_version, '2.2', 3)
  put(pairFile, pair)
  const run = () => checkRollback({ ...options, role: 'teacher', target: before.teacher_version })
  assert.equal(run().status, 'rollback-check-only')
  const last = [before.directory, extra.directory].sort().at(-1)
  const path = join(options.store, last, 'candidate.json')
  put(path, { ...read(path), teacher_build_sha256: 'c'.repeat(64) })
  assert.throws(run, /同一端版本/)
  assert.throws(() => checkPublication({ ...options, fingerprint: after.candidate_sha256 }), /同一端版本/)
})

function invoke(command, opts) {
  return spawnSync(process.execPath, [join(import.meta.dirname, 'cli.mjs'), command,
    ...Object.entries(opts).flatMap(([key, value]) => ['--' + key, String(value)])],
  { encoding: 'utf8', windowsHide: true })
}

test('TC-DMP-0022 仅老师或仅家长实发时均拒绝双端核验，补齐证据才通过', t => {
  const { options, after, evidence } = fixture(t)
  const run = () => invoke('publication-check', { ...options, fingerprint: after.candidate_sha256 })
  for (const role of roles) {
    const file = evidence(after[role + '_app_id'] + '.' + after[role + '_version'])
    const receipt = read(file)
    rmSync(file)
    assert.equal(run().status, 1)
    put(file, { ...receipt, review_ref: '' })
    assert.equal(run().status, 1)
    put(file, receipt)
  }
  const result = run()
  assert.equal(result.status, 0, result.stderr)
  assert.equal(JSON.parse(result.stdout).status, 'publication-check-only')
  assert.equal(invoke('publication-check', options).status, 1)
  assert.equal(invoke('publication-check', { ...options, fingerprint: 'f'.repeat(64) }).status, 1)
})

test('TC-DMP-0024 先核对新旧双端计划和四项兼容结果，缺一项或任何明确失败都阻断', t => {
  const { options, before, after, evidence } = fixture(t)
  const plan = { kindergarten_id: 17, environment: 'staging',
    teacher_before: before.teacher_build_sha256, teacher_after: after.teacher_build_sha256,
    parent_before: before.parent_build_sha256, parent_after: after.parent_build_sha256 }
  const opts = { ...options, fingerprint: after.candidate_sha256, previous: before.candidate_sha256 }
  const run = () => invoke('upgrade-check', opts)
  for (const role of roles) {
    // 升级前实测兼容性，不能要求新版本先实发。
    rmSync(evidence(after[role + '_app_id'] + '.' + after[role + '_version']))
    assert.equal(run().status, 1)
    put(evidence('upgrade-' + plan[role + '_after']), plan)
  }
  const result = run()
  assert.equal(result.status, 0, result.stderr)
  const report = JSON.parse(result.stdout)
  assert.equal(report.status, 'upgrade-check-only')
  assert.equal(report.combinations.length, 4)
  for (const teacher of [before, after]) for (const parent of [before, after]) {
    const file = evidence('compat-' + teacher.teacher_build_sha256 + '-' + parent.parent_build_sha256)
    const row = read(file)
    assert.ok(report.combinations.some(r => r.teacher_build_sha256 === row.teacher_build_sha256 &&
      r.parent_build_sha256 === row.parent_build_sha256))
    rmSync(file)
    assert.equal(run().status, 1)
    put(file, { ...row, compatible: false })
    assert.equal(run().status, 1)
    put(file, row)
  }
  for (const previous of [after.candidate_sha256, 'd'.repeat(64)]) {
    assert.equal(invoke('upgrade-check', { ...opts, previous }).status, 1)
  }
  put(evidence('upgrade-' + plan.teacher_after), { ...plan, parent_after: before.parent_build_sha256 })
  assert.equal(run().status, 1)
})

function upgradeAfterTeacherRollback(t, parentVersion = '2.2') {
  const { options, before, after, evidence, live, liveFile } = fixture(t)
  const rollback = checkRollback({ ...options, role: 'teacher', target: before.teacher_version })
  const current = { ...live, revision: live.revision + 1, teacher_version: before.teacher_version,
    teacher_build_sha256: rollback.teacher_build_sha256, teacher_rollback_version: after.teacher_version }
  const next = archive(options, '1.2', parentVersion, 3)
  syntheticEvidence(options, before, next)
  syntheticEvidence(options, after, next)
  put(liveFile, current)
  const plan = { kindergarten_id: 17, environment: 'staging',
    teacher_before: before.teacher_build_sha256, teacher_after: next.teacher_build_sha256,
    parent_before: after.parent_build_sha256, parent_after: next.parent_build_sha256 }
  for (const role of roles) {
    if (plan[role + '_before'] !== plan[role + '_after']) put(evidence('upgrade-' + plan[role + '_after']), plan)
  }
  const opts = { ...options, teacher: next.teacher_version, parent: next.parent_version, fingerprint: next.candidate_sha256 }
  const split = { 'previous-teacher': before.candidate_sha256, 'previous-parent': after.candidate_sha256 }
  return { opts, split, before, after, next, evidence, current, liveFile, plan }
}

test('TC-DMP-0024/0025 单端回退后沿用原双端候选核验下一次双端升级', t => {
  const { opts, split, before, after, next, evidence, current } = upgradeAfterTeacherRollback(t)
  for (const row of [before, after]) {
    const legacy = invoke('upgrade-check', { ...opts, previous: row.candidate_sha256 })
    assert.equal(legacy.status, 1)
    assert.match(legacy.stderr, /外部发行证据不匹配/)
  }
  t.diagnostic('两份原候选分别作为 --previous 时，均与混合现行计划不符。')
  // 仅当前实际使用的两端须有实发记录，两个来源中未选用的端和新包都可以不提供。
  for (const [row, role] of [[before, 'parent'], [after, 'teacher'], [next, 'teacher'], [next, 'parent']]) {
    rmSync(evidence(row[role + '_app_id'] + '.' + row[role + '_version']))
  }
  const result = invoke('upgrade-check', { ...opts, ...split })
  assert.equal(result.status, 0, result.stderr)
  const report = JSON.parse(result.stdout)
  assert.equal(report.status, 'upgrade-check-only')
  assert.equal(report.live_revision, current.revision)
  assert.equal(report.previous_teacher_sha256, before.candidate_sha256)
  assert.equal(report.previous_parent_sha256, after.candidate_sha256)
  assert.deepEqual(report.combinations.map(row => [row.teacher_version, row.parent_version]),
    [['1.0', '2.1'], ['1.0', '2.2'], ['1.2', '2.1'], ['1.2', '2.2']])
  assert.deepEqual(readdirSync(opts.store).sort(), [before.directory, after.directory, next.directory].sort())
})

test('TC-DMP-0024/0025 混合现行预检拒绝错误参照、归档和外部证据', t => {
  const { opts, split, before, after, next, evidence, current, liveFile, plan } = upgradeAfterTeacherRollback(t)
  const run = extra => checkUpgrade({ ...opts, ...split, ...extra })
  for (const args of [{ ...split, previous: before.candidate_sha256 },
    { 'previous-teacher': before.candidate_sha256 }, { 'previous-parent': after.candidate_sha256 }]) {
    const result = invoke('upgrade-check', { ...opts, ...args })
    assert.equal(result.status, 1)
    assert.match(result.stderr, /同时提供/)
  }
  assert.throws(() => run({ 'previous-teacher': 'd'.repeat(64) }), /同园候选/)
  assert.throws(() => run({ 'previous-teacher': after.candidate_sha256, 'previous-parent': before.candidate_sha256 }), /现行端/)
  rmSync(liveFile)
  assert.throws(run, { code: 'ENOENT' })
  for (const change of [{ kindergarten_id: 18 }, { environment: 'production' }, { revision: 0 }, { revision: 1 },
    { teacher_app_id: testBrand(18).teacher_app_id }, { parent_app_id: testBrand(18).parent_app_id },
    { teacher_version: next.teacher_version }, { parent_version: before.parent_version },
    { teacher_build_sha256: after.teacher_build_sha256 }, { parent_build_sha256: before.parent_build_sha256 }]) {
    put(liveFile, { ...current, ...change })
    assert.throws(run, /快照|现行端/)
  }
  put(liveFile, current)
  for (const [role, row] of [['teacher', before], ['parent', after]]) {
    const packageFile = join(opts.store, row.directory, role, 'pages/tasks/detail.js')
    const original = readFileSync(packageFile)
    writeFileSync(packageFile, 'Page({onLoad(){}})')
    assert.throws(run, /产物指纹/)
    writeFileSync(packageFile, original)

    const receiptFile = evidence(row[role + '_app_id'] + '.' + row[role + '_version'])
    const receipt = read(receiptFile)
    rmSync(receiptFile)
    assert.throws(run, { code: 'ENOENT' })
    put(receiptFile, { ...receipt, role: role === 'teacher' ? 'parent' : 'teacher' })
    assert.throws(run, /发行证据不匹配/)
    put(receiptFile, receipt)

    const planFile = evidence('upgrade-' + plan[role + '_after'])
    rmSync(planFile)
    assert.throws(run, { code: 'ENOENT' })
    put(planFile, { ...plan, parent_before: before.parent_build_sha256 })
    assert.throws(run, /发行证据不匹配/)
    put(planFile, plan)
  }
  const brandFile = evidence('brand-17-' + before.brand_version)
  const approval = read(brandFile)
  put(brandFile, { ...approval, brand_sha256: 'f'.repeat(64) })
  assert.throws(run, /发行证据不匹配/)
  put(brandFile, approval)

  const result = run()
  for (const row of result.combinations) {
    const file = evidence('compat-' + row.teacher_build_sha256 + '-' + row.parent_build_sha256)
    const compatibility = read(file)
    rmSync(file)
    assert.throws(run, { code: 'ENOENT' })
    put(file, { ...compatibility, compatible: false })
    assert.throws(run, /发行证据不匹配/)
    put(file, compatibility)
  }
})

test('TC-DMP-0024 混合现行配对只更新老师端时沿用家长端原归档、计划及两组兼容证据', t => {
  const { opts, split, after, next, evidence, plan } = upgradeAfterTeacherRollback(t, '2.1')
  const run = extra => checkUpgrade({ ...opts, ...split, ...extra })
  assert.equal(next.parent_build_sha256, after.parent_build_sha256)
  assert.equal(existsSync(evidence('upgrade-' + plan.parent_after)), false)
  const report = run()
  assert.deepEqual(report.combinations.map(row => [row.teacher_version, row.parent_version]), [['1.0', '2.1'], ['1.2', '2.1']])
  assert.throws(() => run({ 'previous-parent': next.candidate_sha256 }), /现行端/)
})

if (process.env.DMP_UPGRADE_REPLAY) test('TC-DMP-0022–0025 已编译双端归档和合成发行证据', async t => {
  const { replay } = await import('./compiled-upgrade.mjs')
  await replay(t, process.env.DMP_UPGRADE_REPLAY, syntheticEvidence)
})

test('TC-DMP-0023 回退历史包缺少有效配对修订时拒绝', t => {
  const { options, before } = fixture(t)
  const file = join(options.store, before.directory, 'candidate.json')
  const snapshot = read(file)
  const run = () => checkRollback({ ...options, role: 'teacher', target: before.teacher_version })
  for (const revision of [0, -1, 0.5, '1', true]) {
    put(file, { ...snapshot, revision })
    assert.throws(run, /历史候选/)
  }
})

test('TC-DMP-0024 单端升级只需实测两组，不允许把对端实测替换为任意指纹', t => {
  const { options, before, after, evidence } = fixture(t)
  for (const role of roles) {
    const teacher = role === 'teacher' ? after : before
    const parent = role === 'parent' ? after : before
    const row = archive(options, teacher.teacher_version, parent.parent_version, 2)
    const args = { ...options, teacher: row.teacher_version, parent: row.parent_version,
      previous: before.candidate_sha256, fingerprint: row.candidate_sha256 }
    const file = evidence('upgrade-' + row[role + '_build_sha256'])
    const plan = { kindergarten_id: 17, environment: 'staging', teacher_before: before.teacher_build_sha256,
      parent_before: before.parent_build_sha256, teacher_after: row.teacher_build_sha256, parent_after: row.parent_build_sha256 }
    put(file, plan)
    const result = invoke('upgrade-check', args)
    assert.equal(result.status, 0, result.stderr)
    assert.equal(JSON.parse(result.stdout).combinations.length, 2)
    const key = role === 'teacher' ? 'parent_after' : 'teacher_after'
    put(file, { ...plan, [key]: 'f'.repeat(64) })
    assert.equal(invoke('upgrade-check', args).status, 1)
  }
})
