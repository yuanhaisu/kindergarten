import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const HERE = dirname(fileURLToPath(import.meta.url))
const HTTP_FILE = join(HERE, "../src/api/http.js")
const compiledHttp = readFileSync(HTTP_FILE, "utf8")
  .replace(/^import\s+[\s\S]*?\s+from\s+["'][^"']+["'];?\s*$/gm, "")
  .replace(/^export /gm, "")

function createHttpHarness(t, handleRequest, initialToken = "access-old") {
  const storage = new Map([
    ["parent_token", initialToken],
    ["parent_refresh_token", "refresh-old"]
  ])
  const requests = []
  const navigations = []
  const toasts = []
  const scopedCacheClears = []
  const previousUni = globalThis.uni
  globalThis.uni = {
    request(options) {
      requests.push(options)
      handleRequest(options, { storage, requests, navigations })
    },
    reLaunch(options) {
      navigations.push(["reLaunch", options])
      options.complete?.()
    },
    showToast(options) { toasts.push(options) }
  }
  t.after(() => {
    if (previousUni === undefined) delete globalThis.uni
    else globalThis.uni = previousUni
  })

  const bindings = {
    config: { baseURL: "https://api.example" },
    uni: globalThis.uni,
    getCurrentPages() { return [] },
    clearAuth() {
      storage.delete("parent_token")
      storage.delete("parent_refresh_token")
      storage.delete("parent_user")
    },
    clearScopedCaches() { scopedCacheClears.push(true) },
    getRefreshToken: () => storage.get("parent_refresh_token") || "",
    getToken: () => storage.get("parent_token") || "",
    setRefreshToken: (token) => storage.set("parent_refresh_token", token),
    setToken: (token) => storage.set("parent_token", token),
    setUser: (user) => storage.set("parent_user", user),
    rememberPendingRoute: (path) => storage.set("pending_route", path)
  }
  const factory = new Function(
    ...Object.keys(bindings),
    `${compiledHttp}\nreturn { requestWithAuth, rawRequest, switchKindergartenSession, uploadFile }`
  )
  return { ...factory(...Object.values(bindings)), storage, requests, navigations, toasts, scopedCacheClears }
}

function succeed(options, data = {}) {
  options.success?.({ statusCode: 200, data: { code: 0, message: "success", data } })
}

function unauthorized(options) {
  options.success?.({ statusCode: 401, data: { code: 40100, message: "登录状态已失效" } })
}

test("并发 401 共享一次刷新，两条请求都用轮换后的 access 重放", async (t) => {
  let refreshCalls = 0
  let businessCalls = 0
  const harness = createHttpHarness(t, (options) => {
    if (options.url.endsWith("/auth/refresh")) {
      refreshCalls += 1
      return
    }
    businessCalls += 1
    if (businessCalls <= 2) unauthorized(options)
    else succeed(options, { businessCalls })
  })

  const first = harness.requestWithAuth({ url: "/parent/home/overview", method: "GET" })
  const second = harness.requestWithAuth({ url: "/parent/home/feeds", method: "GET" })
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(refreshCalls, 1)
  assert.equal(harness.requests.filter((request) => request.url.endsWith("/auth/refresh")).length, 1)

  harness.requests.find((request) => request.url.endsWith("/auth/refresh")).success({
    statusCode: 200,
    data: { code: 0, data: { token: "dummy-access-new", refresh_token: "dummy-refresh-new" } }
  })
  await Promise.all([first, second])

  const replays = harness.requests.filter((request) => request.url.includes("/parent/"))
  assert.equal(replays.length, 4)
  assert.deepEqual(replays.slice(2).map((request) => request.header.Authorization), [
    "Bearer dummy-access-new",
    "Bearer dummy-access-new"
  ])
  assert.equal(harness.storage.get("parent_token"), "dummy-access-new")
  assert.equal(harness.storage.get("parent_refresh_token"), "dummy-refresh-new")
  assert.equal(harness.navigations.length, 0)
})

