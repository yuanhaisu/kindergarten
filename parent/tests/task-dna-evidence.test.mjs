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

// 历次复核都保留旧版脚本，模板和样式必须与各自原文一致。只允许候选中的这一组变化。
// 按降序恢复原行，各个摘要再用 LF 全文核对，避免候选更新给旧证据重新指定输入。
const indexPath = "parent/src/pages/tasks/index.vue"
const expectedSources = {
  [indexPath]: ["fcd06b0bde5ff8efc5ef73c4530e6fe3fc140061243d9da295238e7b11d647c5", "a2bc2c98a4b36d869e97a1fb8d3a27a3762c2892861b06276f9380a904f274e0"],
  "parent/src/pages/tasks/detail.vue": ["9d48550fb7278d43390e55aec2eeecdfff3bece68e9340dd7be3f1532f5e7085", "d7aee5ed3ee4c46e87615b057e1baa040cb989a4fff1de54518706924e8a7d86"]
}
const recovery = JSON.parse(readFileSync(join(ROOT, "docs/design/history/parent-task-recovery-1228.json"), "utf8"))
const lifetime = JSON.parse(readFileSync(join(ROOT, "docs/design/history/parent-page-lifetime-1228.json"), "utf8"))
const resume = JSON.parse(readFileSync(join(ROOT, "docs/design/history/parent-inbox-resume-1228.json"), "utf8"))
const detailResume = "8dbdcba75d228a7371e6e7c68a0119e1cf29067a6df630bd2ba35145ff557dd7"
const readPage = path => readFileSync(join(ROOT, path), "utf8").replace(/\r\n/g, "\n")

// 仅还原任务快照移动的那一段。当前候选、移动前、续期守卫和原始验收分别验全文。
const runtime = JSON.parse(readFileSync(join(ROOT, "docs/design/history/parent-dmp-runtime-1228.json"), "utf8"))
const runtimeDetail = "5f572464a06e7816fde3318f7d410d77fbf60ab331ad9de8fa5f8d4e43dae259"
function restoreAsyncDetail(source, snapshot = runtime.pages[detailPath]) {
  assert.equal(snapshot, runtimeDetail)
  assert.equal(createHash("sha256").update(source).digest("hex"), runtimeDetail)
  const shared = `  if (!keepView) loading.value = true
  loadError.value = ""
  missing.value = false
  try {`
  const next = `  const previousSid = currentSid.value
${shared}
    // 微信二次转译前让登录态快照与详情数据处于同一作用域。读取失败也要走 finally。
    taskId.value = Number(id) || 0
    const key = getToken() && taskSelectionKey()`
  const before = `  const key = getToken() && taskSelectionKey()
  const previousSid = currentSid.value
  taskId.value = Number(id) || 0
${shared}`
  assert.equal(source.split(next).length, 2)
  assert.ok(source.indexOf(next) < source.indexOf("</script>"))
  return source.replace(next, before)
}

function recoverTask(path, source, record = recovery[path]) {
  const digest = text => createHash("sha256").update(text).digest("hex")
  const [current, previous] = expectedSources[path]
  assert.equal(record.current, current)
  assert.equal(record.previous, previous)
  assert.equal(lifetime.pages[path], current)
  if (path === detailPath) {
    // 只允许这次回调参数变化。还原后仍须逐字节通过前两次候选与原验收校验。
    assert.equal(resume.pages[path], detailResume)
    source = restoreAsyncDetail(source)
    assert.equal(digest(source), detailResume)
    const changed = "markTaskRead(id, scoped.sid, active).catch("
    assert.equal(source.split(changed).length, 2)
    assert.ok(source.indexOf(changed) < source.indexOf("</script>"))
    source = source.replace(changed, "markTaskRead(id, scoped.sid).catch(")
  }
  assert.equal(digest(source), current)
  const lines = source.split("\n")
  const end = lines.indexOf("</script>")
  assert.ok(end > 0)
  let limit = end
  for (const { line, remove, restore } of [...record.changes].reverse()) {
    assert.ok(Number.isSafeInteger(line) && Number.isSafeInteger(remove))
    assert.ok(line > 1 && remove >= 0 && line - 1 + remove <= limit)
    assert.ok(!restore || restore.endsWith("\n"))
    lines.splice(line - 1, remove, ...restore.split("\n").slice(0, -1))
    limit = line - 1
  }
  const restored = lines.join("\n")
  assert.equal(digest(restored), previous)
  assert.equal(restored.slice(restored.indexOf("</script>")), source.slice(source.indexOf("</script>")))
  return restored
}

