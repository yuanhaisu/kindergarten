import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { nextTick, ref, watchPostEffect } from "vue"
import { createParentSession } from "../src/utils/dedicatedSession.mjs"
import { parentBrand } from "../src/utils/dedicatedBrand.mjs"
import { parentHttp } from "./dedicated-fixture.mjs"

const app = { name: "小松幼儿园", app_id: "demo", role: "parent", environment: "staging", release_version: "2.0", kindergarten_id: 17 }
test("专属品牌只用本地包内 Logo 和七色点缀，文字与主要按钮保持 DNA 配色", () => {
  const safe = { ...app, color: "#173220", logo: "/static/dedicated/logo.png" }
  for (const color of ["#F97316", "#FF8A3D", "#E8A23A", "#C36540", "#5C7359", "#173220", "#3B82F6"]) {
    const brand = parentBrand({ ...safe, color })
    assert.equal(brand.color, color)
    assert.equal(brand.name, app.name)
    assert.equal(brand.logo, safe.logo)
  }
  assert.equal(parentBrand(null), null)
  assert.throws(() => parentBrand({ ...safe, color: "red" }))
  assert.throws(() => parentBrand({ ...safe, logo: "https://invalid.example/remote.png" }))
})

function runtime({ fetchStudents = async () => ({ data: { list: [] } }), defer = fn => fn(), launch } = {}) {
  const info = { appId: "demo", envVersion: "trial" }
  const session = createParentSession(app, {}, () => info)
  const routes = []
  const callbacks = {}
  const bindings = {
    parentSession: session,
    App: {}, createSSRApp: () => ({ mixin() {} }), nextTick,
    onLaunch(fn) { callbacks.launch = fn },
    onShow(fn) { callbacks.show = fn },
    uni: {
      onNetworkStatusChange(fn) {
        assert.equal(callbacks.network, undefined, "整个进程只注册一次")
        callbacks.network = fn
      },
      closePreviewImage() { callbacks.closed = (callbacks.closed || 0) + 1 },
      reLaunch(options) { routes.push(options.url); return launch?.(options) }
    },
    wx: { loadFontFace() {} }, serifFontBase64: "", latinSerifFontBase64: "",
    setTimeout: defer, fetchStudents,
    ensureLogin: async () => { throw { code: "LOGIN_REQUIRED" } },
    isPublicCode() { assert.fail("不走共享园所入口") },
    parseScenePublicCode() { assert.fail("不走共享园所入口") }
  }
  const body = readFileSync(new URL("../src/App.vue", import.meta.url), "utf8")
    .split("<script setup>")[1].split("</script>")[0]
    .replace(/^import\s+[\s\S]*?\s+from\s+["'][^"']+["'];?\s*$/gm, "")
  const scenes = readFileSync(new URL("../src/utils/entryScene.mjs", import.meta.url), "utf8")
    .replace(/^import\s+[\s\S]*?\s+from\s+["'][^"']+["'];?\s*$/gm, "")
    .replace(/^export /gm, "")
  const main = readFileSync(new URL("../src/main.js", import.meta.url), "utf8")
    .replace(/^import\s+[\s\S]*?\s+from\s+["'][^"']+["'];?\s*$/gm, "")
    .replace(/^export /gm, "")
  new Function(...Object.keys(bindings), scenes + "\n" + main + "\ncreateApp()\n" + body)(...Object.values(bindings))
  return { session, routes, callbacks, info, platform: bindings.uni }
}

function signIn(session, id = 7, userId = 1) {
  session.acceptLogin({
    token: "demo", refresh_token: "next",
    user: { id: userId, roles: [{ role: "parent", kindergarten_id: 17 }] }
  })
  session.setConsent(true)
  session.restoreStudents([{ id }])
}

function foregroundRoster(launch) {
  const requests = []
  const state = runtime({ launch, fetchStudents: () => api.fetchStudents() })
  const { session, callbacks, platform } = state
  platform.request = options => requests.push(options)
  const api = parentHttp(app, session, platform)
  callbacks.launch({ path: "pages/auth/login" })
  callbacks.show({})
  signIn(session)
  callbacks.show({})
  assert.deepEqual(requests.map(r => r.url), ["/api/parent/students"])
  const removeStudent = () => requests[0].success({
    statusCode: 200, data: { code: 0, data: { list: [{ id: 8 }] } }
  })
  return { ...state, requests, removeStudent }
}

