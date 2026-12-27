import { strict as assert } from 'node:assert'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { budget } from './budget.mjs'

const sha = input => createHash('sha256').update(input).digest('hex')

// Arithmetic fixtures only. These deliberately round numbers are not product targets.
function example() {
  const controls = sha('synthetic lab')
  const plan = {
    version:1, productReview:sha('mock product'), engineeringReview:sha('mock engineering'),
    controls, frozenAt:1, targets:{}
  }
  const sheet = {exerciseOnly:true, startedAt:2, original:sha('old'), candidate:sha('new'), measurements:{}}
  let index = 0
  function add(name,method,unit,statistic,sessions,n,result) {
    const group = (pairId,side,values)=>({
      metric:name, side, pairId, build:side==='original' ? sheet.original : sheet.candidate,
      controls, record:sha(String(index++)), values
    })
    plan.targets[name] = {method,unit,statistic,absolute:500}
    sheet.measurements[name] = {method,unit,pairs:Array.from({length:sessions},(_,i)=>({
      before:group(i+1,name==='cached' ? 'off' : 'original',Array(n).fill(100)),
      after:group(i+1,name==='cached' ? 'on' : 'candidate',Array(n).fill(result))
    }))}
  }
  add('main','wechat-main-detail','bytes','value',1,1,110)
  Object.assign(plan.targets.main,{platform:125,reserve:15})
  add('cold','cold-trigger-to-stable','ms','p95',20,1,110)
  add('home','home-action-to-stable','ms','p95',3,11,110)
  add('growth','growth-action-to-stable','ms','p95',3,11,110)
  add('memory','stable-host-pss','KiB','maxSessionMedian',3,20,115)
  add('cached','cached-apply-off-on','ms','peakPairedDelta',3,1,300)
  function freeze() {
    const bytes = Buffer.from(JSON.stringify(plan))
    const pin = sheet.pin = sha(bytes)
    return ()=>budget(bytes,pin,sheet)
  }
  return {plan,sheet,freeze}
}

test('strictest main budget includes capacity, reserve, absolute and relative constraints',()=>{
  const {plan,sheet,freeze} = example()
  const run = freeze()
  const report = run()
  assert.equal(report.releaseDecision,'pending')
  assert.equal(report.exerciseOnly,true)
  for (const row of Object.values(report.rows)) assert.equal(row.investigate,false)
  assert.equal(report.rows.main.afterReserve,0)
  sheet.measurements.main.pairs[0].after.values[0]++
  assert.equal(run().rows.main.investigate,true)
  plan.targets.main.reserve = 17
  assert.equal(freeze()().rows.main.limit,108)
  plan.targets.main.absolute = 107
  assert.equal(freeze()().rows.main.limit,107)
  delete plan.targets.main.reserve
  assert(freeze()().rows.main.pending)
})

test('nearest rank cold P95, separate first and warm points, stable PSS excludes isolated peaks',()=>{
  const {sheet,freeze} = example()
  const {cold,home,growth,memory} = sheet.measurements
  cold.pairs[0].after.values[0] = 300
  for (const p of home.pairs) p.after.values[0] = 999
  growth.pairs[2].after.values[1] = growth.pairs[2].after.values[2] = 111
  memory.pairs[0].after.values[0] = 600
  const run = freeze()
  const r = run().rows
  assert.equal(r.cold.value,110)
  assert.equal(r.cold.after.peak,300)
  assert.equal(r.home.after.n,30)
  assert.equal(r.home.after.peak,110)
  assert.deepEqual(r.home.after.first,[999,999,999])
  assert.equal(r.growth.investigate,true)
  assert.equal(r.memory.value,115)
  assert.equal(r.memory.after.sessions[0].peak,600)
  memory.pairs[1].after.values.fill(116)
  assert.equal(run().rows.memory.investigate,true)
})

test('cached work uses paired differences, not difference of peaks or tab latency',()=>{
  const {sheet,plan,freeze} = example()
  const first = sheet.measurements.cached.pairs[0]
  first.before.values = [100,500]
  first.after.values = [301,501]
  assert.equal(freeze()().rows.cached.value,201)
  assert.equal(freeze()().rows.cached.investigate,true)
  plan.targets.cached.absolute = 190
  assert.equal(freeze()().rows.cached.limit,190)
  first.before.build = sheet.original
  assert(freeze()().rows.cached.pending)
})

test('digest, chronology, approvals and exercise marker must all be present',()=>{
  const {plan,sheet,freeze} = example()
  const run = freeze()
  const allPending = report=>assert(Object.values(report.rows).every(row=>row.pending && !('investigate' in row)))
  plan.targets.main.absolute++
  allPending(budget(Buffer.from(JSON.stringify(plan)),sheet.pin,sheet))
  sheet.pin = sha('other plan')
  allPending(run())
  plan.frozenAt = sheet.startedAt
  allPending(freeze()())
  plan.frozenAt = 1
  sheet.exerciseOnly = false
  allPending(freeze()())
  sheet.exerciseOnly = true
  delete plan.engineeringReview
  allPending(freeze()())
  allPending(budget())
  allPending(budget(Buffer.from('{'),sha('{'),sheet))
})

