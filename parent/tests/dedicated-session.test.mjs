import assert from "node:assert/strict"
import test from "node:test"
import { createParentSession } from "../src/utils/dedicatedSession.mjs"

const app = { role: "parent", app_id: "app-a", kindergarten_id: 17, environment: "staging", release_version: "2.0" }
const runtime = { appId: "app-a", envVersion: "trial", version: "" }
const user = { id: 41, roles: [{ role: "parent", kindergarten_id: 17 }], avatar: "signed-user" }
const login = { user, token: "demo", refresh_token: "next" }
const students = [{ id: 1, is_current: true, avatar: "signed-child" }, { id: 2 }]

function fixture() {
  const map = new Map([["parent_current_student_id", 1], ["parent_token", "shared"]])
  const storage = {
    getStorageSync: key => map.get(key),
    setStorageSync: (key, value) => map.set(key, value),
    removeStorageSync: key => map.delete(key)
  }
  function open(edition = app, info = runtime) {
    return createParentSession(edition, storage, () => info)
  }
  return { map, open }
}

test("专属包使用当前微信 AppID，开发和体验版只可接测试环境，正式版必须有相同版本", () => {
  const { open } = fixture()
  assert.deepEqual(open().loginIdentity(), { app_id: "app-a", kindergarten_id: 17, release_version: "2.0" })
  assert.equal(open(app, { ...runtime, envVersion: "develop" }).loginIdentity().app_id, "app-a")
  const production = { ...app, environment: "production" }
  const release = { ...runtime, envVersion: "release", version: "2.0" }
  assert.equal(open(production, release).loginIdentity().app_id, "app-a")
  for (const [edition, info] of [
    [production, runtime], [app, release], [production, { ...release, version: "" }],
    [app, { ...runtime, version: "2.1" }], [app, { ...runtime, appId: "app-b" }],
    [{ ...app, role: "teacher" }, runtime], [app, null], [app, {}]
  ]) assert.throws(() => open(edition, info).loginIdentity(), { code: "INVALID_APP" })
})

test("待绑定不能进入业务，绑定响应只接受本园唯一家长身份和完整凭证", () => {
  const session = fixture().open()
  session.acceptLogin({ ...login, user: { id: 42, roles: [] } })
  assert.equal(session.bound, false)
  assert.throws(() => session.restoreStudents(students))
  for (const result of [
    { ...login, token: "" }, { ...login, refresh_token: "" },
    { ...login, user: { ...user, roles: [] } },
    { ...login, user: { ...user, roles: [{ role: "parent", kindergarten_id: 18 }] } },
    { ...login, user: { ...user, roles: [{ role: "teacher", kindergarten_id: 17 }] } },
    { ...login, user: { ...user, roles: [...user.roles, ...user.roles] } }
  ]) assert.throws(() => session.acceptLogin(result, true))
  session.acceptLogin(login, true)
  assert.equal(session.bound, true)
  assert.equal(session.user.id, user.id)
  assert.equal(session.refreshToken, "next")
})

test("只恢复同环境、应用、园所、版本、账号且仍在名单的选择，从不自动领用首孩", () => {
  const { open, map } = fixture()
  const session = open()
  session.acceptLogin(login)
  assert.equal(session.restoreStudents(students), null)
  assert.throws(() => session.choose(2, { id: 1 }))
  assert.throws(() => session.choose(3, { id: 3 }))
  session.choose(2, { id: 2 })
  assert.equal(session.studentId, 2)
  assert.equal(map.get("parent_current_student_id"), 1)
  assert.equal(map.get("parent_token"), "shared")
  assert.deepEqual([...map.values()], [1, "shared", 2])
  for (const [edition, uid] of [
    [app, 44], [{ ...app, kindergarten_id: 18 }, 41], [{ ...app, app_id: "app-b" }, 41],
    [{ ...app, environment: "production" }, 41], [{ ...app, release_version: "2.1" }, 41]
  ]) {
    const other = open(edition, {
      appId: edition.app_id, envVersion: edition.environment === "production" ? "release" : "trial", version: edition.release_version
    })
    other.acceptLogin({ ...login, user: { id: uid, roles: [{ role: "parent", kindergarten_id: edition.kindergarten_id }] } })
    assert.equal(other.restoreStudents(students), null)
  }
  const restored = open()
  assert.equal(restored.studentId, null)
  assert.equal(restored.token, "")
  restored.acceptLogin(login)
  assert.equal(restored.studentId, null)
  assert.equal(restored.restoreStudents(students), 2)
  assert.equal(restored.restoreStudents([{ id: 4 }, { id: 5 }]), null)
  assert.equal(restored.restoreStudents([{ id: 4 }]), null, "失效后名单缩减仍需主动重选")
  restored.choose(4, { id: 4 })
  assert.equal(restored.restoreStudents([{ id: 4 }]), 4)
  assert.equal(restored.restoreStudents([]), null)
})

