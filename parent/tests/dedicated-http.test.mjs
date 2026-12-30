import assert from "node:assert/strict"
import test from "node:test"
import { createParentGate } from "../src/utils/dedicatedGate.mjs"
import { createParentSession } from "../src/utils/dedicatedSession.mjs"
import { prepareParentRequest, checkParentResponse } from "../src/utils/dedicatedRequest.mjs"
import { parentHttp, parentPageSession } from "./dedicated-fixture.mjs"

test("仅有相册资格及混合家庭只读孩子均限于本园选孩、班级相册、同意和退出", () => {
  const retained = { id: 7, album_read_only: true }
  for (const limited of [true, false]) {
    const session = parentPageSession(limited ? [retained] : [{ id: 5 }, retained], limited)
    const request = (url, method = "GET", data) => prepareParentRequest(session, { url, method, data, auth: true })
    if (!limited) {
      assert.throws(() => request("/parent/home/switch-student", "PUT", { student_id: 7 }))
      session.choose(7, retained)
    }
    for (const url of ["/parent/class-albums", "/parent/class-albums/3"]) {
      assert.deepEqual(request(url, "GET", { scope: "mine" }).data, { scope: "mine", student_id: 7 })
      assert.throws(() => request(url, "GET", { student_id: 5 }))
      assert.throws(() => request(url + "?student_id=5"))
      for (const method of ["POST", "PUT", "DELETE"]) assert.throws(() => request(url, method))
    }
    for (const path of [
      "/common/user/profile", "/common/entitlements", "/common/messages", "/common/user/kindergartens",
      "/parent/home/overview", "/parent/growth/album", "/parent/growth/feed", "/parent/tasks",
      "/parent/class-albums/1/other", "/parent/class-albums/0", "/parent/class-albums/1e4", "/parent/class-albumsX"
    ]) assert.throws(() => request(path), { code: "INVALID_SCOPE" })
    assert.throws(() => request("/parent/home/switch-student", "PUT", { student_id: 5 }))
    assert.throws(() => request("/parent/students/7", "DELETE"))
    assert.throws(() => request("/common/upload", "POST"))
    assert.throws(() => request("/common/consent", "DELETE"))
    assert.throws(() => request("/auth/logout"))
    assert.equal(request("/parent/students").url, "/parent/students")
    session.setConsent(false)
    assert.throws(() => request("/parent/class-albums"))
    assert.equal(request("/common/consent").url, "/common/consent")
    assert.equal(request("/common/consent", "POST").url, "/common/consent")
    assert.equal(request("/auth/logout", "POST").url, "/auth/logout")
  }
})

function fixture({ active = true, bound = true, consented = true } = {}) {
  const info = { appId: "demo", envVersion: "develop" }
  const app = { role: "parent", app_id: "demo", environment: "staging", release_version: "2.0", kindergarten_id: 17 }
  const session = createParentSession(app, {}, () => info)
  const role = { role: "parent", kindergarten_id: 17 }
  session.acceptLogin({ token: "demo", refresh_token: "next", user: { id: 40, roles: bound ? [role] : [] } })
  session.setConsent(consented)
  if (bound) {
    session.restoreStudents([{ id: 1 }, { id: 2 }])
    if (active) session.choose(2, { id: 2 })
  }
  const request = (url, method = "GET", data) => prepareParentRequest(session, { url, method, data, auth: true })
  return { session, request, info, app }
}

