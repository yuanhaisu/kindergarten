// 仅供显式启用的本地合成包测试。发行 CLI 不加载或执行候选 JS。
import assert from 'node:assert/strict'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pairFields, roles } from './config.mjs'
import { checkPublication, checkUpgrade } from './issuance.mjs'
import { checkRollback } from './rollback.mjs'
import { verify } from './store.mjs'

const require = createRequire(import.meta.url)
const read = file => JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
const put = (file, row) => writeFileSync(file, JSON.stringify(row))

function runtime(store, row, role) {
  const root = join(store, row.directory, role)
  const appId = row[role + '_app_id']
  const version = row[role + '_version']
  const storage = new Map()
  const vendor = require.resolve(join(root, 'common/vendor.js'))
  require.cache[vendor] = { loaded: true, exports: {
    wx$1: { getAccountInfoSync: () => ({ miniProgram: { appId, version, envVersion: 'trial' } }) },
    index: { getStorageSync: k => storage.get(k), setStorageSync: (k, v) => storage.set(k, v), removeStorageSync: k => storage.delete(k) }
  } }
  const session = require(join(root, 'utils/dedicatedSession.js'))[role + 'Session']
  const gate = require(join(root, 'utils/dedicatedGate.js'))
  session.clear()
  return { session, gate }
}

async function relay(store, teacher, parent, other) {
  const from = runtime(store, teacher, 'teacher')
  const to = runtime(store, parent, 'parent')
  const garden = teacher.kindergarten_id
  const id = '87'
  from.session.begin({ path: 'pages/auth/login', query: { id } })
  assert.equal((await from.gate.createTeacherGate(from.session, {}).open()).stage, 'relay')
  const targets = []
  async function open(appId) {
    targets.push(await from.gate.parentNavigation(from.session, async identity => {
      assert.deepEqual(identity, { kindergarten_id: garden, app_id: teacher.teacher_app_id, release_version: teacher.teacher_version })
      return { code: 0, data: { parent_app_id: appId } }
    }))
  }
  await assert.rejects(open(other.parent_app_id), /本园家长端/)
  assert.equal(targets.length, 0)
  await open(parent.parent_app_id)
  assert.deepEqual(targets, [{ appId: parent.parent_app_id, path: '/pages/tasks/detail?id=87', envVersion: 'trial' }])
  let logins = 0
  const visits = []
  const gate = to.gate.createParentGate(to.session, {
    async silentLogin() {
      logins++
      to.session.acceptLogin({ user: { id: 5, roles: [{ role: 'parent', kindergarten_id: garden }] },
        token: 'sample', refresh_token: 'sample', current_policy_version: 'v2' })
    },
    async getConsentStatus() { return { data: { consented: true, policy_version: 'v2' } } },
    async fetchStudents() { return { data: { list: [{ id: 12 }, { id: 14 }] } } },
    async switchStudent(id) { return { data: { current_student: { id } } } },
    async fetchTaskDetail(task, params) {
      assert.equal(task, 87)
      assert.deepEqual(params, { student_id: to.session.studentId })
      visits.push(params.student_id)
      if (params.student_id === 12) throw Object.assign(new Error('unavailable'), { code: 40400 })
      assert.equal(params.student_id, 14)
      return { data: { id: task } }
    }
  })
  const url = new URL(targets[0].path, 'https://example.invalid')
  const receive = appId => to.session.beginEntry({ path: url.pathname.slice(1),
    query: Object.fromEntries(url.searchParams), referrerInfo: { appId } })
  receive(other.teacher_app_id)
  assert.equal((await gate.open()).stage, 'entry')
  assert.equal(logins, 0)
  receive(teacher.teacher_app_id)
  assert.equal((await gate.open()).stage, 'choose')
  assert.equal(to.session.studentId, null)
  const denied = await gate.choose(12)
  assert.equal(denied.stage, 'task-choice')
  assert.deepEqual(denied.students.map(child => child.id), [14])
  assert.equal(to.session.studentId, 12)
  assert.deepEqual(visits, [12])
  assert.equal((await gate.choose(14)).url, targets[0].path)
  assert.deepEqual(visits, [12, 14])
  assert.equal(to.session.studentId, 14)
  assert.equal(logins, 1)
}

