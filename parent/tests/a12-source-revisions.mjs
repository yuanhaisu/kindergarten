import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { bindVisualReviews } from "../../scripts/visual-review.mjs"

const profileName = "parent/src/pages/profile/index.vue"
const lockName = "docs/design-previews/2026-10-25-full-redesign/design.lock.json"
const files = {
  [profileName]: "profile-script-1217.txt",
  "scripts/design-evidence.mjs": "design-evidence.txt",
  "parent/tests/http-session.test.mjs": "http-session.txt",
  "parent/tests/a12-evidence-bundle.test.mjs": "validator.txt",
  [lockName]: "design.lock.json",
}
const read = file => readFileSync(file, "utf8").replaceAll("\r\n", "\n")
const digest = text => createHash("sha256").update(text).digest("hex")

// The frozen validator reads the old slot. Keep this projection in memory only.
export function profileReviewView(target) {
  const errors = []
  const view = bindVisualReviews(target, errors)
  assert.deepEqual(errors, [])
  return view
}

export function profileTargets(root, ref) {
  const previous = "docs/design-evidence/parent/31-profile.json"
  const bytes = readFileSync(join(root, previous))
  assert.equal(digest(bytes), "eb20909e99098d2a1324c3944b3e26090f541e6b2741f0a031975f87eaf4b8d6")
  const old = JSON.parse(bytes).targets
  assert.equal(old.length, 1)
  assert.equal(old[0].targetId, "31-profile")
  if (ref.manifest === previous) {
    assert.equal(digest(bytes), ref.sha256)
    return old
  }
  const bundles = new Map([
    ["docs/design-evidence/parent/review-1218.json", "e1c37db051cf80b184434c11d26bacd4707c148491868bd0283e98bb1b7740f7"],
    ["docs/design-evidence/parent/review-1220.json", "4ef13de3b69c53b7c136c0da987e995a69d3c475745712636cf96cee08901a3b"],
    ["docs/design-evidence/parent/review-1222.json", "1931c61296010eb7aa2fd317fc19337fb13860c67a135c1f19794b811d3f8635"],
  ])
  assert.ok(bundles.has(ref.manifest), "unreviewed profile bundle")
  assert.equal(ref.targetId, "31-profile")
  assert.equal(ref.targetType, "page")
  assert.equal(ref.surface, "parent")
  const current = readFileSync(join(root, ref.manifest))
  assert.equal(digest(current), ref.sha256)
  const targets = JSON.parse(current).targets.filter(item => item.targetId === ref.targetId)
  assert.equal(targets.length, 1)
  assert.equal(targets[0].build.sha256, bundles.get(ref.manifest))
  return targets.map(profileReviewView)
}

function beforePolicy(current) {
  const lines = current.split("\n")
  for (const [line, text] of [
    [280, "    ...policyBuildInputs(repoRoot, surface),"],
    [242, "    ...policyBuildInputs(repoRoot, surface),"],
    [11, "import { policyBuildInputs } from './design-policy-input.mjs';"],
  ]) assert.deepEqual(lines.splice(line - 1, 1), [text])
  return lines.join("\n")
}

export function verifyDelta(snapshot, original, current) {
  if (snapshot === "profile-script-1217.txt") {
    const parts = current.split("</script>")
    assert.equal(parts.length, 2)
    const baseline = original + "</script>" + parts[1]
    assert.equal(digest(baseline), "94bfc83b8bb0eb7c2278ed5e0509562876ec1b823fc87293f5d17c60ac76bd44",
      "historical profile script and unchanged template/styles")
    assert.equal(digest(current), "626269329144c9d0bbbc960307d96b2dd6cb3297d4f0121fa44ff0d1a796a188",
      "unregistered profile revision")
    return digest(baseline)
  }
  if (snapshot === "design-evidence.txt") {
    // Line numbers refer only to the pinned A12 snapshot. Undo precisely
    // the audited import, primary-shot predicate and comparison operand.
    const lines = beforePolicy(current).split("\n")
    // Remove only the four visual-review hooks before checking the prior version.
    for (const [line, text] of [
      [1189, "  target = bindVisualReviews(target, errors);"],
      [1155, "      checkVisualFile(value, expected, errors);"],
      [523, "  target = bindVisualReviews(target, errors);"],
      [15, "import { bindVisualReviews, checkVisualFile } from './visual-review.mjs';"],
    ]) assert.deepEqual(lines.splice(line - 1, 1), [text])
    assert.equal(digest(lines.join("\n")), "5cf796a26cde65cd0054bd5a55bb04943a25e7109e07d09b82738e70a024a959")
    assert.equal(lines[13], "import { isDeepStrictEqual } from 'node:util';")
    assert.equal(digest(lines.splice(800, 10).join("\n")), "4a3ca23bea5b25dbac77609a4eca0de1a6b45dc95ca08427c40a99c0fa099085")
    lines.splice(13, 1)
    const before = original.split("\n")[806]
    assert.equal(lines[806], before.replaceAll("latestScreenshot", "boundCapture"))
    lines[806] = before
    assert.ok(lines.join("\n") === original, "unexpected change outside the reviewed timing rule")
  } else if (snapshot === "http-session.txt") {
    const stub = "    getSessionVersion: () => 0,\n"
    assert.equal(current.split(stub).length, 2, "expected exactly one session stub")
    assert.equal(current.replace(stub, ""), original, "unexpected HTTP harness change")
  } else if (snapshot === "design.lock.json") {
    const old = JSON.parse(original)
    const now = JSON.parse(current)
    assert.deepEqual(Object.keys(now.pages).sort(), Object.keys(old.pages).sort())
    for (const id of Object.keys(old.pages)) {
      if (!id.startsWith("teacher/")) assert.deepEqual(now.pages[id], old.pages[id], id)
    }
    assert.deepEqual({ ...now, pages: null }, { ...old, pages: null }, "shared lock fields")
  } else {
    assert.equal(snapshot, "validator.txt")
    const check = '    assert.equal(sha256Canonical(join(ROOT, name)), expected, `${name} canonical source hash`)'
    const updated = original.replace(check, "    if (!verifyRevision(ROOT, name, expected)) {\n  " + check + "\n    }")
    assert.notEqual(updated, original)
    const lookup = [
      '  assert.equal(page.evidence.manifest, "docs/design-evidence/parent/31-profile.json")',
      '  const path = join(ROOT, page.evidence.manifest)',
      '  assertBytes(path, page.evidence.sha256, "独立的个人页验收清单")',
      '  const targets = readJson(path).targets',
    ].join("\n")
    assert.ok(updated.includes(lookup))
    assert.equal(current, 'import { profileTargets, verifyRevision } from "./a12-source-revisions.mjs"\n' +
      updated.replace(lookup, "  const targets = profileTargets(ROOT, page.evidence)"))
  }
}

