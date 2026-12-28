import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { compileScript, compileTemplate, parse } from "@vue/compiler-sfc"
import * as vue from "vue"
import { renderToString } from "@vue/server-renderer"

import { toBindError } from "../src/utils/bindError.js"
import { hasParentRole } from "../src/utils/onboarding.mjs"

const vueBindings = Object.fromEntries(
  Object.entries(vue).filter(([key]) => /^[A-Za-z_$][\w$]*$/.test(key))
)

const HERE = dirname(fileURLToPath(import.meta.url))
const PAGE_FILE = join(HERE, "../src/pages/auth/bind.vue")
const LOGIN_FILE = join(HERE, "../src/utils/login.js")
const compiledLogin = readFileSync(LOGIN_FILE, "utf8")
  .replace(/^import\s+[\s\S]*?\s+from\s+["'][^"']+["'];?\s*$/gm, "")
  .replace(/^export /gm, "")
const toLoginError = new Function("parentSession", `${compiledLogin}\nreturn toLoginError`)(null)
const source = readFileSync(PAGE_FILE, "utf8")
const { descriptor } = parse(source, { filename: PAGE_FILE })
const compiledScript = compileScript(descriptor, { id: "parent-bind-page-test" })
const compiledPage = compiledScript.content
  .replace(/^import\s+[\s\S]*?\s+from\s+["'][^"']+["'];?\s*$/gm, "")
  .replace("export default", "return")
