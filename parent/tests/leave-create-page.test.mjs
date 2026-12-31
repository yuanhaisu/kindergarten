import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { compileScript, compileTemplate, parse } from "@vue/compiler-sfc"
import * as vue from "vue"
import { renderToString } from "@vue/server-renderer"

import { bindParentDraft } from "../src/utils/dedicatedDraft.mjs"
import * as time from "../src/utils/time.js"
import { LEAVE_STATUS, LEAVE_TYPES, leaveStatusLabel, leaveStatusTitle, leaveStatusTone, leaveTypeLabel } from "../src/utils/leave.js"
import { createMediaErrorHandler } from "../src/utils/mediaRefresh.js"

const vueBindings = Object.fromEntries(
  Object.entries(vue).filter(([key]) => /^[A-Za-z_$][\w$]*$/.test(key))
)

const HERE = dirname(fileURLToPath(import.meta.url))
const PAGE_FILE = join(HERE, "../src/pages/leave/create.vue")
const source = readFileSync(PAGE_FILE, "utf8")
const { descriptor } = parse(source, { filename: PAGE_FILE })
const compiledScript = compileScript(descriptor, { id: "parent-leave-create-page-test" })
const compiledPage = compiledScript.content
  .replace(/^import\s+[\s\S]*?\s+from\s+["'][^"']+["'];?\s*$/gm, "")
  .replace("export default", "return")
