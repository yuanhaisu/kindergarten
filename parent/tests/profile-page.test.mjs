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
  let cachedUser = overrides.cachedUser === undefined ? USER : overrides.cachedUser
  let currentSid = overrides.initialSid ?? 7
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
  const fetchers = {
    clearAuth: () => { cachedUser = null; currentSid = null; calls.push(["clearAuth"]) },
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
      const student = studentById(currentSid)
      return { data: { current_student: student, students: STUDENTS } }
    },
    switchStudent: async (studentId) => {
      calls.push(["switchStudent", studentId])
      return { data: { current_student: studentById(studentId) } }
    },
    getCurrentStudentId: () => currentSid,
    setCurrentStudentId: (id) => { currentSid = Number(id) || null; calls.push(["setCurrentStudentId", currentSid]) },
    syncCurrentStudentFromOverview: (data) => {
      const id = Number(data?.current_student?.id) || 0
      if (id) currentSid = id
    },
    logout: async () => { calls.push(["logout"]); return { data: {} } },
    relationLabel,
    ...overrides.fetchers
  }

  const bindings = {
    ...vueBindings,
    onShow(handler) { showHandler = handler },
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
