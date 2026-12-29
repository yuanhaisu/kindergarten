import test from "node:test"
import { transferHistory } from "../../scripts/dna-run/parent-fixtures.mjs"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { compileScript, compileTemplate, parse } from "@vue/compiler-sfc"
import * as vue from "vue"
import { renderToString } from "@vue/server-renderer"
import { parseRequestedStudentId, resolveMediaStudentId } from "../src/utils/mediaStudent.mjs"
import { parentForegroundSession, parentPageSession } from "./dedicated-fixture.mjs"

const vueBindings = Object.fromEntries(
  Object.entries(vue).filter(([key]) => /^[A-Za-z_$][\w$]*$/.test(key))
)
const HERE = dirname(fileURLToPath(import.meta.url))
const flush = () => new Promise((resolve) => setImmediate(resolve))

const DnaPage = {
  props: ["maxWidth", "bottomSpace", "flushTop"],
  render() { return vue.h("main", { "data-dna-page": "" }, this.$slots.default?.()) }
}
const DnaCard = {
  props: ["padded", "customClass", "variant"],
  render() { return vue.h("section", this.$slots.default?.()) }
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
      isCustomElement: (tag) => ["video", "image", "scroll-view"].includes(tag)
    }
  }).code
  const templateBindings = { ...vueBindings }
  const templateImport = templateSource.match(/^import\s*\{([^}]*)\}\s*from\s+["']vue["']/m)
  for (const specifier of templateImport?.[1]?.split(",") || []) {
    const [imported, local] = specifier.trim().split(/\s+as\s+/)
    if (imported) templateBindings[local || imported] = vueBindings[imported]
  }
  const compiledTemplate = templateSource
    .replace(/^import\s+[\s\S]*?\s+from\s+["'][^"']+["'];?\s*$/gm, "")
    .replace("export function render", "return function render")
  return { source, compiledPage, compiledTemplate, templateBindings }
}

