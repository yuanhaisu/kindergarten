import test from "node:test"
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { sha256EvidenceFile, validateEvidenceManifest } from "../../scripts/design-evidence.mjs"

const ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))))
const LOCK = join(ROOT, "docs/design-previews/2026-11-13-parent-dna-opendesign/parent-dna.lock.json")

function sha256(path) {
  return createHash("sha256").update(readFileSync(path).toString("utf8").replace(/\r\n/g, "\n")).digest("hex")
}

function checkAcceptance(entry, id, type) {
  if (entry.evidence?.manifest === "docs/design-evidence/parent/review-1218.json") {
    assert.equal(entry.reason, "close-miniapp-review 2026-12-18，29 页及 13 独立状态完成本次测试构建复核")
  } else {
    assert.match(entry.reason, /#325/)
  }
  assert.equal(entry.codeSha256, sha256(join(ROOT, entry.source)), id)
  assert.ok(entry.depsSha, id)
  if (entry.status === "pending") {
    assert.equal(entry.reviewedAt, null, id)
    assert.equal(entry.evidence, undefined, id)
    assert.match(entry.reason, /#312/)
    if (type === "page") assert.match(entry.reason, /pending|未完成|待验收/)
    return
  }
  assert.equal(entry.status, "accepted", id)
  const ref = entry.evidence
  assert.equal(ref.targetId, id)
  assert.equal(ref.targetType, type)
  assert.equal(ref.surface, "parent")
  assert.match(ref.manifest, /^docs\/design-evidence\/parent\/[\w-]+\.json$/)
  const file = join(ROOT, ref.manifest)
  assert.equal(sha256EvidenceFile(file), ref.sha256)
  const manifest = JSON.parse(readFileSync(file, "utf8"))
  assert.deepEqual(validateEvidenceManifest(manifest), [])
  const target = manifest.targets.find(row => row.targetId === id && row.targetType === type)
  assert.ok(target, id)
  for (const key of ["surface", "tier", "route", "source", "query", "designRef", "designSha256"]) {
    assert.equal(target[key], ref[key], id + " " + key)
  }
  for (const key of ["source", "route", "codeSha256", "depsSha", "supportSha256", "sharedSha256", "tokenSha256"]) {
    assert.equal(target[key], entry[key], id + " " + key)
  }
  assert.equal(target.designSha256, entry.designSha)
  // parent-dna-sync 写入本地日期，验收记录的精度为天。
  assert.match(entry.reviewedAt, /^\d{4}-\d{2}-\d{2}$/)
  const endOfReviewDay = Date.parse(entry.reviewedAt + "T23:59:59.999+08:00")
  assert.ok(endOfReviewDay >= Date.parse(manifest.generatedAt), id)
}

test("#312 任务页在 #325 验收前无评审记录，验收后必须绑定完整证据", () => {
  const lock = JSON.parse(readFileSync(LOCK, "utf8"))
  for (const slug of ["21-tasks", "22-tasks-detail"]) {
    checkAcceptance(lock.pages[slug], slug, "page")
  }

  checkAcceptance(lock.states["21-tasks:empty"], "21-tasks:empty", "state")
})
