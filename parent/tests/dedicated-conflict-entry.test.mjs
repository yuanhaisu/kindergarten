import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"
import { computed, ref } from "vue"
import { toPhoneBindError } from "../src/utils/authErrors.mjs"
import { bindParentDraft } from "../src/utils/dedicatedDraft.mjs"
import { createParentGate } from "../src/utils/dedicatedGate.mjs"
import { createParentSession } from "../src/utils/dedicatedSession.mjs"
import { clearEntitlementCache } from "../src/utils/entitlement-cache.mjs"
import { isPublicCode, parseScenePublicCode } from "../src/utils/scene.mjs"

const read = path => readFileSync(new URL("../src/" + path, import.meta.url), "utf8")
const plain = source => source
  .replace(/^import\s+[\s\S]*?\s+from\s+["'][^"']+["'];?\s*$/gm, "")
  .replace(/^export /gm, "")
const loginSource = plain(read("utils/login.js"))
const entrySource = plain(read("utils/entryScene.mjs"))
const authSource = plain(read("utils/auth.js"))
const loginPageSource = plain(read("pages/auth/login.vue").match(/<script setup>([\s\S]*?)<\/script>/)[1])

function execute(source, bindings, exports) {
  return new Function(...Object.keys(bindings), source + "\nreturn {" + exports + "}")(...Object.values(bindings))
}

const app = {
  role: "parent", app_id: "fixture-parent", peer_app_id: "fixture-teacher",
  kindergarten_id: 17, release_version: "2.0", environment: "staging"
}
const loginPage = "/pages/auth/login"
const taskCode = id => ({ scene: 1047, path: "pages/index/index", query: { scene: "t%3D" + id } })
const taskCard = {
  scene: 1037, path: "pages/tasks/detail", query: { id: "24" }, referrerInfo: { appId: app.peer_app_id }
}
const schoolCode = { scene: 1047, path: "pages/index/index", query: { scene: "kg%5Fabc123" } }
const genericConflict = {
  title: "微信身份需要核实", detail: "请联系园所管理员核实微信身份", terminal: true
}
const privateConflict = "fixture private conflict detail"
async function conflictResponse() {
  throw { code: 40900, message: privateConflict }
}
function identity(id, policy = "fixture-policy") {
  return { data: {
    token: "demo-" + id, refresh_token: "next-" + id,
    current_policy_version: policy, user: { id, roles: [{ role: "parent", kindergarten_id: 17 }] }
  } }
}

