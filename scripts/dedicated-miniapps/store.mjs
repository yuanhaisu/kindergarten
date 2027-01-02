import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { application, check, hash, pairFields, preflight, record, roles, version } from './config.mjs'
import { compile, staticSources } from './compile.mjs'
import { inspectPackage } from './artifact.mjs'

const fields = [...pairFields, 'theme_version', 'color', 'logo_sha256', 'source_commit', 'node_version',
  'teacher_build_sha256', 'parent_build_sha256']
const prefix = pair => pair.environment + '-' + pair.kindergarten_id + '-'
const folder = pair => prefix(pair) + hash(JSON.stringify([pair.teacher_version, pair.parent_version]))

function archived(store, directory) {
  const path = join(store, directory)
  check(lstatSync(path).isDirectory() && readdirSync(path).sort().join() === 'candidate.json,parent,teacher',
    '候选目录含非发行文件、链接或缺少一端')
  const row = record(join(path, 'candidate.json'), fields, '历史候选清单')
  check(directory === folder(row) && /^[a-f0-9]{40}$/.test(row.source_commit) && /^v\d+\.\d+\.\d+$/.test(row.node_version) &&
    Number.isSafeInteger(row.revision) && row.revision > 0 &&
    version(row.teacher_version) && version(row.parent_version) && version(row.brand_version) &&
    row.theme_version === 'default-v1' && ['logo', 'brand', 'teacher_build', 'parent_build'].every(k =>
      /^[a-f0-9]{64}$/.test(row[k + '_sha256'])), '历史候选清单无效')
  return row
}

export function history(store, pair) {
  check(lstatSync(store).isDirectory(), '归档目录必须已存在且不允许链接')
  const rows = []
  const releases = new Map()
  for (const directory of readdirSync(store)) {
    if (!directory.startsWith(prefix(pair))) continue
    const prior = archived(store, directory)
    check(prior.kindergarten_id === pair.kindergarten_id && prior.environment === pair.environment &&
      roles.every(role => prior[role + '_app_id'] === pair[role + '_app_id'] &&
      prior[role + '_name'] === pair[role + '_name']), '历史包与当前园所配对信息冲突')
    check(prior.brand_version !== pair.brand_version || prior.brand_sha256 === pair.brand_sha256,
      '同一品牌版本禁止更换内容')
    for (const role of roles) {
      const key = role + ':' + prior[role + '_version']
      const digest = prior[role + '_build_sha256']
      check(!releases.has(key) || releases.get(key) === digest, '同一端版本不可绑定不同产物')
      releases.set(key, digest)
    }
    rows.push(prior)
  }
  return rows
}

function digests(path, row) {
  const values = {}
  const assets = staticSources(row.source_commit)
  for (const role of roles) {
    values[role + '_build_sha256'] = inspectPackage(join(path, role), application(row, role, row.color), row.logo_sha256, assets[role])
  }
  return values
}

export function verifyArchived(store, row) {
  const actual = digests(join(store, folder(row)), row)
  check(Object.keys(actual).every(key => actual[key] === row[key]), '归档产物指纹与清单不符')
}

function summary(row) {
  return { status: 'candidate', directory: folder(row), candidate_sha256: hash(JSON.stringify(row)), ...row }
}

export function verify(options) {
  const plan = preflight(options)
  check(lstatSync(options.store).isDirectory(), '归档目录无效')
  const row = archived(options.store, folder(plan.pair))
  check(pairFields.every(k => plan.pair[k] === row[k]) &&
    plan.logo_sha256 === row.logo_sha256 && plan.teacher.color === row.color, '归档与申请的发行记录不符')
  verifyArchived(options.store, row)
  const result = summary(row)
  if (options.fingerprint !== undefined) check(options.fingerprint === result.candidate_sha256, '外部登记的候选指纹不符')
  return result
}

export function build(options) {
  const { store } = options
  const plan = preflight(options)
  const { pair } = plan
  check(lstatSync(store).isDirectory(), '归档目录无效')
  const lock = join(store, '.' + prefix(pair) + 'lock')
  check(!existsSync(lock), '本园正在构建或上次构建中断')
  mkdirSync(lock)
  let staging
  try {
    const final = join(store, folder(pair))
    check(!existsSync(final), '此双端版本已归档，禁止覆盖')
    const prior = history(store, pair)
    for (const old of prior) {
      check(old.brand_sha256 === pair.brand_sha256 ||
        roles.every(r => old[r + '_version'] !== pair[r + '_version']), '更换品牌必须为两端指定新版本')
    }
    staging = mkdtempSync(join(store, '.pending-'))
    const source_commit = compile(plan, staging)
    const row = { ...pair, theme_version: plan.theme_version, color: plan.teacher.color,
      logo_sha256: plan.logo_sha256, source_commit, node_version: process.version }
    Object.assign(row, digests(staging, row))
    for (const old of prior) {
      for (const role of roles) {
        const release = role + '_version'
        const digest = role + '_build_sha256'
        check(old[release] !== row[release] || old[digest] === row[digest], '同一端版本不可绑定不同产物')
      }
    }
    check(JSON.stringify(preflight(options).pair) === JSON.stringify(pair), '构建期间登记发生变化')
    writeFileSync(join(staging, 'candidate.json'), JSON.stringify(row, null, 2) + '\n', { flag: 'wx' })
    renameSync(staging, final)
    staging = undefined
    return summary(row)
  } finally {
    if (staging) rmSync(staging, { recursive: true, force: true })
    rmdirSync(lock)
  }
}
