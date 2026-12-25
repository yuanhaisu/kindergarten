// Offline probe only. Callers supply independently trusted capture records and current inputs.
import { presentation } from './registry.mjs'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'

export const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const digest = value => sha(JSON.stringify(value))
const hashPattern = /^[a-f0-9]{64}$/
const key = row => JSON.stringify([row.requested, row.page, row.state])

// The full inventory gates reuse. Per-kit fingerprints only attribute impact.
export function fingerprint(files) {
  const groups = { shared: [], classic: [], forest: [] }
  for (const path of Object.keys(files).sort()) {
    const group = path.split('/')[0]
    assert(Object.hasOwn(groups, group) && !path.includes('..') && path.includes('/'), path)
    groups[group].push([path, sha(files[path])])
  }
  for (const entries of Object.values(groups)) assert(entries.length, 'missing inputs')
  const consumer = kit => digest([...groups.shared, ...groups[kit]])
  return { build: digest(groups), classic: consumer('classic'), forest: consumer('forest') }
}

export function affected(before, after) {
  return ['classic', 'forest'].filter(kit => before[kit] !== after[kit])
}

export function verify(manifest, expected, images, currentBuild) {
  assert.match(currentBuild, hashPattern)
  assert.equal(manifest.build, currentBuild, 'stale build')
  const targets = new Map()
  const captures = new Set()
  for (const row of expected) {
    for (const key of ['requested','effective','state','page','capture','component','version']) {
      assert(typeof row[key] === 'string' && row[key].trim(), 'missing ' + key)
    }
    assert.equal(row.surface, 'parent')
    assert(Number.isSafeInteger(row.revision) && row.revision > 0, 'invalid revision')
    assert(presentation(row.requested + '@' + row.version), 'unregistered kit')
    const kit = presentation(row.effective + '@' + row.version)
    const field = row.page === '01-home' ? 'home' : row.page === '11-growth' ? 'growth' : null
    assert(field && kit?.[field] === row.component, 'unexpected component')
    assert(!captures.has(row.capture), 'duplicate capture')
    captures.add(row.capture)
    assert.equal(row.build, currentBuild, 'stale reference')
    assert(!targets.has(key(row)), 'duplicate reference')
    targets.set(key(row), row)
  }
  assert(targets.size > 0, 'empty reference')
  assert(Array.isArray(manifest.targets))
  for (const row of manifest.targets) {
    const id = key(row)
    assert(targets.has(id), 'unknown or duplicate target')
    assert.deepEqual(row, targets.get(id), 'capture mismatch: ' + id)
    assert.equal(row.fallback, row.requested !== row.effective)
    assert.match(row.profile, hashPattern)
    assert.match(row.assets, hashPattern)
    assert.equal(sha(images.get(row.capture)), row.image, 'image mismatch')
    targets.delete(id)
  }
  assert.equal(targets.size, 0, 'missing targets')
}
