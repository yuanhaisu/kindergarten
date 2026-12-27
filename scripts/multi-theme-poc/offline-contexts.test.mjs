import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  clearAuth, clearScopedCaches, getSessionVersion, setToken, setUser
} from '../../parent/src/utils/auth.js'
import { getCurrentStudentId, setCurrentStudentId } from '../../parent/src/utils/currentStudent.js'
import { sha } from './evidence.mjs'
import { createTrial } from './runtime.mjs'
import { presentation } from './registry.mjs'
import { verifyContexts } from './offline/contexts.mjs'

const tokens = readFileSync(new URL('../../shared-design-tokens/build/scss/tokens-parent.scss', import.meta.url), 'utf8')
const pine = tokens.match(/\$color-identity-dna-pine: (#[0-9A-Fa-f]{6});/)[1]
const profile = { schema:1, school:1, revision:1, kit:'forest@1', logo:'emblem', primary:pine }
const like = {kind:'like', target:'record-a'}
const view = {kind:'preview', target:'media-a'}
const controls = [like, view]
const kits = ['classic@1', 'forest@1']
const configHash = data => sha(JSON.stringify([data.name, data.logo, data.cover, data.primary]))
const attempt = (source, action = view) => ({source, action})

// These are synthetic audit labels. The current trial itself does not know
// AppID, pairing, actor, permission generations or the bytes behind an asset.
function fixture(t, legacy = false) {
  const storage = new Map()
  globalThis.uni = {
    getStorageSync: key => storage.get(key),
    setStorageSync: (key, value) => storage.set(key, value),
    removeStorageSync: key => storage.delete(key)
  }
  t.after(() => { clearAuth(); delete globalThis.uni })
  let selection = 1
  let authority = 1
  function enter(school) {
    setToken('trial')
    setUser({roles:[{kindergarten_id:school}]})
    clearScopedCaches()
    setCurrentStudentId(1)
  }
  enter(1)
  const grants = new Map([[1,kits],[2,kits]])
  const logo = {school:1, purpose:'logo', public:true, until:100, bytes:'approved-emblem'}
  const trial = createTrial({
    grants, assets:new Map([['emblem',logo]]), supported:legacy ? ['classic@1'] : kits,
    defaultColor:pine, now:() => 10, ttl:5
  })
  const scope = () => ({
    owner:{ env:'lab', school:1, role:'parent', app:'parent-a', pair:1, build:sha(legacy ? 'v1' : 'v2') },
    account:1, session:getSessionVersion(), student:getCurrentStudentId(),
    selection, authority, request:1
  })
  const select = id => {
    setCurrentStudentId(id)
    selection++
    trial.studentChanged()
  }
  const reference = (id, overrides = {}) => ({
    id, scope:scope(), verified:true, allowed:controls, attempt:null,
    approved:{
      owner:scope().owner, schema:1, revision:1, requested:'forest@1',
      effective:legacy ? 'classic@1' : 'forest@1', config:configHash(profile), assets:sha('approved-emblem')
    },
    ...overrides
  })
  function neutral(id) {
    const row = reference(id)
    Object.assign(row.approved, {revision:0, requested:null, effective:'classic@1',
      config:configHash({primary:pine}), assets:sha('none')})
    return row
  }
  function observe(id, accepted = null) {
    const { active, preview } = trial.read()
    const page = name => active && ({
      owner:{...scope().owner, school:active.school}, scope:scope(), schema:active.schema ?? 1,
      revision:active.revision, requested:active.kit ?? null, effective:active.effective,
      config:configHash(active), assets:sha(active.logo ? logo.bytes : 'none'),
      component:active[name], fallback:active.fallback
    })
    return {id, home:page('home'), growth:page('growth'), allowed:active ? structuredClone(controls) : [],
      accepted, preview}
  }
  assert(trial.begin()(profile))
  assert(trial.activate())
  return {trial, enter, select, grants, logo, scope, reference, neutral, observe,
    advanceAuthority() { authority++ }}
}

test('TC-MT-0009 两页快照与当前应用绑定，拒绝混版、未声明字段和重复证据', t => {
  const {reference, observe} = fixture(t)
  const pin = reference('loaded')
  const seen = observe('loaded')
  verifyContexts([pin], [seen])
  for (const page of ['home','growth']) {
    for (const patch of [
      {schema:2}, {component:'remote'}, {effective:'classic@1'}, {revision:2},
      {assets:sha('other')}, {config:sha('other')}, {unknown:true}
    ]) {
      assert.throws(() => verifyContexts([pin], [{...seen, [page]: {...seen[page], ...patch}}]), /context mismatch/)
    }
  }
  for (const patch of [{env:'other'}, {role:'teacher'}, {school:2}, {app:'parent-b'}, {pair:2}, {build:sha('v3')}]) {
    const foreign = structuredClone(pin)
    Object.assign(foreign.approved.owner, patch)
    assert.throws(() => verifyContexts([foreign], [seen]), /foreign approval/)
  }
  assert.throws(() => verifyContexts([pin,pin], [seen,seen]), /duplicate/)
  assert.throws(() => verifyContexts([pin], []), /incomplete/)
})

test('TC-MT-0004/0009 同编号素材换内容、同修订换配置，即使同时更新第二条参考也报错', t => {
  const {logo, reference, observe} = fixture(t)
  const first = reference('initial')
  const before = observe('initial')
  logo.bytes = 'different'
  const after = observe('later')
  assert.throws(() => verifyContexts([first,reference('later')], [before,after]), /context mismatch/)
  for (const patch of [{assets:sha(logo.bytes)}, {config:sha('different')}]) {
    const second = reference('later')
    Object.assign(second.approved, patch)
    assert.throws(() => verifyContexts([first,second], [before,after]), /revision content changed/)
  }
})

test('TC-MT-0006 上传挂起时两页同版，放行后老页面快照不能混入新一版', t => {
  const {trial, reference, observe} = fixture(t)
  const finish = trial.hold()
  const next = {...profile, revision:2, kit:'classic@1'}
  assert(trial.begin()(next))
  assert(!trial.activate())
  const before = observe('editing')
  assert(finish())
  assert(trial.activate())
  const after = observe('reloaded')
  const reload = reference('reloaded')
  Object.assign(reload.approved, {revision:2, requested:'classic@1', effective:'classic@1'})
  const pins = [reference('editing'),reload]
  verifyContexts(pins, [before,after])
  assert.throws(() => verifyContexts(pins, [before,{...after,home:before.home}]), /context mismatch/)
})

test('TC-MT-0007 同园切孩往返、跨园切回、退出后的预览和配置回包', t => {
  const {trial, select, enter, scope, reference, observe} = fixture(t)
  const issued = scope()
  const show = trial.beginPreview()
  select(2)
  select(1)
  const stale = observe('child', show(view.target))
  verifyContexts([reference('child', {attempt:attempt(issued)})], [stale])
  assert.equal(stale.home.assets, sha('approved-emblem'))
  const old = trial.begin()
  const late = trial.beginPreview()
  const source = scope()
  enter(2)
  assert.equal(trial.read().active.school, 2)
  assert.equal(trial.offlineCandidate().logo, undefined)
  enter(1)
  assert(!old({...profile, revision:2}))
  assert(!late(view.target))
  assert.equal(trial.read().preview, null)
  assert(trial.begin()(profile))
  assert(trial.activate())
  const callback = trial.beginPreview()
  const end = reference('logout', {verified:false, approved:null, allowed:[], attempt:attempt(source)})
  clearAuth()
  verifyContexts([end], [observe('logout', callback(view.target))])
  assert.equal(trial.offlineCandidate(), null)
})

test('TC-MT-0007 操作意图须复核当前授权、具体目标及每个来源维度', t => {
  const {scope, reference, observe, trial} = fixture(t)
  // Boolean results for like are deliberately synthetic. No real like is dispatched.
  const allow = reference('like', {attempt:attempt(scope(),like)})
  verifyContexts([allow], [observe('like',true)])
  const sources = []
  for (const patch of [{app:'other'}, {school:2}, {role:'teacher'}, {env:'other'}, {pair:2}, {build:sha('old')}]) {
    sources.push({...scope(), owner:{...scope().owner, ...patch}})
  }
  for (const key of ['account','student','selection','session','authority','request']) {
    sources.push({...scope(), [key]:scope()[key]+1})
  }
  const attempts = sources.map(source => attempt(source,like))
  attempts.push(attempt(scope(),{...like,target:'record-b'}), attempt(scope(),{...like,kind:'preview'}))
  for (const stale of attempts) {
    const row = reference('stale', {attempt:stale})
    verifyContexts([row], [observe('stale',false)])
    assert.throws(() => verifyContexts([row], [observe('stale',true)]), /context mismatch/)
  }
  const open = reference('preview', {attempt:attempt(scope())})
  verifyContexts([open], [observe('preview',trial.beginPreview()(view.target))])
})

test('TC-MT-0008 旧版合法回退与错用默认区分，撤权后撤下两页及操作', t => {
  const {trial, grants, scope, reference, neutral, observe} = fixture(t, true)
  const compatible = observe('legacy')
  verifyContexts([reference('legacy')], [compatible])
  const unexpected = reference('legacy')
  unexpected.approved.effective = 'forest@1'
  assert.throws(() => verifyContexts([unexpected], [compatible]), /context mismatch/)
  const source = scope()
  const reply = trial.beginPreview()
  grants.delete(1)
  const denied = reference('closed', {verified:false, approved:null, allowed:[], attempt:attempt(source)})
  verifyContexts([denied], [observe('closed',reply(view.target))])
  assert.equal(trial.offlineCandidate(), null)
  assert.throws(() => verifyContexts([denied], [{...compatible,id:'closed',accepted:false}]), /context mismatch/)
  grants.set(1,kits)
  verifyContexts([neutral('restored')], [observe('restored')])
})

test('TC-MT-0004 素材到期或撤销优先于挂起，旧请求不得恢复素材，合法操作仍保留', async t => {
  for (const reason of ['expired','revoked']) {
    await t.test(reason, t => {
      const {trial, logo, neutral, observe} = fixture(t)
      const finish = trial.hold()
      assert(trial.begin()({...profile, revision:2}))
      const pending = trial.begin()
      if (reason === 'expired') logo.until = 10
      else trial.revokeAsset(profile.logo)
      verifyContexts([neutral(reason)], [observe(reason)])
      assert.equal(trial.read().pending, null)
      assert.equal(trial.offlineCandidate().logo, undefined)
      assert(!pending({...profile, revision:3}))
      assert(finish())
      assert(!trial.activate())
    })
  }
})

test('TC-MT-0007/0008 撤权后恢复时，漏报和明确记录代次的证据对照', t => {
  const {trial, grants, scope, advanceAuthority, reference, neutral, observe} = fixture(t)
  const issued = scope()
  const reply = trial.beginPreview()
  grants.delete(1)
  grants.set(1,kits) // No model read or notification during revocation.
  const accepted = reply(view.target)
  t.diagnostic('Trial accepted old preview after an unreported revoke/restore: ' + accepted)

  // Inject the same stale result regardless of how a future trial handles it.
  // If the authority change was never recorded, it looks exactly like a valid reply.
  const stale = () => ({...observe('missed',true), preview:view.target})
  const expected = () => reference('missed', {attempt:attempt(issued)})
  verifyContexts([expected()], [stale()])
  advanceAuthority()
  assert.throws(() => verifyContexts([expected()], [stale()]), /context mismatch/)
  const actual = observe('missed', accepted)
  if (accepted) assert.throws(() => verifyContexts([expected()], [actual]), /context mismatch/)
  else verifyContexts([expected()], [actual])

  const current = scope()
  const notified = trial.beginPreview()
  grants.delete(1)
  assert.equal(trial.read().active, null)
  advanceAuthority()
  grants.set(1,kits)
  const restored = neutral('notified')
  restored.attempt = attempt(current)
  verifyContexts([restored], [observe('notified',notified(view.target))])
})

test('TC-MT-0003/0009 缺少独立有效参考时拒绝引用配置或增加动作', t => {
  const {reference, observe, trial} = fixture(t)
  const current = observe('invalid')
  for (const bad of [
    reference('invalid', {verified:false}),
    reference('invalid', {allowed:[view, view]}),
    reference('invalid', {allowed:[{...view, permission:true}]}),
    reference('invalid', {approved:null})
  ]) assert.throws(() => verifyContexts([bad], [current]), /unverified|duplicate|unexpected|without approved/)
  for (const patch of [{schema:2}, {requested:'forest@2'}, {effective:'unregistered'}, {assets:''}]) {
    const row = reference('invalid')
    Object.assign(row.approved, patch)
    assert.throws(() => verifyContexts([row], [current]), /evidence|version|unregistered/)
  }
  for (const patch of [{schema:2}, {kit:'forest@2'}, {permission:true}, {home:'remote'}]) {
    assert(!trial.begin()({...profile, revision:2, ...patch}))
  }
  assert(!trial.activate())
  verifyContexts([reference('unchanged')], [observe('unchanged')])
})

test('TC-MT-0007/0008 明确撤权后禁止复用旧身份代次或回填旧回调', t => {
  const {reference, neutral, scope, advanceAuthority, observe, trial, grants, enter} = fixture(t)
  const issued = scope()
  const pins = [reference('before')]
  const seen = [observe('before')]
  const oldReply = trial.beginPreview()
  grants.delete(1)
  pins.push(reference('closed', {verified:false, approved:null, allowed:[]}))
  seen.push(observe('closed'))
  grants.set(1,kits)
  const replay = {...neutral('reused'), attempt:attempt(issued)}
  const leaked = {...observe('reused',true), preview:view.target}
  assert.throws(() => verifyContexts([...pins,replay], [...seen,leaked]), /invalidated generation/)

  advanceAuthority()
  pins.push({...neutral('late'), attempt:attempt(issued)})
  seen.push(observe('late', oldReply(view.target)))
  verifyContexts(pins, seen)
  const forged = {...seen.at(-1), accepted:true, preview:view.target}
  assert.throws(() => verifyContexts(pins, [...seen.slice(0,-1),forged]), /context mismatch/)
  pins.push({...neutral('fresh'), attempt:attempt(scope())})
  seen.push(observe('fresh', trial.beginPreview()(view.target)))
  verifyContexts(pins, seen)
  assert.throws(() => verifyContexts([...pins,replay], [...seen,leaked]), /invalidated generation/)

  enter(1)
  pins.push({...neutral('login'), attempt:attempt(scope())})
  seen.push(observe('login', trial.beginPreview()(view.target)))
  verifyContexts(pins, seen)
  assert.throws(() => verifyContexts([...pins,replay], [...seen,leaked]), /invalidated generation/)
})

test('TC-MT-0007 换记录编号不构成新的操作请求', t => {
  const {reference, scope, observe} = fixture(t)
  const pins = ['first','repeat'].map(id => reference(id, {attempt:attempt(scope(),like)}))
  const seen = [observe('first',true),observe('repeat',true)]
  assert.throws(() => verifyContexts(pins, seen), /context mismatch/)
  verifyContexts(pins, [seen[0], observe('repeat',false)])
  pins[1].scope.request++
  pins[1].attempt.source.request++
  for (const page of ['home','growth']) seen[1][page].scope.request++
  verifyContexts(pins, seen)
})

test('TC-MT-0007 换孩或请求已推进，禁止把当前上下文倒填成旧来源', t => {
  const {reference, observe, scope} = fixture(t)
  for (const patch of [{student:2, selection:2}, {request:2}]) {
    const pins = [reference('start'),reference('newer'),reference('late', {attempt:attempt(scope(),like)})]
    const seen = [observe('start'),observe('newer'),observe('late',true)]
    Object.assign(pins[1].scope, patch)
    for (const page of ['home','growth']) Object.assign(seen[1][page].scope, patch)
    assert.throws(() => verifyContexts(pins, seen), /stale context/)
    Object.assign(pins[2].scope, patch)
    for (const page of ['home','growth']) Object.assign(seen[2][page].scope, patch)
    seen[2].accepted = false
    verifyContexts(pins, seen)
  }
})

test('TC-MT-0008/0009 同构建批准选择不可漂移，旧构建可单独批准经典兼容', t => {
  const {reference, observe} = fixture(t)
  const pins = [reference('current'),reference('compatible')]
  const seen = [observe('current'),observe('compatible')]
  pins[1].approved.effective = 'classic@1'
  for (const page of ['home','growth']) {
    Object.assign(seen[1][page], {effective:'classic@1', component:presentation('classic@1')[page], fallback:true})
  }
  assert.throws(() => verifyContexts(pins, seen), /selection changed/)
  const oldBuild = sha('older-build')
  pins[1].scope.owner.build = pins[1].approved.owner.build = oldBuild
  for (const page of ['home','growth']) seen[1][page].scope.owner.build = seen[1][page].owner.build = oldBuild
  verifyContexts(pins, seen)
})

test('TC-MT-0009 同构建的零修订默认配置和素材也不可替换', t => {
  const {neutral, observe, trial, grants} = fixture(t)
  grants.delete(1)
  assert.equal(trial.read().active, null)
  grants.set(1,kits)
  for (const field of ['config','assets']) {
    const pins = [neutral('before'), neutral('after')]
    const seen = [observe('before'),observe('after')]
    verifyContexts(pins, seen)
    pins[1].approved[field] = sha('other')
    for (const page of ['home','growth']) seen[1][page][field] = sha('other')
    assert.throws(() => verifyContexts(pins, seen), /selection changed/)
  }
})

test('TC-MT-0008/0009 同一会话只接受当前或更新的非零修订，默认回退不重置记录', t => {
  const {reference, observe, trial, neutral, grants} = fixture(t)
  const old = reference('old')
  const oldFrame = observe('old')
  const next = {...profile, revision:2, name:'second'}
  assert(trial.begin()(next) && trial.activate())
  const current = reference('current')
  Object.assign(current.approved, {revision:2, config:configHash(next)})
  const frame = observe('current')
  verifyContexts([current,{...current,id:'again'}], [frame,observe('again')])
  for (const patch of [{}, {student:2, selection:2}, {request:2}, {authority:2}]) {
    const stale = structuredClone(old)
    const replay = structuredClone(oldFrame)
    Object.assign(stale.scope, patch)
    for (const page of ['home','growth']) Object.assign(replay[page].scope, patch)
    assert.throws(() => verifyContexts([current,stale], [frame,replay]), /revision rollback/)
  }
  grants.delete(1)
  assert.equal(trial.read().active, null)
  grants.set(1,kits)
  const blank = neutral('neutral')
  const fallback = observe('neutral')
  verifyContexts([current,blank], [frame,fallback])
  assert.throws(() => verifyContexts([current,blank,old], [frame,fallback,oldFrame]), /revision rollback/)

  // Reissuing the original content under a new approved revision is valid.
  assert(trial.begin()({...profile,revision:3}) && trial.activate())
  const reissued = reference('reissued')
  reissued.approved.revision = 3
  const restored = observe('reissued')
  verifyContexts([old,current,reissued], [oldFrame,frame,restored])
  verifyContexts([current,blank,reissued], [frame,fallback,restored])
})

test('TC-MT-0007 夹具标明会话终止后，恢复主题权限不能代替重新登录', t => {
  const {reference, observe, neutral, grants, enter, advanceAuthority, trial} = fixture(t)
  const pins = [reference('open')]
  const frames = [observe('open')]
  grants.delete(1)
  pins.push(reference('disabled', {verified:false, approved:null, allowed:[], sessionEnded:true}))
  frames.push(observe('disabled'))
  advanceAuthority()
  pins.push(reference('still-closed', {verified:false, approved:null, allowed:[]}))
  frames.push(observe('still-closed'))
  verifyContexts(pins, frames)
  grants.set(1,kits)
  advanceAuthority()
  assert.throws(() => verifyContexts([...pins,neutral('reuse')], [...frames,observe('reuse')]), /ended session/)
  enter(1)
  assert(trial.begin()(profile) && trial.activate())
  verifyContexts([...pins,reference('login')], [...frames,observe('login')])
})
