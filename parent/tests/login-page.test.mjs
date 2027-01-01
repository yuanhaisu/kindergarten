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
import { createParentSession } from "../src/utils/dedicatedSession.mjs"
import { createParentGate } from "../src/utils/dedicatedGate.mjs"
import { toPhoneBindError } from "../src/utils/authErrors.mjs"
import { clearEntitlementCache } from "../src/utils/entitlement-cache.mjs"
import { isPublicCode, parseScenePublicCode } from "../src/utils/scene.mjs"
import { parentHttp } from "./dedicated-fixture.mjs"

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
  let token = overrides.token || ""
  let user = overrides.user === undefined ? null : overrides.user
  let consentResult = overrides.consent === undefined ? true : overrides.consent
  const calls = []
  const toasts = []
  const navigations = []
  const storage = new Map(Object.entries(overrides.storage || {}))
  const previousUni = globalThis.uni

  globalThis.uni = {
    login: overrides.wxLogin,
    showToast(options) { toasts.push(options) },
    navigateTo(options) { navigations.push(["navigate", options]) },
    reLaunch(options) {
      navigations.push(["reLaunch", options])
      if (overrides.navigate) return overrides.navigate(options)
      else options.success?.()
    },
    switchTab(options) { navigations.push(["switchTab", options]) },
    getStorageSync(key) { return storage.get(key) || "" },
    setStorageSync(key, value) {
      storage.set(key, value)
      overrides.onStorageWrite?.(key, value)
    },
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

  const sharedRuntime = overrides.createSharedRuntime?.(uni)
  const renderTemplate = new Function(...Object.keys(templateBindings), compiledTemplate)(...Object.values(templateBindings))
  function mount() {
    let loadHandler
    let unloadHandler
    const bindings = {
      ...vueBindings,
      onLoad(handler) { loadHandler = handler },
      onUnload(handler) { unloadHandler = handler },
      parentSession: null,
      school: null,
      getIdentityConflict: () => null,
      createParentGate,
      fetchTaskDetail: async id => ({ data: { id } }),
      toPhoneBindError,
      ...overrides.dedicated,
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
      hasParentRole,
      ...sharedRuntime
    }
    const component = new Function(...Object.keys(bindings), compiledPage)(...Object.values(bindings))
    const api = component.setup({}, { expose() {} })
    return {
      api,
      async render() {
        const app = vue.createSSRApp({ setup() { return api }, render: renderTemplate })
        return renderToString(app)
      },
      load: async () => { await loadHandler?.() },
      unload: () => unloadHandler?.()
    }
  }

  return {
    ...mount(),
    mount,
    sharedRuntime,
    calls,
    toasts,
    navigations,
    storage,
    setToken(value) { token = value },
    setUser(value) { user = value },
    setConsent(value) { consentResult = value }
  }
}

function loadRuntimeSource(path) {
  const raw = readFileSync(join(HERE, "../src", path), "utf8")
  return (raw.match(/<script setup>([\s\S]+?)<\/script>/)?.[1] ?? raw)
    .replace(/^import\s+[\s\S]*?\s+from\s+["'][^"']+["'];?\s*$/gm, "")
    .replace(/^export /gm, "")
}

function evaluateRuntime(path, bindings, exports = "") {
  return new Function(...Object.keys(bindings), loadRuntimeSource(path) + `\nreturn { ${exports} }`)(...Object.values(bindings))
}

const CONFLICT_DETAIL = "服务端的敏感身份详情"
function rejectIdentityConflict() {
  throw { code: 40900, message: CONFLICT_DETAIL }
}

function sharedIdentity(id) {
  return { data: { token: `fixture-${id}`, refresh_token: `refresh-${id}`, user: { ...PARENT_USER, id } } }
}

