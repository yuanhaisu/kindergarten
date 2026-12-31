import test from "node:test"
import assert from "node:assert/strict"
import { createParentSession } from "../src/utils/dedicatedSession.mjs"
import { createParentGate } from "../src/utils/dedicatedGate.mjs"

const app = { app_id: "demo", role: "parent", environment: "staging", release_version: "2.0", kindergarten_id: 17 }
const pending = { token: "pre", refresh_token: "pre2", user: { id: 24, roles: [] }, current_policy_version: "v1" }
const active = {
  current_policy_version: "v1",
  token: "demo", refresh_token: "next", user: { id: 30, roles: [{ role: "parent", kindergarten_id: 17 }] },
  kindergartens: [{ kindergarten_id: 17 }]
}
function fixture({ bound = true, list = [{ id: 1 }], code = "abc123", consented = true, storage = {}, ...extra } = {}) {
  const session = createParentSession(app, storage, () => ({ appId: "demo", envVersion: "develop" }))
  const calls = []
  const api = {
    async silentLogin() { calls.push("login"); session.acceptLogin(bound ? active : pending) },
    async getConsentStatus() { calls.push("consent"); return { data: { consented, policy_version: "v1" } } },
    async fetchMyKindergartens() { calls.push("garden"); return { data: [{ kindergarten_id: 17, public_code: code }] } },
    async bindParentPhone(phone, { publicCode }) {
      calls.push(["bind", phone, publicCode])
      return { data: active }
    },
    async fetchStudents() { calls.push("students"); return { data: { list } } },
    async switchStudent(id) { calls.push(["switch", id]); return { data: { current_student: { id } } } },
    ...extra
  }
  return { session, calls, gate: createParentGate(session, api), api }
}

test("已绑定的只读家长先过隐私同意，忽略任务落地，只能进入本园孩子班级相册", async () => {
  const child = { id: 7, name: "小松", album_read_only: true }
  const { session, api, gate, calls } = fixture({ list: [child], consented: false })
  api.silentLogin = async () => session.acceptLogin({ ...active, album_read_only: true })
  session.beginEntry({ path: "pages/tasks/detail", query: { id: "3" } })
  assert.deepEqual(await gate.open(), { stage: "consent" })
  assert.deepEqual(calls, ["consent"])
  api.getConsentStatus = async () => ({ data: { consented: true, policy_version: "v1" } })
  assert.deepEqual(await gate.open(), { stage: "ready", url: "/pages/album/index?student_id=7" })
  assert.equal(session.studentId, 7)
  assert.equal(session.albumReadOnly, true)
  assert.equal(session.entry.take(), "")
  assert.deepEqual(calls, ["consent", "students"])
})

test("混合家庭和只读多孩选相册时复查名单，不调用首页切换，不把过期目标替换为同胞", async () => {
  const retained = { id: 7, name: "小松", album_read_only: true }
  for (const limited of [true, false]) {
    const sibling = limited ? { id: 5, album_read_only: true } : { id: 5 }
    const { session, api, gate, calls } = fixture({ list: [retained, sibling] })
    session.acceptLogin({ ...active, album_read_only: limited })
    session.beginEntry({ path: "pages/messages/index" })
    const result = await gate.open()
    assert.equal(result.stage, "choose")
    assert.equal(result.students[0].album_read_only, true)
    assert.deepEqual(await gate.choose(7), { stage: "ready", url: "/pages/album/index?student_id=7" })
    assert.deepEqual(calls, ["consent", "students", "students"])
    assert.equal(session.albumReadOnly, true)
    session.forgetStudent()
    assert.equal((await gate.open()).stage, "choose")
    api.fetchStudents = async () => ({ data: { list: [sibling] } })
    await assert.rejects(gate.choose(7))
    assert.equal(session.studentId, null)
    if (!limited) {
      assert.deepEqual(await gate.choose(5), { stage: "ready", url: "/pages/index/index" })
      assert.equal(session.albumReadOnly, false)
      assert.deepEqual(calls.at(-1), ["switch", 5])
    }
  }
})

