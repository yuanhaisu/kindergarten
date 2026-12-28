import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { inspectBrand, preflight, root } from './config.mjs'
import { inspectPackage } from './artifact.mjs'
import { checkRollback } from './rollback.mjs'

const pine = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAIAAAD8GO2jAAAAKklEQVR4nGMQN1KgKWIYtWDUglELRi0YtWDUglELRi0YtWDUglELhooFAL1OpBDFyRWCAAAAAElFTkSuQmCC', 'base64')
const brand = {
  kindergarten_id: 17, environment: 'staging', teacher_app_id: 'wx0000000000000011',
  parent_app_id: 'wx0000000000000012', teacher_name: '甲园老师', parent_name: '甲园家长',
  brand_version: 'a1', theme_version: 'default-v1', color: '#173220'
}

function fixture(t) {
  const registry = mkdtempSync(join(tmpdir(), 'dmp-registry-'))
  t.after(() => rmSync(registry, { recursive: true, force: true }))
  const base = join(registry, 'staging-17')
  writeFileSync(base + '.png', pine)
  writeFileSync(base + '.brand.json', JSON.stringify(brand))
  const options = { registry, environment: 'staging', garden: 17, base, teacher: '1.0', parent: '2.0' }
  const { theme_version, color, ...pair } = brand
  options.pair = { ...pair, teacher_version: options.teacher, parent_version: options.parent, revision: 1,
    brand_sha256: inspectBrand(options).brand_sha256 }
  writeFileSync(base + '.pair.json', JSON.stringify(options.pair))
  return options
}

test('品牌摘要只绑定核准字段和本地标志字节，拒绝混入活动内容', t => {
  const options = fixture(t)
  const expected = inspectBrand(options)
  assert.match(expected.brand_sha256, /^[0-9a-f]{64}$/)
  const file = options.base + '.brand.json'
  writeFileSync(file, JSON.stringify(Object.fromEntries(Object.entries(brand).reverse()), null, 2))
  assert.deepEqual(inspectBrand(options), expected)
  writeFileSync(file, JSON.stringify({ ...brand, color: '#5C7359' }))
  assert.notEqual(inspectBrand(options).brand_sha256, expected.brand_sha256)
  for (const content of [Buffer.from('<svg/>'), pine.subarray(0, -5), Buffer.concat([pine, Buffer.from('extra')])]) {
    writeFileSync(options.base + '.png', content)
    assert.throws(() => inspectBrand(options), /PNG/)
  }
})

test('两端只允许同园已登记的独立应用，名称和版本必须与受控记录完全一致', t => {
  const options = fixture(t)
  const { teacher, parent } = preflight(options)
  assert.deepEqual(teacher, {
    kindergarten_id: 17, app_id: brand.teacher_app_id, peer_app_id: brand.parent_app_id, role: 'teacher',
    name: '甲园老师', release_version: '1.0', brand_version: 'a1', brand_sha256: options.pair.brand_sha256,
    environment: 'staging', logo: '/static/dedicated/logo.png', color: '#173220'
  })
  assert.deepEqual(parent, { ...teacher, app_id: teacher.peer_app_id, peer_app_id: teacher.app_id, role: 'parent',
    name: '甲园家长', release_version: '2.0' })
  for (const change of [
    { kindergarten_id: 18 }, { environment: 'production' }, { teacher_name: '乙园老师' }, { revision: 0 },
    { teacher_app_id: brand.parent_app_id }, { teacher_app_id: 'wx00000000000000AB' },
    { parent_version: '2.1' }, { teacher_version: '1.1' }, { brand_version: 'v2' }, { brand_sha256: 'a'.repeat(64) },
    { api: 'https://other.invalid' }, { secret: randomUUID() }, { navigateToMiniProgramAppIdList: [] }
  ]) {
    writeFileSync(options.base + '.pair.json', JSON.stringify({ ...options.pair, ...change }))
    assert.throws(() => preflight(options))
  }
})