test("所有家长业务和五个消息接口带唯一已选孩子，保留筛选和写入载荷", () => {
  const { request } = fixture()
  for (const path of [
    "/parent/tasks", "/parent/class/info", "/parent/health/records", "/parent/settings",
    "/parent/growth/feed/8", "/parent/notices/3", "/parent/home/overview", "/parent/home/announcements",
    "/parent/student/profile", "/common/messages", "/common/messages/1", "/common/messages/unread-count"
  ]) {
    const options = request(path, "GET", { page: 1, student_id: undefined })
    assert.equal(options.url, path)
    assert.deepEqual(options.data, { page: 1, student_id: 2 })
  }
  for (const [path, method] of [
    ["/parent/growth/feed/3/like", "POST"], ["/parent/growth/feed/1/like", "DELETE"],
    ["/parent/pickup/authorized-persons/4", "DELETE"], ["/parent/notices/8/confirm", "POST"],
    ["/common/messages/1/read", "PUT"], ["/common/messages/read-all", "PUT"]
  ]) {
    const options = request(path, method, { scope: "all" })
    assert.equal(options.url, path + "?student_id=2")
    assert.deepEqual(options.data, { scope: "all" })
    assert.equal(request(options.url, method).url, options.url)
  }
  assert.equal(request("/parent/tasks/1?version=1", "DELETE").url, "/parent/tasks/1?version=1&student_id=2")
  assert.equal(request("/parent/student/profile", "PUT", { student_id: 2 }).url, "/parent/student/profile?student_id=2")
})

test("未选、重复、冲突、跨园、隐私未同意或尚未绑定均在本地阻断", () => {
  for (const opts of [{ active: false }, { consented: false }, { bound: false, active: false }]) {
    assert.throws(() => fixture(opts).request("/parent/home/overview"))
    assert.throws(() => fixture(opts).request("/common/messages"))
  }
  const { request } = fixture()
  for (const suffix of ["?student_id=1", "?student_id=2&student_id=2", "?%73tudent_id=1", "?student_id=0", "?student_id=undefined"]) {
    assert.throws(() => request("/parent/tasks/1" + suffix, "PUT"))
  }
  for (const student_id of [1, 0, null, "", "02", [2]]) assert.throws(() => request("/parent/leaves", "POST", { student_id }))
  assert.throws(() => request("/parent/settings", "PUT", { class_share: { student_id: 1 } }))
  assert.throws(() => request("/parent/students/bind", "POST"))
  assert.throws(() => request("/auth/switch-kindergarten", "POST"))
  assert.throws(() => request("/public/kindergartens/other"))
  assert.throws(() => request("/parent/students/1", "DELETE"))
})

test("读名单和切换不附旧孩子，切换只接受名单目标，解绑只使用当前路径", () => {
  const { request, session } = fixture()
  assert.deepEqual(request("/parent/students").data, undefined)
  assert.equal(request("/parent/students/2", "DELETE").url, "/parent/students/2")
  assert.throws(() => request("/parent/students", "GET", { student_id: 2 }))
  assert.throws(() => request("/parent/home/switch-student", "PUT", { student_id: 3 }))
  const target = request("/parent/home/switch-student", "PUT", { student_id: 1 })
  assert.deepEqual(target.data, { student_id: 1 })
  assert.equal(target.url, "/parent/home/switch-student")
  assert.throws(() => checkParentResponse(session, target, { current_student: { id: 2 } }))
  assert.throws(() => checkParentResponse(session, request("/common/messages"), { context: { current_student_id: 2, kindergarten_id: 18 } }))
  assert.throws(() => checkParentResponse(session, request("/parent/home/overview"), { current_student: { id: 1 } }))
})

function connect(shared = false, storage) {
  const { session, info, app } = fixture()
  const requests = []
  const routes = []
  const uni = {
    getStorageSync: storage,
    request(options) { requests.push(options) },
    uploadFile(options) {
      requests.push(options)
      return { onProgressUpdate(callback) { options.progress = callback } }
    },
    reLaunch(options) { routes.push(options.url); options.complete?.() },
    showToast() {}
  }
  return { ...parentHttp(shared ? null : app, session, uni), session, info, requests, routes, uni }
}

test("专属门禁跳转失败仍返回原业务错误，仅恢复本次登录或同意页，不重放请求", async () => {
  for (const [statusCode, code, page] of [[401, 40100, "login"], [403, 40301, "consent"]]) {
    const c = connect()
    const route = "/pages/auth/" + page
    c.uni.reLaunch = options => {
      c.routes.push(options.url)
      if (c.routes.length === 1) {
        if (statusCode === 401) throw new Error("reLaunch:fail synthetic")
        return Promise.reject(new Error("reLaunch:fail synthetic"))
      }
      options.success()
    }
    const request = c.requestWithAuth({ url: "/common/messages" })
    assert.doesNotThrow(() => c.requests[0].success({ statusCode, data: { code } }))
    await assert.rejects(request, { code })
    assert.equal(c.session.consented, false)
    assert.deepEqual(c.routes, [route])
    assert.equal(c.session.retryAuthRedirect(c.uni), true)
    assert.equal(c.session.retryAuthRedirect(c.uni), false)
    assert.deepEqual(c.routes, [route, route])
    assert.equal(c.requests.length, 1)
  }
})

