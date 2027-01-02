import test from "node:test"
import { recordPermissions } from "../../scripts/dna-run/parent-fixtures.mjs"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { compileScript, compileTemplate, parse } from "@vue/compiler-sfc"
import * as vue from "vue"
import { renderToString } from "@vue/server-renderer"

import * as time from "../src/utils/time.js"
import * as tasks from "../src/utils/tasks.js"
import * as taskRecord from "../src/utils/taskRecord.mjs"

const vueBindings = Object.fromEntries(
  Object.entries(vue).filter(([key]) => /^[A-Za-z_$][\w$]*$/.test(key))
)

const HERE = dirname(fileURLToPath(import.meta.url))
const DETAIL_FILE = join(HERE, "../src/pages/tasks/detail.vue")
const { descriptor } = parse(readFileSync(DETAIL_FILE, "utf8"), { filename: DETAIL_FILE })
const compiledScript = compileScript(descriptor, { id: "parent-task-detail-render-test" })
const compiledDetail = compiledScript.content
  .replace(/^import\s+[\s\S]*?\s+from\s+["'][^"']+["'];?\s*$/gm, "")
  .replace("export default", "return")
const templateSource = compileTemplate({
  source: descriptor.template.content,
  filename: DETAIL_FILE,
  id: "parent-task-detail-render-test",
  compilerOptions: { bindingMetadata: compiledScript.bindings }
}).code
const templateBindings = { ...vueBindings }
const templateImport = templateSource.match(/^import\s*\{([^}]*)\}\s*from\s*["']vue["']/m)
for (const specifier of templateImport?.[1].split(",") || []) {
  const [imported, local] = specifier.trim().split(/\s+as\s+/)
  if (imported) templateBindings[local || imported] = vueBindings[imported]
}
const compiledTemplate = templateSource
  .replace(/^import\s+[\s\S]*?\s+from\s+["'][^"']+["'];?\s*$/gm, "")
  .replace("export function render", "return function render")

const TODAY = "2026-12-04"
const recordTask = {
  recognition_ritual: "sticker",
  allow_public: false,
  star_scope: "task",
  star_goal: 0
}
const baseTask = {
  ...recordTask,
  id: 7,
  title: "收集十片叶子",
  description: "和孩子一起收集十片不同的叶子。",
  requirements: ["找一片完整的叶子", "说说它的形状", "写一句或拍一张照片"],
  status: 1,
  start_date: "2026-12-01",
  end_date: "2026-12-10",
  business_date: TODAY,
  frequency: "once",
  allow_late_submission: false,
  submitted_current_period: false,
  responded: false,
  can_modify: false,
  can_withdraw: false,
  creator: { nickname: "王老师" },
  current_checkin: null,
  responses: [],
  history_summary: [],
  history_total: 0
}
const submittedCheckin = {
  id: 20,
  date: TODAY,
  created_at: "2026-12-04T01:00:00Z",
  updated_at: "2026-12-04T01:00:00Z",
  version: 1,
  content: "今天和孩子一起捡了十片叶子。",
  media_file_id: 0,
  media_url: "",
  response_id: 0,
  withdrawn: false
}
const endedMissing = { ...baseTask, status: 0, end_date: "2026-12-03" }
const endedUnanswered = {
  ...baseTask,
  status: 0,
  end_date: "2026-12-03",
  submitted_current_period: true,
  current_checkin: submittedCheckin
}
const endedAnswered = {
  ...baseTask,
  status: 0,
  end_date: "2026-12-03",
  submitted_current_period: true,
  responded: true,
  current_checkin: { ...submittedCheckin, response_id: 30 },
  responses: [{
    id: 30,
    ritual: "sticker",
    sticker_key: "star",
    content: "观察得很仔细。",
    teacher: { nickname: "王老师" },
    created_at: "2026-12-04T02:00:00Z",
    supplements: [{
      id: 31,
      ritual: "sticker",
      sticker_key: "flower",
      content: "下次可以试试做书签。",
      created_at: "2026-12-04T02:10:00Z"
    }]
  }]
}

const DnaPage = {
  render() { return vue.h("main", [this.$slots.default?.(), this.$slots.bottom?.()]) }
}
const DnaCard = {
  props: ["padded", "variant", "customClass"],
  render() { return vue.h("section", { class: `dna-card ${this.customClass}` }, this.$slots.default?.()) }
}
const DnaButton = {
  props: ["type", "size", "block", "disabled", "pill"],
  emits: ["click"],
  render() { return vue.h("button", { disabled: this.disabled }, this.$slots.default?.()) }
}
const DnaStateBlock = {
  props: ["state", "title", "description", "actionText", "actionSize"],
  emits: ["action"],
  render() {
    return vue.h("div", { class: `dna-state is-${this.state}` }, [
      vue.h("p", this.title),
      this.description ? vue.h("p", this.description) : null,
      this.actionText ? vue.h("button", this.actionText) : null
    ])
  }
}
const PageShell = {
  render() { return vue.h("main", [this.$slots.default?.(), this.$slots.bottom?.()]) }
}

function createDetailHarness(t, task, options = {}) {
  const initialSid = options.initialSid || 7
  const previousUni = globalThis.uni
  globalThis.uni = {
    hideLoading() {},
    showLoading() {},
    showToast() {},
    chooseImage() {},
    pageScrollTo() {},
    previewImage() {},
    navigateTo() {},
    navigateBack() {},
    reLaunch() {},
    getStorageSync() { return "" },
    setStorageSync() {},
    removeStorageSync() {}
  }
  t.after(() => {
    if (previousUni === undefined) delete globalThis.uni
    else globalThis.uni = previousUni
  })

  const bindings = {
    ...vueBindings,
    onLoad() {},
    onShow() {},
    onHide() {},
    onUnload() {},
    getSessionVersion: () => 1,
    getToken: () => "test-session",
    taskSelectionKey: () => String(initialSid),
    getSelectionRevision: () => 0,
    getCurrentStudentId: () => initialSid,
    setCurrentStudentId() {},
    parseSceneTaskId: () => 0,
    fetchParentHomeOverview: async (studentId) => ({
      data: {
        date: TODAY,
        current_student: {
          id: studentId,
          name: studentId === 8 ? "朵朵" : "乐乐",
          class_name: studentId === 8 ? "小二班" : "小一班"
        }
      }
    }),
    switchStudent: async () => ({}),
    ensureLogin: async () => {},
    uploadFile: async () => ({ data: {} }),
    config: { uploadURL: "https://upload.example.com", dedicated: options.dedicated },
    formatCommentTime: time.formatCommentTime,
    formatDateLabel: time.formatDateLabel,
    formatRecordTime: time.formatRecordTime,
    frequencyLabel: tasks.frequencyLabel,
    ...taskRecord,
    checkinTask: async () => ({}),
    fetchCheckinRevisions: async () => ({ data: { items: [], total: 0 } }),
    fetchTaskDetail: options.fetchTaskDetail || (async () => ({ data: task })),
    markTaskRead: async () => ({}),
    resubmitCheckin: async () => ({}),
    updateCheckin: async () => ({}),
    withdrawCheckin: async () => ({}),
    withStudentScope: options.withStudentScope || (async (fetcher) => ({ sid: initialSid, key: String(initialSid), result: await fetcher(initialSid) })),
    DnaPage,
    DnaCard,
    DnaButton,
    DnaStateBlock,
    PageShell,
    createMediaErrorHandler: (reload) => reload
  }
  const component = new Function(...Object.keys(bindings), compiledDetail)(...Object.values(bindings))
  const api = component.setup({}, { expose() {} })
  const renderTemplate = new Function(...Object.keys(templateBindings), compiledTemplate)(...Object.values(templateBindings))
  const render = async () => {
    const app = vue.createSSRApp({ setup() { return api }, render: renderTemplate })
    return renderToString(app)
  }
  return { api, render }
}

test("任务详情使用 DNA B 组件，并在照片上传前固定显示可见范围", async (t) => {
  t.mock.method(console, "warn", () => {})
  const source = readFileSync(DETAIL_FILE, "utf8")
  assert.match(source, /import DnaPage from "@\/dna\/DnaPage\.vue"/)
  assert.match(source, /import DnaCard from "@\/dna\/DnaCard\.vue"/)
  assert.match(source, /import DnaButton from "@\/dna\/DnaButton\.vue"/)
  assert.match(source, /import DnaStateBlock from "@\/dna\/DnaStateBlock\.vue"/)
  assert.match(source, /<DnaPage\b/)
  assert.match(source, /<DnaCard\b/)
  assert.match(source, /<DnaButton\b/)
  assert.match(source, /:disabled="!canSubmit"\s+muted-disabled/)
  assert.doesNotMatch(source, /\.dock-submit\s*\{[^}]*background:/)
  assert.match(source, /<DnaStateBlock\b/)
  assert.doesNotMatch(source, /PageShell/)
  assert.doesNotMatch(source, /box-shadow\s*:|rgba?\(|#(?:ece6d7|173220|ffffff)\b/i)
  assert.doesNotMatch(source, /stickerGlyph/)
  assert.match(source, /taskSticker\(responses\[0\]\.sticker_key\)/)
  assert.match(source, /taskSticker\(supplement\.sticker_key\)/)
  assert.match(source, /taskSticker\(historyResponse\(row\)\.sticker_key\)/)
  assert.match(source, /\.pill,\s*\.status-pill,\s*\.subtle-tag,\s*\.unread-tag\s*\{[^}]*border-radius:\s*\$border-radius-sm/)
  assert.match(source, /\.status--todo\s*\{[^}]*background:\s*\$color-identity-dna-orange-soft/)
  assert.match(source, /\.status--wait\s*\{[^}]*background:\s*\$color-identity-dna-orange-soft/)
  assert.match(source, /\.status--reply\s*\{[^}]*background:\s*\$color-identity-dna-sage-pale/)
  assert.match(source, /\.status--withdrawn\s*\{[^}]*background:\s*\$color-identity-dna-bone-cool/)
  assert.doesNotMatch(source, /\.status--todo,\s*\.status--wait\s*\{[^}]*sage-pale/)

  const { api, render } = createDetailHarness(t, baseTask)
  await api.loadData(7)
  const html = await render()
  assert.match(html, /class="dna-card/)
  assert.match(html, /收集十片叶子/)
  assert.match(html, /提交记录/)
  assert.match(html, /0 \/ 200/)
  assert.match(html, /添加照片/)
  assert.match(html, /仅本班老师可见，不会公开/)
  assert.ok(html.indexOf("仅本班老师可见，不会公开") < html.indexOf("添加照片"))
  assert.doesNotMatch(html, /⭐|🌟|❤️|👍|🌸|😊|👏/)
  assert.doesNotMatch(html, /participants|邀请|提醒|选中批量|积分|草稿|语音|任务墙|老师已阅/)
})

test("任务详情移除无模板引用的 legacy CSS", () => {
  const source = readFileSync(DETAIL_FILE, "utf8")
  for (const selector of [
    ".card",
    ".response-sticker",
    ".secondary-button",
    ".quiet-button",
    ".state-card",
    ".state-orb",
    ".state-glyph",
    ".state-title",
    ".state-desc",
    ".state-button",
    ".skeleton-list",
    ".skeleton-card",
    ".history-button.is-busy"
  ]) {
    assert.equal(source.includes(selector), false, selector)
  }
  assert.doesNotMatch(source, /(^|\n)\.sk\s*\{/)
  assert.doesNotMatch(source, /@keyframes sk-breathe/)
})

test("补交只按 #277 配置出现，管理端结束后不再开放", async (t) => {
  t.mock.method(console, "warn", () => {})
  const lateTask = { ...baseTask, status: 1, end_date: "2026-12-03", allow_late_submission: true }
  const late = createDetailHarness(t, lateTask)
  await late.api.loadData(7)
  const lateHtml = await late.render()
  assert.match(lateHtml, /可补交/)
  assert.match(lateHtml, /提交补交/)
  assert.match(lateHtml, /仅本班老师可见，不会公开/)

  const ended = createDetailHarness(t, { ...lateTask, status: 0 })
  await ended.api.loadData(7)
  const endedHtml = await ended.render()
  assert.match(endedHtml, /已结束·未提交/)
  assert.match(endedHtml, /这次任务已结束/)
  assert.doesNotMatch(endedHtml, /可补交|提交补交|添加照片/)
})

test("任务详情覆盖等待、回应、修改、撤回、未绑定、不存在与多孩入口", async (t) => {
  t.mock.method(console, "warn", () => {})
  const waitingTask = {
    ...baseTask,
    submitted_current_period: true,
    can_modify: true,
    can_withdraw: true,
    current_checkin: submittedCheckin
  }
  const waiting = createDetailHarness(t, waitingTask)
  await waiting.api.loadData(7)
  const waitingHtml = await waiting.render()
  assert.match(waitingHtml, /我的提交/)
  assert.match(waitingHtml, /修改/)
  assert.match(waitingHtml, /撤回/)

  const respondedTask = {
    ...waitingTask,
    ...recordPermissions({ submitted: true, ended: false }),
    responded: true,
    current_checkin: { ...submittedCheckin, response_id: 30 },
    responses: [{
      id: 30,
      ritual: "sticker",
      sticker_key: "star",
      content: "观察得很仔细。",
      teacher: { nickname: "王老师" },
      created_at: "2026-12-04T02:00:00Z",
      supplements: []
    }]
  }
  const responded = createDetailHarness(t, respondedTask)
  await responded.api.loadData(7)
  const respondedHtml = await responded.render()
  assert.match(respondedHtml, /老师的回应/)
  assert.match(respondedHtml, /观察得很仔细。/)
  assert.doesNotMatch(respondedHtml, /⭐|🌟/)
  assert.match(respondedHtml, /修改或撤回/)
  assert.match(respondedHtml, /action-row/)
  for (const [modify, withdraw] of [[false, false], [true, false], [false, true]]) {
    const limited = createDetailHarness(t, {
      ...respondedTask, can_modify: modify, can_withdraw: withdraw
    })
    await limited.api.loadData(7)
    const html = await limited.render()
    assert.equal(html.includes("action-row"), modify || withdraw)
    const helper = html.match(/class="helper-text"[^>]*>([^<]*)</)?.[1]
    assert.ok(helper)
    assert.equal(helper.includes("修改"), modify)
    assert.equal(helper.includes("撤回"), withdraw)
  }

  const editing = createDetailHarness(t, waitingTask)
  await editing.api.loadData(7)
  editing.api.startEdit()
  const editHtml = await editing.render()
  assert.match(editHtml, /修改提交/)
  assert.match(editHtml, /保存修改/)
  assert.match(editHtml, /仅本班老师可见，不会公开/)

  const withdrawn = createDetailHarness(t, {
    ...baseTask,
    current_checkin: { ...submittedCheckin, withdrawn: true, version: 2 }
  })
  await withdrawn.api.loadData(7)
  const withdrawnHtml = await withdrawn.render()
  assert.match(withdrawnHtml, /重新提交/)
  assert.match(withdrawnHtml, /原提交已撤回/)

  const unbound = createDetailHarness(t, baseTask, { withStudentScope: async () => null })
  await unbound.api.loadData(7)
  const unboundHtml = await unbound.render()
  assert.match(unboundHtml, /未绑定孩子信息/)
  assert.match(unboundHtml, /绑定孩子/)

  const missing = createDetailHarness(t, baseTask, { fetchTaskDetail: async () => ({ data: {} }) })
  await missing.api.loadData(7)
  const missingHtml = await missing.render()
  assert.match(missingHtml, /任务不存在或已撤回/)
  assert.match(missingHtml, /返回任务列表/)

  const duoduo = createDetailHarness(t, baseTask, { initialSid: 8 })
  await duoduo.api.loadData(7)
  const duoduoHtml = await duoduo.render()
  assert.match(duoduoHtml, /朵朵 · 小二班/)
})

test("截止后重交保留首次日期仍显示已补交状态", async (t) => {
  t.mock.method(console, "warn", () => {})
  const { api, render } = createDetailHarness(t, {
    ...baseTask,
    frequency: "once",
    end_date: "2026-12-03",
    allow_late_submission: true,
    submitted_current_period: true,
    current_checkin: {
      ...submittedCheckin,
      date: "2026-12-02",
      updated_at: "2026-12-04T03:00:00+08:00",
      version: 3
    },
    history_total: 3,
    history_summary: [{
      id: 3,
      check_in_id: submittedCheckin.id,
      version: 3,
      content: submittedCheckin.content,
      event_type: "resubmitted",
      event_at: "2026-12-04T03:00:00+08:00"
    }]
  })
  await api.loadData(7)
  const html = await render()
  assert.match(html, /已补交·等老师看到/)
  assert.match(html, /已重新提交/)
  assert.doesNotMatch(html, /已修改/)
  assert.match(html, /我的提交/)
})

test("详情只标记该提交当前版本的修改，旧周期撤回不引导重交", async (t) => {
  t.mock.method(console, "warn", () => {})
  for (const version of [1, 2]) {
    const h = createDetailHarness(t, {
      ...baseTask, submitted_current_period: true, current_checkin: { ...submittedCheckin, version: 2 },
      history_summary: [{ check_in_id: submittedCheckin.id, version, event_type: "modified" }]
    })
    await h.api.loadData(7)
    assert.equal((await h.render()).includes("已修改"), version === 2)
  }
  const h = createDetailHarness(t, {
    ...baseTask, frequency: "daily", submitted_current_period: false,
    current_checkin: { ...submittedCheckin, date: "2026-12-01", withdrawn: true, version: 2 }
  })
  await h.api.loadData(7)
  assert.doesNotMatch(await h.render(), /原提交已撤回|重新提交/)
})

test("任务详情明确渲染已结束未提交、未回应、已回应三种终态", async (t) => {
  t.mock.method(console, "warn", () => {})
  const cases = [
    [endedMissing, "已结束·未提交", "这次任务已结束"],
    [endedUnanswered, "已结束·老师未回应", "老师未回应"],
    [endedAnswered, "已结束·已回应", "任务已结束，你的提交和老师的回应都已保留。"]
  ]
  for (const [task, label, copy] of cases) {
    const { api, render } = createDetailHarness(t, task)
    await api.loadData(7)
    const html = await render()
    assert.match(html, new RegExp(label))
    assert.match(html, new RegExp(copy))
    assert.doesNotMatch(html, /提交记录|添加照片|保存修改|确认撤回/)
    if (task === endedAnswered) {
      assert.match(html, /老师的回应/)
      assert.match(html, /观察得很仔细。/)
      assert.match(html, /下次可以试试做书签。/)
      assert.doesNotMatch(html, /⭐|🌟/)
    }
  }
})

test("已结束任务按本周期提交派生三态，旧周期与撤回不伪装成我的提交", async (t) => {
  t.mock.method(console, "warn", () => {})
  const oldCheckin = { ...submittedCheckin, date: "2026-12-02", content: "旧周期的记录" }
  const oldPeriod = createDetailHarness(t, {
    ...baseTask,
    status: 0,
    end_date: "2026-12-03",
    submitted_current_period: false,
    current_checkin: oldCheckin,
    history_total: 1,
    history_summary: [{
      id: 1,
      version: 1,
      content: oldCheckin.content,
      event_type: "submitted",
      event_at: "2026-12-02T01:00:00Z"
    }]
  })
  await oldPeriod.api.loadData(7)
  const oldPeriodHtml = await oldPeriod.render()
  assert.match(oldPeriodHtml, /已结束·未提交/)
  assert.match(oldPeriodHtml, /这次任务已结束/)
  assert.match(oldPeriodHtml, /返回任务列表/)
  assert.match(oldPeriodHtml, /提交历史/)
  assert.match(oldPeriodHtml, /旧周期的记录/)
  assert.doesNotMatch(oldPeriodHtml, /我的提交/)

  const withdrawn = createDetailHarness(t, {
    ...baseTask,
    status: 0,
    end_date: "2026-12-03",
    submitted_current_period: false,
    current_checkin: { ...submittedCheckin, withdrawn: true, version: 2 },
    history_total: 2,
    history_summary: []
  })
  await withdrawn.api.loadData(7)
  const withdrawnHtml = await withdrawn.render()
  assert.match(withdrawnHtml, /已结束·未提交/)
  assert.match(withdrawnHtml, /这次任务已结束/)
  assert.match(withdrawnHtml, /历史提交已撤回/)
  assert.match(withdrawnHtml, /返回任务列表/)
  assert.doesNotMatch(withdrawnHtml, /已结束·已撤回|我的提交/)
})

test("sticker-only 主回应、补充回应与历史快照渲染真实贴纸，未知 key 中性降级", async (t) => {
  t.mock.method(console, "warn", () => {})
  const heart = String.fromCharCode(0xee0e)
  const flower = String.fromCharCode(0xf409)
  const smile = String.fromCharCode(0xec8c)
  const thumb = String.fromCharCode(0xf206)
  const star = String.fromCharCode(0xf186)

  const current = createDetailHarness(t, {
    ...endedAnswered,
    responses: [{
      id: 30,
      ritual: "sticker",
      sticker_key: "heart",
      content: "",
      teacher: { nickname: "王老师" },
      created_at: "2026-12-04T02:00:00Z",
      supplements: [{
        id: 31,
        ritual: "sticker",
        sticker_key: "flower",
        content: "",
        created_at: "2026-12-04T02:10:00Z"
      }]
    }]
  })
  await current.api.loadData(7)
  const currentHtml = await current.render()
  assert.match(currentHtml, /aria-label="爱心"/)
  assert.ok(currentHtml.includes(heart))
  assert.match(currentHtml, /aria-label="小花"/)
  assert.ok(currentHtml.includes(flower))
  assert.doesNotMatch(currentHtml, /⭐|🌟/)
  assert.ok(!currentHtml.includes(star))

  const historical = createDetailHarness(t, {
    ...baseTask,
    submitted_current_period: true,
    current_checkin: { ...submittedCheckin, response_id: 0 },
    history_total: 2,
    history_summary: [{
      id: 1,
      version: 1,
      content: "旧周期的记录",
      event_type: "submitted",
      event_at: "2026-12-02T01:00:00Z",
      response_snapshot: { id: 40, ritual: "sticker", sticker_key: "smile", content: "" },
      supplements_snapshot: [{ id: 41, ritual: "sticker", sticker_key: "thumb", content: "" }]
    }]
  })
  await historical.api.loadData(7)
  const historyHtml = await historical.render()
  assert.match(historyHtml, /老师的历史回应/)
  assert.match(historyHtml, /aria-label="微笑"/)
  assert.ok(historyHtml.includes(smile))
  assert.match(historyHtml, /老师的历史补充/)
  assert.match(historyHtml, /aria-label="点赞"/)
  assert.ok(historyHtml.includes(thumb))

  const unknown = createDetailHarness(t, {
    ...endedAnswered,
    current_checkin: { ...endedAnswered.current_checkin, response_id: 50 },
    responses: [{
      id: 50,
      ritual: "sticker",
      sticker_key: "future-sticker",
      content: "",
      teacher: { nickname: "王老师" },
      created_at: "2026-12-04T02:00:00Z",
      supplements: []
    }]
  })
  await unknown.api.loadData(7)
  const unknownHtml = await unknown.render()
  assert.match(unknownHtml, /aria-label="贴纸"/)
  assert.match(unknownHtml, />贴纸</)
  assert.doesNotMatch(unknownHtml, /⭐|🌟/)
  assert.ok(!unknownHtml.includes(star))
})

test("撤回记录只有原图编号时，可以选择换图或明确移除", async (t) => {
  const { api, render } = createDetailHarness(t, {
    ...baseTask,
    current_checkin: { ...submittedCheckin, version: 2, withdrawn: true, media_file_id: 31, media_url: "" }
  }, { dedicated: true })
  await api.loadData(7)
  const html = await render()
  assert.match(html, /原照片暂时无法显示/)
  assert.match(html, /添加新照片/)
  assert.match(html, /移除原照片<\//)
  api.removeMedia()
  assert.doesNotMatch(await render(), /原照片暂时无法显示|移除原照片/)
})