function harness({ shared = false, response = conflictResponse } = {}) {
  const calls = { wx: [], login: [], binding: [], consent: [], students: [], schools: [], routes: [] }
  const storage = new Map()
  const timers = []
  let stack = []
  let delayNavigation = false
  const inFlight = []
  const setTimeout = callback => timers.push(callback)
  let networkChange
  let pendingPage
  let unload
  let binding = async () => assert.fail("已绑定身份不应重新绑定")
  let responder = response
  let students = async () => ({ data: { list: [{ id: auth.getUser().id + 100 }] } })
  let policy = "fixture-policy"
  let view
  const uni = {
    getStorageSync: key => storage.get(key),
    setStorageSync: (key, value) => storage.set(key, value),
    removeStorageSync: key => storage.delete(key),
    onNetworkStatusChange(callback) { networkChange = callback },
    login(options) {
      const code = "fixture-wx-" + (calls.wx.length + 1)
      calls.wx.push(code)
      options.success({ code })
    },
    reLaunch({ url, success }) {
      calls.routes.push(url)
      const finish = () => {
        stack = [{ route: url.slice(1).split("?")[0] }]
        success?.()
        if (url === loginPage) mountLoginPage()
      }
      if (delayNavigation) inFlight.push(finish)
      else finish()
    }
  }
  const parentSession = shared ? null : createParentSession(app, uni, () => ({ appId: app.app_id, envVersion: "trial" }))
  const platform = { uni, parentSession, clearEntitlementCache }
  const auth = execute(authSource, platform, "getToken, getUser, getSessionVersion, setToken, setRefreshToken, setUser, clearAuth")
  const http = {
    async wxCodeLogin({ code }) {
      calls.login.push(code)
      return responder()
    },
    async getConsentStatus() {
      calls.consent.push(auth.getToken())
      return { data: { consented: true, policy_version: policy } }
    },
    async fetchMyKindergartens() {
      calls.schools.push(auth.getToken())
      return { data: [{ kindergarten_id: 17, public_code: "abc123" }] }
    },
    fetchStudents() {
      calls.students.push(auth.getToken())
      return students()
    }
  }
  const login = execute(loginSource, { ...platform, ...http, ...auth },
    "silentLogin, ensureLogin, getIdentityConflict, toLoginError, ensureConsent")
  const entry = execute(entrySource, {
    ...platform, ...login, setTimeout, isPublicCode, parseScenePublicCode, getCurrentPages: () => stack
  }, "registerSchoolEntry, captureEntryScene")
  if (!shared) entry.registerSchoolEntry(http.fetchStudents)

  function mountLoginPage() {
    unload?.()
    let load
    view = execute(loginPageSource, {
      ...platform, ...auth, ...http, ...login, computed, ref, createParentGate, setTimeout,
      school: { name: "测试园" },
      onLoad(callback) { load = callback },
      onUnload(callback) { unload = callback },
      toPhoneBindError,
      bindParentPhone(code, args) {
        calls.binding.push([code, args])
        return binding()
      },
      switchStudent: async () => assert.fail("单一孩子无需手动选择"),
      fetchTaskDetail: async () => assert.fail("单一孩子由目标页加载任务")
    }, "loginError, authorizePhone")
    pendingPage = load()
  }

  function flushNavigation() {
    while (timers.length) timers.shift()()
    return pendingPage
  }

  return {
    ...login, calls, parentSession, flushNavigation,
    respondWith(callback) { responder = callback },
    respondWithStudents(callback) { students = callback },
    viewError() { return view.loginError.value },
    bind(respond) {
      binding = respond
      return view.authorizePhone({ detail: { code: "fixture-phone" } })
    },
    reopen() { parentSession.redirectToAuth(uni); return flushNavigation() },
    recheckPolicy(next) { policy = next; return this.reopen() },
    launch(options = taskCode(8)) {
      entry.captureEntryScene(options, uni)
      entry.captureEntryScene(options, uni)
      return flushNavigation()
    },
    setStack(...routes) { stack = routes.map(route => ({ route })) },
    queueShow(options) { entry.captureEntryScene(options, uni) },
    holdNavigation() { delayNavigation = true },
    finishNavigation() { inFlight.shift()(); return pendingPage },
    show(options = {}) {
      entry.captureEntryScene(options, uni)
      return flushNavigation()
    },
    network(isConnected) {
      networkChange({ isConnected })
      return flushNavigation()
    }
  }
}

for (const [name, stack, launch, destination] of [
  ["请假", ["pages/leave/index", "pages/leave/create"], taskCard, "/pages/tasks/detail?id=24"],
  ["接送人", ["pages/pickup/authorized", "pages/pickup/authorized-create"], taskCode(8), "/pages/tasks/detail?id=8"]
]) {
  test("普通前台带回旧任务入口时仍核对孩子并保留" + name + "草稿", async () => {
    const h = harness({ response: async () => identity(21) })
    await h.launch(launch)
    assert.deepEqual(h.calls.routes, [loginPage, destination])
    h.setStack(...stack)
    let draft = "未提交的表单内容"
    const canSubmit = bindParentDraft(h.parentSession, () => {}, () => { draft = "" })

    await h.show({ ...launch, scene: 1001 })

    assert.equal(draft, "未提交的表单内容")
    assert.equal(canSubmit(121), true)
    assert.deepEqual(h.calls.routes, [loginPage, destination])
    assert.deepEqual(h.calls.students, ["demo-21", "demo-21"])
    assert.equal(h.calls.login.length, 1)
  })
}