test("logout 首次 401 后续期，重放使用新 access 与新 refresh，吊销当前会话", async (t) => {
  let activeAccess = ""
  let currentRefresh = "refresh-old"
  const revokedAccess = []
  const revokedRefresh = []
  const harness = createHttpHarness(t, (options) => {
    if (options.url.endsWith("/auth/refresh")) {
      assert.equal(options.data.refresh_token, "refresh-old")
      currentRefresh = "dummy-refresh-new"
      activeAccess = "dummy-access-new"
      options.success({
        statusCode: 200,
        data: { code: 0, data: { token: activeAccess, refresh_token: currentRefresh } }
      })
      return
    }

    assert.equal(options.url, "https://api.example/auth/logout")
    if (options.header.Authorization !== `Bearer ${activeAccess}`) {
      unauthorized(options)
      return
    }
    revokedAccess.push(activeAccess)
    if (options.data.refresh_token === currentRefresh) {
      revokedRefresh.push(currentRefresh)
      currentRefresh = ""
    }
    succeed(options)
  })

  const result = await harness.requestWithAuth({
    url: "/auth/logout",
    method: "POST",
    data: { refresh_token: "refresh-old" },
    silent: true
  })

  assert.equal(result.code, 0)
  const logouts = harness.requests.filter((request) => request.url.endsWith("/auth/logout"))
  assert.equal(logouts.length, 2)
  assert.equal(logouts[1].header.Authorization, "Bearer dummy-access-new")
  assert.equal(logouts[1].data.refresh_token, "dummy-refresh-new")
  assert.deepEqual(revokedAccess, ["dummy-access-new"])
  assert.deepEqual(revokedRefresh, ["dummy-refresh-new"])
  assert.equal(currentRefresh, "")
  assert.equal(harness.navigations.length, 0)
})

test("重放再次 401 不再刷新，清理轮换后的会话且只跳登录一次", async (t) => {
  let businessCalls = 0
  const harness = createHttpHarness(t, (options) => {
    if (options.url.endsWith("/auth/refresh")) {
      options.success({
        statusCode: 200,
        data: { code: 0, data: { token: "dummy-access-new", refresh_token: "dummy-refresh-new" } }
      })
      return
    }
    businessCalls += 1
    unauthorized(options)
  })

  await assert.rejects(harness.requestWithAuth({ url: "/parent/home/overview", method: "GET" }))
  assert.equal(businessCalls, 2)
  assert.equal(harness.requests.filter((request) => request.url.endsWith("/auth/refresh")).length, 1)
  assert.equal(harness.storage.has("parent_token"), false)
  assert.equal(harness.storage.has("parent_refresh_token"), false)
  assert.deepEqual(harness.navigations.map(([, options]) => options.url), ["/pages/auth/login"])
})

test("并发 40301 只跳同意页一次，不刷新会话且保留 statusCode", async (t) => {
  const harness = createHttpHarness(t, (options) => {
    options.success({ statusCode: 403, data: { code: 40301, message: "请先同意当前政策" } })
  })
  globalThis.uni.reLaunch = (options) => { harness.navigations.push(["reLaunch", options]) }

  const results = await Promise.allSettled([
    harness.requestWithAuth({ url: "/common/consent", method: "POST", data: { policy_version: "v1" } }),
    harness.requestWithAuth({ url: "/common/consent", method: "POST", data: { policy_version: "v1" } })
  ])
  assert.deepEqual(results.map((result) => result.status), ["rejected", "rejected"])
  assert.equal(results[0].reason.statusCode, 403)
  assert.equal(results[1].reason.statusCode, 403)
  assert.equal(harness.requests.filter((request) => request.url.endsWith("/auth/refresh")).length, 0)
  assert.deepEqual(harness.navigations.map(([, options]) => options.url), ["/pages/auth/consent"])
  assert.equal(harness.storage.get("parent_token"), "access-old")
})

