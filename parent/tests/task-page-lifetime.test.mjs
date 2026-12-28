import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { compileScript, parse } from "@vue/compiler-sfc"
import { computed, ref, nextTick } from "vue"
import * as student from "../src/utils/currentStudent.js"
import * as auth from "../src/utils/auth.js"
import * as taskRecord from "../src/utils/taskRecord.mjs"
import * as time from "../src/utils/time.js"
import { parseSceneTaskId } from "../src/utils/scene.mjs"
import { frequencyLabel } from "../src/utils/tasks.js"

const ticks = () => new Promise(resolve => setImmediate(resolve))
const read = path => readFileSync(new URL("../src/" + path, import.meta.url), "utf8")
function evaluate(source, bindings) {
  const code = source.replace(/^import\s+[\s\S]*?\s+from\s+["'][^"']+["'];?\s*$/gm, "")
    .replace("export default", "return").replace(/^export /gm, "")
  return new Function(...Object.keys(bindings), code)(...Object.values(bindings))
}
const scripts = {}
for (const page of ["index", "detail"]) {
  const { descriptor } = parse(read("pages/tasks/" + page + ".vue"), { filename: page + ".vue" })
  scripts[page] = compileScript(descriptor, { id: "task-page-" + page }).content
}
const overview = id => ({ current_student: { id, name: "孩子" + id } })
const task = title => ({
  id: 7, title, status: 1, recognition_ritual: "sticker", allow_public: false, star_scope: "task",
  has_unread_response: true, has_unread_supplement: true
})

// 真实页面、选孩存储、请求拦截器和 403 恢复链。仅在微信传输边界控制回包顺序。
function mount(t, page, { sid, target, render = nextTick } = {}) {
  const cache = new Map(), requests = [], routes = [], hooks = {}
  const previous = globalThis.uni
  const uni = globalThis.uni = {
    getStorageSync: key => cache.get(key) ?? "",
    setStorageSync(key, value) { cache.set(key, value) },
    removeStorageSync(key) { cache.delete(key) },
    request(options) { requests.push(options) },
    reLaunch(options) { routes.push(options.url); options.complete?.() },
    navigateTo(options) { routes.push(options.url) },
    stopPullDownRefresh() {}, showToast() {}
  }
  t.after(() => {
    if (previous === undefined) delete globalThis.uni
    else globalThis.uni = previous
  })
  t.mock.method(console, "warn", () => {})
  auth.setToken("test-session")
  if (sid) student.setCurrentStudentId(sid)
  const bindings = {
    ...auth, ...student, ...taskRecord, ...time, uni, computed, ref, nextTick: render, parentSession: null,
    parseSceneTaskId, frequencyLabel, config: { baseURL: "https://example.invalid" },
    getCurrentPages: () => [{ route: "pages/tasks/" + page }],
    DnaPage: {}, DnaCard: {}, DnaButton: {}, DnaStateBlock: {},
    createMediaErrorHandler: cb => cb, ensureLogin: async () => true
  }
  for (const name of ["Load", "Show", "Hide", "Unload", "PullDownRefresh", "ReachBottom"]) {
    bindings["on" + name] = fn => { hooks[name] = fn }
  }
  for (const name of ["http", "parent-home", "parent-task"]) {
    const source = read("api/" + name + ".js")
    const methods = [...source.matchAll(/^export (?:async )?function (\w+)/gm)].map(m => m[1])
    Object.assign(bindings, evaluate(source + "\nreturn { " + methods.join(", ") + " }", bindings))
  }
  const api = evaluate(scripts[page], bindings).setup({}, { expose() {} })
  hooks.Load({ scene: "t%3D7", student_id: target })
  hooks.Show()
  const respond = (index, data, code = 0) => {
    assert.ok(requests[index], "缺少请求 " + index)
    requests[index].success({ statusCode: code ? 403 : 200, data: { code, data } })
  }
  const finish = async (index, id, title) => {
    assert.match(requests[index].url, page === "detail" ? /\/tasks\/7$/ : /\/tasks$/)
    assert.equal(requests[index].data.student_id, id)
    assert.equal(requests[index + 1].data.student_id, id)
    respond(index, page === "detail" ? task(title) : { list: [task(title)], total: 100 })
    respond(index + 1, overview(id))
    await ticks()
  }
  const title = () => page === "detail" ? api.detail.value.title : api.tasks.value[0]?.title
  return { hooks, requests, routes, respond, finish, title, api }
}

