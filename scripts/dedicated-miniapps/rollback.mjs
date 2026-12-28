import { lstatSync } from 'node:fs'
import { join } from 'node:path'
import { check, preflight, record, roles, version } from './config.mjs'
import { checkCompatibility, checkReceipt } from './issuance.mjs'
import { history, verifyArchived } from './store.mjs'

const liveFields = ['kindergarten_id', 'environment', 'revision',
  ...roles.flatMap(role => ['app_id', 'version', 'build_sha256', 'rollback_version'].map(key => role + '_' + key))]

// 只读对照平台记录、受控目录和本地包。任何结果都不改变服务器状态。
export function checkRollback(options) {
  const { store, registry, role, target, evidence: dir } = options
  check(roles.includes(role) && version(target), '回退角色或目标版本无效')
  const { pair } = preflight(options)
  const { kindergarten_id, environment } = pair
  const live = record(join(registry, environment + '-' + kindergarten_id + '.live.json'), liveFields)
  check(Number.isSafeInteger(live.revision) && live.revision >= pair.revision &&
    live.kindergarten_id === kindergarten_id && live.environment === environment &&
    roles.every(r => live[r + '_app_id'] === pair[r + '_app_id'] && live[r + '_version'] === pair[r + '_version'] &&
      /^[0-9a-f]{64}$/.test(live[r + '_build_sha256'])), '现行版本或配对与快照不符')
  const rollback = live[role + '_rollback_version']
  check(rollback, '无旧版，首发故障应关闭本园入口')
  check(target === rollback && target !== pair[role + '_version'], '指定版本不是平台返回的回退版本')
  check(lstatSync(dir).isDirectory(), '需要独立的只读证据目录')
  const archive = history(store, pair)
  const current = archive.find(row => row[role + '_version'] === live[role + '_version'])
  check(current, '现行端历史包缺失，禁止回退')
  check(current[role + '_build_sha256'] === live[role + '_build_sha256'], '现行端指纹与归档不符')
  verifyArchived(store, current)
  const builds = {}
  for (const r of roles) {
    const desired = r === role ? target : live[r + '_version']
    const row = archive.find(item => item[r + '_version'] === desired)
    check(row, '历史包缺失，禁止回退')
    if (row !== current) verifyArchived(store, row)
    const build_sha256 = row[r + '_build_sha256']
    check((build_sha256 === live[r + '_build_sha256']) === (r !== role), '回退端或现行另一端指纹不符')
    builds[r + '_build_sha256'] = build_sha256
    checkReceipt(dir, row, r)
  }
  checkCompatibility(dir, pair, builds)
  return { status: 'rollback-check-only', kindergarten_id, environment, revision: live.revision, role, target, ...builds }
}
