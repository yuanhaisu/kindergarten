import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { clearAuth, clearScopedCaches, setToken, setUser } from '../../parent/src/utils/auth.js'
import { setCurrentStudentId } from '../../parent/src/utils/currentStudent.js'
import { createTrial, readable } from './runtime.mjs'

const tokens = readFileSync(new URL('../../shared-design-tokens/build/scss/tokens-parent.scss', import.meta.url), 'utf8')
const pick = name => tokens.match(new RegExp('\\$color-' + name + ': (#[0-9A-Fa-f]{6});'))[1]
const dark = pick('identity-dna-pine')
const light = pick('text-on-brand')
const other = pick('identity-dna-pine-soft')
const profile = { school: 1, revision: 1, schema: 1, kit: 'forest@1', logo: 'logo1', primary: other }
const kits = ['classic@1','forest@1']

function setup(t, supported = kits) {
  const data = new Map()
  globalThis.uni = {
    getStorageSync: key => data.get(key),
    setStorageSync: (key, value) => data.set(key, value),
    removeStorageSync: key => data.delete(key)
  }
  t.after(() => { clearAuth(); delete globalThis.uni })
  function enter(id) {
    setToken('test')
    setUser({ roles: [{ kindergarten_id: id }] })
    clearScopedCaches()
    setCurrentStudentId(1)
  }
  enter(1)
  let clock = 0
  const assets = new Map([
    ['logo1', { school: 1, purpose: 'logo', public: true, until: 10 }],
    ['cross', { school: 2, purpose: 'cover', public: true, until: 10 }],
    ['private', { school: 1, purpose: 'cover', public: false, until: 10 }]
  ])
  const grants = new Map([[1,kits],[2,kits]])
  const trial = createTrial({ assets, grants, supported, defaultColor: dark, now: () => clock, ttl: 5 })
  return { trial, enter, grants, advance: time => { clock = time } }
}

test('TC-MT-0003 未注册或越界覆盖被拒绝，合法输入复制后冻结', t => {
  const {trial} = setup(t)
  for (const patch of [
    { script:'run()' }, { home:'bad' }, { kit:'constructor' }, { school:2 },
    { primary:{} }, { name:[] }, { schema:2 }, { revision:0 }
  ]) assert.equal(trial.begin()({ ...profile, ...patch }), false)
  const draft = { ...profile }
  assert(trial.begin()(draft))
  draft.primary = light
  assert(trial.activate())
  assert.equal(trial.read().active.primary, other)
  assert(Object.isFrozen(trial.read().active))
})

test('TC-MT-0004 跨园、私有及用途不符拒绝，撤销清除当前、待生效和缓存', t => {
  const {trial} = setup(t)
  for (const cover of ['cross','private','logo1','unknown']) {
    assert.equal(trial.begin()({ ...profile, cover }), false)
  }
  assert(trial.begin()(profile))
  assert(trial.activate())
  assert(trial.begin()({ ...profile, revision: 2 }))
  trial.revokeAsset('logo1')
  assert.equal(trial.read().active.logo, undefined)
  assert.equal(trial.offlineCandidate().logo, undefined)
  assert.equal(trial.read().pending, null)
  assert.equal(trial.begin()({ ...profile, revision: 3 }), false)
})

test('TC-MT-0005 浅主色与缺图只验证降级映射，不推断页面可读性', t => {
  const {trial} = setup(t)
  assert(!readable(light))
  assert(trial.begin()({ ...profile, primary: light, name:'长名称'.repeat(30) }))
  assert(trial.activate())
  assert.equal(trial.read().active.primary, dark)
  assert.equal(trial.read().active.cover, undefined)
})

test('TC-MT-0006 旧请求后到、修订倒退、在途操作与统一切换', t => {
  const {trial} = setup(t)
  const late = trial.begin()
  assert(trial.begin()(profile))
  assert.equal(late({ ...profile, revision: 3 }), false)
  for (const state of ['editing','uploading','submitting']) {
    assert.equal(trial.activate({ [state]:true }), false)
    assert.equal(trial.read().active.effective, 'classic@1')
  }
  assert(trial.activate())
  assert.equal(trial.read().active.home, 'ForestHome')
  assert.equal(trial.read().active.growth, 'GrowthTimeline')
  assert.equal(trial.begin()(profile), false)
})