test("专属请求只认本园会话，不能读取共享首页的待重选状态或旧编号", async () => {
  const reads = []
  const c = connect(false, key => {
    reads.push(key)
    return key === "parent_home_reselect" ? true : 1
  })
  for (const url of ["/parent/home/overview", "/common/messages"]) {
    const before = c.requests.length
    const request = c.requestWithAuth({ url })
    if (c.requests.length > before) {
      const sent = c.requests[before]
      assert.equal(sent.data.student_id, 2)
      sent.success({ statusCode: 200, data: { code: 0, data: { current_student: { id: 2 } } } })
    }
    await request
    assert.equal(c.requests.length, before + 1)
  }
  assert.deepEqual(reads, [])
  assert.deepEqual(c.routes, [])
})

for (const [entry, options] of [
  ["分享任务卡", { path: "pages/tasks/detail", query: { id: "34" } }],
  ["本园任务码", { query: { scene: "kg_abc123&t=34" } }]
]) {
  test(`只读相册家庭新增在读同胞后热开${entry}，重新验证并由家长选人后落地`, async () => {
    const app = { role: "parent", app_id: "demo", environment: "staging", release_version: "2.0", kindergarten_id: 17 }
    const session = createParentSession(app, {}, () => ({ appId: "demo", envVersion: "develop" }))
    const user = { id: 30, roles: [{ role: "parent", kindergarten_id: 17 }] }
    const album = { id: 7, name: "甲", album_read_only: true }
    const sibling = { id: 8, name: "乙" }
    session.acceptLogin({ user, token: "album", refresh_token: "album-next", album_read_only: true, current_policy_version: "v1" })
    session.setConsent(true)
    session.restoreStudents([album])
    assert.equal(session.albumEntry, "/pages/album/index?student_id=7")
    const login = { user, token: "fresh", refresh_token: "fresh-next", current_policy_version: "v1" }
    const replies = {
      "/api/auth/login/wechat": login,
      "/api/common/consent": { consented: true, policy_version: "v1" },
      "/api/common/user/kindergartens": [{ kindergarten_id: 17, public_code: "abc123" }],
      "/api/parent/students": { list: [album, sibling] },
      "/api/parent/home/switch-student": { current_student: sibling }
    }
    const requests = []
    const redirects = []
    let pendingAlbum
    const http = parentHttp(app, session, {
      request(options) {
        requests.push(options)
        const { url, header, success } = options
        if (url === "/api/parent/class-albums/3") {
          assert.equal(header.Authorization, "Bearer album")
          pendingAlbum = success
          return
        }
        // 服务端按最新关系重建证明，已失效的只读会话连同意状态也读不到。
        if (header.Authorization === "Bearer album") return success({ statusCode: 401, data: { code: 40100 } })
        assert.equal(header.Authorization, url === "/api/auth/login/wechat" ? undefined : "Bearer fresh")
        assert.ok(Object.hasOwn(replies, url), `unexpected request to ${url}`)
        success({ statusCode: 200, data: { code: 0, data: replies[url] } })
      },
      reLaunch({ url, complete }) { redirects.push(url); complete() }
    })
    const gate = createParentGate(session, {
      async silentLogin() {
        const { data } = await http.rawRequest({ url: "/auth/login/wechat", method: "POST",
          data: { ...session.loginIdentity(), role: "parent", code: "once" } })
        session.acceptLogin(data)
      },
      getConsentStatus: () => http.requestWithAuth({ url: "/common/consent" }),
      fetchMyKindergartens: () => http.requestWithAuth({ url: "/common/user/kindergartens" }),
      fetchStudents: http.fetchStudents,
      switchStudent: id => http.requestWithAuth({ url: "/parent/home/switch-student", method: "PUT", data: { student_id: id } })
    })

    const oldAlbum = http.requestWithAuth({ url: "/parent/class-albums/3" })
    session.beginEntry(options)
    const step = await gate.open()
    pendingAlbum({ statusCode: 401, data: { code: 40100 } })
    await assert.rejects(oldAlbum, { code: "SESSION_CHANGED" })
    assert.equal(step.stage, "choose")
    assert.deepEqual(step.students.map(child => child.id), [8])
    assert.equal(session.studentId, null)
    assert.equal(session.entry.taskId, 34)
    await assert.rejects(gate.choose(7))
    assert.deepEqual(requests.map(request => request.url), [
      "/api/parent/class-albums/3", "/api/auth/login/wechat", "/api/common/consent",
      ...(options.query.scene ? ["/api/common/user/kindergartens"] : []), "/api/parent/students"
    ])
    assert.deepEqual(await gate.choose(8), { stage: "ready", url: "/pages/tasks/detail?id=34" })
    assert.deepEqual(requests.at(-1).data, { student_id: 8 })
    assert.deepEqual(redirects, [])
  })
}

