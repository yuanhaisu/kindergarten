import fs from 'node:fs'
import { policyInputFor } from './design-policy-input.mjs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { root, base, read, save, hash, build } from './dna-run/core.mjs'
import { inventory, inspect } from './dna-run/plan.mjs'
import { defaultEvidenceRoot, designFingerprint, tokenFingerprint, sharedFingerprint, sha256EvidenceFile } from './design-evidence.mjs'

const locks = {
  teacher: 'docs/design-previews/2026-11-19-teacher-dna-validation/teacher-dna.lock.json',
  parent: 'docs/design-previews/2026-11-13-parent-dna-opendesign/parent-dna.lock.json'
}
const admin = ['kindergarten-admin', 'platform-admin']
const local = p => read(path.join(root, p))
const digest = obj => hash(JSON.stringify(obj))
const key = r => r.app + '/' + r.id
const ignored = new Set(['.nuxt','.output','dist','node_modules','tests','.vscode','.git','coverage'])
function files(dir, prefix, skipDirs=false) {
  return fs.readdirSync(path.join(dir, prefix), { withFileTypes:true }).flatMap(e => {
    const name = prefix + '/' + e.name
    if ((!prefix.includes('/') && ignored.has(e.name)) || (skipDirs && e.isDirectory())) return []
    if (e.isSymbolicLink()) throw Error('需人工确认链接范围 ' + name)
    return e.isDirectory() ? files(dir, name) : [name]
  }).sort()
}
function content(dir, name) {
  const data = fs.readFileSync(path.join(dir, name))
  return hash(data.includes(0) ? data : data.toString().replaceAll('\r\n','\n'))
}

export function catalog() {
  const teacher = local(locks.teacher), parent = local(locks.parent)
  const list = inventory(parent, teacher, local('docs/design-evidence/guard-design-contract.json').guards)
  for (const row of list) {
    const entry = ({v1:teacher.v1, baseline:teacher.baseline, page:parent.pages, state:parent.states})[row.kind]?.[row.id]
    row.design = entry?.designSha256 ?? entry?.designSha
    row.lockCode = entry?.codeSha256
    row.manifestHash = entry?.evidence?.sha256
  }
  for (const [id,page] of Object.entries(teacher.noDna)) {
    list.push({app:'teacher', id, source:page.source, kind:'noDna', status:page.status})
  }
  for (const app of Object.keys(locks)) {
    for (const page of local(app+'/src/pages.json').pages) {
      const source = app+'/src/'+page.path+'.vue'
      if (!list.some(r=>r.source===source)) list.push({app,id:page.path,source,kind:'unregistered'})
    }
  }
  for (const source of files(root,'admin/pages').filter(p=>p.endsWith('.vue'))) {
    const app = source.startsWith('admin/pages/platform/') ? admin[1] : admin[0]
    list.push({app,id:source.slice('admin/pages/'.length,-4),source,kind:'nuxt'})
  }
  if (new Set(list.map(key)).size !== list.length) throw Error('对象标识重复')
  return list
}

// Comparison points are observations only. No lock is created or overwritten.
export function snapshot(dir, app, rows) {
  dir = path.resolve(dir)
  const mini = app in locks, project = mini ? app : 'admin'
  const sources = new Set(rows.filter(r=>r.app===app).map(r=>r.source))
  const pages = {}, external = {}, common = [], pageRoot = mini ? app+'/src/pages/' : 'admin/pages/'
  const inputs = mini ? [...files(dir,app,true).filter(p=>/^(package(?:-lock)?\.json|vite\.config\.|tsconfig\.json|uni\.config\.|\.env(?:\.|$))/.test(path.basename(p))),
    ...files(dir,app+'/src')] : files(dir,project)
  const auth = []
  for (const name of inputs) {
    if (!mini && name.startsWith(pageRoot) && name.endsWith('.vue') && !sources.has(name)) continue
    const sha = content(dir,name)
    if (sources.has(name)) {
      pages[name] = sha
      const input = policyInputFor(name)
      if (input) external[name] = content(dir, input)
    }
    if (mini && /\/src\/(api\/http|utils\/auth)\.js$/.test(name)) auth.push([name,sha])
    else if (!name.startsWith(pageRoot) || !sources.has(name)) common.push([name,sha])
  }
  const system = mini ? [sharedFingerprint(dir,app),tokenFingerprint(dir,app)] :
    ['shared-design-tokens/tokens.json',...files(dir,'shared-ui'),...files(dir,'shared-design-tokens/build')].map(p=>[p,content(dir,p)])
  const targets = rows.filter(r=>r.app===app).map(({id,source,kind,states})=>[id,source,kind,states])
  return {system:digest(system), common:digest(common), auth:digest(auth), inventory:digest(targets),
    design:mini ? designFingerprint(dir,app) : null, pages, external}
}