// 第一次修复只改了详情切换脚本。用原文的三小段和当时未动部分重建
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
    const source = recoverTask(detailPath, readPage(detailPath))
    checkDetailRevision(entry, source, candidate.pages[detailPath])
  } else if ((id === "21-tasks" || id === "21-tasks:empty") && entry.codeSha256 === expectedSources[indexPath][1]) {
    assert.equal(entry.source, indexPath)
    assert.equal(entry.status, "accepted")
    assert.equal(entry.evidence.manifest, "docs/design-evidence/parent/review-1222.json")
    assert.equal(entry.evidence.sha256, "7a0cf28f3ee7cd43dfade831257afdbd98e700f3764aa9d89e00f50140cc9bdb")
    const prior = recoverTask(indexPath, readPage(indexPath))
    assert.equal(entry.codeSha256, createHash("sha256").update(prior).digest("hex"), id)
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
  const source = recoverTask(detailPath, readPage(detailPath))
  checkDetailRevision(entry, source, detailCandidate)
  for (const part of ["onHide(cancelChildSwitch)", "<template>", "</style>"]) {
    assert.ok(source.includes(part))
    assert.throws(() => checkDetailRevision(entry, source.replace(part, part + " "), detailCandidate))
  }
  assert.throws(() => checkDetailRevision({ ...entry, codeSha256: detailCandidate }, source, detailCandidate))
  assert.throws(() => checkDetailRevision({ ...entry, evidence: { ...entry.evidence, sha256: detailCandidate } }, source, detailCandidate))
  assert.throws(() => checkDetailRevision(entry, source, detailOriginal))
})

test("微信异步加载候选只接受指定的快照位置，不接受旧版冒充现行输入", () => {
  const source = readPage(detailPath)
  const before = restoreAsyncDetail(source)
  assert.equal(createHash("sha256").update(before).digest("hex"), detailResume)
  assert.equal(before.slice(before.indexOf("</script>")), source.slice(source.indexOf("</script>")))
  assert.throws(() => restoreAsyncDetail(source, detailResume))
  assert.throws(() => recoverTask(detailPath, before))
  assert.throws(() => recoverTask(detailPath, source.replace("getToken() && taskSelectionKey()", "null")))
  assert.throws(() => recoverTask(detailPath, source + "\n"))
})

test("任务详情续期守卫和候选不能被旧版或额外修改替代", () => {
  const source = readPage(detailPath)
  for (const replacement of ["", ", stale", ", active "]) {
    assert.throws(() => recoverTask(detailPath, source.replace("scoped.sid, active).catch(", "scoped.sid" + replacement + ").catch(")))
  }
  assert.throws(() => recoverTask(detailPath, source.replace("<template>", "<template> ")))
  assert.notEqual(resume.pages[detailPath], lifetime.pages[detailPath])
})

test("任务列表与详情拒绝源码、历史恢复片段、候选和旧版摘要篡改", () => {
  assert.deepEqual(Object.keys(recovery).sort(), Object.keys(expectedSources).sort())
  for (const [path, original] of Object.entries(recovery)) {
    const source = readPage(path)
    const copy = structuredClone(original)
    copy.changes[0].restore += "// extra\n"
    assert.throws(() => recoverTask(path, source, copy))
    assert.throws(() => recoverTask(path, source + "\n"))
    assert.throws(() => recoverTask(path, source, { ...original, previous: original.current }))
    assert.throws(() => recoverTask(path, source, { ...original, current: original.previous }))
    assert.throws(() => recoverTask(path, source, { ...original, changes: [] }))
  }
})

test("#312 任务页在 #325 验收前无评审记录，验收后必须绑定完整证据", () => {
  const lock = JSON.parse(readFileSync(LOCK, "utf8"))
  for (const slug of ["21-tasks", "22-tasks-detail"]) {
    checkAcceptance(lock.pages[slug], slug, "page")
  }

  checkAcceptance(lock.states["21-tasks:empty"], "21-tasks:empty", "state")
})
