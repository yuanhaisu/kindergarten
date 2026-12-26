import test from 'node:test'
import assert from 'node:assert/strict'
import { labShape, labVersion, runtimePatches } from './perf/runtime.mjs'

test('SDK metadata must be available and fit exactly into D1', () => {
  const sdk = SDKVersion => labVersion({ getAppBaseInfo: () => ({ SDKVersion }) })
  assert.deepEqual(sdk('3.10.1'), [778, 1])
  assert.deepEqual(sdk('255.255.65535'), [65535, 65535])
  for (const bad of ['3.1', '3.01.1', '3.1.3-beta', '0.2.3', '256.0.0', '3.256.0', '3.0.65536', null, 3])
    assert.equal(sdk(bad), null)
  assert.equal(labVersion({}), null)
  assert.equal(labVersion({ getAppBaseInfo() { throw Error() } }), null)
})

test('D2 compares only ordered structural features, never raw media or user fields', () => {
  const home = [{type:'notice'}, {type:'growth'}]
  assert.notDeepEqual(labShape(false, home, true), labShape(false, [...home].reverse(), true))
  assert.notDeepEqual(labShape(false, home, true), labShape(false, home, false))
  const snapshot = (item, total=1) => labShape(true, [item], false, total)
  const record = {scope:'class', media:[{ file_type:'video' }]}
  const expected = snapshot(record)
  assert.ok(expected.every(n => Number.isInteger(n) && n >= 0 && n <= 65535))
  assert.deepEqual(snapshot({...record, get creator(){ throw Error() },
    media:[{file_type:'video', get url(){ throw Error() }}]}), expected)
  assert.notDeepEqual(snapshot(record, 3), expected)
  assert.notDeepEqual(snapshot({...record, scope:'individual'}), expected)
  assert.notDeepEqual(snapshot({...record, media:[{file_type:'image'}]}), expected)
  assert.equal(snapshot(record, 0), null)
  assert.equal(snapshot({...record, media:{}}), null)
})

test('runtime probes append D2 last after measuring with SDK row only on home', () => {
  for (const page of ['index','growth']) {
    const growth = page === 'growth'
    const patches = runtimePatches(page)
    const finish = patches[2][1]
    assert.ok(finish.startsWith(patches[2][0]))
    assert.equal(finish.includes('line(209,'), !growth)
    assert.ok(finish.endsWith('labOutput.push(line(210,labSnapshot[0],labSnapshot[1]))\n   labRows.value=labOutput'))
    for (const [,css] of patches.slice(-2)) assert.ok(css.includes(growth ? 'height:5px' : 'height:8px'))
  }
})
