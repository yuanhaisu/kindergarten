import test from "node:test"
import assert from "node:assert/strict"
import { createParentSession } from "../src/utils/dedicatedSession.mjs"
import { createParentGate } from "../src/utils/dedicatedGate.mjs"

const app = { app_id: "sample", role: "parent", environment: "staging", release_version: "2.0", kindergarten_id: 17 }
const destination = "/pages/notice/detail?id=27"
function login(version, id = 30) {
  return {
    user: { id, roles: [{ role: "parent", kindergarten_id: 17 }] },
    current_policy_version: version, token: "sample-" + id + version, refresh_token: "sample-next"
  }
}

function fixture({ retained = true, renewed = login("v2") } = {}) {
  const session = createParentSession(app, {}, () => ({ appId: "sample", envVersion: "develop" }))
  if (retained) {
    session.acceptLogin(login("v1"))
    session.setConsent(true)
    session.restoreStudents([{ id: 5 }])
    // 业务请求收到 40301，跳转前清空同意状态，保留当前凭证。
    session.setConsent(false)
  }
  session.entry.remember(destination)
  const calls = []
  const api = {
    async getConsentStatus() {
      assert.equal(session.consented, false)
      calls.push("status-" + session.policyVersion)
      return { data: { policy_version: "v2", consented: true } }
    },
    async silentLogin() {
      assert.equal(session.consented, false)
      calls.push("login")
      session.acceptLogin(renewed)
      return renewed
    },
    async fetchStudents() {
      assert.equal(session.consented, true)
      calls.push("students")
      return { data: { list: [{ id: 5 }] } }
    }
  }
  return { gate: createParentGate(session, api), session, api, calls }
}

test("旧会话在同意新版后只换码一次，重新确认同意和名单后返回原通知", async () => {
  const { gate, session, calls } = fixture()
  assert.deepEqual(await gate.open(), { stage: "ready", url: destination })
  assert.deepEqual(calls, ["status-v1", "login", "status-v2", "students"])
  assert.equal(session.policyVersion, "v2")
  assert.equal(session.studentId, 5)
  assert.equal(session.entry.take(), "")
})

test("旧身份的同意不能代替重登后的同意，待同意时不消费返回目标", async () => {
  const { gate, session, api, calls } = fixture()
  const getStatus = api.getConsentStatus
  api.getConsentStatus = async () => {
    const result = await getStatus()
    result.data.consented = session.policyVersion === "v1"
    return result
  }
  assert.deepEqual(await gate.open(), { stage: "consent" })
  assert.equal(session.consented, false)
  assert.equal(session.studentId, null)
  assert.deepEqual(calls, ["status-v1", "login", "status-v2"])
  api.getConsentStatus = getStatus
  assert.deepEqual(await gate.open(), { stage: "ready", url: destination })
  assert.deepEqual(calls.slice(3), ["status-v2", "students"])
})

test("已有旧会话仍未同意时先重新核对，新版同意后再开门禁不重复换码", async () => {
  const { gate, api, calls, session } = fixture()
  const getStatus = api.getConsentStatus
  api.getConsentStatus = async () => {
    const result = await getStatus()
    result.data.consented = false
    return result
  }
  assert.equal((await gate.open()).stage, "consent")
  assert.equal(session.consented, false)
  api.getConsentStatus = getStatus
  assert.deepEqual(await gate.open(), { stage: "ready", url: destination })
  assert.deepEqual(calls, ["status-v1", "login", "status-v2", "status-v2", "students"])
})

test("换码后仍是旧版本或刚签发的凭证不符时阻断，单次门禁不循环登录", async () => {
  for (const retained of [true, false]) {
    const { gate, session, calls } = fixture({ retained, renewed: login("v1") })
    assert.deepEqual(await gate.open(), { stage: "policy" })
    assert.deepEqual(calls, retained ? ["status-v1", "login"] : ["login", "status-v1"])
    assert.equal(session.consented, false)
    assert.equal(session.entry.take(), destination)
  }
})