test("已绑定但尚在选人时被撤权，重登只剩一名孩子也不能代选，旧任务不跨会话恢复", async () => {
  for (const savedAlbum of [false, true]) {
    for (const onSwitch of [true, false]) {
      const app = { role: "parent", app_id: "demo", environment: "staging", release_version: "2.0", kindergarten_id: 17 }
      const records = new Map()
      const storage = {
        getStorageSync: key => records.get(key),
        setStorageSync: (key, value) => records.set(key, value),
        removeStorageSync: key => records.delete(key)
      }
      const open = () => createParentSession(app, storage, () => ({ appId: "demo", envVersion: "develop" }))
      const login = { user: { id: 30, roles: [{ role: "parent", kindergarten_id: 17 }] }, token: "demo", refresh_token: "next" }
      const retained = { id: 7, album_read_only: true }
      if (savedAlbum) {
        const first = open()
        first.acceptLogin({ ...login, album_read_only: true })
        first.restoreStudents([retained])
      }
      const session = open()
      session.beginEntry({ path: "pages/tasks/detail", query: { id: "34" } })
      session.acceptLogin(login)
      session.setConsent(true)
      const requests = []
      const http = parentHttp(app, session, {
        request(options) { requests.push(options) },
        reLaunch(options) { options.complete?.() }
      })
      if (onSwitch) assert.equal(session.restoreStudents([retained, { id: 8 }, { id: 9 }]), null)
      const req = http.requestWithAuth(onSwitch
        ? { url: "/parent/home/switch-student", method: "PUT", data: { student_id: 8 } }
        : { url: "/parent/students" })
      assert.equal(requests.length, 1)
      requests[0].success({ statusCode: 401, data: { code: 40100 } })
      await assert.rejects(req, { code: 40100 })
      assert.equal(session.token, "")
      assert.equal(session.entry.taskId, null)
      assert.deepEqual([...records.values()], ["choose"])
      for (const fresh of [session, open()]) {
        fresh.acceptLogin(login)
        assert.equal(fresh.restoreStudents([{ id: 9 }]), null)
      }
      assert.equal(requests.length, 1)
    }
  }
})

test("共享绑定凭证失效不消费 refresh 或重放授权码，须重新登录", async () => {
  const c = connect(true)
  const request = c.requestWithAuth({ url: "/common/user/bind-parent-phone", method: "POST" })
  c.requests[0].success({ statusCode: 401, data: { code: 40100 } })
  await assert.rejects(request, { code: 40100 })
  assert.equal(c.requests.length, 1)
  assert.equal(c.session.refreshToken, "")
  assert.deepEqual(c.routes, ["/pages/auth/login"])
})

