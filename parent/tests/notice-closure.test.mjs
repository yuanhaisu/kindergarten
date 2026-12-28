import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { compileScript, parse } from "@vue/compiler-sfc"
import { transformWithEsbuild } from "vite"
import * as vue from "vue"
import { redirectUnavailable } from "../src/utils/unavailable.mjs"
import { navigationBarStyle, readWechatNavigationMetrics } from "../src/dna/navigationLayout.js"

const HERE = dirname(fileURLToPath(import.meta.url))
const LIST_FILE = join(HERE, "../src/pages/notice/index.vue")
const DETAIL_FILE = join(HERE, "../src/pages/notice/detail.vue")

test("确认中保留原生禁用并覆盖微信默认浅灰前景和背景", () => {
  const { descriptor } = parse(readFileSync(DETAIL_FILE, "utf8"))
  assert.match(descriptor.template.content, /<button\b[^>]*class="confirm-btn"[^>]*:disabled="confirming"/)
  const busy = descriptor.styles.map(style => style.content).join("\n")
    .match(/\.confirm-btn\.is-busy\[disabled\]\s*\{([^}]+)\}/)?.[1] || ""
  assert.match(busy, /color:\s*\$color-identity-dna-bone;/)
  assert.match(busy, /background:\s*\$color-identity-dna-pine;/)
  assert.doesNotMatch(busy, /opacity:\s*0?\./)
})

const vueBindings = Object.fromEntries(
  Object.entries(vue).filter(([key]) => /^[A-Za-z_$][\w$]*$/.test(key))
)
const flush = () => new Promise((resolve) => setImmediate(resolve))