test("仅相册账号不能调用园所列表核验扫码，明确返回本园后才读取名单", async () => {
  const { session, api, calls, gate } = fixture({ list: [{ id: 7, album_read_only: true }] })
  session.acceptLogin({ ...active, token: "old", album_read_only: true })
  api.silentLogin = async () => {
    calls.push("login")
    session.acceptLogin({ ...active, album_read_only: true })
  }
  session.beginEntry({ query: { scene: "kg_abc123&t=3" } })
  assert.deepEqual(await gate.open(), { stage: "entry" })
  assert.deepEqual(calls, ["login", "consent"])
  session.entry.clear()
  assert.equal((await gate.open()).url, "/pages/album/index?student_id=7")
  assert.deepEqual(calls, ["login", "consent", "consent", "students"])
})

test("待绑定先同意，收到正式身份后再核实本园和名单，只有一个孩子直接进入分享任务", async () => {
  const { session, gate, api, calls } = fixture({ bound: false, consented: false })
  session.beginEntry({ query: { scene: "kg_abc123&t=9" } })
  assert.equal((await gate.open()).stage, "consent")
  assert.deepEqual(calls, ["login", "consent"])
  api.getConsentStatus = async () => ({ data: { consented: true, policy_version: "v1" } })
  assert.equal((await gate.open()).stage, "phone")
  assert.deepEqual(calls, ["login", "consent"])
  const result = await gate.bind("phone-once")
  assert.deepEqual(calls, ["login", "consent", ["bind", "phone-once", "abc123"], "garden", "students"])
  assert.equal(session.token, "demo")
  assert.equal(session.refreshToken, "next")
  assert.equal(session.studentId, 1)
  assert.deepEqual(result, { stage: "ready", url: "/pages/tasks/detail?id=9" })
})

test("错误园所、坏场景、同意状态不可用或版本不一致均不能进入业务，主动恢复进入本园", async () => {
  const { session, calls, gate, api } = fixture({ code: "def" })
  session.beginEntry({ query: { scene: "%!" } })
  assert.equal((await gate.open()).stage, "entry")
  assert.deepEqual(calls, [])
  session.beginEntry({ query: { scene: "kg_abc123&t=9" } })
  assert.equal((await gate.open()).stage, "entry")
  assert.equal(calls.includes("students"), false)
  assert.equal(session.consented, false)
  session.entry.clear()
  api.getConsentStatus = async () => ({ data: { consented: true, policy_version: "v2" } })
  assert.equal((await gate.open()).stage, "policy")
  api.getConsentStatus = async () => { throw new Error("offline") }
  await assert.rejects(gate.open())
  assert.equal(session.consented, false)
  api.getConsentStatus = async () => ({ data: { consented: true, policy_version: "v1" } })
  assert.deepEqual(await gate.open(), { stage: "ready", url: "/pages/index/index" })
})

test("没有孩子时仅提示联系园所，多孩无合法选择必须主动确认，不受列表 is_current 影响", async () => {
  const none = fixture({ list: [] })
  assert.equal((await none.gate.open()).stage, "empty")
  const { session, calls, gate } = fixture({ list: [{ id: 1, is_current: true }, { id: 2 }] })
  session.beginEntry({ path: "pages/messages/index" })
  assert.equal((await gate.open()).stage, "choose")
  assert.equal(session.studentId, null)
  await assert.rejects(gate.choose(4))
  assert.deepEqual(calls, ["login", "consent", "students"])
  assert.deepEqual(await gate.choose(2), { stage: "ready", url: "/pages/messages/index" })
  assert.equal(session.studentId, 2)
})

test("绑定超时仅可用原待绑定会话重试原操作，失效后绝不提交旧授权码", async () => {
  for (const expire of [false, true]) {
    const { gate, session, calls, api } = fixture({ bound: false })
    await gate.open()
    const bind = api.bindParentPhone
    api.bindParentPhone = async (...args) => {
      await bind(...args)
      throw { errMsg: "request:fail timeout" }
    }
    await assert.rejects(gate.bind("one"))
    assert.equal(gate.canRetryBinding(), true)
    api.bindParentPhone = bind
    if (expire) {
      session.clear()
      assert.equal(gate.canRetryBinding(), false)
      await assert.rejects(gate.retryBinding())
      assert.equal(calls.length, 3)
    } else {
      await assert.rejects(gate.bind("different"))
      await gate.retryBinding()
      assert.deepEqual(calls[2], calls[3])
      assert.equal(session.bound, true)
    }
    assert.equal(gate.canRetryBinding(), false)
  }
})

