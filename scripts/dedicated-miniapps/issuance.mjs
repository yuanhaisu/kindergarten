import { lstatSync } from 'node:fs'
import { join } from 'node:path'
import { application, check, hash, record, roles, version } from './config.mjs'
import { history, verify, verifyArchived } from './store.mjs'

function evidence(dir, file, expected, extra = []) {
  const row = record(join(dir, file), [...Object.keys(expected), ...extra])
  check(Object.keys(expected).every(k => row[k] === expected[k]), '外部发行证据不匹配')
  return row
}

function past(value) {
  if (typeof value !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/.test(value)) return false
  // Date.parse 会自动把非闰年 2 月 29 日推进到 3 月。按原时区的墙钟值复核日期和时分秒。
  const instant = Date.parse(value)
  const local = value.slice(0, 19)
  return instant > 0 && instant <= Date.now() && new Date(local + 'Z').toISOString().startsWith(local)
}

export function checkReceipt(dir, row, role) {
  const { kindergarten_id, environment, teacher_app_id, parent_app_id, brand_version, brand_sha256 } = row
  const { logo, color, ...app } = application(row, role, row.color)
  evidence(dir, 'brand-' + kindergarten_id + '-' + brand_version + '.json',
    { kindergarten_id, environment, teacher_app_id, parent_app_id, brand_version, brand_sha256 })
  const receipt = evidence(dir, app.app_id + '.' + app.release_version + '.json',
    { ...app, build_sha256: row[role + '_build_sha256'] }, ['review_ref', 'published_at'])
  check(version(receipt.review_ref) && past(receipt.published_at), '需人工核实审核与实际发布时间')
}

export function checkCompatibility(dir, pair, builds) {
  const { kindergarten_id, environment } = pair
  const compat = evidence(dir, 'compat-' + builds.teacher_build_sha256 + '-' + builds.parent_build_sha256 + '.json',
    { kindergarten_id, environment, ...builds, compatible: true }, ['checked_at', 'evidence_ref'])
  check(version(compat.evidence_ref) && past(compat.checked_at), '缺少两端兼容记录')
}

function candidate(options) {
  const { evidence: dir, fingerprint } = options
  check(lstatSync(dir).isDirectory(), '需要独立的只读证据目录')
  check(/^[0-9a-f]{64}$/.test(fingerprint), '需要独立保存的候选指纹')
  const row = verify(options)
  return { row, archive: history(options.store, row) }
}

export function checkPublication(options) {
  const { evidence: dir, fingerprint } = options
  const { row } = candidate(options)
  for (const role of roles) checkReceipt(dir, row, role)
  const { kindergarten_id, environment, teacher_build_sha256, parent_build_sha256 } = row
  const builds = { teacher_build_sha256, parent_build_sha256 }
  checkCompatibility(dir, row, builds)
  return { status: 'publication-check-only', kindergarten_id, environment, candidate_sha256: fingerprint, ...builds }
}

// 新包先做兼容实测，实发后再按端核验审核记录。只比对受控计划，不写入发行目录。
export function checkUpgrade(options) {
  const { evidence: dir, store, previous, fingerprint } = options
  const { row: after, archive } = candidate(options)
  const before = archive.find(row => hash(JSON.stringify(row)) === previous)
  check(before && before.revision <= after.revision, '升级前的同园候选指纹或修订无效')
  verifyArchived(store, before)
  const { kindergarten_id, environment } = after
  const plan = { kindergarten_id, environment, teacher_before: before.teacher_build_sha256,
    teacher_after: after.teacher_build_sha256, parent_before: before.parent_build_sha256,
    parent_after: after.parent_build_sha256 }
  const changed = roles.filter(role => plan[role + '_before'] !== plan[role + '_after'])
  check(changed.length, '未指定升级版本')
  for (const role of roles) checkReceipt(dir, before, role)
  for (const role of changed) evidence(dir, 'upgrade-' + plan[role + '_after'] + '.json', plan)
  const combinations = []
  const builds = role => changed.includes(role) ? [before, after] : [before]
  for (const teacher of builds('teacher')) for (const parent of builds('parent')) {
    const pair = { teacher_build_sha256: teacher.teacher_build_sha256, parent_build_sha256: parent.parent_build_sha256 }
    checkCompatibility(dir, after, pair)
    combinations.push({ teacher_version: teacher.teacher_version, parent_version: parent.parent_version, ...pair })
  }
  return { status: 'upgrade-check-only', kindergarten_id, environment, previous_sha256: previous,
    candidate_sha256: fingerprint, combinations }
}