for (const page of ["detail", "index"]) {
  for (const exit of ["Hide", "Unload"]) {
    test(page + " 登录等待中离开，不再尝试默认选孩 " + exit, async t => {
      const h = mount(t, page)
      h.hooks[exit]?.()
      await ticks()
      assert.equal(h.requests.length, 0)
    })

    test(page + " 无选择时离开，迟到概览不能补写或继续取数 " + exit, async t => {
      const h = mount(t, page)
      await ticks()
      assert.match(h.requests[0].url, /\/home\/overview$/)
      assert.equal(h.requests[0].data.student_id, undefined)
      h.hooks[exit]?.()
      h.respond(0, overview(1))
      await ticks()
      assert.equal(student.getCurrentStudentId(), null)
      assert.equal(h.requests.length, 1)
    })

    test(page + " 默认选孩完成后离开，迟到的任务不展示也不清未读 " + exit, async t => {
      const h = mount(t, page)
      await ticks()
      h.respond(0, overview(1))
      await ticks()
      assert.equal(student.getCurrentStudentId(), 1)
      h.hooks[exit]?.()
      await h.finish(1, 1, "离开后的新回应")
      assert.equal(h.requests.length, 3)
      assert.equal(h.title(), undefined)
      if (exit !== "Hide") return
      h.hooks.Show()
      await ticks()
      await h.finish(3, 1, "重新打开")
      assert.equal(h.title(), "重新打开")
      if (page === "detail") {
        assert.equal(h.requests[5].method, "POST")
        assert.match(h.requests[5].url, /\/tasks\/7\/read\?student_id=1$/)
        assert.equal(h.api.hadUnreadResponse.value, true)
        assert.equal(h.api.hadUnreadSupplement.value, true)
      }
    })

    for (const stage of ["task", "recovery"]) {
      test(page + " 403 恢复中离开后停止取数 " + stage + " " + exit, async t => {
        const h = mount(t, page, { sid: 1 })
        await ticks()
        h.respond(1, overview(1))
        if (stage === "task") h.hooks[exit]?.()
        h.respond(0, null, 40300)
        await ticks()
        if (stage === "recovery") {
          h.hooks[exit]?.()
          h.respond(2, overview(1))
          await ticks()
        }
        assert.equal(h.requests.length, stage === "task" ? 2 : 3)
        assert.equal(h.title(), undefined)
      })
    }
  }

  test(page + " 快速返回后新旧概览交错，仅最新请求可以补写和展示", async t => {
    const h = mount(t, page)
    await ticks()
    h.hooks.Hide?.()
    h.hooks.Show()
    await ticks()
    h.respond(0, overview(1))
    await ticks()
    assert.equal(student.getCurrentStudentId(), null)
    assert.equal(h.requests.length, 2)
    h.respond(1, overview(2))
    await ticks()
    await h.finish(2, 2, "孩子2的新任务")
    assert.equal(h.title(), "孩子2的新任务")
    assert.equal(h.api.loading.value, false)
    assert.equal(h.requests.length, page === "detail" ? 5 : 4)
  })

  test(page + " 原孩子复核被拒绝后等待首页重选，不代选或重发任务", async t => {
    const h = mount(t, page, { sid: 1 })
    await ticks()
    h.respond(1, overview(1))
    h.respond(0, null, 40300)
    await ticks()
    assert.equal(h.requests[2].data.student_id, 1)
    h.respond(2, null, 40300)
    await ticks()
    assert.equal(student.homeReselectionRequired(), true)
    assert.equal(student.getCurrentStudentId(), null)
    assert.deepEqual(h.routes, ["/pages/index/index"])
    assert.equal(h.requests.length, 3)
  })

  test(page + " 前台 403 复核成功仍可按原孩子重试一次", async t => {
    const h = mount(t, page, { sid: 1 })
    await ticks()
    h.respond(1, overview(1))
    h.respond(0, null, 40300)
    await ticks()
    h.respond(2, overview(1))
    await ticks()
    await h.finish(3, 1, "恢复成功")
    assert.equal(h.title(), "恢复成功")
    assert.equal(h.requests.length, page === "detail" ? 6 : 5)
  })

  test(page + " 同一编号在新会话中返回，清除已展示的任务和表单再读取", async t => {
    const h = mount(t, page, { sid: 1 })
    await ticks()
    await h.finish(0, 1, "旧任务")
    if (page === "detail") h.api.formContent.value = "旧会话修改"
    h.hooks.Hide()
    auth.setToken("test-next-session")
    const start = h.requests.length
    h.hooks.Show()
    assert.equal(h.title(), undefined)
    if (page === "detail") assert.equal(h.api.formContent.value, "")
    await ticks()
    await h.finish(start, 1, "新任务")
    assert.equal(h.title(), "新任务")
  })
}

