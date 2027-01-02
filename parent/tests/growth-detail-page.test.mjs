import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { compileScript, compileTemplate, parse } from "@vue/compiler-sfc"
import * as vue from "vue"
import { renderToString } from "@vue/server-renderer"

import * as time from "../src/utils/time.js"
import { relationLabel } from "../src/utils/relation.js"
import { parentPageSession } from "./dedicated-fixture.mjs"

const vueBindings = Object.fromEntries(
  Object.entries(vue).filter(([key]) => /^[A-Za-z_$][\w$]*$/.test(key))
)

const HERE = dirname(fileURLToPath(import.meta.url))
const PAGE_FILE = join(HERE, "../src/pages/growth/detail.vue")
const PRD_FILE = join(HERE, "../../docs/product/prd/pages/parent-12-growth-detail.md")
const source = readFileSync(PAGE_FILE, "utf8")
const prd = readFileSync(PRD_FILE, "utf8")
const { descriptor } = parse(source, { filename: PAGE_FILE })
const compiledScript = compileScript(descriptor, { id: "parent-growth-detail-page-test" })
const compiledPage = compiledScript.content
  .replace(/^import\s+[\s\S]*?\s+from\s+["'][^"']+["'];?\s*$/gm, "")
  .replace("export default", "return")
const templateSource = compileTemplate({
  source: descriptor.template.content,
  filename: PAGE_FILE,
  id: "parent-growth-detail-page-test",
  compilerOptions: {
    bindingMetadata: compiledScript.bindings,
    isCustomElement: (tag) => ["swiper", "swiper-item", "video"].includes(tag)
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

const PageShell = {
  props: ["maxWidth", "bottomSpace"],
  render() {
    return vue.h("main", { "data-page-shell": "" }, [
      this.$slots.default?.(),
      this.$slots.bottom?.()
    ])
  }
}
const DnaPage = {
  props: ["bottomSpace", "maxWidth", "padded", "safeBottom"],
  render() {
    return vue.h("main", { "data-dna-page": "", "data-bottom-space": this.bottomSpace }, [
      this.$slots.default?.(),
      this.$slots.bottom?.()
    ])
  }
}
const DnaCard = {
  props: ["variant", "padded", "customClass"],
  render() { return vue.h("section", { "data-dna-card": "" }, this.$slots.default?.()) }
}
const DnaButton = {
  props: ["type", "size", "block", "disabled", "pill"],
  emits: ["click"],
  render() {
    return vue.h("button", { "data-dna-button": "", disabled: this.disabled }, this.$slots.default?.())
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

const baseDetail = {
  id: 101,
  target_type: 1,
  date: "2026-11-12",
  created_at: "2026-11-12T01:20:00Z",
  title: "契约不存在的标题",
  location: "契约不存在的地点",
  teacher_note: "契约不存在的老师寄语",
  content: "午睡起床后，乐乐第一次自己系好了鞋带。",
  breakfast_rating: 3,
  lunch_rating: 2,
  nap_duration: 30,
  morning_mood: 3,
  performance_tags: ["积极发言", "乐于助人"],
  badge: { name: "勇敢尝试", color_kind: "warning" },
  related_students: [{ id: 7, name: "乐乐" }],
  creator: { id: 1, nickname: "王老师", avatar: "https://example.com/teacher.jpg" },
  likes_count: 8,
  is_liked: false,
  media: [
    { id: 1, file_type: "image", file_url: "https://example.com/other.jpg", thumb_url: "https://example.com/other-thumb.jpg", student_ids: [8] },
    { id: 2, file_type: "image", file_url: "https://example.com/mine-1.jpg", thumb_url: "https://example.com/mine-1-thumb.jpg", student_ids: [7] },
    { id: 3, file_type: "image", file_url: "https://example.com/mine-2.jpg", thumb_url: "https://example.com/mine-2-thumb.jpg", student_ids: [7] },
    { id: 4, file_type: "video", file_url: "https://example.com/mine.mp4", thumb_url: "https://example.com/mine-poster.jpg", student_ids: [7] },
    { id: 5, file_type: "image", file_url: "https://example.com/unconfirmed.jpg", thumb_url: "https://example.com/unconfirmed-thumb.jpg", student_ids: [] }
  ]
}

const commentPages = {
  1: {
    list: [{
      id: 11,
      user: { id: 10, nickname: "乐乐妈妈", avatar: "https://example.com/mom.jpg", relation: "mother", student_name: "乐乐" },
      content: "今天晚上他要给爸爸演示。",
      created_at: "2026-11-12T04:30:00Z",
      replies: [{
        id: 12,
        user: { id: 1, nickname: "王老师", avatar: "" },
        content: "明天早上再练一次吧。",
        created_at: "2026-11-12T05:02:00Z"
      }]
    }],
    total: 22,
    root_total: 21,
    has_more: true
  },
  2: {
    list: [{
      id: 13,
      user: { id: 11, nickname: "乐乐爸爸", avatar: "", relation: "father", student_name: "乐乐" },
      content: "为孩子感到骄傲。",
      created_at: "2026-11-12T05:10:00Z",
      replies: []
    }],
    total: 22,
    root_total: 21,
    has_more: false
  }
}

function createGrowthDetailHarness(t, overrides = {}) {
  let loadHandler
  let showHandler
  let sid = overrides.initialSid === undefined ? 7 : overrides.initialSid
  let detailVersion = 0
  const calls = []
  const toasts = []
  const titles = []
  const previousUni = globalThis.uni
  globalThis.uni = {
    showToast(options) { toasts.push(options) },
    setNavigationBarTitle(options) { titles.push(options.title) }
  }
  t.after(() => {
    if (previousUni === undefined) delete globalThis.uni
    else globalThis.uni = previousUni
  })

  const detailFor = overrides.detail || baseDetail
  const fetchers = {
    parentSession: null,
    fetchGrowthDetail: async (id, studentId) => {
      calls.push(["detail", id, studentId])
      detailVersion += 1
      const media = Array.isArray(detailFor.media)
        ? detailFor.media.map((media) => ({
            ...media,
            file_url: media.file_url.replace(/\.(jpg|mp4)/, `-v${detailVersion}.$1`),
            thumb_url: media.thumb_url?.replace(/-thumb\.jpg$/, `-thumb-v${detailVersion}.jpg`)
          }))
        : []
      return { data: { ...detailFor, media } }
    },
    likeGrowth: async (id) => { calls.push(["like", id]); return { data: { is_liked: true, likes_count: 9 } } },
    unlikeGrowth: async (id) => { calls.push(["unlike", id]); return { data: { is_liked: false, likes_count: 7 } } },
    fetchGrowthComments: async (id, params) => {
      calls.push(["comments", id, params])
      return { data: overrides.commentPage?.(params.page) || commentPages[params.page] || { list: [], root_total: 0, has_more: false } }
    },
    postGrowthComment: async (id, payload) => { calls.push(["post", id, payload]); return { data: { id: 99 } } },
    fetchParentHomeOverview: async (requestedSid) => {
      calls.push(["overview", requestedSid])
      if (overrides.overviewError) throw new Error("overview failed")
      return { data: { current_student: { id: overrides.resolvedSid ?? 7, name: "乐乐" } } }
    },
    getCurrentStudentId: () => sid,
    syncCurrentStudentFromOverview: (data) => { sid = Number(data?.current_student?.id) || sid },
    loadEntitlements: async () => ({ modules: ["growth"] }),
    getModuleAccess: () => ({ state: overrides.moduleState || "active", read_only: overrides.moduleState === "expired" }),
    canWriteModule: () => overrides.canWrite ?? true,
    watchModuleBoundary: () => ({ restart() {}, stop() {} }),
    createMediaErrorHandler: (reload) => reload,
    ...time,
    relationLabel,
    ...overrides.fetchers
  }

  const bindings = {
    ...vueBindings,
    onLoad(handler) { loadHandler = handler },
    onShow(handler) { showHandler = handler },
    onUnload() {},
    PageShell,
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
    titles,
    render,
    show: () => showHandler?.(),
    start: (id = 101) => loadHandler?.({ id: String(id) }),
    startWithOptions: (options) => loadHandler?.(options),
    load: async (id = 101) => { loadHandler?.({ id: String(id) }); await flush() },
    setStudentId(value) { sid = value }
  }
}

for (const first of ["load", "show"]) {
  test("成长详情未开通后重进，首屏两次授权交错只读一组内容 " + first, async t => {
    const refresh = [deferred(), deferred()]
    let state = "unpurchased"
    let started = 0
    const h = createGrowthDetailHarness(t, {
      fetchers: {
        parentSession: parentPageSession(),
        getModuleAccess: () => ({ state }),
        loadEntitlements: () => refresh[started++].promise
      }
    })
    h.start()
    h.show()
    assert.equal(started, 2)
    assert.equal(h.calls.length, 0)
    state = "active"
    refresh[first === "load" ? 0 : 1].resolve()
    await flush()
    refresh[first === "load" ? 1 : 0].resolve()
    await flush()
    assert.deepEqual(h.calls.map(([name]) => name), ["detail", "comments"])
    assert.equal(h.api.hasLoaded.value, true)
    assert.equal(h.api.loading.value, false)
  })
}

test("成长详情未开通恢复时多个显示回调只发一次读取，重新停用后迟到结果不得还原", async t => {
  const refresh = [deferred(), deferred()]
  const result = deferred()
  let state = "unpurchased"
  let started = 0
  let reads = 0
  const h = createGrowthDetailHarness(t, {
    fetchers: {
      parentSession: parentPageSession(),
      getModuleAccess: () => ({ state }),
      loadEntitlements: () => refresh[started++]?.promise || Promise.resolve(),
      fetchGrowthDetail: () => { reads++; return result.promise }
    }
  })
  h.start()
  refresh[0].resolve()
  await flush()
  h.show()
  h.show()
  state = "active"
  await flush()
  refresh[1].resolve()
  await flush()
  assert.equal(reads, 1)
  assert.equal(h.calls.filter(([name]) => name === "comments").length, 1)
  state = "unpurchased"
  h.show()
  await flush()
  result.resolve({ data: baseDetail })
  await flush()
  assert.deepEqual(h.api.detail.value, {})
  assert.deepEqual(h.api.comments.value, [])
  assert.equal(h.api.hasLoaded.value, false)
})

test("专属断网清会话时立即撤下成长预览和评论，不等导航完成，迟到的换签不能恢复旧图", async t => {
  const parentSession = parentPageSession()
  const late = deferred()
  let first = true
  const h = createGrowthDetailHarness(t, { fetchers: {
    parentSession, fetchGrowthDetail() {
      if (!first) return late.promise
      first = false
      return { data: baseDetail }
    }
  } })
  await h.load()
  h.api.openPreview(0)
  assert.equal(h.api.previewOpen.value, true)
  const refresh = h.api.onMediaError()
  parentSession.clear()
  assert.equal(h.api.previewOpen.value, false)
  assert.deepEqual(h.api.comments.value, [])
  late.resolve({ data: baseDetail })
  await refresh
  assert.deepEqual(h.api.detail.value, {})
  assert.doesNotMatch(await h.render(), /mine-1|乐乐|jpg|mp4/)
})

test("DnaPage 命名底部插槽位于全部默认内容之后，避免 mp-weixin 编译空页", () => {
  const page = descriptor.template.ast.children.find(
    (child) => child.type === 1 && child.tag === "DnaPage"
  )
  assert.ok(page, "missing DnaPage root")

  const bottomSlotIndex = page.children.findIndex((child) =>
    child.type === 1 &&
    child.tag === "template" &&
    child.props.some(
      (prop) => prop.type === 7 && prop.name === "slot" && prop.arg?.content === "bottom"
    )
  )
  assert.notEqual(bottomSlotIndex, -1, "missing #bottom slot")

  const trailingDefaultNodes = page.children
    .slice(bottomSlotIndex + 1)
    .filter((child) => child.type !== 3)
  assert.equal(trailingDefaultNodes.length, 0, "#bottom must follow all default-slot children")
})

test("成长详情 PRD 与边界禁用、非循环预览一致", () => {
  assert.doesNotMatch(prd, /循环翻页|循环预览|looping/i)
  assert.match(prd, /首张禁用上一张/)
  assert.match(prd, /末张禁用下一张/)
  assert.match(prd, /预览不循环/)
  assert.match(prd, /真实点击验收 PASS/)
  assert.match(prd, /fix-round-2\/evidence\/runtime-summary\.json/)
  assert.doesNotMatch(prd, /真实点击验收待执行|真实点击证据：待执行后补充/)
})

test("媒体签名刷新只重取详情，保留已加载的两页评论和游标", async (t) => {
  const harness = createGrowthDetailHarness(t)
  await harness.load()
  await harness.api.loadMoreComments()

  assert.deepEqual(harness.api.comments.value.map((comment) => comment.id), [11, 13])
  assert.equal(harness.api.commentPage.value, 2)
  const commentsBeforeRefresh = harness.calls.filter(([name]) => name === "comments")

  await harness.api.onMediaError()

  const detailCalls = harness.calls.filter(([name]) => name === "detail")
  const commentsAfterRefresh = harness.calls.filter(([name]) => name === "comments")
  assert.equal(detailCalls.length, 2)
  assert.deepEqual(commentsAfterRefresh, commentsBeforeRefresh)
  assert.deepEqual(harness.api.comments.value.map((comment) => comment.id), [11, 13])
  assert.equal(harness.api.commentPage.value, 2)
  assert.match(harness.api.detail.value.media[1].file_url, /mine-1-v2\.jpg/)
})

test("详情重签按照片身份保留预览，当前照片被移除时退出且不显示零张预览", async (t) => {
  const detail = { ...baseDetail, media: [...baseDetail.media] }
  const h = createGrowthDetailHarness(t, { detail })
  await h.load()
  h.api.openPreview(1)
  assert.equal(h.api.previewImages.value[1].id, 3)
  detail.media = detail.media.filter(item => item.id === 3)
  await h.api.onMediaError()
  assert.equal(h.api.previewOpen.value, true)
  assert.equal(h.api.previewIndex.value, 0)
  assert.equal(h.api.previewImages.value[0].id, 3)
  detail.media = []
  await h.api.onMediaError()
  assert.equal(h.api.previewOpen.value, false)
  assert.doesNotMatch(await h.render(), /共 0 张|photo-sheet|mine-.*\.jpg/)
})

test("首张筛选照片作为 hero，其余照片进入两列画廊，视频保留且无媒体不渲染空容器", async (t) => {
  const harness = createGrowthDetailHarness(t)
  await harness.load()
  let html = await harness.render()

  assert.equal(harness.api.heroPhoto.value.id, 2)
  assert.deepEqual(harness.api.galleryPhotos.value.map((media) => media.id), [3])
  assert.match(html, /hero-photo/)
  assert.match(html, /mine-1-thumb-v1\.jpg/)
  assert.match(html, /gallery-cell/)
  assert.match(html, /mine-2-thumb-v1\.jpg/)
  assert.match(html, /<video[^>]*mine-v1\.mp4/)
  assert.doesNotMatch(html, /other-v1-thumb\.jpg|unconfirmed-v1-thumb\.jpg/)
  assert.ok(html.includes(time.formatClock(baseDetail.created_at)))

  const noMedia = createGrowthDetailHarness(t, { detail: { ...baseDetail, media: [] } })
  await noMedia.load()
  html = await noMedia.render()
  assert.doesNotMatch(html, /hero-photo|gallery-cell|media-block/)
})

test("B 页面底座保留记录元信息、评分、标签、徽章与相关孩子，并隐藏契约缺失字段", async (t) => {
  const harness = createGrowthDetailHarness(t)
  await harness.load()
  const html = await harness.render()

  assert.match(source, /import DnaPage from "@\/dna\/DnaPage\.vue"/)
  assert.match(source, /import DnaCard from "@\/dna\/DnaCard\.vue"/)
  assert.match(source, /import DnaButton from "@\/dna\/DnaButton\.vue"/)
  assert.match(source, /import DnaStateBlock from "@\/dna\/DnaStateBlock\.vue"/)
  assert.match(html, /data-dna-page/)
  assert.match(html, /data-bottom-space="120rpx"/)
  assert.match(html, /data-dna-card/)
  assert.deepEqual(harness.titles, ["成长时光"])
  assert.equal(harness.api.recordOverline.value, "11月12日 · 王老师")
  assert.match(html, /11月12日 · 王老师/)
  assert.match(html, /午睡起床后，乐乐第一次自己系好了鞋带。/)
  for (const label of ["早餐", "午餐", "午睡", "情绪", "好", "中", "30分钟", "积极发言", "乐于助人", "勇敢尝试", "相关孩子", "乐乐"]) {
    assert.ok(html.includes(label), `missing production field: ${label}`)
  }
  assert.match(html, /teacher\.jpg/)
  assert.doesNotMatch(html, /契约不存在的标题|契约不存在的地点|契约不存在的老师寄语/)
})

test("成长详情使用静态 DNA 图标并遵守无旧组件、原始颜色、渐变、阴影与动态骨架约束", () => {
  for (const icon of ["icon-heart.svg", "icon-heart-fill.svg", "icon-comment.svg", "icon-close.svg", "icon-medal.svg", "icon-chevron-left.svg", "icon-chevron-right.svg"]) {
    assert.ok(source.includes(`/static/icons/dna/${icon}`), `missing page icon: ${icon}`)
  }
  assert.doesNotMatch(source, /PageShell|remixicon|\$dna-[A-Za-z]/)
  assert.doesNotMatch(source, /rgba?\(|#[0-9a-f]{3,8}\b/i)
  assert.doesNotMatch(source, /box-shadow\s*:|\$gradient-brand/)
  assert.doesNotMatch(source, /<svg\b|@keyframes\s+sk-breathe|animation\s*:[^;]*infinite/i)
})

test("固定动作条打开评论 Sheet，回复上下文、禁用态与失败输入保留符合生产行为", async (t) => {
  const pendingPost = deferred()
  const harness = createGrowthDetailHarness(t, {
    fetchers: {
      postGrowthComment: () => pendingPost.promise
    }
  })
  await harness.load()
  let html = await harness.render()

  assert.equal(harness.api.composerOpen.value, false)
  assert.match(html, /action-bar/)
  assert.match(html, /点赞/)
  assert.match(html, /评论/)
  assert.match(html, /21/)
  assert.doesNotMatch(html, /comment-sheet/)

  harness.api.focusInput()
  html = await harness.render()
  assert.equal(harness.api.composerOpen.value, true)
  assert.equal(harness.api.inputFocused.value, true)
  assert.match(html, /comment-sheet/)
  assert.match(html, /role="dialog"/)
  assert.match(html, /写一句回应/)
  assert.match(html, /data-dna-button/)
  assert.doesNotMatch(source, /maxlength\s*=\s*["']120["']|\/120/)

  harness.api.startReply(harness.api.comments.value[0])
  html = await harness.render()
  assert.equal(harness.api.replyTo.value.id, 11)
  assert.match(html, /回复中 · 乐乐妈妈/)
  harness.api.cancelReply()
  assert.equal(harness.api.replyTo.value, null)

  harness.api.commentText.value = "失败时保留这段话"
  assert.equal(harness.api.sendDisabled.value, false)
  const posting = harness.api.submitComment()
  await flush()
  assert.equal(harness.api.posting.value, true)
  assert.equal(harness.api.sendDisabled.value, true)
  pendingPost.reject(new Error("network"))
  await posting
  html = await harness.render()
  assert.equal(harness.api.composerOpen.value, true)
  assert.equal(harness.api.commentText.value, "失败时保留这段话")
  assert.match(html, /失败时保留这段话/)

  harness.api.closeComposer()
  assert.equal(harness.api.composerOpen.value, false)
  assert.equal(harness.api.inputFocused.value, false)
})

test("评论发送成功后关闭 Sheet，并保留已加载页面的刷新行为", async (t) => {
  const harness = createGrowthDetailHarness(t)
  await harness.load()
  await harness.api.loadMoreComments()
  harness.api.focusInput()
  harness.api.commentText.value = "明天继续练习"

  await harness.api.submitComment()

  assert.equal(harness.api.composerOpen.value, false)
  assert.equal(harness.api.inputFocused.value, false)
  assert.equal(harness.api.commentText.value, "")
  assert.deepEqual(harness.api.comments.value.map((comment) => comment.id), [11, 13])
  assert.equal(harness.api.commentPage.value, 2)
  assert.deepEqual(
    harness.calls.filter(([name]) => name === "comments").map(([, , params]) => params.page),
    [1, 2, 1, 2]
  )
})

test("评论区使用 B 标题、头像色调、关系标签与一层回复，分页追加并可重试同一页", async (t) => {
  t.mock.method(console, "warn", () => {})
  let page2Attempts = 0
  const harness = createGrowthDetailHarness(t, {
    commentPage(page) {
      if (page !== 2) return commentPages[page]
      page2Attempts += 1
      if (page2Attempts === 1) throw new Error("network")
      return commentPages[2]
    }
  })
  await harness.load()
  let html = await harness.render()

  assert.match(html, /家人的回应/)
  assert.match(html, /21 条/)
  assert.match(html, /comment-avatar/)
  assert.match(html, /comment-avatar--clay/)
  assert.match(html, /comment-avatar--sage/)
  assert.match(html, /example\.com\/mom\.jpg/)
  assert.match(html, /王/)
  assert.match(html, /妈妈/)
  assert.match(html, /明天早上再练一次吧。/)
  assert.match(html, /reply-thread/)

  await harness.api.loadMoreComments()
  assert.equal(harness.api.commentPage.value, 1)
  assert.deepEqual(harness.api.comments.value.map((comment) => comment.id), [11])
  await harness.api.loadMoreComments()
  assert.equal(harness.api.commentPage.value, 2)
  assert.deepEqual(harness.api.comments.value.map((comment) => comment.id), [11, 13])
  assert.deepEqual(
    harness.calls.filter(([name]) => name === "comments").map(([, , params]) => params.page),
    [1, 2, 2]
  )
  html = await harness.render()
  assert.match(html, /为孩子感到骄傲。/)
})

test("点赞双击单飞，服务端布尔值与计数获胜，缺失布尔值或失败均不翻转本地状态", async (t) => {
  t.mock.method(console, "warn", () => {})
  const pendingLike = deferred()
  let likeCalls = 0
  const harness = createGrowthDetailHarness(t, {
    fetchers: {
      likeGrowth: () => {
        likeCalls += 1
        return pendingLike.promise
      }
    }
  })
  await harness.load()

  const first = harness.api.handleLike()
  const second = harness.api.handleLike()
  await flush()
  assert.equal(likeCalls, 1)
  assert.equal(harness.api.detail.value.is_liked, false)
  assert.equal(harness.api.detail.value.likes_count, 8)
  assert.match(await harness.render(), /action is-pending/)

  pendingLike.resolve({ data: { is_liked: true, likes_count: 99 } })
  await Promise.all([first, second])
  assert.equal(harness.api.detail.value.is_liked, true)
  assert.equal(harness.api.detail.value.likes_count, 99)
  assert.match(await harness.render(), /已赞/)

  const missingBoolean = createGrowthDetailHarness(t, {
    fetchers: { likeGrowth: async () => ({ data: { likes_count: 100 } }) }
  })
  await missingBoolean.load()
  await missingBoolean.api.handleLike()
  assert.equal(missingBoolean.api.detail.value.is_liked, false)
  assert.equal(missingBoolean.api.detail.value.likes_count, 8)
  assert.ok(missingBoolean.toasts.some((toast) => toast.title === "点赞状态未更新"))

  const failed = createGrowthDetailHarness(t, {
    fetchers: { likeGrowth: async () => { throw new Error("network") } }
  })
  await failed.load()
  await failed.api.handleLike()
  assert.equal(failed.api.detail.value.is_liked, false)
  assert.equal(failed.api.detail.value.likes_count, 8)
  assert.ok(failed.toasts.some((toast) => toast.title === "network"))
})

test("班级媒体按当前孩子过滤，个体记录绕过筛选，无孩子自愈失败时回退看全部", async (t) => {
  t.mock.method(console, "warn", () => {})
  const classHarness = createGrowthDetailHarness(t)
  await classHarness.load()
  assert.deepEqual(classHarness.api.photos.value.map((media) => media.id), [2, 3])
  assert.deepEqual(classHarness.api.videos.value.map((media) => media.id), [4])
  assert.equal(classHarness.api.canFilter.value, true)

  classHarness.api.onlyMine.value = false
  assert.deepEqual(classHarness.api.photos.value.map((media) => media.id), [1, 2, 3, 5])
  assert.equal(classHarness.api.heroPhoto.value.id, 1)

  const individual = createGrowthDetailHarness(t, { detail: { ...baseDetail, target_type: 2 } })
  await individual.load()
  assert.equal(individual.api.canFilter.value, false)
  assert.deepEqual(individual.api.photos.value.map((media) => media.id), [1, 2, 3, 5])

  const healed = createGrowthDetailHarness(t, { initialSid: null })
  await healed.load()
  assert.deepEqual(healed.calls.find(([name]) => name === "overview"), ["overview", null])
  assert.deepEqual(healed.calls.find(([name]) => name === "detail"), ["detail", 101, 7])
  assert.equal(healed.api.canFilter.value, true)

  const fallback = createGrowthDetailHarness(t, { initialSid: null, overviewError: true })
  await fallback.load()
  assert.deepEqual(fallback.calls.find(([name]) => name === "detail"), ["detail", 101, undefined])
  assert.equal(fallback.api.canFilter.value, false)
  assert.deepEqual(fallback.api.photos.value.map((media) => media.id), [1, 2, 3, 5])
  assert.doesNotMatch(await fallback.render(), /filter-group/)
})

test("筛选后无本人照片时可看全部恢复，预览在边界禁用且不循环并暴露 aria-disabled", async (t) => {
  const otherOnly = createGrowthDetailHarness(t, {
    detail: {
      ...baseDetail,
      media: [
        { id: 1, file_type: "image", file_url: "https://example.com/other.jpg", thumb_url: "https://example.com/other-thumb.jpg", student_ids: [8] }
      ]
    }
  })
  await otherOnly.load()
  let html = await otherOnly.render()
  assert.match(html, /这些照片里暂时没有拍到您的孩子/)
  otherOnly.api.onlyMine.value = false
  html = await otherOnly.render()
  assert.match(html, /other-thumb-v1\.jpg/)
  assert.doesNotMatch(html, /这些照片里暂时没有拍到您的孩子/)

  const harness = createGrowthDetailHarness(t)
  await harness.load()
  harness.api.openPreview(0)
  assert.equal(harness.api.previewIndex.value, 0)
  assert.deepEqual(harness.api.previewImages.value.map((media) => media.id), [2, 3])

  harness.api.stepPreview(-1)
  assert.equal(harness.api.previewIndex.value, 0, "previous at the first photo must be a no-op")
  harness.api.stepPreview(1)
  assert.equal(harness.api.previewIndex.value, 1)
  harness.api.stepPreview(1)
  assert.equal(harness.api.previewIndex.value, 1, "next at the last photo must be a no-op")

  html = await harness.render()
  assert.match(html, /第 2 张 \/ 共 2 张/)
  assert.match(html, /mine-2-v1\.jpg/)
  const nextAtEnd = html.match(/<view[^>]*class="preview-nav-btn is-disabled"[^>]*>[\s\S]*?下一张/)?.[0]
  assert.ok(nextAtEnd, "last photo must disable next")
  assert.match(nextAtEnd, /aria-disabled="true"/)

  harness.api.stepPreview(-1)
  assert.equal(harness.api.previewIndex.value, 0)
  html = await harness.render()
  assert.match(html, /第 1 张 \/ 共 2 张/)
  assert.match(html, /mine-1-v1\.jpg/)
  const previousAtStart = html.match(/<view[^>]*class="preview-nav-btn is-disabled"[^>]*>[\s\S]*?上一张/)?.[0]
  assert.ok(previousAtStart, "first photo must disable previous")
  assert.match(previousAtStart, /aria-disabled="true"/)
})

test("回复、取消回复与 DNA 状态按钮具备至少 44px 命中区域", async (t) => {
  const replyStyle = source.match(/\.reply-btn\s*\{([^}]*)\}/)?.[1]
  const cancelReplyStyle = source.match(/\.cancel-reply\s*\{([^}]*)\}/)?.[1]
  const stateButtonStyle = source.match(/\.detail-state\s+:deep\(\.dna-button\.is-sm\)\s*\{([^}]*)\}/)?.[1]

  assert.ok(replyStyle, "missing reply button style")
  assert.ok(cancelReplyStyle, "missing cancel-reply button style")
  assert.match(replyStyle, /min-height:\s*88rpx/)
  assert.match(cancelReplyStyle, /min-height:\s*88rpx/)
  assert.ok(stateButtonStyle, "missing page-local DNA state button hit-area override")
  assert.match(stateButtonStyle, /height:\s*88rpx/)

  const empty = createGrowthDetailHarness(t, {
    commentPage: () => ({ list: [], root_total: 0, has_more: false })
  })
  await empty.load()
  assert.match(await empty.render(), /class="dna-state is-empty detail-state"/)

  const invalid = createGrowthDetailHarness(t)
  invalid.start(0)
  await flush()
  assert.match(await invalid.render(), /class="dna-state is-error detail-state"/)
})

test("首屏静态骨架与错误态使用 DNA 状态，加载和错误期间锁定互动", async (t) => {
  t.mock.method(console, "warn", () => {})
  const pendingDetail = deferred()
  const harness = createGrowthDetailHarness(t, {
    fetchers: { fetchGrowthDetail: () => pendingDetail.promise }
  })
  harness.start()
  await flush()
  let html = await harness.render()
  assert.match(html, /skeleton/)
  assert.match(html, /sk-photo/)
  assert.doesNotMatch(html, /action-bar|comment-sheet|dna-state is-error/)

  harness.api.focusInput()
  harness.api.startReply({ id: 1, user: { nickname: "家长" } })
  harness.api.commentText.value = "不应发送"
  await harness.api.handleLike()
  await harness.api.submitComment()
  await harness.api.loadMoreComments()
  assert.equal(harness.api.composerOpen.value, false)
  assert.equal(harness.calls.some(([name]) => ["like", "post"].includes(name)), false)
  assert.equal(harness.calls.filter(([name]) => name === "comments").length, 1)

  pendingDetail.reject(new Error("network"))
  await flush()
  html = await harness.render()
  assert.match(html, /dna-state is-error/)
  assert.match(html, /这条记录加载失败/)
  assert.match(html, /重试/)
  assert.doesNotMatch(html, /skeleton|action-bar/)
})

test("首次失败可重试恢复，非法 id 不请求数据且仍显示原生标题与错误态", async (t) => {
  t.mock.method(console, "warn", () => {})
  let attempts = 0
  const harness = createGrowthDetailHarness(t, {
    fetchers: {
      fetchGrowthDetail: async () => {
        attempts += 1
        if (attempts === 1) throw new Error("network")
        return { data: baseDetail }
      }
    }
  })
  await harness.load()
  assert.match(await harness.render(), /dna-state is-error/)
  await harness.api.handleRetry()
  assert.equal(attempts, 2)
  assert.match(await harness.render(), /午睡起床后，乐乐第一次自己系好了鞋带。/)
  assert.ok(harness.toasts.some((toast) => toast.title === "已重新加载"))

  const invalid = createGrowthDetailHarness(t)
  invalid.start(0)
  await flush()
  assert.deepEqual(invalid.titles, ["成长时光"])
  assert.equal(invalid.calls.length, 0)
  assert.match(await invalid.render(), /dna-state is-error/)

  await invalid.api.handleRetry()
  assert.equal(invalid.calls.length, 0, "invalid-id retry must not request detail or comments")
  assert.doesNotMatch(await invalid.render(), /<button>重试<\/button>/)
  assert.match(await invalid.render(), /返回成长时光/)
})

test("缺失、非数字、零、负数、小数、NaN 和非安全整数 id 均不请求且不提供重试", async (t) => {
  t.mock.method(console, "warn", () => {})
  const cases = [
    ["missing", {}],
    ["non-numeric", { id: "abc" }],
    ["zero", { id: "0" }],
    ["negative", { id: "-1" }],
    ["fractional", { id: "1.5" }],
    ["NaN", { id: "NaN" }],
    ["unsafe", { id: "9007199254740992" }]
  ]

  for (const [label, options] of cases) {
    const invalid = createGrowthDetailHarness(t)
    invalid.startWithOptions(options)
    await flush()

    assert.deepEqual(invalid.titles, ["成长时光"], `${label} id must keep the native title`)
    assert.equal(invalid.calls.length, 0, `${label} id must not request detail or comments`)
    assert.match(await invalid.render(), /dna-state is-error/, `${label} id must show the error state`)

    await invalid.api.handleRetry()
    assert.equal(invalid.calls.length, 0, `${label} id retry must not request detail or comments`)
    assert.doesNotMatch(await invalid.render(), /<button>重试<\/button>/, `${label} id must not offer retry`)
  }
})

test("空评论使用 DNA 空态，正文、标签、徽章、相关孩子与评分条保持 B 语义样式", async (t) => {
  const harness = createGrowthDetailHarness(t, {
    commentPage: () => ({ list: [], root_total: 0, has_more: false })
  })
  await harness.load()
  const html = await harness.render()
  assert.match(html, /dna-state is-empty/)
  assert.match(html, /还没有评论/)
  assert.match(html, /写第一条评论/)

  const tagStyle = source.match(/\.tag\s*\{([^}]*)\}/)?.[1]
  assert.ok(tagStyle)
  assert.match(tagStyle, /\$color-identity-dna-sage-(?:soft|pale)/)
  assert.doesNotMatch(tagStyle, /border-radius:\s*\$border-radius-full|min-height:/)
  assert.match(source, /\$color-identity-dna-marigold-soft/)
  assert.match(source, /\$color-identity-dna-blue-soft/)
  assert.match(source, /\$color-identity-dna-sage-pale/)
  assert.match(source, /\.day-status\s*\{[^}]*border-top:\s*1rpx solid \$color-identity-dna-hair-soft/s)
  assert.doesNotMatch(source, /\.record-card\s*\{[^}]*background:\s*\$color-bg-card/s)
})

test("TC-NEW-ENT-0028 到期详情保留正文与评论，禁用点赞和评论写入口", async (t) => {
  const harness = createGrowthDetailHarness(t, { moduleState: "expired", canWrite: false })
  await harness.load()
  const html = await harness.render()

  assert.match(html, /成长记录已到期/)
  assert.match(html, /午睡起床后，乐乐第一次自己系好了鞋带/)
  assert.match(html, /今天晚上他要给爸爸演示/)
  assert.match(html, /仅可查看/)
  await harness.api.handleLike()
  harness.api.focusInput()
  harness.api.startReply({ id: 11, user: { nickname: "乐乐妈妈" } })
  assert.equal(harness.calls.some(([name]) => name === "like" || name === "unlike" || name === "post"), false)
  assert.equal(harness.api.composerOpen.value, false)
})

test("TC-NEW-ENT-0030 parent growth detail onShow force refresh restores write after renewal", async (t) => {
  let state = "active"
  let boundaryCallback
  const forced = []
  const harness = createGrowthDetailHarness(t, {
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
  harness.show()
  await flush()
  assert.deepEqual(forced, [true, true])
  assert.equal(harness.api.readOnly.value, false)
  assert.equal(harness.api.canWrite.value, true)
  await harness.api.handleLike()
  assert.equal(harness.calls.some(([name]) => name === "like"), true)
})

test("TC-NEW-ENT-0030 parent growth detail 四态转换保留 expired 历史并清空 unpurchased 内容", async (t) => {
  let state = "active"
  let boundaryCallback
  const harness = createGrowthDetailHarness(t, {
    fetchers: {
      loadEntitlements: async () => ({ modules: ["growth"] }),
      getModuleAccess: () => ({ state, read_only: state === "expired" }),
      canWriteModule: () => state === "active" || state === "grace",
      watchModuleBoundary: (_code, callback) => {
        boundaryCallback = callback
        return { restart() {}, stop() {} }
      }
    }
  })
  await harness.load()
  assert.equal(harness.api.detail.value.content, baseDetail.content)
  assert.equal(harness.api.comments.value.length, 1)

  state = "grace"
  boundaryCallback()
  assert.equal(harness.api.canWrite.value, true)
  assert.equal(harness.api.detail.value.content, baseDetail.content)

  state = "expired"
  boundaryCallback()
  assert.equal(harness.api.readOnly.value, true)
  assert.equal(harness.api.detail.value.content, baseDetail.content)
  assert.match(await harness.render(), /成长记录已到期/)

  state = "unpurchased"
  harness.show()
  await flush()
  assert.equal(harness.api.unavailable.value, true)
  assert.deepEqual(harness.api.detail.value, {})
  assert.deepEqual(harness.api.comments.value, [])
  assert.equal(harness.api.hasLoaded.value, false)
  assert.equal(harness.api.composerOpen.value, false)
  assert.equal(harness.api.previewOpen.value, false)
  const unavailableHtml = await harness.render()
  assert.match(unavailableHtml, /成长记录未开通/)
  assert.doesNotMatch(unavailableHtml, /午睡起床后|今天晚上他要给爸爸演示/)
  await harness.api.handleLike()
  harness.api.focusInput()
  harness.api.startReply({ id: 11, user: { nickname: "乐乐妈妈" } })
  assert.equal(harness.calls.some(([name]) => ["like", "unlike", "post"].includes(name)), false)

  state = "active"
  harness.show()
  await flush()
  assert.equal(harness.api.unavailable.value, false)
  assert.equal(harness.api.detail.value.content, baseDetail.content)
  assert.equal(harness.api.comments.value.length, 1)
  assert.equal(harness.api.canWrite.value, true)
})

for (const mode of ["active", "expired", "unpurchased", "shared"]) {
  test(`成长评论仅专属版使用中性缺省署名和头像，保留回复目标与授权边界 ${mode}`, async t => {
    const list = [{
      id: 51, user: { nickname: "" }, content: "第一条历史评论", replies: [
        { id: 52, user: null, content: "第一条历史回复" },
        { id: 53, user: { nickname: "本园署名" }, content: "有效回复" }
      ]
    }]
    const shared = mode === "shared"
    const h = createGrowthDetailHarness(t, {
      fetchers: { parentSession: shared ? null : parentPageSession() },
      moduleState: shared ? "active" : mode,
      canWrite: shared || mode === "active",
      commentPage: () => ({ list, total: 3, root_total: 1, has_more: false })
    })
    await h.load()
    const html = await h.render()
    if (mode === "unpurchased") {
      assert.match(html, /成长记录未开通/)
      assert.doesNotMatch(html, /第一条历史|本园署名|评论者/)
      return
    }
    assert.match(html, /第一条历史回复/)
    const authors = Array.from(html.matchAll(/class="comment-author"[^>]*>([^<]*)</g), m => m[1])
    assert.deepEqual(authors, shared ? ["家长", "家长", "本园署名"] : ["评论者", "评论者", "本园署名"])
    const initials = Array.from(html.matchAll(/class="comment-avatar [^"]*"[^>]*>\s*<text[^>]*>([^<]*)</g), m => m[1])
    assert.deepEqual(initials, shared ? ["家", "家", "本"] : ["评", "评", "本"])
    if (!shared && mode === "active") {
      h.api.startReply(list[0])
      assert.deepEqual(h.api.replyTo.value, { id: 51, name: "这条评论" })
    }
    if (mode === "expired") assert.doesNotMatch(html, /class="reply-btn"/)
  })
}

test("专属家长身份失效后拒绝来自旧评论节点的回复与输入", async t => {
  const session = parentPageSession()
  const h = createGrowthDetailHarness(t, { fetchers: { parentSession: session } })
  await h.load()
  const comment = commentPages[1].list[0]
  h.api.startReply(comment)
  h.api.onCommentInput({ detail: { value: "旧评论草稿" } })
  assert.equal(h.api.commentText.value, "旧评论草稿")
  assert.match(await h.render(), /回复中 · 乐乐妈妈/)
  session.clear()
  h.api.onCommentInput({ detail: { value: "迟到草稿" } })
  h.api.startReply(comment)
  assert.equal(h.api.replyTo.value, null)
  assert.equal(h.api.commentText.value, "")
  assert.doesNotMatch(await h.render(), /乐乐妈妈|旧评论草稿|comment-sheet|reply-btn/)
})
