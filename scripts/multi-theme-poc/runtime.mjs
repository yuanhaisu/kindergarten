// Local model only. No requests, page hooks, storage writes or production imports of this probe.
import { getSessionVersion, getCurrentKindergartenID } from '../../parent/src/utils/auth.js'
import { getCurrentStudentId } from '../../parent/src/utils/currentStudent.js'
import { normalizeBrandColor } from '../../parent/src/utils/kindergartenBrand.mjs'

import { presentation } from './registry.mjs'
const fields = ['schema', 'school', 'revision', 'kit', 'name', 'primary', 'cover', 'logo']

// White text, local trial only.
export function readable(color) {
  const rgb = normalizeBrandColor(color)
  if (!rgb) return false
  const channels = [1,3,5].map(i => parseInt(rgb.slice(i,i+2),16) / 255)
    .map(x => x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)
  const [r,g,b] = channels
  return 1.05 / (0.2126*r + 0.7152*g + 0.0722*b + 0.05) >= 4.5
}

export function createTrial({ assets, grants, supported, defaultColor, now, ttl }) {
  if (!supported.includes('classic@1') || !readable(defaultColor) || !(ttl > 0)) throw Error('invalid trial defaults')
  let session, school, student, seq = 0, childSeq = 0, revision = 0
  let active, pending, cached, preview
  const denied = new Set()
  const holds = new Set()
  function fallback() {
    return Object.freeze({ school, revision: 0, effective: 'classic@1', ...presentation('classic@1'),
      primary: defaultColor, fallback: true })
  }
  function sync() {
    const version = getSessionVersion()
    const next = getCurrentKindergartenID()
    if (version !== session || next !== school) {
      session = version
      school = next
      seq++
      childSeq++
      holds.clear()
      revision = 0
      pending = cached = preview = null
      active = school ? fallback() : null
    }
    if (student !== getCurrentStudentId()) {
      student = getCurrentStudentId()
      childSeq++
      preview = null
    }
    if (cached && now() >= cached.until) cached = null
  }
  function resolve(input) {
    if (!input || Object.getPrototypeOf(input) !== Object.prototype ||
        Object.keys(input).some(key => !fields.includes(key)) ||
        input.schema !== 1 || input.school !== school ||
        !Number.isSafeInteger(input.revision) || input.revision <= revision ||
        !presentation(input.kit) || !grants.get(school)?.includes(input.kit)) return null
    for (const key of ['name','primary','cover','logo']) {
      if (Object.hasOwn(input,key) && typeof input[key] !== 'string') return null
    }
    for (const purpose of ['cover','logo']) {
      const id = input[purpose]
      if (id === undefined) continue
      const asset = assets.get(id)
      if (!asset || asset.school !== school || asset.public !== true || asset.purpose !== purpose ||
          denied.has(id) || !(asset.until > now())) return null
    }
    const effective = supported.includes(input.kit) ? input.kit : 'classic@1'
    if (!supported.includes(effective) || !grants.get(school).includes(effective)) return null
    return Object.freeze({
      ...input, effective, fallback: effective !== input.kit, ...presentation(effective),
      primary: readable(input.primary) ? normalizeBrandColor(input.primary) : defaultColor
    })
  }
  function valid(snapshot) {
    return snapshot && grants.get(school)?.includes(snapshot.kit) &&
      grants.get(school).includes(snapshot.effective) &&
      ['cover','logo'].every(purpose => {
        const id = snapshot[purpose]
        const asset = assets.get(id)
        return id === undefined || (asset?.school === school && asset.public === true &&
          asset.purpose === purpose && !denied.has(id) && asset.until > now())
      })
  }
  function refresh() {
    sync()
    if (!grants.get(school)?.includes('classic@1')) {
      holds.clear()
      active = cached = pending = preview = null
      seq++
      childSeq++
      return
    }
    if (!active) active = fallback()
    if (active?.revision && !valid(active)) active = fallback()
    if (!valid(pending)) pending = null
    if (!valid(cached?.value)) cached = null
  }

  return {
    // The page must notify every selection, including intermediate A -> B -> A.
    studentChanged() {
      childSeq++
      preview = null
      refresh()
    },
    hold() {
      refresh()
      if (!active) return () => false
      const id = Symbol()
      holds.add(id)
      return () => holds.delete(id)
    },
    begin() {
      refresh()
      if (!active) return () => false
      const ticket = ++seq
      return input => {
        refresh()
        if (!active || seq !== ticket) return false
        seq++
        const result = resolve(input)
        if (!result) return false
        revision = result.revision
        pending = result
        return true
      }
    },
    beginPreview() {
      refresh()
      if (!active || !student) return () => false
      const ticket = ++childSeq
      return id => {
        refresh()
        if (!active || !student || childSeq !== ticket) return false
        if (denied.has(id)) return false
        childSeq++
        preview = id
        return true
      }
    },
    activate({ editing = false, uploading = false, submitting = false } = {}) {
      refresh()
      if (!pending || holds.size || editing || uploading || submitting) return false
      active = pending
      pending = null
      cached = { value: active, until: now() + ttl }
      return true
    },
    revokeAsset(id) {
      denied.add(id)
      childSeq++
      preview = null
      refresh()
    },
    // A candidate for a new session only. read().active is the sole rendered snapshot.
    offlineCandidate() {
      refresh()
      return active ? cached?.value ?? fallback() : null
    },
    read() {
      refresh()
      return { active, pending, preview }
    }
  }
}