test("重登后协议再次改变时拒绝使用前一次同意，不读取名单", async () => {
  const { gate, api, calls, session } = fixture()
  const getStatus = api.getConsentStatus
  api.getConsentStatus = async () => {
    const result = await getStatus()
    if (session.policyVersion === "v2") result.data.policy_version = "v3"
    return result
  }
  assert.deepEqual(await gate.open(), { stage: "policy" })
  assert.deepEqual(calls, ["status-v1", "login", "status-v2"])
  assert.equal(session.consented, false)
  assert.equal(session.entry.take(), destination)
})

test("缺失或无效的版本不触发自动换码", async () => {
  for (const version of [undefined, "", "  ", 2]) {
    const { gate, api, calls, session } = fixture()
    api.getConsentStatus = async () => ({ data: { policy_version: version, consented: true } })
    assert.equal((await gate.open()).stage, "policy")
    assert.deepEqual(calls, [])
    assert.equal(session.consented, false)
  }
})

test("换码或第二次核对断网时不能进入业务，手动重试只核实尚需的步骤", async () => {
  for (const duringLogin of [true, false]) {
    const { gate, api, session, calls } = fixture()
    const original = { ...api }
    if (duringLogin) api.silentLogin = async () => { throw new Error("offline") }
    else api.getConsentStatus = async () => {
      if (session.policyVersion === "v2") throw new Error("offline")
      return original.getConsentStatus()
    }
    await assert.rejects(gate.open(), /offline/)
    assert.equal(session.consented, false)
    assert.equal(calls.includes("students"), false)
    Object.assign(api, original)
    assert.deepEqual(await gate.open(), { stage: "ready", url: destination })
    assert.equal(calls.filter(step => step === "login").length, 1)
  }
})

test("重登成为另一监护人时，前账号通知、孩子与权限全部失效", async () => {
  const { gate, session, api, calls } = fixture({ renewed: login("v2", 31) })
  api.fetchStudents = async () => {
    assert.equal(session.user.id, 31)
    assert.equal(session.studentId, null)
    assert.equal(session.canChoose(5), false)
    assert.equal(session.consented, true)
    return { data: { list: [{ id: 8 }] } }
  }
  assert.deepEqual(await gate.open(), { stage: "ready", url: "/pages/index/index" })
  assert.deepEqual(calls, ["status-v1", "login", "status-v2"])
  assert.equal(session.studentId, 8)
  assert.equal(session.entry.take(), "")
})

test("换码后有新入口或登录页已卸载时，中止旧流程并保留新目标", async () => {
  for (const disposed of [false, true]) {
    const { gate, api, session, calls } = fixture()
    const renew = api.silentLogin
    api.silentLogin = async () => {
      const result = await renew()
      if (disposed) gate.dispose()
      else session.beginEntry({ path: "pages/notice/detail", query: { id: "99" } })
      return result
    }
    await assert.rejects(gate.open(), { code: "SESSION_CHANGED" })
    assert.equal(session.consented, false)
    assert.deepEqual(calls, ["status-v1", "login"])
    assert.equal(session.entry.take(), disposed ? destination : "/pages/notice/detail?id=99")
  }
})

test("重登后的同意请求迟到时，不能恢复断网前会话", async () => {
  const { gate, api, session, calls } = fixture()
  const getStatus = api.getConsentStatus
  api.getConsentStatus = async () => {
    const result = await getStatus()
    if (session.policyVersion === "v2") session.clear({ interrupted: true })
    return result
  }
  await assert.rejects(gate.open(), { code: "SESSION_CHANGED" })
  assert.equal(session.consented, false)
  assert.equal(session.token, "")
  assert.deepEqual(calls, ["status-v1", "login", "status-v2"])
})

test("身份变化和旧登录页卸载重叠时，新门禁也不能沿用前账号的通知", async () => {
  const { gate, api, session, calls } = fixture({ renewed: login("v2", 31) })
  const renew = api.silentLogin
  api.silentLogin = async () => {
    const result = await renew()
    gate.dispose()
    return result
  }
  await assert.rejects(gate.open(), { code: "SESSION_CHANGED" })
  assert.deepEqual(calls, ["status-v1", "login"])
  assert.equal(session.consented, false)
  api.fetchStudents = async () => ({ data: { list: [{ id: 8 }] } })
  assert.deepEqual(await createParentGate(session, api).open(), { stage: "ready", url: "/pages/index/index" })
  assert.equal(session.user.id, 31)
  assert.equal(session.studentId, 8)
})
