import { site } from "../../website/content/site.ts"
import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { compileScript, compileTemplate, parse } from "@vue/compiler-sfc"
import * as vue from "vue"
import { renderToString } from "@vue/server-renderer"

import { toConsentError } from "../src/utils/authErrors.mjs"
import { hasParentRole } from "../src/utils/onboarding.mjs"
import { parentPageSession } from "./dedicated-fixture.mjs"

const vueBindings = Object.fromEntries(
  Object.entries(vue).filter(([key]) => /^[A-Za-z_$][\w$]*$/.test(key))
)

const HERE = dirname(fileURLToPath(import.meta.url))
const PAGE_FILE = join(HERE, "../src/pages/auth/consent.vue")
const HTTP_FILE = join(HERE, "../src/api/http.js")
const source = readFileSync(PAGE_FILE, "utf8")
const compiledHttp = readFileSync(HTTP_FILE, "utf8")
  .replace(/^import\s+[\s\S]*?\s+from\s+["'][^"']+["'];?\s*$/gm, "")
  .replace(/^export /gm, "")
const { descriptor } = parse(source, { filename: PAGE_FILE })
const compiledScript = compileScript(descriptor, { id: "parent-consent-page-test" })
const compiledPage = compiledScript.content
  .replace(/^import\s+[\s\S]*?\s+from\s+["'][^"']+["'];?\s*$/gm, "")
  .replace("export default", "return")
