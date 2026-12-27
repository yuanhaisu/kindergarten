// P2 arithmetic rehearsal only. No collector, trusted approvals or release decisions.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

// The method includes the measurement boundary. No inference from arbitrary field names.
const metrics = {
  main:   ['wechat-main-detail', 'bytes', 'value', 10],
  cold:   ['cold-trigger-to-stable', 'ms', 'p95', 10],
  home:   ['home-action-to-stable', 'ms', 'p95', 10],
  growth: ['growth-action-to-stable', 'ms', 'p95', 10],
  memory: ['stable-host-pss', 'KiB', 'maxSessionMedian', 15],
  cached: ['cached-apply-off-on', 'ms', 'peakPairedDelta']
}
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const ref = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value)
// Preserve exact integer sums for a two-point median scaled by up to 115%.
const count = n => Number.isSafeInteger(n) && n > 0 && n <= Number.MAX_SAFE_INTEGER / 230
const exact = (obj, keys) => obj && typeof obj === 'object' && !Array.isArray(obj) &&
  Object.keys(obj).length === keys.length && keys.every(k=>Object.hasOwn(obj,k))
const pending = reason => ({pending:reason})

// Array.every, map and flat skip holes. Inspect every input slot before computing.
function dense(array, valid = () => true) {
  if (!Array.isArray(array) || !array.length) return false
  for (let i=0; i<array.length; i++) {
    if (!Object.hasOwn(array,i) || !valid(array[i])) return false
  }
  return true
}

function stats(values) {
  const v = values.slice().sort((a,b)=>a-b)
  const n = v.length
  return {n, median:(v[Math.floor((n-1)/2)] + v[Math.floor(n/2)])/2,
    p95:v[Math.ceil(n*95/100)-1], peak:v[n-1]}
}

function summarize(name, series) {
  if (name === 'main') return {value:series[0][0]}
  if (name === 'cold') return stats(series.flat())
  if (name === 'memory') {
    const sessions = series.map(stats)
    return {sessions, maxSessionMedian:Math.max(...sessions.map(s=>s.median))}
  }
  if (name === 'cached') return {sessions:series.map(stats)}
  const warm = series.map(group=>group.slice(1))
  return {first:series.map(group=>group[0]), sessions:warm.map(stats), ...stats(warm.flat())}
}

function diagnose(name, target, row, records, controls, sheet) {
  const [method, unit, statistic, percent] = metrics[name]
  const capFields = ['method','unit','statistic','absolute']
  if (name === 'main') capFields.push('platform','reserve')
  if (!exact(target,capFields) || target.method !== method || target.unit !== unit ||
      target.statistic !== statistic || !count(target.absolute)) return pending('target')
  if (!exact(row,['method','unit','pairs']) || row.method !== method || row.unit !== unit ||
      !dense(row.pairs)) return pending('measurement')
  const pairs = row.pairs
  if (name === 'main' ? pairs.length !== 1 : pairs.length < (name === 'cold' ? 20 : 3)) return pending('sessions')
  const a = [], b = [], ids = new Set()
  for (const pair of pairs) {
    if (!exact(pair,['before','after'])) return pending('pair')
    if (pair.before?.build !== (name === 'cached' ? sheet.candidate : sheet.original) ||
        pair.after?.build !== sheet.candidate) return pending('build mismatch')
    const cached = name === 'cached'
    if (pair.before.side !== (cached ? 'off' : 'original') || pair.after.side !== (cached ? 'on' : 'candidate'))
      return pending('side mismatch')
    const id = pair.before.pairId
    if (!count(id) || id !== pair.after.pairId || ids.has(id)) return pending('pair mismatch')
    ids.add(id)
    for (const group of [pair.before,pair.after]) {
      if (!exact(group,['metric','side','pairId','build','controls','record','values']) || group.metric !== name)
        return pending('metric mismatch')
      if (group.controls !== controls || !ref(group.record) || records.get(group.record) !== 1)
        return pending('controls or duplicate record')
      if (!dense(group.values,count)) return pending('values')
    }
    const x = pair.before.values, y = pair.after.values
    if (x.length !== y.length || (['main','cold'].includes(name) && x.length !== 1) ||
        (name === 'memory' && x.length !== 20) ||
        (['home','growth'].includes(name) && x.length !== 11)) return pending('sample count')
    a.push(x)
    b.push(y)
  }
  const before = summarize(name,a), after = summarize(name,b)
  const result = {method, unit, statistic, before, after, absolute:target.absolute}
  let value, limit
  if (name === 'cached') {
    result.deltas = b.map((group,i)=>stats(group.map((on,j)=>on-a[i][j])))
    value = Math.max(...result.deltas.map(s=>s.peak))
    limit = Math.min(target.absolute,200)
  } else {
    value = after[statistic]
    result.relative = before[statistic]*(100+percent)/100
    limit = Math.min(target.absolute,result.relative)
  }
  if (name === 'main') {
    if (!count(target.platform) || !Number.isSafeInteger(target.reserve) ||
        target.reserve < 0 || target.reserve >= target.platform) return pending('capacity')
    result.remaining = target.platform-value
    result.afterReserve = result.remaining-target.reserve
    limit = Math.min(limit,target.platform-target.reserve)
  }
  return {...result,value,limit,investigate:value > limit}
}

// The pin comes from outside the worksheet. It detects edits, not fabricated provenance.
export function budget(planBytes, pin, sheet) {
  const rows = {}
  const report = {exerciseOnly:true, releaseDecision:'pending', rows}
  function missing(reason) {
    for (const name of Object.keys(metrics)) rows[name] = pending(reason)
    return report
  }
  if (!Buffer.isBuffer(planBytes) || !ref(pin) || hash(planBytes) !== pin) return missing('target digest')
  let plan
  try { plan = JSON.parse(planBytes.toString('utf8')) } catch { return missing('invalid targets') }
  if (!exact(plan,['version','productReview','engineeringReview','frozenAt','controls','targets']) ||
      !count(plan.version) || !ref(plan.productReview) || !ref(plan.engineeringReview) ||
      !count(plan.frozenAt) || !ref(plan.controls) || !plan.targets) return missing('review references')
  if (!exact(sheet,['exerciseOnly','pin','startedAt','original','candidate','measurements']) ||
      sheet.exerciseOnly !== true || sheet.pin !== pin || !count(sheet.startedAt) || plan.frozenAt >= sheet.startedAt ||
      !ref(sheet.original) || !ref(sheet.candidate) || sheet.original === sheet.candidate || !sheet.measurements)
    return missing('study binding')
  const records = new Map()
  for (const item of Object.values(sheet.measurements)) {
    if (!dense(item?.pairs)) continue
    for (const pair of item.pairs) {
      for (const id of [pair?.before?.record,pair?.after?.record]) records.set(id,(records.get(id)||0)+1)
    }
  }
  Object.assign(report,{pin, original:sheet.original, candidate:sheet.candidate})
  for (const name of Object.keys(metrics)) {
    rows[name] = diagnose(name,plan.targets[name],sheet.measurements[name],records,plan.controls,sheet)
  }
  return report
}

if (import.meta.main) {
  const [file,pin,data] = process.argv.slice(2)
  if (process.argv.length !== 5) throw Error('Expected targets.json independentSha256 worksheet.json')
  console.log(JSON.stringify(budget(readFileSync(file),pin,JSON.parse(readFileSync(data,'utf8'))),null,2))
}