function createHarness(t, page, overrides = {}) {
  const handlers = {}
  const calls = []
  const toasts = []
  const navigations = []
  let sid = Object.prototype.hasOwnProperty.call(overrides, "initialSid") ? overrides.initialSid : 7
  let modules = overrides.modules ?? ["growth", "album"]
  let moduleState = overrides.moduleState || "active"
  const previousUni = globalThis.uni
  globalThis.uni = {
    showToast(options) { toasts.push(options) },
    navigateTo(options) { navigations.push(["navigateTo", options]) },
    switchTab(options) { navigations.push(["switchTab", options]) },
    reLaunch(options) { navigations.push(["reLaunch", options]) },
    navigateBack() { navigations.push(["navigateBack"]) },
    stopPullDownRefresh() {},
    showLoading() {},
    hideLoading() {},
    getSetting(options) { options.success?.({ authSetting: {} }) },
    downloadFile(options) { options.success?.({ statusCode: 200, tempFilePath: "/tmp/photo.jpg" }) },
    saveImageToPhotosAlbum(options) { options.success?.({}) },
    reportAnalytics() {},
    setNavigationBarTitle() {}
  }
  t.after(() => {
    if (previousUni === undefined) delete globalThis.uni
    else globalThis.uni = previousUni
  })

  const students = overrides.students ?? [
    { id: 7, name: "乐乐", class_name: "小一班" },
    { id: 8, name: "朵朵", class_name: "小二班" }
  ]
  const fetchers = {
    ensureLogin: async () => { calls.push(["ensureLogin"]) },
    fetchStudents: async () => { calls.push(["fetchStudents"]); return { data: { list: students } } },
    getCurrentStudentId: () => sid,
    setCurrentStudentId: (id) => { sid = Number(id) || null; calls.push(["setCurrentStudentId", sid]) },
    fetchParentHomeOverview: async () => ({ data: { current_student: students[0] } }),
    syncCurrentStudentFromOverview: (data) => { sid = Number(data?.current_student?.id) || sid },
    fetchGrowthAlbum: async (params) => {
      calls.push(["growthAlbum", params])
      return { data: overrides.growthAlbum || { year: 0, month: 0, total: 3, album_summary: { photos: 2, videos: 1 }, groups: [
        { date: "2026-11-12", media: [
          { id: 1, file_type: "image", file_url: "https://cdn.test/1.jpg", thumb_url: "https://cdn.test/1-thumb.jpg", log_id: 10, duration: 0 },
          { id: 2, file_type: "video", file_url: "https://cdn.test/2.mp4", thumb_url: "https://cdn.test/2-thumb.jpg", log_id: 10, duration: 18 }
        ] },
        { date: "2026-10-24", media: [
          { id: 3, file_type: "image", file_url: "https://cdn.test/3.jpg", thumb_url: "https://cdn.test/3-thumb.jpg", album_id: 20, source: "class_album", duration: 0 }
        ] }
      ] } }
    },
    fetchParentClassAlbums: async (params) => {
      calls.push(["classAlbums", params])
      return { data: overrides.albumList || { total: 2, page: 1, page_size: 20, classwide_enabled: true, list: [
        { id: 20, title: "秋日远足", category: "activity", category_label: "活动", album_date: "2026-11-12", photo_count: 2, visible_photo_count: 2, cover_urls: ["https://cdn.test/album-20.jpg"] },
        { id: 21, title: "手工课", category: "work", category_label: "作品", album_date: "2026-10-24", photo_count: 1, visible_photo_count: 1, cover_urls: ["https://cdn.test/album-21.jpg"] }
      ] } }
    },
    fetchParentClassAlbum: async (id, params) => {
      calls.push(["classAlbum", id, params])
      const version = overrides.detailVersion || 1
      return { data: overrides.albumDetail || { id, title: "秋日远足", album_date: "2026-11-12", visible_photo_count: 2, photos: [
        { id: 1, file_url: `https://cdn.test/photo-1-v${version}.jpg`, thumb_url: `https://cdn.test/photo-1-thumb-v${version}.jpg` },
        { id: 2, file_url: `https://cdn.test/photo-2-v${version}.jpg`, thumb_url: `https://cdn.test/photo-2-thumb-v${version}.jpg` }
      ] } }
    },
    loadEntitlements: async () => { calls.push(["entitlements"]); return { modules } },
    hasModule: (code) => modules.includes(code),
    getModuleAccess: (code) => modules.includes(code)
      ? { state: moduleState, read_only: moduleState === "expired" }
      : { state: "unpurchased", read_only: true },
    canWriteModule: () => moduleState !== "expired",
    watchModuleBoundary: () => ({ restart() {}, stop() {} }),
    createMediaErrorHandler: (reload) => reload,
    parentSession: null,
    logout: async () => { calls.push(["logout"]) },
    formatDateLabel: (value) => value || "",
    formatDateOnly: (value) => value || "",
    formatMonthLabel: (value) => value || "",
    formatYmd: (value) => value || "",
    monthKeyOf: (value) => value || "",
    todayKey: () => "2026-12-11",
    ...overrides.fetchers
  }
  const bindings = {
    ...vueBindings,
    onLoad(handler) { handlers.load = handler },
    onShow(handler) { handlers.show = handler },
    onPullDownRefresh(handler) { handlers.pull = handler },
    onReachBottom(handler) { handlers.bottom = handler },
    onUnload(handler) { handlers.unload = handler },
    parseRequestedStudentId,
    resolveMediaStudentId,
    DnaPage,
    DnaCard,
    DnaButton,
    DnaStateBlock,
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
    calls,
    toasts,
    navigations,
    source: page.source,
    render,
    load: async (query = {}) => { handlers.load?.(query); await flush() },
    show: async () => { handlers.show?.(); await flush() },
    pull: async () => { handlers.pull?.(); await flush() },
    bottom: async () => { handlers.bottom?.(); await flush() },
    unload: () => handlers.unload?.(),
    setModules: (value) => { modules = value },
    setModuleState: (value) => { moduleState = value },
    currentSid: () => sid
  }
}