test("分页回包前换会话，旧页不得为新会话选择孩子或自动加载任务", async t => {
  const h = mount(t, "index", { sid: 1 })
  await ticks()
  await h.finish(0, 1, "旧任务")
  h.hooks.ReachBottom()
  await ticks()
  auth.setToken("test-next-session")
  auth.clearScopedCaches()
  h.respond(2, { list: [task("旧孩子第二页")] })
  await ticks()
  assert.equal(h.requests.length, 3)
  assert.equal(h.title(), undefined)
  assert.equal(h.api.viewState.value.showFullError, true)
})

test("扫码详情在新内容渲染前离开，不为从未展示的回应提交已读", async t => {
  let render
  const h = mount(t, "detail", { sid: 1, render: () => new Promise(resolve => { render = resolve }) })
  await ticks()
  await h.finish(0, 1, "渲染中")
  h.hooks.Hide()
  render?.()
  await ticks()
  assert.equal(h.requests.length, 2)
})

async function startReadRefresh(t, target) {
  const h = mount(t, "detail", { sid: 1, target })
  auth.setRefreshToken("test-refresh")
  await ticks()
  await h.finish(0, 1, "已展示的回应")
  assert.equal(h.title(), "已展示的回应")
  assert.match(h.requests[2].url, /\/tasks\/7\/read\?student_id=1$/)
  h.requests[2].success({ statusCode: 401, data: { code: 40100 } })
  await ticks()
  assert.match(h.requests[3].url, /\/auth\/refresh$/)
  h.readCount = () => h.requests.filter(req => req.url === h.requests[2].url).length
  h.finishRefresh = async () => {
    const simulatedAccess = "renewed-session"
    const simulatedRefresh = "renewed-refresh"
    h.respond(3, { token: simulatedAccess, refresh_token: simulatedRefresh })
    await ticks()
    assert.equal(auth.getToken(), simulatedAccess)
    assert.equal(auth.getRefreshToken(), simulatedRefresh)
    assert.deepEqual(h.routes, [])
  }
  return h
}

for (const exit of ["Hide", "Unload"]) {
  test("详情已读续期中离开，续期成功也不再标记未展示的新回应 " + exit, async t => {
    const h = await startReadRefresh(t)
    h.hooks[exit]()
    await h.finishRefresh()
    assert.equal(h.readCount(), 1)
  })
}

test("详情已读续期中快速隐藏再返回，原读取不能恢复已读资格", async t => {
  const h = await startReadRefresh(t)
  h.hooks.Hide()
  h.hooks.Show()
  await h.finishRefresh()
  assert.equal(h.readCount(), 1)
})

