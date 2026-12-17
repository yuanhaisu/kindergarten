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

test("消息入口 deferConsentRedirect 保留 40301 且不自动跳转", async (t) => {
  const navigations = []
  const previousUni = globalThis.uni
  globalThis.uni = {
    request(options) {
      options.success({ statusCode: 403, data: { code: 40301, message: "请先同意当前政策" } })
    },
    reLaunch(options) {
      navigations.push(options.url)
      options.complete?.()
    },
    showToast() {}
  }
  t.after(() => {
    if (previousUni === undefined) delete globalThis.uni
    else globalThis.uni = previousUni
  })

  const bindings = {
    getSessionVersion: () => 0,
    config: { baseURL: "https://api.example" },
    uni: globalThis.uni,
    getCurrentPages() { return [] },
    clearAuth() {},
    clearScopedCaches() {},
    getRefreshToken() { return "refresh" },
    getToken() { return "access" },
    setRefreshToken() {},
    setToken() {},
    setUser() {},
    rememberPendingRoute() {}
  }
  const factory = new Function(
    ...Object.keys(bindings),
    `${compiledHttp}\nreturn { requestWithAuth }`
  )
  const { requestWithAuth } = factory(...Object.values(bindings))

  const [result] = await Promise.allSettled([
    requestWithAuth({ url: "/parent/students", method: "GET", deferConsentRedirect: true })
  ])

  assert.equal(result.status, "rejected")
  assert.equal(result.reason.statusCode, 403)
  assert.equal(result.reason.code, 40301)
  assert.deepEqual(navigations, [])
})