test("绑定或选孩在途期间切换入口、退出或页面销毁，旧响应不再落盘或导航", async () => {
  const { gate, api, session } = fixture({ bound: false })
  await gate.open()
  api.bindParentPhone = async () => {
    session.beginEntry({ query: { public_code: "abc" } })
    return { data: active }
  }
  await assert.rejects(gate.bind("code"), { code: "SESSION_CHANGED" })
  assert.equal(session.bound, false)
  const second = fixture({ list: [{ id: 1 }, { id: 2 }] })
  await second.gate.open()
  second.api.switchStudent = async () => {
    second.gate.dispose()
    return { data: { current_student: { id: 2 } } }
  }
  await assert.rejects(second.gate.choose(2), { code: "SESSION_CHANGED" })
  assert.equal(second.session.studentId, null)
})

function priorAlbumSelection() {
  const saved = new Map()
  const storage = {
    getStorageSync: key => saved.get(key),
    setStorageSync: (key, value) => saved.set(key, value),
    removeStorageSync: key => saved.delete(key)
  }
  const first = fixture({ storage })
  first.session.acceptLogin({ ...active, album_read_only: true })
  first.session.restoreStudents([{ id: 7, album_read_only: true }])
  assert.equal(first.session.studentId, 7)
  return storage
}

const mixedFamily = [{ id: 7, name: "甲", album_read_only: true }, { id: 8, name: "乙" }]
const taskCard = { path: "pages/tasks/detail", query: { id: "34" } }

test("普通和坏入口不换码，混合家庭从相册热开任务须换码再选人", async () => {
  const child = mixedFamily[0]
  const onlyAlbum = fixture({ list: [child] })
  onlyAlbum.session.acceptLogin({ ...active, album_read_only: true })
  onlyAlbum.session.restoreStudents([child])
  onlyAlbum.session.beginEntry({ ...taskCard, referrerInfo: { appId: "other" } })
  assert.equal((await onlyAlbum.gate.open()).stage, "entry")
  assert.deepEqual(onlyAlbum.calls, [])
  onlyAlbum.session.beginEntry({ path: "pages/index/index" })
  assert.deepEqual(await onlyAlbum.gate.open(), { stage: "ready", url: "/pages/album/index?student_id=7" })
  assert.deepEqual(onlyAlbum.calls, ["consent", "students"])

  const mixed = fixture({ list: mixedFamily, storage: priorAlbumSelection() })
  mixed.session.acceptLogin(active)
  assert.equal(mixed.session.restoreStudents(mixedFamily), 7)
  mixed.session.beginEntry(taskCard)
  assert.equal((await mixed.gate.open()).stage, "choose")
  assert.deepEqual(mixed.calls, ["login", "consent", "students"])
})

for (const [source, options, checks] of [
  ["老师任务卡", taskCard, ["login", "consent", "students"]],
  ["本园任务码", { query: { scene: "kg_abc123&t=34" } }, ["login", "consent", "garden", "students"]]
]) {
  test(`混合家庭新增同胞后从${source}热开，不能拿失效身份核对同意或丢掉目标`, async () => {
    const { session, gate, calls, api } = fixture({
      storage: priorAlbumSelection(), list: [...mixedFamily, { id: 9, name: "丙" }]
    })
    session.acceptLogin({ ...active, token: "before-change", refresh_token: "before-refresh" })
    assert.equal(session.restoreStudents(mixedFamily), 7)
    assert.equal(session.albumReadOnly, true)
    session.setConsent(true)
    const previous = api.getConsentStatus
    api.getConsentStatus = async () => {
      if (session.token === "before-change") {
        session.clear()
        throw { code: 40100 }
      }
      return previous()
    }
    api.fetchTaskDetail = async (id, { student_id }) => {
      calls.push(["task", id, student_id])
      return { data: { id } }
    }

    session.beginEntry(options)
    const result = await gate.open()
    assert.equal(result.stage, "choose")
    assert.deepEqual(calls, checks)
    assert.deepEqual(result.students.map(child => child.id), [8, 9])
    assert.equal(session.studentId, null)
    assert.equal(session.entry.taskId, 34)
    await assert.rejects(gate.choose(7))
    assert.deepEqual(calls, checks)
    assert.deepEqual(await gate.choose(9), { stage: "ready", url: "/pages/tasks/detail?id=34" })
    assert.deepEqual(calls, [...checks, ["switch", 9], ["task", 34, 9]])
    assert.equal(session.entry.taskId, null)
  })
}