const growthAlbumPage = compilePage("growth/album.vue", "parent-growth-album-test")
const albumIndexPage = compilePage("album/index.vue", "parent-album-index-test")
const albumDetailPage = compilePage("album/detail.vue", "parent-album-detail-test")

test("只读家庭直接打开班级相册，不读取模块、普通首页或班级资料，详情仅展示已选孩子", async t => {
  const students = [{ id: 7, name: "小松", album_read_only: true }, { id: 8, name: "小树", album_read_only: true }]
  const parentSession = parentPageSession(students, true)
  parentSession.choose(7, students[0])
  const options = { students, fetchers: { parentSession }, modules: [] }
  const index = createHarness(t, albumIndexPage, options)
  await index.load({ student_id: "7" })
  await index.pull()
  const html = await index.render()
  assert.match(html, /班级相册.*只读/)
  assert.match(html, /小松/)
  assert.match(html, /切换孩子/)
  assert.match(html, /退出登录/)
  assert.doesNotMatch(html, /小树|未开通|回到首页|续费|联系园所管理员|含班内共享/)
  assert.equal(index.calls.some(([name]) => name === "entitlements"), false)
  assert.deepEqual(index.calls.filter(([name]) => name === "classAlbums").map(([, q]) => q.student_id), [7, 7])
  index.api.openAlbum(index.api.featured.value)
  assert.equal(index.navigations.at(-1)[1].url, "/pages/album/detail?id=20&student_id=7&scope=mine")
  const detail = createHarness(t, albumDetailPage, options)
  await detail.load({ id: "20", student_id: "7", scope: "all" })
  assert.match(await detail.render(), /只读/)
  assert.match(await detail.render(), /已保存的副本无法远程收回/)
  assert.deepEqual(detail.calls.find(([name]) => name === "classAlbum"), ["classAlbum", 20, { student_id: 7, scope: "mine" }])
  const other = createHarness(t, albumDetailPage, options)
  await other.load({ id: "20", student_id: "8" })
  assert.equal(other.calls.some(([name]) => name === "classAlbum"), false)
  assert.doesNotMatch(await other.render(), /cdn\.test/)
  other.api.chooseChild()
  assert.equal(other.navigations.at(-1)[0], "reLaunch")
  assert.equal(other.navigations.at(-1)[1].url, "/pages/auth/login")
  assert.equal(parentSession.studentId, null)
  assert.equal(parentSession.consented, false)
})

test("只读空态可重试和退出，无普通业务入口，退出释放本地凭证", async t => {
  const students = [{ id: 7, name: "小松", album_read_only: true }]
  const parentSession = parentPageSession(students, true)
  const h = createHarness(t, albumIndexPage, { students, fetchers: { parentSession }, albumList: { list: [], total: 0 } })
  await h.load({ student_id: "7" })
  const html = await h.render()
  assert.match(html, /只读/)
  assert.match(html, /重新加载/)
  assert.match(html, /小松/)
  assert.doesNotMatch(html, /回到首页|切换孩子|联系园所管理员/)
  uni.showModal = options => options.success({ confirm: true })
  await h.api.signOut()
  assert.equal(h.calls.some(([name]) => name === "logout"), true)
  assert.equal(parentSession.token, "")
  assert.equal(h.navigations.at(-1)[0], "reLaunch")
  assert.equal(h.navigations.at(-1)[1].url, "/pages/auth/login")
})

for (const [name, page] of [["列表", albumIndexPage], ["详情", albumDetailPage]]) {
  test(`混合家庭只读相册${name}重选孩子跳转失败，回前台只重试登录入口`, async t => {
    const students = [{ id: 7, album_read_only: true }, { id: 8 }]
    const { parentSession, foreground } = parentForegroundSession(students)
    parentSession.choose(7, students[0])
    const h = createHarness(t, page, { students, fetchers: { parentSession } })
    await h.load({ student_id: "7", id: "20" })
    h.api.chooseChild()
    const first = h.navigations[0][1]
    first.fail?.()
    first.complete?.()
    assert.equal(parentSession.studentId, null)
    assert.equal(parentSession.consented, false)
    assert.equal(h.navigations.length, 1)
    await foreground()
    assert.deepEqual(h.navigations.map(([, o]) => o.url), ["/pages/auth/login", "/pages/auth/login"])
    h.navigations[1][1].success()
    await foreground()
    assert.equal(h.navigations.length, 2)
    assert.equal(parentSession.takeAutomaticLogin(), true)
  })

  test(`共享相册${name}继续从个人页切换孩子`, async t => {
    const h = createHarness(t, page)
    h.api.chooseChild()
    assert.deepEqual(h.navigations, [["switchTab", { url: "/pages/profile/index" }]])
  })
}

