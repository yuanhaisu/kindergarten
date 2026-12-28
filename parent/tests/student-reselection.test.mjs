import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { compileScript, parse } from "@vue/compiler-sfc"
import { ref, computed } from "vue"
import * as messages from "../src/utils/messages.js"
import * as student from "../src/utils/currentStudent.js"
import * as auth from "../src/utils/auth.js"

function apiModule(name, bindings, methods) {
  const code = readFileSync(new URL(`../src/api/${name}.js`, import.meta.url), "utf8")
    .replace(/^import\s+[\s\S]*?\s+from\s+["'][^"']+["'];?\s*$/gm, "")
    .replace(/^export /gm, "")
  return new Function(...Object.keys(bindings), `${code}\nreturn { ${methods} }`)(...Object.values(bindings))
}

// Exercise real storage, HTTP response handling and the native tab bar.
// Only the platform boundary is simulated. No WeChat account is used.
function setup(t) {
  const cache = new Map()
  const requests = [], routes = [], tips = []
  const prior = globalThis.uni
  const uni = globalThis.uni = {
    getStorageSync: key => cache.get(key) ?? "",
    setStorageSync(key, value) { cache.set(key, value) },
    removeStorageSync(key) { cache.delete(key) },
    request(opts) { requests.push(opts) },
    stopPullDownRefresh() {},
    reLaunch(opts) { routes.push(opts.url); opts.complete?.() },
    switchTab(opts) { routes.push(opts.url) },
    showToast(opts) { tips.push(opts.title) }
  }
  t.after(() => {
    if (prior === undefined) delete globalThis.uni
    else globalThis.uni = prior
  })
  auth.setToken("dummy-session")
  let route = "pages/profile/index"
  const http = apiModule("http", {
    ...auth, ...student, uni, config: { baseURL: "https://example.invalid" },
    getCurrentPages: () => [{ route }]
  }, "requestWithAuth")
  const home = apiModule("parent-home", http, "fetchParentHomeOverview, switchStudent, fetchHomeFeeds")
  const messages = apiModule("parent-messages", http, "markMessageRead, fetchMessage, fetchMessages, fetchUnreadCount")
  const roster = apiModule("parent-student", http, "fetchStudents")
  const growth = apiModule("parent-growth", http, "fetchGrowthFeed")
  function respond(index, data) {
    requests[index].success({ statusCode: 200, data: { code: 0, data } })
  }
  let component
  const code = readFileSync(new URL("../src/custom-tab-bar/index.js", import.meta.url), "utf8")
  const wxml = readFileSync(new URL("../src/custom-tab-bar/index.wxml", import.meta.url), "utf8")
  new Function("Component", "wx", code)(definition => { component = definition }, uni)
  const bar = { data: { ...component.data }, setData(patch) { Object.assign(this.data, patch) } }
  const priorPages = globalThis.getCurrentPages
  globalThis.getCurrentPages = () => [{ route: "pages/index/index", getTabBar: () => bar }]
  t.after(() => {
    if (priorPages === undefined) delete globalThis.getCurrentPages
    else globalThis.getCurrentPages = priorPages
  })
  function tab(index) {
    // 对应原生 wxml，抽屉打开时整个点击区域不挂载。
    assert.match(wxml, /<view wx:if="{{!sheetOpen}}" class="ctb">\s*<view\s+wx:for="{{list}}"[^>]+bindtap="onTabTap"/)
    if (bar.data.sheetOpen) return
    component.methods.onTabTap.call(bar, { currentTarget: { dataset: { index } } })
  }
  return { ...home, ...roster, ...growth, ...http, ...messages, requests, routes, tips, respond, tab, bar, open: path => { route = path } }
}