test("在读家庭热开分享任务也先换码，普通入口和不合法入口不消耗换码", async () => {
  const { session, gate, calls } = fixture({ list: [{ id: 8 }] })
  session.acceptLogin({ ...active, token: "before-change" })
  session.restoreStudents([{ id: 8 }])
  session.beginEntry({ path: "pages/index/index" })
  assert.deepEqual(await gate.open(), { stage: "ready", url: "/pages/index/index" })
  session.beginEntry({ ...taskCard, referrerInfo: { appId: "other" } })
  assert.equal((await gate.open()).stage, "entry")
  assert.deepEqual(calls, ["consent", "students"])

  session.beginEntry(taskCard)
  assert.deepEqual(await gate.open(), { stage: "ready", url: "/pages/tasks/detail?id=34" })
  assert.deepEqual(calls, ["consent", "students", "login", "consent", "students"])
  assert.equal(session.studentId, 8)
})

test("热开任务换码失败不恢复旧身份，主动重试保留任务与同账号的重选义务", async () => {
  const { session, api, gate, calls } = fixture({ list: [mixedFamily[1]] })
  session.acceptLogin({ ...active, token: "old", refresh_token: "old-next", album_read_only: true })
  session.restoreStudents([mixedFamily[0]])
  session.forgetStudent()
  const login = api.silentLogin
  api.silentLogin = async () => { calls.push("unavailable"); throw { code: 50300 } }
  session.beginEntry(taskCard)
  await assert.rejects(gate.open(), { code: 50300 })
  assert.deepEqual(calls, ["unavailable"])
  assert.equal(session.token, "")
  assert.equal(session.refreshToken, "")
  assert.equal(session.user, null)
  assert.equal(session.entry.taskId, 34)

  api.silentLogin = login
  const step = await gate.open()
  assert.equal(step.stage, "choose")
  assert.deepEqual(step.students.map(child => child.id), [8])
  assert.deepEqual(calls, ["unavailable", "login", "consent", "students"])
  assert.deepEqual(await gate.choose(8), { stage: "ready", url: "/pages/tasks/detail?id=34" })
})

test("热开分享任务换到另一微信身份时，只能恢复该账号重新核验的孩子", async () => {
  const { session, api, gate } = fixture({ list: [{ id: 99 }] })
  session.acceptLogin({ ...active, token: "old", album_read_only: true })
  session.restoreStudents([mixedFamily[0]])
  session.forgetStudent()
  session.cache.setStorageSync("old-album", { id: 7 })
  api.silentLogin = async () => session.acceptLogin({ ...active, user: { ...active.user, id: 99 } })

  session.beginEntry(taskCard)
  assert.equal(session.cache.getStorageSync("old-album"), undefined)
  assert.deepEqual(await gate.open(), { stage: "ready", url: "/pages/tasks/detail?id=34" })
  assert.equal(session.user.id, 99)
  assert.equal(session.studentId, 99)
  assert.equal(session.canChoose(7), false)
})

test("未收到旧会话失效通知的冷启动，仍可从普通入口恢复只读相册", async () => {
  const { session, gate } = fixture({ list: mixedFamily, storage: priorAlbumSelection() })
  session.beginEntry({ path: "pages/index/index" })
  assert.deepEqual(await gate.open(), { stage: "ready", url: "/pages/album/index?student_id=7" })
  assert.equal(session.albumReadOnly, true)
})