test("只读相册主动退出后显式重试不重复退出，也不触发自动登录", async t => {
  const students = [{ id: 7, album_read_only: true }]
  const parentSession = parentPageSession(students, true)
  const h = createHarness(t, albumIndexPage, { students, fetchers: { parentSession } })
  await h.load({ student_id: "7" })
  uni.showModal = o => o.success({ confirm: true })
  await h.api.signOut()
  h.navigations[0][1].fail?.()
  assert.equal(parentSession.retryAuthRedirect(uni), true)
  assert.equal(parentSession.retryAuthRedirect(uni), false)
  h.navigations[1][1].success()
  assert.equal(parentSession.retryAuthRedirect(uni), false)
  assert.equal(parentSession.takeAutomaticLogin(), false)
  assert.equal(parentSession.token, "")
  assert.equal(h.calls.filter(([key]) => key === "logout").length, 1)
})

test("只读相册保存前重查失败立即撤下旧照片及大图，不发下载", async t => {
  const students = [{ id: 7, name: "小松", album_read_only: true }]
  const parentSession = parentPageSession(students, true)
  let reads = 0
  const h = createHarness(t, albumDetailPage, { students, fetchers: {
    parentSession,
    fetchParentClassAlbum: async () => {
      if (++reads > 1) throw { code: 40400, message: "相册不存在" }
      return { data: { id: 20, photos: [{ id: 4, file_url: "https://cdn.test/old.jpg" }] } }
    }
  } })
  await h.load({ id: "20", student_id: "7" })
  h.api.openPreview(0)
  assert.equal(h.api.preview.value.open, true)
  let downloads = 0
  uni.downloadFile = options => { downloads++; options.fail() }
  await h.api.saveCurrent()
  assert.equal(downloads, 0)
  assert.equal(h.api.preview.value.open, false)
  assert.equal(h.api.album.value, null)
  assert.doesNotMatch(await h.render(), /old\.jpg|保存原图/)
})

test("专属断网同步清空页面栈内的成长相册、班级相册和大图，晚到的下载不能写入设备", async t => {
  const parentSession = parentPageSession()
  const options = { fetchers: { parentSession } }
  const growth = createHarness(t, growthAlbumPage, options)
  const index = createHarness(t, albumIndexPage, options)
  const detail = createHarness(t, albumDetailPage, options)
  await growth.load()
  growth.api.openPreview(growth.api.monthGroups.value[0], 0)
  await index.load()
  await detail.load({ id: "20", student_id: "7" })
  detail.api.openPreview(0)
  let download
  let saves = 0
  uni.downloadFile = options => { download = options }
  uni.saveImageToPhotosAlbum = options => { saves++; options.success() }
  const save = detail.api.saveCurrent()
  await flush()
  assert.ok(download.url.includes("photo-1-"))
  parentSession.clear()
  download.success({ statusCode: 200, tempFilePath: "/tmp/old.jpg" })
  await save
  assert.equal(saves, 0)
  assert.equal(detail.api.preview.value.open, false)
  assert.deepEqual(growth.api.preview.value.items, [])
  for (const h of [growth, index, detail]) {
    assert.deepEqual(h.api.students.value, [])
    assert.doesNotMatch(await h.render(), /cdn\.test|乐乐|秋日远足|小一班/)
    h.unload()
  }
})