test("deferConsentRedirect 保留 40301 给页面处理且不跳转", async (t) => {
  const harness = createHttpHarness(t, (options) => {
    options.success({ statusCode: 403, data: { code: 40301, message: "请先同意当前政策" } })
  })

  const [result] = await Promise.allSettled([
    harness.requestWithAuth({ url: "/common/messages", method: "GET", deferConsentRedirect: true })
  ])

  assert.equal(result.status, "rejected")
  assert.equal(result.reason.statusCode, 403)
  assert.equal(result.reason.code, 40301)
  assert.equal(harness.navigations.length, 0)
  assert.equal(harness.requests.filter((request) => request.url.endsWith("/auth/refresh")).length, 0)
  assert.equal(harness.storage.get("parent_token"), "access-old")
})

test("切园成功落盘新双 token 与用户，并清理跟随园所的缓存", async (t) => {
  const oldUser = { id: 9, roles: [{ role: "parent", kindergarten_id: 4 }] }
  const nextUser = { id: 9, roles: [{ role: "parent", kindergarten_id: 7 }] }
  const nextAccessToken = ["access", "next"].join("-")
  const harness = createHttpHarness(t, (options) => {
    assert.equal(options.url, "https://api.example/auth/switch-kindergarten")
    assert.equal(options.method, "POST")
    assert.equal(options.header.Authorization, "Bearer access-old")
    assert.deepEqual(options.data, { kindergarten_id: 7, refresh_token: "refresh-old" })
    succeed(options, {
      token: nextAccessToken,
      refresh_token: "refresh-next",
      user: nextUser
    })
  })
  harness.storage.set("parent_user", oldUser)

  const result = await harness.switchKindergartenSession(7)

  assert.equal(result.token, nextAccessToken)
  assert.equal(result.refresh_token, "refresh-next")
  assert.equal(harness.storage.get("parent_token"), nextAccessToken)
  assert.equal(harness.storage.get("parent_refresh_token"), "refresh-next")
  assert.deepEqual(harness.storage.get("parent_user"), nextUser)
  assert.equal(harness.scopedCacheClears.length, 1)
  assert.equal(harness.navigations.length, 0)
})

test("切园失败保留旧会话与用户，不清理跟随园所的缓存", async (t) => {
  const oldUser = { id: 9, roles: [{ role: "parent", kindergarten_id: 4 }] }
  const harness = createHttpHarness(t, (options) => {
    options.success({
      statusCode: 403,
      data: { code: 40300, message: "无权切换到该园所", data: null }
    })
  })
  harness.storage.set("parent_user", oldUser)

  await assert.rejects(
    harness.switchKindergartenSession(7),
    (error) => error.code === 40300 && error.message === "无权切换到该园所"
  )

  assert.equal(harness.storage.get("parent_token"), "access-old")
  assert.equal(harness.storage.get("parent_refresh_token"), "refresh-old")
  assert.deepEqual(harness.storage.get("parent_user"), oldUser)
  assert.equal(harness.scopedCacheClears.length, 0)
  assert.equal(harness.navigations.length, 0)
})

test("切园 401 清理失效会话并回登录，不误清跟随园所的缓存", async (t) => {
  const harness = createHttpHarness(t, unauthorized)
  harness.storage.set("parent_user", { id: 9, roles: [{ role: "parent", kindergarten_id: 4 }] })

  await assert.rejects(harness.switchKindergartenSession(7), (error) => error.code === 40100)

  assert.equal(harness.storage.has("parent_token"), false)
  assert.equal(harness.storage.has("parent_refresh_token"), false)
  assert.equal(harness.storage.has("parent_user"), false)
  assert.equal(harness.scopedCacheClears.length, 0)
  assert.deepEqual(harness.navigations.map(([, options]) => options.url), ["/pages/auth/login"])
})
