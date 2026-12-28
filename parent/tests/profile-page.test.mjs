import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { compileScript, compileTemplate, parse } from "@vue/compiler-sfc"
import * as vue from "vue"
import { renderToString } from "@vue/server-renderer"

import { expiryHintText as baseExpiryHintText } from "../src/utils/expiry-hint.mjs"
import { relationLabel } from "../src/utils/relation.js"

const SIGNED_IN_FIXTURE = "test-session"
const vueBindings = Object.fromEntries(
  Object.entries(vue).filter(([key]) => /^[A-Za-z_$][\w$]*$/.test(key))
)

const HERE = dirname(fileURLToPath(import.meta.url))
const PAGE_FILE = join(HERE, "../src/pages/profile/index.vue")
const source = readFileSync(PAGE_FILE, "utf8")
const { descriptor } = parse(source, { filename: PAGE_FILE })
const compiledScript = compileScript(descriptor, { id: "parent-profile-page-test" })
const compiledPage = compiledScript.content
  .replace(/^import\s+[\s\S]*?\s+from\s+["'][^"']+["'];?\s*$/gm, "")
  .replace("export default", "return")
const templateSource = compileTemplate({
  source: descriptor.template.content,
  filename: PAGE_FILE,
  id: "parent-profile-page-test",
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
function deferred() {
  let resolve
  let reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const DnaPage = {
  props: ["bottomSpace", "maxWidth"],
  render() { return vue.h("main", this.$slots.default?.()) }
}
const DnaCard = {
  props: ["padded", "customClass", "variant"],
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

const USER = {
  id: 9,
  nickname: "李静",
  phone: "138****6721",
  roles: [{ role: "parent", kindergarten_id: 4, kindergarten_name: "阳光幼儿园" }]
}
const STUDENTS = [
  { id: 7, name: "乐乐", class_name: "小一班", relation: "mother", relation_label: "妈妈" },
  { id: 8, name: "朵朵", class_name: "小二班", relation: "mother", relation_label: "妈妈" }
]

function createProfileHarness(t, overrides = {}) {
  let showHandler
  let hideHandler
  let unloadHandler
  let cachedUser = overrides.cachedUser === undefined ? USER : overrides.cachedUser
  let currentSid = overrides.initialSid === undefined ? 7 : overrides.initialSid
  let session = 0
  let revision = 0
  let reselect = false
  let modules = overrides.modules ?? ["growth", "growth_report"]
  let expiresAt = overrides.expiresAt ?? null
  const calls = []
  const toasts = []
  const modals = []
  const navigations = []
  const tabCalls = []
  const previousUni = globalThis.uni
  const uniMock = {
    showToast(options) { toasts.push(options) },
    showModal(options) { modals.push(options) },
    navigateTo(options) { navigations.push(["navigate", options]) },
    switchTab(options) { navigations.push(["switchTab", options]) },
    reLaunch(options) { navigations.push(["reLaunch", options]); options?.complete?.() }
  }
  globalThis.uni = uniMock
  t.after(() => {
    if (previousUni === undefined) delete globalThis.uni
    else globalThis.uni = previousUni
  })

  const studentById = (id) => STUDENTS.find((student) => student.id === id) || STUDENTS[0]
  function select(id) {
    if (id !== currentSid) revision++
    currentSid = id
  }
  const fetchers = {
    clearAuth: () => { session++; cachedUser = null; select(null); calls.push(["clearAuth"]) },
    getSessionVersion: () => session,
    getToken: () => SIGNED_IN_FIXTURE,
    getSelectionRevision: () => revision,
    homeReselectionRequired: () => reselect,
    setHomeReselectionRequired: (required) => {
      if (required) select(null)
      if (required !== reselect) revision++
      reselect = required
      calls.push(["reselect", required])
    },
    getUser: () => cachedUser,
    setUser: (user) => { cachedUser = user; calls.push(["setUser", user]) },
    entitlementExpiresAt: () => expiresAt,
    expiryHintText: (value) => baseExpiryHintText(value, Date.parse("2026-12-05T00:00:00Z"), "请联系园所管理员续费"),
    hasModule: (code) => modules.includes(code),
    loadEntitlements: async () => {
      calls.push(["entitlements"])
      return { modules, expires_at: expiresAt }
    },
    ensureLogin: async () => { calls.push(["ensureLogin"]) },
    fetchCurrentUser: async () => {
      calls.push(["profile"])
      return { data: USER }
    },
    syncTabBar: (index) => tabCalls.push(index),
    fetchParentHomeOverview: async (requestedSid) => {
      calls.push(["overview", requestedSid])
      const student = studentById(requestedSid)
      return { data: { current_student: student, students: STUDENTS } }
    },
    switchStudent: async (studentId) => {
      calls.push(["switchStudent", studentId])
      return { data: { current_student: studentById(studentId) } }
    },
    getCurrentStudentId: () => currentSid,
    setCurrentStudentId: (id) => { select(Number(id) || null); calls.push(["setCurrentStudentId", currentSid]) },
    syncCurrentStudentFromOverview: (data) => {
      const id = Number(data?.current_student?.id) || 0
      calls.push(["syncOverview", id])
      if (id && (!currentSid || id === currentSid)) select(id)
    },
    logout: async () => { calls.push(["logout"]); return { data: {} } },
    relationLabel,
    ...overrides.fetchers
  }

  const bindings = {
    ...vueBindings,
    onShow(handler) { showHandler = handler },
    onHide(handler) { hideHandler = handler },
    onUnload(handler) { unloadHandler = handler },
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
    modals,
    navigations,
    tabCalls,
    render,
    show: () => showHandler?.(),
    hide: () => hideHandler?.(),
    unload: () => unloadHandler?.(),
    select,
    currentId: () => currentSid,
    requireSelection: () => fetchers.setHomeReselectionRequired(true),
    changeSession(user) { session++; cachedUser = user },
    load: async () => { showHandler?.(); await flush() },
    setModules: (value) => { modules = value },
    setExpiresAt: (value) => { expiresAt = value }
  }
}

test("我的页迁移到 B 的账号、孩子、服务与设置结构，且无契约累计统计整块隐藏", async (t) => {
  const harness = createProfileHarness(t)
  await harness.load()
  const html = await harness.render()

  assert.match(source, /import DnaPage from "@\/dna\/DnaPage\.vue"/)
  assert.match(source, /import DnaCard from "@\/dna\/DnaCard\.vue"/)
  assert.match(source, /import DnaButton from "@\/dna\/DnaButton\.vue"/)
  assert.match(source, /import DnaStateBlock from "@\/dna\/DnaStateBlock\.vue"/)
  assert.match(html, /我的/)
  assert.match(html, /李静/)
  assert.match(html, /138\*\*\*\*6721 · 妈妈/)
  assert.match(html, /乐乐/)
  assert.match(html, /小一班 · 阳光幼儿园/)
  assert.match(html, /我的服务/)
  assert.match(html, /幼儿信息/)
  assert.match(html, /班级信息/)
  assert.match(html, /消息通知/)
  assert.match(html, /隐私与协议/)
  assert.match(html, /关于养成星球/)
  assert.match(html, /退出登录/)
  assert.match(html, /技术支持：养成星球/)
  assert.doesNotMatch(html, /养成星球 · 家长端 v1\.0\.0/)
  assert.doesNotMatch(html, /累计数据|接送记录|成长记录|\b42\b|\b32\b/)
  assert.doesNotMatch(html, /积分|成长报告|意见反馈|排行|星星|老师已阅/)
  assert.doesNotMatch(source, /PageShell|remixicon|\$dna-[A-Za-z]/)
  assert.doesNotMatch(source, /rgba?\(|#[0-9a-f]{3,8}\b/i)
  assert.doesNotMatch(source, /box-shadow\s*:|\$gradient-brand/)
})

test("我的页提供多园入口并使用 navigateTo 进入园所列表", async (t) => {
  const harness = createProfileHarness(t)
  await harness.load()
  const html = await harness.render()

  assert.match(html, /我的园所/)
  assert.match(html, /阳光幼儿园/)
  assert.doesNotMatch(html, /version-logo/)

  harness.api.handleMenu({ key: "kindergartens", path: "/pages/kindergartens/index" })
  assert.deepEqual(harness.navigations.at(-1), [
    "navigate",
    { url: "/pages/kindergartens/index" }
  ])
})

test("打开孩子切换抽屉并选择另一个孩子后，当前孩子、本地选择与服务端同步一起更新", async (t) => {
  const harness = createProfileHarness(t)
  await harness.load()

  harness.api.openChildSheet()
  const sheetHtml = await harness.render()
  assert.match(sheetHtml, /选择孩子/)
  assert.match(sheetHtml, /朵朵/)
  assert.match(sheetHtml, /添加孩子/)
  assert.match(sheetHtml, /绑错孩子了？请联系老师线下处理/)
  assert.match(sheetHtml, /aria-pressed="true"/)

  await harness.api.handleSwitchStudent(STUDENTS[1])
  const html = await harness.render()
  assert.equal(harness.api.childSheetOpen.value, false)
  assert.equal(harness.api.currentStudent.value.id, 8)
  assert.match(html, /朵朵/)
  assert.match(html, /小二班 · 阳光幼儿园/)
  assert.ok(harness.calls.some(([name, id]) => name === "setCurrentStudentId" && id === 8))
  assert.ok(harness.calls.some(([name, id]) => name === "switchStudent" && id === 8))
  assert.ok(harness.toasts.some(toast => /已切换到 朵朵/.test(toast.title)))
})

test("切换和指定概览都确认前不写选择也不展示目标，确认后只提交一次", async (t) => {
  const check = deferred()
  const overview = deferred()
  const requested = []
  const harness = createProfileHarness(t, {
    fetchers: {
      switchStudent: () => check.promise,
      fetchParentHomeOverview: async id => {
        requested.push(id)
        return id === 7 ? { data: { current_student: STUDENTS[0], students: STUDENTS } } : overview.promise
      }
    }
  })
  await harness.load()
  const changes = () => harness.calls.filter(([name]) => name === "setCurrentStudentId")
  harness.api.openChildSheet()
  const switching = harness.api.handleSwitchStudent(STUDENTS[1])
  await flush()
  assert.deepEqual(changes(), [])
  assert.deepEqual(requested, [7])
  check.resolve({ data: { current_student: STUDENTS[1] } })
  await flush()
  assert.deepEqual(requested, [7, 8])
  assert.deepEqual(changes(), [])
  assert.equal(harness.currentId(), 7)
  assert.doesNotMatch(await harness.render(), /朵朵|小二班/)
  overview.resolve({ data: { current_student: STUDENTS[1], students: STUDENTS } })
  await switching
  assert.deepEqual(changes(), [["setCurrentStudentId", 8]])
  assert.match(await harness.render(), /朵朵/)
})

test("选择在加载后已变，过时的个人页不能打开旧孩子档案和切换抽屉", async (t) => {
  const harness = createProfileHarness(t)
  await harness.load()
  harness.select(8)
  harness.api.handleMenu({ key: "student" })
  harness.api.openChildSheet()
  assert.deepEqual(harness.navigations, [])
  assert.doesNotMatch(await harness.render(), /乐乐|小一班|选择孩子/)
})

test("刷新尚未返回时点选乙，迟到的甲账号和概览不能覆盖已确认的切换", async (t) => {
  const profile = deferred()
  let reads = 0
  const harness = createProfileHarness(t, {
    fetchers: { fetchCurrentUser: async () => ++reads === 2 ? profile.promise : { data: USER } }
  })
  await harness.load()
  await harness.load()
  await harness.api.handleSwitchStudent(STUDENTS[1])
  profile.resolve({ data: { ...USER, nickname: "旧账号" } })
  await flush()
  assert.equal(harness.currentId(), 8)
  assert.match(await harness.render(), /朵朵/)
  assert.doesNotMatch(await harness.render(), /乐乐|小一班|旧账号/)
})

test("切换过程中离页并在首页改选后，迟到的切换确认不再取概览、发提示或写选择", async (t) => {
  const switched = deferred()
  const harness = createProfileHarness(t, { fetchers: { switchStudent: () => switched.promise } })
  await harness.load()
  const pending = harness.api.handleSwitchStudent(STUDENTS[1])
  await flush()
  harness.hide()
  harness.select(9)
  switched.resolve({ data: { current_student: STUDENTS[1] } })
  await pending
  assert.equal(harness.currentId(), 9)
  assert.equal(harness.calls.filter(([name]) => name === "overview").length, 1)
  assert.deepEqual(harness.toasts, [])
})

for (const failure of ["切换返回其他孩子", "概览返回其他孩子", "切换网络失败"]) {
  test(`${failure}时保留原选择，整个过程无预写及回滚`, async (t) => {
    const harness = createProfileHarness(t, {
      fetchers: {
        switchStudent: async () => {
          if (failure === "切换网络失败") throw new Error("network")
          return { data: { current_student: failure === "切换返回其他孩子" ? STUDENTS[0] : STUDENTS[1] } }
        },
        fetchParentHomeOverview: async () => ({ data: { current_student: STUDENTS[0], students: STUDENTS } })
      }
    })
    await harness.load()
    await harness.api.handleSwitchStudent(STUDENTS[1])
    assert.equal(harness.currentId(), 7)
    assert.equal(harness.calls.some(([name]) => name === "setCurrentStudentId"), false)
    assert.match(await harness.render(), /乐乐/)
    assert.deepEqual(harness.toasts.map(item => item.title), ["切换孩子失败，请重试"])
  })
}

test("账号请求失败时保留缓存身份，孩子信息仍可加载", async (t) => {
  t.mock.method(console, "warn", () => {})
  const cached = { ...USER, nickname: "缓存家长", phone: "139****0000" }
  const harness = createProfileHarness(t, {
    cachedUser: cached,
    fetchers: {
      fetchCurrentUser: async () => { throw new Error("network") }
    }
  })
  await harness.load()
  const html = await harness.render()

  assert.match(html, /缓存家长/)
  assert.match(html, /139\*\*\*\*0000 · 妈妈/)
  assert.match(html, /乐乐/)
  assert.doesNotMatch(html, /账号信息加载失败/)
  assert.equal(harness.calls.some(([name]) => name === "setUser"), false)
})

test("每次 onShow 都刷新账号与孩子，并同步当前 tab", async (t) => {
  const harness = createProfileHarness(t)
  await harness.load()
  await harness.load()

  assert.equal(harness.calls.filter(([name]) => name === "profile").length, 2)
  assert.equal(harness.calls.filter(([name]) => name === "overview").length, 2)
  assert.deepEqual(harness.tabCalls, [3, 3])
})

test("个人页概览先到，切回首页重选后迟到的账号和旧概览均不写回", async (t) => {
  const profile = deferred()
  const harness = createProfileHarness(t, {
    initialSid: 8,
    fetchers: { fetchCurrentUser: () => profile.promise }
  })
  await harness.load()
  assert.ok(harness.calls.some(([name, id]) => name === "overview" && id === 8))
  harness.hide()
  harness.select(7)
  profile.resolve({ data: { ...USER, nickname: "旧账号" } })
  await flush()

  assert.equal(harness.currentId(), 7)
  assert.deepEqual(harness.calls.filter(([name]) => ["setUser", "syncOverview", "setCurrentStudentId"].includes(name)), [])
  assert.doesNotMatch(await harness.render(), /朵朵|小二班|旧账号/)
})

test("换会话并切回个人页时立即撤下旧账号、孩子、班级与抽屉，刷新失败也不恢复旧资料", async (t) => {
  t.mock.method(console, "warn", () => {})
  const pending = deferred()
  let reads = 0
  const harness = createProfileHarness(t, {
    fetchers: {
      fetchCurrentUser: async () => {
        if (reads) throw new Error("network")
        return { data: USER }
      },
      fetchParentHomeOverview: async () => ++reads === 1
        ? { data: { current_student: STUDENTS[0], students: STUDENTS } }
        : pending.promise
    }
  })
  await harness.load()
  harness.api.openChildSheet()
  harness.hide()
  harness.changeSession({ id: 10, nickname: "新账号" })
  harness.select(8)
  harness.show()
  const loading = await harness.render()
  assert.doesNotMatch(loading, /李静|妈妈|小一班|乐乐|选择孩子|阳光幼儿园/)
  assert.match(loading, /新账号/)
  await flush()
  pending.reject(new Error("network"))
  await flush()
  const failed = await harness.render()
  assert.match(failed, /孩子信息加载失败/)
  assert.doesNotMatch(failed, /李静|小一班|乐乐|显示上次孩子/)
})

test("同页刷新时选择已从甲到乙再到甲，旧账号和旧名单均失效", async (t) => {
  const profile = deferred()
  let reads = 0
  const harness = createProfileHarness(t, {
    fetchers: { fetchCurrentUser: async () => ++reads === 2 ? profile.promise : { data: USER } }
  })
  await harness.load()
  await harness.load()
  harness.select(8)
  harness.select(7)
  profile.resolve({ data: { ...USER, nickname: "旧账号" } })
  await flush()

  assert.equal(harness.calls.filter(([name]) => name === "setUser").length, 1)
  assert.doesNotMatch(await harness.render(), /旧账号|乐乐|小一班/)
  await harness.load()
  assert.match(await harness.render(), /乐乐/)
})

test("登录检查未结束时已换会话，旧检查返回后不继续请求或写入账号", async (t) => {
  const login = deferred()
  const harness = createProfileHarness(t, { fetchers: { ensureLogin: () => login.promise } })
  await harness.load()
  harness.changeSession({ id: 10, nickname: "新账号" })
  login.resolve(true)
  await flush()
  assert.equal(harness.calls.some(([name]) => ["profile", "overview", "setUser"].includes(name)), false)
  assert.doesNotMatch(await harness.render(), /乐乐|李静/)
})

test("本次静默登录建立有效会话后，首次无选择仍可从概览确定当前孩子", async (t) => {
  const login = deferred()
  const harness = createProfileHarness(t, {
    cachedUser: null,
    initialSid: null,
    fetchers: { ensureLogin: () => login.promise }
  })
  await harness.load()
  harness.changeSession(USER)
  login.resolve({ token: SIGNED_IN_FIXTURE })
  await flush()
  assert.equal(harness.currentId(), 7)
  assert.match(await harness.render(), /乐乐/)
  assert.ok(harness.calls.some(([name, id]) => name === "overview" && id === undefined))
})

test("菜单继续按功能授权过滤，未授权项不渲染", async (t) => {
  const harness = createProfileHarness(t, { modules: [] })
  harness.api.menuGroups[0].items[0].module = "growth_report"
  await harness.load()
  const html = await harness.render()

  assert.doesNotMatch(html, /幼儿信息/)
  assert.match(html, /班级信息/)
  assert.match(html, /消息/)
})

test("到期前恰好 30 天显示续费提示，超过窗口后整条隐藏", async (t) => {
  const harness = createProfileHarness(t, { expiresAt: "2027-01-04T00:00:00Z" })
  await harness.load()
  assert.match(await harness.render(), /套餐将于 2027-01-04 到期，请联系园所管理员续费/)

  harness.setExpiresAt("2027-01-05T00:00:00Z")
  await harness.load()
  assert.doesNotMatch(await harness.render(), /套餐将于/)
})

test("关于抽屉展示版本、主体、邮箱与三份政策，并可进入对应政策页", async (t) => {
  const harness = createProfileHarness(t)
  await harness.load()

  harness.api.openAbout()
  const html = await harness.render()
  assert.match(html, /关于养成星球/)
  assert.match(html, /养成星球 · 家长端/)
  assert.match(html, /v1\.0\.0/)
  assert.match(html, /湘潭市岳塘区稚序软件开发工作室/)
  assert.match(html, /contact@nurtureplanet\.cn/)
  assert.match(html, /隐私政策/)
  assert.match(html, /用户协议/)
  assert.match(html, /儿童个人信息保护规则/)

  harness.api.goPolicy("minor")
  assert.deepEqual(harness.navigations.at(-1), [
    "navigate",
    { url: "/pages/auth/policy?doc=minor" }
  ])
  harness.api.closeAbout()
  assert.equal(harness.api.aboutSheetOpen.value, false)
})

test("退出登录需要确认，确认后同步服务端并清本地会话回登录页", async (t) => {
  const harness = createProfileHarness(t)
  await harness.load()

  const cancelled = harness.api.handleLogout()
  assert.equal(harness.modals[0].title, "退出登录")
  harness.modals[0].success({ confirm: false })
  await cancelled
  assert.equal(harness.calls.some(([name]) => name === "logout"), false)
  assert.equal(harness.calls.some(([name]) => name === "clearAuth"), false)
  assert.equal(harness.navigations.length, 0)

  const confirmed = harness.api.handleLogout()
  harness.modals[1].success({ confirm: true })
  await confirmed
  assert.ok(harness.calls.some(([name]) => name === "logout"))
  assert.ok(harness.calls.some(([name]) => name === "clearAuth"))
  const navigation = harness.navigations.at(-1)
  assert.equal(navigation[0], "reLaunch")
  assert.equal(navigation[1].url, "/pages/auth/login")
  assert.equal(typeof navigation[1].complete, "function")
  assert.equal(harness.api.loggingOut.value, false)
})

test("退出请求在换会话后才结束，不清除新登录或带走新页面", async (t) => {
  t.mock.method(console, "warn", () => {})
  const logout = deferred()
  const harness = createProfileHarness(t, { fetchers: { logout: () => logout.promise } })
  await harness.load()
  const pending = harness.api.handleLogout()
  harness.modals[0].success({ confirm: true })
  await flush()
  harness.hide()
  harness.changeSession({ id: 10, nickname: "新账号" })
  harness.select(8)
  logout.reject({ code: "SESSION_CHANGED" })
  await pending
  assert.equal(harness.currentId(), 8)
  assert.equal(harness.calls.some(([name]) => name === "clearAuth"), false)
  assert.deepEqual(harness.navigations, [])
})

test("退出接口失败仍清除本地登录，并明确提示重新登录", async (t) => {
  t.mock.method(console, "warn", () => {})
  t.mock.method(globalThis, "setTimeout", (handler) => { handler(); return 1 })
  const harness = createProfileHarness(t, {
    fetchers: { logout: async () => { throw new Error("network") } }
  })
  await harness.load()

  const pending = harness.api.handleLogout()
  harness.modals[0].success({ confirm: true })
  await pending

  assert.ok(harness.calls.some(([name]) => name === "clearAuth"))
  assert.equal(harness.navigations.at(-1)[0], "reLaunch")
  assert.equal(harness.navigations.at(-1)[1].url, "/pages/auth/login")
  assert.ok(harness.toasts.some(toast => /已清除本地登录，请重新登录/.test(toast.title)))
})

test("无缓存首帧显示静态加载态，不提前渲染家长兜底身份", async (t) => {
  const profilePending = deferred()
  const overviewPending = deferred()
  const harness = createProfileHarness(t, {
    cachedUser: null,
    fetchers: {
      fetchCurrentUser: () => profilePending.promise,
      fetchParentHomeOverview: () => overviewPending.promise
    }
  })
  harness.show()
  const html = await harness.render()

  assert.match(html, /dna-state is-loading/)
  assert.match(html, /正在加载账号信息/)
  assert.doesNotMatch(html, /李静|微信用户/)

  profilePending.resolve({ data: USER })
  overviewPending.resolve({ data: { current_student: STUDENTS[0], students: STUDENTS } })
  await flush()
})

test("无缓存且请求失败显示错误态，重试成功后恢复账号与孩子", async (t) => {
  t.mock.method(console, "warn", () => {})
  let attempts = 0
  const harness = createProfileHarness(t, {
    cachedUser: null,
    fetchers: {
      fetchCurrentUser: async () => {
        attempts += 1
        if (attempts === 1) throw new Error("network")
        return { data: USER }
      },
      fetchParentHomeOverview: async () => {
        if (attempts === 1) throw new Error("network")
        return { data: { current_student: STUDENTS[0], students: STUDENTS } }
      }
    }
  })
  await harness.load()
  const failedHtml = await harness.render()
  assert.match(failedHtml, /dna-state is-error/)
  assert.match(failedHtml, /账号信息加载失败/)
  assert.match(failedHtml, /网络开小差了，请稍后重试/)

  await harness.api.handleRetry()
  const recoveredHtml = await harness.render()
  assert.match(recoveredHtml, /李静/)
  assert.match(recoveredHtml, /乐乐/)
  assert.equal(attempts, 2)
})

test("接口成功但没有账号时显示空态与重新登录入口", async (t) => {
  const harness = createProfileHarness(t, {
    cachedUser: null,
    fetchers: { fetchCurrentUser: async () => ({ data: null }) }
  })
  await harness.load()
  const html = await harness.render()

  assert.match(html, /dna-state is-empty/)
  assert.match(html, /还没有读取到家长信息/)
  assert.match(html, /重新登录/)
  assert.doesNotMatch(html, /李静|微信用户/)
})

test("零绑定孩子显示空态与绑定入口，不误报孩子信息加载失败", async (t) => {
  t.mock.method(console, "warn", () => {})
  const harness = createProfileHarness(t, {
    initialSid: null,
    fetchers: {
      fetchParentHomeOverview: async () => {
        throw Object.assign(new Error("未绑定孩子信息"), { code: 40300 })
      }
    }
  })
  await harness.load()
  const html = await harness.render()

  assert.match(html, /还没有绑定孩子/)
  assert.match(html, /绑定孩子/)
  assert.doesNotMatch(html, /孩子信息加载失败/)
})

test("指定孩子在刷新时被拒绝，立即撤下旧名单回首页重选，不等账号返回", async (t) => {
  const profile = deferred()
  let reads = 0
  const harness = createProfileHarness(t, {
    fetchers: {
      fetchCurrentUser: async () => reads ? profile.promise : { data: USER },
      fetchParentHomeOverview: async () => {
        if (++reads > 1) throw { code: 40300 }
        return { data: { current_student: STUDENTS[0], students: STUDENTS } }
      }
    }
  })
  await harness.load()
  harness.api.openChildSheet()
  await harness.load()
  assert.equal(harness.currentId(), null)
  assert.ok(harness.calls.some(([name, required]) => name === "reselect" && required))
  assert.deepEqual(harness.navigations, [["reLaunch", { url: "/pages/index/index" }]])
  assert.doesNotMatch(await harness.render(), /乐乐|小一班|朵朵|还没有绑定孩子/)
  profile.resolve({ data: { ...USER, nickname: "旧账号" } })
  await flush()
  assert.equal(harness.calls.filter(([name]) => name === "setUser").length, 1)
})

for (const rejectedAt of ["切换接口", "指定概览"]) {
  test(`主动点选在${rejectedAt}被明确拒绝，不写入目标孩子并回首页重选`, async (t) => {
    const harness = createProfileHarness(t, {
      fetchers: {
        switchStudent: async () => {
          if (rejectedAt === "切换接口") throw { code: 40300 }
          return { data: { current_student: STUDENTS[1] } }
        },
        fetchParentHomeOverview: async id => {
          if (id === 8) throw { code: 40300 }
          return { data: { current_student: STUDENTS[0], students: STUDENTS } }
        }
      }
    })
    await harness.load()
    await harness.api.handleSwitchStudent(STUDENTS[1])
    assert.equal(harness.currentId(), null)
    assert.equal(harness.calls.some(([name]) => name === "setCurrentStudentId"), false)
    assert.deepEqual(harness.navigations, [["reLaunch", { url: "/pages/index/index" }]])
    assert.deepEqual(harness.toasts, [])
    assert.doesNotMatch(await harness.render(), /乐乐|朵朵|绑定孩子/)
  })
}

test("请求层已接管重选时立即撤下旧资料，不重复跳转也不重写账号", async (t) => {
  const profile = deferred()
  const overview = deferred()
  let reads = 0
  const harness = createProfileHarness(t, {
    fetchers: {
      fetchCurrentUser: async () => reads ? profile.promise : { data: USER },
      fetchParentHomeOverview: async () => ++reads === 1
        ? { data: { current_student: STUDENTS[0], students: STUDENTS } }
        : overview.promise
    }
  })
  await harness.load()
  await harness.load()
  harness.requireSelection()
  overview.reject({ code: "STUDENT_SELECTION_REQUIRED" })
  await flush()
  assert.doesNotMatch(await harness.render(), /乐乐|小一班|还没有绑定孩子/)
  assert.deepEqual(harness.navigations, [])
  profile.resolve({ data: USER })
  await flush()
  assert.equal(harness.calls.filter(([name]) => name === "setUser").length, 1)
})

test("已有选择收到首孩回退时不采纳，重选期间重进个人页也不发默认概览", async (t) => {
  const requests = []
  const profile = deferred()
  const harness = createProfileHarness(t, {
    initialSid: 8,
    fetchers: {
      fetchCurrentUser: () => profile.promise,
      fetchParentHomeOverview: async id => {
        requests.push(id)
        return { data: { current_student: STUDENTS[0], students: STUDENTS } }
      }
    }
  })
  await harness.load()
  assert.equal(harness.currentId(), null)
  assert.doesNotMatch(await harness.render(), /小一班|乐乐|还没有绑定孩子/)
  assert.equal(harness.navigations.at(-1)?.[1].url, "/pages/index/index")
  profile.resolve({ data: USER })
  await harness.load()
  assert.deepEqual(requests, [8])
  assert.equal(harness.calls.some(([name]) => name === "syncOverview" || name === "setUser"), false)
})

test("切换中账号接口触发隐私门禁时不提交已成功的概览，不覆盖请求层跳转", async (t) => {
  let reads = 0
  const harness = createProfileHarness(t, {
    fetchers: {
      fetchCurrentUser: async () => {
        if (++reads > 1) throw { code: 40301, statusCode: 403 }
        return { data: USER }
      }
    }
  })
  await harness.load()
  await harness.api.handleSwitchStudent(STUDENTS[1])
  assert.equal(harness.currentId(), 7)
  assert.doesNotMatch(await harness.render(), /乐乐|朵朵|小一班|小二班/)
  assert.deepEqual(harness.toasts, [])
  assert.deepEqual(harness.navigations, [])
})

test("重试后卸载页面，迟到的拒绝不能清除新选择、跳转或弹重试提示", async (t) => {
  t.mock.method(console, "warn", () => {})
  const overview = deferred()
  let reads = 0
  const harness = createProfileHarness(t, {
    fetchers: {
      fetchParentHomeOverview: async () => {
        if (++reads === 1) throw new Error("network")
        return overview.promise
      }
    }
  })
  await harness.load()
  const retry = harness.api.handleRetry()
  await flush()
  harness.unload()
  harness.select(8)
  overview.reject({ code: 40300 })
  await retry
  assert.equal(harness.currentId(), 8)
  assert.deepEqual(harness.navigations, [])
  assert.deepEqual(harness.toasts, [])
})

test("孩子刷新失败时保留上次孩子，并明确标注数据可能过期", async (t) => {
  t.mock.method(console, "warn", () => {})
  let attempts = 0
  const harness = createProfileHarness(t, {
    fetchers: {
      fetchParentHomeOverview: async () => {
        attempts += 1
        if (attempts > 1) throw new Error("network")
        return { data: { current_student: STUDENTS[0], students: STUDENTS } }
      }
    }
  })
  await harness.load()
  await harness.load()
  const html = await harness.render()

  assert.match(html, /乐乐/)
  assert.match(html, /孩子信息加载失败 · 显示上次孩子/)
})
