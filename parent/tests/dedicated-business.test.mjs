import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { createParentSession } from "../src/utils/dedicatedSession.mjs"
import { schoolMessagePath } from "../src/utils/dedicatedEntry.mjs"

function load(file, bindings, methods) {
  const source = readFileSync(new URL("../src/" + file, import.meta.url), "utf8")
    .replace(/^import\s+[\s\S]*?\s+from\s+["'][^"']+["'];?\s*$/gm, "")
    .replace(/^export /gm, "")
  return new Function(...Object.keys(bindings), source + "\nreturn { " + methods + " }")(...Object.values(bindings))
}

function auth() {
  const app = { role: "parent", app_id: "demo", environment: "staging", release_version: "1", kindergarten_id: 17 }
  const session = createParentSession(app, {}, () => ({ appId: "demo", envVersion: "trial" }))
  session.acceptLogin({ user: { id: 5, roles: [{ role: "parent", kindergarten_id: 17 }] }, token: "demo", refresh_token: "next" })
  session.setConsent(true)
  session.restoreStudents([{ id: 7 }, { id: 8 }])
  return session
}

test("专属任务未选不请求或跳学号加绑，未授权与撤回不区分，不暴露响应或重试另一孩子", async () => {
  const session = auth()
  const calls = []
  const task = load("api/parent-task.js", {
    parentSession: session, getCurrentStudentId: () => session.studentId,
    getSessionVersion: () => 1, getSelectionRevision: () => session.version,
    fetchParentHomeOverview: () => assert.fail("不得使用 overview 兜底")
  }, "withStudentScope")
  await assert.rejects(task.withStudentScope(() => assert.fail()), { code: "INVALID_SCOPE" })
  session.choose(8, { id: 8 })
  for (const code of [40300, 40400]) {
    await assert.rejects(task.withStudentScope(id => {
      calls.push(id)
      throw { code, message: "敏感标题", data: { name: "其他孩子" } }
    }), error => error.code === 40400 && !error.data && !error.message.includes("敏感"))
  }
  assert.deepEqual(calls, [8, 8])
  assert.equal(session.studentId, 8)
})

test("专属任务取数期间撤权、换孩或离页，结果不可显示或当作新选择重试", async () => {
  for (const mode of ["revoke", "switch", "leave"]) {
    const session = auth()
    session.choose(8, { id: 8 })
    let active = true
    const task = load("api/parent-task.js", {
      parentSession: session, getCurrentStudentId: () => session.studentId,
      getSessionVersion: () => 1, getSelectionRevision: () => session.version,
      fetchParentHomeOverview: () => assert.fail("不得使用 overview 兜底")
    }, "withStudentScope")
    const calls = []
    const pending = task.withStudentScope(async id => {
      calls.push(id)
      return { title: "原孩子任务" }
    }, () => active)
    if (mode === "revoke") session.setConsent(false)
    if (mode === "switch") session.choose(7, { id: 7 })
    if (mode === "leave") active = false
    await assert.rejects(pending, /任务查看范围已变化/)
    assert.deepEqual(calls, [8])
  }
})

test("专属切换等待期间离页，迟到的确认不能改选或替换当前栈", async () => {
  const session = auth()
  session.choose(7, { id: 7 })
  let active = true, release
  const confirmation = new Promise(resolve => { release = resolve })
  const visits = []
  const { switchSchoolStudent } = load("utils/schoolStudent.js", {
    parentSession: session, switchStudent: () => confirmation, fetchStudents: () => assert.fail(),
    uni: { reLaunch(options) { visits.push(options.url); options.success() } }
  }, "switchSchoolStudent")
  const switching = switchSchoolStudent(8, "/pages/messages/index", () => active)
  active = false
  release({ data: { current_student: { id: 8 } } })
  await assert.rejects(switching, { code: "SESSION_CHANGED" })
  assert.equal(session.studentId, 7)
  assert.deepEqual(visits, [])
})

test("专属切换等待服务端确认后才落盘并替换页面栈，失败保留之前的选择", async () => {
  const session = auth()
  session.choose(7, { id: 7 })
  const visits = []
  let response = { id: 7 }
  const { switchStudent } = load("api/parent-home.js", {
    parentSession: session,
    requestWithAuth: async options => {
      assert.equal(session.studentId, 7)
      assert.deepEqual(options.data, { student_id: 8 })
      return { data: { current_student: response } }
    }
  }, "switchStudent")
  const { switchSchoolStudent } = load("utils/schoolStudent.js", {
    parentSession: session, switchStudent, fetchStudents: () => assert.fail("普通切换走首页接口"),
    uni: { reLaunch(options) { visits.push(options.url); options.success?.() } }
  }, "switchSchoolStudent")
  await assert.rejects(switchSchoolStudent(8, "/pages/messages/index"))
  assert.deepEqual(visits, [])
  assert.equal(session.studentId, 7)
  response = { id: 8 }
  await switchSchoolStudent(8, "/pages/messages/index")
  assert.deepEqual(visits, ["/pages/messages/index"])
  assert.equal(session.studentId, 8)
})