for (const [name, respond] of [
  ["关联撤销", async () => ({ data: { list: [{ id: 122 }] } })],
  ["权限变化", async () => ({ data: { list: [{ id: 121, album_read_only: true }, { id: 122 }] } })],
  ["名单请求失败", async () => { throw new Error("测试名单请求无响应") }]
]) {
  test("普通前台复核发现" + name + "时清除草稿并回到门禁", async () => {
    const h = harness({ response: async () => identity(21) })
    await h.launch(taskCard)
    h.setStack("pages/pickup/authorized", "pages/pickup/authorized-create")
    let draft = "未提交的接送人信息"
    const canSubmit = bindParentDraft(h.parentSession, () => {}, () => { draft = "" })
    h.respondWithStudents(respond)

    await h.show({ ...taskCard, scene: 1001 })
    await h.flushNavigation()

    assert.equal(draft, "")
    assert.equal(canSubmit(121), false)
    assert.equal(h.parentSession.studentId, null)
    assert.deepEqual(h.calls.routes, [loginPage, "/pages/tasks/detail?id=24", loginPage])
    assert.deepEqual(h.calls.students, ["demo-21", "demo-21", "demo-21"])
    assert.equal(h.calls.login.length, 1)
  })
}

test("普通前台的名单检查在途时只检查一次且不能覆盖新任务码", async () => {
  const h = harness({ response: async () => identity(21) })
  await h.launch(taskCard)
  h.setStack("pages/leave/index", "pages/leave/create")
  let finishCheck
  const checking = new Promise(resolve => { finishCheck = resolve })
  h.respondWithStudents(() => checking)
  await h.show({ ...taskCard, scene: 1001 })
  await h.show({ ...taskCard, scene: 1001 })
  assert.deepEqual(h.calls.students, ["demo-21", "demo-21"])
  assert.deepEqual(h.calls.routes, [loginPage, "/pages/tasks/detail?id=24"])

  h.respondWith(async () => identity(33))
  h.respondWithStudents(async () => ({ data: { list: [{ id: 133 }] } }))
  h.queueShow(taskCode(42))
  await h.show({ ...taskCard, scene: 1001 })
  finishCheck({ data: { list: [] } })
  await checking
  await h.flushNavigation()

  assert.deepEqual(h.calls.routes, [loginPage, "/pages/tasks/detail?id=24", loginPage, "/pages/tasks/detail?id=42"])
  assert.deepEqual(h.calls.students, ["demo-21", "demo-21", "demo-33"])
  assert.equal(h.parentSession.studentId, 133)
  assert.equal(h.calls.login.length, 2)
})

test("场景 1001 的真正冷启动仍核对并打开任务入口", async () => {
  const h = harness({ response: async () => identity(21) })
  await h.launch({ ...taskCard, scene: 1001 })
  assert.deepEqual(h.calls.routes, [loginPage, "/pages/tasks/detail?id=24"])
  assert.deepEqual(h.calls.students, ["demo-21"])
  assert.equal(h.calls.login.length, 1)
})

test("专属微信登录冲突后重复登录、普通回前台及网络恢复不再换码", async () => {
  const h = harness()
  await h.launch()
  await assert.rejects(h.silentLogin(), { code: 40900 })
  await assert.rejects(h.ensureLogin(), { code: 40900 })
  await h.show({ scene: 1001, path: "pages/auth/login", query: {} })
  await h.network(false)
  await h.network(true)
  await h.show()
  assert.deepEqual(h.calls.wx, ["fixture-wx-1"])
  assert.deepEqual(h.calls.login, h.calls.wx)
  assert.deepEqual(h.calls.routes, [loginPage])
  assert.deepEqual(h.calls.students, [])
  assert.doesNotMatch(JSON.stringify(h.getIdentityConflict()), /fixture private/)
  assert.deepEqual(h.toLoginError(h.getIdentityConflict()), genericConflict)
})