function sharedLoginPage(t, respond, onStorageWrite) {
  const codes = []
  const exchanges = []
  const consentRequests = []
  let launch
  let wake
  let readEntry
  const page = createLoginHarness(t, {
    onStorageWrite,
    wxLogin({ success }) {
      const code = `wx-fixture-${codes.length + 1}`
      codes.push(code)
      success({ code })
    },
    createSharedRuntime(uni) {
      const platform = { parentSession: null, uni, clearEntitlementCache, clearCurrentStudentId() {} }
      const auth = evaluateRuntime("utils/auth.js", platform,
        "getToken, getUser, setToken, setRefreshToken, setUser, getSessionVersion, clearAuth")
      const login = evaluateRuntime("utils/login.js", {
        ...platform,
        ...auth,
        async wxCodeLogin({ code }) {
          exchanges.push(code)
          return respond(code)
        },
        async getConsentStatus() {
          consentRequests.push(auth.getToken())
          return { data: { consented: true } }
        }
      }, "silentLogin, bindPhoneLogin, ensureLogin, ensureConsent, toLoginError, getIdentityConflict, recheckSharedIdentity")
      const entry = evaluateRuntime("utils/entryScene.mjs", {
        ...platform, isPublicCode, parseScenePublicCode
      }, "captureEntryScene, readPendingEntry")
      readEntry = () => entry.readPendingEntry(uni)
      evaluateRuntime("App.vue", {
        ...platform, ...login, ...entry,
        onLaunch(handler) { launch = handler },
        onShow(handler) { wake = handler },
        serifFontBase64: "", latinSerifFontBase64: "", wx: { loadFontFace() {} }, console: { info() {} }
      })
      return { ...auth, ...login }
    }
  })
  return { ...page, codes, exchanges, consentRequests, launch, wake, readEntry }
}

test("专属入口在本园同意后授权手机号、选择孩子，再继续分享的任务", async (t) => {
  const app = { role: "parent", app_id: "demo", environment: "staging", kindergarten_id: 17, release_version: "2.0" }
  const session = createParentSession(app, {}, () => ({ appId: "demo", envVersion: "trial" }))
  session.beginEntry({ query: { scene: "kg_abc123&t=8" } })
  const bound = []
  const harness = createLoginHarness(t, {
    silentLogin() { session.acceptLogin({ token: "pre", refresh_token: "next", user: { id: 2, roles: [] }, current_policy_version: "v1" }) },
    dedicated: {
      parentSession: session,
      school: { name: "小松幼儿园", logo: "/static/dedicated/logo.png", color: "#173220" },
      getConsentStatus: async () => ({ data: { consented: true, policy_version: "v1" } }),
      bindParentPhone: async (code, opts) => {
        bound.push([code, opts.publicCode])
        return { data: { token: "ready", refresh_token: "next2", current_policy_version: "v1", kindergartens: [{ kindergarten_id: 17 }],
          user: { id: 3, roles: [{ role: "parent", kindergarten_id: 17 }] } } }
      },
      fetchMyKindergartens: async () => ({ data: [{ kindergarten_id: 17, public_code: "abc123" }] }),
      fetchStudents: async () => ({ data: { list: [{ id: 12, name: "小松" }, { id: 15, name: "小树" }] } }),
      switchStudent: async id => ({ data: { current_student: { id } } })
    }
  })
  await harness.load()
  const phone = await harness.render()
  assert.match(phone, /小松幼儿园/)
  assert.match(phone, /\/static\/dedicated\/logo\.png/)
  assert.match(phone, /getPhoneNumber/)
  assert.doesNotMatch(phone, /学号|切换园所|NURTURE PLANET/)
  await harness.api.authorizePhone({ detail: { code: "fixture" } })
  assert.deepEqual(bound, [["fixture", "abc123"]])
  const children = await harness.render()
  assert.match(children, /选择孩子/)
  assert.match(children, /小松/)
  assert.match(children, /小树/)
  assert.equal(session.studentId, null)
  assert.deepEqual(harness.navigations, [])
  await harness.api.pickStudent(15)
  assert.equal(session.studentId, 15)
  assert.equal(harness.navigations.at(-1)[1].url, "/pages/tasks/detail?id=8")
})