test("详情已读续期中新任务接替，只有新任务展示完成后才发出对应已读", async t => {
  const h = await startReadRefresh(t)
  h.hooks.Load({ id: 8 })
  await ticks()
  assert.match(h.requests[4].url, /\/tasks\/8$/)
  await h.finishRefresh()
  assert.equal(h.readCount(), 1)
  h.respond(4, { ...task("新任务"), id: 8 })
  h.respond(5, overview(1))
  await ticks()
  assert.equal(h.title(), "新任务")
  assert.match(h.requests[6].url, /\/tasks\/8\/read\?student_id=1$/)
})

test("详情已读续期中已点选另一个孩子，切换确认前也不能重放原孩子已读", async t => {
  const h = await startReadRefresh(t, 2)
  const switching = h.api.switchToMessageChild()
  assert.match(h.requests[4].url, /\/switch-student$/)
  await h.finishRefresh()
  assert.equal(h.readCount(), 1)
  h.respond(4, overview(2))
  await ticks()
  await h.finish(5, 2, "孩子2的回应")
  await switching
  assert.match(h.requests[7].url, /\/tasks\/7\/read\?student_id=2$/)
})

test("前台原任务续期成功，携带新凭据重放已读一次", async t => {
  const h = await startReadRefresh(t)
  await h.finishRefresh()
  assert.equal(h.readCount(), 2)
  assert.equal(h.requests[4].method, "POST")
  assert.equal(h.requests[4].header.Authorization, "Bearer renewed-session")
  h.respond(4, {})
  await ticks()
  assert.equal(h.requests.length, 5)
})

test("消息快捷切换时旧详情不能先清已读，离开后迟到切换不写入", async t => {
  const h = mount(t, "detail", { sid: 1, target: 2 })
  await ticks()
  const switching = h.api.switchToMessageChild()
  assert.match(h.requests[2].url, /\/switch-student$/)
  await h.finish(0, 1, "将离开的孩子")
  assert.equal(h.requests.length, 3)
  h.hooks.Hide()
  h.respond(2, overview(2))
  await switching
  assert.equal(student.getCurrentStudentId(), 1)
  h.hooks.Show()
  await ticks()
  await h.finish(3, 1, "重新核对")
  assert.equal(h.title(), "重新核对")
})

test("快捷切换已确认后离开，旧孩子和新孩子的在途详情都不得清除未读", async t => {
  const h = mount(t, "detail", { sid: 1, target: 2 })
  await ticks()
  const switching = h.api.switchToMessageChild()
  h.respond(2, overview(2))
  await ticks()
  assert.equal(student.getCurrentStudentId(), 2)
  h.hooks.Hide()
  await h.finish(0, 1, "旧孩子")
  await h.finish(3, 2, "切换中")
  await switching
  assert.equal(h.requests.length, 5)
  h.hooks.Show()
  await ticks()
  await h.finish(5, 2, "重新进入")
  assert.equal(h.title(), "重新进入")
  assert.match(h.requests[7].url, /\/tasks\/7\/read\?student_id=2$/)
  assert.equal(h.requests.length, 8)
})

test("任务列表离开时停止分页恢复与旧行跳转，返回只取新孩子第一页", async t => {
  const h = mount(t, "index", { sid: 1 })
  await ticks()
  await h.finish(0, 1, "第一页")
  h.hooks.ReachBottom()
  await ticks()
  assert.equal(h.requests[2].data.page, 2)
  h.hooks.Hide?.()
  h.api.goDetail(7)
  h.respond(2, null, 40300)
  await ticks()
  assert.equal(h.requests.length, 3)
  assert.deepEqual(h.routes, [])
  student.setCurrentStudentId(2)
  h.hooks.Show()
  await ticks()
  assert.equal(h.title(), undefined)
  assert.equal(h.requests[3].data.page, 1)
  await h.finish(3, 2, "新孩子")
  h.api.goDetail(7)
  assert.deepEqual(h.routes, ["/pages/tasks/detail?id=7&student_id=2"])
})