for (const [name, options, destination] of [
  ["本园老师任务卡", taskCard, "/pages/tasks/detail?id=24"],
  ["新任务码", taskCode(25), "/pages/tasks/detail?id=25"],
  ["本园园码", schoolCode, "/pages/index/index"]
]) {
  test("园方纠正后同一进程从" + name + "进入，使用新身份只换码一次", async () => {
    const h = harness()
    await h.launch()
    h.respondWith(async () => identity(33))
    await h.show(options)
    assert.ok(!h.getIdentityConflict())
    assert.deepEqual(h.calls.wx, ["fixture-wx-1", "fixture-wx-2"])
    assert.deepEqual(h.calls.login, h.calls.wx)
    assert.deepEqual(h.calls.consent, ["demo-33"])
    assert.deepEqual(h.calls.students, ["demo-33"])
    assert.deepEqual(h.calls.schools, name === "本园园码" ? ["demo-33"] : [])
    assert.equal(h.parentSession.user.id, 33)
    assert.deepEqual(h.calls.routes, [loginPage, loginPage, destination])
    assert.equal(await h.ensureLogin(), true)
    assert.equal(h.calls.wx.length, 2)
  })
}

test("再次明确进入仍冲突时停在新冲突，不随前台或网络变化重试", async () => {
  const h = harness()
  await h.launch()
  await h.show(taskCard)
  await h.show()
  await h.network(false)
  await h.network(true)
  await assert.rejects(h.silentLogin(), { code: 40900 })
  await assert.rejects(h.ensureLogin(), { code: 40900 })
  assert.deepEqual(h.calls.wx, ["fixture-wx-1", "fixture-wx-2"])
  assert.deepEqual(h.calls.login, h.calls.wx)
  assert.deepEqual(h.toLoginError(h.getIdentityConflict()), genericConflict)
  assert.deepEqual(h.calls.routes, [loginPage, loginPage])
  assert.deepEqual(h.calls.consent, [])
  assert.deepEqual(h.calls.students, [])
})

test("损坏的任务码、外园任务卡和显式外园参数都不能恢复微信登录", async () => {
  const h = harness()
  await h.launch()
  for (const options of [
    { ...taskCode(25), query: { scene: "t%3D25%26t%3D26" } },
    { ...taskCard, referrerInfo: { appId: "fixture-other-teacher" } },
    { ...schoolCode, query: { kindergarten_id: "18" } }
  ]) {
    await h.show(options)
    assert.equal(h.calls.wx.length, 1)
    assert.equal(h.calls.login.length, 1)
  }
  assert.deepEqual(h.calls.students, [])
  assert.ok(h.calls.routes.every(url => url === loginPage))
  h.respondWith(async () => identity(33))
  await h.show(taskCard)
  assert.equal(h.calls.routes.at(-1), "/pages/tasks/detail?id=24")
  assert.equal(h.calls.login.length, 2)
})

test("旧入口迟到的 40900 不得拒绝已成功的新入口或污染其身份", async () => {
  let requestStarted
  let rejectOld
  const started = new Promise(resolve => { requestStarted = resolve })
  const oldResponse = new Promise((_, reject) => { rejectOld = reject })
  const h = harness({ response: () => { requestStarted(); return oldResponse } })
  const oldPage = h.launch()
  await started
  h.respondWith(async () => identity(33))
  await h.show(taskCard)
  rejectOld({ code: 40900, message: privateConflict })
  await oldPage
  assert.ok(!h.getIdentityConflict())
  assert.equal(await h.ensureLogin(), true)
  assert.equal(h.parentSession.user.id, 33)
  assert.deepEqual(h.calls.routes, [loginPage, loginPage, "/pages/tasks/detail?id=24"])
  assert.deepEqual(h.calls.students, ["demo-33"])
  assert.equal(h.calls.login.length, 2)
})

test("已有家长凭证时收到专属冲突，不能凭旧凭证通过业务登录或在恢复时重用", async () => {
  const h = harness({ response: async () => identity(21) })
  await h.launch()
  assert.equal(h.parentSession.user.id, 21)
  h.respondWith(conflictResponse)
  await assert.rejects(h.silentLogin(), { code: 40900 })
  assert.equal(h.parentSession.token, "")
  assert.equal(h.parentSession.refreshToken, "")
  await assert.rejects(h.ensureLogin(), { code: 40900 })
  await h.show()
  await h.network(false)
  await h.network(true)
  assert.deepEqual(h.calls.students, ["demo-21"])
  assert.deepEqual(h.calls.consent, ["demo-21"])
  assert.equal(h.calls.login.length, 2)
})