for (const [name, page] of [["成长相册", growthAlbumPage], ["班级相册", albumIndexPage], ["照片详情", albumDetailPage]]) {
  test(name + " 路由指定其他合法孩子仅用于本页，离开后名单完成不覆盖全局", async t => {
    let release
    const pending = new Promise(resolve => { release = resolve })
    const h = createHarness(t, page, { fetchers: { fetchStudents: async () => pending } })
    await h.load({ id: "20", student_id: "8" })
    h.unload()
    release({ data: { list: [{ id: 7 }, { id: 8 }] } })
    await flush()
    assert.equal(h.currentSid(), 7)
    assert.equal(h.calls.some(([name]) => name === "setCurrentStudentId"), false)
  })
}

test("13 成长相册迁移 DNA B，聚合摘要、月份分组与照片/视频筛选可用", async (t) => {
  const h = createHarness(t, growthAlbumPage)
  await h.load()
  let html = await h.render()
  assert.match(h.source, /import DnaPage from "@\/dna\/DnaPage\.vue"/)
  assert.match(html, /成长相册/)
  assert.match(html, /乐乐 · 共 2 张照片 · 1 段视频/)
  assert.match(html, /11 月/)
  assert.match(html, /10 月/)
  assert.match(html, /00:18/)
  assert.ok(h.calls.some(([name, params]) => name === "growthAlbum" && params.student_id === 7))
  assert.ok(h.calls.every(([name, params]) => name !== "growthAlbum" || !("month" in params)))

  h.api.activeFilter.value = "photo"
  html = await h.render()
  assert.match(html, /1-thumb\.jpg/)
  assert.doesNotMatch(html, /2\.mp4|00:18/)
  h.api.activeFilter.value = "video"
  html = await h.render()
  assert.match(html, /2-thumb\.jpg/)
  assert.match(html, /00:18/)
  assert.doesNotMatch(html, /1-thumb\.jpg|3-thumb\.jpg/)
})

test("13 未购买班级相册时不展示聚合照片，汇总回退到成长媒体", async (t) => {
  const h = createHarness(t, growthAlbumPage, { modules: ["growth"] })
  await h.load()
  const html = await h.render()
  assert.doesNotMatch(html, /3-thumb\.jpg/)
  assert.match(html, /乐乐 · 共 1 张照片 · 1 段视频/)
  assert.match(html, /仅显示成长记录中的照片和视频/)
  assert.ok(h.calls.some(([name]) => name === "entitlements"))
})

test("13 查看器媒体错误后重拉签名，同步当前 preview 且保留索引", async (t) => {
  let calls = 0
  let resolveRefresh
  const h = createHarness(t, growthAlbumPage, {
    fetchers: {
      fetchGrowthAlbum: async () => {
        calls += 1
        if (calls === 1) {
          return { data: { album_summary: { photos: 1, videos: 1 }, groups: [
            { date: "2026-11-12", media: [
              { id: 1, source: "growth", file_type: "image", file_url: "https://cdn.test/1-v1.jpg", thumb_url: "https://cdn.test/1-thumb-v1.jpg" },
              { id: 2, source: "growth", file_type: "video", file_url: "https://cdn.test/2-v1.mp4", thumb_url: "https://cdn.test/2-thumb-v1.jpg", duration: 18 }
            ] }
          ] } }
        }
        return new Promise((resolve) => { resolveRefresh = resolve })
      }
    }
  })
  await h.load()
  h.api.openPreview(h.api.monthGroups.value[0], 1)
  const refresh = h.api.onPreviewMediaError()
  assert.equal(h.api.previewError.value, true)
  assert.equal(h.api.refreshingMedia.value, true)
  assert.equal(h.api.preview.value.index, 1)
  assert.match(await h.render(), /媒体暂时无法加载/)
  assert.match(h.source, /<video[\s\S]*@error="onPreviewMediaError"/)

  await flush()
  resolveRefresh({ data: { album_summary: { photos: 1, videos: 1 }, groups: [
    { date: "2026-11-12", media: [
      { id: 1, source: "growth", file_type: "image", file_url: "https://cdn.test/1-v2.jpg", thumb_url: "https://cdn.test/1-thumb-v2.jpg" },
      { id: 2, source: "growth", file_type: "video", file_url: "https://cdn.test/2-v2.mp4", thumb_url: "https://cdn.test/2-thumb-v2.jpg", duration: 18 }
    ] }
  ] } })
  await refresh
  assert.equal(h.api.preview.value.index, 1)
  assert.equal(h.api.previewCurrent.value.file_url, "https://cdn.test/2-v2.mp4")
  assert.equal(h.api.previewError.value, false)
  assert.equal(h.api.refreshingMedia.value, false)
})

