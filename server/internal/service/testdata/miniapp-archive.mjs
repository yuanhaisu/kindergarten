// Offline only. Never execute a file from the candidate archive or write to it.
// The CLI can come from a separate, trusted build checkout before integration.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, lstatSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'

const { root, cli, registry, evidence, expected, live, role, target } = JSON.parse(readFileSync(0, 'utf8'))
const tools = realpathSync(cli ? dirname(cli) : resolve(import.meta.dirname, '../../../../scripts/dedicated-miniapps'))
const outside = path => {
  const pathFromArchive = relative(realpathSync(root), realpathSync(path))
  return isAbsolute(pathFromArchive) || pathFromArchive.startsWith('..' + sep)
}
assert(isAbsolute(root) && lstatSync(root).isDirectory() && outside(registry))
if (cli) {
  assert(isAbsolute(cli) && basename(cli) === 'cli.mjs' && outside(cli))
  // A detached copy of the trusted verifier still checks the immutable static
  // assets in this repository at each candidate's recorded source commit.
  process.env.GIT_DIR = execFileSync('git', ['rev-parse', '--absolute-git-dir'], { encoding: 'utf8' }).trim()
  process.env.GIT_WORK_TREE = resolve(tools, '../..')
}
const load = name => {
  const file = join(tools, name + '.mjs')
  assert(outside(file))
  return import(pathToFileURL(file))
}
const { pairFields, preflight, record, regular, roles } = await load('config')
const { verify } = await load('store')
const { checkPublication, checkUpgrade } = await load('issuance')
const { checkRollback } = await load('rollback')
const store = join(root, 'archive')
const registered = join(root, 'registry')
const fields = ['status', 'directory', 'candidate_sha256', ...pairFields, 'theme_version', 'color',
  'logo_sha256', 'source_commit', 'node_version', 'teacher_build_sha256', 'parent_build_sha256']
const put = (file, value) => writeFileSync(join(registry, file), JSON.stringify(value))
const pick = (row, keys) => Object.fromEntries(keys.map(k => [k, row[k]]))
const names = ['before', 'old-new', 'new-old', 'after', 'control']
const rows = Object.fromEntries(names.map(name => [name, record(join(root, name + '.json'), fields)]))
if (evidence) assert.deepEqual(names.map(name => rows[name].candidate_sha256), expected)

// Only the two synthetic tenants, in either order. Authentication, publication
// and compatibility evidence is synthetic even when the build bytes are real.
assert(lstatSync(registered).isDirectory())
for (const garden of [17, 18]) {
  const base = 'staging-' + garden
  const initial = record(join(registered, base + '.pair.json'), pairFields)
  assert.equal(initial.kindergarten_id, garden)
  assert(Object.values(rows).some(row => pairFields.every(k => row[k] === initial[k])))
  for (const ext of ['.brand.json', '.png', '.pair.json']) {
    const file = base + ext
    writeFileSync(join(registry, file), regular(join(registered, file), ext === '.png' ? 128 * 1024 : 8192))
  }
}
function options(row) {
  const garden = row.kindergarten_id
  const prefix = 'staging-' + garden
  assert([17, 18].includes(garden) && row.environment === 'staging')
  assert.equal(row.teacher_app_id, garden === 17 ? 'wx0000000000000011' : 'wx0000000000000021')
  assert.equal(row.parent_app_id, garden === 17 ? 'wx0000000000000012' : 'wx0000000000000022')
  const pair = pick(row, pairFields)
  // The retained registry represents one point in time. Reconstruct every
  // versioned request in a disposable directory, never in the source registry.
  put(prefix + '.pair.json', pair)
  return { registry, store, garden, environment: row.environment, teacher: row.teacher_version,
    parent: row.parent_version, fingerprint: row.candidate_sha256, evidence }
}

function inspect(name) {
  const row = rows[name]
  const opt = options(row)
  const { image, ...plan } = preflight(opt)
  const saved = join(root, 'pre-' + opt.garden + '.json')
  if (['before', 'control'].includes(name) && existsSync(saved)) {
    assert.deepEqual(plan, JSON.parse(regular(saved, 8192)))
  }
  assert.deepEqual(verify(opt), row)
  const app = role => {
    const { logo, color, ...receipt } = plan[role]
    assert.equal(logo, '/static/dedicated/logo.png')
    assert.equal(color, row.color)
    return { ...receipt, build_sha256: row[role + '_build_sha256'] }
  }
  return { teacher: app('teacher'), parent: app('parent'), source: row.source_commit, candidate: row.candidate_sha256,
    revision: plan.pair.revision, theme: plan.theme_version, logo: plan.logo_sha256, color: row.color }
}

function checkCatalog() {
  for (const row of Object.values(rows)) {
    const result = checkPublication(options(row))
    assert.equal(result.candidate_sha256, row.candidate_sha256)
  }
  const result = checkUpgrade({ ...options(rows.after), previous: rows.before.candidate_sha256 })
  const keys = ['teacher_version', 'parent_version', 'teacher_build_sha256', 'parent_build_sha256']
  assert.deepEqual(result.combinations, names.slice(0, 4).map(name => pick(rows[name], keys)))
  return { checked: true }
}

function rollback() {
  const row = Object.values(rows).find(item => roles.every(r => item[r + '_app_id'] === live[r].app_id &&
    item[r + '_version'] === live[r].release_version && item[r + '_build_sha256'] === live[r].build_sha256))
  assert(row && live.business_open)
  const opt = options(row)
  const snapshot = { kindergarten_id: opt.garden, environment: opt.environment, revision: live.revision }
  for (const r of roles) {
    snapshot[r + '_app_id'] = live[r].app_id
    snapshot[r + '_version'] = live[r].release_version
    snapshot[r + '_build_sha256'] = live[r].build_sha256
    snapshot[r + '_rollback_version'] = live[r].rollback_version
  }
  put(opt.environment + '-' + opt.garden + '.live.json', snapshot)
  const check = () => checkRollback({ ...opt, role, target })
  if (!live[role].rollback_version) {
    assert.throws(check, /无旧版/)
    return { refused: true }
  }
  return check()
}

const result = live ? rollback() : evidence ? checkCatalog() : names.map(inspect)
process.stdout.write(JSON.stringify(result))