test("只读家长选择孩子前可见范围提示，选择后只打开班级相册", async t => {
  const app = { role: "parent", app_id: "demo", environment: "staging", kindergarten_id: 17, release_version: "2.0" }
  const parentSession = createParentSession(app, {}, () => ({ appId: "demo", envVersion: "trial" }))
  parentSession.beginEntry({ path: "pages/messages/index" })
  const h = createLoginHarness(t, {
    silentLogin() {
      parentSession.acceptLogin({
        token: "demo", refresh_token: "next", current_policy_version: "v1", album_read_only: true,
        user: { id: 3, roles: [{ role: "parent", kindergarten_id: 17 }] }
      })
    },
    dedicated: {
      parentSession,
      getConsentStatus: async () => ({ data: { consented: true, policy_version: "v1" } }),
      bindParentPhone: () => assert.fail(), fetchMyKindergartens: () => assert.fail(), switchStudent: () => assert.fail(),
      fetchStudents: async () => ({ data: { list: [
        { id: 12, name: "小松", album_read_only: true }, { id: 15, name: "小树", album_read_only: true }
      ] } })
    }
  })
  await h.load()
  const html = await h.render()
  assert.match(html, /小树.*班级相册只读/)
  assert.doesNotMatch(html, /首页|「我的」|接送|成长记录/)
  await h.api.pickStudent(15)
  assert.equal(h.navigations.at(-1)[1].url, "/pages/album/index?student_id=15")
})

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

test("共享登录页遇到身份冲突后须主动勾选，园所纠正后手动重新核验", async t => {
  let corrected = false
  const page = sharedLoginPage(t, () => corrected ? sharedIdentity(17) : rejectIdentityConflict())
  await page.load()
  page.api.toggleAgreed()
  await page.api.handleLogin()

  const conflict = await page.render()
  assert.match(conflict, /role="alert"[\s\S]*微信身份需要核实[\s\S]*请联系园所管理员核实微信身份/)
  assert.match(conflict, /重新核验/)
  assert.match(conflict, /aria-checked="false"/)
  assert.doesNotMatch(conflict, new RegExp(CONFLICT_DETAIL))
  assert.deepEqual(page.exchanges, ["wx-fixture-1"])
  assert.equal(page.sharedRuntime.getToken(), "")

  corrected = true
  await page.api.handleLogin()
  assert.match(await page.render(), new RegExp(CONSENT_ERROR))
  assert.deepEqual(page.exchanges, ["wx-fixture-1"])

  page.api.toggleAgreed()
  await page.api.handleLogin()
  assert.deepEqual(page.codes, ["wx-fixture-1", "wx-fixture-2"])
  assert.deepEqual(page.exchanges, page.codes)
  assert.equal(page.sharedRuntime.getToken(), "fixture-17")
  assert.equal(await page.sharedRuntime.ensureLogin(), true)
  assert.deepEqual(page.navigations, [["reLaunch", { url: "/pages/index/index" }]])
  assert.doesNotMatch(await page.render(), /微信身份需要核实/)
})

test("共享普通唤醒、新园码和静默调用不重验，手动重验仍冲突时保留常驻脱敏提示", async t => {
  const pending = deferred()
  const page = sharedLoginPage(t, code => code === "wx-fixture-1" ? rejectIdentityConflict() : pending.promise)
  const plain = { path: "pages/index/index", query: {} }
  page.launch(plain)
  await flush()
  await page.load()
  page.wake(plain)
  page.wake({ ...plain, scene: 1047, query: { scene: "kg_abc987" } })
  await flush()
  assert.equal(page.readEntry().public_code, "abc987")
  for (const login of [page.sharedRuntime.ensureLogin, page.sharedRuntime.silentLogin, page.sharedRuntime.bindPhoneLogin]) {
    await assert.rejects(login(), { code: 40900 })
  }
  assert.deepEqual(page.exchanges, ["wx-fixture-1"])

  page.api.toggleAgreed()
  const retry = page.api.handleLogin()
  await page.api.handleLogin()
  await flush()
  const working = await page.render()
  assert.match(working, /aria-busy="true"/)
  assert.match(working, /请联系园所管理员核实微信身份/)
  await assert.rejects(page.sharedRuntime.ensureLogin(), { code: 40900 })
  assert.deepEqual(page.exchanges, ["wx-fixture-1", "wx-fixture-2"])
  pending.reject({ code: 40900, message: CONFLICT_DETAIL })
  await retry
  const conflict = await page.render()
  assert.match(conflict, /请联系园所管理员核实微信身份/)
  assert.match(conflict, /重新核验微信身份/)
  assert.match(conflict, /aria-checked="false"/)
  assert.doesNotMatch(conflict, new RegExp(CONFLICT_DETAIL))
  assert.deepEqual(page.codes, page.exchanges)
  assert.deepEqual(page.consentRequests, [])
  assert.equal(page.sharedRuntime.getToken(), "")
  assert.deepEqual(page.navigations, [["reLaunch", { url: "/pages/auth/login" }]])
})