test("回前台名册移除孩子时立即撤权，视图更新后才跳登录，失败后只在再次回前台重试", async t => {
  const draft = ref("未发送的回复")
  let displayed
  const atLaunch = []
  // 区分已清空的响应式值与 Vue 更新完成后才反映出来的值。
  t.after(watchPostEffect(() => { displayed = draft.value }))
  await nextTick()
  const { session, callbacks, routes, requests, removeStudent } = foregroundRoster(options => {
    atLaunch.push(displayed)
    if (atLaunch.length === 1) options.fail({ errMsg: "reLaunch:fail synthetic" })
    else options.success()
    options.complete()
  })
  session.onMediaInvalidated(() => { draft.value = "" })
  removeStudent()
  assert.equal(session.studentId, null)
  assert.equal(session.token, "")
  assert.equal(draft.value, "")
  assert.equal(displayed, "未发送的回复")
  await nextTick()
  assert.deepEqual(atLaunch, [""])
  callbacks.show({})
  callbacks.show({})
  await nextTick()
  assert.deepEqual(atLaunch, ["", ""])
  assert.deepEqual(routes, ["/pages/auth/login", "/pages/auth/login"])
  assert.equal(requests.length, 1)
})

test("名册失效后的视图更新期间换了家长，旧跳转不能打断新身份", async () => {
  const { session, routes, removeStudent } = foregroundRoster()
  removeStudent()
  signIn(session, 9, 2)
  await nextTick()
  assert.deepEqual(routes, [])
  assert.equal(session.authRedirectPending, false)
  assert.equal(session.user.id, 2)
  assert.equal(session.studentId, 9)
  assert.equal(session.consented, true)
})

test("名册失效后在视图更新前断网，复网只恢复登录页，不自动换码", async () => {
  const { session, routes, callbacks, removeStudent } = foregroundRoster(options => options.success())
  removeStudent()
  callbacks.network({ isConnected: false })
  await nextTick()
  assert.deepEqual(routes, [])
  callbacks.network({ isConnected: true })
  callbacks.network({ isConnected: true })
  assert.deepEqual(routes, ["/pages/auth/login"])
  assert.equal(session.takeAutomaticLogin(), false)
})

test("断网跳登录失败时不回填旧媒体，复网失败后可回前台恢复，不循环重试", async () => {
  let attempt = 0
  const { callbacks, routes, session } = runtime({
    launch(options) {
      attempt++
      // uni 在无回调模式下会返回被拒绝的 Promise，回调模式则依次通知 fail 和 complete。
      if (attempt === 1 && options.fail) {
        options.fail({ errMsg: "reLaunch:fail synthetic" })
        options.complete?.()
        return
      }
      if (attempt <= 2) return Promise.reject(new Error("reLaunch:fail synthetic"))
      options.success?.()
      options.complete?.()
    }
  })
  callbacks.launch({ path: "pages/auth/login" })
  callbacks.show({})
  signIn(session)
  const before = session.version
  let cleared = 0
  session.onMediaInvalidated(() => { cleared++ })
  callbacks.network({ isConnected: false })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(cleared, 1)
  assert.equal(session.token, "")
  assert.throws(() => session.checkMedia(before), { code: "SESSION_CHANGED" })
  callbacks.show({})
  assert.deepEqual(routes, ["/pages/auth/login"])
  callbacks.network({ isConnected: true })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(routes.length, 2)
  callbacks.show({})
  callbacks.show({})
  assert.deepEqual(routes, Array(3).fill("/pages/auth/login"))
  assert.equal(session.studentId, null)
  assert.equal(session.entry.take(), "")
  assert.equal(session.takeAutomaticLogin(), true)
})

test("401 清会话和跳转失败先于离线通知时，复网只恢复登录页，不自动换码", () => {
  const { callbacks, routes, session, platform } = runtime({ launch(options) { options.fail() } })
  callbacks.launch({ path: "pages/auth/login" })
  callbacks.show({})
  signIn(session)
  session.clear()
  session.redirectToAuth(platform)
  callbacks.network({ isConnected: false })
  callbacks.network({ isConnected: true })
  callbacks.network({ isConnected: true })
  assert.deepEqual(routes, Array(2).fill("/pages/auth/login"))
  assert.equal(session.takeAutomaticLogin(), false)
  assert.equal(session.token, "")
})

test("旧门禁导航失败晚于新入口，不能干扰新园内任务或触发自动重跳", () => {
  const attempts = []
  const { callbacks, routes, session } = runtime({ launch(options) { attempts.push(options) } })
  callbacks.launch({ path: "pages/tasks/detail", query: { id: "6" } })
  callbacks.show({})
  callbacks.show({ path: "pages/tasks/detail", query: { id: "7" } })
  attempts[1].success()
  attempts[0].fail()
  attempts[0].complete()
  callbacks.show({})
  assert.deepEqual(routes, Array(2).fill("/pages/auth/login"))
  assert.equal(session.entry.take(), "/pages/tasks/detail?id=7")
})