test("13 成长相册刷新移除当前照片或整月时清空预览，翻页不能显示旧图", async (t) => {
  for (const remaining of [[], [2]]) {
    let ids = [1, 2]
    const h = createHarness(t, growthAlbumPage, {
      fetchers: {
        fetchGrowthAlbum: async () => ({ data: {
          groups: ids.length ? [{ date: "2026-11-12", media: ids.map(id => ({
            id, source: "growth", file_type: "image", file_url: `https://cdn.test/image-${id}.jpg`
          })) }] : []
        } })
      }
    })
    await h.load()
    h.api.openPreview(h.api.monthGroups.value[0], 0)
    assert.equal(h.api.preview.value.open, true)
    ids = remaining
    await h.api.onPreviewMediaError()
    h.api.stepPreview(1)
    assert.equal(h.api.preview.value.open, false)
    assert.deepEqual(h.api.preview.value.items, [])
    assert.doesNotMatch(await h.render(), /image-1\.jpg|preview-layer/)
  }
})

test("13 查看器刷新失败保留错误态，显式重试可恢复", async (t) => {
  let calls = 0
  const h = createHarness(t, growthAlbumPage, {
    fetchers: {
      fetchGrowthAlbum: async () => {
        calls += 1
        if (calls === 2) throw new Error("SIGNED_URL_EXPIRED")
        const version = calls === 1 ? 1 : 3
        return { data: { album_summary: { photos: 1, videos: 0 }, groups: [
          { date: "2026-11-12", media: [
            { id: 1, source: "growth", file_type: "image", file_url: `https://cdn.test/1-v${version}.jpg`, thumb_url: `https://cdn.test/1-thumb-v${version}.jpg` }
          ] }
        ] } }
      }
    }
  })
  await h.load()
  h.api.openPreview(h.api.monthGroups.value[0], 0)
  await h.api.onPreviewMediaError()
  assert.equal(h.api.previewError.value, true)
  assert.equal(h.api.refreshingMedia.value, false)
  assert.match(await h.render(), /重新加载媒体/)

  await h.api.refreshPreviewMedia(true)
  assert.equal(h.api.previewCurrent.value.file_url, "https://cdn.test/1-v3.jpg")
  assert.equal(h.api.previewError.value, false)
})

test("13 非法/越权/多孩未选孩子时失败关闭，不请求媒体也不渲染旧数据", async (t) => {
  for (const query of [{ student_id: "abc" }, { student_id: "0" }, { student_id: "999" }]) {
    const h = createHarness(t, growthAlbumPage)
    await h.load(query)
    assert.equal(h.calls.some(([name]) => name === "growthAlbum"), false)
    assert.match(await h.render(), /无权查看该孩子的媒体|无效的孩子信息/)
  }
  const h = createHarness(t, growthAlbumPage, { initialSid: null })
  await h.load()
  assert.equal(h.calls.some(([name]) => name === "growthAlbum"), false)
  assert.match(await h.render(), /请选择孩子后查看相册/)
})

test("13 单孩家庭可自动解析，转班后接口返回的历史月份继续展示", async (t) => {
  const h = createHarness(t, growthAlbumPage, {
    initialSid: null,
    students: [{ id: 7, name: "乐乐", class_name: "小一班" }],
    growthAlbum: { total: 1, album_summary: { photos: 1, videos: 0 }, groups: [
      { date: "2026-09-18", media: [{ id: 99, file_type: "image", file_url: "https://cdn.test/history.jpg", thumb_url: "https://cdn.test/history-thumb.jpg", album_id: 88, source: "class_album", duration: 0 }] }
    ] }
  })
  await h.load()
  assert.ok(h.calls.some(([name, params]) => name === "growthAlbum" && params.student_id === 7))
  assert.match(await h.render(), /9 月/)
  assert.match(await h.render(), /history-thumb\.jpg/)
})

