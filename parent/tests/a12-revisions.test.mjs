import test from "node:test"
import { readFileSync } from "node:fs"
import assert from "node:assert/strict"
import { fileURLToPath } from "node:url"
import { profileTargets, verifyDelta, verifyRevision } from "./a12-source-revisions.mjs"

test("A12 rejects substituted profile references and unrelated validator edits", () => {
  const root = fileURLToPath(new URL("../../", import.meta.url))
  const read = path => readFileSync(new URL("../../" + path, import.meta.url), "utf8").replaceAll("\r\n", "\n")
  const lock = JSON.parse(read("docs/design-previews/2026-11-13-parent-dna-opendesign/parent-dna.lock.json"))
  const ref = lock.pages["31-profile"].evidence
  if (ref?.manifest.endsWith("/review-1218.json")) {
    for (const change of [{ targetId: "30-kindergartens" }, { sha256: "0".repeat(64) }, { targetType: "state" }]) {
      assert.throws(() => profileTargets(root, { ...ref, ...change }))
    }
  }
  const original = read("docs/design/history/a12-1217/validator.txt")
  const current = read("parent/tests/a12-evidence-bundle.test.mjs")
  verifyDelta("validator.txt", original, current)
  assert.throws(() => verifyDelta("validator.txt", original, current.replace("!historical.has", "historical.has")))
})

test("A12 allows only the reviewed per-shot timing delta", () => {
  const read = path => readFileSync(new URL("../../" + path, import.meta.url), "utf8").replaceAll("\r\n", "\n")
  const original = read("docs/design/history/a12-1217/design-evidence.txt")
  const current = read("scripts/design-evidence.mjs")
  const check = (before, after) => verifyDelta("design-evidence.txt", before, after)
  check(original, current)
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