export async function replay(t, input, syntheticEvidence) {
  const root = resolve(input)
  const registry = mkdtempSync(join(tmpdir(), 'compiled-dmp-'))
  t.after(() => rmSync(registry, { recursive: true, force: true }))
  const store = join(root, 'archive')
  const evidenceDir = join(registry, 'synthetic')
  mkdirSync(evidenceDir)
  for (const garden of [17, 18]) for (const ext of ['.png', '.brand.json']) {
    const file = 'staging-' + garden + ext
    copyFileSync(join(root, 'registry', file), join(registry, file))
  }
  function check(name, garden, log = true) {
    const row = read(join(root, name + '.json'))
    assert.equal(row.kindergarten_id, garden)
    assert.equal(row.environment, 'staging')
    assert.equal(row.teacher_app_id, garden === 17 ? 'wx0000000000000011' : 'wx0000000000000021')
    assert.equal(row.parent_app_id, garden === 17 ? 'wx0000000000000012' : 'wx0000000000000022')
    put(join(registry, 'staging-' + garden + '.pair.json'), Object.fromEntries(pairFields.map(key => [key, row[key]])))
    const actual = verify({ registry, garden, store, environment: 'staging', teacher: row.teacher_version,
      parent: row.parent_version, fingerprint: row.candidate_sha256 })
    assert.deepEqual(actual, row)
    if (log) t.diagnostic(JSON.stringify({ name, garden, source: row.source_commit, candidate: row.candidate_sha256,
      teacher: row.teacher_build_sha256, parent: row.parent_build_sha256 }))
    return actual
  }
  const garden = read(join(root, 'before.json')).kindergarten_id
  assert.ok(garden === 17 || garden === 18)
  const peerGarden = garden === 17 ? 18 : 17
  const control = check('control', peerGarden)
  const before = check('before', garden)
  const mixed = existsSync(join(root, 'old-new.json')) || existsSync(join(root, 'new-old.json'))
  const oldNew = mixed && check('old-new', garden)
  const newOld = mixed && check('new-old', garden)
  const after = check('after', garden)
  if (mixed) {
    for (const [row, teacher, parent] of [[oldNew, before, after], [newOld, after, before]]) {
      assert.equal(row.teacher_build_sha256, teacher.teacher_build_sha256)
      assert.equal(row.parent_build_sha256, parent.parent_build_sha256)
    }
  }
  const options = { registry, store, environment: 'staging', garden, evidence: evidenceDir,
    teacher: after.teacher_version, parent: after.parent_version, fingerprint: after.candidate_sha256 }
  const { live, liveFile, evidence } = syntheticEvidence(options, before, after)
  const plan = { kindergarten_id: garden, environment: 'staging',
    teacher_before: before.teacher_build_sha256, teacher_after: after.teacher_build_sha256,
    parent_before: before.parent_build_sha256, parent_after: after.parent_build_sha256 }
  for (const role of roles) {
    assert.notEqual(plan[role + '_after'], plan[role + '_before'])
    put(evidence('upgrade-' + plan[role + '_after']), plan)
  }
  await t.test('合成证据 · 双端计划和四组摘要', () => {
    const report = checkUpgrade({ ...options, previous: before.candidate_sha256 })
    assert.equal(report.combinations.length, 4)
    t.diagnostic(JSON.stringify(report))
  })
  await t.test('合成证据 · 同包错园、错目标、错品牌、错版和错环境均拒绝', () => {
    const file = evidence(after.teacher_app_id + '.' + after.teacher_version)
    const receipt = read(file)
    try {
      for (const change of [{ kindergarten_id: peerGarden }, { peer_app_id: control.parent_app_id },
        { brand_sha256: control.brand_sha256 }, { release_version: before.teacher_version },
        { build_sha256: before.teacher_build_sha256 }, { environment: 'production' }]) {
        put(file, { ...receipt, ...change })
        assert.throws(() => checkPublication(options), /发行证据不匹配/)
      }
    } finally { put(file, receipt) }
  })
  for (const role of roles) {
    await t.test('合成证据 · 缺少 ' + role + ' 实发记录', () => {
      const file = evidence(after[role + '_app_id'] + '.' + after[role + '_version'])
      const receipt = read(file)
      rmSync(file)
      try { assert.throws(() => checkPublication(options), { code: 'ENOENT' }) }
      finally { put(file, receipt) }
    })
    await t.test('回退预检 · ' + role + ' 先退、另一端再退和首发无旧版', () => {
      const rollback = () => checkRollback({ ...options, role, target: before[role + '_version'] })
      const result = rollback()
      for (const r of roles) assert.equal(result[r + '_build_sha256'], (r === role ? before : after)[r + '_build_sha256'])
      const peer = role === 'teacher' ? 'parent' : 'teacher'
      const pairFile = join(registry, `staging-${garden}.pair.json`)
      const pair = read(pairFile)
      const version = before[role + '_version']
      try {
        put(pairFile, { ...pair, [role + '_version']: version })
        put(liveFile, { ...live, revision: live.revision + 1, [role + '_version']: version,
          [role + '_build_sha256']: before[role + '_build_sha256'], [role + '_rollback_version']: after[role + '_version'] })
        const second = checkRollback({ ...options, [role]: version, role: peer, target: before[peer + '_version'] })
        for (const r of roles) assert.equal(second[r + '_build_sha256'], before[r + '_build_sha256'])
        put(pairFile, pair)
        put(liveFile, { ...live, teacher_rollback_version: '', parent_rollback_version: '' })
        assert.throws(rollback, /关闭本园入口/)
      } finally {
        put(pairFile, pair)
        put(liveFile, live)
      }
    })
  }
  if (existsSync(join(root, 'next.json'))) {
    await t.test('合成证据 · 任一端先回退后用原两份归档预检再次升级', () => {
      assert.equal(mixed, false)
      const pairFile = join(registry, `staging-${garden}.pair.json`)
      const pair = read(pairFile)
      const rollbacks = roles.map(role => checkRollback({ ...options, role, target: before[role + '_version'] }))
      try {
        const next = check('next', garden)
        const archives = readdirSync(store).filter(name => name.startsWith(`staging-${garden}-`)).sort()
        assert.deepEqual(archives, [before.directory, after.directory, next.directory].sort())
        syntheticEvidence(options, before, next)
        syntheticEvidence(options, after, next)
        const target = { ...options, teacher: next.teacher_version, parent: next.parent_version, fingerprint: next.candidate_sha256 }
        for (const rollback of rollbacks) {
          const { role } = rollback
          const teacher = role === 'teacher' ? before : after
          const parent = role === 'parent' ? before : after
          const current = { ...live, revision: live.revision + 1, [role + '_version']: before[role + '_version'],
            [role + '_rollback_version']: after[role + '_version'], teacher_build_sha256: rollback.teacher_build_sha256,
            parent_build_sha256: rollback.parent_build_sha256 }
          put(liveFile, current)
          const nextPlan = { kindergarten_id: garden, environment: 'staging',
            teacher_before: rollback.teacher_build_sha256, teacher_after: next.teacher_build_sha256,
            parent_before: rollback.parent_build_sha256, parent_after: next.parent_build_sha256 }
          for (const side of roles) put(evidence('upgrade-' + nextPlan[side + '_after']), nextPlan)
          const report = checkUpgrade({ ...target,
            'previous-teacher': teacher.candidate_sha256, 'previous-parent': parent.candidate_sha256 })
          assert.deepEqual(report.combinations.map(row => [row.teacher_build_sha256, row.parent_build_sha256]),
            [teacher, next].flatMap(t => [parent, next].map(p => [t.teacher_build_sha256, p.parent_build_sha256])))
          t.diagnostic(JSON.stringify({ rollbackRole: role, ...report }))
        }
      } finally {
        put(pairFile, pair)
        put(liveFile, live)
      }
    })
  }
  assert.equal(checkPublication(options).status, 'publication-check-only')
  for (const teacher of [before, after]) for (const parent of [before, after]) {
    const archive = mixed && teacher !== parent && (teacher === before ? oldNew : newOld)
    await t.test('编译入口 · ' + teacher.teacher_version + ' × ' + parent.parent_version + ' 同园落地和错园拒绝',
      () => relay(store, archive || teacher, archive || parent, control))
  }
  await t.test('另一园对照 · 入口独立可用', () => relay(store, control, control, after))
  assert.deepEqual(check('control', peerGarden, false), control)
  assert.deepEqual(check('before', garden, false), before)
  if (mixed) {
    assert.deepEqual(check('old-new', garden, false), oldNew)
    assert.deepEqual(check('new-old', garden, false), newOld)
  }
  assert.deepEqual(check('after', garden, false), after)
}
