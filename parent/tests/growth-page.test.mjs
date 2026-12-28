import test from "node:test"
import { parentPageSession } from "./dedicated-fixture.mjs"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { compileScript, compileTemplate, parse } from "@vue/compiler-sfc"
import { compile as compileMiniProgram } from "@dcloudio/uni-mp-compiler"
import * as vue from "vue"
import { renderToString } from "@vue/server-renderer"

import * as time from "../src/utils/time.js"

const vueBindings = Object.fromEntries(
  Object.entries(vue).filter(([key]) => /^[A-Za-z_$][\w$]*$/.test(key))
)

const HERE = dirname(fileURLToPath(import.meta.url))
const PAGE_FILE = join(HERE, "../src/pages/growth/index.vue")
const source = readFileSync(PAGE_FILE, "utf8")
const { descriptor } = parse(source, { filename: PAGE_FILE })
const compiledScript = compileScript(descriptor, { id: "parent-growth-page-test" })
const compiledPage = compiledScript.content
  .replace(/^import\s+[\s\S]*?\s+from\s+["'][^"']+["'];?\s*$/gm, "")
  .replace("export default", "return")
const templateSource = compileTemplate({
  source: descriptor.template.content,
  filename: PAGE_FILE,
  id: "parent-growth-page-test",
  compilerOptions: {
    bindingMetadata: compiledScript.bindings,
    isCustomElement: (tag) => tag === "scroll-view"
  }
}).code
const templateBindings = { ...vueBindings }
const templateImport = templateSource.match(/^import\s*\{([^}]*)\}\s*from\s+["']vue["']/m)
for (const specifier of templateImport?.[1].split(",") || []) {
  const [imported, local] = specifier.trim().split(/\s+as\s+/)
  if (imported) templateBindings[local || imported] = vueBindings[imported]
}
const compiledTemplate = templateSource
  .replace(/^import\s+[\s\S]*?\s+from\s+["'][^"']+["'];?\s*$/gm, "")
  .replace("export function render", "return function render")

// uni-app 只对本次渲染返回的顶层键做差异更新。用真实模板编译器生成数据，
// 保留未提交的旧键，避免仅检查重新生成的 HTML 而漏掉隐藏分支中的旧数据。
const { code: pageRenderCode } = compileMiniProgram(descriptor.template.content, {
  filename: PAGE_FILE,
  prefixIdentifiers: true,
  bindingMetadata: compiledScript.bindings,
  isCustomElement: tag => tag === "scroll-view"
})
const renderPageData = new Function("Vue", pageRenderCode)({
  e: Object.assign, f: vue.renderList, t: vue.toDisplayString, n: vue.normalizeClass,
  o: () => "", p: () => "" // 事件和子组件属性句柄不参与页面数据检查。
})
function miniProgramUpdates(api) {
  const data = {}
  const setup = vue.proxyRefs(api)
  return () => {
    const next = renderPageData({}, [], {}, setup)
    Object.assign(data, JSON.parse(JSON.stringify(next)))
    return JSON.stringify(data)
  }
}

const flush = () => new Promise((resolve) => setImmediate(resolve))
function deferred() {
  let resolve
  let reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const DnaPage = {
  props: ["maxWidth"],
  render() { return vue.h("main", this.$slots.default?.()) }
}
const DnaCard = {
  props: ["padded", "customClass"],
  render() { return vue.h("section", { class: this.customClass }, this.$slots.default?.()) }
}
const DnaButton = {
  props: ["type", "size", "block", "disabled"],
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

function localDate(year, month, day) {
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`
}

for (const phase of ["hide", "unload"]) {
  test("首次无选择，成长页概览已返回但动态迟到时不得写回 " + phase, async t => {
    const pending = deferred()
    const h = createGrowthHarness(t, { initialSid: null, fetchers: {
      fetchParentHomeOverview: async () => ({ data: { current_student: { id: 7, name: "甲" } } }),
      fetchGrowthFeed: async () => pending.promise
    } })
    await h.load()
    h[phase]()
    pending.resolve({ data: { list: [], total: 0 } })
    await flush()
    assert.equal(h.selected(), null)
    assert.equal(h.api.hasLoaded.value, false)
    if (phase === "hide") {
      await h.load()
      assert.equal(h.selected(), 7)
      assert.equal(h.api.hasLoaded.value, true)
    }
  })
}

function createGrowthHarness(t, overrides = {}) {
  let showHandler, hideHandler, unloadHandler
  let pullHandler
  let reachBottomHandler
  let sid = overrides.initialSid === undefined ? 7 : overrides.initialSid
  let revision = 0
  let session = 1
  let modules = overrides.modules ?? ["growth"]
  const calls = []
  const toasts = []
  const navigations = []
  const tabCalls = []
  const titles = []
  const previousUni = globalThis.uni
  globalThis.uni = {
    showToast(options) { toasts.push(options) },
    navigateTo(options) { navigations.push(["navigate", options]) },
    switchTab(options) { navigations.push(["switchTab", options]) },
    setNavigationBarTitle(options) { titles.push(options.title) },
    stopPullDownRefresh() { calls.push(["stopPullDownRefresh"]) }
  }
  t.after(() => {
    if (previousUni === undefined) delete globalThis.uni
    else globalThis.uni = previousUni
  })

  const now = new Date()
  const today = localDate(now.getFullYear(), now.getMonth() + 1, now.getDate())
  const previousMonthDate = new Date(now.getFullYear(), now.getMonth() - 1, 15)
  const previousMonth = localDate(previousMonthDate.getFullYear(), previousMonthDate.getMonth() + 1, 15)
  const records = overrides.records ?? [
    {
      id: 101,
      scope: "individual",
      date: today,
      content: "今天第一次自己系好鞋带",
      title: "契约不存在的标题",
      teacher_note: "契约不存在的老师寄语",
      likes_count: 88,
      media: [1, 2, 3, 4].map((id) => ({
        id,
        file_type: "image",
        file_url: `https://example.com/record-101-${id}.jpg`,
        thumb_url: `https://example.com/record-101-${id}-thumb.jpg`,
        student_ids: [7]
      })),
      comments_count: 2,
      is_liked: false,
      creator: { id: 1, nickname: "王老师", avatar: "" },
      created_at: `${today}T04:10:00Z`
    },
    {
      id: 102,
      scope: "class",
      date: today,
      content: "全班一起去户外观察树叶",
      media: [
        { id: 201, file_type: "image", file_url: "https://example.com/other-child.jpg", student_ids: [8] },
        { id: 202, file_type: "image", file_url: "https://example.com/current-child.jpg", student_ids: [7] },
        { id: 203, file_type: "video", file_url: "https://example.com/current-child.mp4", student_ids: [7] }
      ],
      comments_count: 0,
      is_liked: true,
      creator: { id: 2, nickname: "李老师", avatar: "" },
      created_at: `${today}T05:20:00Z`
    },
    {
      id: 103,
      scope: "class",
      date: previousMonth,
      content: "上月的班级记录",
      media: [{ id: 301, file_type: "image", file_url: "https://example.com/other-child-only.jpg", student_ids: [8] }],
      comments_count: 1,
      is_liked: false,
      creator: { id: 2, nickname: "李老师", avatar: "" },
      created_at: `${previousMonth}T06:00:00Z`
    },
    {
      id: 104,
      scope: "individual",
      date: previousMonth,
      content: "上月的个体记录",
      media: [],
      comments_count: 0,
      is_liked: false,
      creator: { id: 1, nickname: "王老师", avatar: "" },
      created_at: `${previousMonth}T07:00:00Z`
    }
  ]

  const fetchers = {
    parentSession: null,
    ensureLogin: async () => { calls.push(["ensureLogin"]) },
    loadEntitlements: async () => { calls.push(["entitlements"]); return { modules } },
    hasModule: (code) => modules.includes(code),
    getModuleAccess: (code) => modules.includes(code)
      ? { state: overrides.moduleState || "active", read_only: overrides.moduleState === "expired" }
      : { state: "unpurchased", read_only: true },
    canWriteModule: () => overrides.canWrite ?? (overrides.moduleState !== "expired"),
    watchModuleBoundary: () => ({ restart() {}, stop() {} }),
    fetchParentHomeOverview: async (requestedSid) => {
      calls.push(["overview", requestedSid])
      return { data: { current_student: { id: sid, name: "乐乐", class_name: "小一班" } } }
    },
    fetchGrowthFeed: async (params) => {
      calls.push(["feed", params])
      return { data: { list: records, total: records.length, page: params.page, page_size: params.page_size } }
    },
    likeGrowth: async (id) => { calls.push(["like", id]); return { data: { is_liked: true, likes_count: 1 } } },
    unlikeGrowth: async (id) => { calls.push(["unlike", id]); return { data: { is_liked: false, likes_count: 0 } } },
    getToken: () => "test",
    getSessionVersion: () => session,
    getSelectionRevision: () => revision,
    getCurrentStudentId: () => sid,
    syncCurrentStudentFromOverview: (data) => { sid ||= Number(data?.current_student?.id) || null },
    syncTabBar: (index) => tabCalls.push(index),
    createMediaErrorHandler: (reload) => reload,
    ...time,
    ...overrides.fetchers
  }

  const bindings = {
    ...vueBindings,
    onShow(handler) { showHandler = handler },
    onPullDownRefresh(handler) { pullHandler = handler },
    onReachBottom(handler) { reachBottomHandler = handler },
    onHide(handler) { hideHandler = handler },
    onUnload(handler) { unloadHandler = handler },
    DnaPage,
    DnaCard,
    DnaButton,
    DnaStateBlock,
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
    navigations,
    tabCalls,
    titles,
    records,
    render,
    show: () => showHandler?.(),
    hide: () => hideHandler?.(),
    unload: () => unloadHandler?.(),
    selected: () => sid,
    pull: () => pullHandler?.(),
    reachBottom: () => reachBottomHandler?.(),
    load: async () => { showHandler?.(); await flush() },
    setModules: (value) => { modules = value },
    setStudentId: (value) => {
      if (sid && sid !== value) revision++
      sid = value
    },
    switchSession: () => { session++ }
  }
}

