import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { compileScript, parse } from "@vue/compiler-sfc"
import { transformWithEsbuild } from "vite"
import * as vue from "vue"

import * as calendar from "../src/utils/calendar.js"

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, "..")
const vueBindings = Object.fromEntries(
  Object.entries(vue).filter(([key]) => /^[A-Za-z_$][\w$]*$/.test(key))
)
const flush = () => new Promise((resolve) => setImmediate(resolve))
const settle = async () => {
  for (let i = 0; i < 6; i += 1) await flush()
}

async function loadSetup(relativeFile, bindings) {
  const filename = join(ROOT, relativeFile)
  const { descriptor } = parse(readFileSync(filename, "utf8"), { filename })
  const compiled = compileScript(descriptor, { id: `calendar-test-${relativeFile}` }).content
  const transformed = await transformWithEsbuild(compiled, filename, {
    loader: "js",
    target: "es2020",
    format: "esm"
  })
  const javascript = transformed.code
    .replace(/^import\s+[\s\S]*?\s+from\s+["'][^"']+["'];?\s*$/gm, "")
    .replace(/export\s*\{\s*(\w+)\s+as\s+default\s*\};?/, "return $1")
    .replace("export default", "return")
  const component = new Function(
    ...Object.keys({ _defineComponent: vue.defineComponent, ...bindings }),
    javascript
  )(...Object.values({ _defineComponent: vue.defineComponent, ...bindings }))
  return component.setup({}, { expose() {} })
}

function publishedEvent(overrides = {}) {
  return {
    id: 9,
    title: "春游活动",
    description: "请家长准备出行物品",
    event_type: "activity",
    event_type_label: "活动",
    event_date: "2026-12-18",
    start_time: "09:00",
    end_time: "10:00",
    location: "森林公园",
    is_all_day: false,
    status: "published",
    ...overrides
  }
}

async function createHarness(t, { event = publishedEvent(), update, create } = {}) {
  let loaded
  const calls = { create: [], update: [] }
  const toasts = []
  const previousUni = globalThis.uni
  globalThis.uni = {
    showToast(options) { toasts.push(options) },
    navigateBack() {},
    setNavigationBarTitle() {},
    hideKeyboard() {},
    stopPullDownRefresh() {}
  }
  t.after(() => {
    if (previousUni === undefined) delete globalThis.uni
    else globalThis.uni = previousUni
  })
  t.mock.timers.enable({ apis: ["setTimeout"] })

  const bindings = {
    ...vueBindings,
    ...calendar,
    onLoad(handler) { loaded = handler },
    fetchDict: async () => ({ data: { items: [
      { item_key: "activity", item_label: "活动" }
    ] } }),
    fetchTeacherCalendarEvent: async () => ({ data: { event } }),
    createTeacherCalendarEvent: create || (async (payload) => {
      calls.create.push(payload)
      return { data: { id: 10 } }
    }),
    updateTeacherCalendarEvent: update || (async (id, payload) => {
      calls.update.push({ id, payload })
      return { data: { id } }
    }),
    PageShell: { render() { return null } }
  }
  const source = readFileSync(join(ROOT, "src/pages/calendar/create.vue"), "utf8")
  const api = await loadSetup("src/pages/calendar/create.vue", bindings)
  return {
    api,
    source,
    calls,
    toasts,
    load: (options = {}) => loaded?.(options)
  }
}

test("TC-TCH-CAL-026 default: 新建活动存草稿不经过转草稿确认", async (t) => {
  const page = await createHarness(t)
  page.load()
  await settle()
  page.api.form.value.title = "新的活动"
  page.api.form.value.event_date = "2026-12-18"

  page.api.submitDraft()
  await settle()

  assert.equal(page.api.confirmVisible.value, false)
  assert.equal(page.calls.create.length, 1)
  assert.equal(page.calls.create[0].status, "draft")
  assert.equal(page.calls.create[0].notify, false)
  assert.equal(page.calls.update.length, 0)
})

test("TC-TCH-CAL-026 validation: 已发布活动必填缺失时不弹确认也不写请求", async (t) => {
  const page = await createHarness(t)
  page.load({ id: "9" })
  await settle()
  page.api.form.value.title = ""

  page.api.submitDraft()
  await settle()

  assert.equal(page.api.touched.value, true)
  assert.equal(page.api.confirmVisible.value, false)
  assert.equal(page.calls.update.length, 0)
})

test("TC-TCH-CAL-026 published-to-draft-confirm: 已发布活动转草稿先确认，取消零写请求", async (t) => {
  const page = await createHarness(t)
  page.load({ id: "9" })
  await settle()

  page.api.submitDraft()
  await settle()

  assert.equal(page.api.confirmVisible.value, true)
  assert.equal(page.api.confirmMode.value, "draft")
  assert.equal(page.calls.update.length, 0)
  assert.match(page.source, /转为草稿后家长端立即不可见/)

  page.api.cancelConfirm()
  await settle()

  assert.equal(page.api.confirmVisible.value, false)
  assert.equal(page.calls.update.length, 0)
})

test("TC-TCH-CAL-026 published-to-draft-confirm: 确认后才提交草稿", async (t) => {
  const page = await createHarness(t)
  page.load({ id: "9" })
  await settle()

  page.api.submitDraft()
  await settle()

  assert.equal(page.api.confirmVisible.value, true)
  assert.equal(page.api.confirmMode.value, "draft")
  assert.equal(page.calls.update.length, 0)

  page.api.saveConfirm()
  await settle()

  assert.equal(page.calls.update.length, 1)
  assert.equal(page.calls.update[0].id, 9)
  assert.equal(page.calls.update[0].payload.status, "draft")
  assert.equal(page.calls.update[0].payload.notify, false)
  assert.equal(page.api.confirmVisible.value, false)
  assert.equal(page.api.done.value, true)
})

test("TC-TCH-CAL-026 error: 确认失败保留表单并可重试成功", async (t) => {
  let attempts = 0
  const page = await createHarness(t, {
    update: async (id, payload) => {
      attempts += 1
      if (attempts === 1) throw new Error("网络异常")
      page.calls.update.push({ id, payload })
      return { data: { id } }
    }
  })
  page.load({ id: "9" })
  await settle()

  page.api.submitDraft()
  await settle()

  assert.equal(page.api.confirmVisible.value, true)
  assert.equal(page.api.confirmMode.value, "draft")
  assert.equal(attempts, 0)

  page.api.saveConfirm()
  await settle()

  assert.equal(attempts, 1)
  assert.equal(page.api.confirmVisible.value, false)
  assert.match(page.api.failureText.value, /保存失败：网络异常，请重试/)
  assert.equal(page.api.form.value.title, "春游活动")

  page.api.retrySubmit()
  await settle()

  assert.equal(attempts, 2)
  assert.equal(page.calls.update.length, 1)
  assert.equal(page.calls.update[0].payload.status, "draft")
  assert.equal(page.api.failureText.value, "")
  assert.equal(page.api.done.value, true)
})