test("13 转班前后的月份展示不同测试图片", async (t) => {
  const h = createHarness(t, growthAlbumPage, {
    initialSid: null,
    students: [{ id: 7, name: "乐乐", class_name: "小一班" }],
    growthAlbum: transferHistory()
  })
  await h.load()
  assert.ok(h.calls.some(([name, params]) => name === "growthAlbum" && params.student_id === 7))
  const html = await h.render()
  assert.match(html, /12 月[\s\S]*3 月/)
  const photos = transferHistory().groups.map(group => group.media[0].thumb_url)
  assert.notEqual(photos[0], photos[1])
  for (const photo of photos) assert.ok(html.includes(photo))
})

test("15 班级相册迁移 DNA B，默认展示精选与两列相册网格", async (t) => {
  const h = createHarness(t, albumIndexPage)
  await h.load()
  const html = await h.render()
  assert.match(h.source, /import DnaPage from "@\/dna\/DnaPage\.vue"/)
  assert.match(html, /班级相册/)
  assert.match(html, /精选相册/)
  assert.doesNotMatch(html, /本月精选/)
  assert.match(html, /全部相册/)
  assert.match(html, /秋日远足/)
  assert.match(html, /手工课/)
  assert.match(html, /album-20\.jpg/)
  assert.match(html, /album-21\.jpg/)
  assert.ok(h.calls.some(([name, params]) => name === "classAlbums" && params.student_id === 7))
})

test("15 仅一个相册时只展示精选，不留下空网格", async (t) => {
  const h = createHarness(t, albumIndexPage, {
    albumList: { total: 1, classwide_enabled: true, list: [
      { id: 20, title: "秋日远足", album_date: "2026-11-12", visible_photo_count: 1, cover_urls: ["https://cdn.test/album-20.jpg"] }
    ] }
  })
  await h.load()
  const html = await h.render()
  assert.match(html, /小一班/)
  assert.match(html, /共 1 个相册/)
  assert.match(html, /精选相册/)
  assert.doesNotMatch(html, /本月精选/)
  assert.match(html, /秋日远足/)
  assert.doesNotMatch(html, /全部相册|class="album-grid"/)
})

test("15 空态使用 DNA 状态块与回首页单一主动作", async (t) => {
  const h = createHarness(t, albumIndexPage, { albumList: { total: 0, list: [], classwide_enabled: true } })
  await h.load()
  const html = await h.render()
  assert.match(html, /还没有相册/)
  assert.match(html, /老师上传照片后会显示在这里/)
  assert.match(html, /回到首页/)
})

test("15 到期只读仍加载历史，提供联系园所入口；续费后恢复，未购买才整页锁定", async (t) => {
  const expired = createHarness(t, albumIndexPage, { moduleState: "expired" })
  await expired.load()
  let html = await expired.render()
  assert.match(html, /到期只读/)
  assert.match(html, /秋日远足/)
  assert.match(html, /联系园所管理员/)
  assert.ok(expired.calls.some(([name]) => name === "classAlbums"))
  expired.api.contactKindergarten()
  assert.deepEqual(expired.navigations.at(-1), ["navigateTo", { url: "/pages/class/index" }])
  expired.setModuleState("active")
  await expired.api.loadAlbums()
  html = await expired.render()
  assert.doesNotMatch(html, /到期只读/)

  const unpurchased = createHarness(t, albumIndexPage, { modules: [] })
  await unpurchased.load()
  assert.match(await unpurchased.render(), /班级相册未开通/)
  assert.equal(unpurchased.calls.some(([name]) => name === "classAlbums"), false)
})

test("15 孩子解析失败时不清空后继续请求，也不展示相册", async (t) => {
  const h = createHarness(t, albumIndexPage, { initialSid: null })
  await h.load()
  assert.equal(h.calls.some(([name]) => name === "classAlbums"), false)
  assert.match(await h.render(), /请选择孩子后查看相册/)
})