test("首次登录的唯一孩子可直接进入，撤权后的重登和冷启必须确认，即使只剩一位", () => {
  const { open, map } = fixture()
  const session = open()
  session.acceptLogin(login)
  assert.equal(session.restoreStudents([{ id: 1 }]), 1)
  session.forgetStudent()
  session.clear()
  session.acceptLogin(login)
  assert.equal(session.restoreStudents([{ id: 2 }]), null)
  assert.equal(session.restoreStudents([{ id: 2 }]), null)
  // 只保留无身份内容的待选标记和既有共享版的两项测试值。
  assert.deepEqual([...map.values()], [1, "shared", "choose"])
  const other = open()
  other.acceptLogin({ ...login, user: { ...user, id: 42 } })
  assert.equal(other.restoreStudents([{ id: 3 }]), 3)
  const upgraded = open({ ...app, release_version: "2.1" })
  upgraded.acceptLogin(login)
  assert.equal(upgraded.restoreStudents([{ id: 4 }]), 4)
  const cold = open()
  cold.acceptLogin(login)
  assert.equal(cold.restoreStudents([{ id: 2 }]), null)
  assert.throws(() => cold.choose(2, { id: 1 }))
  assert.equal(cold.restoreStudents([{ id: 2 }]), null)
  cold.choose(2, { id: 2 })
  const next = open()
  next.acceptLogin(login)
  assert.equal(next.restoreStudents([{ id: 2 }]), 2)
})

test("无持久存储时会话清空仍不把撤权当作首次进入", () => {
  const session = createParentSession(app, {}, () => runtime)
  session.acceptLogin(login)
  assert.equal(session.restoreStudents([{ id: 1 }]), 1)
  assert.equal(session.restoreStudents([{ id: 2 }]), null)
  session.clear()
  session.acceptLogin(login)
  assert.equal(session.restoreStudents([{ id: 2 }]), null)
})

test("切换时使旧响应、签名头像和授权缓存失效，登出仅移除本域持久选择", () => {
  const { open, map } = fixture()
  const session = open()
  session.acceptLogin(login)
  session.restoreStudents(students)
  session.choose(1, { id: 1 })
  session.cache.setStorageSync("entitlement_cache", { modules: ["growth"] })
  session.updateUser(user)
  const version = session.version
  session.setConsent(true)
  session.checkMedia(version)
  session.choose(2, { id: 2 })
  assert.notEqual(session.version, version)
  assert.throws(() => session.checkMedia(version), { code: "SESSION_CHANGED" })
  assert.ok(!session.cache.getStorageSync("entitlement_cache"))
  assert.ok(!session.user.avatar)
  assert.throws(() => session.updateUser({ ...user, id: 42 }))
  session.clear()
  assert.equal(session.token, "")
  assert.equal(session.user, null)
  assert.equal(session.studentId, null)
  assert.deepEqual([...map.values()], [1, "shared"])
})

test("只读资格只采信本园服务端标记，不能用待绑定、伪造名单或失效的记忆选择进入业务", () => {
  const { open } = fixture()
  const session = open()
  const readOnly = { ...login, album_read_only: true }
  const retained = { id: 7, album_read_only: true }
  for (const invalid of [
    { ...readOnly, user: { id: 42, roles: [] } }, { ...login, album_read_only: "false" }
  ]) assert.throws(() => session.acceptLogin(invalid), { code: "INVALID_SESSION" })
  session.acceptLogin(readOnly)
  for (const list of [
    [students[0]], [retained, students[0]], [{ ...retained, album_read_only: 1 }],
    [{ ...retained, kindergarten_id: 18 }], [retained, retained]
  ]) assert.throws(() => session.restoreStudents(list), { code: "INVALID_SESSION" })
  assert.equal(session.restoreStudents([retained]), 7)
  const next = open()
  next.acceptLogin(login)
  assert.equal(next.restoreStudents([students[0]]), null, "记忆中的 7 已失效，不能自动切到同胞")
  next.restoreStudents([retained, students[0]])
  assert.equal(next.albumReadOnly, false)
  assert.throws(() => next.choose(7, { id: 7 }), { code: "INVALID_SESSION" })
  next.choose(7, retained)
  assert.equal(next.albumReadOnly, true)
  assert.throws(() => next.choose(1, { id: 1, album_read_only: true }), { code: "INVALID_SESSION" })
  next.forgetStudent()
  assert.equal(next.albumReadOnly, false)
})

test("专属业务页只随账号失效关闭，切换孩子与回退仍分别让旧媒体失效", () => {
  const s = fixture().open()
  s.acceptLogin(login)
  s.setConsent(true)
  s.restoreStudents(students)
  s.choose(1, students[0])
  const ended = []
  let media = 0
  s.onSessionInvalidated(() => ended.push("后台首页"))
  const off = s.onSessionInvalidated(() => ended.push("已卸载"))
  s.onSessionInvalidated(() => { throw new Error("模拟页面清理异常") })
  s.onSessionInvalidated(() => ended.push("前台详情"))
  off()
  s.onMediaInvalidated(() => { media++ })
  const rollBack = s.choose(2, students[1])
  s.onMediaInvalidated(() => { media++ })
  rollBack()
  assert.equal(media, 2)
  assert.equal(s.studentId, 1)
  assert.deepEqual(ended, [])
  s.clear({ interrupted: true })
  assert.deepEqual(ended, ["后台首页", "前台详情"])
  s.acceptLogin(login)
  assert.equal(ended.length, 2)
  s.setConsent(true)
  s.onSessionInvalidated(() => ended.push("同意撤销"))
  s.setConsent(false)
  assert.equal(ended.at(-1), "同意撤销")
})