const templateSource = compileTemplate({
  source: descriptor.template.content,
  filename: PAGE_FILE,
  id: "parent-bind-page-test",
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
function captureFocusTimers(t) {
  const timers = []
  const cleared = []
  t.mock.method(globalThis, "setTimeout", (handler, delay) => {
    timers.push({ handler, delay })
    return timers.length
  })
  t.mock.method(globalThis, "clearTimeout", (id) => { cleared.push(id) })
  return { timers, cleared }
}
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
const SUCCESS = {
  data: {
    student: { id: 7, name: "乐乐", class_name: "小一班" },
    created_at: "2026-12-06T00:00:00Z"
  }
}

function createBindHarness(t, overrides = {}) {
  let loadHandler
  let unloadHandler
  let user = overrides.user === undefined ? PARENT_USER : overrides.user
  const calls = []
  const toasts = []
  const navigations = []
  const scans = []
  const storage = new Map(Object.entries(overrides.storage || {}))
  const previousUni = globalThis.uni

  globalThis.uni = {
    showToast(options) { toasts.push(options) },
    scanCode(options) { scans.push(options); overrides.scanCode?.(options) },
    switchTab(options) { navigations.push(["switchTab", options]) },
    reLaunch(options) { navigations.push(["reLaunch", options]) },
    navigateBack(options) { navigations.push(["navigateBack", options]) },
    getStorageSync(key) { return storage.get(key) || "" },
    setStorageSync(key, value) { storage.set(key, value) },
    removeStorageSync(key) { storage.delete(key) }
  }
  t.after(() => {
    if (previousUni === undefined) delete globalThis.uni
    else globalThis.uni = previousUni
  })

  const ensureLogin = async () => {
    calls.push(["ensureLogin"])
    if (overrides.ensureLogin) return overrides.ensureLogin()
    return true
  }
  const ensureConsent = async () => {
    calls.push(["ensureConsent"])
    if (overrides.ensureConsent) return overrides.ensureConsent()
    return true
  }
  const getUser = () => user
  const takePendingRoute = () => {
    calls.push(["takePendingRoute"])
    const value = storage.get("pending_route") || ""
    storage.delete("pending_route")
    return value
  }
  const bindStudent = async (code) => {
    calls.push(["bindStudent", code])
    if (overrides.bindStudent) return overrides.bindStudent(code)
    return SUCCESS
  }

  const bindings = {
    ...vueBindings,
    onLoad(handler) { loadHandler = handler },
    onUnload(handler) { unloadHandler = handler },
    DnaPage,
    DnaCard,
    DnaButton,
    ensureLogin,
    ensureConsent,
    getUser,
    takePendingRoute,
    hasParentRole,
    bindStudent,
    toBindError,
    toLoginError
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
    scans,
    storage,
    render,
    load: async () => { await loadHandler?.() },
    unload: () => unloadHandler?.(),
    setUser(value) { user = value }
  }
}

test("绑定默认帧迁移到 B：骨色画布、衬线标题、精确文案、空输入与 CSS 插画", async (t) => {
  const harness = createBindHarness(t)
  await harness.load()
  const html = await harness.render()

  assert.equal(harness.api.inviteCode.value, "")
  assert.match(source, /import DnaPage from "@\/dna\/DnaPage\.vue"/)
  assert.match(source, /import DnaCard from "@\/dna\/DnaCard\.vue"/)
  assert.match(source, /import DnaButton from "@\/dna\/DnaButton\.vue"/)
  assert.match(html, /data-dna-page/)
  assert.match(html, /data-dna-card/)
  assert.match(html, /data-dna-button/)
  assert.match(html, /找到你的孩子/)
  assert.match(html, /孩子的学号由班级老师提供。绑定后，孩子的通知、成长与接送都会出现在这里。同一位孩子可以由多位家长分别绑定。/)
  assert.match(html, /孩子学号/)
  assert.match(html, /请输入老师提供的学号/)
  assert.match(html, /绑定孩子/)
  assert.match(html, /没有学号？请联系园所老师，老师核对后会把孩子的学号发给你。/)
  assert.match(html, /孩子信息只用于家园沟通，不会对外公开。/)
  assert.match(html, /bind-art/)
  assert.match(html, /art-ring--terracotta/)
  assert.match(html, /art-ring--pine/)
  assert.match(html, /icon-qr\.svg/)
  assert.ok(html.indexOf("绑定孩子") < html.indexOf("扫描二维码绑定"))
  assert.doesNotMatch(source, /PageShell|remixicon|\$gradient-brand|box-shadow\s*:/)
  assert.doesNotMatch(source, /<svg\b|rgba?\(|#[0-9a-f]{3,8}\b/i)
  assert.doesNotMatch(source, /maxlength\s*=/)
})

test("B 页脚填满剩余高度，输入、错误提示与隐私卡片使用 12px 圆角", () => {
  const bodyRule = source.match(/\.bind-dna-page\s+:deep\(\.dna-page__body\)\s*\{([^}]*)\}/s)?.[1]
  assert.ok(bodyRule, "missing full-height DnaPage body rule")
  assert.match(bodyRule, /display:\s*flex/)
  assert.match(bodyRule, /flex-direction:\s*column/)
  assert.match(bodyRule, /min-height:\s*100vh/)

  const pageRule = source.match(/\.bind-page\s*\{([^}]*)\}/s)?.[1]
  assert.ok(pageRule, "missing bind page rule")
  assert.match(pageRule, /flex:\s*1(?:\s|;)/)
  assert.match(source, /\.privacy-note\s*\{[^}]*margin-top:\s*auto/s)

  for (const selector of ["invite-input", "bind-alert", "privacy-note"]) {
    const rule = source.match(new RegExp(`\\.${selector}\\s*\\{([^}]*)\\}`, "s"))?.[1]
    assert.ok(rule, `missing ${selector} rule`)
    assert.match(rule, /border-radius:\s*\$border-radius-xl/)
  }
})

test("入口先登录再检查同意；已知非家长丢弃待回跳并 switchTab 首页，不发起绑定", async (t) => {
  const harness = createBindHarness(t, {
    user: { roles: [] },
    storage: { pending_route: "/pages/growth/detail?id=101" }
  })
  await harness.load()

  assert.deepEqual(harness.calls.map(([name]) => name), ["ensureLogin", "ensureConsent", "takePendingRoute"])
  assert.equal(harness.storage.has("pending_route"), false)
  assert.deepEqual(harness.navigations, [["switchTab", { url: "/pages/index/index" }]])
  assert.equal(harness.calls.some(([name]) => name === "bindStudent"), false)
})

test("同意门禁认证失败时停止入口分流，roles=[] 不清待回跳、不跳首页", async (t) => {
  const harness = createBindHarness(t, {
    user: { roles: [] },
    storage: { pending_route: "/pages/growth/detail?id=102" },
    ensureConsent: async () => {
      harness.navigations.push(["reLaunch", { url: "/pages/auth/login" }])
      return false
    }
  })
  await harness.load()

  assert.deepEqual(harness.calls.map(([name]) => name), ["ensureLogin", "ensureConsent"])
  assert.equal(harness.api.entryReady.value, false)
  assert.equal(harness.api.locked.value, true)
  assert.equal(harness.storage.has("pending_route"), true)
  assert.deepEqual(harness.navigations.at(-1), ["reLaunch", { url: "/pages/auth/login" }])
  assert.equal(harness.calls.some(([name]) => name === "bindStudent"), false)
})

test("登录与同意门禁未完成时锁定输入、提交和扫码， roles=[] 澄清后仍不发绑定请求", async (t) => {
  const consent = deferred()
  const harness = createBindHarness(t, {
    user: { roles: [] },
    storage: { pending_route: "/pages/growth/detail?id=304" },
    ensureConsent: () => consent.promise
  })
  const loading = harness.load()
  await flush()

  assert.equal(harness.api.locked.value, true)
  harness.api.onInput({ detail: { value: "Too_Early-1" } })
  await harness.api.submitCode("Too_Early-1")
  harness.api.handleScan()
  const pendingHtml = await harness.render()
  assert.equal(harness.api.inviteCode.value, "")
  assert.equal(harness.calls.some(([name]) => name === "bindStudent"), false)
  assert.equal(harness.scans.length, 0)
  assert.match(pendingHtml, /<input[^>]*disabled/)
  assert.equal((pendingHtml.match(/data-dna-button\b[^>]*\bdisabled\b/g) || []).length, 2, pendingHtml)

  consent.resolve(true)
  await loading
  assert.equal(harness.api.entryReady.value, false)
  assert.equal(harness.api.locked.value, true)
  assert.equal(harness.storage.has("pending_route"), false)
  assert.deepEqual(harness.navigations, [["switchTab", { url: "/pages/index/index" }]])
  assert.equal(harness.calls.some(([name]) => name === "bindStudent"), false)
  assert.equal(harness.scans.length, 0)
})

test("家长入口等待登录和同意依次完成后才开放提交与扫码", async (t) => {
  const login = deferred()
  const consent = deferred()
  const harness = createBindHarness(t, {
    ensureLogin: () => login.promise,
    ensureConsent: () => consent.promise
  })
  const loading = harness.load()
  await flush()
  harness.api.onInput({ detail: { value: "Wait_Login" } })
  harness.api.handleScan()
  assert.equal(harness.api.inviteCode.value, "")
  assert.equal(harness.scans.length, 0)

  login.resolve(true)
  await flush()
  assert.equal(harness.calls.filter(([name]) => name === "ensureConsent").length, 1)
  await harness.api.submitCode("Wait_Consent")
  assert.equal(harness.calls.some(([name]) => name === "bindStudent"), false)

  consent.resolve(true)
  await loading
  assert.equal(harness.api.entryReady.value, true)
  assert.equal(harness.api.locked.value, false)
  harness.api.onInput({ detail: { value: "Ready_1" } })
  assert.equal(harness.api.canSubmit.value, true)
  harness.api.handleScan()
  assert.equal(harness.scans.length, 1)
  harness.unload()
})

test("入口登录失败保持表单锁定并显示可重试错误，重试门禁成功后开放", async (t) => {
  t.mock.method(console, "warn", () => {})
  let attempts = 0
  const harness = createBindHarness(t, {
    ensureLogin: async () => {
      attempts += 1
      if (attempts === 1) throw { message: "网络异常" }
      return true
    }
  })
  await harness.load()

  assert.equal(harness.api.entryReady.value, false)
  assert.equal(harness.api.locked.value, true)
  assert.equal(harness.api.error.value?.kind, "network")
  assert.match(await harness.render(), /网络不稳定/)
  await harness.api.submitCode("Retry_Gate")
  harness.api.handleScan()
  assert.equal(harness.calls.some(([name]) => name === "bindStudent"), false)
  assert.equal(harness.scans.length, 0)

  harness.api.handleErrorAction()
  await flush()
  assert.equal(attempts, 2)
  assert.equal(harness.api.entryReady.value, true)
  assert.equal(harness.api.locked.value, false)
  assert.equal(harness.api.error.value, null)
  harness.unload()
})

for (const item of [
  { name: "微信 40002 登录失败", error: { code: 40002, message: "invalid credential" } },
  { name: "uni.login 取消", error: { errMsg: "login:fail cancel" } }
]) {
  test(`入口${item.name}显示登录重试而非学号错误，动作只重试入口门禁`, async (t) => {
    t.mock.method(console, "warn", () => {})
    let attempts = 0
    const harness = createBindHarness(t, {
      ensureLogin: async () => {
        attempts += 1
        if (attempts === 1) throw item.error
        return true
      }
    })
    await harness.load()

    assert.equal(harness.api.entryReady.value, false)
    assert.equal(harness.api.locked.value, true)
    assert.deepEqual(harness.api.error.value, {
      kind: "entry",
      title: "微信登录失败",
      body: "请稍后重试",
      action: "重试",
      refill: false,
      switchChild: false
    })
    const failedHtml = await harness.render()
    assert.match(failedHtml, /微信登录失败/)
    assert.match(failedHtml, /重试/)
    assert.doesNotMatch(failedHtml, /学号无效|重新输入/)

    await harness.api.submitCode("Must_Not_Bind")
    harness.api.handleScan()
    assert.equal(harness.calls.some(([name]) => name === "bindStudent"), false)
    assert.equal(harness.scans.length, 0)

    harness.api.handleErrorAction()
    await flush()
    assert.equal(attempts, 2)
    assert.equal(harness.calls.filter(([name]) => name === "ensureLogin").length, 2)
    assert.equal(harness.calls.some(([name]) => name === "bindStudent"), false)
    assert.equal(harness.api.entryReady.value, true)
    assert.equal(harness.api.error.value, null)
    harness.unload()
  })
}

test("手输与扫码共用首尾 trim 和正则，不删内部空格、不改大小写、不截断", async (t) => {
  const harness = createBindHarness(t)
  await harness.load()

  harness.api.onInput({ detail: { value: "  AbC_123-x  " } })
  assert.equal(harness.api.inviteCode.value, "  AbC_123-x  ")
  await harness.api.submitCode(harness.api.inviteCode.value)
  assert.deepEqual(harness.calls.filter(([name]) => name === "bindStudent"), [["bindStudent", "AbC_123-x"]])
  harness.unload()
})

test("空值、斜杠、内部空格与 33 位输入原位报错，不发请求也不截断", async (t) => {
  const harness = createBindHarness(t)
  await harness.load()

  for (const value of ["", "ABC/DEF", "ABC DEF", "A".repeat(33)]) {
    harness.api.onInput({ detail: { value } })
    await harness.api.submitCode(value)
    assert.equal(harness.api.inviteCode.value, value)
    assert.equal(harness.api.error.value?.kind, "invalid")
  }
  assert.equal(harness.calls.filter(([name]) => name === "bindStudent").length, 0)
})

test("提交中单飞，重复点击只发一次绑定请求", async (t) => {
  const pending = deferred()
  const harness = createBindHarness(t, { bindStudent: () => pending.promise })
  await harness.load()
  harness.api.onInput({ detail: { value: "AbC_123-x" } })

  const first = harness.api.submitCode(harness.api.inviteCode.value)
  const second = harness.api.submitCode(harness.api.inviteCode.value)
  await flush()
  assert.equal(harness.calls.filter(([name]) => name === "bindStudent").length, 1)
  assert.equal(harness.api.loading.value, true)

  pending.resolve(SUCCESS)
  await Promise.all([first, second])
  assert.equal(harness.api.loading.value, false)
  harness.unload()
})

test("扫码成功走同一 trim：合法码原样提交", async (t) => {
  const harness = createBindHarness(t)
  await harness.load()
  harness.api.onInput({ detail: { value: "manual-1" } })

  harness.api.handleScan()
  harness.scans[0].success({ result: "  Scan_Code-1  " })
  await flush()
  assert.deepEqual(harness.calls.filter(([name]) => name === "bindStudent"), [["bindStudent", "Scan_Code-1"]])
  harness.unload()
})

test("扫码内部空格和超长码拒绝，不清理也不截断", async (t) => {
  const harness = createBindHarness(t)
  await harness.load()

  for (const result of ["Scan Code", "A".repeat(33)]) {
    harness.api.handleScan()
    harness.scans.at(-1).success({ scanCode: result })
    await flush()
    assert.equal(harness.api.inviteCode.value, result)
    assert.equal(harness.api.error.value?.kind, "invalid")
  }
  assert.equal(harness.calls.filter(([name]) => name === "bindStudent").length, 0)
})

test("扫码取消保留表单，权限拒绝只提示且手输仍可提交", async (t) => {
  const harness = createBindHarness(t)
  await harness.load()
  harness.api.onInput({ detail: { value: "manual-2" } })

  harness.api.handleScan()
  harness.scans[0].fail({ errMsg: "scanCode:fail cancel" })
  assert.equal(harness.api.inviteCode.value, "manual-2")
  assert.equal(harness.toasts.length, 0)

  harness.api.handleScan()
  harness.scans[1].fail({ errMsg: "scanCode:fail auth deny" })
  assert.match(harness.toasts.at(-1).title, /相机权限/)
  assert.equal(harness.api.inviteCode.value, "manual-2")

  await harness.api.submitCode(harness.api.inviteCode.value)
  assert.deepEqual(harness.calls.filter(([name]) => name === "bindStudent"), [["bindStudent", "manual-2"]])
  harness.unload()
})

test("409 渲染 B 已绑定卡，换学号与切换孩子动作可用且不泄露服务端文案", async (t) => {
  let attempts = 0
  const harness = createBindHarness(t, {
    bindStudent: async () => { attempts++; throw { code: 40900, message: "内部绑定细节" } }
  })
  await harness.load()
  harness.api.onInput({ detail: { value: "AbC_123" } })
  await harness.api.submitCode(harness.api.inviteCode.value)
  const html = await harness.render()

  assert.match(html, /你已经绑定过这个孩子/)
  assert.match(html, /这个孩子已经在你的账号下。可以在「我的」里切换孩子，或向老师索取另一个孩子的学号。/)
  assert.match(html, /换个学号/)
  assert.match(html, /去切换孩子/)
  assert.doesNotMatch(html, /class="submit-button"/)
  harness.api.onInput({ detail: { value: " AbC_123 " } })
  assert.equal(harness.api.canSubmit.value, false)
  await harness.api.submitCode("AbC_123")
  assert.equal(attempts, 1)
  harness.api.onInput({ detail: { value: "AbC_124" } })
  assert.equal(harness.api.canSubmit.value, true)
  assert.doesNotMatch(await harness.render(), /去切换孩子/)
  assert.doesNotMatch(html, /内部绑定细节/)

  harness.api.goSwitchChild()
  assert.deepEqual(harness.navigations.at(-1), ["switchTab", { url: "/pages/profile/index" }])
  assert.equal(harness.navigations.some(([, options]) => options.url?.includes("state=switch")), false)
})

test("陈旧家长缓存收到 40302 时展示手机号门禁，动作清待回跳并 switchTab 首页", async (t) => {
  const harness = createBindHarness(t, {
    storage: { pending_route: "/pages/growth/detail?id=303" },
    bindStudent: async () => { throw { code: 40302, message: "内部权限细节" } }
  })
  await harness.load()
  harness.api.onInput({ detail: { value: "AbC_303" } })
  await harness.api.submitCode(harness.api.inviteCode.value)
  const html = await harness.render()

  assert.match(html, /绑定手机号以查看孩子信息/)
  assert.match(html, /园所已为你创建家长账号。授权微信手机号后，系统会自动匹配孩子的在园信息。/)
  assert.match(html, /去首页绑定手机号/)
  assert.doesNotMatch(html, /内部权限细节/)

  harness.api.handleErrorAction()
  assert.equal(harness.storage.has("pending_route"), false)
  assert.deepEqual(harness.navigations.at(-1), ["switchTab", { url: "/pages/index/index" }])
})

test("陈旧家长缓存收到真实 40300 envelope 时展示手机号门禁并清待回跳", async (t) => {
  const harness = createBindHarness(t, {
    storage: { pending_route: "/pages/growth/detail?id=305" },
    bindStudent: async () => {
      throw { code: 40300, message: "未绑定家长身份,请联系管理员", data: null }
    }
  })
  await harness.load()
  harness.api.onInput({ detail: { value: "AbC_305" } })
  await harness.api.submitCode(harness.api.inviteCode.value)
  const html = await harness.render()

  assert.match(html, /绑定手机号以查看孩子信息/)
  assert.match(html, /园所已为你创建家长账号。授权微信手机号后，系统会自动匹配孩子的在园信息。/)
  assert.match(html, /去首页绑定手机号/)
  assert.doesNotMatch(html, /学号无效|未绑定家长身份/)

  harness.api.handleErrorAction()
  assert.equal(harness.storage.has("pending_route"), false)
  assert.deepEqual(harness.navigations.at(-1), ["switchTab", { url: "/pages/index/index" }])
})

test("成功卡展示服务端孩子姓名与班级，不定时跳转，进入首页使用 switchTab", async (t) => {
  const timers = []
  t.mock.method(globalThis, "setTimeout", (handler) => { timers.push(handler); return 1 })
  t.mock.method(globalThis, "clearTimeout", () => {})
  const harness = createBindHarness(t)
  await harness.load()
  harness.api.onInput({ detail: { value: "AbC_Success" } })
  await harness.api.submitCode(harness.api.inviteCode.value)
  const html = await harness.render()

  assert.match(html, /绑定成功/)
  assert.match(html, /乐乐/)
  assert.match(html, /小一班/)
  assert.match(html, /孩子的通知、成长记录与接送信息已经出现在首页。/)
  assert.match(html, /进入首页/)
  assert.doesNotMatch(html, /正在返回|绑定中/)
  assert.equal(timers.length, 0)
  assert.equal(harness.navigations.length, 0)

  harness.api.goHome()
  assert.deepEqual(harness.navigations.at(-1), ["switchTab", { url: "/pages/index/index" }])
})

test("404 使用 B 没找到文案；重新输入延后到 tap 结束后聚焦且聚焦后复位", async (t) => {
  const harness = createBindHarness(t, {
    bindStudent: async () => { throw { code: 40400, message: "内部查询细节" } }
  })
  await harness.load()
  harness.api.onInput({ detail: { value: "NotFound_1" } })
  await harness.api.submitCode(harness.api.inviteCode.value)
  assert.match(await harness.render(), /没有找到这个学号/)

  const { timers } = captureFocusTimers(t)
  harness.api.handleErrorAction()
  assert.equal(harness.api.inviteCode.value, "")
  assert.equal(harness.api.error.value, null)
  assert.equal(harness.api.focusInvite.value, false)
  assert.equal(timers.length, 1)
  assert.equal(timers[0].delay, 150)

  timers[0].handler()
  assert.equal(harness.api.focusInvite.value, true)
  harness.api.onFocus()
  assert.equal(harness.api.focused.value, true)
  assert.equal(harness.api.focusInvite.value, false)
  harness.unload()
})

test("409 使用 B 已绑定文案；换个学号延后到 tap 结束后聚焦", async (t) => {
  const harness = createBindHarness(t, {
    bindStudent: async () => { throw { code: 40900, message: "内部绑定细节" } }
  })
  await harness.load()
  harness.api.onInput({ detail: { value: "Bound_1" } })
  await harness.api.submitCode(harness.api.inviteCode.value)
  assert.match(await harness.render(), /你已经绑定过这个孩子/)

  const { timers } = captureFocusTimers(t)
  harness.api.handleErrorAction()
  assert.equal(harness.api.inviteCode.value, "")
  assert.equal(harness.api.error.value, null)
  assert.equal(harness.api.focusInvite.value, false)
  assert.equal(timers.length, 1)
  assert.equal(timers[0].delay, 150)

  timers[0].handler()
  assert.equal(harness.api.focusInvite.value, true)
  harness.api.onFocus()
  assert.equal(harness.api.focusInvite.value, false)
  harness.unload()
})

test("重复重新输入取消前一个聚焦定时器，只执行最新请求", async (t) => {
  const harness = createBindHarness(t, {
    bindStudent: async () => { throw { code: 40400, message: "内部查询细节" } }
  })
  await harness.load()
  harness.api.onInput({ detail: { value: "NotFound_4" } })
  await harness.api.submitCode(harness.api.inviteCode.value)

  const { timers, cleared } = captureFocusTimers(t)
  harness.api.refill()
  harness.api.refill()
  assert.equal(timers.length, 2)
  assert.deepEqual(cleared, [1])

  timers[1].handler()
  assert.equal(harness.api.focusInvite.value, true)
  harness.unload()
})

test("定时聚焦前用户已手动聚焦则不重复请求", async (t) => {
  const harness = createBindHarness(t, {
    bindStudent: async () => { throw { code: 40400, message: "内部查询细节" } }
  })
  await harness.load()
  harness.api.onInput({ detail: { value: "NotFound_3" } })
  await harness.api.submitCode(harness.api.inviteCode.value)

  const { timers } = captureFocusTimers(t)
  harness.api.handleErrorAction()
  harness.api.onFocus()
  timers[0].handler()
  assert.equal(harness.api.focused.value, true)
  assert.equal(harness.api.focusInvite.value, false)
  harness.unload()
})

test("页面卸载取消尚未执行的重新输入聚焦", async (t) => {
  const harness = createBindHarness(t, {
    bindStudent: async () => { throw { code: 40400, message: "内部查询细节" } }
  })
  await harness.load()
  harness.api.onInput({ detail: { value: "NotFound_2" } })
  await harness.api.submitCode(harness.api.inviteCode.value)

  const { timers, cleared } = captureFocusTimers(t)
  harness.api.handleErrorAction()
  assert.equal(timers.length, 1)
  harness.unload()
  assert.deepEqual(cleared, [1])
  assert.equal(harness.api.focusInvite.value, false)
})

test("通用 500 使用学号无效 B 态；重新输入清空表单并请求聚焦", async (t) => {
  const harness = createBindHarness(t, {
    bindStudent: async () => { throw { statusCode: 500, message: "SQL 语句内部细节" } }
  })
  await harness.load()
  harness.api.onInput({ detail: { value: "Server_500" } })
  await harness.api.submitCode(harness.api.inviteCode.value)
  const html = await harness.render()

  assert.match(html, /学号无效/)
  assert.match(html, /请向班级老师确认孩子的学号，或重新输入。/)
  assert.match(html, /重新输入/)
  assert.doesNotMatch(html, /绑定失败|暂时无法绑定孩子|SQL 语句内部细节/)

  const { timers } = captureFocusTimers(t)
  harness.api.handleErrorAction()
  assert.equal(harness.api.inviteCode.value, "")
  assert.equal(harness.api.error.value, null)
  assert.equal(timers.length, 1)
  assert.equal(timers[0].delay, 150)
  harness.unload()
})

test("网络错误使用 B 文案；重试保留输入并重新提交", async (t) => {
  let attempts = 0
  const harness = createBindHarness(t, {
    bindStudent: async () => {
      attempts += 1
      if (attempts === 1) throw { message: "网络异常" }
      return SUCCESS
    }
  })
  await harness.load()
  harness.api.onInput({ detail: { value: "Retry_1" } })
  await harness.api.submitCode(harness.api.inviteCode.value)
  assert.match(await harness.render(), /网络不稳定/)
  harness.api.handleErrorAction()
  await flush()
  assert.equal(attempts, 2)
  assert.deepEqual(harness.calls.filter(([name]) => name === "bindStudent"), [
    ["bindStudent", "Retry_1"],
    ["bindStudent", "Retry_1"]
  ])
  assert.match(await harness.render(), /乐乐/)
})

test("绑定 API 保持唯一请求形状 { student_no }", () => {
  const apiSource = readFileSync(join(HERE, "../src/api/parent-student.js"), "utf8")
  assert.match(apiSource, /url:\s*["']\/parent\/students\/bind["']/)
  assert.match(apiSource, /data:\s*\{\s*student_no:\s*studentNo\s*\}/)
  assert.doesNotMatch(apiSource, /invite_code/)
})
