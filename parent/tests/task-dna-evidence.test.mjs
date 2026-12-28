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

// #368 只改了任务详情的切换脚本。用原文的三小段和当前未动部分重建
// 12 月 22 日的精确输入。旧清单只证明原包，当前候选另行核对，正式门禁不读取这里。
const detailPath = "parent/src/pages/tasks/detail.vue"
const detailCandidate = "d7aee5ed3ee4c46e87615b057e1baa040cb989a4fff1de54518706924e8a7d86"
const detailOriginal = "df5ece62498ebca28d29a5859e6ff9e93152bce761d0acdc76cc8499be9d5410"
function checkDetailRevision(entry, source, candidate) {
  const digest = text => createHash("sha256").update(text).digest("hex")
  assert.equal(entry.source, detailPath)
  assert.equal(entry.status, "accepted")
  assert.equal(entry.codeSha256, detailOriginal)
  assert.equal(entry.evidence.manifest, "docs/design-evidence/parent/review-1222.json")
  assert.equal(entry.evidence.sha256, "7a0cf28f3ee7cd43dfade831257afdbd98e700f3764aa9d89e00f50140cc9bdb")
  assert.equal(candidate, detailCandidate)
  assert.equal(digest(source), detailCandidate)
  const original = source
    .replace(/import \{ onLoad,[\s\S]*?from "@\/utils\/auth"/, `import { onLoad, onShow } from "@dcloudio/uni-app"
import { getCurrentStudentId, setCurrentStudentId } from "@/utils/currentStudent"`)
    .replace(/let switchSeq = 0[\s\S]*?(?=function startEdit\(\))/, `async function switchToMessageChild() {
  if (!linkedStudentId.value || switchingChild.value) return
  switchingChild.value = true
  invalidateChildRequests()
  clearForm()
  childLabel.value = "当前孩子"
  businessDate.value = ""
  try {
    await switchStudent(linkedStudentId.value)
    setCurrentStudentId(linkedStudentId.value)
    await loadData(taskId.value)
  } catch (err) {
    uni.showToast({ title: err?.message || "切换孩子失败", icon: "none" })
    if (currentSid.value) await loadData(taskId.value)
  } finally {
    switchingChild.value = false
  }
}

`)
    .replace(/  const changed = hidden && taskId\.value[\s\S]*?&& !changed\) return/, "  if (!bindReturnRefresh.consume(taskId.value)) return")
  assert.equal(digest(original), entry.codeSha256)
}

function checkAcceptance(entry, id, type) {
  if (entry.evidence?.manifest === "docs/design-evidence/parent/review-1218.json") {
    assert.equal(entry.reason, "close-miniapp-review 2026-12-18，29 页及 13 独立状态完成本次测试构建复核")
  } else {
    assert.match(entry.reason, /#325/)
  }
  if (type === "page" && id === "22-tasks-detail" && entry.codeSha256 === detailOriginal) {
    const candidate = JSON.parse(readFileSync(join(ROOT, "docs/design/history/parent-selection-leave-1228.json"), "utf8"))
    const source = readFileSync(join(ROOT, detailPath), "utf8").replace(/\r\n/g, "\n")
    checkDetailRevision(entry, source, candidate.pages[detailPath])
  } else {
    assert.equal(entry.codeSha256, sha256(join(ROOT, entry.source)), id)
  }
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

test("任务详情双重核对拒绝脚本、模板、旧证据和候选摘要的额外变化", () => {
  const entry = {
    source: detailPath, status: "accepted", codeSha256: detailOriginal,
    evidence: { manifest: "docs/design-evidence/parent/review-1222.json", sha256: "7a0cf28f3ee7cd43dfade831257afdbd98e700f3764aa9d89e00f50140cc9bdb" }
  }
  const source = readFileSync(join(ROOT, detailPath), "utf8").replace(/\r\n/g, "\n")
  checkDetailRevision(entry, source, detailCandidate)
  for (const part of ["onHide(cancelChildSwitch)", "<template>", "</style>"]) {
    assert.ok(source.includes(part))
    assert.throws(() => checkDetailRevision(entry, source.replace(part, part + " "), detailCandidate))
  }
  assert.throws(() => checkDetailRevision({ ...entry, codeSha256: detailCandidate }, source, detailCandidate))
  assert.throws(() => checkDetailRevision({ ...entry, evidence: { ...entry.evidence, sha256: detailCandidate } }, source, detailCandidate))
  assert.throws(() => checkDetailRevision(entry, source, detailOriginal))
})

test("#312 任务页在 #325 验收前无评审记录，验收后必须绑定完整证据", () => {
  const lock = JSON.parse(readFileSync(LOCK, "utf8"))
  for (const slug of ["21-tasks", "22-tasks-detail"]) {
    checkAcceptance(lock.pages[slug], slug, "page")
  }

  checkAcceptance(lock.states["21-tasks:empty"], "21-tasks:empty", "state")
})
