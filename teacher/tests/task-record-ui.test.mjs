import test from "node:test"
import assert from "node:assert/strict"
import { existsSync, readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

import {
  HISTORY_EVENT_LABELS,
  RECORD_TASK_FIXED,
  SUPPLEMENT_STICKERS,
  canSubmitTaskForm,
  checkinTrace,
  hasPreviousResponse,
  historyEventLabel,
  isRecordImageMedia,
  isRecordTask,
  isTaskActive,
  lockedFieldsForTask,
  recordResponsePayload,
  taskEditPayload,
  taskCreatePayload,
  visibleRecordResponse
} from "../src/utils/task-record.mjs"
import { shanghaiTodayKey } from "../src/utils/time.js"

const root = join(dirname(fileURLToPath(import.meta.url)), "..")
const read = (path) => readFileSync(join(root, path), "utf8")

const recordTask = {
  recognition_ritual: "sticker",
  allow_public: false,
  star_scope: "task",
  star_goal: 0
}

test("记录型判别只接受贴纸、私密、任务星星范围且目标为 0", () => {
  assert.equal(isRecordTask(recordTask), true)
  assert.equal(isRecordTask({ ...recordTask, recognition_ritual: "voice" }), false)
  assert.equal(isRecordTask({ ...recordTask, recognition_ritual: "class_star" }), false)
  assert.equal(isRecordTask({ ...recordTask, allow_public: true }), false)
  assert.equal(isRecordTask({ ...recordTask, star_scope: "class" }), false)
  assert.equal(isRecordTask({ ...recordTask, star_goal: 20 }), false)
  assert.equal(isRecordTask({}), false, "字段缺失的 legacy 任务不能误判为记录型")
})

test("有效结束复用补交规则：手动结束优先，允许补交截止后仍进行中", () => {
  assert.equal(isTaskActive({ status: 1, end_date: "2026-12-04", allow_late_submission: false }, "2026-12-04"), true)
  assert.equal(isTaskActive({ status: 1, end_date: "2026-12-03", allow_late_submission: false }, "2026-12-04"), false)
  assert.equal(isTaskActive({ status: 1, end_date: "2026-12-03", allow_late_submission: true }, "2026-12-04"), true)
  assert.equal(isTaskActive({ status: 0, end_date: "2026-12-03", allow_late_submission: true }, "2026-12-04"), false)
})

test("修改、撤回、重交痕迹按当前版本与撤回状态判定", () => {
  assert.deepEqual(checkinTrace({ version: 1, withdrawn_at: null, history_summary: [] }), {
    key: "submitted", label: "首次提交", version: 1
  })
  assert.deepEqual(checkinTrace({
    version: 2,
    withdrawn_at: null,
    history_summary: [{ event_type: "modified", version: 2 }]
  }), { key: "modified", label: "家长已修改", version: 2 })
  assert.deepEqual(checkinTrace({
    version: 4,
    withdrawn_at: null,
    history_summary: [{ event_type: "resubmitted", version: 4 }]
  }), { key: "resubmitted", label: "家长已重交", version: 4 })
  assert.deepEqual(checkinTrace({
    version: 3,
    withdrawn_at: "2026-12-04T10:00:00Z",
    history_summary: [{ event_type: "withdrawn", version: 3 }]
  }), { key: "withdrawn", label: "家长已撤回", version: 3 })
})

test("历史事件标签覆盖 append-only 四种事件，未知事件中性降级", () => {
  assert.deepEqual(HISTORY_EVENT_LABELS, {
    submitted: "首次提交",
    modified: "修改内容",
    withdrawn: "撤回提交",
    resubmitted: "重新提交"
  })
  assert.equal(historyEventLabel("modified"), "修改内容")
  assert.equal(historyEventLabel("future-event"), "版本更新")
})

test("编辑冻结：有提交锁结构，活动任务始终锁范围频率日期", () => {
  assert.deepEqual(lockedFieldsForTask({ activity_id: "" }, 0), [])
  assert.deepEqual(lockedFieldsForTask({ activity_id: "" }, 2), [
    "title", "learning_link", "frequency", "start_date", "end_date", "target_student_id"
  ])
  assert.deepEqual(lockedFieldsForTask({ activity_id: "a-1" }, 0), [
    "frequency", "start_date", "end_date", "target_student_id"
  ])
  assert.deepEqual(lockedFieldsForTask({ activity_id: "a-1" }, 2), [
    "title", "learning_link", "frequency", "start_date", "end_date", "target_student_id"
  ])
})

test("创建请求采集补交开关，回应方式固定贴纸加文字", () => {
  const payload = taskCreatePayload({
    title: " 每日阅读 ", description: " 一起读书 ", requirements: " 记录一句话 ",
    learning_link: " 延续主题 ", target_student_id: 0, frequency: "daily",
    start_date: "2026-12-04", end_date: "2026-12-10", allow_late_submission: true
  })
  assert.deepEqual(payload, {
    title: "每日阅读",
    description: "一起读书",
    requirements: ["记录一句话"],
    learning_link: "延续主题",
    target_student_id: 0,
    frequency: "daily",
    start_date: "2026-12-04",
    end_date: "2026-12-10",
    allow_late_submission: true,
    recognition_ritual: "sticker",
    allow_public: false,
    star_scope: "task",
    star_goal: 0
  })
  assert.equal(taskCreatePayload({
    title: "标题", learning_link: "关系", target_student_id: 0,
    frequency: "once", start_date: "2026-12-04", end_date: "2026-12-10"
  }).allow_late_submission, false, "缺省补交开关必须为 false")
  assert.deepEqual(RECORD_TASK_FIXED, {
    recognition_ritual: "sticker", allow_public: false, star_scope: "task", star_goal: 0
  })
})

test("独立任务编辑始终发送补交开关，结构锁定时也保留该安全字段", () => {
  const form = {
    title: "标题", description: "说明", requirements: "要求", learning_link: "学习关系",
    target_student_id: 0, frequency: "daily", start_date: "2026-12-04", end_date: "2026-12-10",
    allow_late_submission: true
  }
  assert.deepEqual(taskEditPayload(form, { lockedFields: [] }), {
    title: "标题", description: "说明", requirements: ["要求"], learning_link: "学习关系",
    target_student_id: 0, frequency: "daily", start_date: "2026-12-04", end_date: "2026-12-10",
    allow_late_submission: true
  })
  assert.deepEqual(taskEditPayload(form, {
    lockedFields: ["title", "learning_link", "frequency", "start_date", "end_date", "target_student_id"]
  }), { description: "说明", requirements: ["要求"], allow_late_submission: true })
  assert.deepEqual(taskEditPayload({ ...form, requirements: "  " }, { lockedFields: [] }).requirements, [])
  assert.deepEqual(taskEditPayload({ ...form, requirements: "要求一\n要求二" }, { lockedFields: [] }).requirements, ["要求一", "要求二"])
})

test("表单门槛与回应载荷遵循记录型边界", () => {
  assert.equal(canSubmitTaskForm({ title: "标题", learning_link: "关系", target_student_id: 0 }), true)
  assert.equal(canSubmitTaskForm({ title: " ", learning_link: "关系", target_student_id: 0 }), false)
  assert.equal(canSubmitTaskForm({ title: "标题", learning_link: "关系", target_student_id: 9 }), false)
  assert.equal(canSubmitTaskForm({ title: "标题", learning_link: "关系", target_student_id: 9 }, true), true)
  assert.deepEqual(recordResponsePayload("heart", "做得真好"), {
    ritual: "sticker", sticker_key: "heart", content: "做得真好"
  })
  assert.throws(() => recordResponsePayload("", "文字"), /贴纸/)
  assert.throws(() => recordResponsePayload("heart", "a".repeat(101)), /100/)
  const starFixture = [...SUPPLEMENT_STICKERS, { key: "star", label: "星星" }]
  assert.equal(starFixture.every((item) => item.key !== "star"), false, "含 star 的夹具必须让断言失败")
  assert.equal(SUPPLEMENT_STICKERS.every((item) => item.key !== "star"), true, "A 页面不提供星星入口")
})

test("A 页面历史只渲染贴纸回应，legacy 语音回应中性隐藏", () => {
  assert.equal(visibleRecordResponse({ ritual: "sticker", sticker_key: "heart" }).sticker_key, "heart")
  assert.equal(visibleRecordResponse({ ritual: "voice", media_url: "x.mp3" }), null)
  assert.equal(visibleRecordResponse({ ritual: "class_star" }), null)
  assert.equal(visibleRecordResponse(null), null)
})

test("记录型附件只渲染图片，legacy 音频与文档中性隐藏", () => {
  assert.equal(isRecordImageMedia({ media_url: "https://cdn.example.com/a.jpg?sign=1" }), true)
  assert.equal(isRecordImageMedia({ media_url: "https://cdn.example.com/a" }), true)
  assert.equal(isRecordImageMedia({ media_url: "https://cdn.example.com/a.mp3?sign=1" }), false)
  assert.equal(isRecordImageMedia({ media_url: "x", file_type: "audio" }), false)
  assert.equal(isRecordImageMedia({ media_url: "x.pdf" }), false)
  assert.equal(isRecordImageMedia({}), false)
})

test("09/10/10a 源码不回流公开、星星、积分、草稿、语音、任务墙与老师已阅", () => {
  const forbidden = [
    /allow_public/i, /class_star/i, /star_scope/i, /star_goal/i, /fetchClassStarJar/i,
    /reviewTeacherTaskPublic/i, /batchRespondTeacherTask/i, /getRecorderManager/i,
    /startRecord\s*\(/i, /语音/, /任务墙/, /老师已阅/, /积分/, /草稿/, /points/i, /draft/i
  ]
  for (const path of ["src/pages/tasks/index.vue", "src/pages/tasks/detail.vue", "src/pages/tasks/create.vue"]) {
    const source = read(path)
    for (const pattern of forbidden) {
      assert.doesNotMatch(source, pattern, `${path} 不应包含 ${pattern}`)
    }
  }
})

test("老师任务导航使用 10a 创建编辑页，且 09 请求服务端记录型统计", () => {
  const pages = JSON.parse(read("src/pages.json"))
  assert.ok(pages.pages.some((page) => page.path === "pages/tasks/create"))
  const index = read("src/pages/tasks/index.vue")
  assert.match(index, /record_only:\s*true/)
  assert.match(index, /filter:\s*filter\.value/)
  assert.match(index, /pages\/tasks\/create\?from=09/)
  assert.match(index, /pages\/tasks\/detail\?from=09&id=/)
  const detail = read("src/pages/tasks/detail.vue")
  assert.match(detail, /pages\/tasks\/create\?id=.*from=10/)
  assert.match(detail, /fetchTeacherTaskCheckinHistory/)
  assert.match(detail, /撤回痕迹/)
  assert.match(detail, /历史任务暂不在此展示/)
  assert.match(detail, /isRecordImageMedia/)
  assert.match(detail, /await loadTask\(\)/)
  assert.doesNotMatch(detail, /uni\.switchTab/)
  assert.doesNotMatch(detail, /function withTimeout/)
  assert.doesNotMatch(read("src/pages/tasks/create.vue"), /function withTimeout/)
})

test("10a 固定回应方式与活动锁定文案，等待表述使用老师会看到", () => {
  const create = read("src/pages/tasks/create.vue")
  assert.match(create, /贴纸\s*\+\s*文字/)
  assert.match(create, /活动任务由管理端整组维护/)
  assert.match(create, /老师会看到/)
  assert.match(create, /截止后不可补交/)
  assert.match(create, /isFieldLocked\("target_student_id"\)\s*\?\s*true/)
})

test("10a 原型资产完整并使用老师端 token", () => {
  const dir = join(root, "..", "docs/design-previews/2026-10-25-full-redesign")
  for (const path of [
    "_shared/fonts.css",
    "_shared/teacher-dna.css",
    "_shared/teacher-dna.js",
    "_shared/task-fixtures.js",
    "_shared/teacher-fixtures.js",
    "teacher/10a-tasks-create/index.html",
    "teacher/10a-tasks-create/styles.css",
    "teacher/10a-tasks-create/app.js",
    "teacher/10a-tasks-create/tokens.css",
    "teacher/10a-tasks-create/preview.png"
  ]) {
    assert.ok(existsSync(join(dir, path)), `缺少原型资产 ${path}`)
  }
  const html = readFileSync(join(dir, "teacher/10a-tasks-create/index.html"), "utf8")
  assert.match(html, /<html[^>]+data-surface="teacher"/)
  assert.match(html, /href="tokens\.css"/)
})

test("上海业务日使用 Asia/Shanghai，不受设备本地时区影响", () => {
  assert.equal(shanghaiTodayKey(new Date("2026-12-04T15:59:59Z")), "2026-12-04")
  assert.equal(shanghaiTodayKey(new Date("2026-12-04T16:00:00Z")), "2026-12-05")
  assert.equal(shanghaiTodayKey(new Date("2026-12-05T00:30:00+08:00")), "2026-12-05")
})

test("编辑保留已转班历史目标时可保存，新目标仍要求在当前名单", () => {
  const form = { title: "标题", learning_link: "关系", target_student_id: 9 }
  assert.equal(canSubmitTaskForm(form, false, { existingTargetID: 9 }), true)
  assert.equal(canSubmitTaskForm(form, false, { existingTargetID: 8 }), false)
  assert.equal(canSubmitTaskForm(form, false), false)
  assert.equal(canSubmitTaskForm(form, true, { existingTargetID: 8 }), true)
})

test("旧回应提示只由真实历史回应决定，服务端布尔优先", () => {
  assert.equal(hasPreviousResponse({
    has_previous_response: false,
    history_summary: [{ event_type: "modified", response_snapshot: null }]
  }), false)
  assert.equal(hasPreviousResponse({
    history_summary: [{ event_type: "modified", response_snapshot: { ritual: "sticker" } }]
  }), true)
  assert.equal(hasPreviousResponse({
    has_previous_response: true,
    history_summary: [{ event_type: "modified", response_snapshot: null }]
  }), true)
  assert.equal(hasPreviousResponse({ has_previous_response: false, history_summary: [] }), false)
})

test("10a 使用提交历史锁定结构，并允许保留失效历史目标", () => {
  const create = read("src/pages/tasks/create.vue")
  assert.match(create, /submission_history_count/)
  assert.doesNotMatch(create, /\btodayKey\b/)
  assert.match(create, /shanghaiTodayKey/)
  assert.match(create, /existingTargetID/)
  assert.match(create, /原目标幼儿/)
})

test("10 返回前台刷新任务与统计，旧回应提示读取真实标志", () => {
  const detail = read("src/pages/tasks/detail.vue")
  assert.match(detail, /onShow\(/)
  assert.match(detail, /onShow\([\s\S]*refreshAll\(\)/)
  assert.match(detail, /hasPreviousResponse\(row\)/)
  assert.match(detail, /business_date/)
  assert.doesNotMatch(detail, /\btodayKey\b/)
})

test("09 状态使用服务端业务日，缺失时按上海计算而非设备日期", () => {
  const index = read("src/pages/tasks/index.vue")
  assert.match(index, /business_date/)
  assert.match(index, /shanghaiTodayKey/)
  assert.doesNotMatch(index, /\btodayKey\b/)
})

test("原型字体引用全部为仓库内可加载资产", () => {
  const dir = join(root, "..", "docs/design-previews/2026-10-25-full-redesign")
  const css = readFileSync(join(dir, "_shared/fonts.css"), "utf8")
  const urls = [...css.matchAll(/url\(["']?([^"')]+)["']?\)/g)].map((match) => match[1])
  assert.ok(urls.length >= 2)
  for (const url of urls) {
    assert.doesNotMatch(url, /^https?:\/\//, "字体不得引入外部追踪")
    assert.ok(existsSync(join(dir, "_shared", url)), `字体资产不存在: ${url}`)
  }
})

test("10 详情单请求读取任务统计与队列，10a 补交开关进入创建与锁定编辑载荷", () => {
  const detail = read("src/pages/tasks/detail.vue")
  assert.match(detail, /fetchTeacherTaskDetail\(taskId\.value/)
  assert.match(detail, /res\.data\?\.task/)
  assert.match(detail, /res\.data\?\.stats/)
  assert.match(detail, /res\.data\?\.checkins\?\.list/)
  assert.doesNotMatch(detail, /fetchTeacherTaskStats|fetchTeacherTaskCheckins|Promise\.all\(\[loadStats|statsError|loadStats/)
  const create = read("src/pages/tasks/create.vue")
  assert.match(create, /fetchTeacherTaskDetail\(editingId\.value/)
  assert.match(create, /toggleLateSubmission/)
  assert.match(create, /allow_late_submission/)
  assert.match(create, /说明、提交要求与补交规则仍可修改/)
})

test("09/10/10a 生产页使用老师端私有画布与 22px H1 token", () => {
  const tokens = JSON.parse(read("../shared-design-tokens/tokens.json"))
  assert.equal(tokens.teacher.color.identity.canvasLight.value, "#F4F0E7")
  assert.equal(tokens.teacher.typography.fontSize.h1.value, 22)
  assert.equal(tokens.shared.color.identity.dna.canvasLight, undefined)
  const required = [
    /var\(--color-identity-canvas-light\)/,
    /\$color-identity-dna-pine/,
    /\$color-identity-dna-hair/,
    /\$border-radius-dna-card/,
    /\$typography-font-family-serif/,
    /\$typography-font-size-h1/
  ]
  for (const path of ["src/pages/tasks/index.vue", "src/pages/tasks/detail.vue", "src/pages/tasks/create.vue"]) {
    const source = read(path)
    for (const pattern of required) assert.match(source, pattern, `${path} 缺少 DNA token ${pattern}`)
    assert.doesNotMatch(source, /var\(--color-identity-dna-bone\)|\$color-brand-primary|\$gradient-brand|\$shadow-(?:sm|md|lg)/, `${path} 不应混用 legacy 品牌/阴影或旧画布`)
  }
})

test("09/10/10a 小字配色满足 WCAG AA，不使用 inkSoft 或软底浅字", () => {
  const paths = ["src/pages/tasks/index.vue", "src/pages/tasks/detail.vue", "src/pages/tasks/create.vue"]
  for (const path of paths) {
    const source = read(path)
    assert.doesNotMatch(source, /color:\s*\$color-identity-dna-ink-soft/, `${path} 小字不得使用对比度不足的 inkSoft`)
  }
  const block = (source, selector) => source.split(selector)[1].split("}")[0]
  const index = read(paths[0])
  assert.match(block(index, ".filter.is-active .filter-count"), /color:\s*\$color-identity-dna-card/)
  const detail = read(paths[1])
  for (const selector of [".chip-frequency", ".hero-learning-label", ".tab.is-active", ".avatar"]) {
    assert.match(block(detail, selector), /color:\s*\$color-identity-dna-pine/, `${selector} 软底小字应使用 pine`)
  }
  assert.match(block(detail, ".trace-tag.is-modified"), /color:\s*\$color-identity-dna-pine/)
  const create = read(paths[2])
  for (const selector of [".success-type", ".picker-avatar"]) {
    assert.match(block(create, selector), /color:\s*\$color-identity-dna-pine/, `${selector} 软底小字应使用 pine`)
  }
})

test("10 未选贴纸时发送按钮禁用且提交函数拒绝发送", () => {
  const detail = read("src/pages/tasks/detail.vue")
  assert.match(detail, /footer-btn primary[^>]*:class="\{ 'is-busy': responding, 'is-disabled': !selectedSticker \}"/)
  assert.match(detail, /:aria-disabled="!selectedSticker \|\| responding"/)
  assert.match(detail, /if \(responding\.value \|\| !composerRow\.value\) return/)
})

test("10/10a 原生转发是主路径，保存海报仅作兜底", () => {
  const detail = read("src/pages/tasks/detail.vue")
  const create = read("src/pages/tasks/create.vue")
  for (const source of [detail, create]) {
    assert.match(source, /onShareAppMessage/)
    assert.match(source, /open-type="share"/)
    assert.match(source, /saveTaskShareCard/)
  }
  assert.match(detail, /pages\/tasks\/detail\?id=\$\{taskId\.value\}&from=share/)
  assert.match(create, /pages\/tasks\/detail\?id=\$\{createdId\.value\}&from=share/)
  assert.match(detail, /保存海报/)
  assert.match(create, /保存海报/)
})

test("10 生产页不暴露 G9 排除的名单、邀请提醒、批量、部分失败与语音能力", () => {
  const detail = read("src/pages/tasks/detail.vue")
  for (const pattern of [
    /未提交名单/, /邀请/, /提醒/, /多选/, /全选/, /批量回应/, /部分失败/,
    /语音/, /老师已阅/, /participants/i, /batchRespondTeacherTask/i
  ]) {
    assert.doesNotMatch(detail, pattern, `10 不应包含 G9 排除能力 ${pattern}`)
  }
  assert.match(detail, /补充回应/)
  assert.match(detail, /查看全部历史/)
})

test("10 closed-next 真实进入下一条待回应提交", () => {
  const app = read("../docs/design-previews/2026-11-19-teacher-dna-validation/teacher/10-tasks-detail/app.js")
  assert.match(app, /requestedState === "closed-next"/)
  assert.match(app, /dockNext\.addEventListener\("click", \(\) => \{\s*const next = firstPending\(\);\s*if \(next\) openDetail\(next\.id\);/)
  assert.match(app, /dockNext\.hidden = state\.mode !== "closed" \|\| !hasNext/)
})

test("10 v1 设计源不暴露 G9 入口、星星或语音转文字", () => {
  const html = read("../docs/design-previews/2026-11-19-teacher-dna-validation/teacher/10-tasks-detail/index.html")
  for (const pattern of [
    /未提交名单/, /邀请/, /提醒/, /多选/, /全选/, /批量回应/, /部分失败/,
    /语音转文字/, /结束任务/, /撤回任务/, /data-sticker="star"/, /data-supplement-sticker="star"/
  ]) {
    assert.doesNotMatch(html, pattern, `10 v1 设计源不应包含 G9 能力 ${pattern}`)
  }
  assert.match(html, /id="dock-next"[^>]*>回应下一条</)
  assert.ok(html.indexOf('id="share-native"') < html.indexOf('id="share-save"'), "原生转发必须是分享主路径")
})

test("G9 v1 页集移除排除状态，补交状态纳入 10a v1", () => {
  const manifest = JSON.parse(read("../docs/product/prd.manifest.json"))
  const detail = manifest.pages.find((page) => page.id === "teacher/10-tasks-detail")
  const excluded = new Set([
    "select", "batch-sticker", "batch-result", "batch-partial", "voice-text",
    "missing", "invite-roster", "remind-confirm", "remind-sending", "remind-success",
    "remind-partial", "remind-unbound", "end-confirm", "ended", "withdraw-confirm", "withdrawn"
  ])
  for (const state of detail.states) assert.equal(excluded.has(state.id), false, `${state.id} 不应进入 10 v1 页集`)
  for (const required of ["parent-withdrawn", "submitted", "modified", "closed", "supplement", "no-submissions"]) {
    assert.ok(detail.states.some((state) => state.id === required), `10 v1 缺少 ${required}`)
  }
  const create = manifest.pages.find((page) => page.id === "teacher/10a-tasks-create")
  assert.equal(create.states.find((state) => state.id === "late")?.kind, "v1")

  const gallery = read("../docs/design-previews/2026-11-19-teacher-dna-validation/index.html")
  const detailSection = gallery.split('id="page-10-tasks-detail"')[1].split("</section>")[0]
  for (const pattern of [/state=select/, /state=batch-/, /state=voice-text/, /state=missing/, /state=invite-roster/, /state=remind-/, /state=end-confirm/, /state=ended/, /state=withdraw-/]) {
    assert.doesNotMatch(detailSection, pattern, `10 画廊不应引用排除状态 ${pattern}`)
  }
  const createSection = gallery.split('id="page-10a-tasks-create"')[1].split("</section>")[0]
  assert.match(createSection, /state=late/)

  const shots = JSON.parse(read("../docs/design-previews/2026-11-19-teacher-dna-validation/_shared/shots-manifest.json"))
  const detailShots = shots.pages["10-tasks-detail"].shots.map((shot) => shot.file)
  for (const pattern of [/^preview-select/, /^preview-batch-/, /^preview-voice-text/, /^preview-missing/, /^preview-invite-roster/, /^preview-remind-/, /^preview-end-confirm/, /^preview-ended\.png$/, /^preview-withdraw/]) {
    assert.equal(detailShots.some((name) => pattern.test(name)), false, `10 截图 manifest 不应记录排除状态 ${pattern}`)
  }
  assert.ok(shots.pages["10a-tasks-create"].shots.some((shot) => shot.file === "preview-late.png"))

  const createPrototype = read("../docs/design-previews/2026-11-19-teacher-dna-validation/teacher/10a-tasks-create/index.html")
  assert.doesNotMatch(createPrototype, /bc-banner|B\/C 参考/)
  assert.doesNotMatch(createPrototype, /未提交名单/)
  assert.doesNotMatch(
    read("../docs/design-previews/2026-11-19-teacher-dna-validation/teacher/10a-tasks-create/app.js"),
    /bc-banner|late-readonly|未提交名单/
  )
  assert.match(createPrototype, /id="late-field"[^>]*>/)
  assert.doesNotMatch(createPrototype, /id="late-field"[^>]*hidden/)
})
