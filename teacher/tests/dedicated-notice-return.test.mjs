import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { compileScript, parse } from "@vue/compiler-sfc"
import { transformWithEsbuild } from "vite"
import * as vue from "vue"
import { createTeacherSession } from "../src/utils/dedicatedSession.mjs"
import { createTeacherLifecycle } from "../src/utils/dedicatedLifecycle.mjs"
import { app, login } from "./helpers/dedicated.mjs"

const filename = fileURLToPath(new URL("../src/pages/notice/create.vue", import.meta.url))
const { descriptor } = parse(readFileSync(filename, "utf8"), { filename })
const script = compileScript(descriptor, { id: "notice-return" })
const { code } = await transformWithEsbuild(script.content, filename, {
  loader: "ts", target: "es2020", format: "cjs"
})
const load = new Function("module", "require", "uni", "getCurrentPages", code)
const flush = () => new Promise(resolve => setImmediate(resolve))

// 使用真实页面、会话和断网处理。仅替代微信页栈、时钟和服务接口。
async function editor(t, respond = payload => ({ data: { status: payload.status } })) {
  t.mock.timers.enable({ apis: ["setTimeout"] })
  const session = createTeacherSession(app, () => ({ appId: app.app_id, envVersion: "trial" }))
  const pages = [{ route: "pages/notice/index" }, { route: "pages/notice/create" }]
  const navigation = [], writes = [], toasts = []
  const runtime = {
    reLaunch({ url, success, complete }) {
      navigation.push(url)
      pages.splice(0, pages.length, { route: url.slice(1) })
      success?.()
      complete?.()
    },
    navigateBack() { navigation.push("back"); pages.pop() },
    showToast({ title }) { toasts.push(title) }
  }
  const lifecycle = createTeacherLifecycle(session, runtime, async () => ({ data: login().user }), fn => fn())
  session.accept(login())
  session.consent("v2")

  let mount
  const hooks = {}
  const modules = {
    vue: { ...vue, onMounted: cb => { mount = cb } },
    "@dcloudio/uni-app": {
      onLoad() {},
      onHide(cb) { hooks.hide = cb },
      onShow(cb) { hooks.show = cb },
      onUnload(cb) { hooks.unload = cb }
    },
    "@/components/StateBlock.vue": {},
    "@/utils/dedicatedSession.mjs": { teacherSession: session },
    "@/utils/mediaRefresh": { createMediaErrorHandler: () => () => {} },
    "@/utils/notice": { NOTICE_CATEGORIES: [{ key: "homework", label: "作业" }] },
    "@/api/http": {
      requestWithAuth: async () => ({ data: { list: [{ class_id: 1, class_name: "测试班" }] } })
    },
    "@/api/teacher-notices": {
      fetchTeacherNoticeTemplates: async () => ({ data: { list: [] } }),
      previewTeacherNotice: async () => ({ data: { recipient_count: 1 } }),
      createTeacherNotice: async payload => {
        writes.push(payload.status)
        return respond(payload)
      }
    }
  }
  const mod = {}
  load(mod, key => {
    assert.ok(Object.hasOwn(modules, key), key)
    return modules[key]
  }, runtime, () => [...pages])
  const api = mod.exports.default.setup({}, { expose() {} })
  await mount()
  api.form.value.title = "班级通知"
  api.form.value.content = "新的班级通知"
  return { api, session, lifecycle, navigation, writes, toasts, pages, hooks }
}

test("专属老师保存草稿后断网，延时返回不能把重新登录页替换成工作台", async t => {
  const e = await editor(t)
  e.api.onSaveDraft()
  await flush()
  assert.deepEqual(e.writes, [0])
  assert.deepEqual(e.toasts, ["草稿已保存"])
  t.mock.timers.tick(599)
  e.lifecycle.network({ isConnected: false })
  assert.deepEqual(e.navigation, ["/pages/auth/login"])
  t.mock.timers.tick(1)
  assert.deepEqual(e.navigation, ["/pages/auth/login"])
  assert.deepEqual(e.writes, [0])
})

async function publish(e) {
  await e.api.onPublishClick()
  assert.equal(e.api.showPreview.value, true)
  await e.api.confirmPreviewPublish()
}

for (const reset of ["重建会话", "同路由新实例", "卸载", "上层页遮挡"]) {
  test(`专属老师发布成功后${reset}，旧编辑页不能退掉当前页面`, async t => {
    const e = await editor(t)
    await publish(e)
    assert.deepEqual(e.writes, [2])
    assert.deepEqual(e.toasts, ["已发布"])
    t.mock.timers.tick(599)
    if (reset === "重建会话") e.session.accept(login())
    if (reset === "同路由新实例") e.pages[1] = { ...e.pages[1] }
    if (reset === "卸载") e.hooks.unload?.()
    if (reset === "上层页遮挡") {
      e.hooks.hide?.()
      e.pages.push({ route: "pages/notice/index" })
    }
    t.mock.timers.tick(1)
    assert.deepEqual(e.navigation, [])
    if (reset === "上层页遮挡") {
      e.pages.pop()
      e.hooks.show?.()
      e.api.onSaveDraft()
      t.mock.timers.tick(1000)
      assert.deepEqual(e.navigation, ["back"])
    }
    assert.deepEqual(e.writes, [2])
  })
}

for (const failed of [false, true]) {
  for (const leave of ["断网", "卸载", "新页面"]) {
    test(`专属老师${leave}后草稿才返回${failed ? "失败" : "成功"}，不在别的页面提示或跳转`, async t => {
      const pending = Promise.withResolvers()
      const e = await editor(t, () => pending.promise)
      e.api.onSaveDraft()
      assert.deepEqual(e.writes, [0])
      if (leave === "断网") e.lifecycle.network({ isConnected: false })
      if (leave === "卸载") e.hooks.unload?.()
      if (leave === "新页面") e.pages.push({ route: "pages/notice/index" })
      if (failed) pending.reject(new Error("保存失败"))
      else pending.resolve({ data: { status: 0 } })
      await flush()
      t.mock.timers.tick(1000)
      assert.deepEqual(e.navigation, leave === "断网" ? ["/pages/auth/login"] : [])
      assert.deepEqual(e.toasts, [])
      assert.deepEqual(e.writes, [0])
    })
  }
}

for (const single of [false, true]) {
  test(`专属老师正常提交后只返回一次至${single ? "工作台" : "上一页"}，等待期间禁止重发`, async t => {
    const e = await editor(t)
    if (single) e.pages.shift()
    await publish(e)
    t.mock.timers.tick(599)
    e.api.onSaveDraft()
    await e.api.onPublishClick()
    assert.equal(e.api.showPreview.value, false)
    assert.deepEqual(e.navigation, [])
    t.mock.timers.tick(1)
    t.mock.timers.tick(600)
    assert.deepEqual(e.navigation, [single ? "/pages/index/index" : "back"])
    assert.deepEqual(e.writes, [2])
  })
}

test("专属老师当前编辑页提交失败后恢复操作，重新预览提交成功只返回一次", async t => {
  let attempts = 0
  const e = await editor(t, () => {
    if (++attempts === 1) throw new Error("稍后重试")
    return { data: { status: 4 } }
  })
  await publish(e)
  assert.equal(e.api.publishFailed.value, true)
  t.mock.timers.tick(601)
  assert.deepEqual(e.navigation, [])
  await publish(e)
  t.mock.timers.tick(600)
  assert.deepEqual(e.toasts, ["稍后重试", "已提交审核"])
  assert.deepEqual(e.writes, [2, 2])
  assert.deepEqual(e.navigation, ["back"])
})