// 与真实存储和请求拦截器串联，只替换微信传输和生命周期。
async function openInbox(t) {
  const h = setup(t)
  student.setCurrentStudentId(7)
  const ticks = () => new Promise(resolve => setImmediate(resolve))
  const raw = readFileSync(new URL("../src/pages/messages/index.vue", import.meta.url), "utf8")
  const { descriptor } = parse(raw, { filename: "messages.vue" })
  const compiled = compileScript(descriptor, { id: "inbox-selection-chain" }).content
    .replace(/^import\s+[\s\S]*?\s+from\s+["'][^"']+["'];?\s*$/gm, "")
    .replace("export default", "return")
  let load, leave
  const bindings = {
    ...student, ...auth, ...messages, ...h, ref, computed,
    DnaPage: {}, DnaButton: {}, DnaCard: {}, DnaStateBlock: {},
    onLoad(fn) { load = fn }, onShow() {}, onHide(fn) { leave = fn }, onUnload() {},
    onPullDownRefresh() {}, onReachBottom() {}, ensureLogin: async () => {},
    rememberPendingRoute() {}, parentSession: null, switchSchoolStudent() {}, schoolMessagePath() {}
  }
  const component = new Function(...Object.keys(bindings), compiled)(...Object.values(bindings))
  const api = component.setup({}, { expose() {} })
  async function inbox(start, id) {
    h.respond(start, { list: [{ id: 7 }, { id: 8 }, { id: 9 }] })
    await ticks()
    const context = { kindergarten_id: 3, current_student_id: id }
    assert.equal(h.requests[start + 1].data.student_id, id)
    h.respond(start + 1, { context, list: [
      { id: 5, context: "global", student_id: 0, kindergarten_id: 3, is_read: false }
    ], total: 1 })
    h.respond(start + 2, { context, total: 1 })
    await ticks()
  }
  load({})
  await ticks()
  await inbox(0, 7)
  return { ...h, leave, api, ticks, inbox }
}

for (const late of ["switch", "roster"]) {
  test("真实拦截器拒绝离页后的旧消息请求，重选已确认的丙不会被回滚 " + late, async t => {
    const h = await openInbox(t)
    const changing = h.api.handleSwitchStudent({ id: 8 })
    if (late === "roster") {
      h.respond(3, { current_student: { id: 8 } })
      await h.ticks()
    }
    const last = h.requests.length - 1
    h.leave()
    const overview = h.fetchParentHomeOverview(7)
    h.requests[last + 1].success({ statusCode: 403, data: { code: 40300 } })
    await assert.rejects(overview)
    assert.equal(student.homeReselectionRequired(), true)
    const selection = h.switchStudent(9, { reselect: true })
    h.respond(last + 2, { current_student: { id: 9 } })
    const result = await selection
    student.setHomeReselectionRequired(false)
    student.setCurrentStudentId(result.data.current_student.id)
    h.respond(last, { current_student: { id: 8 }, list: [{ id: 8 }] })
    await changing
    assert.equal(student.getCurrentStudentId(), 9)
    assert.equal(h.requests.length, last + 3)
  })
}

test("消息页经真实拦截器切换，迟到全园回执更新乙副本并按乙复核计数", async t => {
  const h = await openInbox(t)
  const ack = h.api.markRead(h.api.messages.value[0])
  const changing = h.api.handleSwitchStudent({ id: 8 })
  h.respond(4, { current_student: { id: 8 } })
  await h.ticks()
  await h.inbox(5, 8)
  await changing
  assert.equal(student.getCurrentStudentId(), 8)
  assert.equal(h.api.unread.value, 1)
  h.respond(3, { id: 5, is_read: true })
  await h.ticks()
  assert.equal(h.requests[8].data.student_id, 8)
  h.respond(8, { context: { kindergarten_id: 3, current_student_id: 8 }, total: 0 })
  await ack
  assert.equal(h.api.messages.value[0].is_read, true)
  assert.equal(h.api.unread.value, 0)
})

test("切换乙的列表在途时先到甲全园已读，只在乙提交后复查计数", async t => {
  const h = await openInbox(t)
  const ack = h.api.markRead(h.api.messages.value[0])
  const changing = h.api.handleSwitchStudent({ id: 8 })
  h.respond(4, { current_student: { id: 8 } })
  await h.ticks()
  h.respond(5, { list: [{ id: 7 }, { id: 8 }] })
  await h.ticks()
  assert.equal(student.getCurrentStudentId(), 7)
  h.respond(3, { id: 5, is_read: true })
  await h.ticks()
  assert.equal(h.requests.length, 8)
  const context = { kindergarten_id: 3, current_student_id: 8 }
  h.respond(6, { context, list: [
    { id: 5, context: "global", student_id: 0, kindergarten_id: 3, is_read: false }
  ], total: 1 })
  h.respond(7, { context, total: 1 })
  await h.ticks()
  assert.equal(student.getCurrentStudentId(), 8)
  assert.equal(h.requests[8].data.student_id, 8)
  h.respond(8, { context, total: 0 })
  await Promise.all([ack, changing])
  await h.ticks()
  assert.equal(h.api.messages.value[0].is_read, true)
  assert.equal(h.api.unreadKnown.value, true)
  assert.equal(h.api.unread.value, 0)
  assert.equal(h.requests.length, 9)
})

