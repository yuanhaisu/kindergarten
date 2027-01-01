import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { createParentSession } from "../src/utils/dedicatedSession.mjs"

const source = readFileSync(new URL("../src/utils/login.js", import.meta.url), "utf8")
  .replace(/^import\s+[\s\S]*?\s+from\s+["'][^"']+["'];?\s*$/gm, "")
  .replace(/^export /gm, "")

function loginHarness({ appId = "demo", shared = false, conflict = false, delay = false } = {}) {
  const app = { role: "parent", app_id: "demo", kindergarten_id: 17, release_version: "2.0", environment: "staging" }
  const session = shared ? null : createParentSession(app, {}, () => ({ appId, envVersion: "trial" }))
  const calls = []
  const bindings = {
    parentSession: session,
    uni: { login(options) { calls.push(options); if (!delay) options.success({ code: "demo" }) } },
    getSessionVersion: () => session?.version || 0,
    getToken: () => session?.token || "",
    wxCodeLogin: async () => {
      if (conflict) throw { code: 40900, message: "敏感冲突详情" }
      return { data: { user: { id: 33, roles: [] }, token: "pre", refresh_token: "next" } }
    },
    getConsentStatus: async () => { throw { code: 50000 } }
  }
  const create = new Function(...Object.keys(bindings), source + "\nreturn { silentLogin, ensureLogin, toLoginError, ensureConsent }")
  return { ...create(...Object.values(bindings)), session, calls }
}

test("先核验当前微信 AppID，再请求一次性码；退出后迟到的微信回调无法完成登录", async () => {
  const invalid = loginHarness({ appId: "other" })
  await assert.rejects(invalid.silentLogin(), { code: "INVALID_APP" })
  assert.equal(invalid.calls.length, 0)
  const old = loginHarness({ delay: true })
  const request = old.silentLogin()
  old.session.clear()
  old.calls[0].success({ code: "old" })
  await assert.rejects(request, { code: "SESSION_CHANGED" })
  assert.equal(old.session.token, "")
})

test("专属待绑定凭证只进内存，未核实同意不能继续，普通页面不会自动重复登录", async () => {
  const h = loginHarness()
  await assert.rejects(h.ensureLogin(), { code: "LOGIN_REQUIRED" })
  assert.equal(h.calls.length, 0)
  await h.silentLogin()
  assert.equal(h.session.token, "pre")
  assert.equal(await h.ensureLogin(), true)
  assert.equal(await h.ensureConsent(), false)
})

test("共享与专属微信身份冲突只提示联系园所管理员核实，不展示原始错误或自动再次换码", async () => {
  for (const shared of [false, true]) {
    const h = loginHarness({ shared, conflict: true })
    await assert.rejects(h.silentLogin(), { code: 40900 })
    await assert.rejects(h.ensureLogin())
    assert.equal(h.calls.length, 1)
    assert.deepEqual(h.toLoginError({ code: 40900, message: "敏感冲突详情" }), {
      title: "微信身份需要核实", detail: "请联系园所管理员核实微信身份", terminal: true
    })
  }
})

test("专属旧包或园所停用时给出固定更新指引，不回显内部错误", () => {
  const state = loginHarness().toLoginError({ code: 40300, message: "private" })
  assert.match(state.detail, /更新/)
  assert.match(state.detail, /园所/)
  assert.ok(state.terminal)
  assert.doesNotMatch(JSON.stringify(state), /private/)
})

test("专属登录、任务预检和名单检查不直接显示服务端错误原文", () => {
  for (const code of [50300, 50000, 42200, undefined]) {
    const issue = loginHarness().toLoginError({ code, message: "private-task-response" })
    assert.doesNotMatch(JSON.stringify(issue), /private-task-response/)
    assert.match(issue.detail, /重试/)
    assert.ok(!issue.terminal)
  }
})
