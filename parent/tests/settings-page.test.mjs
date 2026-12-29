import test from "node:test"
import { parentForegroundSession } from "./dedicated-fixture.mjs"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { compileScript, compileTemplate, parse } from "@vue/compiler-sfc"
import * as vue from "vue"
import { renderToString } from "@vue/server-renderer"

const vueBindings = Object.fromEntries(
  Object.entries(vue).filter(([key]) => /^[A-Za-z_$][\w$]*$/.test(key))
)
const HERE = dirname(fileURLToPath(import.meta.url))
const PAGE_FILE = join(HERE, "../src/pages/settings/index.vue")
const source = readFileSync(PAGE_FILE, "utf8")
const { descriptor } = parse(source, { filename: PAGE_FILE })
const compiledScript = compileScript(descriptor, { id: "parent-settings-page-test" })
const compiledPage = compiledScript.content
  .replace(/^import\s+[\s\S]*?\s+from\s+["'][^"']+["'];?\s*$/gm, "")
  .replace("export default", "return")
const templateSource = compileTemplate({
  source: descriptor.template.content,
  filename: PAGE_FILE,
  id: "parent-settings-page-test",
  compilerOptions: { bindingMetadata: compiledScript.bindings }
}).code
const templateBindings = { ...vueBindings }
const templateImport = templateSource.match(/^import\s*\{([^}]*)\}\s+from\s+["']vue["']/m)
for (const specifier of templateImport?.[1].split(",") || []) {
  const [imported, local] = specifier.trim().split(/\s+as\s+/)
  if (imported) templateBindings[local || imported] = vueBindings[imported]
}
const compiledTemplate = templateSource
  .replace(/^import\s+[\s\S]*?\s+from\s+["'][^"']+["'];?\s*$/gm, "")
  .replace("export function render", "return function render")

const flush = () => new Promise((resolve) => setImmediate(resolve))

const SETTINGS = {
  notification: {
    notice_push: true,
    leave_push: true,
    pickup_push: true,
    growth_push: true,
    task_push: false,
    announcement_push: true
  },
  privacy: {
    show_phone_to_teacher: true,
    allow_class_share: false,
    allow_external_share: false
  }
}

function createSettingsHarness(t, overrides = {}) {
  let loadHandler
  const updates = []
  const toasts = []
  const previousUni = globalThis.uni
  globalThis.uni = {
    showToast(options) { toasts.push(options) }
  }
  t.after(() => {
    if (previousUni === undefined) delete globalThis.uni
    else globalThis.uni = previousUni
  })

  const DnaPage = {
    props: ["bottomSpace", "maxWidth"],
    render() { return vue.h("main", this.$slots.default?.()) }
  }
  const bindings = {
    ...vueBindings,
    parentSession: null,
    onLoad(handler) { loadHandler = handler },
    ensureLogin: async () => {},
    clearAuth: () => {},
    fetchSettings: async () => ({ data: overrides.settings || SETTINGS }),
    normalizeSettings: (data) => data || SETTINGS,
    updateSettings: async (payload) => { updates.push(payload) },
    logout: async () => {},
    DnaPage,
    ...overrides.bindings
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
    updates,
    toasts,
    render,
    load: async () => { loadHandler?.(); await flush() }
  }
}

test("专属设置退出后平台跳转失败，先显式重试再回前台，不重新退出", async t => {
  const { parentSession, foreground } = parentForegroundSession([{ id: 7 }])
  let calls = 0
  const h = createSettingsHarness(t, { bindings: {
    parentSession, clearAuth: () => parentSession.clear(), logout: async () => { calls++ }
  } })
  uni.showModal = opts => opts.success({ confirm: true })
  const routes = []
  uni.reLaunch = o => {
    routes.push(o.url)
    if (routes.length < 3) o.fail?.()
    o.complete?.()
  }
  await h.api.handleLogout()
  assert.equal(parentSession.token, "")
  assert.equal(parentSession.retryAuthRedirect(uni), true)
  await foreground()
  await foreground()
  assert.deepEqual(routes, Array(3).fill("/pages/auth/login"))
  assert.equal(calls, 1)
  assert.equal(parentSession.takeAutomaticLogin(), false)
})

test("专属设置退出同步失败的迟到提示不打扰新登录", async t => {
  const { parentSession } = parentForegroundSession([{ id: 7 }])
  const h = createSettingsHarness(t, { bindings: {
    parentSession, clearAuth: () => parentSession.clear(), logout: async () => { throw new Error("offline") }
  } })
  uni.showModal = opts => opts.success({ confirm: true })
  uni.reLaunch = o => o.complete()
  let remind
  t.mock.method(globalThis, "setTimeout", fn => { remind = fn })
  await h.api.handleLogout()
  parentSession.acceptLogin({ token: "new", refresh_token: "next", user: { id: 6, roles: [] } })
  remind()
  assert.deepEqual(h.toasts, [])
})

test("共享设置退出继续回登录页，平台完成后才提示同步失败", async t => {
  const h = createSettingsHarness(t, { bindings: { logout: async () => { throw new Error("offline") } } })
  uni.showModal = opts => opts.success({ confirm: true })
  let launch
  uni.reLaunch = o => { launch = o }
  t.mock.method(globalThis, "setTimeout", fn => fn())
  await h.api.handleLogout()
  assert.equal(launch.url, "/pages/auth/login")
  assert.deepEqual(h.toasts, [])
  launch.complete()
  assert.equal(h.toasts[0].title, "已清除本地登录，请重新登录")
})

test("专属退出结果迟到时保留新登录身份", async t => {
  const parentSession = { version: 1 }
  const h = createSettingsHarness(t, { bindings: {
    parentSession, logout: async () => { parentSession.version++ },
    clearAuth() { assert.fail("不能清除新会话") }
  } })
  globalThis.uni.showModal = opts => opts.success({ confirm: true })
  await h.api.handleLogout()
})

test("专属班内共享仅展示当前已选择孩子的授权", async (t) => {
  const h = createSettingsHarness(t, {
    settings: { ...SETTINGS, class_share: [{ student_id: 7 }, { student_id: 8 }] },
    bindings: { parentSession: { studentId: 8 } }
  })
  await h.load()
  assert.deepEqual(h.api.shareChildren.value.map(item => item.student_id), [8])
})

test("园所通知是独立分类，关闭时只提交 notice_push", async (t) => {
  const h = createSettingsHarness(t)
  await h.load()
  const html = await h.render()
  assert.match(html, /园所通知/)
  assert.match(html, /各类提醒可单独设置/)
  assert.doesNotMatch(html, /通知推送/)
  assert.match(source, /key: "notice_push", label: "园所通知"/)
  await h.api.onSwitchChange("notification", "notice_push", { detail: { value: false } })
  assert.deepEqual(h.updates, [{ notification: { notice_push: false } }])
})

test("旧开关不作为授权依据，缺少逐孩授权记录时不允许开启",async t=>{
 const h=createSettingsHarness(t)
 await h.load()
 const html=await h.render()
 assert.match(html,/班内共享/)
 assert.doesNotMatch(html,/常开|无法关闭|同意共享/)
 assert.equal((html.match(/<switch\b/g)||[]).length,7)
})

test("按孩子确认，取消不提交，撤回只提交当前孩子的版本",async t=>{
 const first={student_id:1,name:"小甲",allowed:false,effective:false,revision:"a"}
 const second={student_id:2,name:"小乙",allowed:true,effective:false,revision:"b"}
 const h=createSettingsHarness(t,{settings:{...SETTINGS,class_share:[first,second]}})
 await h.load()
 const html=await h.render()
 assert.match(html,/小甲/)
 assert.match(html,/等待其他监护人/)
 uni.showModal=opts=>opts.success({confirm:false})
 await h.api.chooseShare(first)
 assert.equal(h.updates.length,0)
 uni.showModal=opts=>opts.success({confirm:true})
 await h.api.chooseShare(first)
 assert.deepEqual(h.updates[0],{class_share:{student_id:1,allowed:true,revision:"a"}})
 await h.api.chooseShare(second)
 assert.deepEqual(h.updates[1],{class_share:{student_id:2,allowed:false,revision:"b"}})
})

test("设置页写入手机号可见性时只提交该键，不写兼容字段 allow_class_share", async (t) => {
  const harness = createSettingsHarness(t)
  await harness.load()

  await harness.api.onSwitchChange("privacy", "show_phone_to_teacher", {
    detail: { value: false }
  })

  assert.deepEqual(harness.updates, [{ privacy: { show_phone_to_teacher: false } }])
  assert.equal(JSON.stringify(harness.updates).includes("allow_class_share"), false)
})

test("设置页只解释未接入能力，版本状态以微信结果为准", async t => {
  const h = createSettingsHarness(t)
  await h.load()
  h.api.toggleDisclosure("quiet")
  assert.match(await h.render(), /暂不支持按时段免打扰/)
  h.api.toggleDisclosure("delete")
  assert.match(await h.render(), /退出登录会保留账号/)
  h.api.checkUpdate()
  assert.match(await h.render(), /无法获取版本信息/)
  const callbacks = []
  globalThis.uni.getUpdateManager = () => ({ onCheckForUpdate: cb => callbacks.push(cb) })
  h.api.checkUpdate()
  h.api.checkUpdate()
  assert.equal(callbacks.length, 1)
  assert.match(await h.render(), /正在等待微信/)
  callbacks[0]({hasUpdate:true})
  assert.match(await h.render(), /有新版本/)
  callbacks[0]({hasUpdate:false})
  assert.match(await h.render(), /已是最新版本/)
  assert.deepEqual(h.updates, [])
})
