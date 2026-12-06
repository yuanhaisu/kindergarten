import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { compileScript, compileTemplate, parse } from "@vue/compiler-sfc"
import * as vue from "vue"
import { renderToString } from "@vue/server-renderer"

import { nextAfterLogin } from "../src/utils/authErrors.mjs"
import { hasParentRole } from "../src/utils/onboarding.mjs"
import { takePendingRoute, resumePendingRoute } from "../src/utils/pendingRoute.js"

const vueBindings = Object.fromEntries(
  Object.entries(vue).filter(([key]) => /^[A-Za-z_$][\w$]*$/.test(key))
)

const HERE = dirname(fileURLToPath(import.meta.url))
const PAGE_FILE = join(HERE, "../src/pages/auth/login.vue")
const source = readFileSync(PAGE_FILE, "utf8")
const { descriptor } = parse(source, { filename: PAGE_FILE })
const compiledScript = compileScript(descriptor, { id: "parent-login-page-test" })
const compiledPage = compiledScript.content
  .replace(/^import\s+[\s\S]*?\s+from\s+["'][^"']+["'];?\s*$/gm, "")
  .replace("export default", "return")
const templateSource = compileTemplate({
  source: descriptor.template.content,
  filename: PAGE_FILE,
  id: "parent-login-page-test",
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

const DnaPage = {
  props: ["padded", "safeBottom", "bottomSpace", "maxWidth", "flushTop", "showRule"],
  render() { return vue.h("main", { "data-dna-page": "" }, this.$slots.default?.()) }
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
const BrandBlock = {
  render() { return vue.h("div", { "data-brand-block": "" }) }
}

const CONSENT_ERROR = "请先阅读并同意《隐私政策》《未成年人个人信息保护规则》与《用户协议》"
const PARENT_USER = { roles: [{ role: "parent", kindergarten_id: 4 }] }
const toLoginError = (err) => ({
  title: err?.message || "登录失败",
  detail: err?.message === "网络异常" ? "请检查网络后重试" : "请稍后重试"
})

function createLoginHarness(t, overrides = {}) {
  let loadHandler
  let token = overrides.token || ""
  let user = overrides.user === undefined ? null : overrides.user
  let consentResult = overrides.consent === undefined ? true : overrides.consent
  const calls = []
  const toasts = []
  const navigations = []
  const storage = new Map(Object.entries(overrides.storage || {}))
  const previousUni = globalThis.uni

  globalThis.uni = {
    showToast(options) { toasts.push(options) },
    navigateTo(options) { navigations.push(["navigate", options]) },
    reLaunch(options) { navigations.push(["reLaunch", options]) },
    switchTab(options) { navigations.push(["switchTab", options]) },
    getStorageSync(key) { return storage.get(key) || "" },
    setStorageSync(key, value) { storage.set(key, value) },
    removeStorageSync(key) { storage.delete(key) }
  }
  t.mock.method(globalThis, "setTimeout", (handler) => { handler(); return 1 })
  t.mock.method(globalThis, "clearTimeout", () => {})
  t.after(() => {
    if (previousUni === undefined) delete globalThis.uni
    else globalThis.uni = previousUni
  })

  const silentLogin = async (...args) => {
    calls.push(["silentLogin"])
    if (overrides.silentLogin) return overrides.silentLogin(...args)
    return { consent_required: false, user: PARENT_USER }
  }
  const ensureConsent = async () => {
    calls.push(["ensureConsent"])
    if (overrides.ensureConsent) return overrides.ensureConsent()
    if (!consentResult) uni.reLaunch({ url: "/pages/auth/consent" })
    return consentResult
  }
  const getToken = () => {
    calls.push(["getToken"])
    return token
  }
  const getUser = () => {
    calls.push(["getUser"])
    return user
  }

  const bindings = {
    ...vueBindings,
    onLoad(handler) { loadHandler = handler },
    DnaPage,
    DnaButton,
    BrandBlock,
    silentLogin,
    ensureConsent,
    toLoginError,
    nextAfterLogin,
    getToken,
    getUser,
    takePendingRoute,
    resumePendingRoute,
    hasParentRole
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
    storage,
    render,
    load: async () => { await loadHandler?.() },
    setToken(value) { token = value },
    setUser(value) { user = value },
    setConsent(value) { consentResult = value }
  }
}

test("登录默认帧迁移到 B 品牌、标题、lead、pine 按钮与帮助文案，并保留未勾选默认值", async (t) => {
  const harness = createLoginHarness(t)
  await harness.load()
  const html = await harness.render()

  assert.equal(harness.api.agreed.value, false)
  assert.match(source, /import DnaPage from "@\/dna\/DnaPage\.vue"/)
  assert.match(source, /import DnaButton from "@\/dna\/DnaButton\.vue"/)
  assert.match(html, /data-dna-page/)
  assert.match(html, /data-dna-button/)
  assert.match(html, /logo-dna\.svg/)
  assert.match(html, /icon-wechat\.svg/)
  assert.match(html, /养成星球 · NURTURE PLANET/)
  assert.match(html, /孩子的每一天/)
  assert.match(html, /都值得被看见/)
  assert.match(html, /家园沟通、成长记录与接送，都在这一个地方。/)
  assert.match(html, /微信一键登录/)
  assert.match(html, /遇到问题？请联系园所老师协助绑定/)
  assert.match(html, /role="checkbox"/)
  assert.match(html, /aria-checked="false"/)
  assert.doesNotMatch(html, /短信登录|密码登录|默认同意|登录即视为同意/)
  assert.doesNotMatch(source, /BrandBlock|PageShell|remixicon|\$dna-[A-Za-z]/)
  assert.doesNotMatch(source, /rgba?\(|#[0-9a-f]{3,8}\b/i)
  assert.doesNotMatch(source, /box-shadow\s*:|\$gradient-brand/)
  assert.doesNotMatch(source, /<svg\b|@keyframes\s+spin|animation\s*:[^;]*infinite/i)
})

test("未勾选点击只显示精确行内错误，不增加登录请求", async (t) => {
  const harness = createLoginHarness(t)
  await harness.load()
  await harness.api.handleLogin()
  const html = await harness.render()

  assert.equal(harness.calls.filter(([name]) => name === "silentLogin").length, 0)
  assert.equal(harness.api.consentError.value, CONSENT_ERROR)
  assert.equal(harness.api.loading.value, false)
  assert.match(html, /consent-error/)
  assert.match(html, /role="alert"/)
  assert.match(html, /aria-invalid="true"/)
  assert.match(html, /is-invalid/)
  assert.ok(html.includes(CONSENT_ERROR))
  assert.doesNotMatch(html, /正在唤起微信…/)
})

test("勾选清除协议错误，三个政策链接保持生产路由且不切换勾选", async (t) => {
  const harness = createLoginHarness(t)
  await harness.load()
  await harness.api.handleLogin()
  harness.api.toggleAgreed()

  assert.equal(harness.api.agreed.value, true)
  assert.equal(harness.api.consentError.value, "")
  let html = await harness.render()
  assert.match(html, /aria-checked="true"/)
  assert.doesNotMatch(html, /consent-error|aria-invalid="true"/)

  harness.api.agreed.value = false
  for (const type of ["privacy", "minor", "terms"]) {
    assert.match(source, new RegExp(`@click\\.stop="openPolicy\\('${type}'\\)"`))
    harness.api.openPolicy(type)
    assert.equal(harness.api.agreed.value, false)
    assert.deepEqual(harness.navigations.at(-1), [
      "navigate",
      { url: `/pages/auth/policy?type=${type}` }
    ])
  }
  html = await harness.render()
  assert.match(html, /aria-checked="false"/)
})

test("协议链接命中区互不重叠且不低于 44px", async (t) => {
  const harness = createLoginHarness(t)
  await harness.load()
  const html = await harness.render()
  const agreeLinkStyle = source.match(/\.agree-link\s*\{([^}]*)\}/)?.[1]

  assert.equal((html.match(/class="agree-link"/g) || []).length, 3)
  assert.ok(agreeLinkStyle)
  assert.doesNotMatch(agreeLinkStyle, /margin(?:-(?:top|right|bottom|left))?\s*:[^;]*-\d/)
  assert.match(agreeLinkStyle, /min-height:\s*88rpx/)
})

test("已勾选登录单飞，显示唤起中状态，并按 consent_required 先进入同意页", async (t) => {
  const pending = deferred()
  const harness = createLoginHarness(t, { silentLogin: () => pending.promise })
  await harness.load()
  harness.api.agreed.value = true

  const first = harness.api.handleLogin()
  const second = harness.api.handleLogin()
  await flush()
  let html = await harness.render()

  assert.equal(harness.calls.filter(([name]) => name === "silentLogin").length, 1)
  assert.equal(harness.api.loading.value, true)
  assert.match(html, /正在唤起微信…/)
  assert.match(html, /aria-busy="true"/)

  pending.resolve({ consent_required: true, user: { roles: [] } })
  await Promise.all([first, second])
  html = await harness.render()
  assert.equal(harness.api.loading.value, false)
  assert.deepEqual(harness.navigations.at(-1), ["reLaunch", { url: "/pages/auth/consent" }])
  assert.doesNotMatch(html, /正在唤起微信…/)
})

test("roles=[] 登录丢弃待回跳路由并回首页手机号门禁，绝不进入绑定孩子页", async (t) => {
  const harness = createLoginHarness(t, {
    storage: { pending_route: "/pages/growth/detail?id=101" },
    silentLogin: async () => ({ consent_required: false, user: { roles: [] } })
  })
  await harness.load()
  harness.api.agreed.value = true
  await harness.api.handleLogin()

  assert.equal(harness.storage.has("pending_route"), false)
  assert.deepEqual(harness.navigations.at(-1), ["reLaunch", { url: "/pages/index/index" }])
  assert.equal(harness.navigations.some(([, options]) => options.url === "/pages/auth/bind"), false)
})

test("家长就绪登录优先恢复待回跳路由，没有待回跳时回首页", async (t) => {
  const pendingHarness = createLoginHarness(t, {
    storage: { pending_route: "/pages/growth/detail?id=202" },
    silentLogin: async () => ({ consent_required: false, user: PARENT_USER })
  })
  await pendingHarness.load()
  pendingHarness.api.agreed.value = true
  await pendingHarness.api.handleLogin()
  assert.deepEqual(pendingHarness.navigations.at(-1), [
    "reLaunch",
    { url: "/pages/growth/detail?id=202" }
  ])
  assert.equal(pendingHarness.storage.has("pending_route"), false)

  const homeHarness = createLoginHarness(t, {
    silentLogin: async () => ({ consent_required: false, user: PARENT_USER })
  })
  await homeHarness.load()
  homeHarness.api.agreed.value = true
  await homeHarness.api.handleLogin()
  assert.deepEqual(homeHarness.navigations.at(-1), ["reLaunch", { url: "/pages/index/index" }])
})

test("登录失败渲染常驻行内错误并恢复重试文案，下一次点击可成功", async (t) => {
  let attempts = 0
  const harness = createLoginHarness(t, {
    silentLogin: async () => {
      attempts += 1
      if (attempts === 1) throw { message: "网络异常" }
      return { consent_required: false, user: PARENT_USER }
    }
  })
  await harness.load()
  harness.api.agreed.value = true
  await harness.api.handleLogin()
  let html = await harness.render()

  assert.equal(attempts, 1)
  assert.equal(harness.api.loading.value, false)
  assert.match(html, /error-strip/)
  assert.match(html, /网络异常/)
  assert.match(html, /请检查网络后重试/)
  assert.match(html, /重新登录/)

  await harness.api.handleLogin()
  html = await harness.render()
  assert.equal(attempts, 2)
  assert.doesNotMatch(html, /error-strip|网络异常|重新登录/)
  assert.match(html, /微信一键登录/)
  assert.deepEqual(harness.navigations.at(-1), ["reLaunch", { url: "/pages/index/index" }])
})

test("onLoad 已登录时保持同意优先、非家长回首页与待回跳恢复", async (t) => {
  const anonymous = createLoginHarness(t)
  await anonymous.load()
  assert.equal(anonymous.calls.some(([name]) => name === "ensureConsent"), false)
  assert.equal(anonymous.navigations.length, 0)

  const needsConsent = createLoginHarness(t, { token: "token", consent: false })
  await needsConsent.load()
  assert.equal(needsConsent.calls.filter(([name]) => name === "ensureConsent").length, 1)
  assert.deepEqual(needsConsent.navigations.at(-1), ["reLaunch", { url: "/pages/auth/consent" }])
  assert.equal(needsConsent.calls.some(([name]) => name === "getUser"), false)

  const nonParent = createLoginHarness(t, {
    token: "token",
    user: { roles: [{ role: "teacher", kindergarten_id: 4 }] },
    storage: { pending_route: "/pages/growth/detail?id=303" }
  })
  await nonParent.load()
  assert.equal(nonParent.storage.has("pending_route"), false)
  assert.deepEqual(nonParent.navigations.at(-1), ["reLaunch", { url: "/pages/index/index" }])

  const parentPending = createLoginHarness(t, {
    token: "token",
    user: PARENT_USER,
    storage: { pending_route: "/pages/notice/detail?id=404" }
  })
  await parentPending.load()
  assert.deepEqual(parentPending.navigations.at(-1), [
    "reLaunch",
    { url: "/pages/notice/detail?id=404" }
  ])

  const parentHome = createLoginHarness(t, { token: "token", user: PARENT_USER })
  await parentHome.load()
  assert.deepEqual(parentHome.navigations.at(-1), ["reLaunch", { url: "/pages/index/index" }])
})
