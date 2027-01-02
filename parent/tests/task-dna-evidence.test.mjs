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

// 逐版恢复原文，各个摘要再用 LF 全文核对，避免候选更新给旧证据重新指定输入。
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

// 2d793e3c 只在脚本三处和模板一处加入原照片选择保护，未改样式。
// 核验独立候选后，按此次差异从下往上恢复 0336b26d，再接入原来的校验。
const photoSnapshot = JSON.parse(readFileSync(join(ROOT, "docs/design/history/parent-dmp-task-photo-1229.json"), "utf8"))
const photoDetail = "19079cb4fbeecd58a4294acac86f1e167fcc87c862d95a4ae4d1c70dfdbd9544"
// 独立候选只恢复本次链接拦截的脚本。当前版和前一版都须与原文逐字相符。
const childLinkSnapshot = JSON.parse(readFileSync(join(ROOT, "docs/design/history/parent-dmp-task-link-1229.json"), "utf8"))
const childLinkDetail = "56e393de9a7bbb8823e2b4b3d894d9589f5352b0e50b2ec35dab591fc740571b"

// 本轮只改任务脚本。先验单独的草稿候选，再按行倒序还原先前的预览检查版。
// 当前和先前两份全文都固定，连同更早的任务记录依次校验。
const draftSnapshot = JSON.parse(readFileSync(join(ROOT, "docs/design/history/parent-dmp-edit-drafts-1231.json"), "utf8"))
function restoreDraftEvents(source, snapshot = draftSnapshot) {
  const digest = text => createHash("sha256").update(text).digest("hex")
  assert.equal(snapshot.app, "parent")
  assert.equal(snapshot.pages[detailPath], "ebfee6527e403819436ee930165aa49bf3f457917e01c778d7c43b5699c8d28a")
  assert.equal(digest(source), snapshot.pages[detailPath])
  const lines = source.split("\n")
  lines.splice(784, 1, "  currentSid.value = getCurrentStudentId() || 0", "  detail.value = {}", "  clearForm()")
  lines.splice(770, 1)
  lines.splice(747, 1)
  lines.splice(506, 3)
  lines.splice(447, 1)
  lines.splice(421, 24)
  lines.splice(117, 1)
  lines.splice(113, 0, "  resumeMedia = null", "  if (uploading.value) uni.hideLoading()", "  uploading.value = false")
  lines.splice(100, 10)
  lines.splice(5, 1)
  const previous = lines.join("\n")
  assert.equal(digest(previous), "f6477956c9212297f4d2eda7263a990da4bd50f194d239c414ad45013fe81a5f")
  return previous
}

// 只反向移除本次专属预览检查。旧候选仍严格校验此前的文件和摘要。
function restorePreviewGuard(source) {
  const digest = text => createHash("sha256").update(text).digest("hex")
  assert.equal(digest(source), "f6477956c9212297f4d2eda7263a990da4bd50f194d239c414ad45013fe81a5f")
  const start = "function previewImage(url) {\n"
  const guarded = start + `  if (config.dedicated) {
    if (hidden || !currentSid.value || !detail.value.id || !getToken() || displayedKey !== taskSelectionKey()) return
    // 重新显示时会更新查看范围，旧点击还必须属于本次加载的图片。
    if (url !== currentCheckin.value?.media_url && url !== formMediaPreview.value &&
        !historyRows.value.some(row => row.media_url === url)) return
  }
`
  assert.equal(source.split(guarded).length, 2)
  assert.ok(source.indexOf(guarded) < source.indexOf("</script>"))
  const previous = source.replace(guarded, start)
  assert.equal(digest(previous), childLinkDetail)
  return previous
}

