import test from "node:test"
import { readFileSync } from "node:fs"
import assert from "node:assert/strict"
import { fileURLToPath } from "node:url"
import { profileTargets, profileReviewView, verifyDelta, verifyDesignLockRevision, verifyRevision } from "./a12-source-revisions.mjs"

test("A12 reads a session profile verdict without mutating or relabelling the manifest", () => {
  const state = "switch-child"
  const target = { targetId: "31-profile", targetType: "page", build: { sha256: "b".repeat(64) },
    screenshots: [{ state }], reviews: [{ state, visualReview: { source: "current-session", state,
      targetId: "31-profile", buildSha256: "b".repeat(64), summary: "切换面板清晰", blocking: [], verdict: "PASS" } }] }
  const copy = structuredClone(target)
  const view = profileReviewView(target)
  assert.equal(view.reviews[0].mcpVision.source, "current-session")
  assert.deepEqual(target, copy)
  target.reviews[0].visualReview.blocking.push("按钮被遮挡")
  assert.throws(() => profileReviewView(target))
})

test("A12 rejects substituted profile references and unrelated validator edits", () => {
  const root = fileURLToPath(new URL("../../", import.meta.url))
  const read = path => readFileSync(new URL("../../" + path, import.meta.url), "utf8").replaceAll("\r\n", "\n")
  const lock = JSON.parse(read("docs/design-previews/2026-11-13-parent-dna-opendesign/parent-dna.lock.json"))
  const ref = lock.pages["31-profile"].evidence
  if (ref?.manifest.includes("/review-")) {
    for (const change of [{ targetId: "30-kindergartens" }, { sha256: "0".repeat(64) }, { targetType: "state" }]) {
      assert.throws(() => profileTargets(root, { ...ref, ...change }))
    }
  }
  const original = read("docs/design/history/a12-1217/validator.txt")
  const current = read("parent/tests/a12-evidence-bundle.test.mjs")
  verifyDelta("validator.txt", original, current)
  assert.throws(() => verifyDelta("validator.txt", original, current.replace("!historical.has", "historical.has")))
})

test("A12 allows only the reviewed timing delta and visual review hooks", () => {
  const read = path => readFileSync(new URL("../../" + path, import.meta.url), "utf8").replaceAll("\r\n", "\n")
  const original = read("docs/design/history/a12-1217/design-evidence.txt")
  const current = read("scripts/design-evidence.mjs")
  const check = (before, after) => verifyDelta("design-evidence.txt", before, after)
  check(original, current)
  assert.throws(() => check(original, current.replace("checkVisualFile(value, expected, errors)", "checkVisualFile(value, expected, [])")))
  assert.throws(() => check(original, current.replace("bindVisualReviews(target, errors)", "target")))
  assert.throws(() => check(original, current.replaceAll("...policyBuildInputs(repoRoot, surface)", "...[]")))
  assert.throws(() => check(original, current + "\n"))
  assert.throws(() => check(original + "\n", current))
  assert.throws(() => check(original, current.replace("mirrorsPrimary ?", "true ?")))
  assert.throws(() => check(original, current.replace("measured < boundCapture", "false")))
})

test("A12 restricts HTTP harness revisions to one fixed stub", () => {
  const stub = "    getSessionVersion: () => 0,\n"
  verifyDelta("http-session.txt", "base", stub + "base")
  for (const invalid of ["base", stub + stub + "base", stub + "edited"]) {
    assert.throws(() => verifyDelta("http-session.txt", "base", invalid))
  }
  assert.equal(verifyRevision("", "unrelated", "unused"), false)
})

test("A12 rejects changes to the parent page, shared metadata or page inventory", () => {
  const lock = { version: 1, pages: { "parent/30-kindergartens": { title: "A" }, "teacher/x": {} } }
  const verify = now => verifyDelta("design.lock.json", JSON.stringify(lock), JSON.stringify(now))
  const pages = { ...lock.pages, "teacher/x": { reviewed: true } }
  verify({ ...lock, pages })
  assert.throws(() => verify({ ...lock, version: 2 }))
  assert.throws(() => verify({ ...lock, pages: { ...pages, "parent/30-kindergartens": { title: "B" } } }))
  assert.throws(() => verify({ ...lock, pages: {} }))
})

test("A12 pins the reviewed doctor calendar and rejects changes to other design entries", () => {
  const read = path => readFileSync(new URL("../../" + path, import.meta.url), "utf8").replaceAll("\r\n", "\n")
  const history = "docs/design/history/a12-1217/"
  const calendar = JSON.parse(read(history + "revisions-0101-doctor-calendar.json"))
  const album = JSON.parse(read(history + "revisions-1224-album.json"))
  const notice = JSON.parse(read(history + "revisions-1222-notice.json"))
  const current = read("docs/design-previews/2026-10-25-full-redesign/design.lock.json")
  const verify = lock => verifyDesignLockRevision(lock, calendar, album, notice)
  verify(current)

  const lock = JSON.parse(current)
  const calendarID = "teacher/21-doctor-calendar"
  const albumID = "teacher/16-album-index"
  const replaceEntry = (id, change) => JSON.stringify({
    ...lock, pages: { ...lock.pages, [id]: { ...lock.pages[id], ...change } }
  }, null, 2) + "\n"
  assert.throws(() => verify(replaceEntry(calendarID, { codeCommit: "00000000" })), /doctor calendar reviewed design lock/)
  assert.throws(() => verify(replaceEntry(albumID, { title: "未复核相册标题" })), /only the doctor calendar entry/)
  assert.throws(() => verify(JSON.stringify({ ...lock, supportHash: "0".repeat(64) }, null, 2) + "\n"),
    /only the doctor calendar entry/)
  assert.throws(() => verifyDesignLockRevision(current, calendar, { ...album, previousEntry: lock.pages[albumID] }, notice),
    /only the teacher album entry/)
})

test("A12 separates the original profile script from the current revision without changing template or style", () => {
  const read = path => readFileSync(new URL("../../" + path, import.meta.url), "utf8").replaceAll("\r\n", "\n")
  const original = read("docs/design/history/a12-1217/profile-script-1217.txt")
  const current = read("parent/src/pages/profile/index.vue")
  const verify = (before, after) => verifyDelta("profile-script-1217.txt", before, after)
  verify(original, current)
  assert.throws(() => verify(original + " ", current))
  assert.throws(() => verify(original, current.replace("leaveProfile()", "other()")))
  assert.throws(() => verify(original, current.replace("<template>", "<template> ")))
  assert.throws(() => verify(original, current + "\n"))
  const root = fileURLToPath(new URL("../../", import.meta.url))
  assert.throws(() => verifyRevision(root, "parent/src/pages/profile/index.vue", "0".repeat(64)))
})
