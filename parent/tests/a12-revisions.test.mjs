import test from "node:test"
import assert from "node:assert/strict"
import { verifyDelta, verifyRevision } from "./a12-source-revisions.mjs"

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