test("原页断网立即撤下内容和会话，复网不依赖 onShow，只拉起一次完整登录重验", () => {
  const { session, routes, callbacks } = runtime()
  callbacks.launch({ path: "pages/auth/login" })
  callbacks.show({})
  session.takeAutomaticLogin()
  signIn(session)
  session.cache.setStorageSync("entitlement_cache", { modules: ["growth"] })
  const version = session.version
  callbacks.network({ isConnected: true })
  assert.equal(session.version, version)
  callbacks.network({ isConnected: false })
  assert.equal(session.user, null)
  assert.equal(session.token, "")
  assert.equal(session.refreshToken, "")
  assert.equal(session.studentId, null)
  assert.equal(session.canChoose(7), false)
  assert.equal(session.consented, false)
  assert.equal(session.cache.getStorageSync("entitlement_cache"), undefined)
  assert.throws(() => session.checkMedia(version), { code: "SESSION_CHANGED" })
  assert.equal(session.takeAutomaticLogin(), false)
  callbacks.network({ isConnected: false })
  callbacks.show({ path: "pages/growth/detail", query: { id: "11" } })
  assert.equal(callbacks.closed, 1)
  assert.deepEqual(routes, ["/pages/auth/login"])
  callbacks.network({ isConnected: true })
  callbacks.network({ isConnected: true })
  assert.deepEqual(routes, ["/pages/auth/login", "/pages/auth/login"])
  assert.equal(session.takeAutomaticLogin(), true)
  assert.equal(session.takeAutomaticLogin(), false)
  assert.equal(session.entry.take(), "")
  assert.equal(session.studentId, null)
})

for (const id of [7, 8]) {
  test("复网同一账号需核对中断前选择，不能采用另一位唯一孩子 " + id, () => {
    const { session, callbacks } = runtime()
    callbacks.launch({ path: "pages/auth/login" })
    callbacks.show({})
    signIn(session, 7)
    callbacks.network({ isConnected: false })
    assert.equal(session.studentId, null)
    callbacks.network({ isConnected: true })
    signIn(session, id)
    assert.equal(session.studentId, id === 7 ? 7 : null)
  })
}

test("未登录断网取消在途换码，连续网络信号和回前台不会自动重登", () => {
  const { session, routes, callbacks } = runtime()
  callbacks.launch({ path: "pages/auth/login" })
  callbacks.show({})
  session.takeAutomaticLogin()
  const version = session.version
  callbacks.network({ isConnected: false })
  assert.notEqual(session.version, version)
  callbacks.show({})
  callbacks.network({ isConnected: true })
  callbacks.network({ isConnected: true })
  assert.deepEqual(routes, [])
  assert.equal(session.takeAutomaticLogin(), false)
})

test("重复回前台共用在途复核，离线前的旧响应和延迟导航不干扰后来登录的孩子", async () => {
  const deferred = []
  const checks = []
  const { session, routes, callbacks } = runtime({
    fetchStudents: () => new Promise(resolve => checks.push(resolve)),
    defer: fn => deferred.push(fn)
  })
  callbacks.launch({ path: "pages/auth/login" })
  callbacks.show({})
  signIn(session)
  callbacks.show({})
  callbacks.show({})
  assert.equal(checks.length, 1)
  callbacks.network({ isConnected: false })
  signIn(session, 9)
  assert.equal(session.studentId, null)
  session.choose(9, { id: 9 })
  callbacks.network({ isConnected: true })
  checks[0]({ data: { list: [] } })
  await new Promise(resolve => setImmediate(resolve))
  deferred.forEach(fn => fn())
  assert.deepEqual(routes, [])
  assert.equal(session.studentId, 9)
  assert.equal(session.consented, true)
  callbacks.show({})
  assert.equal(checks.length, 2)
  checks[1]({ data: { list: [{ id: 9 }] } })
})

test("冷启动只处理一次入口，热启动重新核验，未核验前清空当前活动孩子", async () => {
  const { session, routes, callbacks } = runtime()
  const options = { path: "pages/tasks/detail", query: { id: "6" } }
  callbacks.launch(options)
  await callbacks.show(options)
  assert.deepEqual(routes, ["/pages/auth/login"])
  assert.equal(session.entry.take(), "/pages/tasks/detail?id=6")
  session.acceptLogin({ token: "demo", refresh_token: "next", user: { id: 1, roles: [{ role: "parent", kindergarten_id: 17 }] } })
  session.setConsent(true)
  session.restoreStudents([{ id: 1 }])
  await callbacks.show({ query: { scene: "kg_ace" } })
  assert.equal(session.studentId, null)
  assert.equal(session.consented, false)
  assert.equal(session.entry.publicCode, "ace")
  assert.equal(routes.length, 2)
})

test("回前台发现之前的选择已撤销，清空选择并返回登录页重验名单", async () => {
  const { session, routes, callbacks } = runtime()
  callbacks.launch({})
  await callbacks.show({})
  session.acceptLogin({ token: "demo", refresh_token: "next", user: { id: 1, roles: [{ role: "parent", kindergarten_id: 17 }] } })
  session.setConsent(true)
  session.restoreStudents([{ id: 1 }])
  await callbacks.show({})
  assert.equal(session.studentId, null)
  assert.equal(routes.length, 2)
})