export function impact(old, now, source) {
  if (!old) return ['未建比较点']
  const reasons = []
  for (const [field,label] of Object.entries({system:'共享组件或 Token',common:'公共代码或环境',auth:'登录或网络',inventory:'对象清单',design:'设计参考或策略'})) {
    if ((!now[field] && field!=='design') || old[field]!==now[field]) reasons.push(label)
  }
  if (old.external?.[source] !== now.external?.[source]) reasons.push('跨目录协议内容')
  if (!now.pages[source]) reasons.push('来源未知')
  else if (old.pages?.[source]!==now.pages[source]) reasons.push('页面源码')
  return reasons
}

export function decisions(revisions, rows, exists) {
  const history = new Map(rows.map(r=>[key(r),{}]))
  const versions = new Set()
  for (const rev of revisions) {
    if (typeof rev.version!=='string' || !/^[a-z0-9-]+$/.test(rev.version) || versions.has(rev.version) || !exists(rev.note) ||
      !Object.keys(rev.targets).length || !['candidate','approved','historical'].includes(rev.status)) throw Error('无效版本或缺少决策记录 '+rev.version)
    versions.add(rev.version)
    if (rev.status==='approved' && (!rev.approvedBy?.trim() || !exists(rev.approval))) throw Error('缺少批准依据')
    for (const [id, result] of Object.entries(rev.targets)) {
      if (!history.has(id) || !result?.trim()) throw Error('对象或结论无效 '+id)
      const state = history.get(id)
      const record = {version:rev.version, note:rev.note, result}
      if (rev.status==='candidate') {
        if (!rev.snapshot || !/^[a-z0-9-]+$/.test(rev.snapshot) || !exists('docs/design/history/'+rev.snapshot+'.json')) throw Error('缺少候选比较点')
        record.snapshot=rev.snapshot
      }
      if (rev.status==='approved') {
        if (!state.candidate || state.candidate.version!==rev.from) throw Error('批准必须引用对应候选 '+id)
        if (rev.approval===state.candidate.note) throw Error('批准依据不可直接使用候选说明')
        state.approved = {...record, snapshot:state.candidate.snapshot, approval:rev.approval, approvedBy:rev.approvedBy, from:rev.from}
        delete state.candidate
      } else state[rev.status] = record
    }
  }
  return history
}

function evidence(row, session) {
  if (!row.manifest) return '未登记'
  try {
    const file = path.join(root,row.manifest)
    if (!fs.existsSync(file)) return '缺清单'
    if (row.manifestHash && sha256EvidenceFile(file)!==row.manifestHash) return '清单指纹不符'
    const target = read(file).targets.find(t=>t.targetId===row.id && t.surface===row.app)
    if (!target) return '缺对象'
    if (target.source!==row.source || !row.states?.length) return '对象需复核'
    if (!session || target.build?.sourceSha256!==session.source) return '构建待更新'
    return inspect(row,session,target,process.env.DESIGN_EVIDENCE_ROOT || defaultEvidenceRoot(root))
  } catch { return '文件异常' }
}

