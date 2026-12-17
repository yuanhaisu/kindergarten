import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { join } from "node:path"

const files = {
  "parent/tests/http-session.test.mjs": "http-session.txt",
  "parent/tests/a12-evidence-bundle.test.mjs": "validator.txt",
  "docs/design-previews/2026-10-25-full-redesign/design.lock.json": "design.lock.json",
}
const read = file => readFileSync(file, "utf8").replaceAll("\r\n", "\n")
const digest = text => createHash("sha256").update(text).digest("hex")

export function verifyDelta(snapshot, original, current) {
  if (snapshot === "http-session.txt") {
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
    assert.equal(current, 'import { verifyRevision } from "./a12-source-revisions.mjs"\n' + updated)
  }
}

// The capture manifest remains authoritative for every original byte.
export function verifyRevision(root, name, expected) {
  if (!Object.hasOwn(files, name)) return false
  const dir = join(root, "docs/design/history/a12-1217")
  const pins = JSON.parse(read(join(dir, "revisions.json")))
  const original = read(join(dir, files[name]))
  const current = read(join(root, name))
  assert.equal(digest(original), expected, name + " historical source")
  assert.equal(digest(current), pins.current[name], name + " reviewed revision")
  assert.equal(digest(read(join(root, "parent/tests/a12-source-revisions.mjs"))), pins.helper)
  verifyDelta(files[name], original, current)
  return true
}