test("无参概览切页后失效，不因拒绝触发其他页登录或回写", async t => {
  const h = setup(t)
  h.open("pages/leave/create")
  const result = h.fetchParentHomeOverview()
  h.open("pages/index/index")
  h.respond(0, { current_student: { id: 7 } })
  await assert.rejects(result, { code: "SESSION_CHANGED" })
  assert.equal(student.getCurrentStudentId(), null)
  assert.deepEqual(h.routes, [])
})

test("同会话切换后只对账已发出的全园单条成功回执，去掉正文与其他元数据", async t => {
  const h = setup(t)
  student.setCurrentStudentId(7)
  const ack = h.markMessageRead(9, { student_id: 7 }, { global: true })
  assert.match(h.requests[0].url, /\/common\/messages\/9\/read\?student_id=7$/)
  assert.deepEqual(h.requests[0].data, {})
  student.setCurrentStudentId(8)
  h.respond(0, { id: 9, is_read: true, content: "旧作用域正文", student_id: 7 })
  assert.deepEqual(await ack, { code: 0, data: { id: 9, is_read: true } })
  assert.equal(h.requests.length, 1)
})

for (const scope of ["other-id", "unread", "child", "session", "pending", "detail", "401", "error", "wrong-path"]) {
  test("旧消息回执不可跨边界 " + scope, async t => {
    const h = setup(t)
    student.setCurrentStudentId(7)
    const request = scope === "detail" ? h.fetchMessage(9, { student_id: 7 })
      : scope === "wrong-path" ? h.requestWithAuth({ url: "/common/messages/read-all", method: "PUT", globalReadId: 9 })
        : h.markMessageRead(9, { student_id: 7 }, { global: scope !== "child" })
    student.setCurrentStudentId(8)
    if (scope === "session") auth.setToken("dummy-next-session")
    if (scope === "pending") student.setHomeReselectionRequired(true)
    const data = { id: scope === "other-id" ? 1 : 9, is_read: scope !== "unread" }
    h.requests[0].success({ statusCode: scope === "401" ? 401 : 200, data: { code: scope === "error" ? 40300 : 0, data } })
    await assert.rejects(request, { code: "SESSION_CHANGED" })
    assert.equal(h.requests.length, 1)
  })
}

test("共享首页撤权后不能通过我的、成长或接送自动采纳首孩", t => {
  const h = setup(t)
  student.setCurrentStudentId(8)
  student.setCurrentStudentId(null)
  student.setHomeReselectionRequired(true)
  for (const index of [3, 1, 2]) h.tab(index)
  assert.deepEqual(h.routes, [])
  assert.equal(h.bar.data.sheetOpen, true)
  student.syncCurrentStudentFromOverview({ current_student: { id: 7 } })
  student.setCurrentStudentId(7)
  assert.equal(student.getCurrentStudentId(), null)
  assert.equal(student.homeReselectionRequired(), true)
})

test("重选期间非首页入口、直接指定的业务请求和无孩子的概览都不能代选", async t => {
  const h = setup(t)
  student.setHomeReselectionRequired(true)
  for (const get of [
    () => h.fetchParentHomeOverview(),
    () => h.fetchParentHomeOverview(7),
    () => h.fetchGrowthFeed({ student_id: 7 }),
    () => h.requestWithAuth({ url: "/common/messages" }),
    () => h.requestWithAuth({ url: "/parent/tasks/7", method: "POST", data: { student_id: 7 } }),
    () => h.fetchStudents(),
    () => h.switchStudent(7)
  ]) {
    const pending = get()
    assert.equal(h.requests.length, 0)
    await assert.rejects(pending, { code: "STUDENT_SELECTION_REQUIRED" })
  }
  assert.ok(h.routes.length > 0)
  assert.ok(h.routes.every(path => path === "/pages/index/index"))
  assert.equal(student.getCurrentStudentId(), null)
})