export function validateRegistry(registry, rows) {
  const history = decisions(registry.revisions,rows,p=>typeof p==='string' && /^docs\//.test(p) &&
    !p.includes('..') && fs.existsSync(path.join(root,p)) && fs.statSync(path.join(root,p)).isFile())
  const points = new Map()
  function point(ref,app) {
    if (!ref || !/^[a-z0-9-]+$/.test(ref)) throw Error('缺少比较点 '+app)
    if (!points.has(ref)) points.set(ref,local('docs/design/history/'+ref+'.json'))
    const data=points.get(ref)
    const valid=v=>typeof v==='string' && /^[a-f0-9]{64}$/.test(v)
    if (data.app!==app || !Object.keys(data.pages).length ||
        ![data.system,data.common,data.inventory,data.auth,...Object.values(data.pages)].every(valid) ||
        (app in locks && !valid(data.design))) throw Error('比较点无效 '+ref)
    return data
  }
  for (const app of [...Object.keys(locks),...admin]) point(registry.comparisons[app],app)
  const byId = new Map(rows.map(r=>[key(r),r]))
  for (const rev of registry.revisions.filter(r=>r.status==='candidate')) {
    for (const id of Object.keys(rev.targets)) {
      const row=byId.get(id)
      if (!point(rev.snapshot,row.app).pages[row.source]) throw Error('版本缺少对应源码 '+id)
    }
  }
  return {history,points}
}

export function report() {
  const rows = catalog()
  const registry = local('docs/design/baseline-registry.json')
  const {history,points} = validateRegistry(registry,rows)
  const result = {}
  for (const app of [...Object.keys(locks),...admin]) {
    const ref = registry.comparisons[app]
    const old = points.get(ref)
    const now = snapshot(root,app,rows)
    let session, reason
    if (app in locks) {
      try {
        const b = build(app), stamp = local(app+'/dist/build/mp-weixin/design-build.json')
        if (stamp.createdAt!==b.session || stamp.sourceSha256!==b.source) throw Error('构建不一致')
        session = {sha256:stamp.sha256, createdAt:b.session, source:b.source}
      } catch(e) { reason=e.message.split('\n')[0] }
    }
    const targets = rows.filter(r=>r.app===app).map(row=>{
      const versions = history.get(key(row))
      const changes = impact(old,now,row.source)
      for (const version of [versions.approved,versions.candidate].filter(Boolean)) {
        const point = points.get(version.snapshot)
        version.changes = impact(point,now,row.source)
      }
      const code = now.pages[row.source]
      const check=evidence(row,session)
      return {id:row.id, source:row.source, states:row.states, kind:row.kind, ...versions,
        dna:{lock:row.status ?? '未登记', design:row.design, current:'待正式检查'},
        consistency:row.lockCode && code ? (row.lockCode===code?'锁内源码相同':'与锁内源码不同，需复核') : '无源码对照',
        interaction:versions.candidate ? '候选记录 · '+versions.candidate.result : '未登记本轮补测',
        evidence:check, changes, manifest:row.manifest,
        review:changes.length ? '复查变化' : check==='recorded' ? '核验正式门禁' : '无新增影响，按证据缺口安排复验'}
    })
    result[app] = {comparison:ref, buildError:reason, session, targets}
  }
  return result
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  if (process.argv[2]==='snapshot') {
    const app=process.argv[3]
    if (![...Object.keys(locks),...admin].includes(app)) throw Error('请指定端别')
    save(path.join(base,app+'-comparison.json'),{app,...snapshot(root,app,catalog())})
    console.log('仅生成本地比较点 _verify/dna-run/'+app+'-comparison.json')
  } else {
    const data = report()
    save(path.join(base,'baselines.json'),data)
    for (const [app,side] of Object.entries(data)) {
      const rows=side.targets
      console.log(app,side.comparison,rows.length+' 对象，影响 '+rows.filter(r=>r.changes.length).length+'，历史登记的候选 '+rows.filter(r=>r.candidate).length,[...new Set(rows.flatMap(r=>r.changes))].join('、'),side.buildError??'')
      for (const r of rows.filter(r=>r.candidate)) console.log(' ',r.id,r.candidate.version,r.interaction,'· 正式证据',r.evidence)
    }
    console.log('详见 _verify/dna-run/baselines.json。候选登记不代表当前构建已通过。影响范围用于安排复查，正式验收另计。')
  }
}