test('预检拒绝重复键、跨环境重复登记、非法版本、非预设色及未核准品牌', t => {
  const options = fixture(t)
  const file = options.base + '.brand.json'
  writeFileSync(file, '{"color":"#FF8A3D",' + JSON.stringify(brand).slice(1))
  assert.throws(() => preflight(options))
  for (const change of [
    { color: '#123456' }, { color: '#F97316' }, { theme_version: 'other' },
    { teacher_name: '甲园老师 ' }, { teacher_app_id: 'wx0000000000000012' }
  ]) {
    writeFileSync(file, JSON.stringify({ ...brand, ...change }))
    assert.throws(() => preflight(options))
  }
  writeFileSync(file, JSON.stringify(brand))
  for (const v of ['..', '.', 't.', 'a..b', '/a', 'v'.repeat(65), '23\n', 1, '']) {
    writeFileSync(options.base + '.pair.json', JSON.stringify({ ...options.pair, teacher_version: v }))
    assert.throws(() => preflight({ ...options, teacher: v }))
  }
  writeFileSync(options.base + '.pair.json', JSON.stringify(options.pair))
  writeFileSync(join(options.registry, 'production-18.pair.json'), JSON.stringify({
    ...options.pair, environment: 'production', kindergarten_id: 18, parent_app_id: 'wx0000000000000013'
  }))
  assert.throws(() => preflight(options), /占用/)
})

test('共享源码仅导出空常量，不指向任何专属园所', () => {
  for (const role of ['teacher', 'parent']) {
    assert.equal(readFileSync(join(root, role, 'src/dedicated.js'), 'utf8').trim(), 'export const dedicated = null')
  }
})

test('共享应用占用及伪装成名称的敏感参数在输出前即拒绝', t => {
  const options = fixture(t)
  const shared = JSON.parse(readFileSync(join(root, 'teacher/src/manifest.json')))['mp-weixin'].appid
  for (const change of [
    { teacher_app_id: shared }, { teacher_name: 'access_token=untrusted' }, { parent_name: 'AppSecret:example' }
  ]) {
    writeFileSync(options.base + '.brand.json', JSON.stringify({ ...brand, ...change }))
    assert.throws(() => inspectBrand(options))
  }
})

function invoke(action, options) {
  return spawnSync(process.execPath, [
    join(import.meta.dirname, 'cli.mjs'), action, '--registry', options.registry, '--garden', String(options.garden),
    '--environment', options.environment, '--teacher', options.teacher, '--parent', options.parent, '--store', options.store
  ], { encoding: 'utf8', env: { ...process.env, VITE_DANGEROUS_KEY: 'must-not-be-bundled' } })
}

test('输入错误只显示受控错误，禁止写候选或反射机密', t => {
  const options = fixture(t)
  options.store = join(options.registry, 'out')
  mkdirSync(options.store)
  writeFileSync(options.base + '.pair.json', JSON.stringify({ ...options.pair, app_secret: 'must-not-leak' }))
  const result = invoke('build', options)
  assert.equal(result.status, 1)
  assert.doesNotMatch(result.stderr + result.stdout, /must-not-leak|app_secret|dmp-registry-/)
  assert.deepEqual(readdirSync(options.store), [])
})

