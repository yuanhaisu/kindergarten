// Synthetic evidence only. The reference is independently fixed by the test,
// never derived from what the page reports. No grants, caches or UI are written.
import assert from 'node:assert/strict'
import { isDeepStrictEqual } from 'node:util'
import { presentation } from '../registry.mjs'

const fields = (obj, names) => {
  assert(obj && Object.getPrototypeOf(obj) === Object.prototype)
  assert.deepEqual(Object.keys(obj).sort(), names.split(' ').sort(), 'incomplete or unexpected fields')
}
const label = value => typeof value === 'string' && /^[a-z][a-z0-9.-]*$/i.test(value)
const counter = value => Number.isSafeInteger(value) && value > 0
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)

function checkScope(scope) {
  fields(scope, 'owner account session student selection authority request')
  const { owner } = scope
  fields(owner, 'env school role app pair build')
  assert(label(owner.env) && label(owner.app) && ['teacher','parent'].includes(owner.role))
  assert(counter(owner.school) && counter(owner.pair) && digest(owner.build))
  for (const name of ['account','session','student','selection','authority','request']) {
    assert(counter(scope[name]), 'missing context generation or identifier')
  }
}

function bind(records, key, value, reason) {
  const id = JSON.stringify(key)
  if (records.has(id)) assert.deepEqual(records.get(id), value, reason)
  else records.set(id, value)
}

function checkPin(pin, owner, versions, selections) {
  fields(pin, 'owner schema revision requested effective config assets')
  assert.deepEqual(pin.owner, owner, 'foreign approval')
  assert(pin.schema === 1 && digest(pin.config) && digest(pin.assets), 'missing snapshot evidence')
  const components = presentation(pin.effective)
  assert(components, 'unregistered presentation')
  const revision = [owner.env, owner.school, owner.app, owner.role, owner.pair, pin.revision]
  const input = [pin.requested, pin.config, pin.assets]
  if (pin.revision === 0) {
    assert(pin.requested === null && pin.effective === 'classic@1', 'invalid neutral default')
  } else {
    assert(counter(pin.revision) && presentation(pin.requested), 'unknown version')
    assert(pin.requested === pin.effective || pin.effective === 'classic@1', 'unapproved substitution')
    // One approved revision must identify the same input even on older builds
    // selecting a different compatible presentation.
    bind(versions, revision, input, 'revision content changed')
  }
  // Each build also pins its neutral default and its approved compatibility choice.
  bind(selections, [...revision, owner.build], [...input, pin.effective], 'selection changed')
  return components
}

// "authority" models theme grants only. The optional sessionEnded marker
// simulates a hard stop supplied by the controller (disable/unbind). It
// cannot establish dedicated-app identity or verify a real login.
function checkGeneration(history, cursors, scope, verified, sessionEnded) {
  const {owner, account, session, authority, student, selection, request} = scope
  const actor = JSON.stringify([owner.env, owner.app, owner.role, owner.school, account])
  const prior = history.get(actor)
  const ended = sessionEnded || (session === prior?.session && prior.ended)
  assert(!verified || !ended, 'ended session requires a new login')
  if (prior) {
    const newer = session > prior.session || (session === prior.session && authority > prior.authority)
    const same = session === prior.session && authority === prior.authority
    assert(newer || (same && (!verified || prior.verified)), 'invalidated generation')
  }
  history.set(actor, {session, authority, verified, ended})
  const release = JSON.stringify([actor, owner.pair, owner.build, session])
  const stream = JSON.stringify([release, authority])
  if (verified) {
    const last = cursors.get(stream)
    assert(!last || selection > last.selection ||
      (selection === last.selection && student === last.student && request >= last.request), 'stale context')
    cursors.set(stream, {student, selection, request})
  }
  return {release, ticket:JSON.stringify([stream, student, selection, request])}
}

function checkAction(action) {
  fields(action, 'kind target')
  assert(['preview','like'].includes(action.kind) && label(action.target), 'invalid test action')
}

// Each row describes one attempted callback or intent and both resulting page
// snapshots. A missing approved snapshot means the entry must stay closed.
// Epochs and allowed actions are supplied by the fixture, not by the brand.
export function verifyContexts(reference, observations) {
  assert(Array.isArray(reference) && reference.length, 'empty reference')
  assert(Array.isArray(observations) && observations.length === reference.length, 'incomplete trace')
  const ids = new Set()
  const versions = new Map()
  const selections = new Map()
  const history = new Map()
  const cursors = new Map()
  const displayed = new Map()
  const consumed = new Set()
  for (const [i, row] of reference.entries()) {
    const ended = row?.sessionEnded === true
    fields(row, 'id scope verified approved allowed attempt' + (ended ? ' sessionEnded' : ''))
    const { id, scope, verified, approved, allowed, attempt } = row
    assert(label(id) && !ids.has(id), 'invalid or duplicate case')
    ids.add(id)
    checkScope(scope)
    assert(scope.owner.role === 'parent' && typeof verified === 'boolean', 'invalid parent reference')
    assert(verified || approved === null, 'unverified approval')
    const {ticket, release} = checkGeneration(history, cursors, scope, verified, ended)
    assert(Array.isArray(allowed) && (approved || !allowed.length), 'action without approved display')
    allowed.forEach(checkAction)
    const actions = new Set(allowed.map(action => JSON.stringify([action.kind, action.target])))
    assert(actions.size === allowed.length, 'duplicate action')
    const components = approved === null ? null : checkPin(approved, scope.owner, versions, selections)
    // A neutral display is temporary. Rollback to historical content needs
    // a newly approved revision even across child, request or grant changes.
    if (approved?.revision) {
      assert(approved.revision >= (displayed.get(release) ?? 0), 'revision rollback')
      displayed.set(release, approved.revision)
    }
    const page = name => components && {
      scope, ...approved, component: components[name], fallback: approved.requested !== approved.effective
    }
    let accepted = null
    let preview = null
    if (attempt !== null) {
      fields(attempt, 'source action')
      checkScope(attempt.source)
      checkAction(attempt.action)
      accepted = verified && approved !== null && !consumed.has(ticket) && isDeepStrictEqual(scope, attempt.source) &&
        allowed.some(action => isDeepStrictEqual(action, attempt.action))
      if (accepted) consumed.add(ticket)
      if (accepted && attempt.action.kind === 'preview') preview = attempt.action.target
    }
    assert.deepEqual(observations[i], {
      id, home: page('home'), growth: page('growth'), allowed, accepted, preview
    }, 'context mismatch: ' + id)
  }
}