const templateSource = compileTemplate({
  source: descriptor.template.content,
  filename: PAGE_FILE,
  id: "parent-leave-create-page-test",
  compilerOptions: { bindingMetadata: compiledScript.bindings }
}).code
const templateBindings = { ...vueBindings }
const templateImport = templateSource.match(/^import\s*\{([^}]*)\}\s*from\s*["']vue["']/m)
for (const specifier of templateImport?.[1].split(",") || []) {
  const [imported, local] = specifier.trim().split(/\s+as\s+/)
  if (imported) templateBindings[local || imported] = vueBindings[imported]
}
const compiledTemplate = templateSource
  .replace(/^import\s+[\s\S]*?\s+from\s+["'][^"']+["'];?\s*$/gm, "")
  .replace("export function render", "return function render")

const DETAIL_PAGE_FILE = join(HERE, "../src/pages/leave/detail.vue")
const detailSource = readFileSync(DETAIL_PAGE_FILE, "utf8")
const { descriptor: detailDescriptor } = parse(detailSource, { filename: DETAIL_PAGE_FILE })
const detailCompiledScript = compileScript(detailDescriptor, { id: "parent-leave-detail-page-test" })
const detailCompiledPage = detailCompiledScript.content
  .replace(/^import\s+[\s\S]*?\s+from\s+["'][^"']+["'];?\s*$/gm, "")
  .replace("export default", "return")
const detailTemplateSource = compileTemplate({
  source: detailDescriptor.template.content,
  filename: DETAIL_PAGE_FILE,
  id: "parent-leave-detail-page-test",
  compilerOptions: { bindingMetadata: detailCompiledScript.bindings }
}).code
const detailTemplateBindings = { ...vueBindings }
const detailTemplateImport = detailTemplateSource.match(/^import\s*\{([^}]*)\}\s*from\s+["']vue["']/m)
for (const specifier of detailTemplateImport?.[1].split(",") || []) {
  const [imported, local] = specifier.trim().split(/\s+as\s+/)
  if (imported) detailTemplateBindings[local || imported] = vueBindings[imported]
}
const detailCompiledTemplate = detailTemplateSource
  .replace(/^import\s+[\s\S]*?\s+from\s+["'][^"']+["'];?\s*$/gm, "")
  .replace("export function render", "return function render")

const flush = () => new Promise((resolve) => setImmediate(resolve))
function rawNavigationOptions(url) {
  const query = String(url || "").split("?")[1] || ""
  return Object.fromEntries(
    query.split("&").filter(Boolean).map((part) => {
      const separator = part.indexOf("=")
      return separator < 0
        ? [part, ""]
        : [part.slice(0, separator), part.slice(separator + 1)]
    })
  )
}
function deferred() {
  let resolve
  let reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const PageShell = {
  props: ["bottomSpace", "maxWidth"],
  render() {
    return vue.h("main", [this.$slots.default?.(), this.$slots.bottom?.()])
  }
}
const DnaPage = {
  props: ["bottomSpace", "maxWidth"],
  render() {
    return vue.h("main", [this.$slots.default?.(), this.$slots.bottom?.()])
  }
}
const DnaCard = {
  props: ["padded", "customClass"],
  render() {
    return vue.h("section", { class: this.customClass }, this.$slots.default?.())
  }
}
const DnaButton = {
  props: ["type", "size", "block", "disabled"],
  emits: ["click"],
  render() {
    return vue.h("button", { disabled: this.disabled }, this.$slots.default?.())
  }
}
const DnaStateBlock = {
  props: ["state", "title", "description", "actionText"],
  emits: ["action"],
  render() {
    return vue.h("div", { class: `dna-state is-${this.state}` }, [
      vue.h("p", this.title),
      this.description ? vue.h("p", this.description) : null,
      this.actionText ? vue.h("button", this.actionText) : null
    ])
  }
}

function createLeaveHarness(t, overrides = {
}) {
  let loadHandler
  let currentSid = overrides.initialSid ?? 7
  const calls = []
  const toasts = []
  const loadingCalls = []
  const navigations = []
  const timers = []
  let chooseOptions = null
  const previousUni = globalThis.uni
  const uniMock = {
    showToast(options) { toasts.push(options) },
    showLoading(options) { loadingCalls.push(["show", options]) },
    hideLoading() { loadingCalls.push(["hide"]) },
    chooseImage(options) {
      chooseOptions = options
      calls.push(["chooseImage", options.count])
    },
    navigateBack(options) {
      navigations.push(["back", options])
      options?.fail?.()
    },
    redirectTo(options) { navigations.push(["redirect", options]) }
  }
  globalThis.uni = uniMock
  t.mock.method(globalThis, "setTimeout", (handler, delay) => {
    timers.push({ handler, delay })
    return timers.length
  })
  t.after(() => {
    if (previousUni === undefined) delete globalThis.uni
    else globalThis.uni = previousUni
  })

  const fetchers = {
    ensureLogin: async () => {},
    getCurrentStudentId: () => currentSid,
    syncCurrentStudentFromOverview: (data) => {
      currentSid = Number(data?.current_student?.id) || currentSid
    },
    fetchParentHomeOverview: async (requestedSid) => {
      calls.push(["overview", requestedSid])
      return {
        data: {
          current_student: { id: currentSid, name: "乐乐", class_name: "小一班" }
        }
      }
    },
    createLeave: async (payload) => {
      calls.push(["createLeave", payload])
      return { data: { id: 101, status: 0 } }
    },
    uploadFile: async (options) => {
      calls.push(["uploadFile", options])
      return {
        data: {
          file_url: "https://cdn.example.com/leave/proof.jpg",
          file_name: "proof.jpg",
          file_size: 1024
        }
      }
    },
    ...overrides.fetchers
  }

  const bindings = {
    ...vueBindings,
    onLoad(handler) { loadHandler = handler },
    ...time,
    LEAVE_TYPES,
    bindParentDraft,
    parentSession: null,
    onUnload() {},
    createMediaErrorHandler,
    config: { uploadURL: "/common/upload" },
    DnaPage,
    DnaCard,
    DnaButton,
    DnaStateBlock,
    PageShell,
    ...fetchers
  }
  const component = new Function(...Object.keys(bindings), compiledPage)(...Object.values(bindings))
  const api = component.setup({}, { expose() {} })
  const renderTemplate = new Function(...Object.keys(templateBindings), compiledTemplate)(...Object.values(templateBindings))
  const render = async () => {
    const app = vue.createSSRApp({ setup() { return api }, render: renderTemplate })
    return renderToString(app)
  }
  return {
    api,
    calls,
    toasts,
    loadingCalls,
    navigations,
    timers,
    render,
    load: async (options) => {
      await loadHandler?.(options)
      await flush()
    },
    cancelSelection() {
      assert.ok(chooseOptions)
      chooseOptions.fail({ errMsg: "chooseImage:fail cancel" })
    },
    choose: async (files) => {
      assert.ok(chooseOptions, "chooseImage must be opened first")
      await chooseOptions.success({
        tempFiles: files,
        tempFilePaths: files.map((file) => file.path)
      })
      await flush()
    }
  }
}

test("专属请假选图遇到身份更新，第一张返回后不再继续第二张", async t => {
  const first = deferred()
  const sent = []
  const session = { version: 1, studentId: 7, consented: true, bound: true, onMediaInvalidated: () => () => {} }
  const h = createLeaveHarness(t, { fetchers: {
    parentSession: session,
    uploadFile: async ({ filePath }) => {
      sent.push(filePath)
      return first.promise
    }
  } })
  await h.load()
  h.api.addPhotos()
  const picking = h.choose([{ path: "first.jpg" }, { path: "second.jpg" }])
  await flush()
  assert.deepEqual(sent, ["first.jpg"])
  session.version++
  first.reject(Object.assign(new Error("当前页面已失效"), { code: "SESSION_CHANGED" }))
  await picking
  assert.deepEqual(sent, ["first.jpg"])
  assert.deepEqual(h.toasts, [])
})

function dedicatedLeaveHarness(t, fetchers = {}) {
  let retire, unload
  const parentSession = {
    version: 1, studentId: 7, consented: true, bound: true,
    onMediaInvalidated(callback) {
      retire = callback
      return () => { retire = null }
    }
  }
  const h = createLeaveHarness(t, {
    fetchers: { ...fetchers, parentSession, onUnload(fn) { unload = fn } }
  })
  return {
    ...h,
    leave() { unload() },
    changeStudent(id) {
      parentSession.version++
      retire?.()
      parentSession.studentId = id
    }
  }
}

test("专属请假换孩后，迟到的原生输入不再写回事由或紧急联系人", async t => {
  const h = dedicatedLeaveHarness(t)
  await h.load()
  fillValidForm(h.api)
  assert.ok(h.api.form.value.reason)
  h.changeStudent(8)
  // 模拟失效后才送到的 textarea 和嵌套 input 更新。
  h.api.form.value.reason = "迟到的事由"
  h.api.form.value.emergency_contact.name = "迟到的姓名"
  h.api.form.value.emergency_contact.phone = "123"
  assert.equal(h.api.form.value.reason, "")
  assert.deepEqual(h.api.form.value.emergency_contact, { name: "", phone: "" })
  assert.doesNotMatch(await h.render(), /迟到的事由|迟到的姓名/)
})

test("专属请假挑选照片失败可重试，只有本页非取消错误留下不含原文的诊断", async t => {
  const h = dedicatedLeaveHarness(t)
  await h.load()
  const warn = t.mock.method(console, "warn", () => {})
  const choose = uni.chooseImage
  h.api.addPhotos()
  h.cancelSelection()
  assert.equal(warn.mock.callCount(), 0)
  assert.deepEqual(h.toasts, [])
  uni.chooseImage = () => { throw new Error("local-private-path") }
  h.api.addPhotos()
  assert.equal(h.toasts[0].title, "选择照片失败")
  assert.equal(warn.mock.callCount(), 1)
  assert.doesNotMatch(JSON.stringify(warn.mock.calls[0].arguments), /local-private-path/)
  uni.chooseImage = choose
  h.api.addPhotos()
  await h.choose([{ path: "retry.jpg" }])
  assert.equal(h.api.photos.value[0].status, "done")
})

test("专属请假由当前页承接加载与提交失败提示，普通离页不触发全局反馈", async t => {
  const requests = []
  const late = deferred()
  const h = dedicatedLeaveHarness(t, {
    fetchParentHomeOverview(sid, options) {
      requests.push(["load", sid, options])
      return { data: { current_student: { id: sid } } }
    },
    createLeave(payload, options) {
      requests.push(["create", payload.student_id, options])
      return late.promise
    }
  })
  await h.load()
  fillValidForm(h.api)
  const sent = h.api.handleSubmit()
  h.leave()
  late.reject(new Error("模拟迟到失败"))
  await sent
  assert.deepEqual(requests, [["load", 7, { silent: true }], ["create", 7, { silent: true }]])
  assert.equal(h.api.submitFailed.value, false)
  assert.deepEqual(h.toasts, [])
  assert.equal(h.timers.length, 0)
})

test("专属请假换孩撤下日期弹层和提交失败操作，迟到的日期事件不能恢复草稿", async t => {
  const h = dedicatedLeaveHarness(t, {
    createLeave: async () => { throw new Error("模拟提交失败") }
  })
  await h.load()
  fillValidForm(h.api)
  await h.api.handleSubmit()
  h.api.openSheet("start")
  const picked = { dateStr: "2099-05-17" }
  h.api.pickDate(picked)
  const before = await h.render()
  assert.match(before, /sheet-layer/)
  assert.match(before, /failure-bar/)
  assert.equal(h.api.sheetPending.value, picked.dateStr)

  h.changeStudent(8)
  const after = await h.render()
  assert.match(after, /返回列表/)
  assert.doesNotMatch(after, /sheet-layer|failure-bar|submit-dock|重试提交|提交申请/)
  assert.equal(h.api.sheetPending.value, "")
  h.api.pickDate(picked)
  h.api.confirmSheet()
  h.api.selectType("sick")
  assert.equal(h.api.sheetPending.value, "")
  assert.equal(h.api.form.value.start_date, "")
  assert.equal(h.api.form.value.leave_type, "")
})

test("专属请假换孩后清除旧表单，切回同一孩子也不再弹选图或提交", async t => {
  const h = dedicatedLeaveHarness(t)
  await h.load()
  fillValidForm(h.api)
  h.api.addPhotos()
  await h.choose([{ path: "done.jpg" }])
  assert.equal(h.api.photos.value[0].status, "done")
  h.toasts.length = 0
  h.changeStudent(8)
  h.changeStudent(7)
  h.api.addPhotos()
  await h.api.handleSubmit()
  assert.equal(h.calls.filter(([name]) => name === "createLeave").length, 0)
  assert.equal(h.calls.filter(([name]) => name === "chooseImage").length, 1)
  assert.equal(h.api.photos.value.length, 0)
  assert.equal(h.api.form.value.reason, "")
  assert.deepEqual(h.toasts, [])
  assert.doesNotMatch(await h.render(), /家中有事|王磊|乐乐|done\.jpg/)
})

test("专属请假离页即释放本页上传提示，迟到的完成不能撤下后页提示", async t => {
  const first = deferred()
  const h = dedicatedLeaveHarness(t, { uploadFile: () => first.promise })
  await h.load()
  h.api.addPhotos()
  const picking = h.choose([{ path: "leaving.jpg" }])
  await flush()
  assert.deepEqual(h.loadingCalls.map(([name]) => name), ["show"])
  h.leave()
  assert.deepEqual(h.loadingCalls.map(([name]) => name), ["show", "hide"])
  first.resolve({ data: { file_url: "proof.jpg" } })
  await picking
  assert.deepEqual(h.loadingCalls.map(([name]) => name), ["show", "hide"])
  assert.deepEqual(h.toasts, [])
  assert.equal(h.api.photos.value.length, 0)
})

test("专属请假不回填换孩前尚未返回的概览", async t => {
  const response = deferred()
  const h = dedicatedLeaveHarness(t, { fetchParentHomeOverview: () => response.promise })
  await h.load()
  h.changeStudent(8)
  response.resolve({ data: { current_student: { id: 7, name: "原孩子" } } })
  await flush()
  assert.equal(h.api.child.value.id, 0)
  assert.equal(h.api.form.value.student_id, 0)
  assert.doesNotMatch(await h.render(), /原孩子/)
})

test("专属请假提交中切换身份，不显示旧成功或安排旧跳转", async t => {
  const response = deferred()
  const h = dedicatedLeaveHarness(t, { createLeave: () => response.promise })
  await h.load()
  fillValidForm(h.api)
  const sent = h.api.handleSubmit()
  assert.equal(h.api.submitting.value, true)
  h.changeStudent(8)
  response.resolve({ data: { id: 42 } })
  await sent
  assert.deepEqual(h.toasts, [])
  assert.equal(h.timers.length, 0)
  assert.equal(h.api.submitted.value, false)
})

test("专属请假提交成功离页，再到 800ms 时不能跳走新页面", async t => {
  const h = dedicatedLeaveHarness(t)
  await h.load()
  fillValidForm(h.api)
  await h.api.handleSubmit()
  assert.equal(h.timers.length, 1)
  assert.equal(h.timers[0].delay, 800)
  h.leave()
  h.timers[0].handler()
  assert.deepEqual(h.navigations, [])
})

test("专属请假选择照片期间不能抢先提交，取消后可继续填写", async t => {
  const h = dedicatedLeaveHarness(t)
  await h.load()
  fillValidForm(h.api)
  h.api.addPhotos()
  await h.api.handleSubmit()
  assert.equal(h.calls.filter(([name]) => name === "createLeave").length, 0)
  h.cancelSelection()
  assert.deepEqual(h.toasts, [])
  await h.api.handleSubmit()
  assert.equal(h.calls.filter(([name]) => name === "createLeave").length, 1)
  assert.equal(h.api.submitted.value, true)
})

test("专属请假正常上传两张，首张重试成功后按选择顺序提交", async t => {
  const sent = []
  const h = dedicatedLeaveHarness(t, {
    uploadFile: async ({ filePath }) => {
      sent.push(filePath)
      if (sent.length === 1) throw new Error("临时失败")
      return { data: { file_url: "https://media.example.invalid/" + filePath } }
    }
  })
  await h.load()
  fillValidForm(h.api)
  h.api.addPhotos()
  await h.choose([{ path: "one.jpg" }, { path: "two.jpg" }])
  assert.deepEqual(h.api.photos.value.map(p => p.status), ["failed", "done"])
  h.api.retryPhoto(h.api.photos.value[0].key)
  await flush()
  assert.deepEqual(sent, ["one.jpg", "two.jpg", "one.jpg"])
  await h.api.handleSubmit()
  const posts = h.calls.filter(([name]) => name === "createLeave")
  assert.equal(posts.length, 1)
  assert.deepEqual(posts[0][1].attachments.map(p => p.file_url),
    ["https://media.example.invalid/one.jpg", "https://media.example.invalid/two.jpg"])
  h.timers[0].handler()
  assert.equal(h.navigations[0][1].url, "/pages/leave/index")
})

test("专属请假选图返回前离页，不发起任何上传", async t => {
  const h = dedicatedLeaveHarness(t)
  await h.load()
  h.api.addPhotos()
  h.leave()
  await h.choose([{ path: "gone.jpg" }])
  assert.equal(h.calls.filter(([name]) => name === "uploadFile").length, 0)
  assert.deepEqual(h.toasts, [])
})

function createLeaveDetailHarness(t, overrides = {}) {
  let loadHandler
  const navigations = []
  const toasts = []
  const modals = []
  const previousUni = globalThis.uni
  globalThis.uni = {
    navigateTo(options) { navigations.push(["navigate", options]) },
    showToast(options) { toasts.push(options) },
    showModal(options) { modals.push(options) }
  }
  t.after(() => {
    if (previousUni === undefined) delete globalThis.uni
    else globalThis.uni = previousUni
  })

  const cancelledLeave = {
    id: 101,
    status: LEAVE_STATUS.CANCELLED,
    status_label: "已取消",
    student: { id: 7, name: "乐乐", class_name: "小一班" },
    leave_type: "sick",
    reason: overrides.reason ?? "孩子发烧，需要在家观察",
    start_date: "2099-04-01",
    end_date: "2099-04-03",
    days: 3,
    created_at: "2026-12-04T02:00:00Z"
  }
  const fetchers = {
    parentSession: null, // 共享版详情页与实际会话模块保持一致
    fetchLeaveDetail: async () => ({ data: cancelledLeave }),
    cancelLeave: async () => ({ data: {} }),
    ...time,
    readWechatNavigationMetrics: () => ({ height: 91 }),
    LEAVE_STATUS,
    leaveStatusLabel,
    leaveStatusTitle,
    leaveStatusTone,
    leaveTypeLabel,
    DnaPage,
    DnaCard,
    DnaButton,
    DnaStateBlock,
    PageShell,
    ...overrides.fetchers
  }
  const bindings = { ...vueBindings, onLoad(handler) { loadHandler = handler }, ...fetchers }
  const component = new Function(...Object.keys(bindings), detailCompiledPage)(...Object.values(bindings))
  const api = component.setup({}, { expose() {} })
  const renderTemplate = new Function(...Object.keys(detailTemplateBindings), detailCompiledTemplate)(...Object.values(detailTemplateBindings))
  const render = async () => {
    const app = vue.createSSRApp({ setup() { return api }, render: renderTemplate })
    return renderToString(app)
  }
  return {
    api,
    navigations,
    toasts,
    modals,
    render,
    load: async (id = 101) => {
      loadHandler?.({ id: String(id) })
      await flush()
    }
  }
}

function fillValidForm(api) {
  api.form.value.student_id = 7
  api.form.value.leave_type = "personal"
  api.form.value.reason = "  家中有事，需要照顾孩子  "
  api.form.value.start_date = "2099-03-10"
  api.form.value.end_date = "2099-03-12"
  api.form.value.emergency_contact.name = "王磊"
  api.form.value.emergency_contact.phone = "13800000000"
}

test("新建请假复用 Phase 0 DNA 组件与 token，并保留 500 字和 3×20MB 生产契约", () => {
  assert.match(source, /import DnaPage from "@\/dna\/DnaPage\.vue"/)
  assert.match(source, /import DnaCard from "@\/dna\/DnaCard\.vue"/)
  assert.match(source, /import DnaButton from "@\/dna\/DnaButton\.vue"/)
  assert.match(source, /import DnaStateBlock from "@\/dna\/DnaStateBlock\.vue"/)
  assert.match(source, /<DnaPage\b/)
  assert.match(source, /<DnaCard\b/)
  assert.match(source, /<DnaButton\b/)
  assert.match(source, /<DnaStateBlock\b/)
  assert.match(source, /MAX_PHOTOS = 3/)
  assert.match(source, /MAX_PHOTO_BYTES = 20 \* 1024 \* 1024/)
  assert.match(source, /:maxlength="500"/)
  assert.match(source, /\/static\/icons\/dna\/pine\/icon-clock\.svg/)
  assert.match(source, /\/static\/icons\/dna\/bone\/icon-check\.svg/)
  const submitButton = source.match(/<DnaButton\b[^>]*class="submit-button"[^>]*>/s)?.[0] || ""
  assert.ok(submitButton, "submit DnaButton must exist")
  assert.doesNotMatch(submitButton, /:disabled\s*=/, "disabled-looking submit must still click for validation")
  assert.doesNotMatch(source, /PageShell|\$dna-[A-Za-z]|remixicon/)
  assert.doesNotMatch(source, /rgba?\(|#[0-9a-f]{3,8}\b/i)
  assert.doesNotMatch(source, /box-shadow\s*:|\$gradient-brand/)
  assert.doesNotMatch(source, /maxlength="120"|一次请假最多 30 天|dateLimitError/)
})

test("底栏预留高度随失败条切换，且始终是合法 CSS 长度", async (t) => {
  const harness = createLeaveHarness(t)
  assert.equal(harness.api.dockSpace.value, "240rpx")
  harness.api.submitFailed.value = true
  assert.equal(harness.api.dockSpace.value, "340rpx")
})

test("必填校验就地显示三处错误，不创建请假也不弹 toast", async (t) => {
  t.mock.method(console, "warn", () => {})
  const harness = createLeaveHarness(t)
  await harness.load()

  await harness.api.handleSubmit(false)
  const html = await harness.render()

  assert.equal(harness.api.canSubmit.value, false)
  assert.match(html, /请选择开始日期/)
  assert.match(html, /请选择结束日期/)
  assert.match(html, /请填写请假原因/)
  assert.match(html, /还需填写：开始日期、结束日期、请假原因/)
  assert.equal(harness.calls.some(([name]) => name === "createLeave"), false)
  assert.equal(harness.toasts.length, 0)
})

test("开始日期后移时结束日期自动跟随，结束日期不能早于开始日期", async (t) => {
  const harness = createLeaveHarness(t)
  await harness.load()
  harness.api.form.value.end_date = "2099-03-10"

  harness.api.openSheet("start")
  harness.api.pickDate({ dateStr: "2099-03-12", blank: false, disabled: false })
  harness.api.confirmSheet()
  assert.equal(harness.api.form.value.start_date, "2099-03-12")
  assert.equal(harness.api.form.value.end_date, "2099-03-12")

  harness.api.openSheet("end")
  harness.api.sheetPending.value = "2099-03-11"
  assert.equal(harness.api.sheetConfirmDisabled.value, true)
  harness.api.confirmSheet()
  assert.equal(harness.api.form.value.end_date, "2099-03-12")

  harness.api.sheetPending.value = "2099-03-15"
  harness.api.closeSheet()
  assert.equal(harness.api.form.value.end_date, "2099-03-12")
})

test("生产日期规则不照搬原型 30 天演示限制", async (t) => {
  const harness = createLeaveHarness(t)
  await harness.load()
  fillValidForm(harness.api)
  harness.api.form.value.start_date = "2099-01-01"
  harness.api.form.value.end_date = "2099-02-01"

  await harness.api.handleSubmit(false)

  const payload = harness.calls.find(([name]) => name === "createLeave")[1]
  assert.equal(payload.days, 32)
  assert.equal(harness.api.submitted.value, true)
})

test("取消日期弹层不丢已填内容，重新打开仍保留之前选择", async (t) => {
  const harness = createLeaveHarness(t)
  await harness.load()
  fillValidForm(harness.api)

  harness.api.openSheet("start")
  harness.api.pickDate({ dateStr: "2099-03-15", blank: false, disabled: false })
  harness.api.closeSheet()
  harness.api.openSheet("start")

  assert.equal(harness.api.form.value.start_date, "2099-03-10")
  assert.equal(harness.api.sheetPending.value, "2099-03-10")
})

test("附件上传失败后可重试，成功附件按原契约进入提交负载", async (t) => {
  t.mock.method(console, "warn", () => {})
  let attempts = 0
  const harness = createLeaveHarness(t, {
    fetchers: {
      uploadFile: async (options) => {
        attempts += 1
        if (attempts === 1) throw Object.assign(new Error("network"), { code: 0 })
        return {
          data: {
            file_url: "https://cdn.example.com/leave/proof.jpg",
            file_name: "proof.jpg",
            file_size: 1024
          }
        }
      }
    }
  })
  await harness.load()
  fillValidForm(harness.api)

  harness.api.optionalOpen.value = true
  harness.api.addPhotos()
  await harness.choose([{ path: "wxfile://proof.jpg", name: "proof.jpg", size: 1024 }])
  assert.equal(harness.api.photos.value[0].status, "failed")
  assert.match(await harness.render(), /上传失败 · 重试/)

  harness.api.retryPhoto(harness.api.photos.value[0].key)
  await flush()
  assert.equal(harness.api.photos.value[0].status, "done")
  assert.equal(attempts, 2)

  await harness.api.handleSubmit(false)
  const payload = harness.calls.find(([name]) => name === "createLeave")[1]
  assert.deepEqual(payload, {
    student_id: 7,
    reason: "家中有事，需要照顾孩子",
    start_date: "2099-03-10",
    end_date: "2099-03-12",
    days: 3,
    attachments: [{
      file_url: "https://cdn.example.com/leave/proof.jpg",
      file_type: "image",
      file_name: "proof.jpg",
      file_size: 1024
    }],
    leave_type: "personal",
    emergency_contact: { name: "王磊", phone: "13800000000" }
  })
})

test("附件遵守 3 张与单张 20MB 上限，20MB 边界可上传", async (t) => {
  const harness = createLeaveHarness(t)
  await harness.load()
  const maxBytes = 20 * 1024 * 1024

  harness.api.optionalOpen.value = true
  harness.api.addPhotos()
  await harness.choose([
    { path: "wxfile://one.jpg", name: "one.jpg", size: maxBytes },
    { path: "wxfile://too-large.jpg", name: "too-large.jpg", size: maxBytes + 1 },
    { path: "wxfile://two.jpg", name: "two.jpg", size: maxBytes },
    { path: "wxfile://three.jpg", name: "three.jpg", size: maxBytes }
  ])

  assert.equal(harness.api.photos.value.length, 3)
  assert.equal(harness.calls.filter(([name]) => name === "uploadFile").length, 3)
  assert.ok(harness.toasts.some((toast) => /单张图片不能超过 20MB/.test(toast.title)))
  harness.api.optionalOpen.value = true
  harness.api.addPhotos()
  assert.equal(harness.calls.filter(([name]) => name === "chooseImage").length, 1)
})

test("提交失败保留表单并可重试，成功后锁住按钮并返回请假列表", async (t) => {
  t.mock.method(console, "warn", () => {})
  let attempts = 0
  const harness = createLeaveHarness(t, {
    fetchers: {
      createLeave: async (payload) => {
        attempts += 1
        if (attempts === 1) throw Object.assign(new Error("server"), { code: 50000 })
        return { data: { id: 101, status: 0 } }
      }
    }
  })
  await harness.load()
  fillValidForm(harness.api)

  await harness.api.handleSubmit(false)
  assert.equal(harness.api.submitFailed.value, true)
  assert.equal(harness.api.form.value.reason, "  家中有事，需要照顾孩子  ")
  assert.match(await harness.render(), /提交失败，请重试/)

  harness.api.retrySubmit()
  await flush()
  assert.equal(attempts, 2)
  assert.equal(harness.api.submitted.value, true)
  assert.equal(harness.api.submitting.value, false)
  assert.ok(harness.toasts.some((toast) => toast.title === "已重新提交"))
  assert.equal(harness.timers.at(-1).delay, 800)

  harness.timers.at(-1).handler()
  assert.deepEqual(harness.navigations, [
    ["redirect", { url: "/pages/leave/index" }]
  ])
})

test("提交在途时重复点击不会创建第二张请假单", async (t) => {
  const pending = deferred()
  let attempts = 0
  const harness = createLeaveHarness(t, {
    fetchers: {
      createLeave: () => {
        attempts += 1
        return pending.promise
      }
    }
  })
  await harness.load()
  fillValidForm(harness.api)

  const first = harness.api.handleSubmit(false)
  await harness.api.handleSubmit(false)
  assert.equal(attempts, 1)
  assert.equal(harness.api.submitting.value, true)

  pending.resolve({ data: { id: 101 } })
  await first
  assert.equal(harness.api.submitted.value, true)
})

test("已取消详情的重新提交入口沿生产导航参数预填新建页", async (t) => {
  const reason = "孩子发烧，需要在家观察；浓度 50%25"
  const detailHarness = createLeaveDetailHarness(t, { reason })
  await detailHarness.load(101)
  const detailHtml = await detailHarness.render()

  assert.match(detailHtml, /重新提交/)
  assert.match(detailHtml, /会带出原请假信息，可修改后再提交/)
  detailHarness.api.handleResubmit()
  const navigation = detailHarness.navigations.at(-1)
  assert.equal(navigation[0], "navigate")
  const target = new URL(navigation[1].url, "https://parent.test")
  assert.equal(target.pathname, "/pages/leave/create")
  assert.deepEqual(Object.fromEntries(target.searchParams), {
    from: "10",
    type: "sick",
    start: "2099-04-01",
    end: "2099-04-03",
    reason
  })

  const navigationOptions = rawNavigationOptions(navigation[1].url)
  assert.equal(navigationOptions.reason, encodeURIComponent(reason))
  const createHarness = createLeaveHarness(t)
  await createHarness.load(navigationOptions)
  assert.equal(createHarness.api.form.value.leave_type, "sick")
  assert.equal(createHarness.api.form.value.start_date, "2099-04-01")
  assert.equal(createHarness.api.form.value.end_date, "2099-04-03")
  assert.equal(createHarness.api.form.value.reason, reason)
})

test("取消后重提的事由编码损坏时保留原值并记录警告", async (t) => {
  const warn = t.mock.method(console, "warn", () => {})
  const harness = createLeaveHarness(t)
  const reason = "孩子发烧%E0%A4%A"

  await harness.load({ from: "10", reason })

  assert.equal(harness.api.form.value.reason, reason)
  assert.ok(warn.mock.calls.some((call) => /decode resubmit reason failed/.test(call.arguments?.[0] || call[0] || "")))
})

test("待审批、已同意与已拒绝详情保留原行为且不显示重新提交", async (t) => {
  for (const status of [LEAVE_STATUS.PENDING, LEAVE_STATUS.APPROVED, LEAVE_STATUS.REJECTED]) {
    await t.test(`status=${status}`, async (t) => {
      const harness = createLeaveDetailHarness(t, {
        fetchers: {
          fetchLeaveDetail: async () => ({
            data: {
              id: 101,
              status,
              status_label: "测试状态",
              student: { id: 7, name: "乐乐", class_name: "小一班" },
              reason: "测试请假",
              start_date: "2099-04-01",
              end_date: "2099-04-03",
              days: 3
            }
          })
        }
      })
      await harness.load(101)
      const html = await harness.render()
      assert.doesNotMatch(html, /class="resubmit-btn"|会带出原请假信息/)
      if (status === LEAVE_STATUS.PENDING) assert.match(html, /撤回申请/)
      else assert.match(html, /已结束的申请不可撤销，如需再次请假请重新提交/)
    })
  }
})

test("从已取消详情重新提交时预填原内容，事由仍遵循生产 500 字上限", async (t) => {
  const harness = createLeaveHarness(t)
  await harness.load({
    from: "10",
    type: "sick",
    start: "2099-04-01",
    end: "2099-04-03",
    reason: "请".repeat(600)
  })

  assert.equal(harness.api.form.value.leave_type, "sick")
  assert.equal(harness.api.form.value.start_date, "2099-04-01")
  assert.equal(harness.api.form.value.end_date, "2099-04-03")
  assert.equal(Array.from(harness.api.form.value.reason).length, 500)
  assert.match(await harness.render(), /500/)
})

test("取消后重提不带入过去日期，提交防线也拒绝过去或倒序日期", async (t) => {
  const harness = createLeaveHarness(t)
  await harness.load({
    from: "10",
    type: "sick",
    start: "2020-01-01",
    end: "2020-01-02",
    reason: "过去的请假"
  })
  assert.equal(harness.api.form.value.start_date, "")
  assert.equal(harness.api.form.value.end_date, "")

  fillValidForm(harness.api)
  harness.api.form.value.start_date = "2020-01-01"
  await harness.api.handleSubmit(false)
  assert.equal(harness.calls.some(([name]) => name === "createLeave"), false)
  assert.ok(harness.toasts.some((toast) => /开始日期不能早于今天/.test(toast.title)))

  harness.api.form.value.start_date = "2099-03-12"
  harness.api.form.value.end_date = "2099-03-10"
  await harness.api.handleSubmit(false)
  assert.equal(harness.calls.some(([name]) => name === "createLeave"), false)
  assert.ok(harness.toasts.some((toast) => /结束日期不能早于开始日期/.test(toast.title)))
})

test("孩子信息加载失败显示 DNA 错误态，重试成功后恢复表单", async (t) => {
  t.mock.method(console, "warn", () => {})
  let attempts = 0
  const harness = createLeaveHarness(t, {
    fetchers: {
      fetchParentHomeOverview: async () => {
        attempts += 1
        if (attempts === 1) throw new Error("network")
        return { data: { current_student: { id: 7, name: "乐乐", class_name: "小一班" } } }
      }
    }
  })
  await harness.load()
  const failedHtml = await harness.render()
  assert.match(failedHtml, /dna-state is-error/)
  assert.match(failedHtml, /孩子信息加载失败/)
  assert.match(failedHtml, /重试/)

  await harness.api.loadChild()
  const recoveredHtml = await harness.render()
  assert.match(recoveredHtml, /乐乐 · 小一班/)
  assert.match(recoveredHtml, /新建请假/)
  assert.equal(attempts, 2)
})

test("请假类型说明默认值，展开选填区不改变必填校验和已填内容", async (t) => {
  const harness = createLeaveHarness(t)
  await harness.load()
  const { api } = harness
  api.form.value.reason = "事由测试"
  const collapsed = await harness.render()
  assert.match(collapsed, /选填，未选按“其他”处理/)
  assert.match(collapsed, /填写接送人信息或添加附件/)
  assert.doesNotMatch(collapsed, /contact-grid|upload-row/)
  const missing = [...api.missing.value]
  assert.deepEqual(missing, ["开始日期", "结束日期"])
  api.optionalOpen.value = true
  const expanded = await harness.render()
  assert.match(expanded, /contact-grid/)
  assert.match(expanded, /upload-row/)
  assert.deepEqual(api.missing.value, missing)
  assert.equal(api.form.value.reason, "事由测试")
})