async function loadSetup(file, bindings) {
  const { descriptor } = parse(readFileSync(file, "utf8"), { filename: file })
  const compiled = compileScript(descriptor, { id: "parent-notice-closure-test" }).content
  const transformed = await transformWithEsbuild(compiled, file, {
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

function installUni(overrides = {}) {
  globalThis.uni = {
    navigateTo() {},
    navigateBack() {},
    redirectTo() {},
    switchTab() {},
    stopPullDownRefresh() {},
    showToast() {},
    showLoading() {},
    hideLoading() {},
    showModal() {},
    openSetting() {},
    getSetting() {},
    downloadFile() {},
    saveImageToPhotosAlbum() {},
    getStorageSync() { return "" },
    ...overrides
  }
}

function dnaBindings() {
  return {
    parentSession: null,
    DnaPage: { render() { return null } },
    DnaCard: { render() { return null } },
    DnaButton: { render() { return null } },
    DnaStateBlock: { render() { return null } },
    PageShell: { render() { return null } },
    navigationBarStyle: () => ({}),
    readWechatNavigationMetrics: () => ({ top: 0, height: 44, right: 0 })
  }
}

const pendingNotice = {
  id: 201,
  category: "health",
  category_label: "健康",
  title: "流感疫苗接种安排",
  content_preview: "请确认收到接种安排",
  need_confirm: true,
  is_read: false,
  is_confirmed: false,
  creator: { nickname: "王老师", role: "assistant", class_name: "小一班" },
  published_at: "2026-12-12T08:00:00+08:00"
}

const confirmedNotice = {
  id: 202,
  category: "class",
  category_label: "班级",
  title: "本周家长会安排",
  content_preview: "周五下午三点，一楼多功能厅",
  need_confirm: true,
  is_read: true,
  is_confirmed: true,
  creator: { nickname: "李老师", role: "head", class_name: "小一班" },
  published_at: "2026-12-11T09:00:00+08:00"
}

const plainNotice = {
  id: 203,
  category: "school",
  category_label: "园所",
  title: "本周食谱已更新",
  content_preview: "点击查看食谱",
  need_confirm: false,
  is_read: true,
  is_confirmed: false,
  creator: { nickname: "园务办公室" },
  published_at: "2026-12-10T17:00:00+08:00"
}

const detailFixture = {
  id: 201,
  category: "health",
  category_label: "健康",
  title: "流感疫苗接种安排",
  content: "第一段\n第二段",
  need_confirm: true,
  status: 2,
  is_read: false,
  read_at: null,
  is_confirmed: false,
  confirmed_at: null,
  creator: { nickname: "王老师", role: "assistant", role_label: "配班", class_name: "小一班" },
  published_at: "2026-12-12T08:00:00+08:00",
  attachments: [
    {
      id: 11,
      file_url: "https://cdn.example.com/notice-11.jpg?Signature=old",
      file_type: "image",
      file_name: "知情同意书.jpg",
      file_size: 348160
    },
    {
      id: 12,
      file_url: "https://cdn.example.com/notice-12.jpg?Signature=old",
      file_type: "image",
      file_name: "接种须知.jpg",
      file_size: 204800
    }
  ]
}

test("06 导航避开状态栏和胶囊，滚动时保持可见，无前页时回到首页", async () => {
  let fallback
  installUni({
    navigateBack: ({ fail }) => fail(),
    switchTab: ({ url }) => { fallback = url }
  })
  const api = await loadSetup(LIST_FILE, {
    ...vueBindings, ...dnaBindings(), navigationBarStyle,
    readWechatNavigationMetrics: () => readWechatNavigationMetrics({
      getWindowInfo: () => ({ statusBarHeight: 47, windowWidth: 390 }),
      getMenuButtonBoundingClientRect: () => ({ top: 53, height: 32, left: 291 })
    }),
    onShow() {}, onPullDownRefresh() {}, getCurrentStudentId: () => 42
  })
  api.goBack()
  assert.equal(fallback, "/pages/index/index")
  assert.equal(api.pageBarStyle.paddingTop, "47px")
  assert.equal(api.pageBarStyle.minHeight, "91px")
  assert.equal(api.pageBarStyle.paddingRight, "99px")
  const { descriptor } = parse(readFileSync(LIST_FILE, "utf8"))
  const bar = descriptor.styles[0].content.match(/\.page-bar\s*\{([^}]+)/)?.[1] || ""
  assert.match(bar, /position:\s*(sticky|fixed)/)
  assert.match(bar, /top:\s*0;/)
  assert.match(bar, /background(-color)?:/)
})

// 微信 tap 在原生节点间冒泡，组件上的自定义 click 不能当作原生点击。
const listSfc = parse(readFileSync(LIST_FILE, "utf8"))
assert.deepEqual(listSfc.errors, [])
const renderList = vue.compile(listSfc.descriptor.template.content, {
  isCustomElement: () => true
})

function tapListText(api, label) {
  function find(node, handlers = []) {
    if (!node) return
    const next = ["view", "text", "button"].includes(node.type) && node.props?.onClick
      ? [node.props.onClick, ...handlers] : handlers
    if (node.type === "text" && node.children === label) return next
    if (Array.isArray(node.children)) {
      for (const child of node.children) {
        const found = find(child, next)
        if (found) return found
      }
    }
  }
  const handlers = find(renderList(vue.proxyRefs(api), []))
  assert.ok(handlers, `页面未显示 ${label}`)
  assert.equal(handlers.length, 1, `${label} 应触发一次原生点击`)
  handlers[0]()
}

test("06 全部、未读、待我确认均可点击通知标题进入详情，列表不抢写已读", async () => {
  installUni()
  let showHandler
  let lastParams = null
  const navigations = []
  let markReadCalls = 0
  const api = await loadSetup(LIST_FILE, {
    ...vueBindings,
    ...dnaBindings(),
    onShow(handler) { showHandler = handler },
    onPullDownRefresh() {},
    ensureLogin: async () => {},
    fetchNotices: async (params) => {
      lastParams = params
      return { data: { list: [pendingNotice], total: 1, pending_count: 1, unread_count: 1 } }
    },
    fetchParentHomeOverview: async () => ({
      data: { current_student: { id: 42, name: "乐乐", class_name: "小一班" } }
    }),
    markNoticeRead: async () => { markReadCalls += 1 },
    getCurrentStudentId: () => 42,
    syncCurrentStudentFromOverview() {},
    formatClock: () => "08:00",
    formatDateLabel: () => "12月12日",
    localDateKey: () => "2026-12-12"
  })

  showHandler()
  await flush()
  assert.equal(api.notices.value.length, 1)
  assert.equal(api.counts.value.pending, 1)
  assert.equal(api.childLabel.value, "乐乐 · 小一班")

  uni.navigateTo = ({ url }) => { navigations.push(url) }
  for (const filter of ["全部", "未读", "待我确认"]) {
    tapListText(api, filter)
    await flush()
    if (filter === "未读") assert.equal(lastParams.is_read, false)
    if (filter === "待我确认") assert.equal(lastParams.pending, true)
    navigations.length = 0
    tapListText(api, pendingNotice.title)
    assert.deepEqual(navigations, ["/pages/notice/detail?id=201"])
  }
  assert.equal(markReadCalls, 0, "列表不得抢写已读；详情加载后只写一次")
})

test("06 列表 confirmed 态显示已确认徽标，未确认态显示待我确认，非确认通知无徽标", async () => {
  installUni()
  let showHandler
  const api = await loadSetup(LIST_FILE, {
    ...vueBindings,
    ...dnaBindings(),
    onShow(handler) { showHandler = handler },
    onPullDownRefresh() {},
    ensureLogin: async () => {},
    fetchNotices: async () => ({
      data: {
        list: [pendingNotice, confirmedNotice, plainNotice],
        total: 3,
        pending_count: 1,
        unread_count: 1
      }
    }),
    fetchParentHomeOverview: async () => ({ data: {} }),
    getCurrentStudentId: () => null,
    syncCurrentStudentFromOverview() {},
    formatClock: () => "",
    formatDateLabel: () => "",
    localDateKey: () => ""
  })

  showHandler()
  await flush()

  assert.equal(api.showConfirmBadge(confirmedNotice), true)
  assert.equal(api.confirmBadgeLabel(confirmedNotice), "已确认")
  assert.equal(api.confirmBadgeClass(confirmedNotice), "is-confirmed")
  assert.equal(api.showUnreadDot(confirmedNotice), false, "已确认的通知不再显示未读点")
  assert.match(api.noticeAriaLabel(confirmedNotice), /已确认/)
  assert.doesNotMatch(api.noticeAriaLabel(confirmedNotice), /待我确认|未读/)

  assert.equal(api.showConfirmBadge(pendingNotice), true)
  assert.equal(api.confirmBadgeLabel(pendingNotice), "待我确认")
  assert.equal(api.confirmBadgeClass(pendingNotice), "is-pending")
  assert.equal(api.showUnreadDot(pendingNotice), true)

  assert.equal(api.showConfirmBadge(plainNotice), false, "无需确认的通知不渲染徽标")
  assert.equal(api.showUnreadDot(plainNotice), false)
})

test("06 空态按筛选分流，加载失败可重试", async () => {
  installUni()
  let showHandler
  let shouldFail = false
  const api = await loadSetup(LIST_FILE, {
    ...vueBindings,
    ...dnaBindings(),
    onShow(handler) { showHandler = handler },
    onPullDownRefresh() {},
    ensureLogin: async () => {},
    fetchNotices: async () => {
      if (shouldFail) throw new Error("network")
      return { data: { list: [], total: 0, pending_count: 0, unread_count: 0 } }
    },
    fetchParentHomeOverview: async () => ({ data: {} }),
    getCurrentStudentId: () => null,
    syncCurrentStudentFromOverview() {},
    formatClock: () => "",
    formatDateLabel: () => "",
    localDateKey: () => ""
  })

  showHandler()
  await flush()
  assert.equal(api.showEmpty.value, true)
  assert.equal(api.emptyTitle.value, "还没有通知")

  api.selectTab("pending")
  await flush()
  assert.equal(api.showFilterEmpty.value, true)
  assert.equal(api.emptyTitle.value, "没有待我确认的通知")

  shouldFail = true
  await api.handleRetry()
  assert.equal(api.showError.value, true)
  assert.equal(api.loadError.value, "通知加载失败")
})

test("06 onShow 返回静默刷新，确认后待确认项消失且计数归零", async () => {
  installUni()
  let showHandler
  const requests = []
  let confirmed = false
  const api = await loadSetup(LIST_FILE, {
    ...vueBindings,
    ...dnaBindings(),
    onShow(handler) { showHandler = handler },
    onPullDownRefresh() {},
    ensureLogin: async () => {},
    fetchNotices: async (params) => {
      requests.push(params)
      return !confirmed
        ? { data: { list: [pendingNotice], total: 1, pending_count: 1, unread_count: 1 } }
        : { data: { list: [], total: 0, pending_count: 0, unread_count: 0 } }
    },
    fetchParentHomeOverview: async () => ({ data: {} }),
    getCurrentStudentId: () => null,
    syncCurrentStudentFromOverview() {},
    formatClock: () => "",
    formatDateLabel: () => "",
    localDateKey: () => ""
  })

  showHandler()
  await flush()
  tapListText(api, "待我确认")
  await flush()
  assert.equal(api.counts.value.pending, 1)
  tapListText(api, pendingNotice.title)
  confirmed = true
  showHandler()
  await flush()
  assert.deepEqual(requests.map(params => params.pending), [undefined, true, true])
  assert.equal(api.activeTab.value, "pending")
  assert.equal(api.notices.value.length, 0)
  assert.equal(api.counts.value.pending, 0)
})

test("07 报名深链即使带有效通知 ID 也直接进入暂未开放页，不读取或标记已读", async () => {
  const events = []
  installUni({ redirectTo({ url }) { events.push(url) } })
  let load
  await loadSetup(DETAIL_FILE, {
    redirectUnavailable,
    ...vueBindings,
    ...dnaBindings(),
    onLoad(handler) { load = handler },
    fetchNoticeDetail: async () => { events.push("fetch"); return { data: detailFixture } },
    markNoticeRead: async () => { events.push("read") }
  })
  load({ id: "201", variant: "signup" })
  await flush()
  assert.deepEqual(events, ["/pages/unavailable/index"])
})

test("07 加载后只写一次已读，附件元数据来自真实字段", async () => {
  installUni()
  let loadHandler
  let markReadCalls = 0
  const api = await loadSetup(DETAIL_FILE, {
    ...vueBindings,
    ...dnaBindings(),
    onLoad(handler) { loadHandler = handler },
    fetchNoticeDetail: async () => ({ data: detailFixture }),
    markNoticeRead: async () => { markReadCalls += 1 },
    confirmNotice: async () => ({}),
    formatCommentTime: (value) => value || ""
  })

  loadHandler({ id: "201" })
  await flush()
  assert.equal(markReadCalls, 1)
  assert.equal(api.attachments.value.length, 2)
  assert.equal(api.attachmentMeta(api.attachments.value[0]), "图片 · 340 KB")
  assert.equal(api.detail.value.is_read, true)
  assert.equal(api.detail.value.read_at, null, "未拿到服务端 read_at 时不得伪造时间")
})

test("07 附件预览、签名刷新与保存使用真实 URL", async () => {
  const downloads = []
  const saves = []
  installUni({
    getSetting({ success }) { success({ authSetting: {} }) },
    downloadFile(options) {
      downloads.push(options.url)
      options.success({ statusCode: 200, tempFilePath: "/tmp/notice-11.jpg" })
    },
    saveImageToPhotosAlbum(options) {
      saves.push(options.filePath)
      options.success({})
    }
  })
  let loadHandler
  let detailCalls = 0
  const api = await loadSetup(DETAIL_FILE, {
    ...vueBindings,
    ...dnaBindings(),
    onLoad(handler) { loadHandler = handler },
    fetchNoticeDetail: async () => {
      detailCalls += 1
      if (detailCalls === 1) return { data: detailFixture }
      if (detailCalls === 2) throw new Error("signature refresh failed")
      return {
        data: {
          ...detailFixture,
          attachments: [
            { ...detailFixture.attachments[0], file_url: "https://cdn.example.com/notice-11.jpg?Signature=fresh" },
            detailFixture.attachments[1]
          ]
        }
      }
    },
    markNoticeRead: async () => ({}),
    confirmNotice: async () => ({}),
    formatCommentTime: (value) => value || ""
  })

  loadHandler({ id: "201" })
  await flush()
  api.openPreview(0)
  assert.equal(api.previewOpen.value, true)
  assert.equal(api.currentAttachment.value.id, 11)

  api.onAttachmentError(api.currentAttachment.value, 0)
  assert.equal(api.previewError.value, true)
  assert.equal(api.attachmentErrorReason(api.currentAttachment.value, 0), "load")
  await api.refreshAttachmentSignature()
  assert.equal(api.previewError.value, true, "刷新失败必须保留错误态与重试入口")
  await api.refreshAttachmentSignature()
  assert.equal(api.currentAttachment.value.file_url, "https://cdn.example.com/notice-11.jpg?Signature=fresh")
  assert.equal(api.previewError.value, false)

  await api.saveAttachment(api.currentAttachment.value)
  assert.deepEqual(downloads, ["https://cdn.example.com/notice-11.jpg?Signature=fresh"])
  assert.deepEqual(saves, ["/tmp/notice-11.jpg"])
})

test("07 保存时签名过期自动刷新当前附件并重试一次", async () => {
  const downloads = []
  const saves = []
  installUni({
    getSetting({ success }) { success({ authSetting: {} }) },
    downloadFile(options) {
      downloads.push(options.url)
      // 只让过期签名失败，模拟 1 小时后 TTL 到期；刷新后的新签名必须成功。
      if (options.url.includes("Signature=old")) {
        options.fail({ errMsg: "downloadFile:fail" })
        return
      }
      options.success({ statusCode: 200, tempFilePath: "/tmp/notice-11-fresh.jpg" })
    },
    saveImageToPhotosAlbum(options) {
      saves.push(options.filePath)
      options.success({})
    }
  })
  let loadHandler
  let detailCalls = 0
  const api = await loadSetup(DETAIL_FILE, {
    ...vueBindings,
    ...dnaBindings(),
    onLoad(handler) { loadHandler = handler },
    fetchNoticeDetail: async () => {
      detailCalls += 1
      if (detailCalls === 1) return { data: detailFixture }
      return {
        data: {
          ...detailFixture,
          attachments: [
            { ...detailFixture.attachments[0], file_url: "https://cdn.example.com/notice-11.jpg?Signature=fresh" },
            detailFixture.attachments[1]
          ]
        }
      }
    },
    markNoticeRead: async () => ({}),
    confirmNotice: async () => ({}),
    formatCommentTime: (value) => value || ""
  })

  loadHandler({ id: "201" })
  await flush()

  await api.saveAttachment(api.attachments.value[0])
  assert.deepEqual(
    downloads,
    [
      "https://cdn.example.com/notice-11.jpg?Signature=old",
      "https://cdn.example.com/notice-11.jpg?Signature=fresh"
    ],
    "旧签名下载失败后必须刷新当前附件并用新 URL 重试一次"
  )
  assert.deepEqual(saves, ["/tmp/notice-11-fresh.jpg"])
  assert.equal(api.attachments.value[0].file_url, "https://cdn.example.com/notice-11.jpg?Signature=fresh")
  assert.equal(api.attachmentErrorReason(api.attachments.value[0], 0), "", "重试成功后不留错误态")
})

test("07 保存连续失败保留刷新入口，刷新后可再次保存", async () => {
  const downloads = []
  const toasts = []
  let failDownload = true
  installUni({
    getSetting({ success }) { success({ authSetting: {} }) },
    downloadFile(options) {
      downloads.push(options.url)
      if (failDownload) {
        options.fail({ errMsg: "downloadFile:fail" })
        return
      }
      options.success({ statusCode: 200, tempFilePath: "/tmp/notice-11-retry.jpg" })
    },
    saveImageToPhotosAlbum(options) { options.success({}) },
    showToast(options) { toasts.push(options.title) }
  })
  let loadHandler
  let detailCalls = 0
  const api = await loadSetup(DETAIL_FILE, {
    ...vueBindings,
    ...dnaBindings(),
    onLoad(handler) { loadHandler = handler },
    fetchNoticeDetail: async () => {
      detailCalls += 1
      if (detailCalls === 1) return { data: detailFixture }
      return {
        data: {
          ...detailFixture,
          attachments: [
            { ...detailFixture.attachments[0], file_url: "https://cdn.example.com/notice-11.jpg?Signature=fresh" },
            detailFixture.attachments[1]
          ]
        }
      }
    },
    markNoticeRead: async () => ({}),
    confirmNotice: async () => ({}),
    formatCommentTime: (value) => value || ""
  })

  loadHandler({ id: "201" })
  await flush()

  await api.saveAttachment(api.attachments.value[0])
  assert.deepEqual(downloads.slice(0, 2), [
    "https://cdn.example.com/notice-11.jpg?Signature=old",
    "https://cdn.example.com/notice-11.jpg?Signature=fresh"
  ])
  assert.equal(api.attachmentErrorReason(api.attachments.value[0], 0), "save")
  assert.match(toasts.at(-1), /刷新后重试/)

  await api.refreshAttachmentSignature(api.attachments.value[0])
  assert.equal(api.attachmentErrorReason(api.attachments.value[0], 0), "", "刷新成功后错误入口消失")

  failDownload = false
  await api.saveAttachment(api.attachments.value[0])
  assert.equal(downloads.at(-1), "https://cdn.example.com/notice-11.jpg?Signature=fresh")
  assert.match(toasts.at(-1), /已保存到相册/)
})

test("07 非图片附件不提供保存入口", async () => {
  const downloads = []
  const toasts = []
  installUni({
    downloadFile(options) { downloads.push(options.url) },
    showToast(options) { toasts.push(options.title) }
  })
  const pdf = {
    id: 21,
    file_url: "https://cdn.example.com/notice-21.pdf?Signature=old",
    file_type: "pdf",
    file_name: "接种须知.pdf",
    file_size: 102400
  }
  let loadHandler
  const api = await loadSetup(DETAIL_FILE, {
    ...vueBindings,
    ...dnaBindings(),
    onLoad(handler) { loadHandler = handler },
    fetchNoticeDetail: async () => ({ data: { ...detailFixture, attachments: [pdf] } }),
    markNoticeRead: async () => ({}),
    confirmNotice: async () => ({}),
    formatCommentTime: (value) => value || ""
  })

  loadHandler({ id: "201" })
  await flush()
  assert.equal(api.canSaveAttachment(pdf), false)
  await api.saveAttachment(pdf)
  assert.equal(downloads.length, 0, "非图片附件不得走下载相册链路")
  assert.match(toasts.at(-1), /暂不支持保存/)
  assert.match(readFileSync(DETAIL_FILE, "utf8"), /v-else-if="canSaveAttachment\(att\)"/)
})

test("07a 双击确认只发一次，成功只采用响应字段", async () => {
  installUni()
  let loadHandler
  let confirmCalls = 0
  let resolveConfirm
  const api = await loadSetup(DETAIL_FILE, {
    ...vueBindings,
    ...dnaBindings(),
    onLoad(handler) { loadHandler = handler },
    fetchNoticeDetail: async () => ({ data: detailFixture }),
    markNoticeRead: async () => ({}),
    confirmNotice: () => {
      confirmCalls += 1
      return new Promise((resolve) => { resolveConfirm = resolve })
    },
    formatCommentTime: (value) => value || ""
  })

  loadHandler({ id: "201" })
  await flush()
  const first = api.handleConfirm()
  const second = api.handleConfirm()
  assert.equal(confirmCalls, 1)
  assert.equal(api.confirming.value, true)

  resolveConfirm({
    data: {
      id: 201,
      is_confirmed: true,
      confirmed_at: "2026-12-12T10:20:00+08:00"
    }
  })
  await Promise.all([first, second])
  assert.equal(api.detail.value.is_confirmed, true)
  assert.equal(api.detail.value.confirmed_at, "2026-12-12T10:20:00+08:00")
  assert.equal(api.detail.value.read_at, null, "确认响应没有 read_at 时不得伪造")
  assert.equal(api.needConfirmBar.value, false)
})

test("07a 网络失败可重试，40013/404 均进入撤回只读", async () => {
  installUni()
  let loadHandler
  let confirmMode = "network"
  const api = await loadSetup(DETAIL_FILE, {
    ...vueBindings,
    ...dnaBindings(),
    onLoad(handler) { loadHandler = handler },
    fetchNoticeDetail: async () => ({ data: detailFixture }),
    markNoticeRead: async () => ({}),
    confirmNotice: async () => {
      if (confirmMode === "network") throw new Error("network")
      if (confirmMode === "locked") throw { code: 40013, message: "该通知当前不可确认" }
      throw { code: 40400, message: "通知不存在" }
    },
    formatCommentTime: (value) => value || ""
  })

  loadHandler({ id: "201" })
  await flush()
  await api.handleConfirm()
  assert.equal(api.confirmError.value, "确认失败，请重试")
  assert.equal(api.needConfirmBar.value, true)

  confirmMode = "locked"
  await api.handleConfirm()
  assert.equal(api.revoked.value, true, "40013 表明通知已撤回，应进入只读撤回态")
  assert.equal(api.needConfirmBar.value, false, "撤回后确认底栏必须消失，而不是只禁用按钮")
  assert.equal(api.confirmError.value, "")
  assert.equal(api.detail.value.content, "第一段\n第二段")

  confirmMode = "revoked"
  await api.loadData(201)
  await flush()
  assert.equal(api.revoked.value, false)
  await api.handleConfirm()
  assert.equal(api.revoked.value, true)
  assert.equal(api.needConfirmBar.value, false)
  assert.equal(api.detail.value.content, "第一段\n第二段")
})

test("07a 撤回且曾确认过时只保留撤回提示，不再显示已确认收到", async () => {
  installUni()
  let loadHandler
  const api = await loadSetup(DETAIL_FILE, {
    ...vueBindings,
    ...dnaBindings(),
    onLoad(handler) { loadHandler = handler },
    fetchNoticeDetail: async () => ({
      data: {
        ...detailFixture,
        status: 3,
        is_read: true,
        read_at: "2026-12-12T09:00:00+08:00",
        is_confirmed: true,
        confirmed_at: "2026-12-12T09:10:00+08:00"
      }
    }),
    markNoticeRead: async () => ({}),
    confirmNotice: async () => ({}),
    formatCommentTime: (value) => value || ""
  })

  loadHandler({ id: "201" })
  await flush()
  assert.equal(api.revoked.value, true)
  assert.equal(api.showConfirmBanner.value, false)
  assert.equal(api.needConfirmBar.value, false)
  assert.match(api.readLine.value, /已读/)
  assert.doesNotMatch(api.readLine.value, /已确认/)
})

test("06/07/07a 使用 DNA B 组件与 token，不保留附件暂未开放", () => {
  const listSource = readFileSync(LIST_FILE, "utf8")
  const detailSource = readFileSync(DETAIL_FILE, "utf8")
  for (const source of [listSource, detailSource]) {
    assert.match(source, /DnaPage/)
    assert.match(source, /DnaStateBlock/)
    assert.match(source, /\$color-identity-dna-/)
  }
  assert.match(listSource, /v-if="showConfirmBadge\(item\)"/)
  assert.match(listSource, /:class="confirmBadgeClass\(item\)"/)
  assert.match(listSource, /v-if="showUnreadDot\(item\)"/)
  assert.match(detailSource, /v-if="showConfirmBanner"/)
  assert.doesNotMatch(detailSource, /附件预览暂未开放/)
  assert.doesNotMatch(detailSource, /flashingAttId/)
})
