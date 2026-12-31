import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { compileScript, parse } from "@vue/compiler-sfc"
import { compile } from "@vue/compiler-dom"
import { renderToString } from "@vue/server-renderer"
import * as vue from "vue"
import { computed, nextTick, ref } from "vue"

import * as taskRecord from "../src/utils/taskRecord.mjs"
import { createParentSession } from "../src/utils/dedicatedSession.mjs"
import { protectPage } from "../../scripts/dedicated-miniapps/page-guard.mjs"
import { bindPage } from "../../scripts/dedicated-miniapps/page-session.mjs"

const HERE = dirname(fileURLToPath(import.meta.url))
const DETAIL_FILE = join(HERE, "../src/pages/tasks/detail.vue")
const detailSource = readFileSync(DETAIL_FILE, "utf8")

function compileDetail(source) {
  const { descriptor } = parse(source, { filename: DETAIL_FILE })
  const script = compileScript(descriptor, { id: "task-detail-race-test" })
  const compiled = script.content
    .replace(/^import\s+[\s\S]*?\s+from\s+["'][^"']+["'];?\s*$/gm, "")
    .replace("export default", "return")
  const render = new Function("Vue", compile(descriptor.template.content, {
    mode: "function",
    prefixIdentifiers: true,
    isCustomElement: tag => tag === "block",
    bindingMetadata: script.bindings
  }).code)(vue)
  return { compiled, render }
}

const rawDetail = compileDetail(detailSource)

const recordTask = {
  recognition_ritual: "sticker",
  allow_public: false,
  star_scope: "task",
  star_goal: 0
}

const taskA = {
  ...recordTask,
  id: 7,
  status: 1,
  start_date: "2026-12-01",
  end_date: "2026-12-10",
  business_date: "2026-12-04",
  frequency: "daily",
  allow_late_submission: false,
  submitted_current_period: false,
  responded: false,
  current_checkin: null,
  can_modify: false,
  can_withdraw: false,
  requirements: [],
  responses: [],
  history_summary: [],
  history_total: 0
}

const taskB = {
  ...taskA,
  submitted_current_period: true,
  can_modify: true,
  current_checkin: {
    id: 20,
    date: "2026-12-04",
    created_at: "2026-12-04T01:00:00Z",
    updated_at: "2026-12-04T01:00:00Z",
    version: 1,
    content: "孩子 B 的文字",
    media_file_id: 22,
    media_url: "https://cdn.example.com/b.jpg",
    response_id: 0
  }
}