for (const change of ["专属撤权", "模块关闭", "切孩等待登录"]) {
  test("小程序页面数据在" + change + "时清除标题、成长记录、照片网格和预览", async t => {
    const parentSession = parentPageSession()
    const h = createGrowthHarness(t, { fetchers: { parentSession } })
    const update = miniProgramUpdates(h.api)
    await h.load()
    const before = update()
    assert.match(before, /乐乐 · 小一班/)
    assert.match(before, /系好鞋带/)
    assert.match(before, /current-child\.mp4/)
    h.api.openPhotoGrid(h.records[0])
    assert.match(update(), /record-101-4-thumb\.jpg/)
    h.api.openPreviewFromGrid(3)
    assert.match(update(), /record-101-4\.jpg/)
    if (change === "专属撤权") {
      parentSession.clear()
    } else if (change === "模块关闭") {
      h.setModules([])
      await h.load()
    } else {
      h.setStudentId(8)
      h.show()
      assert.equal(h.api.isFirstLoading.value, true)
    }
    const snapshot = update()
    const title = h.titles.at(-1)
    await flush() // 保留切孩首帧，再等本轮 onShow 完成。
    assert.doesNotMatch(snapshot, /乐乐|小一班|王老师|系好鞋带|example\.com/)
    assert.equal(title, "成长时光")
  })
}

test("关闭照片层后仅保留时间线中仍使用的照片数据", async t => {
  const h = createGrowthHarness(t)
  const update = miniProgramUpdates(h.api)
  await h.load()
  h.api.openPhotoGrid(h.records[0])
  assert.match(update(), /record-101-4-thumb\.jpg/)
  h.api.closePhotoGrid()
  assert.doesNotMatch(update(), /record-101-4/)
  h.api.openPreview(h.records[0], 3)
  assert.match(update(), /record-101-4\.jpg/)
  h.api.closePreview()
  const closed = update()
  assert.doesNotMatch(closed, /record-101-4/)
  assert.match(closed, /record-101-1-thumb\.jpg/)
})