test("首次微信登录失败保留在本页展示，不自动重启登录或回跳", async () => {
  for (const shared of [true, false]) {
    const c = connect(shared)
    c.session.clear()
    const data = { role: "parent", ...c.session.loginIdentity() }
    const request = c.rawRequest({ url: "/auth/login/wechat", method: "POST", data })
    c.requests[0].success({ statusCode: 401, data: { code: 40100 } })
    await assert.rejects(request, { code: 40100 })
    assert.equal(c.requests.length, 1)
    assert.deepEqual(c.routes, [])
  }
})

test("会话失效并发请求只清一次和回登录一次，禁止自动刷新和重放", async () => {
  const c = connect()
  const calls = [c.requestWithAuth({ url: "/common/messages" }), c.requestWithAuth({ url: "/parent/tasks" })]
  assert.equal(c.requests[0].data.student_id, 2)
  c.requests.forEach(request => request.success({ statusCode: 401, data: { code: 40100 } }))
  const results = await Promise.allSettled(calls)
  assert.deepEqual(results.map(result => result.reason.code), [40100, "SESSION_CHANGED"])
  assert.equal(c.requests.length, 2)
  assert.deepEqual(c.routes, ["/pages/auth/login"])
  assert.equal(c.session.token, "")
})

test("错包、切园、裸续期与非配置上传地址不发请求", async () => {
  const c = connect()
  await assert.rejects(c.switchKindergartenSession(18))
  await assert.rejects(c.rawRequest({ url: "/auth/refresh", method: "POST" }))
  await assert.rejects(c.uploadFile({ url: "https://other.invalid/upload" }))
  c.info.appId = "wrong"
  await assert.rejects(c.requestWithAuth({ url: "/parent/tasks" }), { code: "INVALID_APP" })
  assert.equal(c.requests.length, 0)
})

test("切换孩子后旧响应、上传回调及进度不再交付，过期 401 不能踢掉新孩子", async () => {
  const c = connect()
  let percent = 0
  const old = c.requestWithAuth({ url: "/parent/notices/9" })
  const upload = c.uploadFile({ url: "/common/upload", onProgressUpdate: p => { percent = p } })
  c.session.choose(1, { id: 1 })
  c.requests[0].success({ statusCode: 200, data: { code: 0, data: "old" } })
  c.requests[1].progress({ progress: 30 })
  c.requests[1].success({ statusCode: 401, data: { code: 40100 } })
  await assert.rejects(old, { code: "SESSION_CHANGED" })
  await assert.rejects(upload, { code: "SESSION_CHANGED" })
  assert.equal(percent, 0)
  assert.equal(c.session.token, "demo")
  assert.equal(c.routes.length, 0)
})

test("拒绝某条资源不能误切孩子，若名单已撤销则退出旧会话，绝不重试原写操作", async () => {
  for (const active of [true, false]) {
    const c = connect()
    const old = c.requestWithAuth({ url: "/parent/tasks/1/checkin", method: "POST" })
    c.requests[0].success({ statusCode: 403, data: { code: 40300 } })
    await assert.rejects(old, { code: 40300 })
    assert.equal(c.requests[1].url, "/api/parent/students")
    assert.equal(c.requests[1].data, undefined)
    c.requests[1].success({ statusCode: 200, data: { code: 0, data: { list: [{ id: active ? 2 : 8 }] } } })
    await Promise.resolve()
    assert.equal(c.session.studentId, active ? 2 : null)
    assert.deepEqual(c.routes, active ? [] : ["/pages/auth/login"])
    assert.equal(c.requests.length, 2)
  }
})

