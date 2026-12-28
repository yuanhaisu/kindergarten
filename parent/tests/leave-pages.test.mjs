import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { compileScript, compileTemplate, parse } from "@vue/compiler-sfc"
import * as vue from "vue"
import { renderToString } from "@vue/server-renderer"

import * as time from "../src/utils/time.js"
import { LEAVE_STATUS, leaveStatusLabel, leaveStatusTitle, leaveStatusTone, leaveTypeLabel } from "../src/utils/leave.js"

const vueBindings = Object.fromEntries(
  Object.entries(vue).filter(([key]) => /^[A-Za-z_$][\w$]*$/.test(key))
)
const HERE = dirname(fileURLToPath(import.meta.url))
const flush = () => new Promise((resolve) => setImmediate(resolve))

const DnaPage = {
  props: ["bottomSpace", "maxWidth", "flushTop"],
  render() { return vue.h("main", { "data-dna-page": "" }, this.$slots.default?.()) }
}
const DnaCard = {
  props: ["padded", "customClass", "variant"],
  render() { return vue.h("section", { class: this.customClass }, this.$slots.default?.()) }
}
const DnaButton = {
  props: ["type", "size", "block", "disabled", "pill"],
  emits: ["click"],
  render() { return vue.h("button", { disabled: this.disabled }, this.$slots.default?.()) }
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

function compilePage(relativePath, id) {
  const filename = join(HERE, "../src/pages", relativePath)
  const source = readFileSync(filename, "utf8")
  const { descriptor } = parse(source, { filename })
  const compiledScript = compileScript(descriptor, { id })
  const compiledPage = compiledScript.content
    .replace(/^import\s+[\s\S]*?\s+from\s+["'][^"']+["'];?\s*$/gm, "")
    .replace("export default", "return")
  const templateSource = compileTemplate({
    source: descriptor.template.content,
    filename,
    id,
    compilerOptions: {
      bindingMetadata: compiledScript.bindings,
      isCustomElement: (tag) => ["image", "video", "scroll-view"].includes(tag)
    }
  }).code
  const templateBindings = { ...vueBindings }
  const templateImport = templateSource.match(/^import\s*\{([^}]*)\}\s*from\s*["']vue["']/m)
  for (const specifier of templateImport?.[1]?.split(",") || []) {
    const [imported, local] = specifier.trim().split(/\s+as\s+/)
    if (imported) templateBindings[local || imported] = vueBindings[imported]
  }
  const compiledTemplate = templateSource
    .replace(/^import\s+[\s\S]*?\s+from\s+["'][^"']+["'];?\s*$/gm, "")
    .replace("export function render", "return function render")
  return { source, compiledPage, compiledTemplate, templateBindings }
}

function installUni(t, overrides = {}) {
  const previousUni = globalThis.uni
  const calls = []
  const toasts = []
  const navigations = []
  const modals = []
  const uniMock = {
    showToast(options) { toasts.push(options) },
    showModal(options) { modals.push(options) },
    showLoading() { calls.push(["showLoading"]) },
    hideLoading() { calls.push(["hideLoading"]) },
    navigateTo(options) { navigations.push(["navigateTo", options]) },
    navigateBack(options) {
      navigations.push(["navigateBack", options])
      options?.fail?.()
    },
    redirectTo(options) { navigations.push(["redirectTo", options]) },
    switchTab(options) { navigations.push(["switchTab", options]) },
    stopPullDownRefresh() { calls.push(["stopPullDownRefresh"]) },
    getSetting(options) { options.success?.({ authSetting: {} }) },
    openSetting(options) { calls.push(["openSetting", options]) },
    downloadFile(options) {
      calls.push(["downloadFile", options.url])
      options.success?.({ statusCode: 200, tempFilePath: "/tmp/leave-proof.jpg" })
    },
    saveImageToPhotosAlbum(options) {
      calls.push(["saveImageToPhotosAlbum", options.filePath])
      options.success?.({})
    },
    ...overrides
  }
  globalThis.uni = uniMock
  t.after(() => {
    if (previousUni === undefined) delete globalThis.uni
    else globalThis.uni = previousUni
  })
  return { calls, toasts, navigations, modals }
}

const leaveFixtures = [
  {
    id: 101,
    student: { id: 7, name: "乐乐", class_name: "小一班" },
    leave_type: "sick",
    leave_type_label: "病假",
    reason: "孩子发烧，需要在家观察",
    start_date: "2026-11-13",
    end_date: "2026-11-13",
    days: 1,
    status: LEAVE_STATUS.PENDING,
    status_label: "待审批",
    created_at: "2026-11-12T08:20:00+08:00"
  },
  {
    id: 102,
    student: { id: 7, name: "乐乐", class_name: "小一班" },
    leave_type: "personal",
    leave_type_label: "事假",
    reason: "家中有事，需要照顾孩子",
    start_date: "2026-10-20",
    end_date: "2026-10-21",
    days: 2,
    status: LEAVE_STATUS.APPROVED,
    status_label: "已同意",
    reviewer: { nickname: "李老师" },
    reviewed_at: "2026-10-19T20:10:00+08:00",
    review_remark: "注意休息",
    created_at: "2026-10-19T20:05:00+08:00"
  },
  {
    id: 103,
    student: { id: 7, name: "乐乐", class_name: "小一班" },
    leave_type: "other",
    leave_type_label: "其他",
    reason: "回老家给外婆过生日",
    start_date: "2026-10-09",
    end_date: "2026-10-09",
    days: 1,
    status: LEAVE_STATUS.APPROVED,
    status_label: "已同意",
    reviewer: { nickname: "李老师" },
    reviewed_at: "2026-10-08T12:00:00+08:00",
    created_at: "2026-10-07T19:20:00+08:00"
  }
]

function makeDetail(overrides = {}) {
  return {
    id: 101,
    student: { id: 7, name: "乐乐", class_name: "小一班" },
    leave_type: "sick",
    leave_type_label: "病假",
    reason: "孩子发烧到 38.4℃，需要在家观察",
    start_date: "2026-11-13",
    end_date: "2026-11-15",
    days: 3,
    attachments: [
      { id: 1, file_url: "https://cdn.test/leave/proof-1.jpg", file_type: "image", file_name: "proof-1.jpg", file_size: 512000 },
      { id: 2, file_url: "https://cdn.test/leave/proof-2.jpg", file_type: "image", file_name: "proof-2.jpg", file_size: 513000 }
    ],
    emergency_contact: { name: "王芳", phone: "138****8888" },
    status: LEAVE_STATUS.PENDING,
    status_label: "待审批",
    reviewer: null,
    reviewed_at: null,
    review_remark: "",
    created_at: "2026-11-12T08:20:00+08:00",
    ...overrides
  }
}

function createHarness(t, page, overrides = {}) {
  const handlers = {}
  const uniState = installUni(t, overrides.uni)
  const fetchers = {
    parentSession: null,
    ensureLogin: async () => { uniState.calls.push(["ensureLogin"]) },
    fetchLeaves: async (params) => {
      uniState.calls.push(["fetchLeaves", params])
      return { data: { list: leaveFixtures, stats: { all: 3, pending: 1, approved: 2 }, total: 3 } }
    },
    fetchLeaveDetail: async (id) => {
      uniState.calls.push(["fetchLeaveDetail", id])
      return { data: makeDetail() }
    },
    cancelLeave: async (id) => {
      uniState.calls.push(["cancelLeave", id])
      return { data: { id, status: LEAVE_STATUS.CANCELLED, status_label: "已取消" } }
    },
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
    ...overrides.fetchers
  }
  const bindings = {
    ...vueBindings,
    onLoad(handler) { handlers.load = handler },
    onUnload(handler) { handlers.unload = handler },
    onShow(handler) { handlers.show = handler },
    onPullDownRefresh(handler) { handlers.pull = handler },
    ...fetchers
  }
  const component = new Function(...Object.keys(bindings), page.compiledPage)(...Object.values(bindings))
  const api = component.setup({}, { expose() {} })
  const renderTemplate = new Function(...Object.keys(page.templateBindings), page.compiledTemplate)(...Object.values(page.templateBindings))
  const render = async () => {
    const app = vue.createSSRApp({ setup() { return api }, render: renderTemplate })
    return renderToString(app)
  }
  return {
    api,
    render,
    source: page.source,
    ...uniState,
    load: async (query = {}) => { handlers.load?.(query); await flush() },
    show: async () => { await handlers.show?.(); await flush() },
    pull: async () => { handlers.pull?.(); await flush() }
  }
}

const leaveIndexPage = compilePage("leave/index.vue", "parent-leave-index-page-test")
const leaveDetailPage = compilePage("leave/detail.vue", "parent-leave-detail-page-test")

test("08/10 复用 DNA B 组件与 token，不使用 legacy PageShell、暖阴影或原型色值", () => {
  for (const page of [leaveIndexPage, leaveDetailPage]) {
    assert.match(page.source, /import DnaPage from "@\/dna\/DnaPage\.vue"/)
    assert.match(page.source, /import DnaCard from "@\/dna\/DnaCard\.vue"/)
    assert.match(page.source, /import DnaButton from "@\/dna\/DnaButton\.vue"/)
    assert.match(page.source, /import DnaStateBlock from "@\/dna\/DnaStateBlock\.vue"/)
    assert.match(page.source, /<DnaPage\b/)
    assert.match(page.source, /<DnaCard\b/)
    assert.match(page.source, /<DnaButton\b/)
    assert.match(page.source, /<DnaStateBlock\b/)
    assert.doesNotMatch(page.source, /PageShell|\$dna-[A-Za-z]|remixicon/)
    assert.doesNotMatch(page.source, /rgba?\(|#[0-9a-f]{3,8}\b/i)
    assert.doesNotMatch(page.source, /box-shadow\s*:|\$gradient-brand/)
  }
})

test("请假状态标题与列表统一使用已取消", () => {
  assert.equal(leaveStatusTitle(LEAVE_STATUS.CANCELLED, "已取消"), "已取消")
  assert.equal(leaveStatusTitle(LEAVE_STATUS.CANCELLED, "已撤销"), "已取消")
  assert.equal(leaveStatusTitle(LEAVE_STATUS.APPROVED, "已同意"), "已同意")
})

test("10 详情页调用共享状态标题 helper，取消态忽略旧标签", async (t) => {
  const calls = []
  const h = createHarness(t, leaveDetailPage, {
    fetchers: {
      fetchLeaveDetail: async () => ({
        data: makeDetail({ status: LEAVE_STATUS.CANCELLED, status_label: "已撤销" })
      }),
      leaveStatusTitle: (...args) => {
        calls.push(args)
        return leaveStatusTitle(...args)
      }
    }
  })
  await h.load({ id: "101" })
  const html = await h.render()
  assert.deepEqual(calls.at(-1), [LEAVE_STATUS.CANCELLED, "已撤销"])
  assert.match(html, /已取消/)
  assert.doesNotMatch(html, /已撤销/)
})

test("08 默认态展示全量统计、状态筛选、真实日期与请假卡，并覆盖筛选/新建/详情/返回点击", async (t) => {
  const h = createHarness(t, leaveIndexPage)
  await h.load()
  let html = await h.render()
  assert.match(html, /乐乐 · 小一班/)
  assert.match(html, /请假/)
  // 小程序的页面样式无法穿透卡片组件，统计网格必须在页面自己的节点上。
  assert.match(html, /<view class="summary-card">\s*<view class="summary-metric">/)
  assert.equal(html.match(/class="summary-metric"/g)?.length, 2)
  assert.match(html, /3/)
  assert.match(html, /2/)
  assert.match(html, /病假/)
  assert.match(html, /11月13日 · 1 天/)
  assert.match(html, /待审批/)
  assert.match(html, /已同意/)
  assert.ok(h.calls.some(([name, params]) => name === "fetchLeaves" && params.page === 1 && params.page_size === 50))

  h.api.switchFilter("pending")
  html = await h.render()
  assert.match(html, /孩子发烧，需要在家观察/)
  assert.doesNotMatch(html, /家中有事，需要照顾孩子/)

  h.api.switchFilter("rejected")
  html = await h.render()
  assert.match(html, /没有已拒绝的请假记录/)
  assert.match(html, /查看全部/)

  h.api.goCreate()
  assert.deepEqual(h.navigations.at(-1), ["navigateTo", { url: "/pages/leave/create" }])
  h.api.goDetail(101)
  assert.deepEqual(h.navigations.at(-1), ["navigateTo", { url: "/pages/leave/detail?id=101" }])
  h.api.goBack()
  assert.deepEqual(h.navigations.at(-1), ["switchTab", { url: "/pages/index/index" }])
})

test("08 空态使用 DNA 状态块与单一新建动作", async (t) => {
  const h = createHarness(t, leaveIndexPage, {
    fetchers: {
      fetchLeaves: async () => ({ data: { list: [], stats: { all: 0, pending: 0, approved: 0 }, total: 0 } })
    }
  })
  await h.load()
  const html = await h.render()
  assert.match(html, /dna-state is-empty/)
  assert.match(html, /还没有请假记录/)
  assert.match(html, /需要请假时，提前在这里提交申请/)
  assert.match(html, /新建请假/)
  assert.equal((html.match(/新建/g) || []).length, 1, "空态仅保留一处新建请假入口")
  h.api.goCreate()
  assert.deepEqual(h.navigations.at(-1), ["navigateTo", { url: "/pages/leave/create" }])
})

test("08 错误态显示 DNA 错误块，重试成功后恢复列表", async (t) => {
  let attempts = 0
  const h = createHarness(t, leaveIndexPage, {
    fetchers: {
      fetchLeaves: async () => {
        attempts += 1
        if (attempts === 1) throw new Error("network")
        return { data: { list: leaveFixtures, stats: { all: 3, pending: 1, approved: 2 }, total: 3 } }
      }
    }
  })
  t.mock.method(console, "warn", () => {})
  await h.load()
  let html = await h.render()
  assert.match(html, /dna-state is-error/)
  assert.match(html, /请假记录加载失败/)
  assert.match(html, /重试/)

  await h.api.handleRetry()
  html = await h.render()
  assert.match(html, /孩子发烧，需要在家观察/)
  assert.equal(attempts, 2)
})

test("10 缺失或非法 id 显示返回列表动作，不发起无效重试", async (t) => {
  const cases = [
    ["缺失", {}],
    ["零值", { id: "0" }],
    ["非数字", { id: "abc" }],
    ["负数", { id: "-1" }],
    ["小数", { id: "1.5" }],
    ["超出安全整数", { id: "9007199254740992" }]
  ]
  for (const [name, query] of cases) {
    await t.test(name, async (t) => {
      let fetches = 0
      const h = createHarness(t, leaveDetailPage, {
        fetchers: {
          fetchLeaveDetail: async () => {
            fetches += 1
            return { data: makeDetail() }
          }
        }
      })
      await h.load(query)
      const html = await h.render()
      assert.match(html, /dna-state is-error/)
      assert.match(html, /返回列表/)
      assert.doesNotMatch(html, />重试</)
      assert.equal(fetches, 0)

      h.api.handleErrorAction()
      assert.deepEqual(h.navigations.at(-1), ["redirectTo", { url: "/pages/leave/index" }])
      assert.equal(fetches, 0)
    })
  }
})

test("专属请假凭证保存先重取签名，下载中身份变化不能写入本地相册", async (t) => {
  const parentSession = {
    version: 1,
    onMediaInvalidated() { return () => {} },
    checkMedia(version) { if (parentSession.version !== version) throw { code: "SESSION_CHANGED" } }
  }
  let fetched = 0
  const downloads = []
  const h = createHarness(t, leaveDetailPage, {
    fetchers: {
      parentSession,
      fetchLeaveDetail: async () => {
        fetched++
        return { data: makeDetail({ attachments: [{ id: 1, file_type: "image", file_url: "photo-" + fetched }] }) }
      }
    },
    uni: {
      downloadFile(options) {
        downloads.push(options.url)
        parentSession.version++
        options.success({ statusCode: 200, tempFilePath: "/tmp/old" })
      }
    }
  })
  await h.load({ id: "101" })
  h.api.openPreview(0)
  await h.api.saveCurrentAttachment()
  assert.deepEqual(downloads, ["photo-2"])
  assert.equal(h.calls.some(([name]) => name === "saveImageToPhotosAlbum"), false)
})

test("10 默认态使用真实 attachments 渲染缩略图，点开可预览并保存", async (t) => {
  const h = createHarness(t, leaveDetailPage)
  await h.load({ id: "101" })
  let html = await h.render()
  assert.match(html, /请假详情/)
  assert.match(html, /<view class="status-card status--pending"/)
  assert.match(html, /<view class="info-card">/)
  assert.match(html, /待审批/)
  assert.match(html, /11月13日 周五/)
  assert.match(html, /11月15日 周日/)
  assert.match(html, /共 3 天/)
  assert.match(html, /就医凭证/)
  assert.match(html, /2 张/)
  assert.match(html, /proof-1\.jpg/)
  assert.match(html, /proof-2\.jpg/)

  h.api.openPreview(1)
  html = await h.render()
  assert.match(html, /proof-2\.jpg/)
  assert.match(html, /保存原图/)
  assert.match(html, /class="viewer" style="top:91px;/)
  h.api.goBack()
  assert.equal(h.api.previewOpen.value, false)
  h.api.openPreview(1)
  await h.api.saveCurrentAttachment()
  assert.ok(h.calls.some(([name, url]) => name === "downloadFile" && url === "https://cdn.test/leave/proof-2.jpg"))
  assert.ok(h.calls.some(([name, path]) => name === "saveImageToPhotosAlbum" && path === "/tmp/leave-proof.jpg"))
  assert.ok(h.toasts.some((toast) => toast.title === "已保存到相册"))
})

test("10 凭证预览失败后刷新签名，保留当前图片索引；刷新失败可显式重试", async (t) => {
  let attempts = 0
  const h = createHarness(t, leaveDetailPage, {
    fetchers: {
      fetchLeaveDetail: async () => {
        attempts += 1
        if (attempts === 2) throw new Error("expired")
        const version = attempts === 1 ? 1 : 3
        return { data: makeDetail({ attachments: [
          { id: 1, file_url: `https://cdn.test/leave/proof-1-v${version}.jpg`, file_type: "image", file_name: "proof-1.jpg", file_size: 1 },
          { id: 2, file_url: `https://cdn.test/leave/proof-2-v${version}.jpg`, file_type: "image", file_name: "proof-2.jpg", file_size: 1 }
        ] }) }
      }
    }
  })
  t.mock.method(console, "warn", () => {})
  await h.load({ id: "101" })
  h.api.openPreview(1)
  h.api.onAttachmentError()
  assert.equal(h.api.previewError.value, true)
  assert.match(await h.render(), /图片暂时无法加载/)
  assert.match(await h.render(), /重新加载/)

  await h.api.refreshAttachmentSignature()
  assert.equal(h.api.previewError.value, true)
  assert.equal(h.api.previewIndex.value, 1)

  await h.api.refreshAttachmentSignature()
  assert.equal(h.api.previewError.value, false)
  assert.equal(h.api.previewIndex.value, 1)
  assert.equal(h.api.currentAttachment.value.file_url, "https://cdn.test/leave/proof-2-v3.jpg")
})

test("10 保存失败后恢复按钮，可再次保存", async (t) => {
  let downloads = 0
  const h = createHarness(t, leaveDetailPage, {
    uni: {
      downloadFile(options) {
        downloads += 1
        if (downloads === 1) options.fail?.({ errMsg: "download fail" })
        else options.success?.({ statusCode: 200, tempFilePath: "/tmp/leave-proof.jpg" })
      }
    }
  })
  await h.load({ id: "101" })
  h.api.openPreview(0)
  await h.api.saveCurrentAttachment()
  assert.equal(h.api.savingAttachment.value, false)
  assert.ok(h.toasts.some((toast) => toast.title === "下载失败，请检查网络"))

  await h.api.saveCurrentAttachment()
  assert.equal(downloads, 2)
  assert.ok(h.toasts.some((toast) => toast.title === "已保存到相册"))
})

test("10 取消态文案与重提引导一致，日期与状态来自详情接口", async (t) => {
  const h = createHarness(t, leaveDetailPage, {
    fetchers: {
      fetchLeaveDetail: async () => ({ data: makeDetail({ status: LEAVE_STATUS.CANCELLED, status_label: "已取消" }) })
    }
  })
  await h.load({ id: "101" })
  const html = await h.render()
  assert.match(html, /已取消/)
  assert.match(html, /你已撤回这次请假，如需请假请重新提交。/)
  assert.match(html, /重新提交/)
  assert.match(html, /会带出原请假信息，可修改后再提交/)
  h.api.handleResubmit()
  const navigation = h.navigations.at(-1)
  assert.equal(navigation[0], "navigateTo")
  const target = new URL(navigation[1].url, "https://parent.test")
  assert.equal(target.pathname, "/pages/leave/create")
  assert.equal(target.searchParams.get("start"), "2026-11-13")
  assert.equal(target.searchParams.get("end"), "2026-11-15")
})

test("10 详情取消后返回列表，onShow 从同一接口源刷新状态与日期", async (t) => {
  const serverLeave = makeDetail({
    start_date: "2026-11-13",
    end_date: "2026-11-15",
    days: 3
  })
  const fetchers = {
    fetchLeaves: async () => ({
      data: {
        list: [{ ...serverLeave }],
        stats: { all: 1, pending: serverLeave.status === LEAVE_STATUS.PENDING ? 1 : 0, approved: 0 },
        total: 1
      }
    }),
    fetchLeaveDetail: async (id) => {
      assert.equal(id, 101)
      return { data: { ...serverLeave } }
    },
    cancelLeave: async (id) => {
      assert.equal(id, 101)
      serverLeave.status = LEAVE_STATUS.CANCELLED
      serverLeave.status_label = "已取消"
      return { data: { ...serverLeave } }
    }
  }
  const indexHarness = createHarness(t, leaveIndexPage, { fetchers })
  const detailHarness = createHarness(t, leaveDetailPage, { fetchers })

  await indexHarness.load()
  assert.match(await indexHarness.render(), /待审批/)
  await detailHarness.load({ id: "101" })
  detailHarness.api.handleCancel()
  await detailHarness.modals.at(-1).success({ confirm: true })
  await flush()
  assert.match(await detailHarness.render(), /已取消/)
  assert.match(await detailHarness.render(), /11月13日 周五/)
  assert.match(await detailHarness.render(), /11月15日 周日/)

  detailHarness.api.goBack()
  assert.deepEqual(detailHarness.navigations.at(-1), ["redirectTo", { url: "/pages/leave/index" }])
  await indexHarness.show()
  const listHtml = await indexHarness.render()
  assert.match(listHtml, /已取消/)
  assert.match(listHtml, /11月13日 ~ 11月15日 · 3 天/)
  const listItem = indexHarness.api.leaves.value[0]
  const detailItem = detailHarness.api.detail.value
  assert.equal(listItem.status, detailItem.status)
  assert.equal(listItem.status_label, detailItem.status_label)
  assert.equal(listItem.start_date, detailItem.start_date)
  assert.equal(listItem.end_date, detailItem.end_date)
  assert.equal(listItem.days, detailItem.days)
})

test("10 待审批撤销成功后本地状态、列表同源标签与重提入口同步更新", async (t) => {
  const h = createHarness(t, leaveDetailPage)
  await h.load({ id: "101" })
  h.api.handleCancel()
  const modal = h.modals.at(-1)
  assert.equal(modal.title, "确认撤回")
  await modal.success({ confirm: true })
  await flush()
  const html = await h.render()
  assert.match(html, /已取消/)
  assert.match(html, /重新提交/)
  assert.equal(h.api.detail.value.status, LEAVE_STATUS.CANCELLED)
  assert.equal(h.api.detail.value.status_label, "已取消")
})

test("10 返回优先回退历史，无历史时回到请假列表", async (t) => {
  const h = createHarness(t, leaveDetailPage)
  await h.load({ id: "101" })
  h.api.goBack()
  assert.deepEqual(h.navigations.at(-1), ["redirectTo", { url: "/pages/leave/index" }])
})