test("16 相册详情迁移 DNA B，媒体错误只刷新当前照片签名并保留预览索引", async (t) => {
  let version = 1
  let requests = 0
  let release
  const pending = new Promise(resolve => { release = resolve })
  const h = createHarness(t, albumDetailPage, {
    fetchers: {
      fetchParentClassAlbum: async (id, params) => {
        requests += 1
        assert.equal(params.student_id, 7)
        const current = version++
        if (current === 2) await pending
        return { data: { id, title: "秋日远足", album_date: "2026-11-12", visible_photo_count: 2, photos: [
          { id: 1, file_url: `https://cdn.test/photo-1-v${current}.jpg`, thumb_url: `https://cdn.test/photo-1-thumb-v${current}.jpg` },
          { id: 2, file_url: `https://cdn.test/photo-2-v${current}.jpg`, thumb_url: `https://cdn.test/photo-2-thumb-v${current}.jpg` }
        ] } }
      }
    }
  })
  await h.load({ id: "20", student_id: "7" })
  let html = await h.render()
  assert.match(h.source, /import DnaPage from "@\/dna\/DnaPage\.vue"/)
  assert.match(html, /秋日远足/)
  assert.match(html, /photo-1-thumb-v1\.jpg/)
  assert.doesNotMatch(html, /保存全部|视频|作者/)

  h.api.openPreview(1)
  const before = h.api.preview.value.index
  const refresh = h.api.refreshPhotoSignature(h.api.currentPhoto.value)
  h.api.stepPreview(-1)
  assert.equal(h.api.preview.value.index, before, "签名刷新期间不得切图串改当前照片")
  const during = await h.render()
  assert.match(during, /正在刷新图片/)
  assert.doesNotMatch(during, /class="viewer-image"/)
  assert.doesNotMatch(during, /class="viewer-actions"/)
  await h.api.saveCurrent()
  assert.equal(h.api.saving.value, false)
  release()
  await refresh
  assert.doesNotMatch(await h.render(), /正在刷新图片/)
  assert.match(await h.render(), /class="viewer-actions"/)
  assert.equal(h.api.preview.value.index, before)
  assert.match(h.api.currentPhoto.value.file_url, /photo-2-v2\.jpg/)
  assert.equal(requests, 2)
})

test("16 非法孩子失败关闭，不请求相册；空相册显示中性空态", async (t) => {
  const invalid = createHarness(t, albumDetailPage)
  await invalid.load({ id: "20", student_id: "999" })
  assert.equal(invalid.calls.some(([name]) => name === "classAlbum"), false)
  assert.match(await invalid.render(), /无权查看该孩子的媒体|无效的孩子信息/)

  const empty = createHarness(t, albumDetailPage, { albumDetail: { id: 20, title: "空相册", album_date: "2026-11-12", visible_photo_count: 0, photos: [] } })
  await empty.load({ id: "20", student_id: "7" })
  assert.match(await empty.render(), /暂时没有可见照片/)
})

test("切换班内共享后列表与详情携带相同范围",async t=>{
  const h=createHarness(t,albumIndexPage)
  await h.load({student_id:"7"})
  h.api.selectScope("all")
  await flush()
  assert.equal(h.calls.filter(v=>v[0]==="classAlbums").at(-1)[1].scope,"all")
  h.api.openAlbum({id:20})
  assert.match(JSON.stringify(h.navigations),/scope=all/)
})

test("撤回后重新取签名不保留旧照片和大图",async t=>{
  let allowed=true
  const h=createHarness(t,albumDetailPage,{fetchers:{fetchParentClassAlbum:async id=>({data:{id,photos:allowed?[{id:1,file_url:"https://cdn.test/removed.jpg"}]:[]}})}})
  await h.load({id:"20",student_id:"7"})
  h.api.openPreview(0)
  allowed=false
  await h.api.refreshPhotoSignature(h.api.currentPhoto.value)
  assert.equal(h.api.preview.value.open,false)
  assert.doesNotMatch(await h.render(),/removed.jpg/)
})