test("混合家庭分享任务不沿用只读相册，也不能把唯一在读同胞当作家长选择", async () => {
  for (const saved of [true, false]) {
    for (const scene of [false, true]) {
      const storage = saved ? priorAlbumSelection() : {}
      const { session, gate, api, calls } = fixture({ list: mixedFamily, storage, consented: false })
      session.beginEntry(scene ? { query: { scene: "kg_abc123&t=34" } } : { path: "pages/tasks/detail", query: { id: "34" } })
      assert.equal((await gate.open()).stage, "consent")
      assert.deepEqual(calls, ["login", "consent"])
      api.getConsentStatus = async () => ({ data: { consented: true, policy_version: "v1" } })
      const step = await gate.open()
      assert.equal(step.stage, "choose")
      assert.deepEqual(step.students.map(child => child.id), [8])
      assert.equal(session.studentId, null)
      assert.equal(session.albumReadOnly, false)
      assert.equal(session.entry.taskId, 34)
      await assert.rejects(gate.choose(7))
      await assert.rejects(gate.returnToTasks())
      assert.deepEqual(calls, ["login", "consent", ...(scene ? ["garden"] : []), "students"])
      const switchStudent = api.switchStudent
      api.switchStudent = async () => { throw new Error("offline") }
      await assert.rejects(gate.choose(8), /offline/)
      assert.equal(session.entry.taskId, 34)
      assert.equal(session.studentId, null)
      assert.equal((await gate.open()).stage, "choose")
      api.switchStudent = switchStudent
      assert.deepEqual(await gate.choose(8), { stage: "ready", url: "/pages/tasks/detail?id=34" })
      assert.deepEqual(calls.at(-1), ["switch", 8])
      assert.equal(session.studentId, 8)
      assert.equal(session.entry.taskId, null)
    }
  }
})

test("只读相册后多个在读同胞独立核验任务，拒绝旧选择且不覆盖新入口", async () => {
  const { session, api, gate } = fixture({ list: mixedFamily.concat({ id: 9 }), storage: priorAlbumSelection() })
  session.beginEntry({ path: "pages/tasks/detail", query: { id: "34" } })
  const initial = await gate.open()
  assert.equal(initial.stage, "choose")
  assert.deepEqual(initial.students.map(child => child.id), [8, 9])
  api.fetchTaskDetail = async (id, { student_id }) => {
    assert.equal(id, 34)
    assert.equal(student_id, 8)
    throw { code: 40300 }
  }
  const next = await gate.choose(8)
  assert.equal(next.stage, "task-choice")
  assert.deepEqual(next.students.map(child => child.id), [9])
  await assert.rejects(gate.choose(7))
  api.switchStudent = async id => {
    session.beginEntry({ path: "pages/messages/index" })
    return { data: { current_student: { id } } }
  }
  await assert.rejects(gate.choose(9), { code: "SESSION_CHANGED" })
  assert.equal(session.entry.take(), "/pages/messages/index")
  assert.equal(session.studentId, null)
})

test("任务选择只暂停旧相册，放弃选人后可从普通入口恢复，已撤销的选择仍须重选", async () => {
  for (const revoke of [false, true]) {
    const storage = priorAlbumSelection()
    const { session, gate, api } = fixture({ list: mixedFamily, storage })
    session.beginEntry({ path: "pages/tasks/detail", query: { id: "34" } })
    assert.equal((await gate.open()).stage, "choose")
    assert.equal(session.studentId, null)
    if (revoke) api.fetchStudents = async () => ({ data: { list: [mixedFamily[1]] } })
    session.beginEntry({ query: { scene: "kg_abc123" } })
    const ordinary = await gate.open()
    assert.equal(session.entry.taskId, null)
    if (revoke) {
      assert.equal(ordinary.stage, "choose")
      assert.equal(session.studentId, null)
    } else {
      assert.deepEqual(ordinary, { stage: "ready", url: "/pages/album/index?student_id=7" })
    }
    const later = fixture({ list: revoke ? [mixedFamily[1]] : mixedFamily, storage })
    later.session.beginEntry({ path: "pages/index/index" })
    assert.equal((await later.gate.open()).stage, revoke ? "choose" : "ready")
    assert.equal(later.session.studentId, revoke ? null : 7)
  }
})