test("切换孩子的跳转被拒绝时回到原选择，旧媒体失效，迟到失败不能恢复已退出身份", async () => {
  for (const logout of [false, true]) {
    const session = auth()
    session.choose(7, { id: 7 })
    const version = session.version
    const { switchSchoolStudent } = load("utils/schoolStudent.js", {
      parentSession: session,
      switchStudent: async id => ({ data: { current_student: { id } } }),
      fetchStudents: () => assert.fail("普通切换走首页接口"),
      uni: { reLaunch() {
        if (logout) session.clear()
        return Promise.reject(new Error("reLaunch:fail synthetic"))
      } }
    }, "switchSchoolStudent")
    await assert.rejects(switchSchoolStudent(8, "/pages/messages/index"), { message: "切换孩子失败，请重试" })
    assert.equal(session.studentId, logout ? null : 7)
    assert.throws(() => session.checkMedia(version), { code: "SESSION_CHANGED" })
  }
})

test("在读切换到只读同胞时重新读取名单，只进入对应孩子班级相册，撤权后不导航", async () => {
  const session = auth()
  const sibling = { id: 8, album_read_only: true }
  const roster = [{ id: 7 }, sibling]
  session.restoreStudents(roster)
  session.choose(7, { id: 7 })
  const visits = []
  let list = [{ id: 7 }]
  const { switchSchoolStudent } = load("utils/schoolStudent.js", {
    parentSession: session, switchStudent: () => assert.fail("不能对只读孩子写入"),
    fetchStudents: async () => ({ data: { list } }),
    uni: { reLaunch(options) { visits.push(options.url); options.success?.() } }
  }, "switchSchoolStudent")
  await assert.rejects(switchSchoolStudent(8, "/pages/index/index"))
  assert.deepEqual(visits, [])
  assert.equal(session.studentId, 7)
  list = roster
  await switchSchoolStudent(8, "/pages/messages/index")
  assert.deepEqual(visits, ["/pages/album/index?student_id=8"])
  assert.equal(session.albumReadOnly, true)
})

test("专属消息只允许受信的业务路径，旧任务消息中的孩子字段仅用于核对后剔除", () => {
  assert.equal(schoolMessagePath("/pages/tasks/detail?id=8&student_id=7", 7), "/pages/tasks/detail?id=8")
  assert.equal(schoolMessagePath("/pages/notice/detail?id=6", 7), "/pages/notice/detail?id=6")
  for (const path of ["/pages/tasks/detail?id=8&student_id=9", "/pages/tasks/detail?id=8&token=value",
    "/pages/auth/bind", "/pages/kindergartens/index", "/pages/../auth/login", "https://untrusted.invalid"]) {
    assert.equal(schoolMessagePath(path, 7), "")
  }
})

test("仅专属页面显式隐藏应用与朋友圈转发菜单，不提供分享或海报处理器", () => {
  const calls = []
  const { createApp } = load("main.js", {
    parentSession: auth(), App: {}, createSSRApp: () => ({ mixin(mixin) { mixin.onShow() } }),
    registerSchoolEntry() {}, fetchStudents() {}, nextTick: () => Promise.resolve(),
    wx: { hideShareMenu(options) { calls.push(options.menus) } }
  }, "createApp")
  createApp()
  assert.deepEqual(calls, [["shareAppMessage", "shareTimeline"]])
  const pages = JSON.parse(readFileSync(new URL("../src/pages.json", import.meta.url), "utf8")).pages
  for (const { path } of [...pages, { path: "pages/profile/dedicated" }]) {
    const page = readFileSync(new URL("../src/" + path + ".vue", import.meta.url), "utf8")
    assert.doesNotMatch(page, /onShare(AppMessage|Timeline)|open-type="share"|showShareMenu|showShareImageMenu/)
  }
})

test("专属选孩修订只随专属会话变化，首页与个人页不能读取共享编号和标记", () => {
  const parentSession = auth()
  const uni = new Proxy({}, { get() { assert.fail("持久选择只能由专属会话读写") } })
  const selector = load("utils/currentStudent.js", { parentSession, uni },
    "getSelectionRevision, getCurrentStudentId, setCurrentStudentId, setHomeReselectionRequired, homeReselectionRequired")
  assert.equal(selector.getSelectionRevision(), parentSession.version)
  const before = selector.getSelectionRevision()
  parentSession.choose(8, { id: 8 })
  assert.notEqual(selector.getSelectionRevision(), before)
  selector.setHomeReselectionRequired(true)
  selector.setCurrentStudentId(7)
  assert.equal(selector.homeReselectionRequired(), false)
  assert.equal(selector.getCurrentStudentId(), 8)
  assert.equal(selector.getSelectionRevision(), parentSession.version)
})
