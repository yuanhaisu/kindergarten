import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const HERE = dirname(fileURLToPath(import.meta.url))
const LOGIN_FILE = join(HERE, "../src/utils/login.js")
const compiledLogin = readFileSync(LOGIN_FILE, "utf8")
  .replace(/^import\s+[\s\S]*?\s+from\s+["'][^"']+["'];?\s*$/gm, "")
  .replace(/^export /gm, "")

function createLoginHarness(t, overrides = {}) {
  const calls = []
  const navigations = []
  const uni = {
    reLaunch(options) { navigations.push(options) }
  }
  const bindings = {
    uni,
    parentSession: null,
    wxCodeLogin: async () => ({}),
    getConsentStatus: async () => {
      calls.push(["getConsentStatus"])
      if (overrides.getConsentStatus) return overrides.getConsentStatus()
      return { data: { consented: true } }
    },
    getToken: () => overrides.token === undefined ? "access" : overrides.token,
    setRefreshToken() {},
    setToken() {},
    setUser() {},
    clearEntitlementCache() {}
  }
  const factory = new Function(...Object.keys(bindings), `${compiledLogin}\nreturn { ensureConsent }`)
  return { ...factory(...Object.values(bindings)), calls, navigations }
}

test("ensureConsent 在 401 后返回 false，阻止调用方继续清理待回跳或跳首页", async (t) => {
  const harness = createLoginHarness(t, {
    getConsentStatus: async () => { throw { code: 40100, message: "登录状态已失效" } }
  })

  assert.equal(await harness.ensureConsent(), false)
  assert.deepEqual(harness.calls, [["getConsentStatus"]])
  assert.deepEqual(harness.navigations, [])
})

test("ensureConsent 兼容保留 statusCode 的 401 错误", async (t) => {
  const harness = createLoginHarness(t, {
    getConsentStatus: async () => { throw { statusCode: 401, message: "登录状态已失效" } }
  })

  assert.equal(await harness.ensureConsent(), false)
})

test("ensureConsent 对网络与 5xx 异常保持不阻断，交由后续业务请求处理", async (t) => {
  for (const error of [{ message: "网络异常" }, { code: 50000, message: "服务异常" }]) {
    const harness = createLoginHarness(t, {
      getConsentStatus: async () => { throw error }
    })
    assert.equal(await harness.ensureConsent(), true)
  }
})

test("ensureConsent 未同意时仍跳转阻断页并返回 false", async (t) => {
  const harness = createLoginHarness(t, {
    getConsentStatus: async () => ({ data: { consented: false } })
  })

  assert.equal(await harness.ensureConsent(), false)
  assert.deepEqual(harness.navigations, [{ url: "/pages/auth/consent" }])
})

test("ensureConsent 无 token 时不发请求", async (t) => {
  const harness = createLoginHarness(t, { token: "" })

  assert.equal(await harness.ensureConsent(), true)
  assert.deepEqual(harness.calls, [])
})