test('回退预检拒绝无旧版、错端、跨园、错误版本和不存在的归档，不改动业务或写证据', t => {
  const options = { ...fixture(t), role: 'teacher', target: '0.9' }
  options.store = join(options.registry, 'out')
  options.evidence = join(options.registry, 'evidence')
  mkdirSync(options.store)
  mkdirSync(options.evidence)
  const live = {
    environment: 'staging', kindergarten_id: 17, revision: 4, teacher_app_id: brand.teacher_app_id,
    parent_app_id: brand.parent_app_id, teacher_version: options.teacher, parent_version: options.parent,
    teacher_build_sha256: 'b'.repeat(64), parent_build_sha256: 'c'.repeat(64),
    teacher_rollback_version: '0.9', parent_rollback_version: ''
  }
  for (const [change, reason] of [
    [{ teacher_rollback_version: '' }, /关闭/], [{ parent_app_id: brand.teacher_app_id }, /现行/],
    [{ kindergarten_id: 18 }, /现行/], [{ environment: 'production' }, /现行/],
    [{ teacher_rollback_version: '0.8' }, /回退版本/], [{}, /历史包/]
  ]) {
    writeFileSync(options.base + '.live.json', JSON.stringify({ ...live, ...change }))
    assert.throws(() => checkRollback(options), reason)
  }
  assert.throws(() => checkRollback({ ...options, role: 'parent' }), /关闭/)
  assert.throws(() => checkRollback({ ...options, role: 'admin' }), /角色/)
  assert.deepEqual(readdirSync(options.store), [])
  assert.deepEqual(readdirSync(options.evidence), [])
})

test('逐字节复验包内身份、白名单、域名和标志，拒绝共享、私密或额外材料', t => {
  const options = fixture(t)
  const { teacher, logo_sha256 } = preflight(options)
  const folder = join(options.registry, 'teacher')
  const write = (file, data) => writeFileSync(join(folder, file), data)
  mkdirSync(join(folder, 'config'), { recursive: true })
  mkdirSync(join(folder, 'static/dedicated'), { recursive: true })
  const project = { projectname: teacher.name, appid: teacher.app_id, setting: { urlCheck: true } }
  const pages = ['pages/index/index', 'pages/auth/login', 'pages/profile/index',
    'pages/tasks/detail', 'pages/tasks/create', 'pages/more/index']
  for (const page of pages) {
    mkdirSync(join(folder, page, '..'), { recursive: true })
    write(page + '.js', 'Page({})')
    write(page + '.wxml', '<view/>')
  }
  const app = { pages, navigateToMiniProgramAppIdList: [teacher.peer_app_id], window: { navigationBarTitleText: '老师端' } }
  const files = {
    'project.config.json': JSON.stringify(project), 'app.json': JSON.stringify(app), 'app.js': 'run()',
    'pages/auth/login.json': JSON.stringify({ navigationBarTitleText: '老师登录' }),
    'dedicated.js': 'const a=Object.freeze(' + JSON.stringify(teacher) + ')',
    'config/env.js': ['https://test-api.nurtureplanet.cn/api/v1', 'https://test-api.nurtureplanet.cn/api/v1/common/upload',
      'https://test-www.nurtureplanet.cn', teacher.app_id, teacher.release_version].map(x => JSON.stringify(x)).join(','),
    'static/dedicated/logo.png': pine
  }
  for (const [file, data] of Object.entries(files)) write(file, data)
  const scan = () => inspectPackage(folder, teacher, logo_sha256)
  const expected = scan()
  assert.match(expected, /^[0-9a-f]{64}$/)
  const compact = { ...teacher, kindergarten_id: 1000 }
  write('dedicated.js', 'const a=Object.freeze(' + JSON.stringify(compact).replace('1000', '1e3') + ')')
  assert.match(inspectPackage(folder, compact, logo_sha256), /^[0-9a-f]{64}$/)
  write('dedicated.js', files['dedicated.js'])
  for (const [file, bad] of [
    ['app.json', JSON.stringify({ ...app, window: { navigationBarTitleText: teacher.name } })],
    ['app.json', JSON.stringify({ ...app, window: { navigationBarTitleText: '家长端' } })],
    ['pages/auth/login.json', JSON.stringify({ navigationBarTitleText: teacher.name })],
    ['project.config.json', JSON.stringify({ ...project, projectname: '老师端' })],
    ['app.json', JSON.stringify({ ...app, navigateToMiniProgramAppIdList: [] })],
    ['app.json', JSON.stringify({ ...app, pages: [...pages, 'pages/kindergartens/index'] })],
    ['project.config.json', JSON.stringify({ ...project, setting: { urlCheck: false } })],
    ['static/dedicated/logo.png', 'other'], ['dedicated.js', files['dedicated.js'].replace('1.0', '1.1')],
    ['app.js', 'const x="wx0000000000000099"'], ['app.js', 'https://api.nurtureplanet.cn'],
    ['app.js', 'https://test-api.nurtureplanet.cn.evil.invalid/path'], ['app.js', 'app_secret="synthetic"'],
    ['app.js', 'https://api.weixin.qq.com/sns/jscode2session?js_code=fake'],
    ...['secret', 'token'].map(key => ['app.js', 'const ' + key + ' = ' + JSON.stringify(randomUUID())])
  ]) {
    write(file, bad)
    assert.throws(scan)
    write(file, files[file])
  }
  write('app.js', 'run(1)')
  assert.notEqual(scan(), expected)
  const staticFile = 'static/icons/dna/icon-check.svg'
  const expectedFiles = new Map([[staticFile, Buffer.from('<svg/>')]])
  const inspectStatic = () => inspectPackage(folder, teacher, logo_sha256, expectedFiles)
  assert.throws(inspectStatic, /静态资源/)
  mkdirSync(join(folder, 'static/icons/dna'), { recursive: true })
  write(staticFile, '<svg/>')
  assert.match(inspectStatic(), /^[0-9a-f]{64}$/)
  write(staticFile, '<svg>wrong</svg>')
  assert.throws(inspectStatic, /静态资源/)
  write(staticFile, '<svg/>')
  write('static/icons/extra.png', pine)
  assert.throws(inspectStatic, /静态资源/)
  rmSync(join(folder, 'static/icons'), { recursive: true })
  write('project.private.config.json', '{}')
  assert.throws(scan)
})

