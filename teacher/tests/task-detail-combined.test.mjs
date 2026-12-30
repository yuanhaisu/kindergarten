import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { compileScript, compileTemplate, parse } from "@vue/compiler-sfc"
import * as vue from "vue"

import * as time from "../src/utils/time.js"
import * as tasks from "../src/utils/tasks.js"
import * as taskRecord from "../src/utils/task-record.mjs"
import { closeTeacherPreview } from "../src/utils/dedicatedPreview.mjs"
import { createTeacherSession } from "../src/utils/dedicatedSession.mjs"
import { app as schoolApp } from "./helpers/dedicated.mjs"
import { taskSharePalette, buildParentTaskNavigation, buildTaskSharePayload } from "../src/utils/task-share.mjs"

const vueBindings = Object.fromEntries(
  Object.entries(vue).filter(([key]) => /^[A-Za-z_$][\w$]*$/.test(key))
)
const HERE = dirname(fileURLToPath(import.meta.url))
const DETAIL_FILE = join(HERE, "../src/pages/tasks/detail.vue")
const { descriptor } = parse(readFileSync(DETAIL_FILE, "utf8"), { filename: DETAIL_FILE })
const compiledScript = compileScript(descriptor, { id: "teacher-task-detail-combined-test" })
const compiledDetail = compiledScript.content
  .replace(/^import\s+[\s\S]*?\s+from\s+["'][^"']+["'];?\s*$/gm, "")
  .replace("export default", "return")