test("切换在读孩子被拒时重新核对身份和名单，不自动切换或读取任务", async () => {
  const { session, gate, api, calls } = fixture({ list: mixedFamily.concat({ id: 9 }), storage: priorAlbumSelection() })
  session.beginEntry({ query: { scene: "kg_abc123&t=34" } })
  assert.deepEqual((await gate.open()).students.map(child => child.id), [8, 9])
  const original = api.switchStudent
  api.switchStudent = async id => {
    calls.push(["denied", id])
    throw { code: 40300 }
  }
  api.fetchStudents = async () => {
    calls.push("new list")
    return { data: { list: [{ id: 9 }] } }
  }
  const result = await gate.choose(8)
  assert.equal(result.stage, "choose")
  assert.deepEqual(result.students.map(child => child.id), [9])
  assert.deepEqual(calls, ["login", "consent", "garden", "students", ["denied", 8], "consent", "garden", "new list"])
  assert.equal(session.studentId, null)
  assert.equal(session.entry.taskId, 34)
  await assert.rejects(gate.choose(8))
  assert.equal(calls.at(-1), "new list")
  api.switchStudent = original
  assert.deepEqual(await gate.choose(9), { stage: "ready", url: "/pages/tasks/detail?id=34" })
  assert.equal(session.studentId, 9)
})

test("选人拒绝只核对一次，真实授权、版本或名单拒绝仍阻断，迟到的拒绝不能重开入口", async () => {
  for (const reason of ["policy", "roster", "changed", "expired", "album"]) {
    const { session, gate, api, calls } = fixture({ list: mixedFamily })
    session.beginEntry({ path: "pages/index/index" })
    assert.equal((await gate.open()).stage, "choose")
    const denied = { code: 40300 }
    api.switchStudent = async () => {
      if (reason === "changed") session.beginEntry({ path: "pages/messages/index" })
      if (reason === "expired") throw { code: 40100 }
      throw denied
    }
    api.fetchStudents = async () => { calls.push("blocked roster"); throw denied }
    if (reason === "policy") api.getConsentStatus = async () => { calls.push("blocked policy"); throw denied }
    const code = reason === "changed" ? "SESSION_CHANGED" : reason === "expired" ? 40100 : 40300
    await assert.rejects(gate.choose(reason === "album" ? 7 : 8), { code })
    const extraCalls = { policy: ["blocked policy"], roster: ["consent", "blocked roster"], album: ["blocked roster"] }
    assert.deepEqual(calls.slice(3), extraCalls[reason] || [])
    assert.equal(session.studentId, null)
    if (reason === "changed") assert.equal(session.entry.take(), "/pages/messages/index")
  }
})

function taskFamily() {
  const h = fixture({ list: [{ id: 7, name: "甲" }, { id: 8, name: "乙" }, { id: 9, album_read_only: true }] })
  h.session.beginEntry({ path: "pages/tasks/detail", query: { id: "34" } })
  return h
}

test("多孩分享任务主动返回任务列表后清除旧入口，不能选择相册身份或重放旧目标", async () => {
  const { session, gate, api } = taskFamily()
  api.fetchTaskDetail = async () => { throw { code: 40400 } }
  await gate.open()
  const state = await gate.choose(7)
  assert.equal(state.stage, "task-choice")
  await assert.rejects(gate.choose(9))
  await assert.rejects(gate.choose(7))
  await assert.rejects(gate.choose(13))
  assert.deepEqual(await gate.returnToTasks(), { stage: "ready", url: "/pages/tasks/index" })
  assert.equal(session.studentId, 7)
  assert.equal(session.entry.take(), "")
  await assert.rejects(gate.returnToTasks())
})

test("已选孩子任务核验临时失败可按同一孩子重试，不吞掉原目标，不回退到其他孩子", async () => {
  const { session, gate, api } = taskFamily()
  let visits = 0
  api.fetchTaskDetail = async (id, { student_id }) => {
    assert.equal(student_id, 7)
    if (!visits++) throw { code: 50300 }
    return { data: { id } }
  }
  await gate.open()
  await assert.rejects(gate.choose(7), { code: 50300 })
  assert.equal(session.studentId, 7)
  assert.deepEqual(await gate.open(), { stage: "ready", url: "/pages/tasks/detail?id=34" })
  assert.equal(visits, 2)
})

test("迟到的任务核验不能覆盖新入口或返回过时的同胞姓名", async () => {
  for (const denied of [true, false]) {
    const { session, gate, api } = taskFamily()
    api.fetchTaskDetail = async id => {
      session.beginEntry({ path: "pages/messages/index" })
      if (denied) throw { code: 40400 }
      return { data: { id } }
    }
    await gate.open()
    await assert.rejects(gate.choose(7), { code: "SESSION_CHANGED" })
    assert.equal(session.entry.take(), "/pages/messages/index")
  }
})
