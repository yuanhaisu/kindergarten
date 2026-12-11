import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { compileScript, parse } from "@vue/compiler-sfc"
import { transformWithEsbuild } from "vite"
import * as vue from "vue"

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
    ...vueBindings,
    onLoad(handler) { loaded = handler },
    onMounted(handler) { mounted = handler },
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
  const calls = { receipts: [], remind: [] }
  const bindings = {
    ...vueBindings,
    onLoad(handler) { loaded = handler },
    onShow() {},
    onPullDownRefresh() {},
    onReachBottom() {},
    onShareAppMessage(handler) { shareHandler = handler },
    StateBlock: { render() { return null } },
    fetchTeacherNotices: async () => ({ data: { list: [], total: 0 } }),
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

test("08 工作台深链直接打开指定通知的未读回执", async (t) => {
  const { api, calls, load } = await receiptHarness(t)
  load({ id: "202", tab: "unread", from: "02" })
  await flush()
  await flush()

  assert.equal(api.detail.value.id, 202)
  assert.equal(api.receiptVisible.value, true)
  assert.equal(api.receiptActiveTab.value, "unread")
  assert.equal(calls.receipts.at(-1).id, 202)
  assert.equal(calls.receipts.at(-1).params.status, "unread")
})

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

test("08b 只提醒未读，待确认仅分享；跨小程序分享明确阻塞", async (t) => {
  const { api, calls, load } = await receiptHarness(t)
  load()
  await flush()
  await api.openDetail({ id: 202 })
  api.openReceipts("unread")
  await flush()

  assert.equal(api.showReceiptRemind.value, true)
  assert.equal(api.showReceiptShare.value, true)
  await api.remindUnread()
  assert.deepEqual(calls.remind, [202])
  assert.equal(api.remindResult.value.reminded_count, 1)
  assert.equal(api.showReceiptRemind.value, false)

  api.changeReceiptTab("unconfirmed")
  await flush()
  assert.equal(api.showReceiptRemind.value, false)
  assert.equal(api.showReceiptShare.value, true)

  api.openShare()
  assert.equal(api.shareVisible.value, true)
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

async function homeHarness(t, overrides = {}) {
  let loaded
  const calls = { actions: [], nav: [] }
  installUni(t, {
    navigateTo(url) { calls.nav.push(url) },
    ...overrides.uni
  })
  const bindings = {
    ...vueBindings,
    onLoad(handler) { loaded = handler },
    onPullDownRefresh() {},
    onShareAppMessage() {},
    fetchTeacherHomeOverview: async () => ({ data: {} }),
    fetchTeacherTodos: async () => ({ data: { list: [] } }),
    updateTeacherTodoAction: async (...args) => {
      calls.actions.push(args)
      return { data: {} }
    },
    ensureLogin: async () => {},
    loadEntitlements: async () => {},
    hasModule: () => true,
    canWriteModule: () => true,
    entitlementExpiresAt: () => null,
    expiryHintText: () => "",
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
  assert.equal(api.todoActionLabel("approve"), "同意")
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