test("共享家长仍可由 ensureLogin 换码，冲突仍跳回登录页并保持停止换码", async () => {
  const normal = harness({ shared: true, response: async () => identity(33) })
  const results = await Promise.all([normal.ensureLogin(), normal.ensureLogin()])
  assert.deepEqual(results.map(result => result.user.id), [33, 33])
  assert.equal(await normal.ensureLogin(), true)
  assert.equal(normal.calls.login.length, 1)

  const conflicted = harness({ shared: true })
  await assert.rejects(conflicted.ensureLogin(), { code: 40900 })
  await assert.rejects(conflicted.silentLogin(), { code: 40900 })
  await assert.rejects(conflicted.ensureLogin(), { code: 40900 })
  assert.deepEqual(conflicted.calls.routes, [loginPage])
  assert.equal(conflicted.calls.login.length, 1)
  assert.deepEqual(conflicted.toLoginError(conflicted.getIdentityConflict()), genericConflict)
})

test("协议换版重取微信身份冲突后清除旧状态，新园码必须用新身份重验", async () => {
  const h = harness({ response: async () => identity(21) })
  await h.launch()
  const session = h.parentSession
  assert.equal(session.studentId, 121)
  session.entry.remember("/pages/tasks/detail?id=19")
  h.respondWith(conflictResponse)
  await h.recheckPolicy("updated")
  assert.deepEqual(h.viewError(), genericConflict)
  assert.equal(session.token, "")
  assert.equal(session.refreshToken, "")
  assert.equal(session.studentId, null)
  assert.equal(session.consented, false)
  assert.equal(session.entry.taskId, null)
  await h.network(false)
  await h.network(true)
  await h.show()
  assert.equal(h.calls.login.length, 2)
  assert.deepEqual(h.calls.students, ["demo-21"])
  h.respondWith(async () => identity(33, "updated"))
  await h.show(schoolCode)
  assert.equal(h.calls.login.length, 3)
  assert.equal(session.user.id, 33)
  assert.equal(session.studentId, 133)
  assert.deepEqual(h.calls.schools, ["demo-33"])
  assert.deepEqual(h.calls.students, ["demo-21", "demo-33"])
  assert.equal(h.calls.routes.at(-1), "/pages/index/index")
})

test("内部重新进登录页不会解除冲突，主动重开同一张卡才可恢复", async () => {
  const h = harness()
  await h.launch(taskCard)
  assert.deepEqual(h.viewError(), genericConflict)
  h.respondWith(async () => identity(33))
  h.parentSession.beginEntry({})
  await h.reopen()
  assert.deepEqual(h.viewError(), genericConflict)
  assert.equal(h.calls.login.length, 1)
  await h.show(taskCard)
  assert.equal(h.calls.login.length, 2)
  assert.equal(h.calls.routes.at(-1), "/pages/tasks/detail?id=24")
})

test("新园码核验不匹配时不能加载名单或返回旧任务", async () => {
  const h = harness()
  await h.launch()
  h.respondWith(async () => identity(33))
  await h.show({ ...schoolCode, query: { public_code: "abc124" } })
  assert.equal(h.calls.login.length, 2)
  assert.deepEqual(h.calls.schools, ["demo-33"])
  assert.deepEqual(h.calls.students, [])
  assert.equal(h.parentSession.consented, false)
  assert.equal(h.calls.routes.at(-1), loginPage)
})

test("冲突页离线再恢复，核实提示常驻且不显示原始错误或重试按钮", async () => {
  const h = harness()
  await h.launch()
  assert.deepEqual(h.viewError(), genericConflict)
  await h.network(false)
  assert.deepEqual(h.viewError(), genericConflict)
  await h.network(true)
  await h.show()
  assert.deepEqual(h.viewError(), genericConflict)
  assert.equal(h.calls.login.length, 1)
})