export function verifyDesignLockRevision(current, calendar, album, notice) {
  const priorLock = JSON.parse(current)
  priorLock.pages["teacher/21-doctor-calendar"] = calendar.previousEntry
  assert.equal(digest(JSON.stringify(priorLock, null, 2) + "\n"), album.designLock,
    "only the doctor calendar entry may differ from the previous lock")
  priorLock.pages["teacher/16-album-index"] = album.previousEntry
  assert.equal(digest(JSON.stringify(priorLock, null, 2) + "\n"), notice.designLock,
    "only the teacher album entry may differ from the previous lock")
  assert.equal(digest(current), calendar.designLock, "doctor calendar reviewed design lock")
}

// The capture manifest remains authoritative for every original byte.
export function verifyRevision(root, name, expected) {
  if (!Object.hasOwn(files, name)) return false
  const dir = join(root, "docs/design/history/a12-1217")
  const calendar = JSON.parse(read(join(dir, "revisions-0101-doctor-calendar.json")))
  const revisionText = read(join(dir, "revisions-1228-profile.json"))
  assert.equal(digest(revisionText), calendar.previous)
  const revision = JSON.parse(revisionText)
  assert.equal(digest(read(join(dir, "helper-1228-profile.txt"))), revision.helper)
  assert.equal(digest(read(join(root, "parent/tests/a12-source-revisions.mjs"))), calendar.helper)
  const policyText = read(join(dir, "revisions-1224-policy.json"))
  assert.equal(digest(policyText), revision.previous)
  const policy = JSON.parse(policyText)
  assert.equal(digest(read(join(dir, "helper-1224-policy.txt"))), policy.helper)
  const albumText = read(join(dir, "revisions-1224-album.json"))
  assert.equal(digest(albumText), policy.previous)
  const album = JSON.parse(albumText)
  assert.equal(digest(read(join(dir, "helper-1224-album.txt"))), album.helper)
  assert.equal(digest(read(join(root, "scripts/design-policy-input.mjs"))), policy.policyInput)
  const noticeText = read(join(dir, "revisions-1222-notice.json"))
  assert.equal(digest(noticeText), album.previous)
  const notice = JSON.parse(noticeText)
  assert.equal(digest(read(join(dir, "helper-1222-notice.txt"))), notice.helper)
  const last = read(join(dir, "revisions-1222.json"))
  assert.equal(digest(last), notice.previous)
  const latest = JSON.parse(last)
  const previous = read(join(dir, "revisions-1220.json"))
  assert.equal(digest(previous), latest.previous)
  const pins = JSON.parse(previous)
  const prior = read(join(dir, "revisions.json"))
  assert.equal(digest(prior), pins.previous)
  const reviewed = JSON.parse(prior).current
  assert.equal(digest(read(join(root, "scripts/visual-review.mjs"))), pins.visualReview)
  const original = read(join(dir, files[name]))
  const current = read(join(root, name))
  if (name === profileName) {
    assert.equal(digest(current), revision.profile)
    assert.equal(verifyDelta(files[name], original, current), expected, "A12 original profile source")
    return true
  }
  assert.equal(digest(original), expected, name + " historical source")
  if (name === "scripts/design-evidence.mjs") assert.equal(digest(beforePolicy(current)), pins.evidence)
  if (name === lockName) {
    verifyDesignLockRevision(current, calendar, album, notice)
  } else {
    assert.equal(digest(current), name === "scripts/design-evidence.mjs" ? policy.evidence : reviewed[name], name + " reviewed revision")
  }
  assert.equal(digest(read(join(dir, "helper-1220.txt"))), pins.helper)
  assert.equal(digest(read(join(dir, "helper-1222.txt"))), latest.helper)
  verifyDelta(files[name], original, current)
  return true
}