test("共享登录页离开后，旧核验的成功或冲突回包不能污染新页面或凭证", async t => {
  for (const complete of [pending => pending.resolve(sharedIdentity(24)),
    pending => pending.reject({ code: 40900, message: CONFLICT_DETAIL })]) {
    const pending = deferred()
    const page = sharedLoginPage(t, code => {
      if (code === "wx-fixture-1") return rejectIdentityConflict()
      if (code === "wx-fixture-2") return pending.promise
      return sharedIdentity(17)
    })
    await page.load()
    page.api.toggleAgreed()
    await page.api.handleLogin()
    page.api.toggleAgreed()
    const old = page.api.handleLogin()
    await flush()

    const next = page.mount()
    await next.load()
    next.api.toggleAgreed()
    await next.api.handleLogin()
    assert.deepEqual(page.exchanges, ["wx-fixture-1", "wx-fixture-2"])
    assert.equal(page.sharedRuntime.getToken(), "")

    page.unload()
    await next.api.handleLogin()
    assert.equal(page.sharedRuntime.getToken(), "fixture-17")
    const view = await next.render()
    complete(pending)
    await old
    assert.equal(await next.render(), view)
    assert.deepEqual(page.codes, ["wx-fixture-1", "wx-fixture-2", "wx-fixture-3"])
    assert.deepEqual(page.exchanges, page.codes)
    assert.equal(page.sharedRuntime.getToken(), "fixture-17")
    await assert.doesNotReject(page.sharedRuntime.ensureLogin())
    assert.deepEqual(page.navigations, [["reLaunch", { url: "/pages/index/index" }]])
  }
})

test("共享静默换码先发后回，不能使用旧结果覆盖已确认的身份冲突", async t => {
  const pending = deferred()
  const page = sharedLoginPage(t, code => {
    if (code === "wx-fixture-1") return pending.promise
    if (code === "wx-fixture-2") return rejectIdentityConflict()
    return sharedIdentity(17)
  })
  page.launch({ path: "pages/index/index" })
  await flush()
  await page.load()
  page.api.toggleAgreed()
  await page.api.handleLogin()
  pending.resolve(sharedIdentity(24))
  await flush()
  assert.equal(page.sharedRuntime.getToken(), "")
  assert.deepEqual(page.consentRequests, [])
  await assert.rejects(page.sharedRuntime.ensureLogin(), { code: 40900 })
  assert.match(await page.render(), /请联系园所管理员核实微信身份/)

  page.api.toggleAgreed()
  await page.api.handleLogin()
  assert.equal(page.sharedRuntime.getToken(), "fixture-17")
  assert.deepEqual(page.codes, ["wx-fixture-1", "wx-fixture-2", "wx-fixture-3"])
  assert.deepEqual(page.exchanges, page.codes)
  assert.deepEqual(page.navigations, [["reLaunch", { url: "/pages/index/index" }]])
})

