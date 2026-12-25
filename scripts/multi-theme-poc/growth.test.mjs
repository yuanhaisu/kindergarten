import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { growthPatches } from './perf/growth.mjs'

test('growth markers apply to one refresh, preserving parallel calls and paging', () => {
  let source = readFileSync(new URL('../../parent/src/pages/growth/index.vue', import.meta.url),'utf8')
    .replaceAll('\r\n','\n')
  const ends = source.indexOf('async function loadMore()')
  assert(ends > 0)
  const paging = source.slice(ends)
  for (const [needle, replacement] of growthPatches) {
    if (!needle.startsWith('    ')) continue // injected measurement UI, tested by the build
    assert.equal(source.split(needle).length, 2, needle)
    source = source.replace(needle, () => replacement)
  }
  assert.ok(source.includes(paging))
  assert.match(source, /Promise\.all\(\[\s*fetchParentHomeOverview\(sid\)\.then\(done\('overview'\)\),\s*fetchGrowthFeed\(.*\)\.then\(done\('feed'\)\)/)
  assert.ok(source.indexOf("stamp('rights')") < source.indexOf('if (!hasModule("growth"))'))
  assert.ok(source.indexOf("stamp('pair')") > source.indexOf('if (!hasModule("growth"))'))
})