test("名单拒绝或复查失败先撤下整栈，跳转失败后可重试登录，不重放提交也不自动切换同胞", async () => {
  for (const response of ["direct", "denied", "unavailable"]) {
    const c = connect()
    const updates = []
    c.session.onSessionInvalidated(() => updates.push("home"))
    c.session.onSessionInvalidated(() => updates.push("detail"))
    c.session.onMediaInvalidated(() => updates.push("media"))
    c.uni.reLaunch = options => {
      updates.push(options.url)
      if (updates.length < 5) options.fail()
      else options.success()
      options.complete()
    }
    const direct = response === "direct"
    const old = c.requestWithAuth(direct ? { url: "/parent/students" } : { url: "/parent/tasks/1/checkin", method: "POST" })
    c.requests[0].success({ statusCode: 403, data: { code: 40300 } })
    await assert.rejects(old, { code: 40300 })
    if (!direct) {
      assert.equal(c.requests[1].url, "/api/parent/students")
      assert.deepEqual(updates, [])
      if (response === "denied") c.requests[1].success({ statusCode: 403, data: { code: 40300 } })
      else c.requests[1].fail({ errMsg: "offline" })
    }
    await new Promise(resolve => setImmediate(resolve))
    assert.deepEqual(updates.slice(0, 3).sort(), ["detail", "home", "media"])
    assert.deepEqual(updates.slice(3), ["/pages/auth/login"])
    assert.equal(c.session.token, "")
    assert.equal(c.session.studentId, null)
    assert.equal(c.session.retryAuthRedirect(c.uni), true)
    assert.equal(c.session.retryAuthRedirect(c.uni), false)
    assert.equal(updates.length, 5)
    assert.equal(c.requests.length, direct ? 1 : 2)
    c.session.acceptLogin({ token: "demo", refresh_token: "next", user: { id: 40, roles: [{ role: "parent", kindergarten_id: 17 }] } })
    c.session.setConsent(true)
    assert.equal(c.session.restoreStudents([{ id: 1 }]), null)
  }
})

test("业务拒绝的复查尚在进行时，直接名单拒绝立即撤下全部内容，迟到成功不能恢复旧关系", async () => {
  const c = connect()
  const cleared = []
  c.session.onSessionInvalidated(() => cleared.push("home"))
  c.session.onSessionInvalidated(() => cleared.push("detail"))
  c.session.onMediaInvalidated(() => cleared.push("media"))
  const submission = c.requestWithAuth({ url: "/parent/tasks/1/checkin", method: "POST" })
  c.requests[0].success({ statusCode: 403, data: { code: 40300 } })
  await assert.rejects(submission, { code: 40300 })
  const direct = c.requestWithAuth({ url: "/parent/students" })
  assert.equal(c.requests[1].url, "/api/parent/students")
  assert.equal(c.requests[2].url, "/api/parent/students")
  const oldId = c.session.studentId
  c.requests[2].success({ statusCode: 403, data: { code: 40300 } })
  await assert.rejects(direct, { code: 40300 })
  assert.equal(c.session.token, "")
  assert.equal(c.session.studentId, null)
  assert.deepEqual(cleared.sort(), ["detail", "home", "media"])
  c.requests[1].success({ statusCode: 200, data: { code: 0, data: { list: [{ id: oldId }] } } })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(c.session.token, "")
  assert.equal(c.session.studentId, null)
  assert.deepEqual(c.routes, ["/pages/auth/login"])
  assert.equal(c.requests.length, 3)
})

test("并发业务拒绝只复查一次，切孩后迟到的名单拒绝不影响新选择", async () => {
  const c = connect()
  const actions = [1, 2].map(id => c.requestWithAuth({ url: `/parent/tasks/${id}` }))
  for (let i = 0; i < actions.length; i++) {
    c.requests[i].success({ statusCode: 403, data: { code: 40300 } })
    await assert.rejects(actions[i], { code: 40300 })
  }
  assert.equal(c.requests.length, 3)
  assert.equal(c.requests[2].url, "/api/parent/students")
  const direct = c.requestWithAuth({ url: "/parent/students" })
  c.session.choose(1, { id: 1 })
  c.requests[3].success({ statusCode: 403, data: { code: 40300 } })
  await assert.rejects(direct, { code: "SESSION_CHANGED" })
  c.requests[2].success({ statusCode: 403, data: { code: 40300 } })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(c.session.studentId, 1)
  assert.equal(c.session.token, "demo")
  assert.deepEqual(c.routes, [])
  assert.equal(c.requests.length, 4)
})