const templateSource = compileTemplate({
  source: descriptor.template.content,
  filename: PAGE_FILE,
  id: "parent-consent-page-test",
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
function captureTimers(t) {
  const timers = []
  const cleared = []
  t.mock.method(globalThis, "setTimeout", (handler, delay) => {
    timers.push({ handler, delay })
    return timers.length
  })
  t.mock.method(globalThis, "clearTimeout", (id) => { cleared.push(id) })
  return { timers, cleared }
}

function createRequestLayer(uni, auth) {
  const bindings = {
    config: { baseURL: "https://api.example" },
    uni,
    getCurrentPages() { return [] },
    clearAuth: auth.clearAuth,
    clearScopedCaches() {},
    getRefreshToken: auth.getRefreshToken,
    getToken: auth.getToken,
    getSessionVersion: () => 0,
    setRefreshToken() {},
    setToken() {},
    setUser() {},
    rememberPendingRoute: auth.rememberPendingRoute
  }
  const factory = new Function(...Object.keys(bindings), `${compiledHttp}\nreturn { requestWithAuth }`)
  return factory(...Object.values(bindings))
}

const DnaPage = {
  props: ["padded", "safeBottom", "bottomSpace", "maxWidth", "flushTop", "showRule"],
  render() { return vue.h("main", { "data-dna-page": "" }, this.$slots.default?.()) }
}
const DnaCard = {
  props: ["variant", "padded", "customClass"],
  render() {
    return vue.h("section", { "data-dna-card": "", class: this.customClass }, this.$slots.default?.())
  }
}
const DnaButton = {
  props: ["type", "size", "block", "disabled", "pill"],
  emits: ["click"],
  render() {
    return vue.h("button", {
      "data-dna-button": "",
      disabled: this.disabled,
      "aria-busy": this.$attrs["aria-busy"]
    }, this.$slots.default?.())
  }
}

const PARENT_USER = { roles: [{ role: "parent", kindergarten_id: 4 }] }
const STATUS = { data: { policy_version: site.policyVersion, consented: false } }

function createConsentHarness(t, overrides = {}) {
  let loadHandler
  let unloadHandler
  let user = overrides.user === undefined ? PARENT_USER : overrides.user
  const calls = []
  const requests = []
  const toasts = []
  const titles = []
  const navigations = []
  const storage = new Map(Object.entries(overrides.storage || {}))
  const previousUni = globalThis.uni

  globalThis.uni = {
    showToast(options) { toasts.push(options) },
    setNavigationBarTitle(options) { titles.push(options) },
    navigateTo(options) { navigations.push(["navigateTo", options]) },
    switchTab(options) { navigations.push(["switchTab", options]) },
    reLaunch(options) {
      navigations.push(["reLaunch", options])
      return overrides.reLaunch?.(options)
    },
    navigateBack(options) { navigations.push(["navigateBack", options]) },
    request(options) {
      requests.push(options)
      if (overrides.request) return overrides.request(options)
      options.success?.({ statusCode: 200, data: { code: 0, data: {} } })
    },
    getStorageSync(key) { return storage.get(key) || "" },
    setStorageSync(key, value) { storage.set(key, value) },
    removeStorageSync(key) { storage.delete(key) }
  }
  t.after(() => {
    if (previousUni === undefined) delete globalThis.uni
    else globalThis.uni = previousUni
  })

  const getConsentStatus = async () => {
    calls.push(["getConsentStatus"])
    if (overrides.getConsentStatus) return overrides.getConsentStatus()
    return STATUS
  }
  let requestWithAuth = null
  const recordConsent = async (version) => {
    calls.push(["recordConsent", version])
    if (overrides.recordConsent) return overrides.recordConsent(version)
    if (requestWithAuth) {
      return requestWithAuth({
        url: "/common/consent",
        method: "POST",
        data: { policy_version: version },
        silent: true
      })
    }
    return { data: { consented: true } }
  }
  const logout = async () => {
    calls.push(["logout"])
    if (overrides.logout) return overrides.logout()
    return { data: { ok: true } }
  }
  const getUser = () => user
  const clearAuth = () => {
    calls.push(["clearAuth"])
    overrides.parentSession?.clear?.()
    for (const key of ["parent_token", "parent_refresh_token", "parent_user", "current_student_id"]) {
      storage.delete(key)
    }
  }
  const takePendingRoute = () => {
    calls.push(["takePendingRoute"])
    const value = storage.get("pending_route") || ""
    storage.delete("pending_route")
    return value
  }
  const resumePendingRoute = () => {
    calls.push(["resumePendingRoute"])
    const value = takePendingRoute()
    if (!value) return false
    const pathname = value.split("?")[0]
    if (["/pages/index/index", "/pages/growth/index", "/pages/pickup/index", "/pages/profile/index"].includes(pathname)) {
      uni.switchTab({ url: pathname })
    } else {
      uni.reLaunch({ url: value })
    }
    return true
  }

  if (overrides.useRequestLayer) {
    requestWithAuth = createRequestLayer(globalThis.uni, {
      clearAuth,
      getRefreshToken: () => storage.get("parent_refresh_token") || "",
      getToken: () => storage.get("parent_token") || "",
      rememberPendingRoute(value) { storage.set("pending_route", value) }
    }).requestWithAuth
  }

  const bindings = {
    ...vueBindings,
    parentSession: overrides.parentSession || null,
    onLoad(handler) { loadHandler = handler },
    onUnload(handler) { unloadHandler = handler },
    site,
    DnaPage,
    DnaCard,
    DnaButton,
    getConsentStatus,
    recordConsent,
    logout,
    getUser,
    clearAuth,
    takePendingRoute,
    resumePendingRoute,
    hasParentRole,
    toConsentError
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
    requests,
    toasts,
    titles,
    navigations,
    storage,
    render,
    load: async () => { await loadHandler?.() },
    unload: () => unloadHandler?.(),
    setUser(value) { user = value }
  }
}

function checkAll(harness) {
  for (let index = 0; index < 3; index += 1) harness.api.toggleCheck(index)
}

test("拒绝同意后退出结果迟到不能清掉新登录身份或新入口", async (t) => {
  const parentSession = { version: 1 }
  const harness = createConsentHarness(t, {
    parentSession, logout: async () => { parentSession.version++ }
  })
  await harness.load()
  await harness.api.confirmDecline()
  assert.equal(harness.calls.some(([method]) => method === "clearAuth" || method === "takePendingRoute"), false)
  assert.deepEqual(harness.navigations, [])
})

test("专属拒绝同意后即使跳转失败也已退出，只可恢复登录门禁", async t => {
  const parentSession = parentPageSession()
  const h = createConsentHarness(t, {
    parentSession, reLaunch: () => Promise.reject(new Error("reLaunch:fail synthetic"))
  })
  await h.api.confirmDecline()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(parentSession.token, "")
  assert.equal(parentSession.retryAuthRedirect(uni), true)
  assert.deepEqual(h.navigations.map(([, target]) => target.url), Array(2).fill("/pages/auth/login"))
  assert.equal(h.calls.filter(([name]) => name === "logout").length, 1)
})

test("专属用户同意后先回本园身份及名单门禁，不直接回跳深链", async (t) => {
  const harness = createConsentHarness(t, {
    parentSession: {},
    getConsentStatus: async () => ({ data: { policy_version: site.policyVersion, consented: true } })
  })
  await harness.load()
  assert.equal(harness.navigations.length, 1)
  const [[method, target]] = harness.navigations
  assert.equal(method, "reLaunch")
  assert.equal(target.url, "/pages/auth/login")
  assert.equal(typeof target.fail, "function")
  assert.equal(harness.calls.some(([method]) => method === "takePendingRoute"), false)
})

test("默认帧迁移到 B：骨色画布、衬线标题、三份独立约定与禁用 CTA", async (t) => {
  const harness = createConsentHarness(t)
  await harness.load()
  const html = await harness.render()

  assert.deepEqual(harness.api.checks.value, [false, false, false])
  assert.equal(harness.api.missingCount.value, 3)
  assert.equal(harness.api.canSubmit.value, false)
  assert.match(source, /import DnaPage from "@\/dna\/DnaPage\.vue"/)
  assert.match(source, /import DnaCard from "@\/dna\/DnaCard\.vue"/)
  assert.match(source, /import DnaButton from "@\/dna\/DnaButton\.vue"/)
  assert.match(html, /data-dna-page/)
  assert.match(html, /data-dna-card/)
  assert.match(html, /data-dna-button/)
  assert.match(html, /开始之前/)
  assert.match(html, /哪些授权可以撤回、该联系谁/)
  assert.match(html, /隐私政策/)
  assert.match(html, /未成年人个人信息保护规则/)
  assert.match(html, /用户协议/)
  assert.match(html, /还需勾选 3 份约定/)
  assert.match(html, /同意并继续/)
  assert.match(html, /暂不同意/)
  assert.match(html, /三份文档均可随时查看；如需撤回授权，请联系班主任。/)
  assert.match(html, /role="checkbox"/)
  assert.match(html, /aria-checked="false"/)
  assert.match(source, /icon-check\.svg/)
  assert.deepEqual(harness.titles, [{ title: "隐私与协议" }])
  assert.doesNotMatch(source, /page-bar|goBack|icon-chevron-left/)
  assert.doesNotMatch(source, /showModal|sms|password|defaultConsent|default_consent/i)
  assert.doesNotMatch(source, /PageShell|remixicon|\$gradient-brand|box-shadow\s*:/)
  assert.doesNotMatch(source, /<svg\b|rgba?\(|#[0-9a-f]{3,8}\b/i)
})

test("复选框与查看入口均有至少 44px 命中区域", () => {
  for (const selector of ["row-toggle", "row-view"]) {
    const rule = source.match(new RegExp(`\\.${selector}\\s*\\{([^}]*)\\}`, "s"))?.[1]
    assert.ok(rule, `missing ${selector} rule`)
    assert.match(rule, /min-height:\s*88rpx/)
  }
})

test("2/3 与 3/3 状态实时更新门禁文案和 CTA", async (t) => {
  const harness = createConsentHarness(t)
  await harness.load()

  harness.api.toggleCheck(0)
  harness.api.toggleCheck(2)
  assert.equal(harness.api.missingCount.value, 1)
  assert.equal(harness.api.canSubmit.value, false)
  assert.match(await harness.render(), /还需勾选 1 份约定/)

  harness.api.toggleCheck(1)
  assert.equal(harness.api.missingCount.value, 0)
  assert.equal(harness.api.canSubmit.value, true)
  const html = await harness.render()
  assert.match(html, /三份约定均已勾选/)
  assert.doesNotMatch(html, /data-dna-button="[^"]*"[^>]*disabled/)
})

test("三份查看链接使用生产 type 路由且不切换复选框", async (t) => {
  const harness = createConsentHarness(t)
  await harness.load()
  harness.api.toggleCheck(0)

  for (const key of ["privacy", "minor", "terms"]) harness.api.openPolicy(key)

  assert.deepEqual(harness.navigations, [
    ["navigateTo", { url: "/pages/auth/policy?type=privacy" }],
    ["navigateTo", { url: "/pages/auth/policy?type=minor" }],
    ["navigateTo", { url: "/pages/auth/policy?type=terms" }]
  ])
  assert.deepEqual(harness.api.checks.value, [true, false, false])
  assert.doesNotMatch(source, /policy\?doc=|\bfrom=consent\b/)
})

test("未全选与缺失版本都不会提交同意", async (t) => {
  const harness = createConsentHarness(t, {
    getConsentStatus: async () => ({ data: { policy_version: "", consented: false } })
  })
  await harness.load()
  await harness.api.submit()
  assert.equal(harness.calls.some(([name]) => name === "recordConsent"), false)
  assert.match(harness.api.error.value, /政策版本缺失/)

  harness.api.status.value.policy_version = "v2"
  harness.api.error.value = ""
  await harness.api.submit()
  assert.equal(harness.calls.some(([name]) => name === "recordConsent"), false)
})

test("提交单飞、使用 GET 版本、900ms 成功态后离开", async (t) => {
  const pending = deferred()
  const harness = createConsentHarness(t, {
    getConsentStatus: async () => ({ data: { policy_version: site.policyVersion, consented: false } }),
    recordConsent: () => pending.promise,
    storage: { pending_route: "/pages/growth/detail?id=42" }
  })
  await harness.load()
  checkAll(harness)
  const { timers } = captureTimers(t)

  const first = harness.api.submit()
  const second = harness.api.submit()
  await flush()
  assert.deepEqual(harness.calls.filter(([name]) => name === "recordConsent"), [["recordConsent", site.policyVersion]])
  assert.equal(harness.api.submitting.value, true)

  pending.resolve({ data: { consented: true } })
  await Promise.all([first, second])
  assert.equal(harness.api.submitting.value, false)
  assert.equal(harness.api.succeeded.value, true)
  assert.match(await harness.render(), /已记录你的同意，正在继续…/)
  assert.equal(timers.length, 1)
  assert.equal(timers[0].delay, 900)
  assert.equal(harness.navigations.length, 0)

  timers[0].handler()
  assert.deepEqual(harness.navigations.at(-1), ["reLaunch", { url: "/pages/growth/detail?id=42" }])
  assert.equal(harness.storage.has("pending_route"), false)
})

test("家长无待回跳时 switchTab 首页；非家长丢弃待回跳并 switchTab 首页", async (t) => {
  const parent = createConsentHarness(t)
  await parent.load()
  parent.api.leave()
  assert.deepEqual(parent.navigations.at(-1), ["switchTab", { url: "/pages/index/index" }])

  const nonParent = createConsentHarness(t, {
    user: { roles: [] },
    storage: { pending_route: "/pages/growth/detail?id=99" }
  })
  await nonParent.load()
  nonParent.api.leave()
  assert.equal(nonParent.storage.has("pending_route"), false)
  assert.deepEqual(nonParent.navigations.at(-1), ["switchTab", { url: "/pages/index/index" }])
})

test("已同意家长立即恢复待回跳；已同意非家长立即清待回跳回首页", async (t) => {
  const parent = createConsentHarness(t, {
    getConsentStatus: async () => ({ data: { policy_version: site.policyVersion, consented: true } }),
    storage: { pending_route: "/pages/pickup/index" }
  })
  await parent.load()
  assert.deepEqual(parent.navigations, [["switchTab", { url: "/pages/pickup/index" }]])

  const nonParent = createConsentHarness(t, {
    user: { roles: [] },
    getConsentStatus: async () => ({ data: { policy_version: site.policyVersion, consented: true } }),
    storage: { pending_route: "/pages/growth/detail?id=100" }
  })
  await nonParent.load()
  assert.equal(nonParent.storage.has("pending_route"), false)
  assert.deepEqual(nonParent.navigations, [["switchTab", { url: "/pages/index/index" }]])
})

test("读取失败显示重试，重试成功后恢复表单", async (t) => {
  let attempts = 0
  const harness = createConsentHarness(t, {
    getConsentStatus: async () => {
      attempts += 1
      if (attempts === 1) throw { message: "网络异常" }
      return STATUS
    }
  })
  await harness.load()
  assert.equal(harness.api.loadFailed.value, true)
  assert.match(await harness.render(), /网络异常/)
  assert.match(await harness.render(), /重新读取/)

  await harness.api.loadStatus()
  assert.equal(harness.api.loadFailed.value, false)
  assert.equal(harness.api.error.value, "")
  assert.equal(harness.api.canSubmit.value, false)
})

test("读取失败保留暂不同意出口，提交禁用且退出只导航一次", async (t) => {
  const pending = deferred()
  const harness = createConsentHarness(t, {
    getConsentStatus: async () => { throw { statusCode: 500, message: "读取失败" } },
    logout: () => pending.promise,
    storage: {
      pending_route: "/pages/growth/detail?id=201",
      parent_token: "token"
    }
  })
  await harness.load()
  const html = await harness.render()

  assert.equal(harness.api.loadFailed.value, true)
  assert.equal(harness.api.canSubmit.value, false)
  assert.match(html, /<button data-dna-button(?:="")? disabled[^>]*>同意并继续<\/button>/)
  assert.match(html, /暂不同意/)
  assert.equal((html.match(/读取失败/g) || []).length, 1)

  harness.api.decline()
  assert.equal(harness.api.declineOpen.value, true)
  const first = harness.api.confirmDecline()
  const second = harness.api.confirmDecline()
  await flush()
  assert.deepEqual(harness.calls.filter(([name]) => name === "logout"), [["logout"]])

  pending.resolve({ data: { ok: true } })
  await Promise.all([first, second])
  assert.equal(harness.calls.filter(([name]) => name === "clearAuth").length, 1)
  assert.deepEqual(harness.navigations, [["reLaunch", { url: "/pages/auth/login" }]])
  assert.equal(harness.storage.has("pending_route"), false)
})

test("暂不同意使用底部抽屉；返回关闭；退出失败仍清登录态与待回跳", async (t) => {
  const warnings = []
  t.mock.method(console, "warn", (...args) => { warnings.push(args) })
  const harness = createConsentHarness(t, {
    logout: async () => { throw { message: "网络异常" } },
    storage: {
      pending_route: "/pages/growth/detail?id=200",
      parent_token: "token",
      parent_refresh_token: "refresh",
      parent_user: PARENT_USER
    }
  })
  await harness.load()

  harness.api.decline()
  assert.equal(harness.api.declineOpen.value, true)
  assert.match(await harness.render(), /不同意将无法使用家长端/)
  harness.api.closeDecline()
  assert.equal(harness.api.declineOpen.value, false)

  harness.api.decline()
  await harness.api.confirmDecline()
  assert.deepEqual(harness.calls.filter(([name]) => name === "logout"), [["logout"]])
  assert.equal(harness.calls.filter(([name]) => name === "clearAuth").length, 1)
  assert.equal(harness.storage.has("pending_route"), false)
  assert.equal(harness.storage.has("parent_token"), false)
  assert.equal(harness.storage.has("parent_refresh_token"), false)
  assert.equal(harness.storage.has("parent_user"), false)
  assert.deepEqual(harness.navigations.at(-1), ["reLaunch", { url: "/pages/auth/login" }])
  assert.equal(warnings.length, 1)
})

test("40030 重置三份勾选并回读状态；40301 reLaunch 同意页；40031 终端报错", async (t) => {
  const updated = createConsentHarness(t, {
    recordConsent: async () => { throw { code: 40030, message: "版本更新" } },
    getConsentStatus: async () => {
      const callCount = updated.calls.filter(([name]) => name === "getConsentStatus").length
      return { data: { policy_version: callCount > 1 ? "v3" : site.policyVersion, consented: false } }
    }
  })
  await updated.load()
  checkAll(updated)
  await updated.api.submit()
  assert.deepEqual(updated.api.checks.value, [false, false, false])
  assert.equal(updated.api.status.value.policy_version, "v3")
  assert.equal(updated.api.loadFailed.value, true)
  assert.equal(updated.calls.filter(([name]) => name === "getConsentStatus").length, 2)
  assert.match(updated.toasts.at(-1).title, /政策已更新/)

  const required = createConsentHarness(t, {
    recordConsent: async () => { throw { code: 40301, message: "未同意" } }
  })
  await required.load()
  checkAll(required)
  await required.api.submit()
  assert.deepEqual(required.navigations.at(-1), ["reLaunch", { url: "/pages/auth/consent" }])

  const terminal = createConsentHarness(t, {
    recordConsent: async () => { throw { code: 40031, message: "来源错误" } }
  })
  await terminal.load()
  checkAll(terminal)
  await terminal.api.submit()
  assert.match(terminal.api.error.value, /无法识别登录端，请重新登录/)
  assert.equal(terminal.navigations.length, 0)
})

test("真实请求层 40301 只触发一次 relaunch，页面不重复跳转", async (t) => {
  const harness = createConsentHarness(t, {
    useRequestLayer: true,
    request(options) {
      assert.equal(options.method, "POST")
      options.success({
        statusCode: 403,
        data: { code: 40301, message: "请先同意当前政策" }
      })
    }
  })
  await harness.load()
  checkAll(harness)
  await harness.api.submit()

  assert.equal(harness.requests.length, 1)
  assert.match(harness.requests[0].url, /\/common\/consent$/)
  assert.equal(harness.navigations.length, 1)
  assert.equal(harness.navigations[0][0], "reLaunch")
  assert.equal(harness.navigations[0][1].url, "/pages/auth/consent")
})

test("40031 终端态禁止重复提交但保留暂不同意出口", async (t) => {
  let attempts = 0
  const harness = createConsentHarness(t, {
    recordConsent: async () => {
      attempts += 1
      throw { code: 40031, message: "来源错误" }
    }
  })
  await harness.load()
  checkAll(harness)
  await harness.api.submit()

  assert.match(harness.api.error.value, /无法识别登录端，请重新登录/)
  assert.equal(harness.api.canSubmit.value, false)
  await harness.api.submit()
  assert.equal(attempts, 1)
  harness.api.decline()
  assert.equal(harness.api.declineOpen.value, true)
})

test("页面卸载清理成功定时器，迟到回调不再导航", async (t) => {
  const harness = createConsentHarness(t)
  await harness.load()
  checkAll(harness)
  const { timers, cleared } = captureTimers(t)
  await harness.api.submit()
  assert.equal(timers.length, 1)

  harness.unload()
  assert.deepEqual(cleared, [1])
  timers[0].handler()
  assert.equal(harness.navigations.length, 0)
})

test("同意行垂直 padding 使用 15px 语义 token，构建为 30rpx", () => {
  const tokens = JSON.parse(readFileSync(join(HERE, "../../shared-design-tokens/tokens.json"), "utf8"))
  const token = tokens.shared.component.consent?.rowPaddingY
  assert.equal(token?.value, 15)
  assert.equal(token?.attributes?.unit, "spacing")
  assert.match(source, /padding:\s*\$component-consent-row-padding-y\s+0;/)
  assert.doesNotMatch(source, /padding:\s*30rpx\s+0;/)
  for (const surface of ["parent", "teacher"]) {
    const generated = readFileSync(
      join(HERE, `../../shared-design-tokens/build/scss/tokens-${surface}.scss`),
      "utf8"
    )
    assert.match(generated, /\$component-consent-row-padding-y: 30rpx;/)
  }
})

test("同意时必须与家长端内嵌的正式正文版本相同", async (t) => {
  assert.equal(site.policyVersion, "v2")
  for (const version of ["v1", "v3"]) {
    const h = createConsentHarness(t, {
      getConsentStatus: async () => ({ data: { policy_version: version, consented: false } })
    })
    await h.load()
    assert.match(h.api.error.value, /版本不一致/)
    checkAll(h)
    await h.api.submit()
    assert.equal(h.calls.some(([name]) => name === "recordConsent"), false)
  }
})

test("专属同意已记录但跳转失败时重新读取状态，不能重复提交", async t => {
  let tries = 0
  const h = createConsentHarness(t, {
    parentSession: { version: 4 },
    getConsentStatus: async () => ({ data: { policy_version: site.policyVersion, consented: true } }),
    reLaunch(options) {
      if (!tries++) options.fail?.({ errMsg: "sensitive" })
    }
  })
  await h.load()
  const html = await h.render()
  assert.match(html, /重新读取/)
  assert.doesNotMatch(html, /sensitive/)
  assert.equal(h.api.canSubmit.value, false)
  await h.api.loadStatus()
  assert.equal(h.navigations.length, 2)
  assert.equal(h.calls.filter(([method]) => method === "recordConsent").length, 0)
})

test("专属同意页返回被拒绝时只允许重读，不重放提交或展示平台错误", async t => {
  const h = createConsentHarness(t, {
    parentSession: { version: 4 },
    getConsentStatus: async () => ({ data: { policy_version: site.policyVersion, consented: true } }),
    reLaunch: () => Promise.reject(new Error("reLaunch:fail synthetic"))
  })
  await h.load()
  await new Promise(resolve => setImmediate(resolve))
  assert.match(h.api.error.value, /重新读取/)
  assert.doesNotMatch(h.api.error.value, /synthetic/)
  assert.equal(h.api.canSubmit.value, false)
  assert.equal(h.navigations.length, 1)
  assert.ok(h.calls.every(([method]) => method !== "recordConsent"))
})

test("专属同意页读取或提交异常只给固定重试提示", async t => {
  const fail = async () => { throw { code: 50300, message: "private-response" } }
  for (const read of [false, true]) {
    const h = createConsentHarness(t, {
      parentSession: { version: 4 },
      getConsentStatus: read ? fail : async () => STATUS,
      recordConsent: fail
    })
    await h.load()
    if (!read) {
      checkAll(h)
      await h.api.submit()
    }
    const html = await h.render()
    assert.doesNotMatch(html, /private-response/)
    assert.match(h.api.error.value, /重试/)
  }
})