test("共享重新核验通过后，若页面接收回包前会话已失效则不跳转", async t => {
  const page = sharedLoginPage(t, code => code === "wx-fixture-1" ? rejectIdentityConflict() : sharedIdentity(17),
    key => { if (key === "parent_user") queueMicrotask(page.sharedRuntime.clearAuth) })
  await page.load()
  page.api.toggleAgreed()
  await page.api.handleLogin()
  page.api.toggleAgreed()
  await page.api.handleLogin()

  assert.equal(page.sharedRuntime.getToken(), "")
  assert.deepEqual(page.codes, ["wx-fixture-1", "wx-fixture-2"])
  assert.deepEqual(page.exchanges, page.codes)
  assert.deepEqual(page.toasts, [])
  assert.deepEqual(page.navigations, [])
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

function dedicatedLogin(t, { bound = true, consent = true, valid = true, navigate, bind, api = {} } = {}) {
  const app = { role: "parent", app_id: "demo", environment: "staging", kindergarten_id: 17, release_version: "2.0" }
  const session = createParentSession(app, {}, () => ({ appId: valid ? "demo" : "wrong", envVersion: "trial" }))
  session.beginEntry({ path: "pages/tasks/detail", query: { id: "8" } })
  let signed = 0
  const h = createLoginHarness(t, {
    navigate,
    silentLogin() {
      signed++
      const roles = bound || signed > 1 ? [{ role: "parent", kindergarten_id: 17 }] : []
      session.acceptLogin({ token: "demo", refresh_token: "next", current_policy_version: "v1", user: { id: 8, roles } })
    },
    dedicated: {
      parentSession: session, school: { name: "示例甲园", logo: "/static/dedicated/logo.png", color: "#173220" },
      getConsentStatus: async () => ({ data: { consented: consent, policy_version: "v1" } }),
      bindParentPhone: bind || (() => assert.fail()), fetchMyKindergartens: () => assert.fail(), switchStudent: () => assert.fail(),
      fetchStudents: async () => ({ data: { list: [{ id: 7 }] } }),
      ...api
    }
  })
  return { ...h, app, session, signed: () => signed }
}

test("登录页退出选孩时向微信显式下发空名单，旧分支不能留下姓名", async t => {
  // 微信只合并本次 setData 的字段。名单位于 v-if 下时，分支退出不会再下发它。
  const loops = []
  function inspect(node, conditional = false) {
    const directives = (node.props || []).filter(prop => prop.type === 7)
    const gated = conditional || directives.some(prop => ["if", "else", "else-if"].includes(prop.name))
    if (node.props?.some(prop => prop.value?.content === "child-choice")) {
      loops.push({ gated, value: directives.find(prop => prop.name === "for")?.exp.content })
    }
    for (const child of node.children || []) inspect(child, gated)
  }
  inspect(descriptor.template.ast)
  assert.deepEqual(loops, [{ gated: false, value: "child in visibleChildren" }])
  const list = [{ id: 7, name: "示例甲" }, { id: 8, name: "示例乙" }]
  const h = dedicatedLogin(t, { api: { fetchStudents: async () => ({ data: { list } }) } })
  await h.load()
  assert.deepEqual(h.api.visibleChildren.value.map(row => row.id), [7, 8])
  h.session.clear({ interrupted: true })
  assert.deepEqual(h.api.visibleChildren.value, [])
})

for (const reason of ["断网", "热入口", "凭证失效"]) {
  test(`${reason}且首次回登录失败，撤下登录页名册并忽略上一入口的选人操作`, async t => {
    const list = [{ id: 7, name: "示例幼儿甲", class_name: "星星班" }, { id: 8, name: "示例幼儿乙", class_name: "月亮班" }]
    const switchResult = deferred()
    const switches = []
    const h = dedicatedLogin(t, {
      navigate(options) { options.fail?.() },
      api: {
        fetchStudents: async () => ({ data: { list } }),
        switchStudent: async id => {
          switches.push(id)
          if (reason === "断网") return switchResult.promise
          return { data: { current_student: list.find(child => child.id === id) } }
        },
        fetchTaskDetail: async () => { throw { code: 40300 } }
      }
    })
    await h.load()
    if (reason === "热入口") {
      await h.api.pickStudent(7)
      assert.match(await h.render(), /重新选择孩子.*示例幼儿乙.*月亮班.*返回任务列表/s)
    } else {
      assert.match(await h.render(), /示例幼儿甲.*星星班.*示例幼儿乙.*月亮班/s)
    }
    const late = reason === "断网" ? h.api.pickStudent(7) : null
    if (reason === "凭证失效") {
      const http = parentHttp(h.app, h.session, {
        request({ success }) { success({ statusCode: 401, data: { code: 40100 } }) }, reLaunch: uni.reLaunch
      })
      await assert.rejects(http.fetchStudents(), { code: 40100 })
    } else {
      if (reason === "断网") h.session.clear({ interrupted: true })
      else h.session.beginEntry({ path: "pages/tasks/detail", query: { id: "18" } })
      h.session.redirectToAuth(uni)
    }
    if (late) {
      switchResult.resolve({ data: { current_student: list[0] } })
      await late
    }
    assert.doesNotMatch(await h.render(), /示例幼儿|星星班|月亮班|返回任务列表|child-choice/)
    await h.api.pickStudent(8)
    if (reason === "热入口") await h.api.runGate(h.api.gate.returnToTasks, "task-choice")
    const html = await h.render()
    assert.doesNotMatch(html, /示例幼儿|星星班|月亮班|返回任务列表|child-choice|error-strip/)
    assert.match(html, /微信一键登录/)
    assert.deepEqual(switches, reason === "凭证失效" ? [] : [7])
    assert.deepEqual(h.navigations.map(([, { url }]) => url), ["/pages/auth/login"])
    assert.equal(h.session.entry.taskId, reason === "热入口" ? 18 : null)
    if (reason === "凭证失效") {
      list.splice(0, list.length, { id: 9, name: "重新核验的孩子" })
      h.api.toggleAgreed()
      await h.api.handleLogin()
      assert.match(await h.render(), /重新核验的孩子/)
      assert.equal(h.session.studentId, null)
      assert.equal(h.signed(), 2)
      h.session.clear({ interrupted: true })
      assert.doesNotMatch(await h.render(), /重新核验的孩子|child-choice/)
    }
  })
}

for (const [stage, list] of [
  ["选人", [{ id: 7, name: "示例幼儿甲" }, { id: 8, name: "示例幼儿乙" }]],
  ["落地", [{ id: 7, name: "示例幼儿甲" }]]
]) {
  test(`名册核对完成但登录页尚未${stage}时失效，旧结果不能展示或导航`, async t => {
    const response = deferred()
    const h = dedicatedLogin(t, { api: { fetchStudents: () => response.promise } })
    const load = h.load()
    await flush()
    response.resolve({ data: { list } })
    queueMicrotask(() => h.session.clear({ interrupted: true }))
    await load
    const html = await h.render()
    assert.doesNotMatch(html, /示例幼儿|child-choice/)
    assert.match(html, /微信一键登录/)
    assert.deepEqual(h.navigations, [])
  })
}

test("错包首帧不显示其他园名、园标或微信入口，核验前不取微信码", async t => {
  const h = dedicatedLogin(t, { valid: false })
  for (let i = 0; i < 2; i++) {
    const html = await h.render()
    assert.doesNotMatch(html, /示例甲园|dedicated\/logo|微信一键登录|agree-row/)
    assert.match(html, /版本不符|小程序或版本与本园不符/)
    if (!i) await h.load()
  }
  assert.equal(h.signed(), 0)
})

for (const consent of [true, false]) {
  test(`专属${consent ? "任务" : "协议"}页跳转失败可重试，重新核验后只恢复原入口`, async t => {
    let attempt = 0
    const h = dedicatedLogin(t, { consent, navigate(options) {
      if (!attempt++) options.fail?.({ errMsg: "reLaunch:fail private message" })
      else options.success?.()
    } })
    await h.load()
    const html = await h.render()
    assert.match(html, /重新核对/)
    assert.doesNotMatch(html, /private message/)
    assert.equal(h.signed(), 1)
    await h.api.runGate(h.api.gate.open)
    assert.deepEqual(h.navigations.map(row => row[1].url), Array(2).fill(consent ? "/pages/tasks/detail?id=8" : "/pages/auth/consent"))
    assert.equal(h.signed(), 1)
    assert.equal(h.api.loginError.value, null)
  })
}

test("专属入口 Promise 拒绝时原任务可由家长主动重试，不显示平台错误", async t => {
  let attempt = 0
  const h = dedicatedLogin(t, { navigate() {
    if (!attempt++) return Promise.reject(new Error("reLaunch:fail synthetic"))
    return Promise.resolve()
  } })
  await h.load()
  const html = await h.render()
  assert.match(html, /重新核对/)
  assert.doesNotMatch(html, /synthetic/)
  await h.api.runGate(h.api.gate.open)
  assert.deepEqual(h.navigations.map(row => row[1].url), Array(2).fill("/pages/tasks/detail?id=8"))
  assert.equal(h.signed(), 1)
  assert.equal(h.api.loginError.value, null)
})

test("登录页跳转的失败回调迟到时不能覆盖新入口", async t => {
  let close
  const h = dedicatedLogin(t, { navigate(options) { close = options.fail } })
  const request = h.load()
  await flush()
  h.session.beginEntry({ path: "pages/notice/detail", query: { id: "5" } })
  close?.()
  await request
  assert.equal(h.session.entry.take(), "/pages/notice/detail?id=5")
  assert.equal(h.api.loginError.value, null)
})

for (const failure of [{ code: 50300 }, { code: 50000 }, { errMsg: "request:fail interrupted" }]) {
  test(`绑定结果不明时先重新核对微信身份，原分享入口有效且不重复索取凭据 ${failure.code || "断连"}`, async t => {
    let requests = 0
    const h = dedicatedLogin(t, { bound: false, bind() { requests++; throw { ...failure, message: "private message" } } })
    await h.load()
    assert.match(await h.render(), /getPhoneNumber/)
    await h.api.authorizePhone({ detail: { code: "once" } })
    const html = await h.render()
    assert.doesNotMatch(html, /getPhoneNumber|private message/)
    assert.match(html, /重新核对/)
    assert.equal(h.session.token, "")
    assert.equal(h.signed(), 1)
    await h.api.runGate(h.api.gate.open)
    assert.equal(h.signed(), 2)
    assert.equal(requests, 1)
    assert.equal(h.navigations.at(-1)[1].url, "/pages/tasks/detail?id=8")
  })
}

for (const code of [40300, 40400]) {
  test(`专属分享落地 ${code} 只给本园合法孩子主动重选，不显示目标信息或自动试探`, async t => {
    const app = { role: "parent", app_id: "demo", environment: "staging", kindergarten_id: 17, release_version: "2" }
    const session = createParentSession(app, {}, () => ({ appId: "demo", envVersion: "develop" }))
    session.beginEntry({ query: { scene: "t=23" } })
    const attempts = []
    const list = [{ id: 7, name: "甲" }, { id: 8, name: "乙", class_name: "小二班" },
      { id: 9, name: "仅相册", album_read_only: true }]
    const h = createLoginHarness(t, {
      silentLogin() { session.acceptLogin({ token: "t", refresh_token: "r", current_policy_version: "v1",
        user: { id: 19, roles: [{ role: "parent", kindergarten_id: 17 }] } }) },
      dedicated: {
        parentSession: session, bindParentPhone: () => assert.fail(), fetchMyKindergartens: () => assert.fail(),
        getConsentStatus: async () => ({ data: { consented: true, policy_version: "v1" } }),
        fetchStudents: async () => ({ data: { list } }),
        switchStudent: async id => ({ data: { current_student: list.find(child => child.id === id) } }),
        fetchTaskDetail: async (id, params) => {
          attempts.push([id, params.student_id])
          if (params.student_id !== 8) throw { code, message: "private", data: { title: "不能显示的任务" } }
          return { data: { id } }
        }
      }
    })
    await h.load()
    assert.deepEqual(attempts, [])
    await h.api.pickStudent(7)
    const html = await h.render()
    assert.match(html, /重新选择孩子/)
    assert.match(html, /乙.*小二班/)
    assert.match(html, /返回任务列表/)
    assert.doesNotMatch(html, /仅相册|不能显示的任务|private|绑定孩子/)
    assert.deepEqual(attempts, [[23, 7]])
    assert.equal(session.studentId, 7)
    assert.deepEqual(h.navigations, [])
    await h.api.pickStudent(8)
    assert.equal(session.studentId, 8)
    assert.deepEqual(attempts, [[23, 7], [23, 8]])
    assert.equal(h.navigations.length, 1)
    assert.equal(h.navigations[0][1].url, "/pages/tasks/detail?id=23")
  })
}

test("专属未识别的绑定错误不回显服务端原文，保留有效的操作说明", async t => {
  const h = dedicatedLogin(t, { bound: false, bind() { throw { code: 42200, message: "private-response" } } })
  await h.load()
  await h.api.authorizePhone({ detail: { code: "once" } })
  const html = await h.render()
  assert.doesNotMatch(html, /private-response/)
  assert.match(html, /暂时无法绑定/)
})
