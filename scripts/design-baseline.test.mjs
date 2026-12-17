import test from 'node:test'
import assert from 'node:assert/strict'
import { catalog, decisions, impact, snapshot, validateRegistry } from './design-baseline.mjs'
import { root, read } from './dna-run/core.mjs'
import { inspect } from './dna-run/plan.mjs'
import path from 'node:path'

const rows = catalog()
const teacher = rows.filter(r=>r.app==='teacher')
const initial = read(path.join(root,'docs/design/history/teacher-r5.json'))
const registry = read(path.join(root,'docs/design/baseline-registry.json'))
const source = 'teacher/src/pages/notice/create.vue'

test('所有比较点端别、指纹、决策引用和候选源码可解析',()=>{
  validateRegistry(registry,rows)
  const broken=structuredClone(registry)
  broken.comparisons.teacher=broken.comparisons.parent
  assert.throws(()=>validateRegistry(broken,rows),/比较点无效/)
  const missing=structuredClone(registry)
  missing.revisions[0].note='docs/missing-governance-note.md'
  assert.throws(()=>validateRegistry(missing,rows),/缺少决策记录/)
})

test('同源三对象一起复查，其他页面不因局部变动而重审',()=>{
  const now = structuredClone(initial)
  now.pages[source]='other'
  assert.deepEqual(teacher.filter(r=>impact(initial,now,r.source).length).map(r=>r.id).sort(),
    ['03-notice-create','03a-notice-preview','03b-notice-templates'])
})
test('共享、网络、清单、设计与环境变化扩大复查，缺失来源不放行',()=>{
  for(const k of ['common','auth','system','inventory','design']) {
    assert.ok(teacher.every(r=>impact(initial,{...initial,[k]:'changed'},r.source).length))
  }
  assert.ok(impact(initial,initial,'unknown').length)
  assert.ok(impact(null,initial,source).length)
})
test('同一仓库相对和绝对路径给出相同的设计指纹',()=>{
  assert.deepEqual(snapshot('.', 'teacher',rows),snapshot(root,'teacher',rows))
})
test('候选不可覆盖批准，批准必须引用候选和独立的审批记录',()=>{
  const item = {app:'teacher',id:'x'}
  const rev={version:'v1',snapshot:'s1',status:'candidate',note:'review',targets:{'teacher/x':'test'}}
  const accept={...rev,version:'v2',status:'approved',from:'v1',approvedBy:'reviewer',approval:'signoff'}
  const run=rs=>decisions(rs,[item],s=>Boolean(s)).get('teacher/x')
  assert.throws(()=>run([accept]))
  assert.throws(()=>run([rev,{...accept,approval:null}]))
  assert.throws(()=>run([rev,{...accept,approval:rev.note}]))
  assert.throws(()=>run([rev,rev]))
  assert.throws(()=>run([{...rev,targets:{'teacher/y':'test'}}]))
  const state=run([rev,accept,{...rev,version:'v3',snapshot:'s3'}])
  assert.equal(state.approved.snapshot,'s1')
  assert.equal(state.candidate.snapshot,'s3')
})
test('R4 历史登记与 R5 局部候选分开，19 张摘要属于同一构建',()=>{
  const [prior,latest]=registry.revisions
  assert.equal(Object.keys(prior.targets).length,15)
  assert.equal(Object.values(prior.targets).filter(v=>['accepted','functional-pass'].includes(v)).length,8)
  assert.equal(Object.keys(latest.targets).length,8)
  assert.equal(latest.status,'candidate')
  const evidence=read(path.join(root,'docs/design/history/teacher-r5-shots.json'))
  assert.equal(evidence.build,initial.build)
  assert.equal(Object.keys(evidence.shots).length,19)
  for (const sha of Object.values(evidence.shots)) assert.match(sha,/^[a-f0-9]{64}$/)
})
test('双管理端归属与小程序守卫独立，无 DNA 页面不升级',()=>{
  for(const app of ['kindergarten-admin','platform-admin','parent','teacher']) assert.ok(rows.some(r=>r.app===app))
  for(const r of rows.filter(r=>r.kind==='nuxt')) assert.equal(r.app==='platform-admin',r.source.startsWith('admin/pages/platform/'))
  assert.ok(rows.some(r=>r.kind==='guard'))
  assert.ok(teacher.some(r=>r.kind==='noDna'&&r.status==='follow-up'))
})
test('源码未变也不将历史截图绑定新构建',()=>{
  assert.deepEqual(impact(initial,initial,source),[])
  assert.equal(inspect({}, {sha256:'new'}, {build:{sha256:'old'}}),'stale')
})