test('TC-MT-0007 同园换孩保留品牌，跨园、退出及切回后拒绝旧结果', t => {
  const {trial,enter} = setup(t)
  assert(trial.begin()(profile))
  assert(trial.activate())
  assert(trial.beginPreview()('old'))
  const late = trial.beginPreview()
  setCurrentStudentId(2)
  assert.equal(late('old'), false)
  assert.equal(trial.read().preview, null)
  assert.equal(trial.read().active.logo, 'logo1')
  const old = trial.begin()
  enter(2)
  assert.equal(trial.offlineCandidate().logo, undefined)
  assert.equal(trial.read().active.school, 2)
  enter(1)
  assert.equal(old(profile), false)
  assert.equal(trial.read().active.logo, undefined)
  const request = trial.begin()
  clearAuth()
  assert.equal(request(profile), false)
  assert.equal(trial.read().active, null)
  assert.equal(trial.offlineCandidate(), null)
})

test('TC-MT-0008 旧构建、断网缓存、过期素材和套件权益撤销', t => {
  const {trial,advance,grants} = setup(t, ['classic@1'])
  assert(trial.begin()(profile))
  assert(trial.activate())
  assert.equal(trial.read().active.effective, 'classic@1')
  assert.equal(trial.read().active.fallback, true)
  assert.equal(trial.offlineCandidate().logo, 'logo1')
  advance(5)
  assert.equal(trial.offlineCandidate().logo, undefined)
  advance(10)
  assert.equal(trial.read().active.logo, undefined)
  assert.equal(trial.begin()({ ...profile, revision:2 }), false)
  grants.set(1, ['classic@1'])
  assert.equal(trial.begin()({ school:1, schema:1, kit:'forest@1', revision:3 }), false)
})

test('TC-MT-0008 失去园所范围后阻断离线缓存和迟到预览', t => {
  const {trial,grants} = setup(t)
  assert(trial.begin()(profile))
  assert(trial.activate())
  const pending = trial.beginPreview()
  grants.delete(1)
  assert.equal(trial.read().active, null)
  assert.equal(trial.offlineCandidate(), null)
  assert.equal(pending('old'), false)
})

test('TC-MT-0004 撤销后清除预览、拒绝在途及新请求重用', t => {
  const {trial} = setup(t)
  assert(trial.beginPreview()('logo1'))
  const late = trial.beginPreview()
  trial.revokeAsset('logo1')
  assert.equal(trial.read().preview, null)
  assert.equal(late('logo1'), false)
  assert.equal(trial.beginPreview()('logo1'), false)
})

test('TC-MT-0007 同园换孩 A-B-A 旧票据不能回填', t => {
  const {trial} = setup(t)
  const late = trial.beginPreview()
  for (const id of [2,1]) {
    setCurrentStudentId(id)
    trial.studentChanged()
  }
  assert.equal(late('previous'), false)
  assert.equal(trial.read().preview, null)
})

test('TC-MT-0008 权限恢复后不接受无权限时生成的回调', t => {
  const {trial,grants} = setup(t)
  grants.delete(1)
  const submit = trial.begin()
  const preview = trial.beginPreview()
  grants.set(1, kits)
  assert.equal(submit(profile), false)
  assert.equal(preview('old'), false)
  assert.equal(trial.begin()(profile), true)
  assert(trial.activate())
})

// Deterministic interleavings. Each promise is released explicitly; no sleeps or network.
function race(callback, value) {
  const { promise, resolve } = Promise.withResolvers()
  const completed = promise.then(() => callback(value))
  return () => { resolve(); return completed }
}

function orders(items) {
  if (!items.length) return [[]]
  return items.flatMap((item, i) =>
    orders(items.filter((_, j) => i !== j)).map(rest => [item, ...rest]))
}

test('TC-MT-0006 三个并发配置响应的六种顺序只接受最后发起的一次', async t => {
  const {trial} = setup(t)
  let revision = 0
  for (const order of orders([0,1,2])) {
    const before = trial.read().active
    const replies = [0,1,2].map(() => race(trial.begin(), { ...profile, revision: ++revision }))
    for (const index of order) {
      assert.equal(await replies[index](), index === 2, String(order))
      assert.equal(trial.activate({ uploading:true }), false)
      assert.equal(trial.read().active, before)
    }
    assert(trial.activate())
    assert.equal(trial.read().active.revision, revision)
    assert.equal(trial.activate(), false)
  }
})

test('TC-MT-0006 多个上传与表单交叠只在全部结束后统一生效', async t => {
  const {trial} = setup(t)
  const old = trial.read().active
  const uploadA = trial.hold()
  const uploadB = trial.hold()
  const edit = trial.hold()
  const first = race(trial.begin(),profile)
  assert(await first())
  assert(!trial.activate())
  assert(trial.begin()({ ...profile, revision:2 }))
  for (const release of [uploadB,uploadB,edit]) {
    release()
    assert(!trial.activate())
    assert.equal(trial.read().active,old)
  }
  uploadA()
  assert(trial.activate())
  assert.equal(trial.read().active.revision,2)
  assert.equal(trial.offlineCandidate(),trial.read().active)
})

