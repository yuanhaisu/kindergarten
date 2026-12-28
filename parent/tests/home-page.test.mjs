import test from "node:test"
import { parentPageSession } from "./dedicated-fixture.mjs"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { compileScript, compileTemplate, parse } from "@vue/compiler-sfc"
import * as vue from "vue"
import { renderToString } from "@vue/server-renderer"

import * as time from "../src/utils/time.js"
import { homeReselectionRequired, setHomeReselectionRequired, syncHomeSelectionBar, getSelectionRevision } from "../src/utils/currentStudent.js"
import { hasParentRole, routeAfterPhoneBind } from "../src/utils/onboarding.mjs"
import { toPhoneBindError } from "../src/utils/authErrors.mjs"
import { toBindError } from "../src/utils/bindError.js"
import { parseSceneTaskId } from "../src/utils/scene.mjs"

const vueBindings = Object.fromEntries(
  Object.entries(vue).filter(([key]) => /^[A-Za-z_$][\w$]*$/.test(key))
)

const HERE = dirname(fileURLToPath(import.meta.url))
const PAGE_FILE = join(HERE, "../src/pages/index/index.vue")
const source = readFileSync(PAGE_FILE, "utf8")
const { descriptor } = parse(source, { filename: PAGE_FILE })
const compiledScript = compileScript(descriptor, { id: "parent-home-page-test" })
const compiledPage = compiledScript.content
  .replace(/^import\s+[\s\S]*?\s+from\s+["'][^"']+["'];?\s*$/gm, "")
  .replace("export default", "return")