const templateSource = compileTemplate({
  source: descriptor.template.content,
  filename: DETAIL_FILE,
  id: "teacher-task-detail-combined-test",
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
const flush = () => new Promise((resolve) => setImmediate(resolve))
const designTokens = JSON.parse(readFileSync(join(HERE, "../../shared-design-tokens/tokens.json"), "utf8"))

function hostNode(tag, text = "") {
  return { tag, text, children: [], props: {}, parent: null }
}

function createMemoryRenderer() {
  return vue.createRenderer({
    createElement: (tag) => hostNode(tag),
    createText: (text) => hostNode("#text", text),
    createComment: (text) => hostNode("#comment", text),
    setText(node, text) { node.text = text },
    setElementText(node, text) { node.children = [hostNode("#text", text)] },
    insert(child, parent, anchor = null) {
      if (child.parent) child.parent.children = child.parent.children.filter((item) => item !== child)
      child.parent = parent
      const index = anchor ? parent.children.indexOf(anchor) : -1
      if (index < 0) parent.children.push(child)
      else parent.children.splice(index, 0, child)
    },
    remove(child) {
      if (child.parent) child.parent.children = child.parent.children.filter((item) => item !== child)
      child.parent = null
    },
    parentNode: (node) => node.parent,
    nextSibling(node) {
      if (!node.parent) return null
      return node.parent.children[node.parent.children.indexOf(node) + 1] || null
    },
    patchProp(node, key, _previous, next) { node.props[key] = next },
    querySelector() { return null },
    setScopeId() {},
    insertStaticContent(content, parent, anchor = null) {
      const node = hostNode("#static", content)
      this.insert(node, parent, anchor)
      return [node, node]
    },
    cloneNode(node) {
      const clone = hostNode(node.tag, node.text)
      clone.props = { ...node.props }
      clone.children = node.children.map((child) => this.cloneNode(child))
      clone.children.forEach((child) => { child.parent = clone })
      return clone
    }
  })
}

function walkNodes(node, visit) {
  if (!node) return []
  const found = visit(node) ? [node] : []
  for (const child of node.children || []) found.push(...walkNodes(child, visit))
  return found
}

function nodeText(node) {
  if (!node) return ""
  if (node.tag === "#text") return node.text
  return (node.children || []).map(nodeText).join("")
}

function hasClass(node, className) {
  return String(node.props?.class || "").split(/\s+/).includes(className)
}

const recordTask = {
  id: 7,
  title: "每日阅读10分钟",
  recognition_ritual: "sticker",
  allow_public: false,
  star_scope: "task",
  star_goal: 0,
  business_date: "2026-12-05",
  frequency: "daily",
  start_date: "2026-12-01",
  end_date: "2026-12-10",
  target_student_id: 0,
  requirements: ["记录一句话"]
}

function createDetailHarness(t, overrides = {}) {
  let loadHandler
  let showHandler
  let unloadHandler
  let shareHandler
  const previousUni = globalThis.uni
  const previousWx = globalThis.wx
  const toasts = []
  const shareMenus = []
  const miniProgramNavigation = []
  const navigation = []
  globalThis.wx = {
    navigateToMiniProgram(options) {
      miniProgramNavigation.push(options)
      options.success?.({})
    }
  }
  globalThis.uni = {
    showToast(options) { toasts.push(options) },
    showLoading() {},
    hideLoading() {},
    showShareMenu(options) { shareMenus.push({ method: "show", ...options }) },
    hideShareMenu(options) { shareMenus.push({ method: "hide", ...options }) },
    stopPullDownRefresh() {},
    navigateTo(options) { navigation.push({ method: "navigateTo", ...options }) },
    navigateBack(options) { navigation.push({ method: "navigateBack", ...options }) },
    reLaunch(options) { navigation.push({ method: "reLaunch", ...options }) },
    redirectTo(options) { navigation.push({ method: "redirectTo", ...options }) },
    previewImage() {}
  }
  t.after(() => {
    if (previousUni === undefined) delete globalThis.uni
    else globalThis.uni = previousUni
    if (previousWx === undefined) delete globalThis.wx
    else globalThis.wx = previousWx
  })
  const bindings = {
    ...vueBindings,
    designTokens,
    taskSharePalette,
    buildParentTaskNavigation,
    teacherSession: overrides.session || (overrides.schoolShare ? createTeacherSession(schoolApp) : null),
    closeTeacherPreview,
    resolveTeacherPreview: overrides.resolveTeacherPreview,
    buildTaskSharePayload: overrides.schoolShare || buildTaskSharePayload,
    onLoad(handler) { loadHandler = handler },
    onUnload(handler) { unloadHandler = handler },
    onShow(handler) { showHandler = handler },
    onPullDownRefresh() {},
    onShareAppMessage(handler) { shareHandler = handler },
    fetchTeacherTaskDetail: overrides.fetchTeacherTaskDetail || (async () => ({ data: {} })),
    fetchTeacherTaskCheckinHistory: overrides.fetchTeacherTaskCheckinHistory || (async () => ({ data: { list: [], total: 0 } })),
    respondTeacherTask: overrides.respondTeacherTask || (async () => ({})),
    supplementTeacherResponse: overrides.supplementTeacherResponse || (async () => ({})),
    fetchTaskShareCard: overrides.fetchTaskShareCard || (async () => ({})),
    fetchTeacherClassInfo: overrides.fetchTeacherClassInfo || (async () => ({ data: { id: 1, name: "小一班" } })),
    fetchTeacherClassList: async () => ({ data: [{ class_id: 1, class_name: "小一班", parent_count: 28 }] }),
    prepareTaskSharePoster: overrides.prepareTaskSharePoster || (async () => ({
      filePath: "/tmp/task-share/task-7-poster.png",
      width: 750,
      height: 1000
    })),
    saveTaskSharePoster: overrides.saveTaskSharePoster || (async () => "/tmp/task-share/task-7-poster.png"),
    formatClock: time.formatClock,
    formatCommentTime: time.formatCommentTime,
    formatDateLabel: time.formatDateLabel,
    formatRecordTime: time.formatRecordTime,
    shanghaiTodayKey: time.shanghaiTodayKey,
    freqLabel: tasks.freqLabel,
    legacyStickerGlyph: tasks.stickerGlyph,
    ...taskRecord,
    PageShell: {
      render() { return vue.h("main", [this.$slots.default?.(), this.$slots.bottom?.()]) }
    }
  }
  const component = new Function(...Object.keys(bindings), compiledDetail)(...Object.values(bindings))
  const api = component.setup({}, { expose() {} })
  const renderer = createMemoryRenderer()
  const root = hostNode("root")
  const renderTemplate = new Function(...Object.keys(templateBindings), compiledTemplate)(...Object.values(templateBindings))
  const app = renderer.createApp({ setup() { return api }, render: renderTemplate })
  app.config.warnHandler = () => {}
  app.mount(root)
  const find = (predicate) => walkNodes(root, predicate)
  const click = async (node) => {
    assert.equal(typeof node?.props?.onClick, "function", "点击目标必须绑定生产模板事件")
    node.props.onClick({})
    await vue.nextTick()
    await flush()
    await vue.nextTick()
  }
  t.after(() => { unloadHandler?.(); app.unmount() })
  return {
    api,
    root,
    find,
    click,
    text: () => nodeText(root),
    toasts,
    shareMenus,
    miniProgramNavigation,
    navigation,
    load: (options) => loadHandler(options),
    show: () => showHandler?.(),
    unload: () => unloadHandler?.(),
    share: () => shareHandler()
  }
}

test("老师详情不把存量 star 或未知贴纸渲染成星星", async (t) => {
  const { api } = createDetailHarness(t, { fetchTeacherTaskDetail: async () => ({ data: {} }) })
  assert.equal(api.stickerGlyph("star"), "•")
  assert.equal(api.stickerGlyph("future-sticker"), "•")
  assert.equal(api.stickerGlyph("heart"), "")
  assert.equal(api.stickerGlyph("flower"), "")
})

test("生产详情未选贴纸时发送按钮真实禁用且点击不会请求接口", async (t) => {
  let respondCalls = 0
  const harness = createDetailHarness(t, {
    fetchTeacherTaskDetail: async () => ({
      data: {
        task: recordTask,
        stats: { current_participant_count: 0, total_students: 1, pending_count: 1, responded_count: 0, unsubmitted_count: 1 },
        checkins: { list: [{ id: 70, student_id: 9, student: { name: "乐乐" }, response_id: 0 }], total: 1 }
      }
    }),
    respondTeacherTask: async () => {
      respondCalls += 1
      return {}
    }
  })
  harness.load({ id: "7", from: "09" })
  await flush()
  await harness.click(harness.find((node) => hasClass(node, "primary-action"))[0])
  const send = harness.find((node) => hasClass(node, "footer-btn") && hasClass(node, "primary"))[0]
  assert.equal(send.props["aria-disabled"], true)
  assert.equal(hasClass(send, "is-disabled"), true)
  await harness.click(send)
  assert.equal(respondCalls, 0)
  assert.match(harness.api.responseError.value, /贴纸/)
})

test("老师详情只发一次 combined 请求并同时落任务统计与队列", async (t) => {
  const calls = []
  const harness = createDetailHarness(t, {
    fetchTeacherTaskDetail: async (id, params, options) => {
      calls.push({ id, params, options })
      return {
        data: {
          task: { ...recordTask, title: " combined 任务 " },
          stats: { current_participant_count: 1, total_students: 2, pending_count: 1, responded_count: 0, unsubmitted_count: 1 },
          checkins: { list: [{ id: 70, student_id: 9, response_id: 0, withdrawn_at: null }], total: 1 }
        }
      }
    }
  })
  const { api, load } = harness
  load({ id: "7", from: "09" })
  await flush()
  assert.equal(calls.length, 1)
  assert.deepEqual(calls[0], { id: 7, params: {}, options: { silent: true } })
  assert.equal(api.task.value.title, " combined 任务 ")
  assert.equal(api.stats.value.pending_count, 1)
  assert.equal(api.allRows.value.length, 1)
  assert.equal(api.hasLoaded.value, true)
  api.goEdit()
  assert.deepEqual(harness.navigation.at(-1), {
    method: "navigateTo",
    url: "/pages/tasks/create?id=7&from=10"
  })
})

test("生产 detail.vue 回应后进入 closed 态，点击回应下一条打开下一条而非直接提交", async (t) => {
  let responded = false
  const respondCalls = []
  const harness = createDetailHarness(t, {
    fetchTeacherTaskDetail: async () => ({
      data: {
        task: recordTask,
        stats: { current_participant_count: 0, total_students: 2, pending_count: responded ? 1 : 2, responded_count: responded ? 1 : 0, unsubmitted_count: 2 },
        checkins: {
          list: [
            { id: 70, student_id: 9, student: { name: "乐乐" }, response_id: responded ? 1 : 0, response: responded ? { ritual: "sticker", sticker_key: "heart", content: "读得认真" } : null, created_at: "2026-12-05T08:00:00Z", date: "2026-12-05" },
            { id: 71, student_id: 10, student: { name: "朵朵" }, response_id: 0, response: null, created_at: "2026-12-05T08:10:00Z", date: "2026-12-05" }
          ],
          total: 2
        }
      }
    }),
    respondTeacherTask: async (_taskId, checkinId) => {
      respondCalls.push(checkinId)
      responded = true
      return {}
    }
  })
  harness.load({ id: "7", from: "09" })
  await flush()

  await harness.click(harness.find((node) => hasClass(node, "primary-action"))[0])
  await harness.click(harness.find((node) => hasClass(node, "sticker-option"))[0])
  await harness.click(harness.find((node) => hasClass(node, "footer-btn") && hasClass(node, "primary"))[0])

  assert.deepEqual(respondCalls, [70])
  assert.match(harness.text(), /回应已提交/)
  const next = harness.find((node) => node.props?.id === "closed-next")[0]
  assert.ok(next, "closed 态必须提供回应下一条")
  assert.ok(harness.find((node) => node.props?.id === "closed-back")[0], "closed 态必须提供返回待回应")
  await harness.click(next)
  assert.equal(harness.api.composerOpen.value, true)
  assert.equal(harness.api.composerRow.value.id, 71)
  assert.deepEqual(respondCalls, [70], "回应下一条只能打开面板，不能代替老师提交")
})

test("生产详情补充成功显示刚新增的补充内容与补充 +1，不显示主回应关闭文案或下一条", async (t) => {
  let supplementPayload
  const harness = createDetailHarness(t, {
    fetchTeacherTaskDetail: async () => ({
      data: {
        task: recordTask,
        stats: { current_participant_count: 1, total_students: 1, pending_count: 0, responded_count: 1, unsubmitted_count: 0 },
        checkins: {
          list: [{
            id: 70,
            student_id: 9,
            student: { name: "乐乐" },
            response_id: 1,
            response: { ritual: "sticker", sticker_key: "heart", content: "读得认真" },
            supplements: [],
            created_at: "2026-12-05T08:00:00Z",
            date: "2026-12-05"
          }],
          total: 1
        }
      }
    }),
    supplementTeacherResponse: async (_taskId, checkinId, payload) => {
      supplementPayload = { checkinId, payload }
      return { data: { id: 77, created_at: "2026-12-05T09:00:00Z" } }
    }
  })
  harness.load({ id: "7", from: "09" })
  await flush()
  await harness.click(harness.find((node) => hasClass(node, "tab") && nodeText(node).includes("已回应"))[0])
  const supplement = harness.find((node) => hasClass(node, "text-action") && nodeText(node).includes("补充回应"))[0]
  await harness.click(supplement)
  await harness.click(harness.find((node) => hasClass(node, "sticker-option") && nodeText(node).includes("爱心"))[0])
  const input = harness.find((node) => node.props?.class === "response-input")[0]
  assert.ok(input, "补充面板必须存在真实输入框")
  input.props.onInput({ detail: { value: "今天还自己讲了故事" } })
  await harness.click(harness.find((node) => hasClass(node, "footer-btn") && hasClass(node, "primary"))[0])
  assert.deepEqual(supplementPayload, {
    checkinId: 70,
    payload: { ritual: "sticker", sticker_key: "heart", content: "今天还自己讲了故事" }
  })
  assert.equal(harness.toasts.at(-1)?.title, "补充回应已发送")
  assert.match(harness.text(), /补充回应已发送/)
  assert.match(harness.text(), /补充 \+1/)
  assert.match(harness.text(), /今天还自己讲了故事/)
  assert.doesNotMatch(harness.text(), /本条提交已关闭/)
  assert.equal(harness.find((node) => node.props?.id === "closed-next").length, 0)
})

test("主回应成功后刷新失败仍本地关闭该行，并显示重试且不提供旧行下一条", async (t) => {
  let detailCalls = 0
  const harness = createDetailHarness(t, {
    fetchTeacherTaskDetail: async () => {
      detailCalls += 1
      if (detailCalls > 1) throw new Error("network")
      return {
        data: {
          task: recordTask,
          stats: { current_participant_count: 0, total_students: 2, pending_count: 2, responded_count: 0, unsubmitted_count: 2 },
          checkins: {
            list: [
              { id: 70, student_id: 9, student: { name: "乐乐" }, response_id: 0, created_at: "2026-12-05T08:00:00Z", date: "2026-12-05" },
              { id: 71, student_id: 10, student: { name: "朵朵" }, response_id: 0, created_at: "2026-12-05T08:10:00Z", date: "2026-12-05" }
            ],
            total: 2
          }
        }
      }
    },
    respondTeacherTask: async () => ({ data: { id: 50, created_at: "2026-12-05T09:00:00Z" } })
  })
  harness.load({ id: "7", from: "09" })
  await flush()
  await harness.click(harness.find((node) => hasClass(node, "primary-action"))[0])
  await harness.click(harness.find((node) => hasClass(node, "sticker-option"))[0])
  await harness.click(harness.find((node) => hasClass(node, "footer-btn") && hasClass(node, "primary"))[0])
  assert.match(harness.text(), /回应已提交/)
  assert.match(harness.text(), /任务详情加载失败/)
  assert.equal(harness.api.pendingRows.value.some((row) => row.id === 70), false)
  assert.equal(harness.find((node) => node.props?.id === "closed-next").length, 0)
  const retry = harness.find((node) => hasClass(node, "error-strip") && nodeText(node).includes("任务详情加载失败"))[0]
  assert.ok(retry, "关闭态必须显示刷新错误与重试入口")
})

test("详情统计缺失或 null 显示暂不可用，真实队列 fallback 仍生效", async (t) => {
  const harness = createDetailHarness(t, {
    fetchTeacherTaskDetail: async () => ({
      data: {
        task: recordTask,
        stats: {
          current_participant_count: null,
          participant_count: null,
          total_students: null,
          pending_count: null,
          responded_count: null,
          unsubmitted_count: null
        },
        checkins: {
          list: [
            { id: 70, student_id: 9, response_id: 0, withdrawn_at: null },
            { id: 71, student_id: 9, response_id: 1, withdrawn_at: null }
          ],
          total: 2
        }
      }
    })
  })
  harness.load({ id: "7", from: "09" })
  await flush()
  assert.equal(harness.api.participantCount.value, 1, "stats 缺失时保留真实提交队列 fallback")
  assert.equal(harness.api.pendingCount.value, 1)
  assert.equal(harness.api.respondedCount.value, 1)
  assert.equal(harness.api.totalStudents.value, null)
  assert.equal(harness.api.unsubmittedCount.value, null)
  assert.match(harness.text(), /暂不可用/)
  assert.doesNotMatch(harness.text(), /0\/0/)
})

for (const [label, status, endDate, allowLate, active] of [
  ["截止当天", 1, "2026-12-05", false, true],
  ["已截止且不允许补交", 1, "2026-12-04", false, false],
  ["已截止且允许补交", 1, "2026-12-04", true, true],
  ["手动关闭且曾允许补交", 0, "2026-12-04", true, false]
]) {
  test(`无提交 · ${label} · 保留编辑入口，仅有效任务可以引导提交`, async (t) => {
    const harness = createDetailHarness(t, {
      fetchTeacherTaskDetail: async () => ({
        data: {
          task: { ...recordTask, status, end_date: endDate, allow_late_submission: allowLate },
          stats: { current_participant_count: 0, total_students: 1, unsubmitted_count: 1 },
          checkins: { list: [], total: 0 }
        }
      })
    })
    harness.load({ id: "7", from: "09" })
    await flush()
    const text = harness.text()
    assert.match(text, /编辑任务/)
    if (active) {
      assert.match(text, /还没有家长提交/)
      assert.equal(text.match(/保存海报/g)?.length, 1)
      assert.equal(text.match(/转发给家长|分享任务/g)?.length, 1)
    } else {
      assert.match(text, /已结束/)
      assert.match(text, /本次任务没有提交记录/)
      assert.doesNotMatch(text, /保存海报|转发给家长|分享任务|把任务发给家长|提交后会出现/)
    }
  })
}

const familyTask = () => ({ data:{
  task:recordTask, stats:{ total_students:3 },
  checkins:{ list:[{ id:70, student_id:9, student:{ name:"测试幼儿" }, content:"家庭提交",
    media_type:"image", media_url:"private.jpg", media_file_id:17, version:2, history_total:6 }] }
} })

test("专属详情收到已删除任务的拒绝后撤下家庭提交、历史及缩略图，迟到的历史翻页不得恢复", async t => {
  let deleted = false
  const late = Promise.withResolvers()
  const h = createDetailHarness(t, {
    schoolShare: input => input,
    fetchTeacherTaskDetail: async () => {
      if (deleted) throw {code:40400, message:"PRIVATE"}
      return familyTask()
    },
    fetchTeacherTaskCheckinHistory: async (_task, _row, {page}) => page === 1 ? {data:{
      items:[{id:71, version:1, content:"历史提交", media_type:"image", media_url:"history.jpg"}], total:6
    }} : late.promise
  })
  h.load({id:"7"})
  await flush()
  await h.click(h.find(node => hasClass(node,"text-action") && nodeText(node) === "查看历史")[0])
  assert.match(h.text(), /家庭提交.*历史提交/)
  assert.equal(h.find(node => node.tag === "image").length, 2)
  const pending = h.api.loadHistory(2)
  deleted = true
  h.show()
  await flush()
  assert.match(h.text(), /任务已删除或无权查看/)
  late.resolve({data:{items:[{id:72,content:"迟到历史"}],total:6}})
  await pending
  assert.doesNotMatch(h.text(), /测试幼儿|家庭提交|历史提交|迟到历史|每日阅读|PRIVATE|显示上次结果|编辑任务/)
  assert.equal(h.find(node => node.tag === "image").length, 0)
  assert.deepEqual(h.api.historyItems.value, [])
  assert.equal(h.api.historyRow.value, null)
  assert.deepEqual(h.api.stats.value, {})
  assert.equal(h.share().poster, null)
  assert.equal(h.shareMenus.at(-1).method, "hide")
})

test("专属并发刷新中任一次同任务的明确拒绝立即生效，后到的成功不能复活旧记录", async t => {
  const denied = Promise.withResolvers()
  const late = Promise.withResolvers()
  const replies = [familyTask(), denied.promise, late.promise]
  const h = createDetailHarness(t,{
    schoolShare: input => input,
    fetchTeacherTaskDetail: () => replies.shift()
  })
  h.load({id:"7"})
  await flush()
  const first = h.api.refreshAll()
  const second = h.api.refreshAll()
  denied.reject({code:40400})
  await first
  assert.deepEqual(h.api.allRows.value, [])
  late.resolve(familyTask())
  await second
  assert.match(h.text(), /任务已删除或无权查看/)
  assert.deepEqual(h.api.allRows.value, [])
})

test("专属任务回应期间刷新被拒后，旧回应、班级和分享结果不会写回或再次刷新", async t => {
  const response = Promise.withResolvers()
  const info = Promise.withResolvers()
  let reads = 0
  const h = createDetailHarness(t, {
    schoolShare: input => input,
    fetchTeacherTaskDetail: async () => {
      if (++reads === 2) throw {code:40300}
      return familyTask()
    },
    fetchTeacherClassInfo: () => info.promise,
    respondTeacherTask: () => response.promise
  })
  h.load({id:"7"})
  await flush()
  await h.click(h.find(node => hasClass(node,"primary-action"))[0])
  await h.click(h.find(node => hasClass(node,"sticker-option"))[0])
  const pending = h.api.submitResponse()
  await h.api.refreshAll()
  assert.match(h.text(), /任务已删除或无权查看/)
  response.resolve({data:{id:11}})
  info.resolve({data:{name:"旧班级"}})
  await pending
  h.show()
  await flush()
  assert.equal(reads, 2)
  assert.equal(h.api.closedRow.value, null)
  assert.equal(h.api.composerRow.value, null)
  assert.equal(h.api.sharePoster.value, null)
  assert.equal(h.shareMenus.at(-1).method, "hide")
  assert.deepEqual(h.toasts, [])
  assert.doesNotMatch(h.text(), /旧班级|测试幼儿|家庭提交|回应已提交/)
})

for (const action of ["历史", "预览", "回应"]) {
  test(`专属${action}被拒时立即撤下任务，待返回的旧详情和海报不得覆盖`, async t => {
    const detail = Promise.withResolvers()
    const poster = Promise.withResolvers()
    const reject = async () => { throw {code:40300, message:"PRIVATE"} }
    let reads = 0
    const h = createDetailHarness(t, {
      schoolShare: input => input,
      fetchTeacherTaskDetail: async () => ++reads === 1 ? familyTask() : detail.promise,
      prepareTaskSharePoster: () => poster.promise,
      fetchTeacherTaskCheckinHistory: reject,
      resolveTeacherPreview: reject,
      respondTeacherTask: reject
    })
    let closeCalls = 0
    globalThis.wx.closePreviewImage = () => { closeCalls++ }
    h.load({id:"7"})
    await flush()
    const refresh = h.api.refreshAll()
    const row = h.api.allRows.value[0]
    if (action === "历史") h.api.openHistory(row)
    if (action === "预览") await h.api.previewMedia(row)
    if (action === "回应") {
      h.api.openComposer(row)
      h.api.selectSticker("heart")
      await h.api.submitResponse()
    }
    await flush()
    assert.match(h.text(), /任务已删除或无权查看/)
    assert.equal(closeCalls, 1)
    detail.resolve(familyTask())
    poster.resolve({filePath:"old.png"})
    await refresh
    await flush()
    assert.doesNotMatch(h.text(), /PRIVATE|家庭提交|历史加载|回应已提交/)
    assert.deepEqual(h.api.allRows.value, [])
    assert.equal(h.api.historyOpen.value, false)
    assert.equal(h.api.composerOpen.value, false)
    assert.equal(h.api.sharePoster.value, null)
    assert.equal(h.shareMenus.at(-1).method, "hide")
  })
}

test("编辑页拒绝同步撤下栈内同一任务的详情，换会话清空其他任务，卸载后禁止迟到海报", async t => {
  const session = createTeacherSession(schoolApp)
  const h = createDetailHarness(t,{session, schoolShare: input => input, fetchTeacherTaskDetail: familyTask})
  h.load({id:"7"})
  await flush()
  session.invalidateTask(8)
  assert.equal(h.api.allRows.value.length, 1)
  session.invalidateTask(7)
  assert.equal(h.api.allRows.value.length, 0)
  assert.equal(h.api.sharePoster.value, null)
  const current = createDetailHarness(t,{session, schoolShare: input => input, fetchTeacherTaskDetail: familyTask})
  current.load({id:"7"})
  await flush()
  session.clear()
  assert.equal(current.api.allRows.value.length, 0)
  const poster = Promise.withResolvers()
  const stale = createDetailHarness(t,{session, schoolShare: input => input,
    fetchTeacherTaskDetail: familyTask, prepareTaskSharePoster: () => poster.promise})
  stale.load({id:"7"})
  await flush()
  stale.unload()
  poster.resolve({filePath:"old.png"})
  await flush()
  assert.equal(stale.api.sharePoster.value, null)
  assert.equal(stale.shareMenus.at(-1).method, "hide")
})

test("10 专属分享不使用共享转发路径、任务标题和微信页面截图", async t => {
  const preview = { title:"亲子任务", path:"/pages/auth/login?id=7", imageUrl:"/static/images/task-share-cover.png" }
  const inputs = []
  let current
  const h = createDetailHarness(t,{
    prepareTaskSharePoster: async options => { current = options.current; return { filePath:"prepared.png" } },
    schoolShare: input => { inputs.push(input); return preview },
    fetchTeacherTaskDetail: async () => ({ data:{ task:recordTask, stats:{}, checkins:{list:[]} } })
  })
  h.load({id:"7"})
  await flush()
  const poster = await h.api.ensureSharePoster()
  assert.deepEqual(h.share(),preview)
  assert.deepEqual(inputs,[{taskId:7,poster}])
  assert.equal(current(),true)
  h.api.task.value = { ...h.api.task.value, title:"另一个版本" }
  assert.equal(current(),false)
  h.show()
  assert.equal(h.api.sharePoster.value,null)
})

test("10 专属版拒绝携带幼儿标识的共享旧入口", async t => {
  const h = createDetailHarness(t,{
    schoolShare: () => ({}),
    fetchTeacherTaskDetail: async () => assert.fail("legacy")
  })
  h.load({ id:"7", from:"share", target_student_id:"9" })
  assert.equal(h.api.shareLanding.value,false)
  assert.equal(h.api.shareLandingTargetId.value,0)
  assert.equal(h.miniProgramNavigation.length,0)
})

test("原生分享 payload 使用合成海报并打开老师端分享落地页", async (t) => {
  const harness = createDetailHarness(t, {
    fetchTeacherTaskDetail: async () => ({
      data: {
        task: recordTask,
        stats: { current_participant_count: 0, total_students: 2, pending_count: 0, responded_count: 0, unsubmitted_count: 2 },
        checkins: { list: [], total: 0 }
      }
    })
  })
  harness.load({ id: "7", from: "09" })
  await flush()
  const poster = await harness.api.ensureSharePoster()
  const payload = harness.share()
  assert.equal(payload.imagePath, poster.filePath)
  assert.deepEqual(payload, {
    ...buildTaskSharePayload({
      taskId: 7,
      title: recordTask.title,
      requirements: recordTask.requirements,
      targetStudentId: 0
    }),
    imagePath: poster.filePath
  })
})

test("from=share 深链不调用老师端详情 API，点击后携带任务与个别幼儿参数打开家长端", async (t) => {
  let calls = 0
  const harness = createDetailHarness(t, {
    fetchTeacherTaskDetail: async () => {
      calls += 1
      return { data: {} }
    }
  })
  harness.load({ id: "7", from: "share", target_student_id: "9" })
  await flush()
  assert.equal(calls, 0)
  assert.equal(harness.api.shareLanding.value, true)
  assert.match(harness.text(), /打开家长端任务/)
  const button = harness.find((node) => node.props?.id === "share-open-parent")[0]
  assert.ok(button, "分享落地页必须提供明确跳转按钮")
  await harness.click(button)
  assert.equal(harness.miniProgramNavigation.length, 1)
  const navigation = harness.miniProgramNavigation[0]
  assert.equal(navigation.appId, buildParentTaskNavigation({ taskId: 7, targetStudentId: 9 }).appId)
  assert.equal(navigation.path, buildParentTaskNavigation({ taskId: 7, targetStudentId: 9 }).path)
  assert.equal(typeof navigation.success, "function")
  assert.equal(typeof navigation.fail, "function")
  assert.equal(calls, 0)
})

test("详情返回前台发现任务变化时先清空旧分享状态，再生成新海报", async (t) => {
  let title = "旧标题"
  let posterCalls = 0
  let releaseNew
  const newPoster = new Promise((resolve) => { releaseNew = resolve })
  const harness = createDetailHarness(t, {
    fetchTeacherTaskDetail: async () => ({
      data: {
        task: { ...recordTask, title },
        stats: { current_participant_count: 0, total_students: 1, pending_count: 0, responded_count: 0, unsubmitted_count: 1 },
        checkins: { list: [], total: 0 }
      }
    }),
    prepareTaskSharePoster: async () => ++posterCalls === 1
      ? { filePath: "/tmp/old-poster.png", width: 750, height: 1320 }
      : newPoster
  })
  harness.load({ id: "7", from: "09" })
  await flush()
  await harness.api.ensureSharePoster()
  assert.equal(harness.api.sharePoster.value.filePath, "/tmp/old-poster.png")
  title = "新标题"
  harness.show()
  await flush()
  assert.equal(harness.api.sharePoster.value, null)
  assert.equal(harness.api.sharePosterSignature.value, "")
  assert.equal(harness.shareMenus.at(-1)?.method, "hide")
  releaseNew({ filePath: "/tmp/new-poster.png", width: 750, height: 1320 })
  await flush()
  assert.equal(harness.api.sharePoster.value.filePath, "/tmp/new-poster.png")
  assert.equal(harness.api.sharePosterSignature.value, harness.api.shareSignature.value)
})

test("生产详情渲染结果不暴露 G9 名单、邀请提醒、批量、语音、结束与撤回", async (t) => {
  const harness = createDetailHarness(t, {
    fetchTeacherTaskDetail: async () => ({
      data: {
        task: recordTask,
        stats: { current_participant_count: 0, total_students: 1, pending_count: 1, responded_count: 0, unsubmitted_count: 1 },
        checkins: { list: [{ id: 70, student_id: 9, student: { name: "乐乐" }, response_id: 0, created_at: "2026-12-05T08:00:00Z", date: "2026-12-05" }], total: 1 }
      }
    })
  })
  harness.load({ id: "7", from: "09" })
  await flush()
  assert.match(harness.text(), /等待回应/)
  assert.doesNotMatch(harness.text(), /未提交名单|邀请|提醒|多选|全选|批量回应|部分失败|语音转文字|结束任务|撤回任务|老师已阅/)
  for (const selector of ["missing-layer", "batch-layer", "withdraw-layer", "end-layer"]) {
    assert.equal(harness.find((node) => node.props?.id === selector).length, 0)
  }
})

test("专属任务撤权会提交空的详情、历史和回应渲染列表，迟到输入不能留下草稿", async t => {
  const session = createTeacherSession(schoolApp)
  const h = createDetailHarness(t, {
    session, schoolShare: input => input, fetchTeacherTaskDetail: familyTask,
    fetchTeacherTaskCheckinHistory: async () => ({data:{
      items:[{id:71, version:1, content:"仅本人历史", media_type:"image", media_url:"history.jpg"}], total:1
    }})
  })
  h.load({id:"7"})
  await flush()
  const page = h.api
  assert.equal(page.detailViews.value.length, 1)
  const [detail] = page.detailViews.value
  assert.equal(detail.task.title, recordTask.title)
  assert.equal(detail.className, "小一班")
  assert.equal(detail.pendingGroups[0].rows[0].content, "家庭提交")
  assert.match(h.text(), /家庭提交/)
  const row = page.allRows.value[0]
  page.openHistory(row)
  await flush()
  assert.equal(page.historySheets.value[0].items[0].content, "仅本人历史")
  page.closeHistory()
  assert.deepEqual(page.historySheets.value, [])
  page.openComposer(row)
  page.onResponseInput({detail:{value:"仅本人回应"}})
  await flush()
  assert.equal(page.composerSheets.value[0].content, "仅本人回应")
  assert.equal(page.composerSheets.value[0].name, "测试幼儿")
  session.invalidateTask(7)
  page.onResponseInput({detail:{value:"迟到文字"}})
  await flush()
  for (const group of [page.detailViews, page.composerSheets, page.historySheets]) assert.deepEqual(group.value, [])
  assert.equal(page.responseContent.value, "")
  assert.doesNotMatch(h.text(), /仅本人|迟到文字|小一班|家庭提交|测试幼儿/)
  assert.match(h.text(), /任务已删除或无权查看/)
})

test("专属任务历史打开时撤权，模板直接消费可清空的列表", async t => {
  const session = createTeacherSession(schoolApp)
  const h = createDetailHarness(t,{
    session, schoolShare:input => input, fetchTeacherTaskDetail:familyTask,
    fetchTeacherTaskCheckinHistory: async () => ({data:{items:[{id:42,content:"旧记录"}],total:1}})
  })
  h.load({id:"7"})
  await flush()
  h.api.openHistory(h.api.allRows.value[0])
  await flush()
  assert.match(h.text(), /旧记录/)
  session.clear()
  await flush()
  assert.deepEqual(h.api.historySheets.value, [])
  assert.equal(h.api.historyItems.value.length, 0)
  assert.doesNotMatch(h.text(), /旧记录|测试幼儿/)
  // Web 渲染器会移除旧 DOM，小程序还需向页面明确传递空数组。
  for (const key of ["detailViews", "composerSheets", "historySheets"]) {
    assert.ok(descriptor.template.content.includes(' in ' + key + '"'))
  }
})