test("成长页隐藏时撤权不改其他页标题，返回首帧立即恢复通用标题", async t => {
  const parentSession = parentPageSession()
  const h = createGrowthHarness(t, { fetchers: { parentSession } })
  await h.load()
  assert.equal(h.titles.at(-1), "乐乐的成长时光")
  h.hide()
  const count = h.titles.length
  parentSession.clear()
  assert.equal(h.titles.length, count)
  h.show()
  const title = h.titles.at(-1)
  h.unload()
  await flush()
  assert.equal(title, "成长时光")
})

test("专属断网撤下成长列表及预览，不保留孩子姓名和缩略图", async t => {
  const parentSession = parentPageSession()
  const h = createGrowthHarness(t, { fetchers: { parentSession } })
  await h.load()
  h.api.openPreview(h.records[0], 0)
  assert.equal(h.api.preview.value.open, true)
  parentSession.clear()
  assert.equal(h.api.preview.value.open, false)
  assert.deepEqual(h.api.feeds.value, [])
  assert.doesNotMatch(await h.render(), /乐乐|小一班|example\.com/)
})

test("专属成长访问撤销时不再误报列表到底，延迟跳转期间不允许打开任一相册", async t => {
  const parentSession = parentPageSession()
  const h = createGrowthHarness(t, { fetchers: { parentSession } })
  await h.load()
  h.api.setFilter("photo")
  parentSession.clear()
  h.api.goGrowthAlbum()
  h.api.goClassAlbum()
  assert.deepEqual(h.navigations, [])
  const html = await h.render()
  assert.doesNotMatch(html, /换个筛选|上拉加载更多|已经到底了|乐乐|小一班|example\.com/)
  assert.match(html, /请重新确认查看权限/)
  assert.equal(h.titles.at(-1), "成长时光")
})

test("成长筛选无匹配时只在还有页可翻时提示加载，末页不显示矛盾的到底提示", async t => {
  const h = createGrowthHarness(t, { fetchers: {
    fetchGrowthFeed: async ({ page }) => ({
      data: { list: [{ id: 100 + page, scope: "individual", content: "文字" }], total: 2 }
    })
  } })
  await h.load()
  h.api.setFilter("photo")
  assert.match(await h.render(), /换个筛选，或上拉加载更多/)
  await h.api.loadMore()
  const html = await h.render()
  assert.match(html, /换个筛选试试/)
  assert.doesNotMatch(html, /上拉加载更多|已经到底了/)
  h.api.setFilter("all")
  assert.match(await h.render(), /已经到底了/)
})

test("多孩首次进入成长页先等概览，仅按当前孩子读取首屏、翻页和进入详情", async t => {
  const overview = deferred()
  const requests = []
  const a = { id: 101, scope: "individual", content: "甲的记录" }
  const b = { id: 102, scope: "individual", content: "乙的记录" }
  const h = createGrowthHarness(t, { initialSid: null, fetchers: {
    fetchParentHomeOverview: async () => overview.promise,
    fetchGrowthFeed: async params => {
      requests.push(params)
      const list = params.student_id === 7 ? [params.page === 1 ? a : { ...a, id: 103 }] : [b, a]
      return { data: { list, total: 2 } }
    }
  } })
  await h.load()
  assert.deepEqual(requests, [])
  overview.resolve({ data: { current_student: { id: 7, name: "甲" }, students: [{ id: 7 }, { id: 8 }] } })
  await flush()
  assert.equal(h.selected(), 7)
  assert.match(await h.render(), /甲的记录/)
  assert.doesNotMatch(await h.render(), /乙的记录/)
  await h.reachBottom()
  assert.deepEqual(requests, [
    { page: 1, page_size: 20, student_id: 7 },
    { page: 2, page_size: 20, student_id: 7 }
  ])
  assert.deepEqual(h.api.feeds.value.map(record => record.id), [101, 103])
  h.api.goDetail(h.api.feeds.value[0].id)
  assert.deepEqual(h.navigations, [["navigate", { url: "/pages/growth/detail?id=101" }]])
})

for (const stage of ["概览", "成长流"]) {
  test("首次加载等待" + stage + "时另一入口已选乙，旧请求不得继续或落盘", async t => {
    t.mock.method(console, "warn", () => {})
    const gate = deferred()
    const requests = []
    const h = createGrowthHarness(t, { initialSid: null, fetchers: {
      fetchParentHomeOverview: async id => {
        if (stage === "概览") await gate.promise
        return { data: { current_student: { id: id || 7, name: id ? "乙" : "甲" } } }
      },
      fetchGrowthFeed: async params => {
        requests.push(params.student_id)
        if (stage === "成长流") await gate.promise
        return { data: { list: [{ id: params.student_id, content: "孩子" + params.student_id }] } }
      }
    } })
    await h.load()
    assert.equal(h.selected(), null)
    h.setStudentId(8)
    gate.resolve()
    await flush()
    assert.equal(h.selected(), 8)
    assert.deepEqual(requests, stage === "概览" ? [] : [7])
    assert.doesNotMatch(await h.render(), /甲|孩子7/)
    assert.match(await h.render(), /重试/)
    await h.api.handleRetry()
    assert.match(await h.render(), /孩子8/)
  })
}

for (const change of ["换会话", "切回"]) {
  test("已选孩子并行取概览与成长流，同编号" + change + "时旧响应无效", async t => {
    t.mock.method(console, "warn", () => {})
    const gate = deferred()
    const h = createGrowthHarness(t, { fetchers: {
      fetchParentHomeOverview: async () => gate.promise
    } })
    await h.load()
    assert.deepEqual(h.calls.find(([name]) => name === "feed")[1], { page: 1, page_size: 20, student_id: 7 })
    if (change === "换会话") h.switchSession()
    else {
      h.setStudentId(8)
      h.setStudentId(7)
    }
    gate.resolve({ data: { current_student: { id: 7, name: "甲" } } })
    await flush()
    assert.equal(h.api.feeds.value.length, 0)
    assert.match(await h.render(), /重试/)
  })
}