const templateSource = compileTemplate({
  source: descriptor.template.content,
  filename: PAGE_FILE,
  id: "parent-home-page-test",
  compilerOptions: { bindingMetadata: compiledScript.bindings }
}).code
const templateBindings = { ...vueBindings }
const templateImport = templateSource.match(/^import\s*\{([^}]*)\}\s*from\s+["']vue["']/m)
for (const specifier of templateImport?.[1].split(",") || []) {
  const [imported, local] = specifier.trim().split(/\s+as\s+/)
  if (imported) templateBindings[local || imported] = vueBindings[imported]
}
const compiledTemplate = templateSource
  .replace(/^import\s+[\s\S]*?\s+from\s+["'][^"']+["'];?\s*$/gm, "")
  .replace("export function render", "return function render")

const BIND_PAGE_FILE = join(HERE, "../src/pages/auth/bind.vue")
const { descriptor: bindDescriptor } = parse(readFileSync(BIND_PAGE_FILE, "utf8"), { filename: BIND_PAGE_FILE })
const compiledBindScript = compileScript(bindDescriptor, { id: "parent-bind-home-flow-test" })
const compiledBindPage = compiledBindScript.content
  .replace(/^import\s+[\s\S]*?\s+from\s+["'][^"']+["'];?\s*$/gm, "")
  .replace("export default", "return")
const compiledBindTemplate = compileTemplate({
  source: bindDescriptor.template.content,
  filename: BIND_PAGE_FILE,
  id: "parent-bind-home-flow-test",
  compilerOptions: { bindingMetadata: compiledBindScript.bindings }
}).code
  .replace(/^import\s+[\s\S]*?\s+from\s+["'][^"']+["'];?\s*$/gm, "")
  .replace("export function render", "return function render")

const flush = () => new Promise((resolve) => setImmediate(resolve))
function deferred() {
  let resolve
  let reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const PageShell = {
  props: ["bottomSpace", "maxWidth", "flushTop"],
  render() { return vue.h("main", this.$slots.default?.()) }
}
const DnaPage = {
  props: ["bottomSpace", "maxWidth", "padded", "flushTop", "showRule", "safeBottom"],
  render() { return vue.h("main", this.$slots.default?.()) }
}
const DnaCard = {
  props: ["variant", "padded", "customClass"],
  render() { return vue.h("section", { class: this.customClass }, this.$slots.default?.()) }
}
const DnaButton = {
  props: ["type", "size", "block", "disabled"],
  emits: ["click"],
  render() { return vue.h("button", { disabled: this.disabled }, this.$slots.default?.()) }
}
const DnaStateBlock = {
  props: ["state", "title", "description", "actionText"],
  emits: ["action"],
  render() {
    return vue.h("div", { class: `dna-state is-${this.state}` }, [
      vue.h("p", this.title),
      this.description ? vue.h("p", this.description) : null,
      this.actionText ? vue.h("button", this.actionText) : null
    ])
  }
}

const STUDENTS = [
  { id: 7, name: "乐乐", class_name: "小一班", relation_label: "妈妈", avatar: "" },
  { id: 8, name: "朵朵", class_name: "小二班", relation_label: "妈妈", avatar: "" }
]
const TODAY_TASK = {
  id: 42,
  title: "收集十片叶子",
  description: "和乐乐一起收集十片不同的叶子，摆一摆、数一数，再写一句或拍一张。",
  end_date: "2026-12-23",
  submitted_current_period: false,
  responded: false
}

function overviewFor(studentId) {
  const student = STUDENTS.find((item) => item.id === Number(studentId)) || STUDENTS[0]
  return {
    date: "2026-12-04",
    weekday: "周四",
    current_student: student,
    students: STUDENTS,
    today_summary: {
      attendance_label: "已入园",
      arrive_time: "07:52",
      pending_confirm_count: 1,
      pending_tasks: 2,
      today_task: TODAY_TASK
    }
  }
}

function feedsFor(studentId) {
  const id = Number(studentId) || 7
  if (id === 8) {
    return [{
      id: 802,
      type: "growth",
      created_at: "2026-12-04T04:10:00Z",
      growth: { content: "朵朵今天自己整理了小书包", creator: { nickname: "王老师" } }
    }]
  }
  return [
    {
      id: 701,
      type: "notice",
      created_at: "2026-12-04T00:30:00Z",
      notice: {
        title: "秋季亲子运动会安排",
        content_preview: "本周六上午 9:00 在园内操场举行，请一位家长陪同。",
        creator: { nickname: "李老师" },
        is_read: false
      }
    },
    {
      id: 702,
      type: "growth",
      created_at: "2026-12-03T04:10:00Z",
      growth: { content: "乐乐主动帮小朋友分餐具", creator: { nickname: "王老师" } }
    }
  ]
}

function createHomeHarness(t, overrides = {}) {
  let showHandler
  let hideHandler
  let readyHandler
  let pullHandler
  let loadHandler
  let unloadHandler
  const buttonClicks = []
  let currentSid = overrides.initialSid === undefined ? 7 : overrides.initialSid
  const storage = overrides.storage || new Map()
  let cachedUser = overrides.cachedUser === undefined
    ? { id: 9, nickname: "李静", roles: [{ role: "parent", kindergarten_id: 4 }] }
    : overrides.cachedUser
  const calls = []
  const toasts = []
  const navigations = []
  const previousUni = globalThis.uni
  globalThis.uni = {
    getStorageSync(key) { return storage.get(key) ?? "" },
    setStorageSync(key, value) { storage.set(key, value) },
    removeStorageSync(key) { storage.delete(key) },
    showToast(options) { toasts.push(options) },
    navigateTo(options) { navigations.push(["navigate", options]) },
    switchTab(options) { navigations.push(["switchTab", options]) },
    stopPullDownRefresh() { calls.push(["stopPullDownRefresh"]) }
  }
  t.after(() => {
    if (previousUni === undefined) delete globalThis.uni
    else globalThis.uni = previousUni
  })

  const fetchers = {
    parentSession: null,
    school: null,
    ensureLogin: async () => { calls.push(["ensureLogin"]) },
    fetchParentHomeOverview: async (requestedSid) => {
      calls.push(["overview", requestedSid])
      return { data: overviewFor(requestedSid || currentSid) }
    },
    fetchHomeFeeds: async (params) => {
      calls.push(["feeds", params])
      return { data: { list: feedsFor(params.student_id), total: feedsFor(params.student_id).length } }
    },
    switchStudent: async (studentId) => {
      calls.push(["switchStudent", studentId])
      return { data: { current_student: STUDENTS.find((item) => item.id === studentId) } }
    },
    getCurrentStudentId: () => currentSid,
    homeReselectionRequired,
    getSelectionRevision,
    setHomeReselectionRequired,
    syncHomeSelectionBar,
    setCurrentStudentId: (id) => { currentSid = Number(id) || null; calls.push(["setCurrentStudentId", currentSid]) },
    syncCurrentStudentFromOverview: (data) => {
      const id = Number(data?.current_student?.id) || 0
      if (id) currentSid = id
    },
    bindParentPhone: async () => ({ data: {} }),
    fetchMyKindergartens: async () => ({ data: [] }),
    switchKindergarten: async () => ({ data: {} }),
    fetchStudents: async () => ({ data: { list: STUDENTS } }),
    fetchPublicKindergarten: async () => ({ data: { name: "测试园所" } }),
    getCurrentKindergartenID: () => 4,
    getSessionVersion: () => 1,
    getUser: () => cachedUser,
    setRefreshToken: () => {},
    setToken: () => {},
    setUser: (user) => { cachedUser = user },
    clearEntitlementCache: () => {},
    readPendingEntry: () => null,
    clearPendingEntry: () => {},
    resolveEntryAction: () => ({ action: "none" }),
    parseSceneTaskId,
    hasParentRole,
    routeAfterPhoneBind,
    toPhoneBindError,
    createMediaErrorHandler: () => () => {},
    ...time,
    ...overrides.fetchers
  }

  const bindings = {
    ...vueBindings,
    onShow(handler) { showHandler = handler },
    onHide(handler) { hideHandler = handler },
    onReady(handler) { readyHandler = handler },
    onPullDownRefresh(handler) { pullHandler = handler },
    onLoad(handler) { loadHandler = handler },
    onUnload(handler) { unloadHandler = handler },
    PageShell,
    DnaPage,
    DnaCard,
    DnaButton: {
      ...DnaButton,
      setup(props, { emit }) {
        buttonClicks.push(() => { if (!props.disabled) emit("click") })
      }
    },
    DnaStateBlock,
    ...fetchers
  }
  const component = new Function(...Object.keys(bindings), compiledPage)(...Object.values(bindings))
  const api = component.setup({}, { expose() {} })
  const homeBindings = {
    ...templateBindings,
    // SSR 不派发原生点击，和上面的 DnaButton 一样保留模板绑定的处理器。
    _createElementVNode(tag, props, ...args) {
      if (tag === "button" && props?.onClick) {
        buttonClicks.push(() => { if (!props.disabled) props.onClick() })
      }
      return vue.createElementVNode(tag, props, ...args)
    }
  }
  const renderTemplate = new Function(...Object.keys(homeBindings), compiledTemplate)(...Object.values(homeBindings))
  const render = async () => {
    buttonClicks.length = 0
    const app = vue.createSSRApp({ setup() { return api }, render: renderTemplate })
    return renderToString(app)
  }
  return {
    api,
    calls,
    toasts,
    navigations,
    render,
    selected: () => currentSid,
    clickButton: async index => { buttonClicks[index](); await flush() },
    hide: () => hideHandler?.(),
    unload: () => unloadHandler?.(),
    show: () => showHandler?.(),
    ready: () => readyHandler?.(),
    pull: () => pullHandler?.(),
    load: async (options) => { loadHandler?.(options); await showHandler?.(); await flush() },
    setStudentId: (value) => { currentSid = value },
    setUser: (value) => { cachedUser = value }
  }
}

test("混合家庭从普通首页找到名单内的只读同胞，未被授权的概览孩子不可选", async t => {
  const list = [{ id: 7 }, { id: 9, name: "小松", album_read_only: true }]
  const parentSession = parentPageSession(list)
  parentSession.choose(7, list[0])
  const h = createHomeHarness(t, { fetchers: {
    parentSession,
    school: { name: "松树幼儿园", logo: "/static/dedicated/logo.png", color: "#173220" },
    fetchStudents: async () => ({ data: { list } })
  } })
  await h.load()
  assert.deepEqual(h.api.students.value.map(row => row.id), [7, 9])
  assert.match(await h.render(), /小松.*班级相册只读/)
})

test("专属首页不消费共享入口，切换只走已核验链路，禁用共享学校与手机号引导", async (t) => {
  const changes = []
  let current
  const h = createHomeHarness(t, { fetchers: {
    parentSession: { studentId: 7, consented: true, loginIdentity: () => ({ app_id: "demo" }), studentChoices: async rows => rows },
    school: { name: "松树幼儿园", logo: "/static/dedicated/logo.png", color: "#173220" },
    readPendingEntry() { assert.fail("不访问共享缓存") },
    syncHomeSelectionBar() { assert.fail("不读取共享首页底栏状态") },
    homeReselectionRequired() { assert.fail("专属会话不读取共享重选标记") },
    setHomeReselectionRequired() { assert.fail("专属会话不覆盖共享重选标记") },
    syncCurrentStudentFromOverview() { assert.fail("专属首页不得自动选中首孩") },
    switchSchoolStudent: async (id, url, active) => { current = active; changes.push([id, url]) }
  } })
  const titles = []
  globalThis.uni.setNavigationBarTitle = options => titles.push(options.title)
  assert.doesNotMatch(await h.render(), /松树幼儿园/)
  await h.load({ scene: "t=9" })
  h.ready()
  assert.deepEqual(titles, ["松树幼儿园"])
  const html = await h.render()
  assert.match(html, /松树幼儿园/)
  assert.doesNotMatch(html, /学号|去绑定孩子|微信手机号一键授权/)
  assert.deepEqual(h.navigations, [])
  await h.api.handleSwitchStudent({ id: 8 })
  assert.deepEqual(changes, [[8, "/pages/index/index"]])
  assert.ok(current())
  h.hide()
  assert.equal(current(), false)
  assert.equal(h.calls.some(([method]) => ["setCurrentStudentId", "switchKindergarten"].includes(method)), false)
})

test("首页迁移到 B 的页头、孩子卡、四快捷、pine 任务卡与发丝线动态，并保留 DNA 组件约束", async (t) => {
  const harness = createHomeHarness(t)
  await harness.load()
  const html = await harness.render()

  assert.match(source, /import DnaPage from "@\/dna\/DnaPage\.vue"/)
  assert.match(source, /import DnaCard from "@\/dna\/DnaCard\.vue"/)
  assert.match(source, /import DnaButton from "@\/dna\/DnaButton\.vue"/)
  assert.match(source, /import DnaStateBlock from "@\/dna\/DnaStateBlock\.vue"/)
  assert.match(html, /12月4日 · 周四/)
  assert.match(html, /妈妈/)
  assert.match(html, /乐乐/)
  assert.match(html, /小一班/)
  assert.match(html, /已入园/)
  assert.match(html, /07:52/)
  assert.match(html, /请假/)
  assert.match(html, /亲子任务/)
  assert.match(html, /班级日历/)
  assert.match(html, /通知/)
  assert.match(html, /今晚一件事/)
  assert.match(html, /收集十片叶子/)
  assert.match(html, /最新动态/)
  assert.match(html, /秋季亲子运动会安排/)
  assert.match(html, /乐乐主动帮小朋友分餐具/)
  assert.doesNotMatch(html, /积分|任务墙|短信登录|默认同意/)
  assert.doesNotMatch(source, /PageShell|remixicon|\$dna-[A-Za-z]/)
  assert.doesNotMatch(source, /rgba?\(|#[0-9a-f]{6}(?:[0-9a-f]{2})?\b/i)
  assert.doesNotMatch(source, /box-shadow\s*:|\$gradient-brand/)
})

test("最新动态标题旁的全部入口打开通知列表", async (t) => {
  const harness = createHomeHarness(t)
  await harness.load()
  const html = await harness.render()

  assert.match(html, /最新动态/)
  assert.match(html, /aria-label="查看全部最新动态"/)
  assert.match(html, /全部/)
  harness.api.goAllUpdates()
  assert.deepEqual(harness.navigations.at(-1), [
    "navigate",
    { url: "/pages/notice/index" }
  ])
})

test("本期已撤回只引导查看详情，返回重交后清除撤回提示", async (t) => {
  const harness = createHomeHarness(t)
  await harness.load()
  harness.api.todayTask.value = { ...TODAY_TASK, withdrawn_current_period: true }
  const html = await harness.render()
  assert.match(html, /已撤回/)
  assert.match(html, /查看详情/)
  assert.doesNotMatch(html, /去提交|重新提交/)
  harness.api.todayTask.value = { ...TODAY_TASK, withdrawn_current_period: false, submitted_current_period: true }
  assert.doesNotMatch(await harness.render(), /已撤回/)
})

test("今晚一件事仅由 today_task 驱动， pending/waiting/submitted 状态与 C5 详情一致", async (t) => {
  const harness = createHomeHarness(t)
  await harness.load()
  let html = await harness.render()

  assert.match(html, /task-card/)
  assert.match(source, /<view class="task-card-hit" @click="goTask/)
  assert.match(source, /<button class="task-cta" @click\.stop="goTask/)
  assert.doesNotMatch(source, /<DnaCard[^>]*@click="goTask/)
  assert.match(html, /收集十片叶子/)
  assert.match(html, /待提交 · 截止 12月23日/)
  assert.match(html, /去提交/)

  harness.api.todayTask.value = {
    ...TODAY_TASK,
    submitted_current_period: true,
    responded: false
  }
  html = await harness.render()
  assert.match(html, /等老师看到 · 仅本班老师可见/)
  assert.match(html, /看看详情/)

  harness.api.todayTask.value = {
    ...TODAY_TASK,
    submitted_current_period: true,
    responded: true,
    submitted_at: "2026-12-04T04:10:00Z"
  }
  html = await harness.render()
  assert.match(html, /老师已回应/)
  assert.match(html, /查看回应/)
  assert.doesNotMatch(html, /等老师看到/)
  harness.api.todayTask.value = { ...TODAY_TASK, submitted_current_period: false, responded: true }
  html = await harness.render()
  assert.match(html, /去提交/)
  assert.doesNotMatch(html, /老师已回应|查看回应/)

  harness.api.goTask(42)
  assert.deepEqual(harness.navigations.at(-1), [
    "navigate",
    { url: "/pages/tasks/detail?id=42" }
  ])

  harness.api.todayTask.value = null
  assert.doesNotMatch(await harness.render(), /task-card|收集十片叶子/)
})

test("首页用真实 40300 包络区分陈旧家长与零孩子，且不渲染正常首页内容", async (t) => {
  t.mock.method(console, "warn", () => {})
  const homeError = { code: 40300, message: "未绑定孩子信息,请联系管理员", data: null }
  const staleHarness = createHomeHarness(t, {
    fetchers: {
      fetchParentHomeOverview: async () => { throw homeError },
      fetchStudents: async () => {
        staleHarness.calls.push(["students"])
        throw { code: 40300, message: "未绑定家长身份,请联系管理员", data: null }
      }
    }
  })
  await staleHarness.load()
  const staleHtml = await staleHarness.render()

  assert.equal(staleHarness.api.needBindPhone.value, true)
  assert.equal(staleHarness.selected(), null)
  assert.equal(staleHarness.api.needBindChild.value, false)
  assert.equal(staleHarness.calls.filter(([name]) => name === "students").length, 1)
  assert.match(staleHtml, /bind-card/)
  assert.match(staleHtml, /绑定手机号以查看孩子信息/)
  assert.match(staleHtml, /微信手机号一键授权/)
  assert.match(source, /<button[\s\S]*?open-type="getPhoneNumber"[\s\S]*?@getphonenumber="handleGetPhoneNumber"/)
  assert.doesNotMatch(source, /<DnaButton[^>]*open-type="getPhoneNumber"/)
  assert.doesNotMatch(staleHtml, /child-card|quick-grid|task-card|feed-section/)

  const childHarness = createHomeHarness(t, {
    fetchers: {
      fetchParentHomeOverview: async () => { throw homeError },
      fetchStudents: async () => {
        childHarness.calls.push(["students"])
        return { code: 0, message: "success", data: { list: [] } }
      }
    }
  })
  await childHarness.load()
  const childHtml = await childHarness.render()

  assert.equal(childHarness.api.needBindPhone.value, false)
  assert.equal(childHarness.selected(), null)
  assert.equal(childHarness.api.needBindChild.value, true)
  assert.equal(childHarness.calls.filter(([name]) => name === "students").length, 1)
  assert.match(childHtml, /bind-card/)
  assert.match(childHtml, /绑定孩子以查看在园信息/)
  assert.match(childHtml, /去绑定孩子/)
  assert.match(childHtml, /bind-child-action/)
  assert.doesNotMatch(source, /<DnaButton[^>]*class="bind-phone-btn"/)
  assert.doesNotMatch(childHtml, /微信手机号一键授权|child-card|quick-grid|task-card|feed-section/)

  childHarness.api.goBindChild()
  assert.deepEqual(childHarness.navigations.at(-1), [
    "navigate",
    { url: "/pages/auth/bind" }
  ])
})

test("首页按 40302 错误码立即显示手机号门禁，不发起学生消歧请求", async (t) => {
  t.mock.method(console, "warn", () => {})
  for (const message of ["账号未绑定，请先完成绑定", "服务端未返回本地化文案"]) {
    const harness = createHomeHarness(t, {
      fetchers: {
        fetchParentHomeOverview: async () => {
          throw { code: 40302, message }
        },
        fetchStudents: async () => {
          harness.calls.push(["students"])
          return { code: 0, message: "success", data: { list: [] } }
        }
      }
    })
    await harness.load()
    const html = await harness.render()

    assert.equal(harness.api.needBindPhone.value, true)
    assert.equal(harness.selected(), null)
    assert.equal(harness.api.needBindChild.value, false)
    assert.equal(harness.calls.filter(([name]) => name === "students").length, 0)
    assert.match(html, /绑定手机号以查看孩子信息/)
    assert.match(html, /微信手机号一键授权/)
    assert.doesNotMatch(html, /去绑定孩子|绑定孩子以查看在园信息/)
  }
})

test("未带业务码的未绑定错误保留本地家长角色分流", async (t) => {
  t.mock.method(console, "warn", () => {})
  for (const item of [
    { cachedUser: null, phone: true },
    { cachedUser: { id: 9, roles: [{ role: "parent", kindergarten_id: 4 }] }, phone: false }
  ]) {
    const harness = createHomeHarness(t, {
      cachedUser: item.cachedUser,
      fetchers: {
        fetchParentHomeOverview: async () => { throw new Error("未绑定孩子信息") }
      }
    })
    await harness.load()
    assert.equal(harness.api.needBindPhone.value, item.phone)
    assert.equal(harness.api.needBindChild.value, !item.phone)
  }
})

test("首页 40300 仅把 students 的家长身份错误映射到手机号门禁", async (t) => {
  t.mock.method(console, "warn", () => {})
  for (const code of [403, 40300, 40302]) {
    const harness = createHomeHarness(t, {
      fetchers: {
        fetchParentHomeOverview: async () => {
          throw { code: 40300, message: "未绑定孩子信息,请联系管理员", data: null }
        },
        fetchStudents: async () => {
          harness.calls.push(["students"])
          throw { code, message: "未绑定家长身份,请联系管理员", data: null }
        }
      }
    })
    await harness.load()
    const html = await harness.render()

    assert.equal(harness.api.needBindPhone.value, true)
    assert.equal(harness.api.needBindChild.value, false)
    assert.equal(harness.calls.filter(([name]) => name === "students").length, 1)
    assert.match(html, /微信手机号一键授权/)
    assert.doesNotMatch(html, /去绑定孩子|绑定孩子以查看在园信息|首页数据加载失败/)
  }
})

function attachHomeBar(t, page = { route: "pages/index/index" }) {
  const prior = globalThis.getCurrentPages
  const bar = {
    data: { sheetOpen: false },
    setData(patch) { Object.assign(this.data, patch) }
  }
  page.$vm = { $scope: { getTabBar: () => bar } }
  globalThis.getCurrentPages = () => [page]
  t.after(() => {
    if (prior === undefined) delete globalThis.getCurrentPages
    else globalThis.getCurrentPages = prior
  })
  return bar
}

test("冷启动重选时底栏晚于首页挂载也不显示，外页抽屉不被首页重置", async t => {
  const storage = new Map([["parent_home_reselect", true]])
  const home = createHomeHarness(t, { storage, initialSid: null })
  await home.load()
  const page = { route: "pages/index/index" }
  const bar = attachHomeBar(t, page)
  home.ready()
  assert.equal(bar.data.sheetOpen, true)
  bar.data.sheetOpen = false
  await home.show()
  assert.equal(bar.data.sheetOpen, true)
  page.route = "pages/pickup/index"
  setHomeReselectionRequired(false)
  home.ready()
  assert.equal(bar.data.sheetOpen, true)
})

test("已选孩子被撤权时立即清空内容和选择，只在家长主动选择本园剩余孩子后恢复", async (t) => {
  t.mock.method(console, "warn", () => {})
  const bar = attachHomeBar(t)
  let revoked = false
  const roster = deferred()
  const harness = createHomeHarness(t, {
    initialSid: 8,
    fetchers: {
      fetchParentHomeOverview: async (id) => {
        harness.calls.push(["overview", id])
        if (revoked && id === 8) throw { code: 40300 }
        return { data: { ...overviewFor(id), students: revoked ? [STUDENTS[0]] : STUDENTS } }
      },
      fetchStudents: () => roster.promise
    }
  })
  await harness.load()
  assert.match(await harness.render(), /朵朵今天自己整理了小书包/)
  revoked = true
  const refresh = harness.pull()
  await flush()
  assert.equal(harness.selected(), null)
  assert.match(await harness.render(), /正在读取孩子名单/)
  assert.equal(bar.data.sheetOpen, true)
  assert.doesNotMatch(await harness.render(), /朵朵|小二班|收集十片叶子|07:52|quick-grid|feed-section/)
  roster.resolve({ data: { list: [{ ...STUDENTS[0], is_current: true }] } })
  await refresh
  const html = await harness.render()
  assert.match(html, /重新选择孩子/)
  assert.match(html, /<button[^>]*>[^<]*乐乐[^<]*小一班/)
  assert.doesNotMatch(html, /朵朵|网络|绑定孩子|微信手机号|quick-grid|task-card|feed-section/)
  await harness.api.handleSwitchStudent(STUDENTS[1])
  assert.equal(harness.selected(), null)
  assert.deepEqual(harness.calls.filter(([key]) => key === "overview"), [["overview", 8], ["overview", 8]])
  assert.equal(harness.calls.filter(([key]) => key === "switchStudent").length, 0)

  await harness.clickButton(0)
  assert.equal(harness.selected(), 7)
  assert.equal(bar.data.sheetOpen, false)
  assert.deepEqual(harness.calls.filter(([key]) => key === "switchStudent"), [["switchStudent", 7]])
  assert.match(await harness.render(), /乐乐主动帮小朋友分餐具/)
  assert.doesNotMatch(await harness.render(), /朵朵|重新选择孩子/)
})

test("重选按钮随长姓名和班级换行增高，确认期间所有选项都禁用", async t => {
  const child = {
    ...STUDENTS[1],
    name: "体验丙阿依古丽·麦麦提江·托合提·阿卜杜拉",
    class_name: "合成园向日葵多语言探索混龄特色实验小一班"
  }
  const confirmation = deferred()
  const attempts = []
  const home = createHomeHarness(t, {
    initialSid: null,
    storage: new Map([["parent_home_reselect", true]]),
    fetchers: {
      fetchStudents: async () => ({ data: { list: [STUDENTS[0], child] } }),
      switchStudent(id) { attempts.push(id); return confirmation.promise }
    }
  })
  await home.load()
  const html = await home.render()
  assert.ok(html.includes(child.name + " · " + child.class_name))
  assert.equal((html.match(/<button[^>]*class="reselect-child"/g) || []).length, 2)
  const style = source.match(/\.reselect-child\s*\{([^}]+)/)?.[1] || ""
  assert.match(style, /min-height:\s*88rpx/)
  assert.doesNotMatch(style, /(?:^|\s)(?:max-)?height:\s*\d/)
  assert.match(style, /overflow-wrap:\s*anywhere/)
  // 姓名和班级达到字段上限时可排成六行，全圆角会裁掉首行两端。
  assert.doesNotMatch(style, /border-radius:\s*\$border-radius-full/)

  await home.clickButton(1)
  assert.equal((await home.render()).match(/<button[^>]*\bdisabled\b/g)?.length, 2)
  await home.clickButton(0)
  assert.deepEqual(attempts, [child.id])
  assert.equal(home.selected(), null)
  confirmation.resolve({ data: { current_student: child } })
  await flush()
  assert.equal(home.selected(), child.id)
})

test("撤权后名单加载失败，重试、刷新和重新进入只重读名单，禁止省略孩子查询首页", async (t) => {
  t.mock.method(console, "warn", () => {})
  const storage = new Map()
  const requests = []
  let attempts = 0
  const fetchers = {
    fetchParentHomeOverview: async id => {
      requests.push(["overview", id])
      throw { code: 40300 }
    },
    fetchStudents: async () => {
      requests.push(["students"])
      if (++attempts === 1) throw { code: 50000 }
      return { data: { list: [STUDENTS[0]] } }
    }
  }
  const home = createHomeHarness(t, { initialSid: 8, fetchers, storage })
  await home.load()
  assert.equal(home.selected(), null)
  assert.match(await home.render(), /孩子名单加载失败/)
  assert.doesNotMatch(await home.render(), /网络开小差|微信手机号|去绑定孩子/)
  await home.api.handleRetry()
  assert.match(await home.render(), /重新选择孩子/)
  await home.show()
  await home.pull()
  const reopened = createHomeHarness(t, { initialSid: null, fetchers, storage })
  await reopened.load()
  assert.match(await reopened.render(), /重新选择孩子/)
  assert.equal(reopened.calls.some(([key]) => key === "feeds"), false)
  assert.deepEqual(requests, [["overview", 8], ...Array(5).fill(["students"])])
})

test("动态先被拒绝就清空旧内容，迟到的概览不得恢复旧选择，也不重试已拒绝的动态", async (t) => {
  t.mock.method(console, "warn", () => {})
  const pending = deferred()
  let revoked = false
  const harness = createHomeHarness(t, {
    initialSid: 8,
    fetchers: {
      fetchParentHomeOverview: async () => revoked ? pending.promise : { data: overviewFor(8) },
      fetchHomeFeeds: async ({ student_id }) => {
        harness.calls.push(["feeds", student_id])
        if (revoked) throw { code: 40300 }
        return { data: { list: feedsFor(student_id) } }
      },
      fetchStudents: async () => ({ data: { list: [STUDENTS[0]] } })
    }
  })
  await harness.load()
  revoked = true
  const refresh = harness.pull()
  await flush()
  assert.equal(harness.selected(), null)
  assert.doesNotMatch(await harness.render(), /朵朵|小二班|今晚一件事/)
  pending.resolve({ data: overviewFor(8) })
  await refresh
  assert.match(await harness.render(), /重新选择孩子/)
  assert.deepEqual(harness.calls.filter(([key]) => key === "feeds"), [["feeds", 8], ["feeds", 8]])
})

test("概览或动态先报网络故障时，另一路的撤权仍优先处理", async (t) => {
  t.mock.method(console, "warn", () => {})
  for (const denied of ["overview", "feeds"]) {
    const pending = deferred()
    const read = async route => {
      if (route === denied) return pending.promise
      throw new Error("network")
    }
    const home = createHomeHarness(t, {
      initialSid: 8,
      fetchers: {
        fetchParentHomeOverview: () => read("overview"),
        fetchHomeFeeds: () => read("feeds"),
        fetchStudents: async () => ({ data: { list: [STUDENTS[0]] } })
      }
    })
    const load = home.show()
    await flush()
    pending.reject({ code: 40300 })
    await load
    assert.equal(home.selected(), null)
    assert.match(await home.render(), /重新选择孩子/)
  }
})

test("重选确认前不写入缓存，候选再次撤权时只刷新名单，不尝试其他孩子", async (t) => {
  t.mock.method(console, "warn", () => {})
  const confirmation = deferred()
  let roster = STUDENTS
  const harness = createHomeHarness(t, {
    initialSid: 9,
    fetchers: {
      fetchParentHomeOverview: async id => {
        harness.calls.push(["overview", id])
        if (id === 9) throw { code: 40300 }
        return { data: { ...overviewFor(id), students: roster } }
      },
      fetchStudents: async () => ({ data: { list: roster } }),
      switchStudent: async id => {
        harness.calls.push(["switchStudent", id])
        if (id === 7) return confirmation.promise
        return { data: { current_student: STUDENTS[1] } }
      }
    }
  })
  await harness.load()
  const selecting = harness.api.handleSwitchStudent(STUDENTS[0])
  await harness.api.handleSwitchStudent(STUDENTS[1])
  await flush()
  assert.equal(harness.selected(), null)
  roster = [STUDENTS[1]]
  confirmation.reject({ code: 40300 })
  await selecting
  assert.equal(harness.selected(), null)
  assert.deepEqual(harness.calls.filter(([key]) => key === "overview" || key === "switchStudent"),
    [["overview", 9], ["switchStudent", 7]])
  assert.match(await harness.render(), /重新选择孩子[\s\S]*朵朵/)
  assert.doesNotMatch(await harness.render(), /乐乐|最新动态/)
  await harness.api.handleSwitchStudent(STUDENTS[1])
  assert.equal(harness.selected(), 8)
  assert.match(await harness.render(), /朵朵今天自己整理了小书包/)
})

for (const phase of ["overview", "feed"]) {
  test("当前首页首次填充期间其他入口已确认孩子，按该选择重载并结束骨架 " + phase, async t => {
    const pending = deferred()
    const seen = []
    const h = createHomeHarness(t, { initialSid: null, fetchers: {
      fetchParentHomeOverview: async id => {
        seen.push(id || null)
        return phase === "overview" && !id ? pending.promise : { data: overviewFor(id || 7) }
      },
      fetchHomeFeeds: async params => phase === "feed" && params.student_id === 7
        ? pending.promise : { data: { list: feedsFor(params.student_id) } }
    } })
    const loading = h.show()
    await flush()
    h.setStudentId(8)
    pending.resolve(phase === "overview" ? { data: overviewFor(7) } : { data: { list: feedsFor(7) } })
    await loading
    await flush()
    assert.deepEqual(seen, [null, 8])
    assert.equal(h.selected(), 8)
    assert.equal(h.api.currentStudent.value.id, 8)
    assert.equal(h.api.showHomeSkeleton.value, false)
    assert.equal(h.api.loading.value, false)
  })
}

test("切园、切会话或其他入口改选后，旧名单、旧点击和切换确认均不写回", async (t) => {
  t.mock.method(console, "warn", () => {})
  for (const phase of ["roster", "click", "confirm", "overview", "denied"]) {
    const delayed = deferred()
    let school = 4
    let version = 1
    const requests = []
    const roster = { data: { list: [STUDENTS[0]] } }
    const harness = createHomeHarness(t, {
      initialSid: 8,
      fetchers: {
        getSessionVersion: () => version,
        getCurrentKindergartenID: () => school,
        fetchParentHomeOverview: async id => {
          requests.push(["overview", id])
          if (phase === "denied" || id === 7) return delayed.promise
          throw { code: 40300 }
        },
        fetchStudents: async () => phase === "roster" ? delayed.promise : roster,
        switchStudent: async id => {
          requests.push(["switch", id])
          return phase === "confirm" ? delayed.promise : { data: { current_student: STUDENTS[0] } }
        }
      }
    })
    let work = harness.show()
    await flush()
    if (phase === "overview" || phase === "confirm") {
      work = harness.api.handleSwitchStudent(STUDENTS[0])
      await flush()
    }
    if (phase === "click" || phase === "roster") school++
    else if (phase === "confirm") version++
    else harness.setStudentId(12)
    if (phase === "click") await harness.api.handleSwitchStudent(STUDENTS[0])
    if (phase === "denied") delayed.reject({ code: 40300 })
    else delayed.resolve(phase === "roster" ? roster : { data: overviewFor(7) })
    await work
    assert.equal(harness.selected(), phase === "overview" || phase === "denied" ? 12 : null, phase)
    assert.equal(requests.length, { roster: 1, click: 1, confirm: 2, overview: 3, denied: 1 }[phase], phase)
    assert.equal(harness.api.showHomeSkeleton.value, false, phase)
    assert.match(await harness.render(), /重试/, phase)
    assert.doesNotMatch(await harness.render(), /乐乐|朵朵|切换成功|重新选择孩子/, phase)
    assert.equal(harness.toasts.length, 0, phase)
  }
})

test("重选确认返回错孩、网络失败或离开页面后才返回都不能提交候选", async (t) => {
  t.mock.method(console, "warn", () => {})
  const pending = deferred()
  let count = 0
  const home = createHomeHarness(t, {
    initialSid: 8,
    fetchers: {
      fetchParentHomeOverview: async id => {
        home.calls.push(["overview", id])
        if (id === 8) throw { code: 40300 }
        return { data: overviewFor(id) }
      },
      fetchStudents: async () => ({ data: { list: [STUDENTS[0]] } }),
      switchStudent: async () => {
        count++
        if (count === 1) return { data: { current_student: STUDENTS[1] } }
        if (count === 2) throw new Error("network")
        return pending.promise
      }
    }
  })
  await home.load()
  for (let attempt = 0; attempt < 2; attempt++) {
    await home.api.handleSwitchStudent(STUDENTS[0])
    assert.equal(home.selected(), null)
    assert.match(await home.render(), /重新选择孩子/)
  }
  const confirmation = home.api.handleSwitchStudent(STUDENTS[0])
  await flush()
  home.unload()
  pending.resolve({ data: { current_student: STUDENTS[0] } })
  await confirmation
  assert.equal(home.selected(), null)
  assert.deepEqual(home.calls.filter(([key]) => key === "overview"), [["overview", 8]])
  assert.equal(home.toasts.some(toast => toast.title.startsWith("已切换")), false)
})

test("真正首次进入的共享单孩沿用概览选择，已选孩子被错误替换时不能读取首孩动态", async (t) => {
  t.mock.method(console, "warn", () => {})
  const harness = createHomeHarness(t, {
    initialSid: null,
    fetchers: {
      fetchParentHomeOverview: async id => {
        harness.calls.push(["overview", id])
        return { data: { ...overviewFor(7), students: [STUDENTS[0]] } }
      },
      fetchStudents: async () => ({ data: { list: [STUDENTS[0]] } })
    }
  })
  await harness.load()
  assert.equal(harness.selected(), 7)
  assert.match(await harness.render(), /乐乐主动帮小朋友分餐具/)
  assert.doesNotMatch(await harness.render(), /重新选择孩子|child-switch/)
  harness.setStudentId(8)
  await harness.show()
  assert.equal(harness.selected(), null)
  assert.match(await harness.render(), /重新选择孩子/)
  assert.doesNotMatch(await harness.render(), /乐乐主动帮小朋友分餐具/)
  assert.deepEqual(harness.calls.filter(([key]) => key === "overview"), [["overview", null], ["overview", 8]])
  assert.deepEqual(harness.calls.filter(([key]) => key === "feeds").map(([, data]) => data.student_id), [7, 8])
})

test("首次未选孩子但概览已指定孩子，随后动态撤权仍须重选", async (t) => {
  t.mock.method(console, "warn", () => {})
  const home = createHomeHarness(t, {
    initialSid: null,
    fetchers: {
      fetchHomeFeeds: async () => { throw { code: 40300 } },
      fetchStudents: async () => ({ data: { list: [STUDENTS[1]] } })
    }
  })
  await home.load()
  assert.equal(home.selected(), null)
  assert.match(await home.render(), /重新选择孩子[\s\S]*朵朵/)
  assert.doesNotMatch(await home.render(), /乐乐|去绑定孩子|网络开小差/)
})

test("孩子信息查询故障保留选择，错误数据不作为可选名单", async (t) => {
  t.mock.method(console, "warn", () => {})
  let unavailable = true
  const home = createHomeHarness(t, {
    initialSid: 8,
    fetchers: {
      fetchParentHomeOverview: async () => {
        if (unavailable) throw { code: 50000, message: "孩子信息加载失败" }
        throw { code: 40300 }
      },
      fetchStudents: async () => ({ data: { list: [{ id: 0, name: "无效孩子" }] } })
    }
  })
  await home.load()
  assert.equal(home.selected(), 8)
  assert.match(await home.render(), /首页数据加载失败/)
  unavailable = false
  await home.api.handleRetry()
  assert.equal(home.selected(), null)
  assert.match(await home.render(), /孩子名单加载失败/)
  assert.doesNotMatch(await home.render(), /无效孩子|微信手机号|去绑定孩子/)
})

test("首页未显式选孩时 40300 遇到非空孩子列表或异常只显示通用错误", async (t) => {
  t.mock.method(console, "warn", () => {})
  const cases = [
    {
      name: "non-empty",
      fetchStudents: async () => ({ code: 0, message: "success", data: { list: STUDENTS } })
    },
    {
      name: "malformed",
      fetchStudents: async () => ({ code: 0, message: "success", data: {} })
    },
    {
      name: "network",
      fetchStudents: async () => { throw new Error("network") }
    },
    {
      name: "repository-500-envelope",
      fetchStudents: async () => {
        throw { code: 50000, message: "获取孩子信息失败", data: null }
      }
    }
  ]
  for (const item of cases) {
    const harness = createHomeHarness(t, {
      initialSid: null,
      fetchers: {
        fetchParentHomeOverview: async () => {
          throw { code: 40300, message: "未绑定孩子信息,请联系管理员", data: null }
        },
        fetchStudents: async () => {
          harness.calls.push(["students"])
          return item.fetchStudents()
        }
      }
    })
    await harness.load()
    const html = await harness.render()

    assert.equal(harness.api.needBindPhone.value, false, item.name)
    assert.equal(harness.api.needBindChild.value, false, item.name)
    assert.equal(harness.api.loadError.value, "首页数据加载失败", item.name)
    assert.equal(harness.calls.filter(([name]) => name === "students").length, 1, item.name)
    assert.match(html, /dna-state is-error/)
    assert.match(html, /首页数据加载失败/)
    assert.match(html, /重试/)
    assert.doesNotMatch(html, /bind-card|微信手机号一键授权|去绑定孩子|获取孩子信息失败/)
  }
})

test("绑定页 40302 回首页后显示手机号门禁，不形成再次绑孩子的循环", async (t) => {
  t.mock.method(console, "warn", () => {})
  const cachedUser = { id: 9, nickname: "李静", roles: [{ role: "parent", kindergarten_id: 4 }] }
  const home = createHomeHarness(t, {
    cachedUser,
    fetchers: {
      getUser: () => cachedUser,
      fetchParentHomeOverview: async () => {
        throw { code: 40302, message: "账号未绑定，请先完成绑定" }
      }
    }
  })
  let loadBind
  const bindCalls = []
  const bindings = {
    ...vueBindings,
    onLoad(handler) { loadBind = handler },
    onUnload() {},
    DnaPage,
    DnaCard,
    DnaButton,
    ensureLogin: async () => true,
    ensureConsent: async () => true,
    getUser: () => cachedUser,
    takePendingRoute: () => { bindCalls.push("takePendingRoute"); return "" },
    hasParentRole,
    bindStudent: async () => {
      bindCalls.push("bindStudent")
      throw { code: 40302, message: "账号未绑定，请先完成绑定" }
    },
    toBindError
  }
  const bindComponent = new Function(...Object.keys(bindings), compiledBindPage)(...Object.values(bindings))
  const bindApi = bindComponent.setup({}, { expose() {} })
  const renderBindTemplate = new Function(...Object.keys(templateBindings), compiledBindTemplate)(...Object.values(templateBindings))
  const renderBind = async () => renderToString(vue.createSSRApp({
    setup() { return bindApi },
    render: renderBindTemplate
  }))

  await loadBind()
  bindApi.onInput({ detail: { value: "AbC_303" } })
  await bindApi.submitCode(bindApi.inviteCode.value)
  assert.match(await renderBind(), /去首页绑定手机号/)
  bindApi.handleErrorAction()
  assert.deepEqual(home.navigations, [["switchTab", { url: "/pages/index/index" }]])

  await home.show()
  const homeHtml = await home.render()
  assert.match(homeHtml, /绑定手机号以查看孩子信息/)
  assert.match(homeHtml, /微信手机号一键授权/)
  assert.doesNotMatch(homeHtml, /去绑定孩子|绑定孩子以查看在园信息/)
  assert.equal(home.navigations.some(([kind, options]) => kind === "navigate" && options.url === "/pages/auth/bind"), false)
  assert.deepEqual(bindCalls, ["bindStudent", "takePendingRoute"])
})

test("scene=t 深链进入 C5 任务详情，四个快捷入口与 tab 页使用正确导航语义", async (t) => {
  const harness = createHomeHarness(t)
  await harness.load({ scene: "t=42" })

  assert.deepEqual(harness.navigations.at(-1), [
    "navigate",
    { url: "/pages/tasks/detail?id=42" }
  ])

  for (const action of harness.api.quickActions.value) {
    harness.api.handleAction(action)
  }
  assert.deepEqual(harness.navigations.slice(1), [
    ["navigate", { url: "/pages/leave/index" }],
    ["navigate", { url: "/pages/tasks/index" }],
    ["navigate", { url: "/pages/calendar/index" }],
    ["navigate", { url: "/pages/notice/index" }]
  ])

  harness.api.handleAction({ tab: true, path: "/pages/pickup/index" })
  harness.api.goGrowth()
  assert.deepEqual(harness.navigations.slice(-2), [
    ["switchTab", { url: "/pages/pickup/index" }],
    ["switchTab", { url: "/pages/growth/index" }]
  ])
})

test("多孩切换成功后同步本地选择、overview 与动态到新孩子", async (t) => {
  const harness = createHomeHarness(t)
  await harness.load()

  await harness.api.handleSwitchStudent(STUDENTS[1])
  const html = await harness.render()

  assert.equal(harness.api.currentStudent.value.id, 8)
  assert.match(html, /朵朵/)
  assert.match(html, /小二班/)
  assert.match(html, /朵朵今天自己整理了小书包/)
  assert.doesNotMatch(html, /乐乐主动帮小朋友分餐具/)
  assert.ok(harness.calls.some(([name, id]) => name === "switchStudent" && id === 8))
  assert.ok(harness.toasts.some((toast) => /已切换到 朵朵/.test(toast.title)))
})

test("多孩切换被后端静默回退时不提交错误选择，不重新请求首孩动态", async (t) => {
  t.mock.method(console, "warn", () => {})
  const harness = createHomeHarness(t, {
    fetchers: {
      fetchParentHomeOverview: async (requestedSid) => ({
        data: overviewFor(requestedSid === 8 ? 7 : requestedSid)
      })
    }
  })
  await harness.load()
  assert.equal(harness.api.currentStudent.value.id, 7)
  assert.match(await harness.render(), /乐乐主动帮小朋友分餐具/)

  await harness.api.handleSwitchStudent(STUDENTS[1])
  const html = await harness.render()

  assert.equal(harness.api.currentStudent.value.id, 7)
  assert.equal(harness.api.loadError.value, "")
  assert.match(html, /乐乐主动帮小朋友分餐具/)
  assert.doesNotMatch(html, /朵朵今天自己整理了小书包/)
  assert.equal(harness.selected(), 7)
  assert.equal(harness.calls.some(([name, id]) => name === "setCurrentStudentId" && id === 8), false)
  assert.deepEqual(harness.calls.filter(([name]) => name === "feeds").map(([, data]) => data.student_id), [7, 8])
  assert.ok(harness.toasts.some((toast) => /切换孩子失败，请重试/.test(toast.title)))
})

test("多孩切换的新动态请求失败时保留已核实的本地选择和原内容", async (t) => {
  t.mock.method(console, "warn", () => {})
  const harness = createHomeHarness(t, {
    fetchers: {
      fetchHomeFeeds: async (params) => {
        if (Number(params.student_id) === 8) throw new Error("network")
        return { data: { list: feedsFor(params.student_id), total: feedsFor(params.student_id).length } }
      }
    }
  })
  await harness.load()

  await harness.api.handleSwitchStudent(STUDENTS[1])
  const html = await harness.render()

  assert.equal(harness.api.currentStudent.value.id, 7)
  assert.equal(harness.api.loadError.value, "")
  assert.match(html, /乐乐主动帮小朋友分餐具/)
  assert.doesNotMatch(html, /朵朵今天自己整理了小书包/)
  assert.ok(harness.toasts.some((toast) => /切换孩子失败，请重试/.test(toast.title)))
})

test("旧孩子动态晚到不得覆盖新孩子结果，feed 始终显式携带当前 student_id", async (t) => {
  const firstOverview = deferred()
  const firstFeed = deferred()
  const harness = createHomeHarness(t, {
    fetchers: {
      fetchParentHomeOverview: async (requestedSid) => {
        if (Number(requestedSid) === 7) return firstOverview.promise
        return { data: overviewFor(8) }
      },
      fetchHomeFeeds: async (params) => {
        harness.calls.push(["feeds", params])
        if (Number(params.student_id) === 7) return firstFeed.promise
        return { data: { list: feedsFor(8), total: 1 } }
      }
    }
  })

  const firstLoad = harness.show()
  await flush()
  harness.setStudentId(8)
  await harness.show()
  await flush()
  let html = await harness.render()
  assert.match(html, /朵朵今天自己整理了小书包/)
  assert.doesNotMatch(html, /乐乐主动帮小朋友分餐具/)

  firstOverview.resolve({ data: overviewFor(7) })
  firstFeed.resolve({ data: { list: feedsFor(7), total: 2 } })
  await firstLoad
  await flush()
  html = await harness.render()

  assert.equal(harness.api.currentStudent.value.id, 8)
  assert.match(html, /朵朵今天自己整理了小书包/)
  assert.doesNotMatch(html, /乐乐主动帮小朋友分餐具/)
  const feedCalls = harness.calls.filter(([name]) => name === "feeds")
  assert.ok(feedCalls.some(([, params]) => params.student_id === 7))
  assert.ok(feedCalls.some(([, params]) => params.student_id === 8))
})

test("重选标记优先于旧页写回的孩子编号，必须显式确认后才可取首页", async (t) => {
  const requests = []
  const harness = createHomeHarness(t, {
    initialSid: 7,
    fetchers: {
      fetchStudents: async options => {
        requests.push(["roster", options?.reselect])
        return { data: { list: [STUDENTS[0]] } }
      },
      switchStudent: async (id, options) => {
        requests.push(["switch", options?.reselect, id])
        return { data: overviewFor(id) }
      },
      fetchParentHomeOverview: async (id, options) => {
        requests.push(["overview", options?.reselect, id])
        return { data: overviewFor(id) }
      },
      fetchHomeFeeds: async (params, options) => {
        requests.push(["feeds", options?.reselect, params.student_id])
        return { data: { list: feedsFor(params.student_id) } }
      }
    }
  })
  setHomeReselectionRequired(true)
  await harness.show()
  assert.deepEqual(requests, [["roster", true]])
  assert.equal(harness.selected(), null)
  assert.match(await harness.render(), /重新选择孩子/)
  await harness.clickButton(0)
  assert.deepEqual(requests, [["roster", true], ["switch", true, 7], ["overview", true, 7], ["feeds", true, 7]])
  assert.equal(harness.selected(), 7)
  assert.equal(homeReselectionRequired(), false)
})

test("旧 40300 消歧响应晚到不得覆盖新一次首页加载", async (t) => {
  t.mock.method(console, "warn", () => {})
  const firstOverview = deferred()
  const firstStudents = deferred()
  let overviewCalls = 0
  const harness = createHomeHarness(t, {
    fetchers: {
      fetchParentHomeOverview: async () => {
        overviewCalls += 1
        if (overviewCalls === 1) return firstOverview.promise
        return { data: overviewFor(7) }
      },
      fetchStudents: () => {
        harness.calls.push(["students"])
        return firstStudents.promise
      }
    }
  })

  const firstLoad = harness.show()
  await flush()
  firstOverview.reject({ code: 40300, message: "未绑定孩子信息,请联系管理员", data: null })
  await flush()
  assert.equal(harness.calls.filter(([name]) => name === "students").length, 1)

  // 用户在另一个首页实例完成服务端确认后回到这里，迟到的旧名单不能覆盖。
  setHomeReselectionRequired(false)
  harness.setStudentId(7)
  await harness.show()
  const currentHtml = await harness.render()
  assert.match(currentHtml, /乐乐主动帮小朋友分餐具/)

  firstStudents.resolve({ code: 0, message: "success", data: { list: [] } })
  await firstLoad
  await flush()
  const finalHtml = await harness.render()

  assert.equal(harness.api.currentStudent.value.id, 7)
  assert.equal(harness.api.needBindPhone.value, false)
  assert.equal(harness.api.needBindChild.value, false)
  assert.equal(harness.api.loadError.value, "")
  assert.match(finalHtml, /乐乐主动帮小朋友分餐具/)
  assert.doesNotMatch(finalHtml, /bind-card|dna-state is-error/)
})

test("首载显示静态骨架，不提前渲染任务、动态或确定性空态", async (t) => {
  const pending = deferred()
  const harness = createHomeHarness(t, {
    fetchers: {
      fetchParentHomeOverview: () => pending.promise,
      fetchHomeFeeds: () => pending.promise
    }
  })

  const loading = harness.show()
  await flush()
  const html = await harness.render()

  assert.match(html, /sk-card/)
  assert.match(html, /feed-skeleton/)
  assert.doesNotMatch(html, /task-card|feed-list|dna-state|收集十片叶子|秋季亲子运动会安排/)
  assert.doesNotMatch(source, /@keyframes|animation\s*:/)

  pending.resolve({ data: overviewFor(7) })
  await loading
})

test("动态为空显示 DNA 空态与成长入口，但不隐藏独立的 today_task", async (t) => {
  const harness = createHomeHarness(t, {
    fetchers: {
      fetchHomeFeeds: async () => ({ data: { list: [], total: 0 } })
    }
  })
  await harness.load()
  const html = await harness.render()

  assert.match(html, /dna-state is-empty/)
  assert.match(html, /暂无最新动态/)
  assert.match(html, /看看成长时光/)
  assert.match(html, /task-card/)
  assert.match(html, /收集十片叶子/)
  assert.doesNotMatch(html, /feed-list|秋季亲子运动会安排/)

  harness.api.goGrowth()
  assert.deepEqual(harness.navigations.at(-1), [
    "switchTab",
    { url: "/pages/growth/index" }
  ])
})

test("首次加载失败显示 DNA 错误态，重试成功后恢复孩子、任务与动态", async (t) => {
  t.mock.method(console, "warn", () => {})
  let attempts = 0
  const harness = createHomeHarness(t, {
    fetchers: {
      fetchParentHomeOverview: async () => {
        attempts += 1
        if (attempts === 1) throw new Error("network")
        return { data: overviewFor(7) }
      }
    }
  })
  await harness.load()
  const failedHtml = await harness.render()

  assert.match(failedHtml, /dna-state is-error/)
  assert.match(failedHtml, /首页数据加载失败/)
  assert.match(failedHtml, /网络开小差了，请稍后重试。/)
  assert.match(failedHtml, /重试/)
  assert.doesNotMatch(failedHtml, /sk-card|child-card|feed-skeleton|task-card|feed-list|收集十片叶子/)

  await harness.api.handleRetry()
  const recoveredHtml = await harness.render()

  assert.match(recoveredHtml, /乐乐/)
  assert.match(recoveredHtml, /task-card/)
  assert.match(recoveredHtml, /秋季亲子运动会安排/)
  assert.doesNotMatch(recoveredHtml, /dna-state is-error/)
  assert.equal(attempts, 2)
  assert.ok(harness.toasts.some((toast) => toast.title === "已重新加载"))
})

test("onShow 与下拉刷新重新请求 overview/feeds，并结束下拉刷新状态", async (t) => {
  const harness = createHomeHarness(t)
  await harness.load()
  await harness.load()
  await harness.pull()

  assert.equal(harness.calls.filter(([name]) => name === "overview").length, 3)
  assert.equal(harness.calls.filter(([name]) => name === "feeds").length, 3)
  assert.equal(harness.calls.filter(([name]) => name === "stopPullDownRefresh").length, 3)
})

test("错包冷启动先经过首页时不在正文或微信标题提前显示园所", async t => {
  const titleChanges = []
  const h = createHomeHarness(t, { fetchers: {
    parentSession: {
      consented: false, studentId: null,
      loginIdentity() { throw Object.assign(new Error("错包"), { code: "INVALID_APP" }) }
    },
    school: { name: "松树幼儿园", logo: "/static/dedicated/logo.png", color: "#173220" },
    readPendingEntry() { assert.fail("错包不回退到共享入口") }
  } })
  globalThis.uni.setNavigationBarTitle = options => titleChanges.push(options.title)
  const noBrand = async () => assert.doesNotMatch(await h.render(), /松树幼儿园|dedicated\/logo|school-brand/)
  await noBrand()
  await h.load({ scene: "t=9" })
  await noBrand()
  assert.deepEqual(titleChanges, [])
  assert.deepEqual(h.navigations, [])
  assert.equal(h.calls.some(([method]) => ["overview", "feeds", "ensureLogin"].includes(method)), false)
})

test("重选期间扫码进入未预录园，可在拒绝授权或未录入后主动返回原园名单", async t => {
  for (const code of ["", "mock-grant"]) {
    let entry = { public_code: "ab234567", captured_at: 42 }
    let binds = 0
    const storage = new Map([["parent_home_reselect", true]])
    const fetchers = {
      readPendingEntry: () => entry,
      clearPendingEntry: () => { entry = null },
      resolveEntryAction: () => ({ action: "bind" }),
      fetchPublicKindergarten: async () => ({ data: { name: "另一所体验园" } }),
      bindParentPhone: async () => { binds++; throw { code: 40031 } },
      fetchStudents: async () => ({ data: { list: [STUDENTS[0]] } })
    }
    const h = createHomeHarness(t, { initialSid: null, storage, fetchers })
    await h.load()
    assert.match(await h.render(), /另一所体验园/)
    await h.api.handleGetPhoneNumber({ detail: { code } })
    const card = await h.render()
    assert.match(card, /返回当前园所/)
    await h.clickButton(0)
    assert.equal(binds, code ? 1 : 0)
    assert.equal(entry, null)
    assert.equal(homeReselectionRequired(), true)
    assert.equal(h.selected(), null)
    assert.match(await h.render(), /请重新选择孩子/)
    assert.doesNotMatch(await h.render(), /另一所体验园|微信手机号/)
    const reopened = createHomeHarness(t, { initialSid: null, storage, fetchers })
    await reopened.load()
    assert.match(await reopened.render(), /重新选择孩子/)
    assert.equal(reopened.calls.some(([k]) => k === "overview"), false)
    await reopened.clickButton(0)
    assert.equal(reopened.selected(), 7)
  }
})

test("扫码绑定成功后不带原园的选择或待选状态读取新园", async t => {
  const sessionFixture = "synthetic"
  const accepted = []
  const storage = new Map([["parent_home_reselect", true]])
  let entry = { public_code: "ab234567", captured_at: 42 }
  let school = 4
  const h = createHomeHarness(t, { initialSid: null, storage, fetchers: {
    readPendingEntry: () => entry, clearPendingEntry: () => { entry = null },
    resolveEntryAction: () => ({ action: "bind" }),
    getCurrentKindergartenID: () => school,
    bindParentPhone: async () => ({ data: { token: sessionFixture, user: { id: 9 } } }),
    setToken: value => accepted.push(value),
    setUser: () => { school = 5 },
    clearScopedCaches: () => { setHomeReselectionRequired(false); h.setStudentId(null) },
    fetchStudents: async options => {
      if (school === 5 && homeReselectionRequired()) throw new Error("旧园仍在等待重选")
      return { data: { list: [STUDENTS[0]] } }
    }
  } })
  await h.load()
  await h.api.handleGetPhoneNumber({ detail: { code: "mock-grant" } })
  assert.deepEqual(accepted, [sessionFixture])
  assert.equal(homeReselectionRequired(), false)
  assert.equal(h.selected(), 7)
  assert.equal(entry, null)
  assert.match(await h.render(), /乐乐主动帮小朋友分餐具/)
})

test("已是目标园成员时沿用自动切园，不出现非成员取消引导", async t => {
  let entry = { public_code: "ab234567" }
  const actions = []
  const h = createHomeHarness(t, { initialSid: null, fetchers: {
    readPendingEntry: () => entry, clearPendingEntry: () => { entry = null },
    resolveEntryAction: () => ({ action: "switch", kindergartenID: 5 }),
    switchKindergarten: async id => { actions.push(id); setHomeReselectionRequired(false) }
  } })
  setHomeReselectionRequired(true)
  await h.load()
  assert.deepEqual(actions, [5])
  assert.equal(entry, null)
  assert.doesNotMatch(await h.render(), /返回当前园所|请重新选择孩子|微信手机号/)
  assert.equal(h.selected(), 7)
})

test("新入口已切园或过期，旧入口不能保留授权卡或让迟到的查园结果复活", async t => {
  for (const late of [false, true]) {
    const firstBrand = deferred()
    let entry = { public_code: "ab234567", captured_at: 41 }
    let switches = 0
    const h = createHomeHarness(t, { fetchers: {
      readPendingEntry: () => entry, clearPendingEntry: () => { entry = null },
      fetchPublicKindergarten: async () => firstBrand.promise,
      resolveEntryAction: ({ publicCode }) => publicCode === "ab234567"
        ? { action: "bind" } : { action: "switch", kindergartenID: 8 },
      switchKindergarten: async () => { switches++ }
    } })
    const first = h.show()
    await flush()
    if (!late) {
      firstBrand.resolve({ data: { name: "旧园引导" } })
      await first
      assert.match(await h.render(), /旧园引导/)
    }
    entry = late ? { public_code: "cd234567", captured_at: 42 } : null
    await h.show()
    firstBrand.resolve({ data: { name: "旧园引导" } })
    await first
    assert.equal(switches, late ? 1 : 0)
    assert.equal(entry, null)
    assert.doesNotMatch(await h.render(), /旧园引导|返回当前园所|微信手机号一键授权/)
  }
})

test("扫码入口更新后不能按旧名单发起切园，也不清掉新入口", async t => {
  let entry = { public_code: "ab234567", captured_at: 41 }
  let switches = 0
  const roster = deferred()
  const h = createHomeHarness(t, { fetchers: {
    readPendingEntry: () => entry, clearPendingEntry: () => { entry = null },
    fetchMyKindergartens: () => roster.promise,
    resolveEntryAction: () => ({ action: "switch", kindergartenID: 8 }),
    switchKindergarten: async () => { switches++ }
  } })
  const work = h.show()
  await flush()
  entry = { public_code: "cd234567", captured_at: 42 }
  roster.resolve({ data: [] })
  await work
  assert.equal(switches, 0)
  assert.equal(entry?.public_code, "cd234567")
})

test("同园新扫码不会被旧引导的取消或手机号授权吞掉", async t => {
  for (const action of ["cancel", "bind"]) {
    let entry = { public_code: "ab234567", captured_at: 41 }
    const bind = deferred()
    let submits = 0
    const h = createHomeHarness(t, { fetchers: {
      readPendingEntry: () => entry, clearPendingEntry: () => { entry = null },
      resolveEntryAction: () => ({ action: "bind" }),
      bindParentPhone: async () => { submits++; if (action === "cancel") throw { code: 40031 }; return bind.promise }
    } })
    await h.load()
    assert.match(await h.render(), /返回当前园所/)
    const work = action === "bind" && h.api.handleGetPhoneNumber({ detail: { code: "fake" } })
    entry = { ...entry, captured_at: 42 }
    if (work) {
      bind.resolve({ data: {} })
      await work
      assert.equal(submits, 1)
    } else {
      await h.api.handleGetPhoneNumber({ detail: { code: "stale" } })
      assert.equal(submits, 0)
      await h.clickButton(0)
    }
    assert.equal(entry?.captured_at, 42)
  }
})

test("扫码绑定已成功但名单网络失败，只重试取孩子，不重复发起手机号授权", async t => {
  let entry = { public_code: "ab234567", captured_at: 41 }
  let submits = 0
  const h = createHomeHarness(t, { fetchers: {
    readPendingEntry: () => entry, clearPendingEntry: () => { entry = null },
    resolveEntryAction: () => ({ action: "bind" }),
    bindParentPhone: async () => { submits++; return { data: {} } },
    fetchStudents: async () => { throw new Error("network") }
  } })
  await h.load()
  await h.api.handleGetPhoneNumber({ detail: { code: "fake" } })
  assert.doesNotMatch(await h.render(), /返回当前园所|微信手机号一键授权/)
  await h.api.handleGetPhoneNumber({ detail: { code: "fake2" } })
  assert.equal(submits, 1)
  assert.match(await h.render(), /乐乐主动帮小朋友分餐具/)
})

test("两个不同的成员园连续扫码，第二次不复用第一次的切园结果", async t => {
  let entry = { public_code: "ab234567", captured_at: 41 }
  const first = deferred()
  const targets = []
  const h = createHomeHarness(t, { fetchers: {
    readPendingEntry: () => entry, clearPendingEntry: () => { entry = null },
    resolveEntryAction: ({ publicCode }) => ({ action: "switch", kindergartenID: publicCode === "ab234567" ? 7 : 8 }),
    switchKindergarten: async (id) => { targets.push(id); if (id === 7) await first.promise }
  } })
  const older = h.show()
  await flush()
  entry = { public_code: "cd234567", captured_at: 42 }
  const newer = h.show()
  await flush()
  assert.deepEqual(targets, [7])
  first.resolve()
  await Promise.all([older, newer])
  assert.deepEqual(targets, [7, 8])
  assert.equal(entry, null)
  assert.equal(h.toasts.filter(toast => toast.title.includes("已切换到")).length, 1)
})

test("切换中进入接送页，离开的首页不再改选或提示切换，返回继续原孩子", async t => {
  for (const step of ["confirm", "overview", "feed", "denied"]) {
    const late = deferred()
    const home = createHomeHarness(t, { fetchers: {
      switchStudent: async id => step === "confirm" ? late.promise : { data: { current_student: { id } } },
      fetchParentHomeOverview: async id => id === 8 && step === "overview" ? late.promise : { data: overviewFor(id) },
      fetchHomeFeeds: async ({ student_id }) => student_id === 8 && ["feed", "denied"].includes(step)
        ? late.promise : { data: { list: feedsFor(student_id) } }
    } })
    await home.load()
    const switching = home.api.handleSwitchStudent(STUDENTS[1])
    await flush()
    assert.equal(home.selected(), 7)
    home.hide()
    if (step === "denied") late.reject({ code: 40300 })
    else late.resolve(step === "feed" ? { data: { list: feedsFor(8) } } : { data: overviewFor(8) })
    await switching
    assert.equal(home.selected(), 7, step)
    assert.equal(homeReselectionRequired(), false)
    assert.equal(home.toasts.length, 0)
    await home.show()
    assert.match(await home.render(), /乐乐主动帮小朋友分餐具/)
    assert.doesNotMatch(await home.render(), /朵朵今天自己整理了小书包/)
  }
})

test("进入后台后不按未完成的入口核验自动切园，到前台才重新校验", async t => {
  let entry = { public_code: "ab234567", captured_at: 1 }
  const pending = deferred()
  let count = 0
  const h = createHomeHarness(t, { fetchers: {
    readPendingEntry: () => entry, clearPendingEntry: () => { entry = null },
    fetchMyKindergartens: () => pending.promise,
    resolveEntryAction: () => ({ action: "switch", kindergartenID: 8 }),
    switchKindergarten: async () => { count++ }
  } })
  const work = h.show()
  await flush()
  h.hide()
  pending.resolve({ data: [] })
  await work
  assert.equal(count, 0)
  assert.equal(entry.public_code, "ab234567")
  await h.show()
  assert.equal(count, 1)
  assert.equal(entry, null)
})