for (const [name, previous] of [
  ["收件箱", { path: "pages/messages/index", query: {} }],
  ["任务与来源", taskCard],
  ["任务码", taskCode(8)],
  ["园码", schoolCode]
]) {
  test("普通前台事件带回上次" + name + "仍不能为冲突用户重新换码", async () => {
    const h = harness()
    await h.launch()
    h.respondWith(async () => identity(33))
    await h.show({ ...previous, scene: 1001 })
    assert.deepEqual(h.viewError(), genericConflict)
    assert.equal(h.calls.login.length, 1)
    assert.deepEqual(h.calls.students, [])
  })
}

function pendingIdentity() {
  const pending = identity(21)
  pending.data.user.roles = []
  return pending
}

test("手机号绑定冲突后失效旧会话，不在复网时自动登录或重放手机号授权", async () => {
  const h = harness({ response: pendingIdentity })
  await h.launch()
  await h.bind(conflictResponse)
  assert.equal(h.calls.binding.length, 1)
  assert.equal(h.viewError().terminal, true)
  assert.doesNotMatch(JSON.stringify(h.viewError()), /fixture private/)
  await h.network(false)
  await h.network(true)
  await h.show()
  assert.equal(h.calls.login.length, 1)
  assert.equal(h.parentSession.token, "")
  assert.equal(h.parentSession.entry.taskId, null)
  assert.deepEqual(h.viewError(), genericConflict)
  h.respondWith(async () => identity(33))
  await h.show({ scene: 1007, path: "pages/tasks/detail", query: { id: "39" } })
  assert.equal(h.calls.login.length, 2)
  assert.deepEqual(h.calls.students, ["demo-33"])
  assert.equal(h.calls.binding.length, 1)
  assert.equal(h.calls.routes.at(-1), "/pages/tasks/detail?id=39")
})

test("新登录已完成时，旧页迟到的手机号绑定冲突不能清空新会话", async () => {
  const h = harness({ response: pendingIdentity })
  await h.launch()
  let reject
  const old = h.bind(() => new Promise((_, fail) => { reject = fail }))
  assert.equal(h.calls.binding.length, 1)
  h.respondWith(async () => identity(33))
  await h.show(taskCard)
  reject({ code: 40900, message: privateConflict })
  await old
  assert.ok(!h.getIdentityConflict())
  assert.equal(h.parentSession.user.id, 33)
  assert.equal(h.parentSession.studentId, 133)
  assert.equal(h.calls.routes.at(-1), "/pages/tasks/detail?id=24")
})

test("从老师端返回、缺少有效目标或未知场景，不能解释为主动重新登录", async () => {
  const h = harness()
  await h.launch()
  for (const options of [
    { ...taskCard, scene: 1038 },
    { ...taskCard, scene: 9999 },
    { ...taskCard, referrerInfo: {} },
    { ...taskCard, path: "pages/index/index", query: {} },
    { path: "pages/messages/index" }
  ]) {
    await h.show(options)
    assert.equal(h.calls.login.length, 1)
    assert.deepEqual(h.viewError(), genericConflict)
  }
})

test("迟到的旧登录成功不能覆盖已确认的新冲突", async () => {
  let start, finish
  const started = new Promise(resolve => { start = resolve })
  const h = harness({ response: () => new Promise(resolve => { start(); finish = resolve }) })
  const old = h.launch()
  await started
  h.respondWith(conflictResponse)
  await h.show(taskCard)
  finish(identity(21))
  await old
  assert.deepEqual(h.viewError(), genericConflict)
  await assert.rejects(h.ensureLogin(), { code: 40900 })
  assert.equal(h.parentSession.token, "")
  assert.deepEqual(h.calls.students, [])
  assert.equal(h.calls.login.length, 2)
})