if (process.env.DMP_COMPILE === '1') test('真实微信双包使用固定的品牌、目标、版本和环境，可重建且不能覆盖', t => {
  const options = fixture(t)
  options.store = join(options.registry, 'out')
  mkdirSync(options.store)
  const result = invoke('build', options)
  assert.equal(result.status, 0, result.stderr)
  const { directory, teacher_build_sha256, parent_build_sha256 } = JSON.parse(result.stdout)
  const root = join(options.store, directory)
  for (const role of ['teacher', 'parent']) {
    const read = name => readFileSync(join(root, role, name), 'utf8')
    const project = JSON.parse(read('project.config.json'))
    assert.equal(project.appid, brand[role + '_app_id'])
    assert.equal(project.projectname, brand[role + '_name'])
    assert.equal(JSON.parse(read('app.json')).window.navigationBarTitleText, role === 'teacher' ? '老师端' : '家长端')
    assert.equal(JSON.parse(read('pages/auth/login.json')).navigationBarTitleText, role === 'teacher' ? '老师登录' : '家长登录')
    assert.equal(project.setting.urlCheck, true)
    assert.deepEqual(JSON.parse(read('app.json')).navigateToMiniProgramAppIdList ?? [],
      role === 'teacher' ? [brand.parent_app_id] : [])
    assert.ok(!read('config/env.js').includes('must-not-be-bundled'))
    assert.deepEqual(readFileSync(join(root, role, 'static/dedicated/logo.png')), pine)
  }
  assert.equal(invoke('verify', options).status, 0)
  assert.notEqual(invoke('build', options).status, 0)
  const second = { ...options, store: join(options.registry, 'replay') }
  mkdirSync(second.store)
  const replay = invoke('build', second)
  assert.equal(replay.status, 0, replay.stderr)
  assert.equal(JSON.parse(replay.stdout).teacher_build_sha256, teacher_build_sha256)
  assert.equal(JSON.parse(replay.stdout).parent_build_sha256, parent_build_sha256)
  writeFileSync(join(root, 'teacher/static/other.png'), pine)
  assert.notEqual(invoke('verify', options).status, 0)
})