function restoreChildLink(source, snapshot = childLinkSnapshot) {
  const digest = text => createHash("sha256").update(text).digest("hex")
  assert.equal(snapshot.app, "parent")
  assert.equal(snapshot.pages[detailPath], childLinkDetail)
  assert.equal(digest(source), childLinkDetail)
  const lines = source.split("\n")
  assert.ok(lines.indexOf("</script>") > 715)
  assert.equal(lines[714], "  linkedStudentId.value = config.dedicated ? 0 : Number(options?.student_id || 0)")
  lines.splice(704, 11, "  linkedStudentId.value = Number(options?.student_id || 0)", "  currentSid.value = getCurrentStudentId() || 0")
  for (const line of [211, 205, 70]) {
    assert.ok(lines[line - 1].includes("wrongChildLink"))
    lines.splice(line - 1, 1)
  }
  const previous = lines.join("\n")
  assert.equal(digest(previous), photoDetail)
  return previous
}

function restorePhotoChoice(source, snapshot = photoSnapshot) {
  assert.equal(snapshot.app, "parent")
  assert.equal(snapshot.pages[detailPath], photoDetail)
  assert.equal(createHash("sha256").update(source).digest("hex"), photoDetail)
  const lines = source.split("\n")
  function restore(section, line, added, original = []) {
    const start = line - 1
    const end = start + added.length
    const open = lines.indexOf(section === "script" ? "<script setup>" : "<template>")
    assert.ok(open >= 0 && open < start && end <= lines.indexOf(`</${section}>`))
    assert.deepEqual(lines.slice(start, end), added)
    lines.splice(start, added.length, ...original)
  }
  restore("template", 936, [
    '          <view v-if="needsMediaChoice" class="media-copy">',
    '            <text class="media-title" role="alert">原照片暂时无法显示</text>',
    '            <text class="media-note">请添加新照片，或移除原照片后再提交</text>',
    '            <DnaButton type="ghost" size="md" :block="false" :disabled="uploading || submitting" @click="removeMedia">移除原照片</DnaButton>',
    '          </view>',
    '          <view v-else class="media-copy">'
  ], ['          <view class="media-copy">'])
  restore("script", 331, ["      dedicated: Boolean(config.dedicated),"])
  restore("script", 250, ["    dedicated: Boolean(config.dedicated),"])
  restore("script", 163, [
    "const needsMediaChoice = computed(() => !mediaChanged.value && !formMediaPreview.value && originalMediaId.value > 0)",
    "const canSubmit = computed(() => !submitting.value && !uploading.value && !needsMediaChoice.value && !submissionError({"
  ], ["const canSubmit = computed(() => !submitting.value && !uploading.value && !submissionError({"])
  const previous = lines.join("\n")
  assert.equal(createHash("sha256").update(previous).digest("hex"), runtimeDetail)
  return previous
}

// 仅还原任务快照移动的那一段。移动前后、续期守卫和原始验收分别验全文。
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
    // 先逐版撤销草稿处理、预览检查、旧链接拦截、照片选择和快照移动，再核验续期守卫及更早的候选。
    assert.equal(resume.pages[path], detailResume)
    source = restoreAsyncDetail(restorePhotoChoice(restoreChildLink(restorePreviewGuard(restoreDraftEvents(source)))))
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

test("专属任务取消上传和会话撤销只准本次脚本差异，逐版保留旧候选及其后全部检查", () => {
  const source = readPage(detailPath)
  const previous = restoreDraftEvents(source)
  assert.equal(previous.slice(previous.indexOf("</script>")), source.slice(source.indexOf("</script>")))
  assert.throws(() => restoreDraftEvents(previous))
  assert.throws(() => restoreDraftEvents(source, childLinkSnapshot))
  assert.throws(() => restoreDraftEvents(source, { ...draftSnapshot, app: "teacher" }))
  assert.throws(() => restorePreviewGuard(source))
  for (const part of ["clearPendingMedia()", "invalidateDetailSession", '"media-picker", "upload"', "<template>", "</style>"]) {
    assert.ok(source.includes(part))
    const changed = source.replace(part, part + " ")
    const pages = { ...draftSnapshot.pages, [detailPath]: createHash("sha256").update(changed).digest("hex") }
    assert.throws(() => restoreDraftEvents(changed))
    assert.throws(() => restoreDraftEvents(changed, { ...draftSnapshot, pages }))
  }
})