test('TC-MT-0007 轮换保留同园请求，跨园 A-B-A 和退出使并发请求失效', async t => {
  const {trial,enter} = setup(t)
  const pending = race(trial.begin(), profile)
  setToken('renewed',true)
  assert(await pending())
  assert(trial.activate())
  for (const reset of [() => {enter(2); enter(1)}, () => {clearAuth(); enter(1)}]) {
    const old = race(trial.begin(), { ...profile, revision:3 })
    const media = race(trial.beginPreview(), 'old')
    const release = trial.hold()
    reset()
    const editing = trial.hold()
    release()
    assert(trial.begin()({ ...profile, revision:2 }))
    assert(!trial.activate())
    assert.deepEqual(await Promise.all([old(),media()]),[false,false])
    assert.equal(trial.read().preview,null)
    editing()
    assert(trial.activate())
    assert.equal(trial.read().active.revision,2)
  }
})

test('TC-MT-0004 资源撤销优先于在途操作和并发配置', async t => {
  const {trial} = setup(t)
  assert(trial.begin()(profile))
  assert(trial.activate())
  const release = trial.hold()
  const late = race(trial.begin(), { ...profile, revision:2 })
  const preview = race(trial.beginPreview(), 'logo1')
  trial.revokeAsset('logo1')
  assert.equal(trial.read().active.logo,undefined)
  assert.equal(trial.offlineCandidate().logo,undefined)
  assert.deepEqual(await Promise.all([preview(),late()]),[false,false])
  release()
  assert(!trial.activate())
})

test('TC-MT-0008 较新配置无效时旧请求不得恢复，过期缓存只影响候选', async t => {
  const {trial,advance} = setup(t)
  assert(trial.begin()(profile))
  assert(trial.activate())
  const before = trial.read().active
  const late = race(trial.begin(),{ ...profile, revision:2 })
  assert.equal(trial.begin()({ ...profile, revision:3, schema:42 }),false)
  assert.equal(await late(),false)
  advance(5)
  assert.equal(trial.offlineCandidate().fallback,true)
  assert.equal(trial.read().active,before)
  assert(!trial.activate())
})

const seed = Number(process.env.KIT_SEED ?? 314159)
assert(Number.isSafeInteger(seed) && seed >= 0 && seed <= 0xffffffff, 'KIT_SEED must be uint32')

test('TC-MT-0006/0007 可重放并发序列 KIT_SEED=' + seed, async t => {
  const { trial, enter } = setup(t)
  let rng = seed
  function next(n) {
    rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0
    return Math.floor(rng / 4294967296 * n)
  }
  const trace = []
  const requests = []
  const holds = []
  let school = 1
  let latest = 0
  let activeRevision = 0
  let queuedRevision = 0
  try {
    for (let step = 1; step <= 1000; step++) {
      const event = next(12)
      if (event < 4 || (event < 7 && requests.length === 0)) {
        latest = step
        trace.push(['begin',step,school])
        requests.push({ ticket:step, reply:race(trial.begin(), {
          school, schema:1, kit: step % 2 ? 'forest@1' : 'classic@1', revision:step
        }) })
      } else if (event < 7) {
        const [{ticket,reply}] = requests.splice(next(requests.length),1)
        trace.push(['reply',ticket])
        assert.equal(await reply(),ticket === latest)
        if (ticket === latest) queuedRevision = ticket
      } else if (event === 7) {
        trace.push(['hold',step])
        holds.push({id:step, release:trial.hold()})
      } else if (event === 8 && holds.length) {
        const [{id,release}] = holds.splice(next(holds.length),1)
        trace.push(['release',id])
        release()
      } else if (event === 9) {
        school = 3 - school
        trace.push(['enter',school])
        enter(school)
        holds.length = 0
        latest = activeRevision = queuedRevision = 0
      } else {
        trace.push(['activate'])
        const canActivate = queuedRevision !== 0 && holds.length === 0
        assert.equal(trial.activate(),canActivate)
        if (canActivate) {
          activeRevision = queuedRevision
          queuedRevision = 0
        }
      }
      const {active,pending} = trial.read()
      assert.equal(active.school, school)
      assert.equal(active.revision, activeRevision)
      assert.equal(active.home,activeRevision % 2 ? 'ForestHome' : 'ClassicHome')
      assert.equal(active.growth,activeRevision % 2 ? 'GrowthTimeline' : 'GrowthFeed')
      assert.equal(pending?.revision ?? 0, queuedRevision)
      if (pending) assert.equal(pending.school,school)
    }
  } catch (error) {
    throw new Error('KIT_SEED=' + seed + ' step=' + trace.length +
      ' latest events=' + JSON.stringify(trace.slice(-30)), {cause:error})
  }
})