test("首次选择重试时离页，旧请求不得继续取流、落盘或弹成功提示", async t => {
  t.mock.method(console, "warn", () => {})
  const gate = deferred()
  let attempts = 0
  const h = createGrowthHarness(t, { initialSid: null, fetchers: {
    fetchParentHomeOverview: async () => {
      if (++attempts === 1) throw new Error("network")
      return gate.promise
    }
  } })
  await h.load()
  const retry = h.api.handleRetry()
  await flush()
  h.hide()
  gate.resolve({ data: { current_student: { id: 7 } } })
  await retry
  assert.equal(h.calls.some(([name]) => name === "feed"), false)
  assert.equal(h.selected(), null)
  assert.deepEqual(h.toasts, [])
})

test("成长时光迁移到 B 页头、筛选与时间线，并隐藏契约缺失字段", async (t) => {
  const harness = createGrowthHarness(t)
  await harness.load()
  const html = await harness.render()

  assert.match(source, /import DnaPage from "@\/dna\/DnaPage\.vue"/)
  assert.match(source, /import DnaCard from "@\/dna\/DnaCard\.vue"/)
  assert.match(source, /import DnaButton from "@\/dna\/DnaButton\.vue"/)
  assert.match(source, /import DnaStateBlock from "@\/dna\/DnaStateBlock\.vue"/)
  assert.match(html, /成长时光/)
  assert.match(html, /乐乐 · 小一班/)
  assert.match(html, /成长相册/)
  assert.match(html, />\s*班级相册\s*<\/button>/)
  assert.match(html, /全部/)
  assert.match(html, /本月/)
  assert.match(html, /有照片/)
  assert.match(html, /只看孩子/)
  assert.match(html, /今天第一次自己系好鞋带/)
  assert.match(html, /全班一起去户外观察树叶/)
  assert.match(html, /王老师/)
  assert.match(html, /2条评论|2 条评论/)
  assert.match(html, />评论</)
  assert.doesNotMatch(html, /写一句/)
  assert.ok(html.includes(`王老师 · ${time.formatClock(harness.records[0].created_at)}`))
  assert.doesNotMatch(html, new RegExp(`王老师 · ${time.formatDateLabel(harness.records[0].date)} ${time.formatClock(harness.records[0].created_at)}`))
  assert.doesNotMatch(html, /契约不存在的标题|契约不存在的老师寄语|本学期|获得奖章|出勤率/)
  assert.doesNotMatch(html, />88</)
  assert.doesNotMatch(source, /PageShell|remixicon|\$dna-[A-Za-z]|bottom-space="176rpx"/)
  assert.doesNotMatch(source, /rgba?\(|#[0-9a-f]{3,8}\b/i)
  assert.doesNotMatch(source, /box-shadow\s*:|\$gradient-brand/)
})

test("成长模块未开通时显示授权锁，不请求或渲染成长流", async (t) => {
  const harness = createGrowthHarness(t, { modules: [] })
  await harness.load()
  const html = await harness.render()

  assert.match(html, /dna-state is-empty/)
  assert.match(html, /成长时光未开通/)
  assert.match(html, /本园暂未开通成长记录功能/)
  assert.doesNotMatch(html, /今天第一次自己系好鞋带|筛选|成长相册/)
  assert.equal(harness.calls.some(([name]) => name === "feed"), false)
  assert.equal(harness.api.locked.value, true)
})

test("全班媒体按当前孩子过滤，本月、有照片与只看孩子筛选使用真实字段", async (t) => {
  const harness = createGrowthHarness(t)
  await harness.load()
  const classRecord = harness.records.find(item => item.id === 102)

  assert.deepEqual(harness.api.mediaFor(classRecord).map(media => media.id), [202, 203])
  const initialHtml = await harness.render()
  assert.match(initialHtml, /current-child\.jpg/)
  assert.doesNotMatch(initialHtml, /other-child\.jpg/)

  harness.api.setFilter("photo")
  assert.deepEqual(harness.api.filteredFeeds.value.map(item => item.id), [101, 102])

  harness.api.setFilter("month")
  assert.deepEqual(harness.api.filteredFeeds.value.map(item => item.id), [101, 102])

  harness.api.setFilter("individual")
  assert.deepEqual(harness.api.filteredFeeds.value.map(item => item.id), [101, 102, 104])

  harness.api.setFilter("all")
  assert.deepEqual(harness.api.filteredFeeds.value.map(item => item.id), [101, 102, 103, 104])
})

test("点赞连点只发一次请求，并以服务端返回结果驱动状态", async (t) => {
  const pending = deferred()
  let likeCalls = 0
  const harness = createGrowthHarness(t, {
    fetchers: {
      likeGrowth: async () => {
        likeCalls += 1
        return pending.promise
      }
    }
  })
  await harness.load()
  const item = harness.api.feeds.value.find(record => record.id === 101)

  const first = harness.api.toggleLike(item)
  const second = harness.api.toggleLike(item)
  await flush()

  assert.equal(likeCalls, 1)
  assert.equal(item.is_liked, false)
  assert.equal(harness.api.likePending.value.has(101), true)
  assert.match(await harness.render(), /like-btn[^>]*disabled/)

  pending.resolve({ data: { is_liked: true, likes_count: 99 } })
  await Promise.all([first, second])

  assert.equal(harness.api.feeds.value.find(record => record.id === 101).is_liked, true)
  assert.equal(harness.api.likePending.value.has(101), false)
  const html = await harness.render()
  assert.match(html, /已点赞/)
  assert.doesNotMatch(html, />99</)
})

for (const phase of ["切孩", "隐藏", "卸载"]) {
  test(phase + "后旧点赞不改同编号记录、不占用或解锁新请求、不弹旧错误", async t => {
    t.mock.method(console, "warn", () => {})
    const first = deferred()
    const second = deferred()
    let calls = 0
    const h = createGrowthHarness(t, { fetchers: {
      likeGrowth: async () => ++calls === 1 ? first.promise : second.promise
    } })
    await h.load()
    const oldLike = h.api.toggleLike(h.api.feeds.value[0])
    if (phase === "卸载") {
      h.unload()
      first.reject(new Error("旧错误"))
      await oldLike
      assert.deepEqual(h.toasts, [])
      return
    }
    if (phase === "隐藏") h.hide()
    else h.setStudentId(8)
    await h.load()
    const newLike = h.api.toggleLike(h.api.feeds.value[0])
    assert.equal(calls, 2)
    first.resolve({ data: { is_liked: true } })
    await oldLike
    assert.equal(h.api.feeds.value[0].is_liked, false)
    assert.equal(h.api.likePending.value.has(101), true)
    second.resolve({ data: { is_liked: true } })
    await newLike
    assert.equal(h.api.feeds.value[0].is_liked, true)
    assert.equal(h.api.likePending.value.has(101), false)
  })
}

test("点赞被拒绝后，更早开始的刷新不能重新显示已撤下的记录", async t => {
  t.mock.method(console, "warn", () => {})
  const gate = deferred()
  let refreshing = false
  const h = createGrowthHarness(t, { fetchers: {
    fetchGrowthFeed: async () => {
      if (refreshing) await gate.promise
      return { data: { list: [{ id: 101, content: "已撤下记录" }], total: 1 } }
    },
    likeGrowth: async () => { throw { code: 40300 } }
  } })
  await h.load()
  refreshing = true
  const refresh = h.pull()
  await flush()
  await h.api.toggleLike(h.api.feeds.value[0])
  assert.equal(h.api.feeds.value.length, 0)
  gate.resolve()
  await refresh
  assert.doesNotMatch(await h.render(), /已撤下记录/)
  assert.match(await h.render(), /重试/)
  assert.equal(h.api.loading.value, false)
})

test("照片查看器在当前孩子的照片内翻页，更多照片先进入全量照片层", async (t) => {
  const harness = createGrowthHarness(t)
  await harness.load()
  const record = harness.api.feeds.value.find(item => item.id === 101)

  harness.api.openPreview(record, 0)
  let html = await harness.render()
  assert.match(html, /photo-sheet/)
  assert.match(html, /照片 1 \/ 4/)
  assert.match(html, /record-101-1\.jpg/)
  assert.match(html, /王老师/)
  assert.doesNotMatch(html, /契约不存在的标题/)

  harness.api.stepPreview(1)
  html = await harness.render()
  assert.match(html, /照片 2 \/ 4/)
  assert.match(html, /record-101-2\.jpg/)

  harness.api.stepPreview(-1)
  harness.api.stepPreview(-1)
  html = await harness.render()
  assert.match(html, /照片 4 \/ 4/)

  harness.api.closePreview()
  assert.doesNotMatch(await harness.render(), /photo-sheet/)

  harness.api.openPhotoGrid(record)
  html = await harness.render()
  assert.match(html, /全部照片 · 4 张/)
  harness.api.openPreviewFromGrid(2)
  html = await harness.render()
  assert.equal(harness.api.photoGrid.value.open, false)
  assert.match(html, /照片 3 \/ 4/)
  assert.match(html, /record-101-3\.jpg/)
})

test("加载更多追加下一页，防重请求并在结束后不再翻页", async (t) => {
  const today = time.formatYmd(new Date())
  const firstRecord = {
    id: 901,
    scope: "individual",
    date: today,
    content: "第一页成长记录",
    media: [],
    comments_count: 0,
    is_liked: false,
    creator: { nickname: "王老师" },
    created_at: `${today}T01:00:00Z`
  }
  const secondRecord = { ...firstRecord, id: 902, content: "第二页成长记录" }
  const pending = deferred()
  const requests = []
  const harness = createGrowthHarness(t, {
    records: [firstRecord],
    fetchers: {
      fetchGrowthFeed: async (params) => {
        requests.push(params)
        if (params.page === 1) return { data: { list: [firstRecord], total: 2 } }
        return pending.promise
      }
    }
  })
  await harness.load()
  assert.match(await harness.render(), /上拉加载更多/)

  const loadingMore = harness.reachBottom()
  await harness.reachBottom()
  await flush()
  assert.deepEqual(requests.map(params => params.page), [1, 2])

  pending.resolve({ data: { list: [secondRecord], total: 2 } })
  await loadingMore
  const html = await harness.render()
  assert.deepEqual(harness.api.feeds.value.map(item => item.id), [901, 902])
  assert.equal(harness.api.page.value, 2)
  assert.equal(harness.api.hasMore.value, false)
  assert.match(html, /第一页成长记录/)
  assert.match(html, /第二页成长记录/)
  assert.match(html, /已经到底了/)

  await harness.api.loadMore()
  assert.deepEqual(requests.map(params => params.page), [1, 2])
})

for (const stage of ["请求前切孩", "在途切孩", "在途撤权", "在途隐藏"]) {
  test("成长分页" + stage + "不能发出旧操作或混排两名孩子的记录", async t => {
    t.mock.method(console, "warn", () => {})
    const page2 = deferred()
    const requests = []
    const h = createGrowthHarness(t, { fetchers: {
      fetchGrowthFeed: async params => {
        requests.push([params.page, params.student_id])
        if (params.page === 2) return page2.promise
        return { data: { list: [{ id: 101, content: "首屏" + params.student_id }], total: 2 } }
      }
    } })
    await h.load()
    if (stage === "请求前切孩") h.setStudentId(8)
    const loading = h.reachBottom()
    if (stage === "在途切孩") h.setStudentId(8)
    if (stage === "在途隐藏") h.hide()
    if (stage === "在途撤权") page2.reject({ code: 40300 })
    else page2.resolve({ data: { list: [{ id: 102, content: "旧分页" }], total: 2 } })
    await loading
    assert.doesNotMatch(await h.render(), /旧分页/)
    if (stage === "在途隐藏") {
      await h.reachBottom()
      assert.deepEqual(requests, [[1, 7], [2, 7]])
      return
    }
    assert.doesNotMatch(await h.render(), /首屏7/)
    if (stage === "请求前切孩") assert.deepEqual(requests, [[1, 7]])
    else assert.deepEqual(requests, [[1, 7], [2, 7]])
    assert.match(await h.render(), /重试/)
  })
}

test("选孩变化后旧卡片不能再带新孩子去看详情或发出点赞", async t => {
  const h = createGrowthHarness(t)
  await h.load()
  const record = h.api.feeds.value[0]
  h.setStudentId(8)
  h.api.goDetail(record.id)
  await h.api.toggleLike(record)
  assert.deepEqual(h.navigations, [])
  assert.equal(h.calls.some(([name]) => name === "like"), false)
  assert.equal(h.api.feeds.value.length, 0)
})

test("刷新失败保留旧内容并显示行内重试，重试成功后清除错误", async (t) => {
  t.mock.method(console, "warn", () => {})
  const today = time.formatYmd(new Date())
  const record = {
    id: 903,
    scope: "individual",
    date: today,
    content: "刷新前已经加载的成长记录",
    media: [],
    comments_count: 0,
    is_liked: false,
    creator: { nickname: "王老师" },
    created_at: `${today}T02:00:00Z`
  }
  let attempts = 0
  const harness = createGrowthHarness(t, {
    records: [record],
    fetchers: {
      fetchGrowthFeed: async () => {
        attempts += 1
        if (attempts === 2) throw new Error("network")
        return { data: { list: [record], total: 1 } }
      }
    }
  })
  await harness.load()
  await harness.api.loadData()
  const failedHtml = await harness.render()

  assert.match(failedHtml, /刷新前已经加载的成长记录/)
  assert.match(failedHtml, /刷新失败，已保留上次内容/)
  assert.doesNotMatch(failedHtml, /dna-state is-error/)

  await harness.api.handleRetry()
  const recoveredHtml = await harness.render()
  assert.match(recoveredHtml, /刷新前已经加载的成长记录/)
  assert.doesNotMatch(recoveredHtml, /刷新失败，已保留上次内容/)
  assert.equal(attempts, 3)
  assert.ok(harness.toasts.some(toast => toast.title === "已重新加载"))
})

test("首载显示静态骨架，首次失败进入错误态，重试成功后恢复", async (t) => {
  t.mock.method(console, "warn", () => {})
  const pending = deferred()
  const today = time.formatYmd(new Date())
  const record = {
    id: 904,
    scope: "individual",
    date: today,
    content: "重试后加载的成长记录",
    media: [],
    comments_count: 0,
    is_liked: false,
    creator: { nickname: "王老师" },
    created_at: `${today}T03:00:00Z`
  }
  let attempts = 0
  const harness = createGrowthHarness(t, {
    records: [record],
    fetchers: {
      fetchGrowthFeed: async () => {
        attempts += 1
        if (attempts === 1) return pending.promise
        return { data: { list: [record], total: 1 } }
      }
    }
  })

  harness.show()
  await flush()
  const loadingHtml = await harness.render()
  assert.match(loadingHtml, /skeleton-list/)
  assert.match(loadingHtml, /skel-photo/)
  assert.doesNotMatch(loadingHtml, /dna-state is-empty|dna-state is-error|重试后加载的成长记录/)

  pending.reject(new Error("network"))
  await flush()
  const failedHtml = await harness.render()
  assert.match(failedHtml, /dna-state is-error/)
  assert.match(failedHtml, /成长时光加载失败/)
  assert.doesNotMatch(failedHtml, /skeleton-list|dna-state is-empty/)

  await harness.api.handleRetry()
  const recoveredHtml = await harness.render()
  assert.match(recoveredHtml, /重试后加载的成长记录/)
  assert.doesNotMatch(recoveredHtml, /skeleton-list|dna-state is-error/)
})

test("空态保留班级相册入口，不显示筛选或伪记录", async (t) => {
  const harness = createGrowthHarness(t, { records: [] })
  await harness.load()
  const html = await harness.render()

  assert.match(html, /dna-state is-empty/)
  assert.match(html, /还没有成长记录/)
  assert.match(html, /老师记录下孩子在园的瞬间后，会出现在这里。/)
  assert.match(html, /看看班级相册/)
  assert.doesNotMatch(html, /filter-chip|record-card|上拉加载更多/)

  harness.api.goClassAlbum()
  assert.deepEqual(harness.navigations.at(-1), [
    "navigate",
    { url: "/pages/album/index" }
  ])
})

test("onShow 与下拉刷新重新加载，详情和两个相册入口使用正确路由", async (t) => {
  const harness = createGrowthHarness(t)
  await harness.load()
  await harness.load()
  await harness.pull()

  assert.deepEqual(harness.tabCalls, [1, 1])
  assert.equal(harness.calls.filter(([name]) => name === "feed").length, 3)
  assert.equal(harness.calls.filter(([name]) => name === "stopPullDownRefresh").length, 3)

  harness.api.goDetail(101)
  harness.api.goGrowthAlbum()
  harness.api.goClassAlbum()
  assert.deepEqual(harness.navigations, [
    ["navigate", { url: "/pages/growth/detail?id=101" }],
    ["navigate", { url: "/pages/growth/album" }],
    ["navigate", { url: "/pages/album/index" }]
  ])
})

test("加载更多失败保留首屏并可重试同一页", async (t) => {
  t.mock.method(console, "warn", () => {})
  const today = time.formatYmd(new Date())
  const firstRecord = {
    id: 905,
    scope: "individual",
    date: today,
    content: "分页失败前的首屏记录",
    media: [],
    comments_count: 0,
    is_liked: false,
    creator: { nickname: "王老师" },
    created_at: `${today}T04:00:00Z`
  }
  const secondRecord = { ...firstRecord, id: 906, content: "重试同一页后的记录" }
  const requests = []
  let page2Attempts = 0
  const harness = createGrowthHarness(t, {
    records: [firstRecord],
    fetchers: {
      fetchGrowthFeed: async (params) => {
        requests.push(params.page)
        if (params.page === 1) return { data: { list: [firstRecord], total: 2 } }
        page2Attempts += 1
        if (page2Attempts === 1) throw new Error("network")
        return { data: { list: [secondRecord], total: 2 } }
      }
    }
  })
  await harness.load()
  await harness.api.loadMore()
  const failedHtml = await harness.render()

  assert.match(failedHtml, /分页失败前的首屏记录/)
  assert.match(failedHtml, /加载更多失败，点击重试/)
  assert.equal(harness.api.page.value, 1)

  await harness.api.loadMore()
  const recoveredHtml = await harness.render()
  assert.match(recoveredHtml, /分页失败前的首屏记录/)
  assert.match(recoveredHtml, /重试同一页后的记录/)
  assert.deepEqual(requests, [1, 2, 2])
})

test("切换当前孩子后先清除旧孩子快照，再展示新孩子结果", async (t) => {
  t.mock.method(console, "warn", () => {})
  const pending = deferred()
  const today = time.formatYmd(new Date())
  const childSevenRecord = {
    id: 907,
    scope: "individual",
    date: today,
    content: "乐乐的旧快照",
    media: [],
    comments_count: 0,
    is_liked: false,
    creator: { nickname: "王老师" },
    created_at: `${today}T05:00:00Z`
  }
  const childEightRecord = { ...childSevenRecord, id: 908, content: "朵朵的新快照" }
  let feedCalls = 0
  const harness = createGrowthHarness(t, {
    records: [childSevenRecord],
    fetchers: {
      fetchGrowthFeed: async () => {
        feedCalls += 1
        if (feedCalls === 1) return { data: { list: [childSevenRecord], total: 1 } }
        return pending.promise
      }
    }
  })
  await harness.load()
  assert.match(await harness.render(), /乐乐的旧快照/)

  harness.setStudentId(8)
  harness.show()
  await flush()
  const loadingHtml = await harness.render()
  assert.match(loadingHtml, /skeleton-list/)
  assert.doesNotMatch(loadingHtml, /乐乐的旧快照/)

  pending.resolve({ data: { list: [childEightRecord], total: 1 } })
  await flush()
  const recoveredHtml = await harness.render()
  assert.match(recoveredHtml, /朵朵的新快照/)
  assert.doesNotMatch(recoveredHtml, /乐乐的旧快照/)
})

for (const failure of ["重选", "403", "概览返回其他孩子"]) {
  test("刷新时" + failure + "立即撤下旧孩子记录和照片，不再无参回退", async t => {
    t.mock.method(console, "warn", () => {})
    let denied = false
    const h = createGrowthHarness(t, { fetchers: {
      fetchParentHomeOverview: async id => {
        if (!denied) return { data: { current_student: { id, name: "旧孩子" } } }
        if (failure === "重选") {
          h.setStudentId(null)
          throw { code: "STUDENT_SELECTION_REQUIRED" }
        }
        if (failure === "403") throw { code: 40300 }
        return { data: { current_student: { id: 8, name: "乙" } } }
      }
    } })
    await h.load()
    h.api.openPreview(h.api.feeds.value[0], 0)
    denied = true
    await h.pull()
    assert.equal(h.api.feeds.value.length, 0)
    assert.equal(h.api.preview.value.open, false)
    assert.doesNotMatch(await h.render(), /旧孩子|系好鞋带|record-101-1|已保留上次内容/)
    assert.equal(h.titles.at(-1), "成长时光")
    assert.equal(h.selected(), failure === "重选" ? null : 7)
    assert.deepEqual(h.calls.filter(([name]) => name === "feed").map(([, p]) => p.student_id), [7, 7])
  })
}

test("切孩后等待登录时就撤下旧快照，不能在失败后保留旧孩子", async t => {
  t.mock.method(console, "warn", () => {})
  const gate = deferred()
  let wait = false
  const h = createGrowthHarness(t, { fetchers: { ensureLogin: async () => wait ? gate.promise : true } })
  await h.load()
  h.setStudentId(8)
  wait = true
  h.show()
  assert.doesNotMatch(await h.render(), /乐乐|系好鞋带/)
  gate.reject(new Error("network"))
  await flush()
  assert.match(await h.render(), /成长时光加载失败/)
  assert.equal(h.api.feeds.value.length, 0)
})

test("功能授权关闭时同时关闭已打开的照片层，不残留媒体", async (t) => {
  const harness = createGrowthHarness(t)
  await harness.load()
  harness.api.openPreview(harness.records[0], 0)
  assert.equal(harness.api.preview.value.open, true)

  harness.setModules([])
  await harness.api.loadData()
  const html = await harness.render()

  assert.equal(harness.api.locked.value, true)
  assert.equal(harness.api.preview.value.open, false)
  assert.equal(harness.api.photoGrid.value.open, false)
  assert.match(html, /成长时光未开通/)
  assert.doesNotMatch(html, /photo-sheet|record-101-1\.jpg/)
})

test("概览缺少合法孩子或与名单矛盾时不请求成长流、不落盘，重试可恢复", async t => {
  t.mock.method(console, "warn", () => {})
  let overview
  const h = createGrowthHarness(t, { initialSid: null, fetchers: {
    fetchParentHomeOverview: async () => ({ data: overview })
  } })
  for (const data of [
    {}, { current_student: { id: null } }, { current_student: { id: 0 } },
    { current_student: { id: -7 } }, { current_student: { id: 1.5 } },
    { current_student: { id: Number.MAX_SAFE_INTEGER + 1 } },
    { current_student: { id: 7 }, students: [{ id: 8 }] }
  ]) {
    overview = data
    await h.load()
    assert.equal(h.selected(), null)
    assert.equal(h.calls.some(([name]) => name === "feed"), false)
    assert.equal(h.api.feeds.value.length, 0)
    assert.match(await h.render(), /成长时光加载失败/)
    await h.reachBottom()
  }
  overview = { current_student: { id: 7 } }
  await h.api.handleRetry()
  assert.equal(h.selected(), 7)
  assert.equal(h.calls.filter(([name]) => name === "feed").length, 1)
})

test("缺少当前孩子时全班媒体 fail-closed，只看孩子不保留班级记录", async (t) => {
  const harness = createGrowthHarness(t, { initialSid: null })
  // 单独验证筛选器的兜底逻辑，真实首载拿不到孩子时不会再请求这些记录。
  harness.api.feeds.value = harness.records
  const classRecord = harness.records.find(item => item.id === 102)

  assert.deepEqual(harness.api.mediaFor(classRecord), [])
  harness.api.setFilter("individual")
  assert.deepEqual(harness.api.filteredFeeds.value.map(item => item.id), [101, 104])
  harness.api.setFilter("photo")
  assert.deepEqual(harness.api.filteredFeeds.value.map(item => item.id), [101])
})

test("有照片筛选按真实媒体数量包含纯视频记录", async (t) => {
  const today = time.formatYmd(new Date())
  const videoRecord = {
    id: 906,
    scope: "individual",
    date: today,
    content: "只有视频的成长记录",
    media: [{ id: 601, file_type: "video", file_url: "https://example.com/video.mp4", student_ids: [7] }],
    comments_count: 0,
    is_liked: false,
    creator: { nickname: "王老师" },
    created_at: `${today}T06:00:00Z`
  }
  const harness = createGrowthHarness(t, { records: [videoRecord] })
  await harness.load()
  harness.api.setFilter("photo")

  assert.deepEqual(harness.api.filteredFeeds.value.map(item => item.id), [906])
})

test("照片层在刷新后使用新签名 URL，不保留旧媒体快照", async (t) => {
  const today = time.formatYmd(new Date())
  let version = 0
  const harness = createGrowthHarness(t, {
    fetchers: {
      fetchGrowthFeed: async () => {
        version += 1
        return {
          data: {
            total: 1,
            list: [{
              id: 907,
              scope: "individual",
              date: today,
              content: "签名 URL 会刷新的记录",
              media: [{
                id: 701,
                file_type: "image",
                file_url: `https://example.com/photo-v${version}.jpg`,
                student_ids: [7]
              }],
              comments_count: 0,
              is_liked: false,
              creator: { nickname: "王老师" },
              created_at: `${today}T07:00:00Z`
            }]
          }
        }
      }
    }
  })
  await harness.load()
  harness.api.openPreview(harness.api.feeds.value[0], 0)
  await harness.api.loadData()
  let html = await harness.render()
  assert.match(html, /photo-v2\.jpg/)
  assert.doesNotMatch(html, /photo-v1\.jpg/)

  harness.api.closePreview()
  harness.api.openPhotoGrid(harness.api.feeds.value[0])
  await harness.api.loadData()
  html = await harness.render()
  assert.match(html, /photo-v3\.jpg/)
  assert.doesNotMatch(html, /photo-v2\.jpg/)
})

test("迟到刷新不得用旧 is_liked 快照覆盖已完成点赞", async (t) => {
  const pendingFeed = deferred()
  const today = time.formatYmd(new Date())
  const record = {
    id: 908,
    scope: "individual",
    date: today,
    content: "点赞与刷新竞争的记录",
    media: [],
    comments_count: 0,
    is_liked: false,
    creator: { nickname: "王老师" },
    created_at: `${today}T08:00:00Z`
  }
  let feedCalls = 0
  const harness = createGrowthHarness(t, {
    records: [record],
    fetchers: {
      fetchGrowthFeed: async () => {
        feedCalls += 1
        if (feedCalls === 1) return { data: { list: [record], total: 1 } }
        return pendingFeed.promise
      },
      likeGrowth: async () => ({ data: { is_liked: true, likes_count: 1 } })
    }
  })
  await harness.load()

  const refreshing = harness.api.loadData()
  await flush()
  await harness.api.toggleLike(harness.api.feeds.value[0])
  assert.equal(harness.api.feeds.value[0].is_liked, true)

  pendingFeed.resolve({ data: { list: [record], total: 1 } })
  await refreshing

  assert.equal(harness.api.feeds.value[0].is_liked, true)
})

test("TC-NEW-ENT-0028 到期后历史流仍渲染，点赞入口禁用且不发写请求", async (t) => {
  const harness = createGrowthHarness(t, { moduleState: "expired", canWrite: false })
  await harness.load()
  const html = await harness.render()

  assert.match(html, /成长记录已到期/)
  assert.match(html, /今天第一次自己系好鞋带/)
  assert.match(html, /仅可查看/)
  assert.match(html, /disabled/)
  await harness.api.toggleLike(harness.api.feeds.value[0])
  assert.equal(harness.calls.some(([name]) => name === "like" || name === "unlike"), false)
})

test("TC-NEW-ENT-0030 parent growth onShow force refresh restores write after renewal", async (t) => {
  let state = "active"
  let boundaryCallback
  const forced = []
  const harness = createGrowthHarness(t, {
    fetchers: {
      loadEntitlements: async (force) => { forced.push(force); return { modules: ["growth"] } },
      getModuleAccess: () => ({ state, read_only: state === "expired" }),
      canWriteModule: () => state === "active",
      watchModuleBoundary: (_code, callback) => {
        boundaryCallback = callback
        return { restart() {}, stop() {} }
      }
    }
  })
  await harness.load()
  assert.equal(harness.api.canWrite.value, true)

  state = "expired"
  boundaryCallback()
  assert.equal(harness.api.readOnly.value, true)
  assert.equal(harness.api.canWrite.value, false)

  state = "active"
  await harness.load()
  assert.deepEqual(forced, [true, true])
  assert.equal(harness.api.readOnly.value, false)
  assert.equal(harness.api.canWrite.value, true)
  await harness.api.toggleLike(harness.api.feeds.value[0])
  assert.equal(harness.calls.some(([name]) => name === "like"), true)
})