test("专属任务图片预览仅允许本次脚本检查，旧输入和额外变化均拒绝", () => {
  const source = restoreDraftEvents(readPage(detailPath))
  const previous = restorePreviewGuard(source)
  assert.equal(previous.slice(previous.indexOf("</script>")), source.slice(source.indexOf("</script>")))
  assert.throws(() => restorePreviewGuard(previous))
  assert.throws(() => restoreChildLink(source))
  for (const part of ["!historyRows.value.some(", "uni.previewImage(", "<template>", "</style>"]) {
    assert.ok(source.includes(part))
    assert.throws(() => restorePreviewGuard(source.replace(part, part + " ")))
  }
})

test("任务链接修复须逐版核对，跨版本候选、额外改动和旧输入全部拒绝", () => {
  const source = restorePreviewGuard(restoreDraftEvents(readPage(detailPath)))
  const previous = restoreChildLink(source)
  assert.equal(previous.slice(previous.indexOf("</script>")), source.slice(source.indexOf("</script>")))
  assert.throws(() => restoreChildLink(previous))
  assert.throws(() => restoreChildLink(source, photoSnapshot))
  assert.throws(() => restoreChildLink(source, { ...childLinkSnapshot, app: "teacher" }))
  for (const part of ["wrongChildLink", "options.student_id !== String", "<template>", "</style>"]) {
    assert.ok(source.includes(part))
    const changed = source.replace(part, part + " ")
    assert.throws(() => restoreChildLink(changed))
    const pages = { ...childLinkSnapshot.pages, [detailPath]: createHash("sha256").update(changed).digest("hex") }
    assert.throws(() => restoreChildLink(changed, { ...childLinkSnapshot, pages }))
  }
})

test("原照片选择候选只允许指定的脚本和模板变化，不能调换新旧输入或重写历史", () => {
  const source = restoreChildLink(restorePreviewGuard(restoreDraftEvents(readPage(detailPath))))
  const previous = restorePhotoChoice(source)
  assert.notEqual(photoDetail, runtimeDetail)
  assert.equal(previous.slice(previous.indexOf("\n</template>")), source.slice(source.indexOf("\n</template>")))
  assert.throws(() => restorePhotoChoice(previous))
  assert.throws(() => restorePhotoChoice(source, runtime))
  assert.throws(() => restorePhotoChoice(source, { ...photoSnapshot, app: "teacher" }))
  assert.throws(() => restoreAsyncDetail(source))
  assert.throws(() => restoreAsyncDetail(previous, photoDetail))
  for (const part of ["!needsMediaChoice.value", "原照片暂时无法显示", "照片（可选）", "</style>"]) {
    assert.ok(source.includes(part))
    const changed = source.replace(part, part + " ")
    assert.throws(() => restorePhotoChoice(changed))
    const pages = { ...photoSnapshot.pages, [detailPath]: createHash("sha256").update(changed).digest("hex") }
    assert.throws(() => restorePhotoChoice(changed, { ...photoSnapshot, pages }))
  }
  for (const part of ["const canSubmit =", '<view class="media-copy">', "</style>"]) {
    assert.ok(previous.includes(part))
    assert.throws(() => restoreAsyncDetail(previous.replace(part, part + " ")))
  }
})

test("微信异步加载候选只接受指定的快照位置，不接受旧版冒充现行输入", () => {
  const source = readPage(detailPath)
  const asyncSource = restorePhotoChoice(restoreChildLink(restorePreviewGuard(restoreDraftEvents(source))))
  const before = restoreAsyncDetail(asyncSource)
  assert.equal(createHash("sha256").update(before).digest("hex"), detailResume)
  assert.equal(before.slice(before.indexOf("</script>")), asyncSource.slice(asyncSource.indexOf("</script>")))
  assert.throws(() => restoreAsyncDetail(asyncSource, detailResume))
  assert.throws(() => restoreAsyncDetail(before))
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
