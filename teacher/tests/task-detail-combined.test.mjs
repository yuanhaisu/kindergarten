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
import { taskSharePalette } from "../src/utils/task-share.mjs"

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
  let shareHandler
  const previousUni = globalThis.uni
  const toasts = []
  globalThis.uni = {
    showToast(options) { toasts.push(options) },
    showLoading() {},
    hideLoading() {},
    stopPullDownRefresh() {},
    navigateTo() {},
    navigateBack() {},
    reLaunch() {},
    redirectTo() {},
    previewImage() {}
  }
  t.after(() => {
    if (previousUni === undefined) delete globalThis.uni
    else globalThis.uni = previousUni
  })
  const bindings = {
    ...vueBindings,
    designTokens,
    taskSharePalette,
    onLoad(handler) { loadHandler = handler },
    onShow() {},
    onPullDownRefresh() {},
    onShareAppMessage(handler) { shareHandler = handler },
    fetchTeacherTaskDetail: overrides.fetchTeacherTaskDetail || (async () => ({ data: {} })),
    fetchTeacherTaskCheckinHistory: async () => ({ data: { list: [], total: 0 } }),
    respondTeacherTask: overrides.respondTeacherTask || (async () => ({})),
    supplementTeacherResponse: overrides.supplementTeacherResponse || (async () => ({})),
    fetchTaskShareCard: overrides.fetchTaskShareCard || (async () => ({})),
    fetchTeacherClassInfo: async () => ({ data: { id: 1, name: "小一班" } }),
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
  t.after(() => app.unmount())
  return {
    api,
    root,
    find,
    click,
    text: () => nodeText(root),
    toasts,
    load: (options) => loadHandler(options),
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

test("老师详情只发一次 combined 请求并同时落任务统计与队列", async (t) => {
  const calls = []
  const { api, load } = createDetailHarness(t, {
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
  load({ id: "7", from: "09" })
  await flush()
  assert.equal(calls.length, 1)
  assert.deepEqual(calls[0], { id: 7, params: {}, options: { silent: true } })
  assert.equal(api.task.value.title, " combined 任务 ")
  assert.equal(api.stats.value.pending_count, 1)
  assert.equal(api.allRows.value.length, 1)
  assert.equal(api.hasLoaded.value, true)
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

test("生产详情补充成功显示补充回应已发送", async (t) => {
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
            created_at: "2026-12-05T08:00:00Z",
            date: "2026-12-05"
          }],
          total: 1
        }
      }
    })
  })
  harness.load({ id: "7", from: "09" })
  await flush()
  await harness.click(harness.find((node) => hasClass(node, "tab") && nodeText(node).includes("已回应"))[0])
  const supplement = harness.find((node) => hasClass(node, "text-action") && nodeText(node).includes("补充回应"))[0]
  await harness.click(supplement)
  await harness.click(harness.find((node) => hasClass(node, "sticker-option"))[0])
  await harness.click(harness.find((node) => hasClass(node, "footer-btn") && hasClass(node, "primary"))[0])
  assert.equal(harness.toasts.at(-1)?.title, "补充回应已发送")
  assert.match(harness.text(), /补充回应已发送/)
})

test("原生分享 payload 使用 Canvas 合成海报并明确扫码打开家长端", async (t) => {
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
  assert.match(payload.title, /扫码打开家长端/)
  assert.match(payload.path, /from=share/)
})

test("from=share 深链只显示家长端扫码说明，不调用老师端详情 API", async (t) => {
  let calls = 0
  const harness = createDetailHarness(t, {
    fetchTeacherTaskDetail: async () => {
      calls += 1
      return { data: {} }
    }
  })
  harness.load({ id: "7", from: "share" })
  await flush()
  assert.equal(calls, 0)
  assert.equal(harness.api.shareLanding.value, true)
  assert.match(harness.text(), /扫码打开家长端/)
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