test('missing, mixed and replayed measurements are pending on both sides of a collision',()=>{
  const {plan,sheet,freeze} = example()
  const {main,cold,home,growth,memory,cached} = sheet.measurements
  const run = freeze()
  home.pairs[0].before.record = growth.pairs[1].after.record
  cold.pairs.pop()
  memory.pairs[2].after.values.pop()
  cached.pairs[1].before.controls = sha('different network')
  main.pairs[0].before.values = [0]
  for (const row of Object.values(run().rows)) assert(row.pending)
  home.pairs = home.pairs.slice(1)
  assert.equal(run().rows.home.pending,'sessions')
  delete plan.targets.cold
  delete sheet.measurements.main
  const missing = freeze()().rows
  assert.equal(missing.cold.pending,'target')
  assert.equal(missing.main.pending,'measurement')
})

test('observations, alternate sources, statistics and units cannot replace required measurements',()=>{
  const {plan,sheet,freeze} = example()
  const {main,home,cold,memory,cached} = sheet.measurements
  const run = freeze()
  for (const wrong of ['directory-bytes','wechat-preview-total']) {
    main.method = wrong
    assert(run().rows.main.pending)
  }
  home.method = 'layout-anchor'
  cold.method = 'launch-to-show'
  cached.method = 'tab'
  memory.unit = 'MiB'
  plan.targets.growth.statistic = 'median'
  for (const row of Object.values(freeze()().rows)) assert(row.pending)
  for (const sheet of [{observationOnly:true},{batch:85,releaseDecision:'pending',pooled:{}}]) {
    assert(Object.values(budget(Buffer.from(JSON.stringify(plan)),sha(JSON.stringify(plan)),sheet).rows).every(row=>row.pending))
  }
})

test('pair shape, baseline identity and same-session replay are not interchangeable',()=>{
  const {sheet,freeze} = example()
  const run = freeze()
  const {main,home,growth,memory,cached} = sheet.measurements
  main.pairs[0].after.build = sheet.original
  home.pairs[0].after.values.pop()
  growth.pairs[0].before.values[1] = '100'
  memory.pairs[2] = structuredClone(memory.pairs[0])
  cached.pairs[2].after.values.push(300)
  const rows = run().rows
  for (const key of ['main','home','growth','memory','cached']) assert(rows[key].pending)
  assert.equal(rows.cold.value,110)
  sheet.candidate = sheet.original
  assert(Object.values(run().rows).every(row=>row.pending==='study binding'))
})

test('same build does not permit exchanging the off and on observations',()=>{
  const {sheet,freeze} = example()
  const run = freeze()
  const pairs = sheet.measurements.cached.pairs
  for (const p of pairs) p.after.values[0]++
  assert.equal(run().rows.cached.value,201)
  for (const p of pairs) [p.before,p.after] = [p.after,p.before]
  assert.deepEqual(run().rows.cached,{pending:'side mismatch'})
})

test('swapping rows between home and growth invalidates both measurements',()=>{
  const {sheet,freeze} = example()
  const run = freeze()
  const {home,growth} = sheet.measurements
  for (const p of home.pairs) p.after.values.fill(400)
  assert.equal(run().rows.home.investigate,true)
  ;[home.pairs,growth.pairs] = [growth.pairs,home.pairs]
  const {rows} = run()
  for (const name of ['home','growth']) assert.deepEqual(rows[name],{pending:'metric mismatch'})
})

test('a counterpart cannot move between pairs and pair IDs may not repeat within one metric',()=>{
  const {sheet,freeze} = example()
  const run = freeze()
  const [a,b] = sheet.measurements.cached.pairs
  a.after.values[0] = 301
  b.before.values[0] = 501
  b.after.values[0] = 250
  assert.equal(run().rows.cached.value,201)
  ;[a.after,b.after] = [b.after,a.after]
  assert.deepEqual(run().rows.cached,{pending:'pair mismatch'})
  a.after.pairId = b.before.pairId = a.before.pairId
  assert.deepEqual(run().rows.cached,{pending:'pair mismatch'})
})

test('empty slots, including inherited elements, cannot supply measurements or pairs',()=>{
  for (const side of ['before','after']) {
    const {sheet,freeze} = example()
    const run = freeze()
    for (const row of Object.values(sheet.measurements)) {
      const group = row.pairs[0][side]
      group.values = Array(group.values.length)
    }
    for (const row of Object.values(run().rows)) assert.deepEqual(row,{pending:'values'})
  }
  const {sheet,freeze} = example()
  const {home,cold} = sheet.measurements
  function inheritOne(array) {
    const proto = array.slice()
    delete array[0]
    Object.setPrototypeOf(array,proto)
  }
  inheritOne(home.pairs[0].after.values)
  inheritOne(cold.pairs)
  const {rows} = freeze()()
  assert.deepEqual(rows.home,{pending:'values'})
  assert.deepEqual(rows.cold,{pending:'measurement'})
})