for (const [name, previous] of [
  ["原任务参数", taskCard],
  ["原消息页", { path: "pages/messages/index", query: {} }]
]) {
  test("已有核实提示，普通恢复携带" + name + "时不重建登录页或暂存旧入口", async () => {
    const h = harness()
    await h.launch()
    await h.show({ ...previous, scene: 1001 })
    assert.deepEqual(h.viewError(), genericConflict)
    assert.equal(h.calls.login.length, 1)
    assert.deepEqual(h.calls.routes, [loginPage])
    assert.equal(h.parentSession.takeAutomaticLogin(), false)
    assert.equal(h.parentSession.entry.take(), "")
    h.respondWith(async () => identity(33))
    await h.show(schoolCode)
    assert.deepEqual(h.calls.routes, [loginPage, loginPage, "/pages/index/index"])
  })
}

for (const [name, stack, options] of [
  ["其他园所入口落到任务页", ["pages/tasks/detail"], { ...taskCard, referrerInfo: { appId: "other-app" } }],
  ["普通唤醒未携带参数", ["pages/index/index"], { scene: 1001 }],
  ["核实页下仍有旧页面", ["pages/tasks/detail", "pages/auth/login"], { scene: 1001, path: "pages/messages/index" }]
]) {
  test("登录冲突后" + name + "时清理页面栈并恢复核实提示，不申请新凭据", async () => {
    const h = harness()
    await h.launch()
    h.setStack(...stack)
    await h.show(options)
    assert.deepEqual(h.calls.routes, [loginPage, loginPage])
    assert.deepEqual(h.viewError(), genericConflict)
    assert.equal(h.calls.wx.length, 1)
    assert.equal(h.calls.login.length, 1)
    assert.equal(h.parentSession.takeAutomaticLogin(), false)
    assert.equal(h.parentSession.entry.take(), "")
    await h.show({ scene: 1001 })
    assert.deepEqual(h.calls.routes, [loginPage, loginPage])
    assert.deepEqual(h.calls.students, [])
  })
}

test("冲突页恢复导航尚未执行时收到新的本园任务码，只处理最新入口", async () => {
  const h = harness()
  await h.launch()
  h.setStack("pages/index/index")
  h.queueShow({ scene: 1001, path: "pages/messages/index" })
  h.respondWith(async () => identity(33))
  await h.show(taskCode(42))
  assert.deepEqual(h.calls.routes, [loginPage, loginPage, "/pages/tasks/detail?id=42"])
  assert.equal(h.calls.wx.length, 2)
  assert.equal(h.calls.login.length, 2)
})

test("恢复核实页的原生跳转未完成时多次唤醒，沿用同一次跳转", async () => {
  const h = harness()
  await h.launch()
  h.setStack("pages/index/index")
  h.holdNavigation()
  await h.show()
  await h.show({ ...taskCard, scene: 1001 })
  assert.deepEqual(h.calls.routes, [loginPage, loginPage])
  await h.finishNavigation()
  assert.deepEqual(h.viewError(), genericConflict)
  assert.equal(h.calls.wx.length, 1)
  assert.equal(h.parentSession.entry.take(), "")
})

test("排队恢复核实页后断网，复网即恢复提示，不换码", async () => {
  const h = harness()
  await h.launch()
  h.setStack("pages/index/index")
  h.queueShow({ scene: 1001 })
  await h.network(false)
  assert.deepEqual(h.calls.routes, [loginPage])
  await h.network(true)
  assert.deepEqual(h.calls.routes, [loginPage, loginPage])
  assert.deepEqual(h.viewError(), genericConflict)
  assert.equal(h.calls.wx.length, 1)
})

test("冲突后的本园新任务码已排队，普通前台事件的旧参数不能覆盖新目标", async () => {
  const h = harness()
  await h.launch()
  h.respondWith(async () => identity(33))
  h.queueShow(taskCode(42))
  await h.show({ ...taskCard, scene: 1001 })
  assert.deepEqual(h.calls.routes, [loginPage, loginPage, "/pages/tasks/detail?id=42"])
  assert.equal(h.calls.wx.length, 2)
  assert.equal(h.calls.login.length, 2)
})