const textOnlyTask = {
  ...taskB,
  current_checkin: { ...taskB.current_checkin, media_file_id: 0, media_url: "" }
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

const flush = () => new Promise((resolve) => setImmediate(resolve))

async function renderedControls({ api, render }) {
  const controls = new Map()
  await renderToString(vue.createSSRApp({
    setup: () => api,
    render(...args) {
      function visit(node) {
        const props = node.props || {}
        const children = Array.isArray(node.children) ? node.children : [
          ...(node.children?.default?.() || []),
          ...(node.children?.bottom?.() || [])
        ]
        if (props.onClick || props["onUpdate:modelValue"]) {
          const label = props["aria-label"] || props.class || children[0]?.children
          if (typeof label === "string") controls.set(label, props)
        }
        children.forEach(visit)
      }
      visit(render(...args))
      return null
    }
  }))
  return controls
}

async function clickControl(h, label) {
  const control = (await renderedControls(h)).get(label)
  assert.ok(control?.onClick, `当前页面没有按钮 ${label}`)
  assert.ok(!control.disabled, `按钮不可点击 ${label}`)
  await control.onClick()
  await flush()
}

function createDetailHarness(t, {
  initialSid = 1,
  dedicated = false,
  resubmitCheckin = async () => ({}),
  getToken = () => "test-session",
  switchStudent = async id => ({ data: { current_student: { id } } }),
  fetchTaskDetail,
  markTaskRead = async () => ({}),
  uploadFile = async () => ({ data: {} }),
  checkinTask = async () => ({}),
  updateCheckin = async () => ({}),
  chooseImage,
  session = null,
  withStudentScope
} = {}) {
  let sid = initialSid
  let loadHandler, showHandler, hideHandler, unloadHandler
  const dmpHooks = {}
  let version = 0
  let revision = 0
  const toasts = []
  const previousUni = globalThis.uni
  const uniMock = {
    hideLoading() {},
    showLoading() {},
    showToast(options) { toasts.push(options) },
    chooseImage: chooseImage || (() => {}),
    pageScrollTo() {},
    previewImage() {},
    navigateTo() {},
    navigateBack() {},
    reLaunch() {},
    getStorageSync() { return "" },
    setStorageSync() {},
    removeStorageSync() {}
  }
  globalThis.uni = uniMock
  t.after(() => {
    if (previousUni === undefined) delete globalThis.uni
    else globalThis.uni = previousUni
  })

  const getCurrentStudentId = () => session ? session.studentId : sid
  const taskSelectionKey = () => [session?.version ?? version, revision, getCurrentStudentId()].join("/")
  const setCurrentStudentId = (nextSid) => { sid = Number(nextSid) || 0 }
  const DnaPage = {}
  const DnaCard = {}
  const DnaButton = {}
  const DnaStateBlock = {}
  const bindings = {
    computed,
    nextTick,
    ref,
    onLoad(handler) { loadHandler = handler },
    onShow(handler) { showHandler = handler },
    onHide(handler) { hideHandler = handler },
    onUnload(handler) { unloadHandler = handler },
    parentSession: session,
    dmpSession: session,
    dmpRef: ref,
    dmpInstance: () => null,
    bindDmpPage: bindPage,
    onShowDmp(handler) { dmpHooks.show = handler },
    onHideDmp(handler) { dmpHooks.hide = handler },
    onUnloadDmp(handler) { dmpHooks.unload = handler },
    DmpSessionPrompt: {},
    DmpImagePreview: {},
    getSessionVersion: () => version,
    getToken,
    taskSelectionKey,
    getSelectionRevision: () => revision,
    getCurrentStudentId,
    setCurrentStudentId,
    parseSceneTaskId: () => 0,
    fetchParentHomeOverview: async (requestedSid) => ({
      data: {
        date: "2026-12-04",
        current_student: { id: requestedSid, name: `孩子 ${requestedSid}`, class_name: "小二班" }
      }
    }),
    switchStudent,
    ensureLogin: async () => {},
    uploadFile,
    config: { uploadURL: "https://upload.example.com", dedicated },
    formatCommentTime: (value) => String(value || ""),
    formatDateLabel: (value) => String(value || ""),
    formatRecordTime: (...values) => values.filter(Boolean).join(" "),
    frequencyLabel: () => "每日",
    ...taskRecord,
    checkinTask,
    fetchCheckinRevisions: async () => ({ data: { items: [], total: 0 } }),
    fetchTaskDetail,
    markTaskRead,
    resubmitCheckin,
    updateCheckin,
    withdrawCheckin: async () => ({}),
    withStudentScope: withStudentScope || (async (fetcher) => {
      const scopedSid = getCurrentStudentId()
      if (!scopedSid) return null
      return { sid: scopedSid, key: taskSelectionKey(), result: await fetcher(scopedSid) }
    }),
    DnaPage,
    DnaCard,
    DnaButton,
    DnaStateBlock,
    PageShell: {},
    createMediaErrorHandler: (reload) => reload
  }

  const { compiled, render } = session ? compileDetail(protectPage(detailSource, "pages/tasks/detail", "parent")) : rawDetail
  const component = new Function(...Object.keys(bindings), compiled)(...Object.values(bindings))
  const api = component.setup({}, { expose() {} })
  return { api, render, uni: uniMock, toasts, getSid: () => sid,
    load: options => loadHandler(options),
    show: () => { dmpHooks.show?.(); return showHandler?.() },
    hide: () => { dmpHooks.hide?.(); return hideHandler?.() },
    unload: () => { dmpHooks.unload?.(); return unloadHandler?.() },
    changeSession: () => { version++ }, changeSelection: () => { revision++ } }
}

test("专属任务详情取消修改后，迟到的照片不能进入下一次保存", async t => {
  const upload = deferred()
  const uploads = []
  const writes = []
  const h = createDetailHarness(t, {
    dedicated: true,
    fetchTaskDetail: async () => ({ data: textOnlyTask }),
    chooseImage: options => options.success({ tempFilePaths: ["canceled.jpg"] }),
    uploadFile: ({ filePath }) => { uploads.push(filePath); return upload.promise },
    updateCheckin: async (...args) => { writes.push(args) }
  })
  await h.load({ id: textOnlyTask.id })
  await h.show()
  await flush()

  await clickControl(h, "修改")
  await clickControl(h, "添加照片")
  assert.deepEqual(uploads, ["canceled.jpg"])
  const duringUpload = await renderedControls(h)
  assert.equal(duringUpload.get("dock-submit").disabled, true)
  await clickControl(h, "dock-cancel")
  await clickControl(h, "修改")

  upload.resolve({ data: { id: 99 } })
  await flush()
  const afterUpload = await renderedControls(h)
  const input = afterUpload.get("这次任务的记录")
  assert.equal(input.disabled, false)
  input["onUpdate:modelValue"]("这次只改文字")
  await clickControl(h, "dock-submit")

  assert.deepEqual(writes, [[20, { content: "这次只改文字", version: 1 }, 1]])
  assert.equal(afterUpload.has("media-image"), false)
})

test("专属任务详情取消修改后，新照片可在旧上传结束前选取并保存", async t => {
  const canceledUpload = deferred()
  const newUpload = deferred()
  const selections = ["canceled.jpg", "new.jpg"]
  const uploads = []
  const writes = []
  const h = createDetailHarness(t, {
    dedicated: true,
    fetchTaskDetail: async () => ({ data: textOnlyTask }),
    chooseImage: options => options.success({ tempFilePaths: [selections.shift()] }),
    uploadFile: ({ filePath }) => {
      uploads.push(filePath)
      return filePath === "canceled.jpg" ? canceledUpload.promise : newUpload.promise
    },
    updateCheckin: async (...args) => { writes.push(args) }
  })
  await h.load({ id: textOnlyTask.id })
  await h.show()
  await flush()

  await clickControl(h, "修改")
  await clickControl(h, "添加照片")
  await clickControl(h, "dock-cancel")
  await clickControl(h, "修改")
  await clickControl(h, "添加照片")
  assert.deepEqual(uploads, ["canceled.jpg", "new.jpg"])

  canceledUpload.reject(new Error("上次上传失败"))
  await flush()
  assert.deepEqual(h.toasts, [])
  const duringUpload = await renderedControls(h)
  assert.equal(duringUpload.get("media-image").src, "new.jpg")
  assert.equal(duringUpload.get("dock-submit").disabled, true)
  assert.deepEqual(writes, [])

  newUpload.resolve({ data: { id: 100 } })
  await flush()
  await clickControl(h, "dock-submit")
  assert.deepEqual(writes, [[20, { content: "孩子 B 的文字", version: 1, media_file_id: 100 }, 1]])
})

test("共享任务详情取消修改后仍沿用在途上传行为", async t => {
  const upload = deferred()
  const writes = []
  const h = createDetailHarness(t, {
    fetchTaskDetail: async () => ({ data: textOnlyTask }),
    chooseImage: options => options.success({ tempFilePaths: ["shared.jpg"] }),
    uploadFile: () => upload.promise,
    updateCheckin: async (...args) => { writes.push(args) }
  })
  await h.load({ id: textOnlyTask.id })
  await h.show()
  await flush()

  await clickControl(h, "修改")
  await clickControl(h, "添加照片")
  await clickControl(h, "dock-cancel")
  await clickControl(h, "修改")
  const whileUploading = await renderedControls(h)
  assert.equal(whileUploading.get("添加照片").disabled, true)
  assert.equal(whileUploading.get("dock-submit").disabled, true)

  upload.resolve({ data: { id: 99 } })
  await flush()
  await clickControl(h, "dock-submit")
  assert.deepEqual(writes, [[20, { content: "孩子 B 的文字", version: 1, media_file_id: 99 }, 1]])
})

test("专属任务详情会话失效后，迟到的上传失败不恢复旧数据或提示", async t => {
  const app = { role: "parent", app_id: "test-parent", kindergarten_id: 17, environment: "staging", release_version: "2.0" }
  const session = createParentSession(app, {}, () => ({ appId: app.app_id, envVersion: "trial" }))
  const signIn = () => {
    session.acceptLogin({
      user: { id: 4, roles: [{ role: "parent", kindergarten_id: 17 }] },
      token: "test",
      refresh_token: "test-refresh"
    })
    session.setConsent(true)
    session.restoreStudents([{ id: 1 }])
  }
  signIn()
  const upload = deferred()
  const uploads = []
  const reads = []
  const task = {
    ...taskB,
    current_checkin: { ...taskB.current_checkin, media_url: "" },
    history_summary: [{ id: 35, version: 1, content: "旧版本", media_url: "https://cdn.example.com/old.jpg" }],
    history_total: 1
  }
  const h = createDetailHarness(t, {
    dedicated: true,
    session,
    fetchTaskDetail: async id => { reads.push(id); return { data: task } },
    chooseImage: options => options.success({ tempFilePaths: ["stale.jpg"] }),
    uploadFile: ({ filePath }) => { uploads.push(filePath); return upload.promise }
  })
  await h.load({ id: task.id })
  await h.show()
  await flush()
  await clickControl(h, "修改")
  await clickControl(h, "添加照片")
  assert.deepEqual(uploads, ["stale.jpg"])
  assert.equal(h.api.originalMediaId.value, 22)
  assert.equal(h.api.history.value.length, 1)

  h.hide()
  session.clear({ interrupted: true })
  assert.equal(h.api.dmpPageActive.value, false)
  upload.reject(new Error("迟到的网络失败"))
  await flush()
  assert.deepEqual(h.toasts, [])
  assert.deepEqual(h.api.detail.value, {})
  assert.deepEqual(h.api.history.value, [])
  assert.equal(h.api.historyTotal.value, 0)
  assert.equal(h.api.formContent.value, "")
  assert.equal(h.api.formMediaId.value, 0)
  assert.equal(h.api.originalMediaId.value, 0)
  assert.equal(h.api.formMediaPreview.value, "")
  assert.equal(h.api.uploading.value, false)

  signIn()
  await h.show()
  await flush()
  assert.equal(h.api.dmpPageActive.value, false)
  assert.deepEqual(reads, [task.id])
  assert.deepEqual(h.api.detail.value, {})
})

for (const change of ["changeSession", "changeSelection", "hide", "unload"]) {
  test("专属任务详情失效后的旧点击不能重开原生图片预览 " + change, async t => {
    const current = taskB.current_checkin.media_url
    const history = "https://cdn.example.com/history.jpg"
    const draft = "wxfile://draft.jpg"
    const h = createDetailHarness(t, {
      dedicated: true,
      fetchTaskDetail: async () => ({ data: { ...taskB, history_summary: [{ media_url: history }] } })
    })
    await h.api.loadData(7)
    h.api.formMediaPreview.value = draft
    const opened = []
    h.uni.previewImage = options => opened.push(options.current)
    const urls = [current, history, draft]
    urls.forEach(h.api.previewImage)
    assert.deepEqual(opened, urls)
    h[change]()
    urls.forEach(h.api.previewImage)
    assert.deepEqual(opened, urls)
  })
}

test("专属任务页重新显示后只允许预览本次加载的图片", async t => {
  const next = "https://cdn.example.com/new.jpg"
  let data = taskB
  const h = createDetailHarness(t, { dedicated: true, fetchTaskDetail: async () => ({ data }) })
  await h.api.loadData(7)
  const opened = []
  h.uni.previewImage = options => opened.push(options.current)
  h.hide()
  h.changeSession()
  data = { ...taskB, current_checkin: { ...taskB.current_checkin, media_url: next } }
  h.show()
  h.api.previewImage(taskB.current_checkin.media_url)
  await flush()
  h.api.previewImage(taskB.current_checkin.media_url)
  h.api.previewImage(next)
  assert.deepEqual(opened, [next])
})

test("共享任务图片继续以单张原图打开", async t => {
  const h = createDetailHarness(t, { fetchTaskDetail: async () => ({ data: taskB }) })
  await h.api.loadData(7)
  const opened = []
  h.uni.previewImage = options => opened.push(options)
  const current = taskB.current_checkin.media_url
  h.api.previewImage(current)
  assert.deepEqual(opened, [{ current, urls: [current] }])
})

test("任务详情读取登录态失败会结束加载并允许原孩子重试", async (t) => {
  t.mock.method(console, "warn", () => {})
  let failed = true
  const calls = []
  const { api } = createDetailHarness(t, {
    getToken() {
      if (failed) throw new TypeError("读取登录态失败")
      return "test-session"
    },
    fetchTaskDetail: async (id, { student_id }) => {
      calls.push([id, student_id])
      return { data: taskA }
    }
  })

  await api.loadData(7)
  assert.equal(api.loading.value, false)
  assert.equal(api.loadError.value, "任务加载失败")
  assert.deepEqual(calls, [])
  failed = false
  await api.handleRetry()
  assert.equal(api.retrying.value, false)
  assert.equal(api.loadError.value, "")
  assert.equal(api.detail.value.id, 7)
  assert.deepEqual(calls, [[7, 1]])
})

test("同孩子详情读失败不丢弃在途上传成功", async (t) => {
  t.mock.method(console, "warn", () => {})
  const upload = deferred()
  let detailCalls = 0
  const { api } = createDetailHarness(t, {
    fetchTaskDetail: async () => {
      detailCalls += 1
      if (detailCalls === 1) return { data: taskA }
      throw Object.assign(new Error("network"), { code: 50000 })
    },
    uploadFile: () => upload.promise
  })

  await api.loadData(7)
  api.formContent.value = "保留草稿"
  const uploadPromise = api.uploadMedia("local.jpg")
  await api.loadData(7, { keepView: true, preserveForm: true })

  assert.equal(api.formContent.value, "保留草稿")
  upload.resolve({ data: { id: 99 } })
  await uploadPromise

  assert.equal(api.formMediaId.value, 99)
  assert.equal(api.formMediaPreview.value, "local.jpg")
  assert.equal(api.uploading.value, false)
})

test("同孩子读失败后重试成功不丢弃迟到上传成功", async (t) => {
  t.mock.method(console, "warn", () => {})
  const upload = deferred()
  let detailCalls = 0
  const { api } = createDetailHarness(t, {
    fetchTaskDetail: async () => {
      detailCalls += 1
      if (detailCalls === 2) throw Object.assign(new Error("network"), { code: 50000 })
      return { data: taskA }
    },
    uploadFile: () => upload.promise
  })

  await api.loadData(7)
  const uploadPromise = api.uploadMedia("local.jpg")
  await api.loadData(7, { keepView: true, preserveForm: true })
  assert.equal(api.uploading.value, true)

  await api.handleRetry()
  assert.equal(detailCalls, 3)
  assert.equal(api.uploading.value, true)

  upload.resolve({ data: { id: 99 } })
  await uploadPromise

  assert.equal(api.formMediaId.value, 99)
  assert.equal(api.formMediaPreview.value, "local.jpg")
  assert.equal(api.uploading.value, false)
})

test("同孩子读失败后上传先完成，重试成功保留回填", async (t) => {
  t.mock.method(console, "warn", () => {})
  const upload = deferred()
  let detailCalls = 0
  const { api } = createDetailHarness(t, {
    fetchTaskDetail: async () => {
      detailCalls += 1
      if (detailCalls === 2) throw Object.assign(new Error("network"), { code: 50000 })
      return { data: taskA }
    },
    uploadFile: () => upload.promise
  })

  await api.loadData(7)
  api.formContent.value = "保留草稿"
  const uploadPromise = api.uploadMedia("local.jpg")
  await api.loadData(7, { keepView: true, preserveForm: true })
  upload.resolve({ data: { id: 99 } })
  await uploadPromise

  assert.equal(api.formMediaId.value, 99)
  assert.equal(api.formMediaPreview.value, "local.jpg")
  await api.handleRetry()

  assert.equal(detailCalls, 3)
  assert.equal(api.formContent.value, "保留草稿")
  assert.equal(api.formMediaId.value, 99)
  assert.equal(api.formMediaPreview.value, "local.jpg")
  assert.equal(api.uploading.value, false)
})

test("同孩子详情读失败不丢弃在途提交成功", async (t) => {
  t.mock.method(console, "warn", () => {})
  const write = deferred()
  let detailCalls = 0
  const submittedTask = {
    ...taskA,
    submitted_current_period: true,
    current_checkin: {
      id: 20,
      date: "2026-12-04",
      created_at: "2026-12-04T01:05:00Z",
      updated_at: "2026-12-04T01:05:00Z",
      version: 1,
      content: "提交内容",
      response_id: 0
    }
  }
  const { api, toasts } = createDetailHarness(t, {
    fetchTaskDetail: async () => {
      detailCalls += 1
      if (detailCalls === 1) return { data: taskA }
      if (detailCalls === 2) throw Object.assign(new Error("network"), { code: 50000 })
      return { data: submittedTask }
    },
    checkinTask: () => write.promise
  })

  await api.loadData(7)
  api.formContent.value = "提交内容"
  const submitPromise = api.handleSubmit()
  await api.loadData(7, { keepView: true, preserveForm: true })
  write.resolve({})
  await submitPromise

  assert.equal(detailCalls, 3)
  assert.equal(api.submitting.value, false)
  assert.equal(api.formError.value, "")
  assert.ok(toasts.some((toast) => toast.title === "已提交，等老师看到"))
})

test("同孩子刷新先完成且提交 id 变化时，迟到上传仍回填当前表单", async (t) => {
  t.mock.method(console, "warn", () => {})
  const upload = deferred()
  const refreshedTask = {
    ...taskB,
    current_checkin: { ...taskB.current_checkin, id: 21, content: "服务端刷新内容" }
  }
  let detailCalls = 0
  const { api } = createDetailHarness(t, {
    fetchTaskDetail: async () => ({ data: detailCalls++ === 0 ? taskB : refreshedTask }),
    uploadFile: () => upload.promise
  })

  await api.loadData(7)
  api.formContent.value = "保留草稿"
  const uploadPromise = api.uploadMedia("local.jpg")
  await api.loadData(7, { keepView: true, preserveForm: true })

  assert.equal(api.currentCheckin.value.id, 21)
  assert.equal(api.uploading.value, true)
  upload.resolve({ data: { id: 99 } })
  await uploadPromise

  assert.equal(api.formContent.value, "保留草稿")
  assert.equal(api.formMediaId.value, 99)
  assert.equal(api.formMediaPreview.value, "local.jpg")
  assert.equal(api.uploading.value, false)
})

test("同孩子上传先完成且刷新改变提交 id 时，当前表单保留回填", async (t) => {
  t.mock.method(console, "warn", () => {})
  const upload = deferred()
  const refreshedTask = {
    ...taskB,
    current_checkin: { ...taskB.current_checkin, id: 21, content: "服务端刷新内容" }
  }
  let detailCalls = 0
  const { api } = createDetailHarness(t, {
    fetchTaskDetail: async () => ({ data: detailCalls++ === 0 ? taskB : refreshedTask }),
    uploadFile: () => upload.promise
  })

  await api.loadData(7)
  api.formContent.value = "保留草稿"
  const uploadPromise = api.uploadMedia("local.jpg")
  upload.resolve({ data: { id: 99 } })
  await uploadPromise
  await api.loadData(7, { keepView: true, preserveForm: true })

  assert.equal(api.currentCheckin.value.id, 21)
  assert.equal(api.formContent.value, "保留草稿")
  assert.equal(api.formMediaId.value, 99)
  assert.equal(api.formMediaPreview.value, "local.jpg")
  assert.equal(api.uploading.value, false)
})

test("同孩子表单重置使在途上传失效", async (t) => {
  t.mock.method(console, "warn", () => {})
  const upload = deferred()
  const { api } = createDetailHarness(t, {
    fetchTaskDetail: async () => ({ data: taskB }),
    uploadFile: () => upload.promise
  })

  await api.loadData(7)
  api.formContent.value = "待重置草稿"
  const uploadPromise = api.uploadMedia("local.jpg")
  await api.loadData(7)

  assert.equal(api.uploading.value, false)
  upload.resolve({ data: { id: 99 } })
  await uploadPromise

  assert.equal(api.formContent.value, "孩子 B 的文字")
  assert.equal(api.formMediaId.value, 22)
  assert.equal(api.formMediaPreview.value, "https://cdn.example.com/b.jpg")
})

test("任务 404 使在途上传失效并清空表单", async (t) => {
  t.mock.method(console, "warn", () => {})
  const upload = deferred()
  let detailCalls = 0
  const { api } = createDetailHarness(t, {
    fetchTaskDetail: async () => {
      if (detailCalls++ > 0) throw Object.assign(new Error("missing"), { code: 40400 })
      return { data: taskB }
    },
    uploadFile: () => upload.promise
  })

  await api.loadData(7)
  const uploadPromise = api.uploadMedia("local.jpg")
  await api.loadData(7, { keepView: true, preserveForm: true })

  assert.equal(api.missing.value, true)
  assert.equal(api.uploading.value, false)
  upload.resolve({ data: { id: 99 } })
  await uploadPromise

  assert.equal(api.formMediaId.value, 0)
  assert.equal(api.formMediaPreview.value, "")
})

test("解绑使在途上传失效并清空表单", async (t) => {
  t.mock.method(console, "warn", () => {})
  const upload = deferred()
  let scopeCalls = 0
  const { api } = createDetailHarness(t, {
    fetchTaskDetail: async () => ({ data: taskB }),
    uploadFile: () => upload.promise,
    withStudentScope: async (fetcher) => {
      if (scopeCalls++ > 0) return null
      return { sid: 1, key: "0/0/1", result: await fetcher(1) }
    }
  })

  await api.loadData(7)
  const uploadPromise = api.uploadMedia("local.jpg")
  await api.loadData(7, { keepView: true, preserveForm: true })

  assert.equal(api.unbound.value, true)
  assert.equal(api.uploading.value, false)
  upload.resolve({ data: { id: 99 } })
  await uploadPromise

  assert.equal(api.formMediaId.value, 0)
  assert.equal(api.formMediaPreview.value, "")
})

for (const hint of ["2", "1e0", "0", "", " 1", "01"]) {
  test("专属任务旧链接不能代选、展示或标读其他孩子 " + JSON.stringify(hint), async t => {
    const calls = []
    const h = createDetailHarness(t, {
      dedicated: true,
      fetchTaskDetail: async () => { calls.push("detail"); return { data: taskA } },
      switchStudent: async () => { calls.push("switch"); return { data: { current_student: { id: 2 } } } },
      markTaskRead: async () => calls.push("read")
    })
    h.load({ id: "7", student_id: hint })
    h.show()
    await flush()
    assert.deepEqual(calls, [])
    assert.equal(h.getSid(), 1)
    assert.equal(h.api.viewState.value.showError, true)
    assert.equal(h.api.missing.value, true)
    assert.match(h.api.errorDesc.value, /首页.*选择孩子/)
    assert.equal(h.api.childMismatch.value, false)
    assert.equal(h.api.detail.value.id, undefined)
    h.hide()
    h.show()
    await flush()
    assert.deepEqual(calls, [])
  })
}

for (const options of [{ id: "7" }, { id: "7", student_id: "1" }]) {
  test("专属任务只按已确认的当前孩子加载 " + JSON.stringify(options), async t => {
    const students = []
    const h = createDetailHarness(t, {
      dedicated: true,
      fetchTaskDetail: async (_id, { student_id }) => { students.push(student_id); return { data: taskA } }
    })
    h.load(options)
    h.show()
    await flush()
    assert.deepEqual(students, [1])
    assert.equal(h.api.linkedStudentId.value, 0)
    assert.equal(h.api.detail.value.id, taskA.id)
    assert.equal(h.api.childMismatch.value, false)
  })
}

test("共享端旧消息仍支持主动确认切换查看", async t => {
  const students = []
  const h = createDetailHarness(t, {
    fetchTaskDetail: async (_id, { student_id }) => {
      students.push(student_id)
      return { data: student_id === 1 ? taskA : taskB }
    }
  })
  h.load({ id: "7", student_id: "2" })
  h.show()
  await flush()
  assert.equal(h.api.childMismatch.value, true)
  await h.api.switchToMessageChild()
  assert.deepEqual(students, [1, 2])
  assert.equal(h.getSid(), 2)
  assert.equal(h.api.childMismatch.value, false)
})

for (const exit of ["hide", "unload", "changeSession", "changeSelection", "mismatch"]) {
  test("消息任务切换确认迟到或不匹配不改全局 " + exit, async t => {
    const pending = deferred()
    const targets = []
    const h = createDetailHarness(t, {
      fetchTaskDetail: async (_id, params) => {
        targets.push(params.student_id)
        return { data: params.student_id === 1 ? taskA : taskB }
      },
      switchStudent: async () => pending.promise
    })
    await h.api.loadData(7)
    h.api.linkedStudentId.value = 2
    const switching = h.api.switchToMessageChild()
    if (exit !== "mismatch") h[exit]()
    pending.resolve({ data: { current_student: { id: exit === "mismatch" ? 3 : 2 } } })
    await switching
    assert.equal(h.getSid(), 1)
    assert.equal(targets.includes(2), false)
    if (exit !== "mismatch") assert.equal(h.toasts.length, 0)
  })
}

test("切孩子仍使旧孩子在途上传失效，不污染新孩子表单", async (t) => {
  t.mock.method(console, "warn", () => {})
  const upload = deferred()
  const { api } = createDetailHarness(t, {
    fetchTaskDetail: async (_id, params) => ({ data: params.student_id === 1 ? taskA : taskB }),
    uploadFile: () => upload.promise
  })

  await api.loadData(7)
  const uploadPromise = api.uploadMedia("child-a.jpg")
  api.linkedStudentId.value = 2
  await api.switchToMessageChild()

  assert.equal(api.currentSid.value, 2)
  assert.equal(api.formMediaId.value, 22)
  upload.resolve({ data: { id: 99 } })
  await uploadPromise

  assert.equal(api.formMediaId.value, 22)
  assert.equal(api.formMediaPreview.value, "https://cdn.example.com/b.jpg")
})

for (const order of ["before-show", "after-show", "after-refresh"]) {
  test("选照片短暂离开后保留同一孩子的编辑与媒体回填 " + order, async t => {
    let picker, calls = 0, uploads = 0
    const refresh = deferred()
    const h = createDetailHarness(t, {
      fetchTaskDetail: async () => ++calls === 2 ? refresh.promise : { data: taskB },
      chooseImage: options => { picker = options },
      uploadFile: async () => { uploads++; return { data: { id: 99 } } }
    })
    await h.api.loadData(7)
    h.api.startEdit()
    h.api.formContent.value = "未保存的修改"
    h.api.chooseMedia()
    await flush()
    if (order === "after-refresh") {
      h.api.onMediaError()
      await flush()
    }
    h.hide()
    const picked = () => picker.success({ tempFilePaths: ["picked.jpg"] })
    if (order === "before-show") picked()
    assert.equal(uploads, 0)
    h.show()
    await flush()
    if (order !== "before-show") picked()
    refresh.resolve({ data: taskA })
    await flush()
    assert.equal(calls, order === "after-refresh" ? 3 : 1)
    assert.equal(uploads, 1)
    assert.equal(h.api.editing.value, true)
    assert.equal(h.api.formContent.value, "未保存的修改")
    assert.equal(h.api.formMediaId.value, 99)
    assert.equal(h.api.formMediaPreview.value, "picked.jpg")
  })
}

for (const exit of ["changeSession", "changeSelection", "unload"]) {
  test("选照片期间查看范围改变，不用旧选择器上传 " + exit, async t => {
    let picker, uploads = 0
    const h = createDetailHarness(t, {
      fetchTaskDetail: async () => ({ data: taskB }),
      chooseImage: options => { picker = options },
      uploadFile: async () => { uploads++; return { data: { id: 99 } } }
    })
    await h.api.loadData(7)
    h.api.chooseMedia()
    await flush()
    h.hide()
    h[exit]()
    picker.success({ tempFilePaths: ["stale.jpg"] })
    await flush()
    assert.equal(uploads, 0)
  })
}

test("上传失败原子恢复上传前媒体快照，不清空已保留照片", async (t) => {
  t.mock.method(console, "warn", () => {})
  const { api } = createDetailHarness(t, {
    fetchTaskDetail: async () => ({ data: taskB }),
    uploadFile: async () => ({ data: {} }),
    chooseImage: (options) => options.success({ tempFilePaths: ["second.jpg"] })
  })

  await api.loadData(7)
  api.formMediaId.value = 99
  api.formMediaPreview.value = "first.jpg"
  api.mediaChanged.value = true
  api.chooseMedia()
  await flush()

  assert.equal(api.formMediaId.value, 99)
  assert.equal(api.formMediaPreview.value, "first.jpg")
  assert.equal(api.mediaChanged.value, true)
  assert.equal(api.uploading.value, false)
  assert.deepEqual(taskRecord.buildVersionedPayload({
    content: api.formContent.value,
    mediaFileId: api.formMediaId.value,
    mediaChanged: api.mediaChanged.value,
    version: api.currentCheckin.value.version
  }), {
    content: "孩子 B 的文字",
    media_file_id: 99,
    version: 1
  })
})

test("原照片替换失败后版本载荷继续保留原媒体", async (t) => {
  t.mock.method(console, "warn", () => {})
  const { api } = createDetailHarness(t, {
    fetchTaskDetail: async () => ({ data: taskB }),
    uploadFile: async () => { throw new Error("upload failed") }
  })

  await api.loadData(7)
  await api.uploadMedia("replacement.jpg")

  assert.equal(api.formMediaId.value, 22)
  assert.equal(api.formMediaPreview.value, "https://cdn.example.com/b.jpg")
  assert.equal(api.mediaChanged.value, false)
  assert.deepEqual(taskRecord.buildVersionedPayload({
    content: api.formContent.value,
    mediaFileId: api.formMediaId.value,
    mediaChanged: api.mediaChanged.value,
    version: api.currentCheckin.value.version
  }), { content: "孩子 B 的文字", version: 1 })
})

test("专属亲子任务重交时原图不可用，必须先替换或明确移除才能提交", async (t) => {
  const writes = []
  const withdrawn = {
    ...taskA,
    current_checkin: { ...taskB.current_checkin, version: 2, withdrawn: true, media_url: "" }
  }
  const { api } = createDetailHarness(t, {
    dedicated: true,
    fetchTaskDetail: async () => ({ data: withdrawn }),
    resubmitCheckin: async (...args) => { writes.push(args) }
  })
  await api.loadData(7)
  assert.equal(api.mode.value, "resubmit")
  api.formContent.value = "仅补充文字"
  await api.handleSubmit()
  assert.deepEqual(writes, [])
  assert.equal(api.canSubmit.value, false)
  assert.equal(api.needsMediaChoice.value, true)
  api.removeMedia()
  assert.equal(api.canSubmit.value, true)
  await api.handleSubmit()
  assert.deepEqual(writes, [[20, { version: 2, content: "仅补充文字", media_file_id: 0 }, 1]])
})

test("专属共同家长重交时可以保留已核实的照片，或替换无法显示的照片", async (t) => {
  for (const available of [true, false]) {
    const writes = []
    const withdrawn = {
      ...taskA,
      current_checkin: { ...taskB.current_checkin, version: 2, withdrawn: true, media_url: available ? taskB.current_checkin.media_url : "" }
    }
    const { api } = createDetailHarness(t, {
      dedicated: true,
      fetchTaskDetail: async () => ({ data: withdrawn }),
      uploadFile: async ({ filePath }) => filePath === "failed.jpg" ? { data: {} } : { data: { id: 99 } },
      resubmitCheckin: async (...args) => { writes.push(args) }
    })
    await api.loadData(7)
    api.formContent.value = "补充说明"
    const expected = { version: 2, content: "补充说明" }
    if (available) {
      assert.equal(api.formMediaPreview.value, taskB.current_checkin.media_url)
    } else {
      await api.uploadMedia("failed.jpg")
      assert.equal(api.needsMediaChoice.value, true)
      assert.equal(api.canSubmit.value, false)
      await api.uploadMedia("new.jpg")
      expected.media_file_id = 99
    }
    assert.equal(api.needsMediaChoice.value, false)
    await api.handleSubmit()
    assert.deepEqual(writes, [[20, expected, 1]])
  }
})
