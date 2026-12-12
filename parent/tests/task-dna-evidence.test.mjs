import test from "node:test"
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))))
const LOCK = join(ROOT, "docs/design-previews/2026-11-13-parent-dna-opendesign/parent-dna.lock.json")

function sha256(path) {
  return createHash("sha256").update(readFileSync(path).toString("utf8").replace(/\r\n/g, "\n")).digest("hex")
}

test("#312 DNA 实现绑定 #325 但保持 pending，不伪造 reviewedAt", () => {
  const lock = JSON.parse(readFileSync(LOCK, "utf8"))
  for (const slug of ["21-tasks", "22-tasks-detail"]) {
    const page = lock.pages[slug]
    assert.equal(page.status, "pending", `${slug} status`)
    assert.equal(page.reviewedAt, null, `${slug} reviewedAt`)
    assert.match(page.reason, /#312/)
    assert.match(page.reason, /#325/)
    assert.match(page.reason, /pending|未完成|待验收/)
    assert.equal(page.codeSha256, sha256(join(ROOT, page.source)), `${slug} code fingerprint`)
    assert.ok(page.depsSha, `${slug} dependency fingerprint`)
    assert.equal(page.evidence, undefined, `${slug} must not carry acceptance evidence`)
  }

  const empty = lock.states["21-tasks:empty"]
  assert.equal(empty.status, "pending")
  assert.equal(empty.reviewedAt, null)
  assert.match(empty.reason, /#312/)
  assert.match(empty.reason, /#325/)
  assert.equal(empty.codeSha256, sha256(join(ROOT, empty.source)), "21 empty code fingerprint")
  assert.ok(empty.depsSha, "21 empty dependency fingerprint")
  assert.equal(empty.evidence, undefined, "21 empty must not carry acceptance evidence")
})