test("在途概览跨越撤权和重新确认后不得把旧选择写回，切园清理待选状态", async t => {
  const h = setup(t)
  student.setCurrentStudentId(8)
  const delayed = h.fetchParentHomeOverview(8)
  student.setCurrentStudentId(null)
  student.setHomeReselectionRequired(true)
  const recovery = { reselect: true }
  const roster = h.fetchStudents(recovery)
  h.respond(1, { list: [{ id: 7 }] })
  await roster
  const confirm = h.switchStudent(7, recovery)
  h.respond(2, { current_student: { id: 7 } })
  await confirm
  const overview = h.fetchParentHomeOverview(7, recovery)
  h.respond(3, { current_student: { id: 7 } })
  const current = await overview
  const feeds = h.fetchHomeFeeds({ student_id: 7 }, recovery)
  h.respond(4, { list: [] })
  await feeds
  student.setHomeReselectionRequired(false)
  student.syncCurrentStudentFromOverview(current.data)
  h.respond(0, { current_student: { id: 8 } })
  await assert.rejects(delayed, { code: "SESSION_CHANGED" })
  assert.equal(student.getCurrentStudentId(), 7)
  h.tab(1)
  assert.deepEqual(h.routes, ["/pages/growth/index"])
  student.setHomeReselectionRequired(true)
  auth.clearScopedCaches()
  assert.equal(student.homeReselectionRequired(), false)
  assert.equal(student.getCurrentStudentId(), null)
  const first = h.fetchParentHomeOverview()
  h.respond(5, { current_student: { id: 12 } })
  student.syncCurrentStudentFromOverview((await first).data)
  assert.equal(student.getCurrentStudentId(), 12)
})

test("我的先收到已选孩子拒绝时也进入重选，迟到的旧拒绝不能撤销新选择", async t => {
  const h = setup(t)
  student.setCurrentStudentId(8)
  const stale = h.fetchParentHomeOverview(8)
  student.setCurrentStudentId(7)
  const rejectChild = index => h.requests[index].success({
    statusCode: 403, data: { code: 40300, message: "关系已变更" }
  })
  rejectChild(0)
  await assert.rejects(stale)
  assert.equal(student.getCurrentStudentId(), 7)
  assert.equal(student.homeReselectionRequired(), false)
  const now = h.fetchParentHomeOverview(7)
  rejectChild(1)
  await assert.rejects(now)
  assert.equal(student.getCurrentStudentId(), null)
  assert.equal(student.homeReselectionRequired(), true)
  assert.deepEqual(h.routes, ["/pages/index/index"])
})

test("我的发出的请求切回首页后才拒绝，仍清除选择并要求当前首页重读名单", async t => {
  const h = setup(t)
  student.setCurrentStudentId(8)
  const old = h.fetchParentHomeOverview(8)
  h.open("pages/index/index")
  const now = h.fetchParentHomeOverview(8, { homeRecovery: true })
  h.requests[0].success({ statusCode: 403, data: { code: 40300 } })
  await assert.rejects(old, { code: "STUDENT_SELECTION_REQUIRED" })
  assert.equal(student.homeReselectionRequired(), true)
  assert.equal(student.getCurrentStudentId(), null)
  assert.deepEqual(h.routes, ["/pages/index/index"])
  h.respond(1, { current_student: { id: 8 } })
  await assert.rejects(now, { code: "SESSION_CHANGED" })
  await assert.rejects(h.fetchParentHomeOverview(), { code: "STUDENT_SELECTION_REQUIRED" })
  assert.equal(h.requests.length, 2)
})

test("共享首页发起且仍在本页的拒绝留给名单消歧，其他页面不得因路由碰巧相同就跳过", async t => {
  const h = setup(t)
  student.setCurrentStudentId(8)
  h.open("pages/index/index")
  const own = h.fetchParentHomeOverview(8, { homeRecovery: true })
  h.requests[0].success({ statusCode: 403, data: { code: 40300 } })
  await assert.rejects(own, { code: 40300 })
  assert.deepEqual(h.routes, [])
  const late = h.fetchParentHomeOverview(8)
  h.requests[1].success({ statusCode: 403, data: { code: 40300 } })
  await assert.rejects(late, { code: "STUDENT_SELECTION_REQUIRED" })
  assert.equal(student.homeReselectionRequired(), true)
})

test("已经到达旧页面的成功概览不能在重选后覆盖当前孩子", async t => {
  const h = setup(t)
  student.setCurrentStudentId(8)
  const old = h.fetchParentHomeOverview(8)
  h.respond(0, { current_student: { id: 8 } })
  const previous = await old
  student.setHomeReselectionRequired(true)
  student.setHomeReselectionRequired(false)
  student.setCurrentStudentId(7)
  student.syncCurrentStudentFromOverview(previous.data)
  assert.equal(student.getCurrentStudentId(), 7)
})

test("选择往返同一孩子后仍拒绝第一次在途的过时消息", async t => {
  const h = setup(t)
  student.setCurrentStudentId(8)
  const old = h.requestWithAuth({ url: "/common/messages", data: { student_id: 8 } })
  student.setCurrentStudentId(7)
  student.setCurrentStudentId(8)
  h.respond(0, { list: [] })
  await assert.rejects(old, { code: "SESSION_CHANGED" })
})
