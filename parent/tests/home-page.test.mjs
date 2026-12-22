import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { compileScript, compileTemplate, parse } from "@vue/compiler-sfc"
import * as vue from "vue"
import { renderToString } from "@vue/server-renderer"

import * as time from "../src/utils/time.js"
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
  let pullHandler
  let loadHandler
  let currentSid = overrides.initialSid ?? 7
  let cachedUser = overrides.cachedUser === undefined
    ? { id: 9, nickname: "李静", roles: [{ role: "parent", kindergarten_id: 4 }] }
    : overrides.cachedUser
  const calls = []
  const toasts = []
  const navigations = []
  const previousUni = globalThis.uni
  globalThis.uni = {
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
    onPullDownRefresh(handler) { pullHandler = handler },
    onLoad(handler) { loadHandler = handler },
    PageShell,
    DnaPage,
    DnaCard,
    DnaButton,
    DnaStateBlock,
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
    show: () => showHandler?.(),
    pull: () => pullHandler?.(),
    load: async (options) => { loadHandler?.(options); await showHandler?.(); await flush() },
    setStudentId: (value) => { currentSid = value },
    setUser: (value) => { cachedUser = value }
  }
}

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

test("首页 40300 遇到非空孩子列表或异常时只显示通用错误", async (t) => {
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

test("多孩切换被后端静默回退时恢复旧孩子与旧动态，不保留选中 A 内容 B", async (t) => {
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
  assert.ok(harness.calls.some(([name, id]) => name === "setCurrentStudentId" && id === 8))
  assert.ok(harness.calls.some(([name, id]) => name === "setCurrentStudentId" && id === 7))
  assert.ok(harness.toasts.some((toast) => /切换孩子失败，请重试/.test(toast.title)))
})

test("多孩切换的新动态请求失败时回滚本地选择并重新加载旧孩子", async (t) => {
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
