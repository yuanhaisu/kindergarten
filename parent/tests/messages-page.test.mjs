import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { compileScript, compileTemplate, parse } from "@vue/compiler-sfc"
import * as vue from "vue"
import { renderToString } from "@vue/server-renderer"

import * as messageUtils from "../src/utils/messages.js"

const vueBindings = Object.fromEntries(
  Object.entries(vue).filter(([key]) => /^[A-Za-z_$][\w$]*$/.test(key))
)
const HERE = dirname(fileURLToPath(import.meta.url))
const PAGE_FILE = join(HERE, "../src/pages/messages/index.vue")
const source = readFileSync(PAGE_FILE, "utf8")
const { descriptor } = parse(source, { filename: PAGE_FILE })
const compiledScript = compileScript(descriptor, { id: "parent-messages-page-test" })
const compiledPage = compiledScript.content
  .replace(/^import\s+[\s\S]*?\s+from\s+["'][^"']+["'];?\s*$/gm, "")
  .replace("export default", "return")
const templateSource = compileTemplate({
  source: descriptor.template.content,
  filename: PAGE_FILE,
  id: "parent-messages-page-test",
  compilerOptions: { bindingMetadata: compiledScript.bindings }
}).code
const templateBindings = { ...vueBindings }
const templateImport = templateSource.match(/^import\s*\{([^}]*)\}\s*from\s+["']vue["']/m)
for (const specifier of templateImport?.[1]?.split(",") || []) {
  const [imported, local] = specifier.trim().split(/\s+as\s+/)
  if (imported) templateBindings[local || imported] = vueBindings[imported]
}
const compiledTemplate = templateSource
  .replace(/^import\s+[\s\S]*?\s+from\s+["']vue["'];?\s*$/gm, "")
  .replace("export function render", "return function render")

const flush = () => new Promise((resolve) => setImmediate(resolve))
function deferred() {
  let resolve
  let reject
  const promise = new Promise((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}
const STUDENTS = [
  { id: 7, name: "乐乐", class_name: "小一班" },
  { id: 8, name: "朵朵", class_name: "小二班" }
]
const scopedMessage = (id, studentId, overrides = {}) => ({
  id,
  type: "notice",
  context: "child",
  kindergarten_id: 3,
  student_id: studentId,
  context_source: "explicit",
  title: `孩子 ${studentId} 的消息 ${id}`,
  content: `孩子 ${studentId} 的完整正文 ${id}`,
  reference_id: id,
  action_path: "",
  is_read: false,
  created_at: "2026-12-11T10:00:00Z",
  read_at: null,
  ...overrides
})

const DnaPage = { props: ["bottomSpace", "maxWidth", "flushTop"], render() { return vue.h("main", this.$slots.default?.()) } }
const DnaCard = { props: ["padded", "customClass", "variant"], render() { return vue.h("section", { class: this.customClass }, this.$slots.default?.()) } }
const DnaButton = { props: ["type", "size", "block", "disabled", "pill"], emits: ["click"], render() { return vue.h("button", { disabled: this.disabled }, this.$slots.default?.()) } }
const DnaStateBlock = {
  props: ["state", "title", "description", "actionText"],
  emits: ["action"],
  render() { return vue.h("div", { class: `dna-state is-${this.state}` }, [vue.h("p", this.title), this.description ? vue.h("p", this.description) : null]) }
}

function createHarness(t, overrides = {}) {
  let loadHandler
  let showHandler
  let hideHandler
  let unloadHandler
  let revision = 0
  let version = 1
  let reachBottomHandler
  let currentSid = Object.prototype.hasOwnProperty.call(overrides, "initialSid") ? overrides.initialSid : 7
  const calls = []
  const toasts = []
  const navigations = []
  const previousUni = globalThis.uni
  globalThis.uni = {
    getStorageSync() { return currentSid || "" },
    setStorageSync(_key, value) { currentSid = Number(value) || null },
    removeStorageSync() { currentSid = null },
    showToast(options) { toasts.push(options) },
    navigateTo(options) { navigations.push(["navigate", options]) },
    switchTab(options) { navigations.push(["switchTab", options]) },
    reLaunch(options) { navigations.push(["reLaunch", options]) },
    stopPullDownRefresh() { calls.push(["stopPullDownRefresh"]) }
  }
  t.after(() => {
    if (previousUni === undefined) delete globalThis.uni
    else globalThis.uni = previousUni
  })

  const fetchers = {
    parentSession: null,
    ensureLogin: async () => { calls.push(["ensureLogin"]) },
    getToken: () => "token",
    rememberPendingRoute: (path) => calls.push(["rememberPendingRoute", path]),
    getSessionVersion: () => version,
    getSelectionRevision: () => revision,
    getCurrentStudentId: () => currentSid,
    setCurrentStudentId: (id) => { currentSid = Number(id) || null; calls.push(["setCurrentStudentId", currentSid]) },
    fetchStudents: async (options) => { calls.push(["fetchStudents", options]); return { data: { list: overrides.students || STUDENTS } } },
    switchStudent: async (id, options) => { calls.push(["switchStudent", id, options]); return { data: { current_student: STUDENTS.find((item) => item.id === id) } } },
    fetchMessages: async (params) => {
      calls.push(["fetchMessages", params])
      if (overrides.fetchMessages) return overrides.fetchMessages(params)
      const list = params.student_id === 8
        ? [scopedMessage(2, 8)]
        : [scopedMessage(1, 7), scopedMessage(3, 0, { context: "global", title: "园所通知", content: "园所正文" })]
      return { data: { context: { kindergarten_id: 3, current_student_id: params.student_id }, list, total: list.length, page: 1, page_size: 20 } }
    },
    fetchUnreadCount: async (params) => {
      calls.push(["fetchUnreadCount", params])
      return { data: { context: { kindergarten_id: 3, current_student_id: params.student_id }, total: 1, global_unread: 0, child_unread: 1, by_type: { notice: 1 } } }
    },
    fetchMessage: async (id, params) => {
      calls.push(["fetchMessage", id, params])
      return { data: scopedMessage(id, params.student_id, { content: "详情接口返回的完整长文，不应被两行摘要截断。" }) }
    },
    markMessageRead: async (id, params) => { calls.push(["markMessageRead", id, params]); return { data: { id, is_read: true } } },
    markAllMessagesRead: async (params, body) => { calls.push(["markAllMessagesRead", params, body]); return { data: { marked_count: 1, global_marked_count: 0, child_marked_count: 1 } } },
    ...messageUtils,
    PageShell: DnaPage,
    DnaPage,
    DnaCard,
    DnaButton,
    DnaStateBlock,
    ...overrides.fetchers
  }
  const bindings = {
    ...vueBindings,
    onLoad(handler) { loadHandler = handler },
    onShow(handler) { showHandler = handler },
    onHide(handler) { hideHandler = handler },
    onUnload(handler) { unloadHandler = handler },
    onPullDownRefresh() {},
    onReachBottom(handler) { reachBottomHandler = handler },
    ...fetchers
  }
  const component = new Function(...Object.keys(bindings), compiledPage)(...Object.values(bindings))
  const api = component.setup({}, { expose() {} })
  const renderTemplate = new Function(...Object.keys(templateBindings), compiledTemplate)(...Object.values(templateBindings))
  const render = async () => {
    const app = vue.createSSRApp({ setup() { return api }, render: renderTemplate })
    return renderToString(app)
  }
  return {
    api,
    calls,
    toasts,
    navigations,
    render,
    load: async (query = {}) => { loadHandler?.(query); await flush() },
    show: async () => { showHandler?.(); await flush() },
    reachBottom: async () => { reachBottomHandler?.(); await flush() },
    hide: () => hideHandler?.(),
    unload: () => unloadHandler?.(),
    changeSession: () => { version++ },
    setSid: (id) => { currentSid = Number(id) || null; revision++ },
    currentSid: () => currentSid
  }
}

test("专属收件箱不从链接选孩，切换时整页重新加载且不预先写入新孩子", async t => {
  const changes = []
  let current
  const h = createHarness(t, { initialSid: 7, fetchers: {
    parentSession: { studentId: 7 },
    switchSchoolStudent: async (id, url, active) => { current = active; changes.push([id, url]) }
  } })
  await h.load({ student_id: "8" })
  assert.equal(h.api.currentStudentId.value, 7)
  assert.ok(h.calls.some(([method, params]) => method === "fetchMessages" && params.student_id === 7))
  await h.api.handleSwitchStudent({ id: 8 })
  assert.deepEqual(changes, [[8, "/pages/messages/index"]])
  assert.ok(current())
  h.hide()
  assert.equal(current(), false)
  assert.equal(h.calls.some(([method, id]) => method === "setCurrentStudentId" && id === 8), false)
})

test("default：列表与未读请求都带当前孩子，unknown 不渲染", async (t) => {
  const harness = createHarness(t, {
    fetchMessages: async (params) => ({
      data: {
        context: { kindergarten_id: 3, current_student_id: params.student_id },
        list: [scopedMessage(1, 7), scopedMessage(9, 0, { context: "unknown", title: "未知消息不得出现", content: "未知正文" })],
        total: 2
      }
    })
  })
  await harness.load()
  assert.ok(harness.calls.some(([name, params]) => name === "fetchMessages" && params.student_id === 7))
  assert.ok(harness.calls.some(([name, params]) => name === "fetchUnreadCount" && params.student_id === 7))
  const html = await harness.render()
  assert.match(html, /乐乐/)
  assert.match(html, /孩子 7 的消息 1/)
  assert.doesNotMatch(html, /未知消息不得出现/)
  assert.match(html, /共 1 条/)
  assert.equal(harness.api.hasMore.value, false)
})

test("过滤未知来源后按接口返回的行数翻页，计数只包含可见消息", async (t) => {
  const harness = createHarness(t, {
    fetchMessages: async ({ page }) => ({
      data: {
        context: { kindergarten_id: 3, current_student_id: 7 },
        list: page === 1
          ? [scopedMessage(1, 7), scopedMessage(9, 0, { context: "unknown" })]
          : [scopedMessage(2, 7)],
        total: 3
      }
    })
  })
  await harness.load()
  assert.equal(harness.api.hasMore.value, true)
  assert.match(await harness.render(), /已显示 1 条/)
  await harness.reachBottom()
  assert.equal(harness.api.hasMore.value, false)
  assert.match(await harness.render(), /共 2 条/)
  await harness.reachBottom()
  assert.equal(harness.calls.filter(([name]) => name === "fetchMessages").length, 2)
})

test("task-state：只按服务端固定标题前缀渲染 pending/responded，未知任务不默认补状态", async (t) => {
  assert.equal(messageUtils.taskMessageState({ type: "task", title: "新亲子任务：收集叶子" }), "pending")
  assert.equal(messageUtils.taskMessageState({ type: "task", title: "老师回应了：收集叶子" }), "responded")
  assert.equal(messageUtils.taskMessageState({ type: "task", title: "其他任务消息" }), "")
  assert.equal(messageUtils.taskMessageState({ type: "notice", title: "新亲子任务：不是任务" }), "")

  const harness = createHarness(t, {
    fetchMessages: async (params) => ({
      data: {
        context: { kindergarten_id: 3, current_student_id: params.student_id },
        list: [
          scopedMessage(1, 7, { type: "task", title: "新亲子任务：收集叶子" }),
          scopedMessage(2, 7, { type: "task", title: "老师回应了：收集叶子" }),
          scopedMessage(3, 7, { type: "task", title: "其他任务消息" })
        ],
        total: 3
      }
    })
  })
  await harness.load()
  const html = await harness.render()
  assert.match(html, /待完成/)
  assert.match(html, /已回应/)
  const unknownRow = html.slice(html.indexOf("其他任务消息"))
  const unknownRowEnd = unknownRow.indexOf('class="msg-chevron"')
  assert.ok(unknownRowEnd > 0)
  assert.doesNotMatch(unknownRow.slice(0, unknownRowEnd), /待完成|已回应/)
})

for (const scenario of ["hide", "unload", "new-session", "new-child", "same-child-new-revision", "selection-required"]) {
  test("过时消息切换不写入、不回滚、不打断新操作 " + scenario, async (t) => {
    const pending = deferred()
    const attempts = []
    const h = createHarness(t, {
      fetchers: {
        switchStudent: async (id) => {
          attempts.push(id)
          if (id === 8) return pending.promise
          return { data: { current_student: STUDENTS[0] } }
        }
      }
    })
    await h.load()
    h.calls.length = 0
    const switching = h.api.handleSwitchStudent(STUDENTS[1])
    await flush()
    const beforeResponse = h.currentSid()
    if (scenario === "hide") h.hide()
    if (scenario === "unload") h.unload()
    if (scenario === "new-session") h.changeSession()
    if (scenario === "new-child") h.setSid(9)
    if (scenario === "same-child-new-revision") { h.setSid(9); h.setSid(7) }
    if (scenario === "new-session" || scenario === "unload") {
      pending.resolve({ data: { current_student: STUDENTS[1] } })
    } else {
      pending.reject({ code: scenario === "selection-required" ? "STUDENT_SELECTION_REQUIRED" : "SESSION_CHANGED" })
    }
    await switching
    assert.equal(h.currentSid(), scenario === "new-child" ? 9 : 7)
    assert.equal(beforeResponse, 7)
    assert.deepEqual(attempts, [8])
    assert.deepEqual(h.toasts, [])
    assert.equal(h.calls.some(([name]) => name === "setCurrentStudentId" || name === "fetchMessages"), false)
    if (scenario === "hide") {
      await h.show()
      assert.equal(h.api.switching.value, false)
      assert.match(await h.render(), /孩子 7 的消息 1/)
    }
  })
}

test("切换期间离开又返回，旧名单迟到失败不回滚新选择", async (t) => {
  const pending = deferred()
  let loads = 0
  const h = createHarness(t, {
    fetchers: { fetchStudents: async () => ++loads === 2 ? pending.promise : { data: { list: STUDENTS } } }
  })
  await h.load()
  const switching = h.api.handleSwitchStudent(STUDENTS[1])
  await flush()
  h.hide()
  h.setSid(8)
  await h.show()
  pending.reject(new Error("late roster"))
  await switching
  assert.equal(h.currentSid(), 8)
  assert.deepEqual(h.calls.filter(([name]) => name === "switchStudent").map(([, id]) => id), [8])
  assert.deepEqual(h.toasts, [])
  assert.match(await h.render(), /孩子 8 的消息 2/)
})

test("消息详情即使同一编号也不能接收另一园的正文或发出已读", async t => {
  const h = createHarness(t, {
    fetchers: { fetchMessage: async id => ({ data: scopedMessage(id, 7, { kindergarten_id: 4 }) }) }
  })
  await h.load()
  await h.api.openMessage(h.api.messages.value[0])
  assert.equal(h.api.detailItem.value, null)
  assert.equal(h.calls.some(([name]) => name === "markMessageRead"), false)
})

test("child-switch：切换后清空旧列表并用目标孩子重载", async (t) => {
  const harness = createHarness(t)
  await harness.load()
  await harness.api.handleSwitchStudent(STUDENTS[1])
  assert.equal(harness.currentSid(), 8)
  assert.ok(harness.calls.some(([name, params]) => name === "fetchMessages" && params.student_id === 8))
  const html = await harness.render()
  assert.match(html, /朵朵/)
  assert.match(html, /孩子 8 的消息 2/)
  assert.doesNotMatch(html, /孩子 7 的消息 1/)
})

test("child-switch：切孩接口失败时回滚本地并重新同步原孩子", async (t) => {
  const switchCalls = []
  const harness = createHarness(t, {
    fetchers: {
      switchStudent: async (id) => {
        switchCalls.push(id)
        if (id === 8) throw new Error("network")
        return { data: { current_student: STUDENTS.find((item) => item.id === id) } }
      }
    }
  })
  await harness.load()
  await harness.api.handleSwitchStudent(STUDENTS[1])
  assert.deepEqual(switchCalls, [8, 7])
  assert.equal(harness.currentSid(), 7)
  assert.equal(harness.calls.some(([name, params]) => name === "fetchMessages" && params.student_id === 8), false)
  assert.match(await harness.render(), /孩子 7 的消息 1/)
  assert.doesNotMatch(await harness.render(), /孩子 8 的消息 2/)
})

test("child-switch：目标孩子加载失败时回滚并同步服务端原孩子", async (t) => {
  const switchCalls = []
  const harness = createHarness(t, {
    fetchMessages: async (params) => {
      if (params.student_id === 8) throw new Error("network")
      return { data: { context: { kindergarten_id: 3, current_student_id: 7 }, list: [scopedMessage(1, 7)], total: 1 } }
    },
    fetchers: {
      switchStudent: async (id) => {
        switchCalls.push(id)
        return { data: { current_student: STUDENTS.find((item) => item.id === id) } }
      }
    }
  })
  await harness.load()
  await harness.api.handleSwitchStudent(STUDENTS[1])
  assert.deepEqual(switchCalls, [8, 7])
  assert.equal(harness.currentSid(), 7)
  assert.equal(harness.api.messages.value.some((item) => item.student_id === 8), false)
  assert.match(await harness.render(), /孩子 7 的消息 1/)
})

test("consent-required：显式切孩返回 40301 时回滚选择并阻断页面", async (t) => {
  const switchCalls = []
  const harness = createHarness(t, {
    fetchers: {
      switchStudent: async (id) => {
        switchCalls.push(id)
        throw { code: 40301, statusCode: 403, message: "请先阅读并同意隐私政策" }
      }
    }
  })
  await harness.load()
  await harness.api.handleSwitchStudent(STUDENTS[1])
  assert.deepEqual(switchCalls, [8])
  assert.equal(harness.currentSid(), 7)
  assert.equal(harness.api.consentRequired.value, true)
  assert.equal(harness.navigations.length, 0)
  assert.equal(harness.calls.some(([name, params]) => name === "fetchMessages" && params.student_id === 8), false)
  assert.match(await harness.render(), /请先同意隐私政策/)
})

test("onShow 发现外部切孩：重载前先清空旧孩子内容", async (t) => {
  const pending = deferred()
  let first = true
  const harness = createHarness(t, {
    fetchMessages: async (params) => {
      if (first) {
        first = false
        return { data: { context: { kindergarten_id: 3, current_student_id: 7 }, list: [scopedMessage(1, 7)], total: 1 } }
      }
      assert.equal(params.student_id, 8)
      return pending.promise
    }
  })
  await harness.load()
  harness.setSid(8)
  harness.show()
  assert.doesNotMatch(await harness.render(), /孩子 7 的消息 1/)
  pending.resolve({ data: { context: { kindergarten_id: 3, current_student_id: 8 }, list: [scopedMessage(2, 8)], total: 1 } })
  await flush()
  assert.match(await harness.render(), /孩子 8 的消息 2/)
})

test("unknown-context：本地孩子越权时不请求消息、不回退首孩", async (t) => {
  const harness = createHarness(t, { initialSid: 999 })
  await harness.load()
  assert.equal(harness.calls.some(([name]) => name === "fetchMessages"), false)
  assert.match(await harness.render(), /无权查看该孩子的消息|请选择孩子/)
})

test("consent-required：40301 显示同意阻断态且不渲染消息内容", async (t) => {
  const harness = createHarness(t, {
    fetchers: {
      fetchStudents: async () => { throw { code: 40301, statusCode: 403, message: "请先阅读并同意隐私政策" } }
    }
  })
  await harness.load()
  assert.equal(harness.api.consentRequired.value, true)
  const html = await harness.render()
  assert.match(html, /请先同意隐私政策/)
  assert.doesNotMatch(html, /孩子 7 的消息|园所正文/)
})

test("consent-required：加载更多返回 40301 时清空内容并保留页面阻断态", async (t) => {
  const harness = createHarness(t, {
    fetchMessages: async (params) => {
      if (params.page === 2) throw { code: 40301, statusCode: 403, message: "请先阅读并同意隐私政策" }
      return { data: { context: { kindergarten_id: 3, current_student_id: 7 }, list: [scopedMessage(1, 7)], total: 2 } }
    }
  })
  await harness.load()
  await harness.api.loadMore()
  assert.equal(harness.api.consentRequired.value, true)
  assert.deepEqual(harness.api.messages.value, [])
  assert.equal(harness.api.unreadKnown.value, false)
  assert.equal(harness.navigations.length, 0)
  const html = await harness.render()
  assert.match(html, /请先同意隐私政策/)
  assert.doesNotMatch(html, /孩子 7 的消息 1/)
})

test("consent-required：单条已读返回 40301 时进入同一阻断态", async (t) => {
  const harness = createHarness(t, {
    fetchers: {
      markMessageRead: async () => { throw { code: 40301, statusCode: 403, message: "请先阅读并同意隐私政策" } }
    }
  })
  await harness.load()
  await harness.api.markRead(harness.api.messages.value[0])
  assert.equal(harness.api.consentRequired.value, true)
  assert.deepEqual(harness.api.messages.value, [])
  assert.equal(harness.api.unreadKnown.value, false)
  assert.equal(harness.navigations.length, 0)
  assert.match(await harness.render(), /请先同意隐私政策/)
})

test("detail：无 action_path 也读取完整正文并在成功后标记已读", async (t) => {
  const harness = createHarness(t)
  await harness.load()
  await harness.api.openMessage(harness.api.messages.value.find((item) => item.id === 1))
  assert.equal(harness.api.detailOpen.value, true)
  assert.ok(harness.calls.some(([name, id, params]) => name === "fetchMessage" && id === 1 && params.student_id === 7))
  assert.ok(harness.calls.some(([name, id, params]) => name === "markMessageRead" && id === 1 && params.student_id === 7))
  assert.equal(harness.calls.filter(([name]) => name === "markMessageRead").length, 1)
  assert.equal(harness.api.unread.value, 0)
  const html = await harness.render()
  assert.match(html, /详情接口返回的完整长文/)
  assert.equal(harness.navigations.length, 0)
})

test("detail 深链是附加动作：跨孩子路径被拒，正确路径关闭详情后跳转", async (t) => {
  const harness = createHarness(t, {
    fetchMessages: async (params) => ({
      data: {
        context: { kindergarten_id: 3, current_student_id: params.student_id },
        list: [scopedMessage(1, 7, { action_path: "/pages/tasks/detail?id=1&student_id=8" })],
        total: 1
      }
    }),
    fetchers: {
      fetchMessage: async (id, params) => ({ data: scopedMessage(id, params.student_id, { action_path: "/pages/tasks/detail?id=1&student_id=8" }) })
    }
  })
  await harness.load()
  await harness.api.openMessage(harness.api.messages.value[0])
  assert.equal(harness.navigations.length, 0)
  harness.api.handleDetailAction()
  assert.equal(harness.navigations.length, 0)
  assert.ok(harness.toasts.some((item) => item.title === "消息属于其他孩子"))
  harness.api.detailItem.value.action_path = "/pages/tasks/detail?id=1&student_id=7"
  harness.api.handleDetailAction()
  assert.equal(harness.api.detailOpen.value, false)
  assert.ok(harness.navigations.some(([kind, options]) => kind === "navigate" && options.url === "/pages/tasks/detail?id=1&student_id=7"))
})

test("单条已读：refresh 先发起、markRead 先完成，陈旧响应不得改回未读", async (t) => {
  const staleRefresh = deferred()
  const markDone = deferred()
  let fetchCount = 0
  const harness = createHarness(t, {
    fetchMessages: async (params) => {
      fetchCount += 1
      if (fetchCount === 2) return staleRefresh.promise
      return { data: { context: { kindergarten_id: 3, current_student_id: params.student_id }, list: [scopedMessage(1, 7)], total: 1 } }
    },
    fetchers: {
      markMessageRead: async () => markDone.promise
    }
  })
  await harness.load()
  const refresh = harness.api.loadFirstPage({ keepView: true })
  await flush()
  const marking = harness.api.markRead(harness.api.messages.value.find(item => item.id === 1))
  await flush()
  markDone.resolve({ data: { id: 1, is_read: true } })
  await marking
  staleRefresh.resolve({ data: { context: { kindergarten_id: 3, current_student_id: 7 }, list: [scopedMessage(1, 7, { is_read: false })], total: 1 } })
  await refresh
  assert.equal(harness.api.messages.value.find(item => item.id === 1).is_read, true)
  assert.equal(harness.api.unread.value, 0)
})

test("单条已读：markRead 先发起、refresh 先返回，成功后按 ID 标记新对象", async (t) => {
  const markDone = deferred()
  let fetchCount = 0
  const harness = createHarness(t, {
    fetchMessages: async (params) => {
      fetchCount += 1
      const list = fetchCount >= 2
        ? [scopedMessage(1, 7, { is_read: false, content: "刷新返回的新对象" })]
        : [scopedMessage(1, 7)]
      return { data: { context: { kindergarten_id: 3, current_student_id: params.student_id }, list, total: 1 } }
    },
    fetchers: {
      markMessageRead: async () => markDone.promise
    }
  })
  await harness.load()
  const marking = harness.api.markRead(harness.api.messages.value.find(item => item.id === 1))
  await flush()
  await harness.api.loadFirstPage({ keepView: true })
  assert.equal(harness.api.messages.value.find(item => item.id === 1).is_read, false)
  markDone.resolve({ data: { id: 1, is_read: true } })
  await marking
  assert.equal(harness.api.messages.value.find(item => item.id === 1).is_read, true)
  assert.equal(harness.api.messages.value.find(item => item.id === 1).content, "刷新返回的新对象")
  assert.equal(harness.api.unread.value, 0)
})

test("单条已读：加载更多在途时成功不得永久阻塞分页", async (t) => {
  const stalePage = deferred()
  const pageStarted = deferred()
  let page2Calls = 0
  const harness = createHarness(t, {
    fetchMessages: async (params) => {
      if (params.page === 2) {
        page2Calls += 1
        if (page2Calls === 1) {
          pageStarted.resolve()
          return stalePage.promise
        }
        return { data: { context: { kindergarten_id: 3, current_student_id: 7 }, list: [scopedMessage(2, 7)], total: 2 } }
      }
      return { data: { context: { kindergarten_id: 3, current_student_id: 7 }, list: [scopedMessage(1, 7)], total: 2 } }
    }
  })
  await harness.load()

  const loadingMore = harness.api.loadMore()
  await pageStarted.promise
  assert.equal(harness.api.loadingMore.value, true)
  await harness.api.markRead(harness.api.messages.value.find(item => item.id === 1))
  stalePage.resolve({ data: { context: { kindergarten_id: 3, current_student_id: 7 }, list: [scopedMessage(2, 7)], total: 2 } })
  await loadingMore

  assert.equal(harness.api.loadingMore.value, false)
  await harness.api.loadMore()
  assert.equal(page2Calls, 2)
  assert.equal(harness.api.messages.value.length, 2)
})

test("单条已读：首屏刷新在途时成功不得永久保留 loading", async (t) => {
  const staleRefresh = deferred()
  const refreshStarted = deferred()
  let fetchCount = 0
  const harness = createHarness(t, {
    fetchMessages: async () => {
      fetchCount += 1
      if (fetchCount === 2) {
        refreshStarted.resolve()
        return staleRefresh.promise
      }
      return { data: { context: { kindergarten_id: 3, current_student_id: 7 }, list: [scopedMessage(1, 7)], total: 1 } }
    }
  })
  await harness.load()

  const refresh = harness.api.loadFirstPage({ keepView: false })
  await refreshStarted.promise
  assert.equal(harness.api.loading.value, true)
  await harness.api.markRead(harness.api.messages.value.find(item => item.id === 1))
  staleRefresh.resolve({ data: { context: { kindergarten_id: 3, current_student_id: 7 }, list: [scopedMessage(1, 7)], total: 1 } })
  await refresh

  assert.equal(harness.api.loading.value, false)
})

test("单条已读：切孩后同一条 global 消息使用独立 pending 作用域", async (t) => {
  const firstRead = deferred()
  const secondRead = deferred()
  let readCalls = 0
  const globalMessage = scopedMessage(9, 0, { context: "global", title: "园所消息", content: "园所正文" })
  const harness = createHarness(t, {
    fetchMessages: async (params) => ({
      data: { context: { kindergarten_id: 3, current_student_id: params.student_id }, list: [globalMessage], total: 1 }
    }),
    fetchers: {
      markMessageRead: async () => {
        readCalls += 1
        return readCalls === 1 ? firstRead.promise : secondRead.promise
      }
    }
  })
  await harness.load()

  const markingFirst = harness.api.markRead(harness.api.messages.value.find(item => item.id === 9))
  await flush()
  assert.equal(readCalls, 1)

  await harness.api.handleSwitchStudent(STUDENTS[1])
  const markingSecond = harness.api.markRead(harness.api.messages.value.find(item => item.id === 9))
  await flush()
  assert.equal(readCalls, 2)

  secondRead.resolve({ data: { id: 9, is_read: true } })
  await markingSecond
  assert.equal(harness.api.messages.value.find(item => item.id === 9).is_read, true)
  assert.equal(harness.api.unread.value, 0)
  firstRead.resolve({ data: { id: 9, is_read: true } })
  await markingFirst
  assert.equal(harness.api.messages.value.find(item => item.id === 9).is_read, true)
  assert.equal(harness.api.unread.value, 0)
})

test("单条已读：隐式切到唯一剩余孩子后 global pending 独立", async (t) => {
  const firstRead = deferred()
  const secondRead = deferred()
  let readCalls = 0
  let students = STUDENTS
  const globalMessage = scopedMessage(9, 0, { context: "global", title: "园所消息", content: "园所正文" })
  const harness = createHarness(t, {
    fetchMessages: async (params) => ({
      data: { context: { kindergarten_id: 3, current_student_id: params.student_id }, list: [globalMessage], total: 1 }
    }),
    fetchers: {
      fetchStudents: async () => ({ data: { list: students } }),
      markMessageRead: async () => {
        readCalls += 1
        return readCalls === 1 ? firstRead.promise : secondRead.promise
      }
    }
  })
  await harness.load()

  const markingFirst = harness.api.markRead(harness.api.messages.value.find(item => item.id === 9))
  await flush()
  students = [STUDENTS[1]]
  await harness.api.loadFirstPage({ keepView: true })
  const markingSecond = harness.api.markRead(harness.api.messages.value.find(item => item.id === 9))
  await flush()
  assert.equal(readCalls, 2)

  secondRead.resolve({ data: { id: 9, is_read: true } })
  await markingSecond
  firstRead.resolve({ data: { id: 9, is_read: true } })
  await markingFirst
  assert.equal(harness.api.messages.value.find(item => item.id === 9).is_read, true)
})

test("单条已读：旧 scope 的 global 成功对账新孩子副本与未读数且幂等", async (t) => {
  const firstRead = deferred()
  let serverGlobalRead = false
  let unreadCalls = 0
  const harness = createHarness(t, {
    fetchMessages: async (params) => ({
      data: {
        context: { kindergarten_id: 3, current_student_id: params.student_id },
        list: [scopedMessage(9, 0, { context: "global", title: "园所消息", content: "园所正文" })],
        total: 1
      }
    }),
    fetchers: {
      fetchUnreadCount: async (params) => {
        unreadCalls += 1
        return { data: { context: { kindergarten_id: 3, current_student_id: params.student_id }, total: serverGlobalRead ? 0 : 1 } }
      },
      markMessageRead: async (id, params, options) => {
        assert.deepEqual(options, { global: true })
        return firstRead.promise
      }
    }
  })
  await harness.load()
  const markingFirst = harness.api.markRead(harness.api.messages.value.find(item => item.id === 9))
  await flush()
  await harness.api.handleSwitchStudent(STUDENTS[1])
  assert.equal(harness.api.messages.value.find(item => item.id === 9).is_read, false)
  assert.equal(harness.api.unread.value, 1)

  serverGlobalRead = true
  firstRead.resolve({ data: { id: 9, is_read: true } })
  await markingFirst

  assert.equal(harness.currentSid(), 8)
  assert.equal(harness.api.messages.value.find(item => item.id === 9).is_read, true)
  assert.equal(harness.api.unread.value, 0)
  assert.equal(harness.api.unreadKnown.value, true)
  const callsAfterReconcile = unreadCalls
  await flush()
  assert.equal(unreadCalls, callsAfterReconcile)
})

test("empty：空态主行动使用 switchTab 回首页", async (t) => {
  const harness = createHarness(t, {
    fetchMessages: async (params) => ({ data: { context: { kindergarten_id: 3, current_student_id: params.student_id }, list: [], total: 0 } })
  })
  await harness.load()
  assert.match(await harness.render(), /暂时没有新消息/)
  harness.api.goHome()
  assert.ok(harness.navigations.some(([kind, options]) => kind === "switchTab" && options.url === "/pages/index/index"))
})

test("child-switch：切孩在途请求不得写回旧孩子消息", async (t) => {
  const oldMessages = deferred()
  const switchDone = deferred()
  const harness = createHarness(t, {
    fetchers: {
      switchStudent: async () => switchDone.promise,
      fetchMessages: async (params) => {
        if (params.student_id === 7) return oldMessages.promise
        return { data: { context: { kindergarten_id: 3, current_student_id: 8 }, list: [scopedMessage(2, 8)], total: 1 } }
      }
    }
  })
  await harness.load()
  const switching = harness.api.handleSwitchStudent(STUDENTS[1])
  await flush()
  oldMessages.resolve({ data: { context: { kindergarten_id: 3, current_student_id: 7 }, list: [scopedMessage(1, 7)], total: 1 } })
  await flush()
  assert.doesNotMatch(await harness.render(), /孩子 7 的消息 1/)
  switchDone.resolve({ data: { current_student: STUDENTS[1] } })
  await switching
  assert.match(await harness.render(), /孩子 8 的消息 2/)
})

test("mark-all：重拉期间单条已读成功不得丢弃全部已读结果", async (t) => {
  const refreshStarted = deferred()
  const refreshDone = deferred()
  const markAllDone = deferred()
  let fetchCount = 0
  let serverMarked = false
  const first = scopedMessage(1, 7)
  const second = scopedMessage(2, 7)
  const harness = createHarness(t, {
    fetchMessages: async () => {
      fetchCount += 1
      if (fetchCount === 2) {
        refreshStarted.resolve()
        return refreshDone.promise
      }
      const list = serverMarked
        ? [scopedMessage(1, 7, { is_read: true }), scopedMessage(2, 7, { is_read: true })]
        : [first, second]
      return { data: { context: { kindergarten_id: 3, current_student_id: 7 }, list, total: 2 } }
    },
    fetchers: {
      fetchUnreadCount: async () => ({ data: { context: { kindergarten_id: 3, current_student_id: 7 }, total: serverMarked ? 0 : 2 } }),
      markAllMessagesRead: async () => {
        serverMarked = true
        return markAllDone.promise
      },
      markMessageRead: async () => ({ data: { id: 1, is_read: true } })
    }
  })
  await harness.load()

  const marking = harness.api.handleMarkAllRead()
  await flush()
  markAllDone.resolve({ data: { marked_count: 2, global_marked_count: 0, child_marked_count: 2 } })
  await refreshStarted.promise
  await harness.api.markRead(harness.api.messages.value.find(item => item.id === 1))
  refreshDone.resolve({
    data: {
      context: { kindergarten_id: 3, current_student_id: 7 },
      list: [scopedMessage(1, 7, { is_read: true }), scopedMessage(2, 7, { is_read: true })],
      total: 2
    }
  })
  await marking

  assert.equal(harness.api.messages.value.find(item => item.id === 1).is_read, true)
  assert.equal(harness.api.messages.value.find(item => item.id === 2).is_read, true)
  assert.equal(harness.api.unread.value, 0)
  assert.equal(harness.api.unreadKnown.value, true)
  assert.ok(harness.toasts.some(options => options.title === "已全部标记为已读"))
})

test("mark-all：请求在途切孩后不得修改新孩子本地已读状态", async (t) => {
  const markDone = deferred()
  const harness = createHarness(t, {
    fetchers: {
      markAllMessagesRead: async () => markDone.promise
    }
  })
  await harness.load()
  const marking = harness.api.handleMarkAllRead()
  await flush()
  await harness.api.handleSwitchStudent(STUDENTS[1])
  markDone.resolve({ data: { marked_count: 1 } })
  await marking
  assert.equal(harness.api.messages.value.find(item => item.id === 2).is_read, false)
  assert.equal(harness.api.unread.value, 1)
})

test("mark-all：新未读消息先到、mark-all 后到，重拉后不得伪标已读", async (t) => {
  const markDone = deferred()
  let refreshed = false
  let serverMarked = false
  const newMessage = scopedMessage(2, 7, { title: "刚到达的新消息", content: "新消息正文" })
  const harness = createHarness(t, {
    fetchMessages: async (params) => {
      const list = serverMarked
        ? [scopedMessage(1, 7, { is_read: true }), newMessage]
        : refreshed
          ? [scopedMessage(1, 7), newMessage]
          : [scopedMessage(1, 7)]
      return { data: { context: { kindergarten_id: 3, current_student_id: params.student_id }, list, total: list.length } }
    },
    fetchers: {
      fetchUnreadCount: async (params) => ({ data: { context: { kindergarten_id: 3, current_student_id: params.student_id }, total: 1 } }),
      markAllMessagesRead: async () => {
        serverMarked = true
        return markDone.promise
      }
    }
  })
  await harness.load()
  refreshed = true
  await harness.api.loadFirstPage({ keepView: true })
  assert.equal(harness.api.messages.value.find(item => item.id === 2).is_read, false)
  const marking = harness.api.handleMarkAllRead()
  await flush()
  markDone.resolve({ data: { marked_count: 1 } })
  await marking
  assert.equal(harness.api.messages.value.find(item => item.id === 2).is_read, false)
  assert.equal(harness.api.unread.value, 1)
})

test("mark-all：mark-all 先到、陈旧 refresh 后到，不得覆盖已读成功", async (t) => {
  const staleRefresh = deferred()
  const markDone = deferred()
  let fetchCount = 0
  let serverMarked = false
  const harness = createHarness(t, {
    fetchMessages: async (params) => {
      fetchCount += 1
      if (fetchCount === 2) return staleRefresh.promise
      const list = serverMarked
        ? [scopedMessage(1, 7, { is_read: true })]
        : [scopedMessage(1, 7)]
      return { data: { context: { kindergarten_id: 3, current_student_id: params.student_id }, list, total: list.length } }
    },
    fetchers: {
      fetchUnreadCount: async (params) => ({ data: { context: { kindergarten_id: 3, current_student_id: params.student_id }, total: serverMarked ? 0 : 1 } }),
      markAllMessagesRead: async () => {
        serverMarked = true
        return markDone.promise
      }
    }
  })
  await harness.load()
  const refresh = harness.api.loadFirstPage({ keepView: true })
  await flush()
  const marking = harness.api.handleMarkAllRead()
  await flush()
  markDone.resolve({ data: { marked_count: 1 } })
  await marking
  assert.equal(harness.api.messages.value.find(item => item.id === 1).is_read, true)
  assert.equal(harness.api.unread.value, 0)
  staleRefresh.resolve({ data: { context: { kindergarten_id: 3, current_student_id: 7 }, list: [scopedMessage(1, 7, { is_read: false })], total: 1 } })
  await refresh
  assert.equal(harness.api.messages.value.find(item => item.id === 1).is_read, true)
  assert.equal(harness.api.unread.value, 0)
})

test("mark-all：成功后刷新失败回滚旧未读并显示明确重试", async (t) => {
  let failRefresh = false
  let serverMarked = false
  const harness = createHarness(t, {
    fetchMessages: async (params) => {
      if (failRefresh) throw new Error("network")
      const list = serverMarked
        ? [scopedMessage(1, 7, { is_read: true })]
        : [scopedMessage(1, 7)]
      return { data: { context: { kindergarten_id: 3, current_student_id: params.student_id }, list, total: list.length } }
    },
    fetchers: {
      fetchUnreadCount: async (params) => ({ data: { context: { kindergarten_id: 3, current_student_id: params.student_id }, total: serverMarked ? 0 : 1 } }),
      markAllMessagesRead: async () => {
        serverMarked = true
        return { data: { marked_count: 1, global_marked_count: 0, child_marked_count: 1 } }
      }
    }
  })
  await harness.load()
  failRefresh = true
  await harness.api.handleMarkAllRead()
  assert.equal(harness.api.messages.value.find(item => item.id === 1).is_read, false)
  assert.equal(harness.api.unread.value, 1)
  assert.equal(harness.api.unreadKnown.value, true)
  assert.match(harness.api.markAllError.value, /已标记为已读，但刷新失败/)
  assert.equal(harness.toasts.some(options => options.title === "已全部标记为已读"), false)
  const failedHtml = await harness.render()
  assert.match(failedHtml, /已标记为已读，但刷新失败/)
  assert.match(failedHtml, /重试/)

  failRefresh = false
  await harness.api.handleMarkAllRead()
  assert.equal(harness.api.messages.value.find(item => item.id === 1).is_read, true)
  assert.equal(harness.api.unread.value, 0)
  assert.equal(harness.api.markAllError.value, "")
})

test("unknown-context：多孩无当前孩子时仍可选择孩子恢复", async (t) => {
  const harness = createHarness(t, { initialSid: null })
  await harness.load()
  assert.match(await harness.render(), /选择孩子/)
  harness.api.handleErrorAction()
  assert.equal(harness.api.childSheetOpen.value, true)
})

test("onShow 不得清除显式非法 student_id 并回退缓存孩子", async (t) => {
  const harness = createHarness(t)
  await harness.load({ student_id: "999" })
  await harness.show()
  assert.equal(harness.api.requestedStudentId.value, 999)
  assert.equal(harness.calls.some(([name]) => name === "fetchMessages"), false)
  assert.match(await harness.render(), /无权查看该孩子的消息/)
})

test("刷新解析到新孩子后请求失败不得残留旧孩子内容", async (t) => {
  let students = STUDENTS
  const harness = createHarness(t, {
    fetchMessages: async (params) => {
      if (params.student_id === 8) throw new Error("network")
      return { data: { context: { kindergarten_id: 3, current_student_id: 7 }, list: [scopedMessage(1, 7)], total: 1 } }
    },
    fetchers: {
      fetchStudents: async () => ({ data: { list: students } })
    }
  })
  await harness.load()
  students = [STUDENTS[1]]

  const ok = await harness.api.loadFirstPage({ keepView: true })

  assert.equal(ok, false)
  assert.equal(harness.api.currentStudentId.value, 8)
  assert.deepEqual(harness.api.messages.value, [])
  assert.equal(harness.api.total.value, 0)
  assert.equal(harness.api.unread.value, 0)
  assert.equal(harness.api.unreadKnown.value, false)
  const html = await harness.render()
  assert.doesNotMatch(html, /孩子 7 的消息|孩子 7 的完整正文/)
  assert.match(html, /消息加载失败/)
})

test("显式旧孩子解绑后刷新不得继续展示旧孩子内容", async (t) => {
  let students = STUDENTS
  const harness = createHarness(t, {
    fetchers: {
      fetchStudents: async () => ({ data: { list: students } })
    }
  })
  await harness.load()
  students = [STUDENTS[1]]
  harness.api.requestedStudentId.value = 7

  const ok = await harness.api.loadFirstPage({ keepView: true })

  assert.equal(ok, false)
  assert.deepEqual(harness.api.messages.value, [])
  assert.equal(harness.api.total.value, 0)
  assert.equal(harness.api.unread.value, 0)
  assert.equal(harness.api.unreadKnown.value, false)
  const html = await harness.render()
  assert.doesNotMatch(html, /孩子 7 的消息|孩子 7 的完整正文/)
  assert.match(html, /无权查看该孩子的消息/)
})

test("刷新失败保留旧列表并显示可重试错误", async (t) => {
  let fail = false
  const harness = createHarness(t, {
    fetchMessages: async (params) => {
      if (fail) throw new Error("network")
      return { data: { context: { kindergarten_id: 3, current_student_id: params.student_id }, list: [scopedMessage(1, 7)], total: 1 } }
    }
  })
  await harness.load()
  fail = true
  await harness.api.loadFirstPage({ keepView: true })
  const html = await harness.render()
  assert.match(html, /孩子 7 的消息 1/)
  assert.match(html, /刷新失败，已保留当前消息/)
})

test("未读数请求失败保留上次已知值并允许全部已读", async (t) => {
  let failUnread = false
  const harness = createHarness(t, {
    fetchers: {
      fetchUnreadCount: async (params) => {
        if (failUnread) throw new Error("network")
        return { data: { context: { kindergarten_id: 3, current_student_id: params.student_id }, total: 1 } }
      }
    }
  })
  await harness.load()
  assert.equal(harness.api.unread.value, 1)
  assert.equal(harness.api.unreadKnown.value, true)
  failUnread = true
  await harness.api.loadFirstPage({ keepView: true })
  assert.equal(harness.api.unread.value, 1)
  assert.equal(harness.api.unreadKnown.value, false)
  const html = await harness.render()
  assert.match(html, /未读数未知/)
  const button = html.match(/<button([^>]*)>全部已读<\/button>/)
  assert.ok(button)
  assert.doesNotMatch(button[1], /disabled/)
  await harness.api.handleMarkAllRead()
  assert.equal(harness.calls.filter(([name]) => name === "markAllMessagesRead").length, 1)
})

test("API：消息端点延迟同意跳转，read-all 仅 student_id 进 query", async () => {
  const requests = []
  const previous = globalThis.__messageApiRequest
  globalThis.__messageApiRequest = async (options) => {
    requests.push(options)
    return { data: {} }
  }
  try {
    const apiSource = readFileSync(join(HERE, "../src/api/parent-messages.js"), "utf8")
      .replace('import { requestWithAuth } from "@/api/http"', "const requestWithAuth = globalThis.__messageApiRequest")
    const api = await import(`data:text/javascript;base64,${Buffer.from(apiSource).toString("base64")}`)
    await api.fetchMessages({ student_id: 7 })
    await api.fetchMessage(9, { student_id: 7 })
    await api.markMessageRead(9, { student_id: 7 })
    await api.fetchUnreadCount({ student_id: 7 })
    await api.markAllMessagesRead({ student_id: 7, type: "task" }, { scope: "all" })
    assert.ok(requests.every(options => options.deferConsentRedirect === true))
    assert.deepEqual(requests[2], {
      url: "/common/messages/9/read?student_id=7",
      method: "PUT",
      data: {},
      silent: true,
      deferConsentRedirect: true
    })
    assert.deepEqual(requests[4], {
      url: "/common/messages/read-all?student_id=7",
      method: "PUT",
      data: { type: "task", scope: "all" },
      deferConsentRedirect: true
    })
    const studentApiSource = readFileSync(join(HERE, "../src/api/parent-student.js"), "utf8")
      .replace('import { requestWithAuth } from "@/api/http"', "const requestWithAuth = globalThis.__messageApiRequest")
    const studentApi = await import(`data:text/javascript;base64,${Buffer.from(studentApiSource).toString("base64")}`)
    await studentApi.fetchStudents({ deferConsentRedirect: true })
    const homeApiSource = readFileSync(join(HERE, "../src/api/parent-home.js"), "utf8")
      .replace('import { requestWithAuth } from "@/api/http"', "const requestWithAuth = globalThis.__messageApiRequest")
    const homeApi = await import(`data:text/javascript;base64,${Buffer.from(homeApiSource).toString("base64")}`)
    await homeApi.switchStudent(8, { deferConsentRedirect: true })
    assert.equal(requests[5].deferConsentRedirect, true)
    assert.equal(requests[6].deferConsentRedirect, true)
  } finally {
    if (previous === undefined) delete globalThis.__messageApiRequest
    else globalThis.__messageApiRequest = previous
  }
})

test("filter 与全部已读：筛选只影响展示，写操作仍带当前孩子", async (t) => {
  const harness = createHarness(t, {
    fetchMessages: async (params) => ({
      data: {
        context: { kindergarten_id: 3, current_student_id: params.student_id },
        list: [scopedMessage(1, 7), scopedMessage(4, 7, { type: "system", title: "系统消息", content: "系统正文" })],
        total: 2
      }
    })
  })
  await harness.load()
  harness.api.setFilter("system")
  const filtered = await harness.render()
  assert.match(filtered, /系统消息/)
  assert.doesNotMatch(filtered, /孩子 7 的消息 1/)
  await harness.api.handleMarkAllRead()
  assert.ok(harness.calls.some(([name, params, body]) =>
    name === "markAllMessagesRead" && params.student_id === 7 && body.scope === "all"
  ))
})

function createColdInbox(t, { students = STUDENTS, fetchers } = {}) {
  let session = null
  let login = deferred()
  const h = createHarness(t, { initialSid: null, students, fetchers: {
    getToken: () => session?.token || "",
    ensureLogin: async () => session?.token ? true : login.promise,
    ...fetchers
  } })
  return {
    ...h,
    finishLogin(currentToken = "first") {
      session = { token: currentToken }
      h.changeSession()
      login.resolve({ token: "first" })
    },
    failLogin() {
      session = null
      login.reject(new Error("offline"))
      login = deferred()
    }
  }
}

test("冷启动静默登录后明确目标不在名单，返回仍须重验该孩子且不能代选唯一同胞", async t => {
  const students = [STUDENTS[0]]
  const h = createColdInbox(t, { students })
  await h.load({ student_id: "8" })
  h.finishLogin()
  await flush()
  assert.match(await h.render(), /无权查看该孩子的消息/)
  h.hide()
  await h.show()
  assert.equal(h.calls.filter(([name]) => name === "fetchStudents").length, 2)
  assert.equal(h.currentSid(), null)
  assert.match(await h.render(), /无权查看该孩子的消息/)
  assert.equal(h.calls.some(([name]) => ["fetchMessages", "fetchUnreadCount", "setCurrentStudentId"].includes(name)), false)

  h.hide()
  students.push(STUDENTS[1])
  await h.show()
  assert.equal(h.currentSid(), 8)
  assert.match(await h.render(), /孩子 8 的消息 2/)
})

for (const step of ["login-error", "login-in-background", "roster-in-background", "roster-error"]) {
  test("冷启动静默登录或名单异常后恢复仍复核链接目标 " + step, async t => {
    const firstRoster = deferred()
    let requests = 0
    const h = createColdInbox(t, { fetchers: {
      fetchStudents: async () => {
        if (++requests === 1) {
          if (step === "roster-in-background") return firstRoster.promise
          if (step === "roster-error") throw new Error("offline")
        }
        return { data: { list: [STUDENTS[0]] } }
      }
    } })
    await h.load({ student_id: "8" })
    if (step === "login-error") {
      h.failLogin()
      await flush()
      assert.match(await h.render(), /消息加载失败/)
      assert.equal(requests, 0)
      h.hide()
      await h.show()
    }
    if (step === "login-in-background") h.hide()
    h.finishLogin()
    await flush()
    if (step === "roster-error") assert.match(await h.render(), /消息加载失败/)
    if (step === "login-in-background") assert.equal(requests, 0)
    else h.hide()
    await h.show()
    firstRoster.resolve({ data: { list: STUDENTS } })
    await flush()
    assert.equal(requests, step === "login-in-background" ? 1 : 2)
    assert.equal(h.currentSid(), null)
    assert.match(await h.render(), /无权查看该孩子的消息/)
    assert.equal(h.calls.some(([name]) => ["fetchMessages", "fetchUnreadCount", "setCurrentStudentId"].includes(name)), false)
  })
}

test("冷启动静默登录完成时同步回前台，待确认的切换不能在下次返回时生效", async t => {
  const switching = deferred()
  const h = createColdInbox(t, { students: [STUDENTS[0]], fetchers: {
    switchStudent: () => switching.promise
  } })
  await h.load({ student_id: "8" })
  h.hide()
  h.finishLogin()
  await h.show()
  assert.match(await h.render(), /无权查看该孩子的消息/)
  const selecting = h.api.handleSwitchStudent(STUDENTS[0])
  h.hide()
  await h.show()
  switching.resolve({ data: { current_student: STUDENTS[0] } })
  await selecting
  assert.equal(h.currentSid(), null)
  assert.match(await h.render(), /无权查看该孩子的消息/)
  assert.equal(h.calls.some(([name]) => ["fetchMessages", "fetchUnreadCount", "setCurrentStudentId"].includes(name)), false)
})

for (const mode of ["other-account", "new-session", "new-choice", "choice-cleared"]) {
  test("冷启动静默登录在途换号、切园或改选不能提交旧入口 " + mode, async t => {
    const h = createColdInbox(t)
    await h.load({ student_id: "8" })
    h.finishLogin(mode === "other-account" ? "other" : "first")
    if (mode === "new-session") h.changeSession()
    if (mode === "new-choice" || mode === "choice-cleared") h.setSid(7)
    if (mode === "choice-cleared") h.setSid(null)
    await flush()
    assert.equal(h.calls.some(([name]) => ["fetchStudents", "fetchMessages", "fetchUnreadCount", "setCurrentStudentId"].includes(name)), false)

    h.hide()
    await h.show()
    assert.equal(h.currentSid(), mode === "new-choice" ? 7 : null)
    assert.equal(h.api.needsChildSelection.value, mode !== "new-choice")
    assert.doesNotMatch(await h.render(), /孩子 8 的消息/)
  })
}

for (const mode of ["page-choice", "explicit-link", "interrupted-switch"]) {
  test("明确选择后隐藏，名单仅剩另一人也要本人重选 " + mode, async t => {
    let students = STUDENTS
    const next = deferred()
    const h = createHarness(t, { fetchers: {
      fetchStudents: async () => ({ data: { list: students } }),
      switchStudent: async id => mode === "interrupted-switch" && id === 7
        ? next.promise : { data: { current_student: STUDENTS.find(s => s.id === id) } }
    } })
    await h.load(mode === "explicit-link" ? { student_id: "8" } : {})
    if (mode !== "explicit-link") await h.api.handleSwitchStudent(STUDENTS[1])
    assert.equal(h.currentSid(), 8)
    const waiting = mode === "interrupted-switch" && h.api.handleSwitchStudent(STUDENTS[0])
    h.hide()
    students = [STUDENTS[0]]
    h.calls.length = 0
    await h.show()
    next.resolve({ data: { current_student: STUDENTS[0] } })
    if (waiting) await waiting
    for (let i = 0; i < 2; i++) {
      assert.match(await h.render(), /无权查看该孩子的消息/)
      assert.deepEqual(h.api.messages.value, [])
      assert.equal(h.api.unreadKnown.value, false)
      assert.equal(h.currentSid(), 8)
      assert.equal(h.calls.some(([n]) => ["fetchMessages", "fetchUnreadCount", "setCurrentStudentId"].includes(n)), false)
      if (!i) { await h.show(); h.hide(); await h.show() }
    }
    if (mode === "interrupted-switch") return
    await h.api.handleSwitchStudent(STUDENTS[0])
    assert.equal(h.currentSid(), 7)
    assert.match(await h.render(), /孩子 7 的消息 1/)
  })
}

for (const mode of ["changed-session", "changed-selection", "same-selection-new-revision"]) {
  test("隐藏后原明确目标不能覆盖外部已确认的新上下文 " + mode, async t => {
    let students = STUDENTS
    const h = createHarness(t, { fetchers: { fetchStudents: async () => ({ data: { list: students } }) } })
    await h.load({ student_id: "8" })
    h.hide()
    if (mode === "changed-session") { h.changeSession(); students = [STUDENTS[0]] }
    if (mode === "changed-selection") h.setSid(7)
    if (mode === "same-selection-new-revision") { h.setSid(7); h.setSid(8) }
    h.calls.length = 0
    await h.show()
    const expected = mode === "same-selection-new-revision" ? 8 : 7
    assert.equal(h.currentSid(), expected)
    assert.deepEqual(h.calls.filter(([n]) => n === "fetchMessages").map(([, p]) => p.student_id), [expected])
  })
}

test("跨会话恢复清空旧名单，取名单失败时不显示原身份或允许点按", async t => {
  let denied = false
  const h = createHarness(t, { fetchers: {
    fetchStudents: async () => {
      if (denied) throw new Error("network")
      return { data: { list: STUDENTS } }
    }
  } })
  await h.load({ student_id: "8" })
  h.hide()
  denied = true
  h.changeSession()
  h.setSid(7)
  await h.show()
  assert.equal(h.api.canChooseChild.value, false)
  assert.doesNotMatch(await h.render(), /朵朵|孩子 8 的消息/)
})

for (const step of ["before-roster", "after-list", "during-switch", "direct-unbound"]) {
  test("我的已选孩子，无参数进入消息后不能代选另一人 " + step, async t => {
    let students = step === "direct-unbound" ? [STUDENTS[0]] : STUDENTS
    const pending = deferred()
    let first = step === "before-roster"
    const h = createHarness(t, { initialSid: 8, fetchers: {
      fetchStudents: async () => {
        if (first) { first = false; return pending.promise }
        return { data: { list: students } }
      },
      switchStudent: async id => id === 7 ? pending.promise : { data: { current_student: STUDENTS[1] } }
    } })
    await h.load()
    if (step !== "direct-unbound") {
      if (step !== "before-roster") assert.match(await h.render(), /孩子 8 的消息 2/)
      const switching = step === "during-switch" && h.api.handleSwitchStudent(STUDENTS[0])
      h.hide()
      students = [STUDENTS[0]]
      h.calls.length = 0
      await h.show()
      pending.resolve({ data: { list: STUDENTS, current_student: STUDENTS[0] } })
      if (switching) await switching
      await flush()
    }
    for (let i = 0; i < 2; i++) {
      assert.equal(h.currentSid(), 8)
      assert.equal(h.api.needsChildSelection.value, true)
      assert.match(await h.render(), /无权查看该孩子的消息/)
      assert.deepEqual(h.api.messages.value, [])
      assert.equal(h.calls.some(([n]) => ["fetchMessages", "fetchUnreadCount", "setCurrentStudentId"].includes(n)), false)
      h.hide()
      await h.show()
    }
  })
}

for (const kind of ["one", "all"]) {
  for (const mode of ["after-resume", "during-list", "new-session", "new-child", "new-revision", "still-hidden"]) {
    test("消息已读迟到只在同一可见选择重新取数 " + kind + " " + mode, async t => {
      const commit = deferred()
      const delayedList = deferred()
      let committed = false
      let queries = 0
      let writes = 0
      const write = async () => { writes++; await commit.promise; committed = true; return { data: { marked_count: 1, is_read: true } } }
      const h = createHarness(t, {
        initialSid: 8,
        fetchMessages: async ({ student_id: sid }) => {
          const data = {
            context: { kindergarten_id: 3, current_student_id: sid },
            list: [scopedMessage(9, sid, { is_read: committed }), ...(committed ? [scopedMessage(10, sid)] : [])],
            total: committed ? 2 : 1
          }
          if (++queries === 2 && mode === "during-list") await delayedList.promise
          return { data }
        },
        fetchers: {
          markMessageRead: write, markAllMessagesRead: write,
          fetchUnreadCount: async () => ({ data: { total: 1 } })
        }
      })
      await h.load()
      const marking = kind === "one"
        ? h.api.openMessage(h.api.messages.value[0]) : h.api.handleMarkAllRead()
      await flush()
      assert.equal(writes, 1)
      h.hide()
      if (mode === "new-session") h.changeSession()
      if (mode === "new-child") h.setSid(7)
      if (mode === "new-revision") { h.setSid(7); h.setSid(8) }
      if (mode !== "still-hidden") await h.show()
      const before = queries
      commit.resolve()
      await flush()
      delayedList.resolve()
      await marking
      await flush()
      const same = mode === "after-resume" || mode === "during-list"
      assert.equal(queries, before + Number(same))
      assert.equal(writes, 1)
      assert.equal(h.api.loading.value, false)
      assert.equal(h.api.messages.value[0].is_read, same)
      assert.equal(h.api.messages.value.at(-1).is_read, false)
      assert.equal(h.api.unread.value, 1)
      assert.equal(h.currentSid(), mode === "new-child" ? 7 : 8)
    })
  }
}

for (const reason of ["network", "missing", "changed"]) {
  test("入口名单异常后重试仍须核对该次目标 " + reason, async t => {
    let attempt = 0
    const h = createHarness(t, {
      initialSid: reason === "changed" ? 7 : 8,
      fetchers: {
        fetchStudents: async () => {
          if (reason === "network" && !attempt++) throw new Error("offline")
          return { data: { list: [STUDENTS[0]] } }
        }
      }
    })
    await h.load()
    if (reason === "changed") {
      h.hide()
      h.setSid(8)
      await h.show()
    }
    h.calls.length = 0
    await h.api.loadFirstPage({ keepView: true })
    assert.equal(h.api.needsChildSelection.value, true)
    assert.equal(h.currentSid(), 8)
    assert.equal(h.calls.some(([name]) => ["fetchMessages", "fetchUnreadCount", "setCurrentStudentId"].includes(name)), false)
  })
}

test("旧会话的迟到同意错误不能遮住新会话的消息", async t => {
  const save = deferred()
  const h = createHarness(t, { initialSid: 8, fetchers: { markMessageRead: () => save.promise } })
  await h.load()
  const reading = h.api.openMessage(h.api.messages.value[0])
  await flush()
  h.hide()
  h.changeSession()
  h.setSid(7)
  await h.show()
  save.reject({ code: 40301, statusCode: 403 })
  await reading
  assert.equal(h.api.consentRequired.value, false)
  assert.match(await h.render(), /孩子 7 的消息 1/)
})
