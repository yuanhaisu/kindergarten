import test from "node:test"
import assert from "node:assert/strict"
import { existsSync, readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { compileScript, parse } from "@vue/compiler-sfc"
import { transformWithEsbuild } from "vite"
import * as vue from "vue"
import * as teacherHome from "../src/utils/teacher-home.mjs"
import * as time from "../src/utils/time.js"
import { createMediaErrorHandler } from "../src/utils/mediaRefresh.js"

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, "..")
const vueBindings = Object.fromEntries(
  Object.entries(vue).filter(([key]) => /^[A-Za-z_$][\w$]*$/.test(key))
)

const flush = () => new Promise((resolve) => setImmediate(resolve))

async function loadSetup(relativeFile, bindings) {
  const filename = join(ROOT, relativeFile)
  const { descriptor } = parse(readFileSync(filename, "utf8"), { filename })
  const compiled = compileScript(descriptor, { id: `notice-test-${relativeFile}` }).content
  const transformed = await transformWithEsbuild(compiled, filename, {
    loader: descriptor.scriptSetup?.lang === "ts" ? "ts" : "js",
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

function installUni(t, overrides = {}) {
  const previous = globalThis.uni
  const previousPages = globalThis.getCurrentPages
  globalThis.getCurrentPages = () => []
  globalThis.uni = {
    setNavigationBarTitle() {},
    showToast() {},
    pageScrollTo() {},
    previewImage() {},
    navigateTo() {},
    navigateBack() {},
    reLaunch() {},
    getStorageSync() { return "" },
    setStorageSync() {},
    removeStorageSync() {},
    stopPullDownRefresh() {},
    ...overrides
  }
  t.after(() => {
    if (previous === undefined) delete globalThis.uni
    else globalThis.uni = previous
    if (previousPages === undefined) delete globalThis.getCurrentPages
    else globalThis.getCurrentPages = previousPages
  })
}

async function createHarness(t, overrides = {}) {
  let mounted
  let loaded
  installUni(t)
  const calls = { preview: [], create: [], update: [] }
  const bindings = {
    teacherSession:null,
    ...vueBindings,
    StateBlock: { render() { return null } },
    onLoad(handler) { loaded = handler },
    onMounted(handler) { mounted = handler },
    onUnload() {},
    createTeacherNotice: async (payload) => {
      calls.create.push(payload)
      return { data: { id: 301 } }
    },
    updateTeacherNotice: async (id, payload) => {
      calls.update.push({ id, payload })
      return { data: { id } }
    },
    previewTeacherNotice: async (payload) => {
      calls.preview.push(payload)
      return { data: { recipient_count: 1, class_count: 2, class_names: ["小一班", "小二班"] } }
    },
    fetchTeacherNotice: async () => ({ data: {} }),
    fetchTeacherNoticeTemplates: async () => ({ data: { list: [] } }),
    uploadNoticeAttachment: async () => ({ data: {} }),
    requestWithAuth: async () => ({ data: { list: [
      { class_id: 1, class_name: "小一班", parent_count: 1 },
      { class_id: 2, class_name: "小二班", parent_count: 1 }
    ] } }),
    NOTICE_CATEGORIES: [{ key: "homework", label: "作业" }, { key: "activity", label: "活动" }],
    noticeCategoryLabel: (key) => key === "activity" ? "活动" : "作业",
    createMediaErrorHandler: () => () => {},
    ...overrides
  }
  const api = await loadSetup("src/pages/notice/create.vue", bindings)
  return { api, calls, mount: () => mounted?.(), load: (options) => loaded?.(options) }
}

test("03 必填检查与确认发布分离，失败重试必须重新预览", async (t) => {
  let rejectPublish
  let writes = 0
  const { api, calls, mount } = await createHarness(t, {
    createTeacherNotice: () => new Promise((resolve, reject) => { writes++; rejectPublish = reject })
  })
  await mount()
  assert.equal(api.publishLabel.value, "发布前检查")
  await api.onPublishClick()
  assert.equal(api.showContentError.value, true)
  assert.equal(calls.preview.length, 0)
  api.form.value.title = "测试"
  assert.match(api.dockSummary.value, /填写正文.*预览/)
  assert.equal(api.canSaveDraft.value, true)
  api.form.value.content = "模拟通知"
  api.form.value.class_ids = [1]
  assert.match(api.dockSummary.value, /预览.*确认/)
  await api.onPublishClick()
  const pending = api.confirmPreviewPublish()
  await api.confirmPreviewPublish()
  api.onSaveDraft()
  assert.equal(writes, 1)
  assert.equal(api.submitting.value, true)
  rejectPublish(new Error("模拟失败"))
  await pending
  assert.match(api.dockSummary.value, /发布失败/)
  assert.equal(api.publishLabel.value, "重新预览")
  await api.onPublishClick()
  assert.equal(calls.preview.length, 2)
  assert.equal(api.showPreview.value, true)
  assert.equal(writes, 1)
})

test("03 普通和定时预览都说明审核条件，不承诺提前送达", async (t) => {
  const { api, mount } = await createHarness(t)
  await mount()
  assert.equal(api.scheduleLabel.value, "未开启")
  assert.match(api.dockSummary.value, /发布需填写标题和正文，存草稿只需填一项/)
  api.form.value.title = "班级通知"
  api.form.value.content = "请查看活动安排"
  api.form.value.class_ids = [1]
  assert.match(api.dockSummary.value, /预览并确认后提交$/)
  assert.match(api.previewDesc.value, /审核通过后家长才能看到/)
  api.form.value.scheduled_enabled = true
  api.form.value.scheduled_at = "2026-12-18 08:00"
  assert.match(api.previewDesc.value, /2026-12-18 08:00.*审核通过后发送/)
})

test("03 默认无需家长确认，预览使用服务端去重人数且不直接发布", async (t) => {
  const { api, calls, mount } = await createHarness(t)
  await mount()
  assert.equal(api.form.value.need_confirm, false)

  api.form.value.title = "秋季运动会"
  api.form.value.content = "请家长按安排到场。"
  api.form.value.class_ids = [1, 2]
  await api.onPublishClick()
  await flush()

  assert.equal(calls.preview.length, 1)
  assert.equal(calls.create.length, 0)
  assert.equal(calls.preview[0].need_confirm, false)
  assert.equal(api.previewData.value.recipient_count, 1)
  assert.equal(api.showPreview.value, true)

  await api.confirmPreviewPublish()
  assert.equal(calls.create.length, 1)
  assert.equal(calls.create[0].need_confirm, false)
  await new Promise((resolve) => setTimeout(resolve, 650))
})

test("03a 预览返回后保留正文、班级和确认设置，不写入通知", async (t) => {
  const { api, calls, mount } = await createHarness(t)
  await mount()
  Object.assign(api.form.value, { title: "读书日", content: "请带一本书。", class_ids: [1, 2], need_confirm: true })
  await api.onPublishClick()
  assert.equal(api.showPreview.value, true)
  api.closePreview()
  assert.equal(api.showPreview.value, false)
  assert.equal(api.form.value.title, "读书日")
  assert.equal(api.form.value.content, "请带一本书。")
  assert.deepEqual(api.form.value.class_ids, [1, 2])
  assert.equal(api.form.value.need_confirm, true)
  assert.equal(calls.create.length + calls.update.length, 0)
})

test("03b 模板加载失败可重试，取消保留原稿，套用保留接收设置", async (t) => {
  let failed = true
  const template = { id: 9, title: "春游", content: "请带水杯", category: "activity" }
  const { api, calls } = await createHarness(t, {
    fetchTeacherNoticeTemplates: async () => {
      if (failed) throw new Error("offline")
      return { data: { list: [template] } }
    }
  })
  Object.assign(api.form.value, { title: "原稿", class_ids: [1], need_confirm: true, scheduled_enabled: true })
  api.openTemplateSheet()
  await api.loadTemplates()
  assert.ok(api.templatesError.value)
  failed = false
  await api.loadTemplates()
  assert.equal(api.templatesError.value, "")
  api.closeTemplateSheet()
  assert.equal(api.form.value.title, "原稿")
  api.openTemplateSheet()
  api.useTemplate(api.templates.value[0])
  assert.equal(api.showTemplateSheet.value, false)
  assert.equal(api.form.value.title, template.title)
  assert.equal(api.form.value.content, template.content)
  assert.equal(api.form.value.category, template.category)
  assert.deepEqual(api.form.value.class_ids, [1])
  assert.equal(api.form.value.need_confirm, true)
  assert.equal(api.form.value.scheduled_enabled, true)
  assert.equal(calls.create.length + calls.update.length, 0)
})

test("03 编辑历史通知时缺失 need_confirm 回退为关闭", async (t) => {
  const { api, mount, load } = await createHarness(t, {
    fetchTeacherNotice: async () => ({ data: {
      id: 9,
      status: 0,
      title: "旧草稿",
      content: "正文",
      class_names: ["小一班"],
      attachments: []
    } })
  })
  load({ id: "9" })
  await mount()
  await flush()
  assert.equal(api.form.value.need_confirm, false)
})

async function receiptHarness(t, overrides = {}) {
  let loaded
  let shareHandler
  installUni(t)
  const calls = { receipts: [], remind: [], lists: [], nav: [], back: [] }
  installUni(t, {
    navigateTo(url) { calls.nav.push(url) },
    navigateBack() { calls.back.push("back") }
  })
  const bindings = {
    ...vueBindings,
    onLoad(handler) { loaded = handler },
    onShow() {},
    onPullDownRefresh() {},
    onReachBottom() {},
    teacherSession:null,
    resolveTeacherPreview:null,
    onShareAppMessage(handler) { shareHandler = handler },
    StateBlock: { render() { return null } },
    fetchTeacherNotices: async (params) => {
      calls.lists.push(params)
      return { data: { list: [], total: 0 } }
    },
    fetchTeacherNotice: async () => ({ data: {
      id: 202,
      title: "秋季运动会通知",
      content: "正文",
      status: 2,
      need_confirm: true,
      class_names: ["小一班"],
      read_stats: { read_count: 1, unread_count: 1, confirmed_count: 0, unconfirmed_count: 1, total_count: 2, read_rate: "50%" },
      attachments: []
    } }),
    fetchTeacherNoticeReadStatus: async (id, params) => {
      calls.receipts.push({ id, params })
      return { data: {
        list: params.q ? [] : [{ user_id: 10, parent_name: "乐乐妈妈", student_name: "乐乐", relation: "mother", is_read: false }],
        total: params.q ? 0 : 1,
        page: params.page,
        page_size: params.page_size,
        read_count: 1,
        unread_count: 1,
        confirmed_count: 0,
        unconfirmed_count: 1,
        total_count: 2
      } }
    },
    remindTeacherNotice: async (id) => {
      calls.remind.push(id)
      return { data: { reminded_count: 1, skipped_count: 0, unread_count: 1, message: "已向1位未读家长发送提醒" } }
    },
    relationLabel: (value) => value === "mother" ? "妈妈" : value,
    NOTICE_CATEGORIES: [{ key: "homework", label: "作业" }, { key: "activity", label: "活动" }],
    noticeCategoryLabel: (key) => key === "activity" ? "活动" : "作业",
    RECEIPT_PAGE_SIZE: 20,
    lastLoadedReceiptPage: (count) => Math.max(1, Math.ceil(count / 20)),
    receiptRowState: (_tab, _needConfirm, row, format) => ({
      label: row.is_read ? "已读" : "未读",
      tone: row.is_read ? "read" : "unread",
      time: row.read_at ? format(row.read_at) : "尚未打开"
    }),
    ...overrides
  }
  const api = await loadSetup("src/pages/notice/index.vue", bindings)
  return { api, calls, load: (options) => loaded?.(options), share: () => shareHandler?.() }
}

test("08a 第二页详情返回后按原状态与类型重载第一页，同步已读人数和全量概览", async (t) => {
  let updated = false
  const { api, load } = await receiptHarness(t, {
    fetchTeacherNotices: async ({ status, category, page }) => ({ data: {
      list: [{ id: 200 + page, status, category, read_count: updated ? 1 : 0, total_count: 2 }],
      total: 2,
      stats: { avg_read_rate: updated ? "43%" : "36%" }
    } })
  })
  await load()
  api.changeStatus("2")
  await flush()
  api.changeCategory("homework")
  await flush()
  api.loadMore()
  await flush()
  assert.equal(api.notices.value[1].id, 202)
  assert.equal(api.avgReadRate.value, 36)
  updated = true
  await api.openDetail(api.notices.value[1])
  assert.equal(api.detailStats.value.read, 1)
  api.closeDetail()
  await flush()
  assert.deepEqual(api.notices.value.map(item => item.id), [201])
  assert.equal(api.notices.value[0].category, "homework")
  assert.equal(api.notices.value[0].read_count, 1)
  assert.equal(api.notices.value[0].status, 2)
  assert.equal(api.avgReadRate.value, 43)
  api.loadMore()
  await flush()
  assert.equal(api.notices.value[1].read_count, 1)
})

test("08a 返回等待和失败时不展示过期统计，重试可恢复", async (t) => {
  let attempts = 0
  const { api, load } = await receiptHarness(t, {
    fetchTeacherNotices: async () => {
      if (++attempts === 2) throw new Error("网络中断")
      return { data: {
        list: [{ id: 202, read_count: attempts === 1 ? 0 : 1 }],
        stats: { avg_read_rate: attempts === 1 ? "36%" : "43%" }
      } }
    }
  })
  await load()
  await api.openDetail(api.notices.value[0])
  // 模拟列表接口短暂中断
  api.closeDetail()
  assert.equal(api.notices.value.length, 0)
  assert.equal(api.showListOverview.value, false)
  await flush()
  assert.equal(api.loadError.value, "网络中断")
  assert.equal(api.showListOverview.value, false)
  await api.loadNotices(true)
  assert.equal(api.notices.value[0].read_count, 1)
  assert.equal(api.avgReadRate.value, 43)
  assert.equal(api.showListOverview.value, true)
})

test("08a 返回后的新结果不会被先发后到的列表请求覆盖", async (t) => {
  let finishOld
  const { api, load } = await receiptHarness(t, {
    fetchTeacherNotices: async () => {
      if (!finishOld) return new Promise(resolve => { finishOld = resolve })
      return { data: { list: [{ id: 202, read_count: 1 }], stats: { avg_read_rate: 43 } } }
    }
  })
  const pending = load()
  await api.openDetail({ id: 202 })
  api.closeDetail()
  await flush()
  finishOld({ data: { list: [{ id: 202, read_count: 0 }], stats: { avg_read_rate: 36 } } })
  await pending
  assert.equal(api.notices.value[0].read_count, 1)
  assert.equal(api.avgReadRate.value, 43)
})

test("08a 详情请求失败时隐藏旧摘要，重试加载原通知", async (t) => {
  const ids = []
  const { api } = await receiptHarness(t, {
    fetchTeacherNotice: async id => {
      ids.push(id)
      if (ids.length === 1) throw new Error("网络超时")
      return { data: { id, title: "最新通知" } }
    }
  })
  await api.openDetail({ id: 202, title: "旧摘要" })
  assert.equal(api.detailError.value, "网络超时")
  const source = readFileSync(join(ROOT, "src/pages/notice/index.vue"), "utf8")
  assert.match(source, /v-if="!detailError && !detailLoading" class="sheet-head"/)
  assert.match(source, /通知没有加载出来/)
  assert.match(source, /aria-label="重试加载通知" @click="reloadDetail"/)
  await api.reloadDetail()
  assert.deepEqual(ids, [202, 202])
  assert.equal(api.detailError.value, "")
  assert.equal(api.detail.value.title, "最新通知")
  assert.equal(api.detailLoading.value, false)
})

test("08a 专属通知关闭后旧详情不能把作者权限和附件带到下一条", async (t) => {
  const authored = { id: 204, title: "我的定时通知", status: 1 }
  const peer = { id: 205, title: "同班老师的定时通知", status: 1 }
  let resolveAuthored
  const { api, calls, load } = await receiptHarness(t, {
    teacherSession: { version: 1 },
    fetchTeacherNotices: async () => ({ data: { list: [authored, peer] } }),
    fetchTeacherNotice: async id => {
      if (id === authored.id) return new Promise(resolve => { resolveAuthored = resolve })
      return { data: { ...peer, content: "同班安排", can_edit: false, creator: { nickname: "同班老师" } } }
    }
  })
  await load()
  const pending = api.openDetail(api.notices.value[0])
  api.closeDetail()
  await flush()
  await api.openDetail(api.notices.value[1])
  resolveAuthored({ data: {
    ...authored, content: "原通知正文", can_edit: true, creator: { nickname: "当前老师" },
    attachments: [{ id: 42, file_name: "原通知附件.jpg" }]
  } })
  await pending

  const visible = {
    title: api.detail.value.title,
    content: api.detail.value.content,
    creator: api.detailCreatorName.value,
    attachments: api.detailAttachments.value.map(file => file.file_name),
    canEdit: api.canEditNotice.value
  }
  if (visible.canEdit) api.editNotice()
  assert.deepEqual({ visible, nav: calls.nav }, {
    visible: { title: peer.title, content: "同班安排", creator: "同班老师", attachments: [], canEdit: false },
    nav: []
  })
})

test("08a 专属通知同一条重新打开后旧重试失败不能结束本次加载", async (t) => {
  const notice = { id: 204, title: "定时通知", status: 1 }
  let reads = 0
  let failRetry, finishReopened
  const { api, calls, load } = await receiptHarness(t, {
    teacherSession: { version: 1 },
    fetchTeacherNotices: async () => ({ data: { list: [notice] } }),
    fetchTeacherNotice: async () => {
      if (++reads === 1) throw new Error("第一次加载失败")
      if (reads === 2) return new Promise((_, reject) => { failRetry = reject })
      return new Promise(resolve => { finishReopened = resolve })
    }
  })
  await load()
  await api.openDetail(api.notices.value[0])
  assert.equal(api.detailError.value, "第一次加载失败")
  assert.equal(api.canEditNotice.value, false)
  const retry = api.reloadDetail()
  api.closeDetail()
  await flush()
  const reopened = api.openDetail(api.notices.value[0])
  failRetry(new Error("旧重试失败"))
  await retry

  assert.deepEqual({
    loading: api.detailLoading.value, error: api.detailError.value, canEdit: api.canEditNotice.value
  }, { loading: true, error: "", canEdit: false })

  finishReopened({ data: { ...notice, title: "本次通知", can_edit: true } })
  await reopened
  assert.equal(api.detail.value.title, "本次通知")
  assert.equal(api.detailLoading.value, false)
  assert.equal(api.detailError.value, "")
  assert.equal(api.canEditNotice.value, true)
  api.editNotice()
  assert.deepEqual(calls.nav, [{ url: "/pages/notice/create?id=204" }])
})

test("08a 专属通知收到其他详情或缺少编号时只能重试原通知", async (t) => {
  const row = { id: 205, title: "定时通知", status: 1, can_edit: true }
  let reads = 0
  const { api, calls, load } = await receiptHarness(t, {
    teacherSession: { version: 1 },
    fetchTeacherNotices: async () => ({ data: { list: [row] } }),
    fetchTeacherNotice: async id => {
      if (id !== row.id) throw new Error("模拟接口找不到对应通知")
      if (++reads <= 2) return { data: {
        ...(reads === 1 ? { id: 204 } : {}), title: "其他通知", status: 1, can_edit: true,
        attachments: [{ id: 42, file_name: "其他通知附件.jpg" }]
      } }
      return { data: { ...row, title: "本条通知", can_edit: true } }
    }
  })
  await load()
  await api.openDetail(api.notices.value[0])
  for (let attempt = 0; attempt < 2; attempt++) {
    if (api.canEditNotice.value) api.editNotice()
    assert.deepEqual({
      loading: api.detailLoading.value, hasError: Boolean(api.detailError.value),
      canEdit: api.canEditNotice.value, attachments: api.detailAttachments.value, nav: calls.nav
    }, { loading: false, hasError: true, canEdit: false, attachments: [], nav: [] })
    await api.reloadDetail()
  }

  assert.equal(api.detailError.value, "")
  assert.equal(api.detail.value.title, "本条通知")
  assert.equal(api.canEditNotice.value, true)
  api.editNotice()
  assert.deepEqual(calls.nav, [{ url: "/pages/notice/create?id=205" }])
})

test("08a 专属通知加载期间会话变化后旧成功不能恢复正文和编辑", async (t) => {
  const row = { id: 204, title: "定时通知摘要", status: 1 }
  const session = { version: 1 }
  let finish
  const { api, calls, load } = await receiptHarness(t, {
    teacherSession: session,
    fetchTeacherNotices: async () => ({ data: { list: [row] } }),
    fetchTeacherNotice: async () => new Promise(resolve => { finish = resolve })
  })
  await load()
  const pending = api.openDetail(api.notices.value[0])
  session.version++
  finish({ data: {
    ...row, title: "旧会话的标题", content: "旧会话的正文", can_edit: true,
    attachments: [{ id: 42, file_name: "旧会话的附件.jpg" }]
  } })
  await pending

  const visible = {
    title: api.detail.value.title, content: api.detail.value.content,
    attachments: api.detailAttachments.value, canEdit: api.canEditNotice.value
  }
  if (visible.canEdit) api.editNotice()
  assert.deepEqual({ visible, nav: calls.nav }, {
    visible: { title: row.title, content: undefined, attachments: [], canEdit: false }, nav: []
  })
})

test("班级最新通知进入详情，不自动展开回执", async t => {
  const { api, calls, load } = await receiptHarness(t)
  load({ id: "202", view: "detail" })
  await flush()
  await flush()
  assert.equal(api.detail.value.id, 202)
  assert.equal(api.receiptVisible.value, false)
  assert.equal(calls.receipts.length, 0)
})

for (const [label, teacherSession] of [["共享", null], ["专属", { version: 1 }]]) {
  test(`08 ${label}工作台深链直接打开指定通知的未读回执`, async (t) => {
    const { api, calls, load } = await receiptHarness(t, { teacherSession })
    await load({ id: "202", tab: "unread", from: "02" })
    await flush()

    assert.equal(api.detail.value.id, 202)
    assert.equal(api.receiptVisible.value, true)
    assert.equal(api.receiptActiveTab.value, "unread")
    assert.equal(calls.receipts.at(-1).id, 202)
    assert.equal(calls.receipts.at(-1).params.status, "unread")
  })
}

test("08a 专属通知关闭深链再打开同一条时旧深链不能展开回执", async (t) => {
  const row = { id: 202, title: "已发布通知", status: 2 }
  let finishDeepLink
  const { api, calls, load } = await receiptHarness(t, {
    teacherSession: { version: 1 },
    fetchTeacherNotices: async () => ({ data: { list: [row] } }),
    fetchTeacherNotice: async () => {
      if (!finishDeepLink) return new Promise(resolve => { finishDeepLink = resolve })
      return { data: { ...row, content: "本次正文", read_stats: { total_count: 2 } } }
    }
  })
  const pending = load({ id: "202", tab: "unread", from: "02" })
  await flush()
  assert.equal(api.detailVisible.value, true)
  assert.equal(api.detailLoading.value, true)
  api.closeDetail()
  await flush()
  await api.openDetail(api.notices.value[0])
  finishDeepLink({ data: { ...row, content: "旧正文", read_stats: { total_count: 2 } } })
  await pending

  assert.equal(api.detail.value.content, "本次正文")
  assert.equal(api.receiptVisible.value, false)
  assert.deepEqual(calls.receipts, [])
})

for (const [label, status] of [["草稿", 0], ["定时", 1]]) {
  test(`08b ${label}深链无回执 CTA 回详情、页头返回回 02，且不请求目标家长名单`, async (t) => {
    const { api, calls, load } = await receiptHarness(t, {
      fetchTeacherNotice: async () => ({ data: {
        id: 204,
        title: "下周食谱",
        content: "正文",
        status,
        need_confirm: true,
        class_names: ["小一班"],
        read_stats: { read_count: 1, unread_count: 1, confirmed_count: 0, unconfirmed_count: 1, total_count: 2, read_rate: "50%" },
        attachments: []
      } })
    })
    load({ id: "204", tab: "unread", from: "02" })
    await flush()
    await flush()

    assert.equal(api.receiptVisible.value, true)
    assert.equal(api.receiptUnavailable.value, true)
    assert.equal(calls.receipts.length, 0, "草稿/定时不得把目标家长名单当回执展示")

    api.closeReceipts()
    assert.equal(api.receiptVisible.value, false)
    assert.equal(api.detailVisible.value, true, "无回执 CTA 必须留在通知详情")
    assert.deepEqual(calls.back, [], "无回执 CTA 只关闭 overlay，保留通知详情")

    api.openReceipts("unread")
    api.handleReceiptBack()
    assert.equal(api.receiptVisible.value, false)
    assert.deepEqual(calls.back, ["back"], "页头返回仍按 from=02 回到工作台")

    const source = readFileSync(join(ROOT, "src/pages/notice/index.vue"), "utf8")
    assert.match(source, /class="receipt-back" @click="handleReceiptBack"/)
    assert.match(source, /@click="closeReceipts"\s*>\s*<text>返回通知详情<\/text>/)
  })
}

test("08 概览使用服务端完整通知集，撤回通知不进入平均已读", async (t) => {
  const { api, load } = await receiptHarness(t, {
    fetchTeacherNotices: async () => ({ data: {
      list: [{ id: 206, status: 3, read_rate: "100%", read_count: 1, total_count: 1 }],
      total: 1,
      stats: { total_count: 6, published_count: 3, avg_read_rate: "56%" }
    } })
  })
  load()
  await flush()

  assert.equal(api.overviewTotal.value, 6)
  assert.equal(api.overviewPublished.value, 3)
  assert.equal(api.avgReadRate.value, 56)
})

test("08 筛选加载失败后隐藏概览与筛选，不保留旧结果", async (t) => {
  let requestCount = 0
  const { api, load } = await receiptHarness(t, {
    fetchTeacherNotices: async () => {
      requestCount += 1
      if (requestCount > 1) throw new Error("筛选失败")
      return { data: {
        list: [{ id: 202, status: 2, title: "旧结果" }],
        total: 1,
        stats: { total_count: 6, published_count: 3, avg_read_rate: "56%" }
      } }
    }
  })
  load()
  await flush()
  assert.equal(api.showListOverview.value, true)
  assert.equal(api.showListFilters.value, true)

  api.changeStatus("2")
  await flush()
  await flush()

  assert.equal(api.loadError.value, "筛选失败")
  assert.equal(api.notices.value.length, 0)
  assert.equal(api.showListOverview.value, false)
  assert.equal(api.showListFilters.value, false)
})

test("08 筛选空态列表头显示当前条数与完整总数", async (t) => {
  const { api, load } = await receiptHarness(t, {
    fetchTeacherNotices: async (params) => ({ data: {
      list: params.category === "homework" ? [] : [{ id: 202, status: 2, title: "秋季运动会通知" }],
      total: params.category === "homework" ? 0 : 1,
      stats: { total_count: 6, published_count: 3, avg_read_rate: "56%" }
    } })
  })
  load()
  await flush()

  api.changeCategory("homework")
  await flush()
  await flush()

  assert.equal(api.listCountText.value, "0 条 / 共 6 条")
})

test("08 全量空态说明与发通知按钮恢复新建行为", async (t) => {
  const { api, calls, load } = await receiptHarness(t)
  load()
  await flush()

  assert.deepEqual(api.listEmptyCopy.value, {
    title: "还没有通知",
    description: "发一条通知，家长在小程序里就能查看。",
    actionText: "发通知"
  })
  api.handleListEmptyAction()
  assert.deepEqual(calls.nav, [{ url: "/pages/notice/create" }])
  const source = readFileSync(join(ROOT, "src/pages/notice/index.vue"), "utf8")
  assert.match(source, /class="list-empty-action" @click="handleListEmptyAction"/)
})

test("08 筛选空态清除状态与类型筛选并恢复完整列表", async (t) => {
  const { api, calls, load } = await receiptHarness(t, {
    fetchTeacherNotices: async (params) => {
      calls.lists.push(params)
      const filtered = params.status === 2 || params.category === "homework"
      return { data: {
        list: filtered ? [] : [{ id: 202, status: 2, title: "秋季运动会通知" }],
        total: filtered ? 0 : 1,
        stats: { total_count: 6, published_count: 3, avg_read_rate: "56%" }
      } }
    }
  })
  load()
  await flush()

  api.activeStatus.value = "2"
  api.activeCategory.value = "homework"
  await api.loadNotices(true)
  assert.equal(api.listCountText.value, "0 条 / 共 6 条")
  assert.deepEqual(api.listEmptyCopy.value, {
    title: "没有符合条件的通知",
    description: "换个状态或类型，或者清除筛选看全部。",
    actionText: "清除筛选"
  })

  api.handleListEmptyAction()
  await flush()
  assert.equal(api.activeStatus.value, "all")
  assert.equal(api.activeCategory.value, "all")
  assert.deepEqual(calls.lists.at(-1), { page: 1, page_size: 20 })
  assert.equal(api.notices.value[0].id, 202)
})

test("08a 详情按契约展示作者昵称与头像", async (t) => {
  const { api, load } = await receiptHarness(t, {
    fetchTeacherNotice: async () => ({ data: {
      id: 202,
      title: "秋季运动会通知",
      content: "正文",
      status: 2,
      need_confirm: true,
      class_names: ["小一班"],
      creator: { id: 1, nickname: "王老师", avatar: "https://example.com/avatar.png" },
      read_stats: { read_count: 1, unread_count: 1, confirmed_count: 0, unconfirmed_count: 1, total_count: 2, read_rate: "50%" },
      attachments: []
    } })
  })
  load()
  await flush()
  await api.openDetail({ id: 202 })

  assert.equal(api.detailCreatorName.value, "王老师")
  assert.equal(api.detailCreatorAvatar.value, "https://example.com/avatar.png")
})

test("08a 分享阻塞预览补齐封面与发布时间", async (t) => {
  const { api, load } = await receiptHarness(t, {
    fetchTeacherNotice: async () => ({ data: {
      id: 202,
      title: "秋季运动会通知",
      content: "正文",
      status: 2,
      need_confirm: true,
      class_names: ["小一班"],
      published_at: "2026-11-18T09:00:00",
      read_stats: { read_count: 1, unread_count: 1, confirmed_count: 0, unconfirmed_count: 1, total_count: 2, read_rate: "50%" },
      attachments: [{
        id: 1,
        file_url: "https://example.com/notice-cover.jpg",
        file_type: "image",
        file_name: "运动会流程.jpg"
      }]
    } })
  })
  load()
  await flush()
  await api.openDetail({ id: 202 })
  api.openShare()

  assert.equal(api.shareCover.value, "https://example.com/notice-cover.jpg")
  assert.equal(api.sharePublishedAt.value, "11月18日 09:00 发布")
  const source = readFileSync(join(ROOT, "src/pages/notice/index.vue"), "utf8")
  assert.match(source, /class="share-cover"/)
  assert.match(source, /\{\{ sharePublishedAt \}\}/)
})

test("08a 多班分享预览只说明阻塞，不暗示可分别转发", async (t) => {
  const { api, load } = await receiptHarness(t, {
    fetchTeacherNotice: async () => ({ data: {
      id: 202,
      title: "秋季运动会通知",
      content: "正文",
      status: 2,
      need_confirm: true,
      class_names: ["小一班", "小二班"],
      published_at: "2026-11-18T09:00:00",
      read_stats: { read_count: 1, unread_count: 1, confirmed_count: 0, unconfirmed_count: 1, total_count: 2, read_rate: "50%" },
      attachments: []
    } })
  })
  load()
  await flush()
  await api.openDetail({ id: 202 })
  api.openShare()

  assert.equal(api.shareBlockedCopy.value, "本通知覆盖 2 个班级。跨小程序分享尚未接入，暂不能分享到家长端。")
  assert.doesNotMatch(api.shareBlockedCopy.value, /转发|分别/)
  const source = readFileSync(join(ROOT, "src/pages/notice/index.vue"), "utf8")
  assert.doesNotMatch(source, /请分别转发到对应班级群/)
})

test("08b 搜索把 q 发给服务端，搜索空态可清除并恢复", async (t) => {
  const { api, calls, load } = await receiptHarness(t)
  load()
  await flush()
  await api.openDetail({ id: 202 })
  api.openReceipts("unread")
  await flush()

  api.receiptKeyword.value = "乐乐"
  api.searchReceipts()
  await flush()
  assert.equal(calls.receipts.at(-1).params.q, "乐乐")
  assert.equal(api.receiptList.value.length, 0)
  assert.equal(api.receiptEmpty.value.title, "没有找到匹配的家长")

  api.clearReceiptSearch()
  await flush()
  assert.equal(calls.receipts.at(-1).params.q, undefined)
  assert.equal(api.receiptList.value.length, 1)
})

test("08b 搜索失败恢复上次成功关键词，不把旧名单标成新搜索结果", async (t) => {
  const { api, load } = await receiptHarness(t, {
    fetchTeacherNoticeReadStatus: async (_id, params) => {
      if (params.q === "missing") throw new Error("搜索失败")
      return { data: {
        list: [{ user_id: 10, parent_name: "乐乐妈妈", student_name: "乐乐", relation: "mother", is_read: false }],
        total: 1,
        read_count: 1,
        unread_count: 1,
        confirmed_count: 0,
        unconfirmed_count: 1,
        total_count: 2
      } }
    }
  })
  load()
  await flush()
  await api.openDetail({ id: 202 })
  api.openReceipts("unread")
  await flush()
  assert.equal(api.receiptList.value.length, 1)

  api.receiptKeyword.value = "missing"
  api.searchReceipts()
  await flush()

  assert.equal(api.receiptKeyword.value, "")
  assert.equal(api.receiptList.value.length, 1)
  assert.equal(api.receiptList.value[0].parent_name, "乐乐妈妈")
})

test("08b 名单标题跟随当前回执分组，返回仍保留详情", async (t) => {
  const { api, load } = await receiptHarness(t)
  load()
  await flush()
  await api.openDetail({ id: 202 })
  api.openReceipts("unread")
  await flush()
  for (const [key, label] of [["unread", "未读"], ["unconfirmed", "待确认"], ["confirmed", "已确认"], ["read", "已读"]]) {
    api.changeReceiptTab(key)
    await flush()
    assert.equal(api.receiptGroupLabel.value, label + "家长")
  }
  api.handleReceiptBack()
  assert.equal(api.receiptVisible.value, false)
  assert.equal(api.detailVisible.value, true)
  api.closeDetail()
  assert.equal(api.detailVisible.value, false)
})

test("08b 只提醒未读，待确认仅分享；跨小程序分享明确阻塞", async (t) => {
  const { api, calls, load } = await receiptHarness(t)
  load()
  await flush()
  await api.openDetail({ id: 202 })
  api.openReceipts("unread")
  await flush()

  assert.equal(api.showReceiptRemind.value, true)
  assert.equal(api.showReceiptShare.value, true)
  assert.equal(api.shareReturnLabel.value, "返回回执，使用站内提醒")
  api.openShare()
  api.closeShare()
  assert.equal(api.receiptVisible.value, true)
  assert.deepEqual(calls.remind, [])
  await api.remindUnread()
  assert.deepEqual(calls.remind, [202])
  assert.equal(api.remindResult.value.reminded_count, 1)
  assert.equal(api.showReceiptRemind.value, false)
  assert.equal(api.shareReturnLabel.value, "返回回执")

  api.changeReceiptTab("unconfirmed")
  await flush()
  assert.equal(api.showReceiptRemind.value, false)
  assert.equal(api.showReceiptShare.value, true)

  api.openShare()
  assert.equal(api.shareVisible.value, true)
})

test("08b 待确认动作说明与证据一致，只说明站内提醒缺失和分享阻塞", async (t) => {
  const { api, load } = await receiptHarness(t)
  load()
  await flush()
  await api.openDetail({ id: 202 })
  api.openReceipts("unread")
  await flush()

  api.changeReceiptTab("unconfirmed")
  await flush()

  const expected = "已读未确认的家长没有站内提醒；跨小程序分享尚未接入，暂不能分享到家长端。"
  assert.equal(api.receiptUnconfirmedNote.value, expected)
  assert.doesNotMatch(api.receiptUnconfirmedNote.value, /请通过班级群提醒打开通知/)
  const evidence = JSON.parse(readFileSync(
    join(ROOT, "../docs/product/evidence/teacher-08b-notice-receipts/unconfirmed.json"),
    "utf8"
  ))
  assert.ok(evidence.bodyText.includes(expected), "生产文案必须与既有待确认证据一致")

  const source = readFileSync(join(ROOT, "src/pages/notice/index.vue"), "utf8")
  assert.doesNotMatch(source, /已读未确认的家长请通过班级群提醒打开通知/)
  assert.match(source, /class="receipt-action-note">\s*\{\{ receiptUnconfirmedNote \}\}/)
})

test("08b 提醒成功后保留「已提醒」按钮与结果", async (t) => {
  const { api, load } = await receiptHarness(t)
  load()
  await flush()
  await api.openDetail({ id: 202 })
  api.openReceipts("unread")
  await flush()

  await api.remindUnread()

  assert.equal(api.remindResult.value.message, "已向1位未读家长发送提醒")
  assert.equal(api.showReceiptRemindButton.value, true)
  assert.equal(api.receiptRemindLabel.value, "已提醒")
  assert.equal(api.showReceiptRemind.value, false, "成功后不能再次触发提醒")
})

test("08b 提醒请求进行中按钮保持可见、禁用且不能重复提交", async (t) => {
  let resolveRemind
  const { api, calls, load } = await receiptHarness(t, {
    remindTeacherNotice: (id) => {
      calls.remind.push(id)
      return new Promise((resolve) => { resolveRemind = resolve })
    }
  })
  load()
  await flush()
  await api.openDetail({ id: 202 })
  api.openReceipts("unread")
  await flush()

  const pending = api.remindUnread()
  await flush()
  assert.equal(api.remindLoading.value, true)
  assert.equal(api.showReceiptRemindButton.value, true, "请求进行中不能隐藏按钮")
  assert.equal(api.receiptRemindLabel.value, "提醒中...")

  await api.remindUnread()
  assert.equal(calls.remind.length, 1, "进行中不能重复提交")

  resolveRemind({ data: { reminded_count: 1, message: "已向1位未读家长发送提醒" } })
  await pending
  await flush()
  assert.equal(api.remindLoading.value, false)
  assert.equal(api.showReceiptRemindButton.value, true)
  assert.equal(api.receiptRemindLabel.value, "已提醒")
})

test("08b 切 tab 清除提醒结果与错误，已确认/已读不显示动作条", async (t) => {
  for (const tab of ["confirmed", "read"]) {
    const { api, load } = await receiptHarness(t, {
      remindTeacherNotice: async () => { throw new Error("提醒失败") }
    })
    load()
    await flush()
    await api.openDetail({ id: 202 })
    api.openReceipts("unread")
    await flush()

    await api.remindUnread()
    assert.equal(api.remindError.value, "提醒失败")
    assert.equal(api.receiptRemindLabel.value, "重试站内提醒")
    assert.equal(api.showReceiptRemind.value, true)
    api.changeReceiptTab(tab)
    await flush()

    assert.equal(api.remindResult.value, null)
    assert.equal(api.remindError.value, "")
    assert.equal(api.showReceiptActions.value, false, `${tab} 页不能残留提醒动作条`)
  }
})

test("08b 提醒请求返回前切 tab，迟到结果不能落到已确认/已读页", async (t) => {
  let resolveRemind
  const { api, load } = await receiptHarness(t, {
    remindTeacherNotice: () => new Promise((resolve) => { resolveRemind = resolve })
  })
  load()
  await flush()
  await api.openDetail({ id: 202 })
  api.openReceipts("unread")
  await flush()

  const pending = api.remindUnread()
  api.changeReceiptTab("confirmed")
  resolveRemind({ data: { reminded_count: 1, message: "已向1位未读家长发送提醒" } })
  await pending
  await flush()

  assert.equal(api.remindResult.value, null)
  assert.equal(api.remindError.value, "")
  assert.equal(api.showReceiptActions.value, false)
})

test("08b 回执搜索重载不取消在途提醒结果", async (t) => {
  let resolveRemind
  const { api, load } = await receiptHarness(t, {
    remindTeacherNotice: () => new Promise((resolve) => { resolveRemind = resolve })
  })
  load()
  await flush()
  await api.openDetail({ id: 202 })
  api.openReceipts("unread")
  await flush()

  const pending = api.remindUnread()
  api.searchReceipts()
  await flush()
  resolveRemind({ data: { reminded_count: 1, message: "已向1位未读家长发送提醒" } })
  await pending
  await flush()

  assert.equal(api.remindLoading.value, false)
  assert.equal(api.remindResult.value.message, "已向1位未读家长发送提醒")
  assert.equal(api.receiptRemindLabel.value, "已提醒")
})

test("A 页面不出现内部提案口径，也不调用通知删除/撤回", () => {
  const createSource = readFileSync(join(ROOT, "src/pages/notice/create.vue"), "utf8")
  const indexSource = readFileSync(join(ROOT, "src/pages/notice/index.vue"), "utf8")
  const visibleSource = (source) => source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "")
    .replace(/<!--[\s\S]*?-->/g, "")
  for (const source of [createSource, indexSource]) {
    assert.doesNotMatch(visibleSource(source), /原型|提案|接口|老师已阅/)
    assert.doesNotMatch(visibleSource(source), /deleteTeacherNotice|revokeTeacherNotice/)
  }
  assert.doesNotMatch(visibleSource(createSource), /微信提醒/)
  assert.match(indexSource, /class="receipt-search-input"/)
  assert.match(indexSource, /@click="remindUnread"/)
  assert.doesNotMatch(indexSource, /open-type="share"/)
  assert.match(indexSource, /@click="openShare"/)
})

function evidenceRefs(source) {
  const refs = []
  for (const match of source.matchAll(/docs\/product\/evidence\/[^`\s]+/g)) {
    const ref = match[0].replace(/[.,;：）)]$/, "")
    const braced = ref.match(/^(.*)\{([^}]+)\}(.*)$/)
    if (!braced) {
      refs.push(ref)
      continue
    }
    for (const name of braced[2].split(",")) refs.push(`${braced[1]}${name}${braced[3]}`)
  }
  return refs
}

function testCaseSection(source, id) {
  const start = source.indexOf(`| ${id} |`)
  assert.notEqual(start, -1, `missing ${id}`)
  const next = source.indexOf("\n| TC-", start + 1)
  return source.slice(start, next === -1 ? undefined : next)
}

test("老师测试用例的未读通知口径与 API/PRD 一致", () => {
  const source = readFileSync(join(ROOT, "../docs/tests/TEACHER_TEST_CASES.md"), "utf8")
  assert.doesNotMatch(source, /need_confirm 通知数/)

  const home = testCaseSection(source, "TC-TCH-HOME-001")
  assert.match(home, /unread_notices[\s\S]*目标班[\s\S]*已发布[\s\S]*至少有一位目标家长未读/)

  const needConfirm = testCaseSection(source, "TC-TCH-NOTI-009")
  assert.match(needConfirm, /need_confirm=true 不代表一定计入[\s\S]*已发布[\s\S]*目标班[\s\S]*至少有一位目标家长未读/)

  const noConfirm = testCaseSection(source, "TC-TCH-NOTI-010")
  assert.match(noConfirm, /need_confirm=false 不排除计入[\s\S]*已发布[\s\S]*目标班[\s\S]*至少有一位目标家长未读/)
  assert.doesNotMatch(noConfirm, /首页待办未读通知统计不包含此通知/)
})

test("08/08a/08b 证据只保留 v1 行为且引用文件真实存在", () => {
  const repoRoot = join(ROOT, "..")
  const manifest = JSON.parse(readFileSync(join(repoRoot, "docs/product/prd.manifest.json"), "utf8"))
  const pageIds = [
    "teacher/08-notice-index",
    "teacher/08a-notice-detail",
    "teacher/08b-notice-receipts"
  ]
  const forbiddenDetailActions = new Set(["撤回", "删除", "取消定时", "重发这条", "重试发送"])

  for (const pageId of pageIds) {
    const page = manifest.pages.find((item) => item.id === pageId)
    assert.ok(page, `manifest 缺少 ${pageId}`)
    for (const state of page.states) {
      const dir = join(repoRoot, "docs/product/evidence", pageId.replace("/", "-"))
      const jsonFile = join(dir, `${state.id}.json`)
      const pngFile = join(dir, `${state.id}.png`)
      assert.ok(existsSync(jsonFile), `${pageId}/${state.id} 缺少 JSON 证据`)
      assert.ok(existsSync(pngFile), `${pageId}/${state.id} 缺少 PNG 证据`)
      const evidence = JSON.parse(readFileSync(jsonFile, "utf8"))
      const text = JSON.stringify(evidence)
      if (pageId === "teacher/08a-notice-detail") {
        assert.equal(evidence.buttons.some((button) => forbiddenDetailActions.has(button.text)), false,
          `${pageId}/${state.id} 仍展示退役动作`)
        assert.doesNotMatch(text, /重发这条|请分别转发到对应班级群/)
      }
      if (pageId === "teacher/08-notice-index") {
        assert.doesNotMatch(text, /再次提醒/)
      }
      if (pageId === "teacher/08b-notice-receipts") {
        assert.doesNotMatch(text, /只能分享到班级群|转发班级群可以再提醒一次|请分别转发到对应班级群/)
      }
    }
  }

  const indexPage = manifest.pages.find((page) => page.id === "teacher/08-notice-index")
  assert.equal(indexPage.states.some((state) => state.id === "remind-success"), false,
    "08 列表/详情不得保留再次提醒证据")

  const share = JSON.parse(readFileSync(join(repoRoot, "docs/product/evidence/teacher-08a-notice-detail/share.json"), "utf8"))
  assert.doesNotMatch(JSON.stringify(share), /分享到群最快|保存海报|已生成分享卡片|请分别转发/)
  assert.match(share.bodyText, /分享暂不可用/)
  assert.match(share.bodyText, /跨小程序分享尚未接入，暂不能分享到家长端。/)

  const remindSuccess = JSON.parse(readFileSync(join(repoRoot, "docs/product/evidence/teacher-08b-notice-receipts/remind-success.json"), "utf8"))
  assert.match(remindSuccess.url, /tab=unread&state=remind-success/)
  assert.match(remindSuccess.bodyText, /已提醒 7 位未读家长/)
  assert.doesNotMatch(remindSuccess.bodyText, /转发班级群可以再提醒一次/)

  for (const file of [
    "docs/product/prd/pages/teacher-08-notice-index.md",
    "docs/product/prd/pages/teacher-08a-notice-detail.md",
    "docs/product/prd/pages/teacher-08b-notice-receipts.md"
  ]) {
    const source = readFileSync(join(repoRoot, file), "utf8")
    assert.doesNotMatch(source, /remind-duplicate\.json|只能分享到班级群|转发班级群可以再提醒一次|请分别转发到对应班级群/)
    for (const ref of evidenceRefs(source)) {
      assert.ok(existsSync(join(repoRoot, ref)), `${file} 引用了不存在的证据：${ref}`)
    }
  }
})

async function homeHarness(t, overrides = {}) {
  let loaded
  const calls = { actions: [], nav: [] }
  installUni(t, {
    navigateTo(url) { calls.nav.push(url) },
    ...overrides.uni
  })
  const bindings = {
    ...vueBindings,
    ...teacherHome,
    ...time,
    onLoad(handler) { loaded = handler },
    onShow() {},
    onUnload() {},
    onPullDownRefresh() {},
    onShareAppMessage() {},
    fetchTeacherHomeOverview: async () => ({ data: {} }),
    fetchTeacherTodos: async () => ({ data: { list: [] } }),
    updateTeacherTodoAction: async (...args) => {
      calls.actions.push(args)
      return { data: {} }
    },
    ensureLogin: async () => {},
    school: null,
    loadEntitlements: async () => {},
    hasModule: () => true,
    canWriteModule: () => true,
    entitlementExpiresAt: () => null,
    entitlementModuleCodes: () => [],
    expiryHintText: () => "",
    watchModuleBoundary: () => ({ restart() {}, stop() {} }),
    goTab() {},
    BottomNav: { render() { return null } },
    PageShell: { render() { return null } },
    AppIcon: { render() { return null } },
    ...overrides.api
  }
  const api = await loadSetup("src/pages/index/index.vue", bindings)
  return { api, calls, load: () => loaded?.() }
}

test("工作台通知待办导航到 08b 未读 tab，不调用提醒端点", async (t) => {
  const { api, calls } = await homeHarness(t)
  const todo = { id: 201, reference_id: 201, type: "notice_unread_remind", actions: ["remind"] }
  api.todos.value = [todo]

  await api.handleTodoAction(todo, "remind")

  assert.equal(api.todoActionLabel("remind"), "去提醒")
  assert.deepEqual(calls.nav, [{ url: "/pages/notice/index?id=201&tab=unread&from=02" }])
  assert.deepEqual(calls.actions, [], "工作台不得直接调用提醒动作")
})

test("工作台 remind todo 动作文案为去提醒，不回退处理", async (t) => {
  const { api } = await homeHarness(t)
  assert.equal(api.todoActionLabel("remind"), "去提醒")
  assert.equal(api.todoActionLabel("approve"), "通过")
  assert.equal(api.todoActionLabel("unknown"), "处理")
})

test("老师端没有家长通知详情路由时不伪造跨小程序分享目标", () => {
  const teacherPages = JSON.parse(readFileSync(join(ROOT, "src/pages.json"), "utf8"))
  const parentPages = JSON.parse(readFileSync(join(ROOT, "../parent/src/pages.json"), "utf8"))
  assert.equal(teacherPages.pages.some((page) => page.path === "pages/notice/detail"), false)
  assert.equal(parentPages.pages.some((page) => page.path === "pages/notice/detail"), true)

  const source = readFileSync(join(ROOT, "src/pages/notice/index.vue"), "utf8")
  assert.doesNotMatch(source, /pages\/notice\/detail/)
  assert.doesNotMatch(source, /open-type="share"/)
  assert.match(source, /跨小程序分享尚未接入/)
})

test("08a 专属老师可看同班定时详情，只有服务端确认可编辑时才进入表单", async (t) => {
  const current = { id: 204, status: 1, title: "定时通知", can_edit: false }
  const { api, calls } = await receiptHarness(t, {
    teacherSession: { version: 1 },
    fetchTeacherNotice: async () => ({ data: { ...current } })
  })
  const open = () => api.openDetail({ id: 204, status: 1, can_edit: true })
  for (const allowed of [false, undefined, "false"]) {
    current.can_edit = allowed
    await open()
    assert.equal(api.detail.value.title, "定时通知")
    api.editNotice()
    assert.equal(calls.nav.length, 0)
    assert.equal(api.detailVisible.value, true)
    assert.equal(api.canEditNotice.value, false)
  }
  current.can_edit = true
  await open()
  assert.equal(api.canEditNotice.value, true)
  api.editNotice()
  assert.deepEqual(calls.nav, [{ url: "/pages/notice/create?id=204" }])
})

test("03 专属老师通过旧入口打开别人的定时通知时，不能代存草稿或预览发布", async (t) => {
  const notice = { id: 204, status: 1, title: "同班通知", content: "原内容", class_names: ["小一班"] }
  for (const data of [{...notice, can_edit: false}, notice, {...notice, id: 205, can_edit: true}]) {
    const { api, calls, mount, load } = await createHarness(t, {
      teacherSession: { version: 1 },
      fetchTeacherNotice: async () => ({ data })
    })
    load({ id: "204" })
    await mount()
    assert.equal(api.form.value.title, "")
    Object.assign(api.form.value, { title: "新的标题", content: "原内容", class_ids: [1] })
    api.onSaveDraft()
    await api.onPublishClick()
    await flush()
    assert.equal(api.canSaveDraft.value, false)
    assert.equal(api.canSubmit.value, false)
    assert.deepEqual(calls, { preview: [], create: [], update: [] })
  }
})

test("03 专属入口读取失败不开放提交，重试取得本条编辑许可后可以发出本条存草稿请求", async (t) => {
  let reads = 0
  const { api, calls, mount, load } = await createHarness(t, {
    teacherSession: { version: 1 },
    fetchTeacherNotice: async () => {
      if (++reads === 1) throw new Error("网络忙")
      return { data: { id: 204, status: 1, can_edit: true, title: "我的通知", content: "原内容", class_ids: [1], class_names: ["小一班"] } }
    },
    // 模拟保存异常，保留当前页重试，避免发生真实的延时导航。
    updateTeacherNotice: async (id, payload) => {
      calls.update.push({ id, payload })
      throw new Error("暂时不可用")
    }
  })
  load({ id: "204" })
  assert.equal(api.editBlocked.value, true)
  await mount()
  assert.equal(api.editBlocked.value, true)
  assert.equal(api.editRetryable.value, true)
  assert.equal(api.canSaveDraft.value, false)
  await api.loadNotice(204)
  assert.equal(api.editBlocked.value, false)
  assert.equal(api.form.value.title, "我的通知")
  assert.equal(api.canSaveDraft.value, true)
  api.onSaveDraft()
  await flush()
  assert.equal(calls.update.length, 1)
  assert.equal(calls.update[0].id, 204)
  assert.equal(calls.update[0].payload.status, 0)
  assert.equal(calls.create.length + calls.preview.length, 0)
})

test("08a 共享端仍可从旧版定时通知详情进入编辑", async (t) => {
  const { api, calls } = await receiptHarness(t, {
    fetchTeacherNotice: async () => ({ data: { id: 205, status: 1 } })
  })
  await api.openDetail({ id: 205 })
  api.editNotice()
  assert.deepEqual(calls.nav, [{ url: "/pages/notice/create?id=205" }])
})

test("03 专属通知编辑预览只引用本次已核准的原通知，发布只用路径编号", async (t) => {
  const photo = "https://example.invalid/synthetic/a.jpg"
  const { api, calls, mount, load } = await createHarness(t, {
    teacherSession: { version: 1 },
    updateTeacherNotice: async (id, payload) => {
      calls.update.push({ id, payload })
      throw new Error("模拟暂不可用，留在当前页")
    },
    fetchTeacherNotice: async () => ({ data: {
      id: 204, status: 0, can_edit: true, title: "原通知", content: "正文", class_ids: [1], class_names: ["小一班"],
      attachments: [{ file_url: photo, file_type: "image" }]
    } })
  })
  load({ id: "204" })
  await mount()
  api.form.value.title = "保留原图"
  await api.onPublishClick()
  assert.equal(calls.preview.length, 1)
  assert.equal(calls.preview[0].notice_id, 204)
  assert.equal(calls.preview[0].attachments[0].file_url, photo)
  assert.equal(calls.create.length + calls.update.length, 0)
  await api.confirmPreviewPublish()
  await flush()
  assert.equal(calls.update.length, 1)
  assert.equal(calls.update[0].id, 204)
  assert.equal(calls.update[0].payload.attachments[0].file_url, photo)
  assert.equal("notice_id" in calls.update[0].payload, false)
  assert.equal(calls.create.length, 0)
})

test("03 专属新建和共享端预览不指定原通知", async (t) => {
  for (const edit of [false, true]) {
    const { api, calls, load, mount } = await createHarness(t, {
      teacherSession: edit ? null : { version: 1 },
      fetchTeacherNotice: async () => ({ data: {
        id: 205, status: 0, title: "原通知", content: "原文", class_ids: [1], class_names: ["小一班"]
      } })
    })
    load(edit ? { id: "205" } : {})
    await mount()
    if (!edit) Object.assign(api.form.value, { title: "新通知", content: "内容", class_ids: [1] })
    await api.onPublishClick()
    assert.equal(calls.preview.length, 1)
    assert.equal("notice_id" in calls.preview[0], false)
    assert.equal(calls.create.length + calls.update.length, 0)
  }
})

test("03 编辑草稿时旧图换签晚到，只更新仍在表单中的原图，不回填旧稿", async (t) => {
  for (const dedicated of [true, false]) {
    let refresh, reads = 0
    const photo = (name, signature) => ({
      file_url: `https://media.invalid/${name}.jpg?Signature=${signature}`,
      file_type: "image", file_name: name, file_size: 100
    })
    const draft = {
      id: 204, status: 0, can_edit: true, title: "旧标题", content: "旧正文", class_ids: [1], class_names: ["小一班"],
      attachments: [photo("deleted", "old"), photo("kept", "old")]
    }
    const { api, calls, load, mount } = await createHarness(t, {
      teacherSession: dedicated ? { version: 1 } : null,
      createMediaErrorHandler: (reload) => createMediaErrorHandler(reload, 0),
      fetchTeacherNotice: async () => ++reads === 1 ? { data: draft } : new Promise(resolve => { refresh = resolve }),
      uploadNoticeAttachment: async () => ({ data: photo("new", "upload") }),
      updateTeacherNotice: async (id, payload) => {
        calls.update.push({ id, payload })
        throw new Error("模拟失败，留在当前页")
      }
    })
    load({ id: "204" })
    await mount()
    const pending = api.onMediaError()
    Object.assign(api.form.value, { title: "新标题", content: "新正文", category: "activity", need_confirm: true })
    api.toggleClass(2)
    api.removeAttachment(0)
    const editorPage = { route: "pages/notice/create" }
    globalThis.getCurrentPages = () => [editorPage]
    uni.chooseImage = ({ success }) => success({ tempFilePaths: ["tmp/new.jpg"] })
    api.addAttachment()
    await flush()
    refresh({ data: { ...draft, attachments: [photo("kept", "fresh"), photo("deleted", "fresh"), photo("other", "fresh")] } })
    await pending
    const form = api.form.value
    assert.equal(form.title, "新标题")
    assert.equal(form.content, "新正文")
    assert.equal(form.category, "activity")
    assert.equal(form.need_confirm, true)
    assert.deepEqual(form.class_ids, [1, 2])
    assert.deepEqual(form.attachments.map(file => file.file_url), [photo("kept", "fresh").file_url, photo("new", "upload").file_url])
    await api.onPublishClick()
    assert.equal(calls.preview.length, 1)
    const { notice_id, ...previewed } = calls.preview[0]
    assert.equal(notice_id, dedicated ? 204 : undefined)
    assert.deepEqual(previewed.attachments, [photo("kept", "fresh"), photo("new", "upload")])
    await api.confirmPreviewPublish()
    assert.deepEqual(calls.update, [{ id: 204, payload: previewed }])
  }
})

test("03a 编辑预览显示后换签才完成，确认提交的内容与预览请求逐项一致", async (t) => {
  let refresh, reads = 0
  const draft = {
    id: 204, status: 0, can_edit: true, title: "旧标题", content: "旧正文", class_ids: [1], class_names: ["小一班"],
    attachments: [{ file_url: "https://media.invalid/old.jpg?Signature=before" }]
  }
  const { api, calls, load, mount } = await createHarness(t, {
    teacherSession: { version: 1 },
    createMediaErrorHandler: (reload) => createMediaErrorHandler(reload, 0),
    fetchTeacherNotice: async () => ++reads === 1 ? { data: draft } : new Promise(resolve => { refresh = resolve }),
    previewTeacherNotice: async payload => {
      calls.preview.push(JSON.parse(JSON.stringify(payload)))
      return { data: { title: payload.title, content: payload.content, attachments: payload.attachments } }
    },
    updateTeacherNotice: async (id, payload) => {
      calls.update.push({ id, payload })
      throw new Error("模拟失败，留在当前页")
    }
  })
  load({ id: "204" })
  await mount()
  const pending = api.onMediaError()
  Object.assign(api.form.value, { title: "预览标题", content: "预览正文", class_ids: [2], need_confirm: true })
  await api.onPublishClick()
  assert.equal(api.showPreview.value, true)
  refresh({ data: { ...draft, attachments: [{ file_url: "https://media.invalid/old.jpg?Signature=after" }] } })
  await pending
  assert.equal(api.previewData.value.title, "预览标题")
  assert.equal(api.form.value.content, "预览正文")
  assert.match(api.form.value.attachments[0].file_url, /Signature=after/)
  const { notice_id, ...payload } = calls.preview[0]
  await api.confirmPreviewPublish()
  assert.deepEqual(calls.update, [{ id: notice_id, payload }])
})

test("03a 预览等待中改正文或确认前改接收班级，保留修改并要求重新预览", async (t) => {
  for (const dedicated of [true, false]) {
    let reply
    const { api, calls, mount } = await createHarness(t, {
      teacherSession: dedicated ? { version: 1 } : null,
      previewTeacherNotice: async payload => {
        calls.preview.push(payload)
        return new Promise(resolve => { reply = () => resolve({ data: { title: payload.title, content: payload.content } }) })
      },
      createTeacherNotice: async payload => {
        calls.create.push(payload)
        throw new Error("模拟失败，留在当前页")
      }
    })
    await mount()
    Object.assign(api.form.value, { title: "活动", content: "原安排" })
    const first = api.onPublishClick()
    api.form.value.content = "新安排"
    reply()
    await first
    assert.equal(api.showPreview.value, false)
    assert.match(api.previewError.value, /重新预览/)
    assert.equal(api.form.value.content, "新安排")
    const second = api.onPublishClick()
    reply()
    await second
    api.toggleClass(2)
    await api.confirmPreviewPublish()
    assert.equal(calls.create.length, 0)
    assert.deepEqual(calls.preview[1].class_ids, [1])
    assert.deepEqual(api.form.value.class_ids, [1, 2])
    assert.equal(api.showPreview.value, false)
    assert.match(api.previewError.value, /重新预览/)
    const third = api.onPublishClick()
    reply()
    await third
    await api.confirmPreviewPublish()
    assert.deepEqual(calls.create, [calls.preview[2]])
    assert.equal(calls.create[0].content, "新安排")
    assert.deepEqual(calls.create[0].class_ids, [1, 2])
  }
})

test("03 旧图换签不能越过会话切换或编辑权限收回，也不能覆盖上传中的新图", async (t) => {
  for (const reason of ["session", "permission", "offline"]) {
    let refresh, finishUpload, reads = 0
    const session = { version: 1 }
    const draft = {
      id: 204, status: 0, can_edit: true, title: "旧标题", content: "旧正文", class_ids: [1], class_names: ["小一班"],
      attachments: [{ file_url: "https://media.invalid/original.jpg?Signature=old" }]
    }
    const { api, calls, load, mount } = await createHarness(t, {
      teacherSession: session,
      createMediaErrorHandler: (reload) => createMediaErrorHandler(reload, 0),
      fetchTeacherNotice: async () => ++reads === 1 ? { data: draft } : new Promise((resolve, reject) => {
        refresh = () => reason === "offline" ? reject(new Error("网络忙")) : resolve({ data: {
          ...draft, can_edit: reason !== "permission", attachments: [{ file_url: "https://media.invalid/original.jpg?Signature=new" }]
        } })
      }),
      uploadNoticeAttachment: async () => new Promise(resolve => { finishUpload = resolve })
    })
    load({ id: "204" })
    await mount()
    api.form.value.title = "修改后的标题"
    const pending = api.onMediaError()
    if (reason === "offline") {
      const editorPage = { route: "pages/notice/create" }
      globalThis.getCurrentPages = () => [editorPage]
      uni.chooseImage = ({ success }) => success({ tempFilePaths: ["tmp/new.jpg"] })
      api.addAttachment()
    } else {
      await api.onPublishClick()
      assert.equal(api.showPreview.value, true)
      if (reason === "session") session.version++
    }
    refresh()
    await pending
    assert.equal(api.form.value.attachments[0].file_url, draft.attachments[0].file_url)
    if (reason === "offline") {
      assert.equal(api.form.value.title, "修改后的标题")
      assert.equal(api.uploadingCount.value, 1)
      finishUpload({ data: { file_url: "https://media.invalid/upload.jpg" } })
      await flush()
      assert.equal(api.canSubmit.value, true)
      assert.equal(api.form.value.attachments[1].file_url, "https://media.invalid/upload.jpg")
    } else {
      if (reason === "permission") assert.equal(api.editBlocked.value, true)
      await api.confirmPreviewPublish()
      api.onSaveDraft()
      assert.equal(calls.update.length + calls.create.length, 0)
    }
  }
})