test("切换孩子触发复查时新名单被拒，原复查迟到不得清空重新登录后的孩子", async () => {
  const c = connect()
  const change = c.requestWithAuth({ url: "/parent/home/switch-student", method: "PUT", data: { student_id: 1 } })
  c.requests[0].success({ statusCode: 403, data: { code: 40300 } })
  await assert.rejects(change, { code: 40300 })
  const direct = c.requestWithAuth({ url: "/parent/students" })
  c.requests[2].success({ statusCode: 403, data: { code: 40300 } })
  await assert.rejects(direct, { code: 40300 })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(c.session.token, "")
  assert.deepEqual(c.routes, ["/pages/auth/login"])
  c.session.acceptLogin({ token: "new", refresh_token: "renewed", user: { id: 40, roles: [{ role: "parent", kindergarten_id: 17 }] } })
  c.session.setConsent(true)
  c.session.restoreStudents([{ id: 1 }])
  c.session.choose(1, { id: 1 })
  c.requests[1].success({ statusCode: 200, data: { code: 0, data: { list: [{ id: 2 }] } } })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(c.session.token, "new")
  assert.equal(c.session.studentId, 1)
  assert.deepEqual(c.routes, ["/pages/auth/login"])
  assert.equal(c.requests.length, 3)
})

test("实名单复查发现原关系失效，重新鉴权也不能自动采用唯一同胞", async () => {
  const c = connect()
  const check = c.requestWithAuth({ url: "/parent/students" })
  c.requests[0].success({ statusCode: 200, data: { code: 0, data: { list: [{ id: 1 }] } } })
  await assert.rejects(check, { code: "SESSION_CHANGED" })
  assert.equal(c.session.token, "")
  assert.equal(c.session.studentId, null)
  c.session.acceptLogin({ token: "demo", refresh_token: "next", user: { id: 40, roles: [{ role: "parent", kindergarten_id: 17 }] } })
  c.session.setConsent(true)
  assert.equal(c.session.restoreStudents([{ id: 1 }]), null)
  c.session.choose(1, { id: 1 })
  assert.equal(c.session.studentId, 1)
})

test("原孩子仍在名单但只读资格变化，立即撤下旧媒体，不能沿用旧身份访问业务", async () => {
  for (const limited of [true, false]) {
    const c = connect()
    const student = { id: 2, album_read_only: true }
    if (limited) {
      c.session.forgetStudent()
      c.session.restoreStudents([{ id: 1 }, student])
      c.session.choose(2, student)
    }
    const old = c.requestWithAuth({ url: "/parent/class-albums" })
    const check = c.requestWithAuth({ url: "/parent/students" })
    c.requests[1].success({ statusCode: 200, data: { code: 0, data: { list: [{ id: 1 }, limited ? { id: 2 } : student] } } })
    await assert.rejects(check, { code: "SESSION_CHANGED" })
    c.requests[0].success({ statusCode: 200, data: { code: 0, data: { list: [{ id: 2 }] } } })
    await assert.rejects(old, { code: "SESSION_CHANGED" })
    assert.equal(c.session.studentId, null)
    assert.equal(c.session.token, "")
    assert.deepEqual(c.routes, ["/pages/auth/login"])
  }
})

test("同意失效立即阻断在途业务，消息页面无法越过专属同意门禁", async () => {
  const c = connect()
  const messages = c.requestWithAuth({ url: "/common/messages", deferConsentRedirect: true })
  const profile = c.requestWithAuth({ url: "/common/user/profile" })
  c.requests[0].success({ statusCode: 403, data: { code: 40301 } })
  c.requests[1].success({ statusCode: 200, data: { code: 0, data: {} } })
  await assert.rejects(messages, { code: 40301 })
  await assert.rejects(profile, { code: "SESSION_CHANGED" })
  await assert.rejects(c.requestWithAuth({ url: "/parent/tasks" }), { code: "INVALID_SCOPE" })
  assert.deepEqual(c.routes, ["/pages/auth/consent"])
})

test("上传待响应时微信身份发生变化，拒绝返回旧媒体签名", async () => {
  const c = connect()
  const upload = c.uploadFile({ url: "/common/upload" })
  c.info.appId = "other"
  c.requests[0].success({ statusCode: 200, data: { code: 0, data: { url: "old" } } })
  await assert.rejects(upload, { code: "INVALID_APP" })
})
