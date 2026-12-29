import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { compileScript, parse } from "@vue/compiler-sfc"
import * as vue from "vue"

import * as time from "../src/utils/time.js"
import * as albums from "../src/utils/albums.js"

const HERE = dirname(fileURLToPath(import.meta.url))
const vueBindings = Object.fromEntries(
  Object.entries(vue).filter(([key]) => /^[A-Za-z_$][\w$]*$/.test(key))
)
const flush = () => new Promise((resolve) => setImmediate(resolve))

function loadPage(relative, id, bindings) {
  const filename = join(HERE, relative)
  const source = readFileSync(filename, "utf8")
  const { descriptor } = parse(source, { filename })
  const compiled = compileScript(descriptor, { id })
  const script = compiled.content
    .replace(/^import\s+[\s\S]*?\s+from\s+["'][^"']+["'];?\s*$/gm, "")
    .replace("export default", "return")
  const component = new Function(...Object.keys(bindings), script)(...Object.values(bindings))
  return { source, api: component.setup({}, { expose() {} }) }
}

function entitlementBindings(state, calls, boundaryCallback) {
  return {
    teacherSession: null,
    loadEntitlements: async (force) => {
      calls.push(["entitlements", force])
      return { modules: ["base", "growth", "album"] }
    },
    hasModule: (code) => code !== "growth_report",
    getModuleAccess: () => ({ state: state.value, read_only: state.value === "expired" }),
    canWriteModule: () => state.value === "active" || state.value === "grace",
    watchModuleBoundary: (_code, callback) => {
      boundaryCallback.value = callback
      return {
        restart() { calls.push(["boundary-restart"]) },
        stop() { calls.push(["boundary-stop"]) }
      }
    }
  }
}

function uniStub(calls, navigations, toasts) {
  return {
    navigateTo(options) { navigations.push(options) },
    showToast(options) { toasts.push(options) },
    showModal(options) { options?.success?.({ confirm: false }) },
    stopPullDownRefresh() { calls.push(["stopPullDownRefresh"]) },
    setNavigationBarTitle() {}
  }
}

test("TC-NEW-ENT-0030 teacher growth index wires force refresh, boundary wakeup and renewal recovery", async () => {
  const calls = []
  const navigations = []
  const toasts = []
  const state = { value: "active" }
  const boundaryCallback = { value: null }
  let showHandler
  let unloadHandler
  const bindings = {
    ...vueBindings,
    ...time,
    ...entitlementBindings(state, calls, boundaryCallback),
    ensureLogin: async () => calls.push(["login"]),
    fetchTeacherGrowthLogs: async () => ({ data: { list: [] } }),
    fetchTeacherClassInfo: async () => ({ data: { name: "小一班" } }),
    createMediaErrorHandler: (reload) => reload,
    PageShell: { render() { return vue.h("main", this.$slots.default?.()) } },
    onShow(handler) { showHandler = handler },
    onPullDownRefresh() {},
    onUnload(handler) { unloadHandler = handler },
    uni: uniStub(calls, navigations, toasts)
  }
  const { api } = loadPage("../src/pages/growth/index.vue", "teacher-growth-index-entitlement", bindings)

  showHandler()
  await flush()
  assert.equal(calls.filter(([name]) => name === "entitlements").at(-1)[1], true)
  assert.ok(calls.some(([name]) => name === "boundary-restart"))
  assert.equal(api.canWrite.value, true)
  assert.equal(api.publishLabel.value, "发布")

  state.value = "expired"
  boundaryCallback.value()
  assert.equal(api.readOnly.value, true)
  assert.equal(api.canWrite.value, false)
  assert.equal(api.publishLabel.value, "到期只读")
  api.goCreate()
  assert.equal(navigations.length, 0)

  state.value = "unpurchased"
  boundaryCallback.value()
  assert.equal(api.publishLabel.value, "未开通")
  api.goCreate()
  assert.match(toasts.at(-1).title, /未开通/)

  state.value = "grace"
  boundaryCallback.value()
  assert.equal(api.publishLabel.value, "发布")
  assert.equal(api.canWrite.value, true)

  state.value = "active"
  showHandler()
  await flush()
  assert.equal(api.readOnly.value, false)
  api.goCreate()
  assert.deepEqual(navigations, [{ url: "/pages/growth/create" }])

  unloadHandler()
  assert.ok(calls.some(([name]) => name === "boundary-stop"))
})

test("TC-NEW-ENT-0030 teacher growth create refreshes entitlements on real onShow after renewal", async () => {
  const calls = []
  const toasts = []
  const state = { value: "expired" }
  const boundaryCallback = { value: null }
  let loadHandler
  let showHandler
  let unloadHandler
  const noopAsync = async () => ({ data: {} })
  const bindings = {
    ...vueBindings,
    ...time,
    ...entitlementBindings(state, calls, boundaryCallback),
    ensureLogin: async () => calls.push(["login"]),
    createTeacherGrowthLog: noopAsync,
    fetchTeacherGrowthLog: noopAsync,
    updateTeacherGrowthLog: noopAsync,
    uploadGrowthMedia: noopAsync,
    fetchPresentStudents: noopAsync,
    fetchTeacherClassStudents: async () => ({ data: { list: [] } }),
    fetchTeacherClassInfo: async () => { calls.push(["class-info"]); return { data: {} } },
    fetchDict: async () => ({ data: { items: [] } }),
    fetchTeacherAchievements: noopAsync,
    grantAchievement: noopAsync,
    pickImages: async () => [],
    createMediaErrorHandler: (reload) => reload,
    PageShell: { render() { return vue.h("main", this.$slots.default?.()) } },
    onLoad(handler) { loadHandler = handler },
    onShow(handler) { showHandler = handler },
    onUnload(handler) { unloadHandler = handler },
    uni: uniStub(calls, [], toasts)
  }
  const { api } = loadPage("../src/pages/growth/create.vue", "teacher-growth-create-entitlement", bindings)

  await loadHandler({})
  await flush()
  assert.equal(api.entitlementReady.value, true)
  assert.equal(api.readOnly.value, true)
  assert.equal(calls.filter(([name]) => name === "entitlements").at(-1)[1], true)

  state.value = "active"
  await showHandler()
  await flush()
  assert.equal(calls.filter(([name]) => name === "entitlements").at(-1)[1], true)
  assert.equal(api.readOnly.value, false)
  assert.equal(api.unavailable.value, false)
  api.form.value.content = "续费后继续记录"
  assert.equal(api.canSubmit.value, true)
  assert.ok(calls.some(([name]) => name === "class-info"), "续费后恢复可写时必须补齐页面初始化数据")

  unloadHandler()
  assert.ok(calls.some(([name]) => name === "boundary-stop"))
})

test("TC-NEW-ENT-0029 teacher growth create closes write sheets when entitlement is lost", async () => {
  const calls = []
  const toasts = []
  const state = { value: "active" }
  const boundaryCallback = { value: null }
  let loadHandler
  let showHandler
  let unloadHandler
  const noopAsync = async () => ({ data: {} })
  const bindings = {
    ...vueBindings,
    ...time,
    ...entitlementBindings(state, calls, boundaryCallback),
    ensureLogin: async () => calls.push(["login"]),
    createTeacherGrowthLog: noopAsync,
    fetchTeacherGrowthLog: noopAsync,
    updateTeacherGrowthLog: noopAsync,
    uploadGrowthMedia: noopAsync,
    fetchPresentStudents: noopAsync,
    fetchTeacherClassStudents: async () => ({ data: { list: [{ student_id: 11, name: "乐乐" }] } }),
    fetchTeacherClassInfo: noopAsync,
    fetchDict: async () => ({ data: { items: [] } }),
    fetchTeacherAchievements: noopAsync,
    grantAchievement: noopAsync,
    pickImages: async () => [],
    createMediaErrorHandler: (reload) => reload,
    PageShell: { render() { return vue.h("main", this.$slots.default?.()) } },
    onLoad(handler) { loadHandler = handler },
    onShow(handler) { showHandler = handler },
    onUnload(handler) { unloadHandler = handler },
    uni: uniStub(calls, [], toasts)
  }
  const { api } = loadPage("../src/pages/growth/create.vue", "teacher-growth-create-sheet-lock", bindings)

  await loadHandler({})
  await flush()
  api.form.value.media = [{ status: "done", student_ids: [], suggestions: [] }]

  api.openPickSheet()
  assert.equal(api.sheetOpen.value, true)
  state.value = "expired"
  boundaryCallback.value()
  assert.equal(api.sheetOpen.value, false, "到期边界必须关闭选幼弹层")
  assert.deepEqual(api.form.value.student_ids, [])

  state.value = "active"
  boundaryCallback.value()
  api.openSingleNaming(0)
  assert.equal(api.sheetOpen.value, true)
  api.sheetPicked.value = new Set([11])
  state.value = "expired"
  api.confirmSheet()
  assert.equal(api.sheetOpen.value, false, "不可写时确认必须关闭照片点名弹层")
  assert.deepEqual(api.form.value.media[0].student_ids, [], "不可写时确认不得改写草稿")

  state.value = "active"
  boundaryCallback.value()
  api.openPickSheet()
  state.value = "unpurchased"
  await showHandler()
  await flush()
  assert.equal(api.sheetOpen.value, false, "onShow 刷新为未开通时必须关闭所有写弹层")
  unloadHandler()
})

test("TC-NEW-ENT-0030 teacher album wires onShow refresh, boundary wakeup and write guards", async () => {
  const calls = []
  const navigations = []
  const toasts = []
  const state = { value: "active" }
  const boundaryCallback = { value: null }
  let showHandler
  let unloadHandler
  const noopAsync = async () => ({ data: {} })
  const bindings = {
    ...vueBindings,
    ...time,
    ...albums,
    ...entitlementBindings(state, calls, boundaryCallback),
    ensureLogin: async () => calls.push(["login"]),
    fetchTeacherAlbumStats: noopAsync,
    fetchTeacherAlbums: noopAsync,
    fetchTeacherAlbum: noopAsync,
    fetchTeacherClassStudents: async () => ({ data: { list: [] } }),
    createTeacherAlbum: noopAsync,
    deleteTeacherAlbum: noopAsync,
    publishTeacherAlbum: noopAsync,
    unpublishTeacherAlbum: noopAsync,
    updateTeacherAlbum: noopAsync,
    uploadAlbumPhoto: noopAsync,
    pickImages: async () => [],
    createMediaErrorHandler: (reload) => reload,
    PageShell: { render() { return vue.h("main", this.$slots.default?.()) } },
    onLoad() {},
    onShow(handler) { showHandler = handler },
    onUnload(handler) { unloadHandler = handler },
    uni: uniStub(calls, navigations, toasts)
  }
  const { api, source } = loadPage("../src/pages/album/index.vue", "teacher-album-entitlement", bindings)

  showHandler()
  await flush()
  assert.equal(calls.filter(([name]) => name === "entitlements").at(-1)[1], true)
  assert.equal(api.canWrite.value, true)
  assert.equal(api.uploadLabel.value, "上传照片")
  api.openUpload()
  assert.equal(api.uploadOpen.value, true)
  api.closeUpload()

  state.value = "expired"
  boundaryCallback.value()
  assert.equal(api.canWrite.value, false)
  assert.equal(api.uploadLabel.value, "到期只读")
  api.openUpload()
  assert.equal(api.uploadOpen.value, false)
  assert.match(toasts.at(-1).title, /已到期/)

  state.value = "unpurchased"
  boundaryCallback.value()
  assert.equal(api.uploadLabel.value, "未开通")
  api.openUpload()
  assert.equal(api.uploadOpen.value, false)
  assert.match(toasts.at(-1).title, /未开通/)

  state.value = "grace"
  boundaryCallback.value()
  assert.equal(api.uploadLabel.value, "上传照片")
  assert.equal(api.canWrite.value, true)

  state.value = "active"
  showHandler()
  await flush()
  api.openUpload()
  assert.equal(api.uploadOpen.value, true)

  for (const handler of ["runViewerAction", "onViewerEdit", "openUpload", "pickPhotos", "retryPhoto", "submitForm"]) {
    assert.match(source, new RegExp(`function\\s+${handler}\\b`), handler)
  }
  assert.match(source, /loadEntitlements\(true\)/)
  assert.match(source, /if \(!canWriteModule\("album"\)/)
  unloadHandler()
  assert.ok(calls.some(([name]) => name === "boundary-stop"))
})

test("TC-NEW-ENT-0029 teacher album closes upload sheet when entitlement is lost", async () => {
  const calls = []
  const toasts = []
  const state = { value: "active" }
  const boundaryCallback = { value: null }
  let showHandler
  let unloadHandler
  let createCalls = 0
  const noopAsync = async () => ({ data: {} })
  const bindings = {
    ...vueBindings,
    ...time,
    ...albums,
    ...entitlementBindings(state, calls, boundaryCallback),
    ensureLogin: async () => calls.push(["login"]),
    fetchTeacherAlbumStats: noopAsync,
    fetchTeacherAlbums: noopAsync,
    fetchTeacherAlbum: noopAsync,
    fetchTeacherClassStudents: async () => ({ data: { list: [] } }),
    createTeacherAlbum: async () => { createCalls += 1 },
    deleteTeacherAlbum: noopAsync,
    publishTeacherAlbum: noopAsync,
    unpublishTeacherAlbum: noopAsync,
    updateTeacherAlbum: noopAsync,
    uploadAlbumPhoto: noopAsync,
    pickImages: async () => [],
    createMediaErrorHandler: (reload) => reload,
    PageShell: { render() { return vue.h("main", this.$slots.default?.()) } },
    onLoad() {},
    onShow(handler) { showHandler = handler },
    onUnload(handler) { unloadHandler = handler },
    uni: uniStub(calls, [], toasts)
  }
  const { api } = loadPage("../src/pages/album/index.vue", "teacher-album-upload-lock", bindings)

  showHandler()
  await flush()
  api.openUpload()
  assert.equal(api.uploadOpen.value, true)

  state.value = "expired"
  boundaryCallback.value()
  assert.equal(api.uploadOpen.value, false, "到期边界必须关闭上传弹层")

  api.uploadOpen.value = true
  await api.submitForm()
  assert.equal(api.uploadOpen.value, false, "不可写时提交必须关闭残留上传弹层")
  assert.equal(createCalls, 0, "不可写时提交不得创建相册")

  state.value = "active"
  boundaryCallback.value()
  api.openUpload()
  assert.equal(api.uploadOpen.value, true)
  state.value = "unpurchased"
  boundaryCallback.value()
  assert.equal(api.uploadOpen.value, false, "未开通边界必须关闭上传弹层")
  unloadHandler()
})

test("TC-NEW-ENT-0030 teacher album blocks upload handlers until entitlements are ready", async () => {
  const calls = []
  const toasts = []
  const boundaryCallback = { value: null }
  const pendingEntitlements = new Promise(() => {})
  let showHandler
  let pickCalls = 0
  let createCalls = 0
  let updateCalls = 0
  const noopAsync = async () => ({ data: {} })
  const bindings = {
    ...vueBindings,
    ...time,
    ...albums,
    ...entitlementBindings({ value: "active" }, calls, boundaryCallback),
    loadEntitlements: (force) => {
      calls.push(["entitlements", force])
      return pendingEntitlements
    },
    ensureLogin: async () => calls.push(["login"]),
    fetchTeacherAlbumStats: noopAsync,
    fetchTeacherAlbums: noopAsync,
    fetchTeacherAlbum: noopAsync,
    fetchTeacherClassStudents: async () => ({ data: { list: [] } }),
    createTeacherAlbum: async () => { createCalls += 1 },
    deleteTeacherAlbum: noopAsync,
    publishTeacherAlbum: noopAsync,
    unpublishTeacherAlbum: noopAsync,
    updateTeacherAlbum: async () => { updateCalls += 1 },
    uploadAlbumPhoto: noopAsync,
    pickImages: async () => { pickCalls += 1; return [] },
    createMediaErrorHandler: (reload) => reload,
    PageShell: { render() { return vue.h("main", this.$slots.default?.()) } },
    onLoad() {},
    onShow(handler) { showHandler = handler },
    onUnload() {},
    uni: uniStub(calls, [], toasts)
  }
  const { api, source } = loadPage("../src/pages/album/index.vue", "teacher-album-entitlement-pending", bindings)

  showHandler()
  await flush()
  assert.equal(api.canWrite.value, false)
  assert.match(source, /class="btn-upload"\s+:class="\{ 'is-disabled': !canWrite \}"/)

  api.openUpload()
  assert.equal(api.uploadOpen.value, false)

  await Promise.race([api.pickPhotos(), flush()])
  assert.equal(pickCalls, 0)

  api.form.value = { title: "秋日郊游", category: "activity", date: "2026-12-11", participants: [11] }
  api.participantsReady.value = true
  api.mediaList.value = [{
    id: 0,
    file_id: 1,
    file_url: "https://example.com/photo.jpg",
    thumb_url: "https://example.com/photo.jpg",
    width: 100,
    height: 100,
    status: "done",
    student_ids: null
  }]
  await Promise.race([api.submitForm(), flush()])
  assert.equal(createCalls, 0)
  api.editingAlbum.value = { id: 99 }
  await Promise.race([api.submitForm(), flush()])
  assert.equal(updateCalls, 0)
})

test("TC-NEW-ENT-0030 teacher album 四态转换保留 expired 历史并清空 unpurchased 列表", async () => {
  const calls = []
  const toasts = []
  const state = { value: "active" }
  const boundaryCallback = { value: null }
  let showHandler
  let loadHandler
  let unloadHandler
  const album = {
    id: 1,
    title: "秋日郊游",
    album_date: "2026-12-11",
    status: "published",
    category: "activity",
    photo_count: 1,
    cover_url: "https://example.com/photo.jpg",
  }
  const noopAsync = async () => ({ data: {} })
  const bindings = {
    ...vueBindings,
    ...time,
    ...albums,
    ...entitlementBindings(state, calls, boundaryCallback),
    ensureLogin: async () => calls.push(["login"]),
    fetchTeacherAlbumStats: async () => ({ data: { total_photos: 1, monthly_new: 1, album_count: 1 } }),
    fetchTeacherAlbums: async () => ({ data: { list: [album], total: 1 } }),
    fetchTeacherAlbum: noopAsync,
    fetchTeacherClassStudents: async () => ({ data: { list: [] } }),
    createTeacherAlbum: noopAsync,
    deleteTeacherAlbum: noopAsync,
    publishTeacherAlbum: noopAsync,
    unpublishTeacherAlbum: noopAsync,
    updateTeacherAlbum: noopAsync,
    uploadAlbumPhoto: noopAsync,
    pickImages: async () => [],
    createMediaErrorHandler: (reload) => reload,
    PageShell: { render() { return vue.h("main", this.$slots.default?.()) } },
    onLoad(handler) { loadHandler = handler },
    onShow(handler) { showHandler = handler },
    onUnload(handler) { unloadHandler = handler },
    uni: uniStub(calls, [], toasts)
  }
  const { api } = loadPage("../src/pages/album/index.vue", "teacher-album-entitlement-transition", bindings)

  loadHandler()
  await flush()
  showHandler()
  await flush()
  assert.equal(api.albums.value.length, 1)
  assert.equal(api.unavailable.value, false)

  state.value = "grace"
  boundaryCallback.value()
  assert.equal(api.canWrite.value, true)
  assert.equal(api.albums.value.length, 1)

  state.value = "expired"
  boundaryCallback.value()
  assert.equal(api.readOnly.value, true)
  assert.equal(api.canWrite.value, false)
  assert.equal(api.albums.value.length, 1)

  api.uploadOpen.value = true
  api.viewerOpen.value = true
  state.value = "unpurchased"
  showHandler()
  await flush()
  assert.equal(api.unavailable.value, true)
  assert.deepEqual(api.albums.value, [])
  assert.equal(api.total.value, 0)
  assert.deepEqual(api.stats.value, { total_photos: 0, monthly_new: 0, album_count: 0 })
  assert.equal(api.hasLoaded.value, false)
  assert.equal(api.uploadOpen.value, false)
  assert.equal(api.viewerOpen.value, false)
  assert.equal(api.uploadLabel.value, "未开通")

  state.value = "active"
  showHandler()
  await flush()
  assert.equal(api.unavailable.value, false)
  assert.equal(api.albums.value.length, 1)
  assert.equal(api.canWrite.value, true)
  unloadHandler()
})

test("TC-NEW-ENT-0030 teacher growth detail 四态转换保留 expired 历史并清空 unpurchased 内容", async () => {
  const calls = []
  const toasts = []
  const state = { value: "active" }
  const boundaryCallback = { value: null }
  let loadHandler
  let showHandler
  let unloadHandler
  let detailCalls = 0
  let commentCalls = 0
  const record = {
    id: 101,
    content: "午睡起床后，乐乐第一次自己系好了鞋带。",
    date: "2026-12-11",
    created_at: "2026-12-11T01:20:00Z",
    media: [{ id: 1, file_url: "https://example.com/photo.jpg", thumb_url: "https://example.com/photo.jpg" }]
  }
  const noopAsync = async () => ({ data: {} })
  const bindings = {
    ...vueBindings,
    ...time,
    ...entitlementBindings(state, calls, boundaryCallback),
    ensureLogin: async () => calls.push(["login"]),
    fetchTeacherGrowthLog: async () => {
      detailCalls += 1
      calls.push(["detail"])
      return { data: record }
    },
    fetchTeacherGrowthComments: async () => {
      commentCalls += 1
      calls.push(["comments"])
      return { data: { list: [{ id: 11, content: "今天晚上他要给爸爸演示。", user: { nickname: "乐乐妈妈" } }], total: 1, root_total: 1, has_more: false } }
    },
    createTeacherGrowthComment: noopAsync,
    fetchGrowthTaggingStatus: noopAsync,
    reviewMediaSuggestion: noopAsync,
    confirmHighSuggestions: noopAsync,
    fetchPresentStudents: noopAsync,
    applyClassRoster: noopAsync,
    likeTeacherGrowthComment: noopAsync,
    unlikeTeacherGrowthComment: noopAsync,
    fetchTeacherClassStudents: async () => ({ data: { list: [] } }),
    fetchTeacherAchievements: async () => ({ data: { list: [] } }),
    grantAchievement: noopAsync,
    relationLabel: (value) => value || "家长",
    createMediaErrorHandler: (reload) => reload,
    PageShell: { render() { return vue.h("main", this.$slots.default?.()) } },
    onLoad(handler) { loadHandler = handler },
    onShow(handler) { showHandler = handler },
    onUnload(handler) { unloadHandler = handler },
    uni: uniStub(calls, [], toasts)
  }
  const { api, source } = loadPage("../src/pages/growth/detail.vue", "teacher-growth-detail-entitlement-transition", bindings)

  loadHandler({ id: "101" })
  await flush()
  assert.equal(api.record.value.content, record.content)
  assert.equal(api.media.value.length, 1)
  assert.equal(api.comments.value.length, 1)
  assert.equal(api.hasLoaded.value, true)
  assert.equal(api.unavailable.value, false)

  state.value = "grace"
  boundaryCallback.value()
  assert.equal(api.canWrite.value, true)
  assert.equal(api.record.value.content, record.content)

  state.value = "expired"
  boundaryCallback.value()
  assert.equal(api.readOnly.value, true)
  assert.equal(api.canWrite.value, false)
  assert.equal(api.record.value.content, record.content)
  assert.equal(api.comments.value.length, 1)

  api.previewOpen.value = true
  api.grantOpen.value = true
  state.value = "unpurchased"
  await showHandler()
  await flush()
  assert.equal(api.unavailable.value, true)
  assert.deepEqual(api.record.value, {})
  assert.deepEqual(api.comments.value, [])
  assert.deepEqual(api.media.value, [])
  assert.equal(api.commentTotal.value, 0)
  assert.equal(api.hasLoaded.value, false)
  assert.equal(api.loading.value, false)
  assert.equal(api.previewOpen.value, false)
  assert.equal(api.grantOpen.value, false)
  assert.equal(detailCalls, 1, "未开通时不得继续请求受限详情")
  assert.equal(commentCalls, 1, "未开通时不得继续请求受限评论")
  assert.deepEqual(api.recordViews.value, [])
  assert.deepEqual(api.composerViews.value, [])
  assert.deepEqual(api.previewViews.value, [])
  assert.match(source, /v-else-if="unavailable && !accessEnded"/)
  assert.match(source, /成长记录未开通/)

  state.value = "active"
  await showHandler()
  await flush()
  assert.equal(api.unavailable.value, false)
  assert.equal(api.record.value.content, record.content)
  assert.equal(api.media.value.length, 1)
  assert.equal(api.comments.value.length, 1)
  assert.equal(api.hasLoaded.value, true)
  assert.equal(api.recordViews.value.length, 1)
  assert.equal(api.recordViews.value[0].record.content, record.content)
  assert.equal(api.recordViews.value[0].comments.length, 1)
  assert.equal(api.recordViews.value[0].achievements, api.achievements.value)
  assert.equal(detailCalls, 2)
  assert.equal(commentCalls, 2)
  unloadHandler()
})

test("TC-NEW-ENT-0030 teacher growth detail waits for entitlements and reloads achievements after renewal", async () => {
  const calls = []
  const toasts = []
  const achievementCalls = []
  const state = { value: "unpurchased" }
  const boundaryCallback = { value: null }
  let loadHandler
  let showHandler
  let unloadHandler
  let resolveEntitlements
  let entitlementCalls = 0
  let failAchievements = false
  const pendingEntitlements = new Promise(resolve => { resolveEntitlements = resolve })
  const record = { id: 101, content: "授权恢复后重新加载的正文", media: [] }
  const noopAsync = async () => ({ data: {} })
  const bindings = {
    ...vueBindings,
    ...time,
    ...entitlementBindings(state, calls, boundaryCallback),
    loadEntitlements: (force) => {
      calls.push(["entitlements", force])
      entitlementCalls += 1
      return entitlementCalls === 1 ? pendingEntitlements : Promise.resolve({ modules: ["base", "growth"] })
    },
    ensureLogin: async () => calls.push(["login"]),
    fetchTeacherGrowthLog: async () => ({ data: record }),
    fetchTeacherGrowthComments: async () => ({ data: { list: [], total: 0, root_total: 0, has_more: false } }),
    createTeacherGrowthComment: noopAsync,
    fetchGrowthTaggingStatus: noopAsync,
    reviewMediaSuggestion: noopAsync,
    confirmHighSuggestions: noopAsync,
    fetchPresentStudents: noopAsync,
    applyClassRoster: noopAsync,
    likeTeacherGrowthComment: noopAsync,
    unlikeTeacherGrowthComment: noopAsync,
    fetchTeacherClassStudents: async () => ({ data: { list: [] } }),
    fetchTeacherAchievements: async (options) => {
      achievementCalls.push(options)
      if (failAchievements) throw new Error("achievements unavailable")
      return { data: { list: [{ id: 1, name: "成长徽章" }] } }
    },
    grantAchievement: noopAsync,
    relationLabel: (value) => value || "家长",
    createMediaErrorHandler: (reload) => reload,
    PageShell: { render() { return vue.h("main", this.$slots.default?.()) } },
    onLoad(handler) { loadHandler = handler },
    onShow(handler) { showHandler = handler },
    onUnload(handler) { unloadHandler = handler },
    uni: uniStub(calls, [], toasts)
  }
  const { api } = loadPage("../src/pages/growth/detail.vue", "teacher-growth-detail-achievements-ready", bindings)

  loadHandler({ id: "101" })
  await flush()
  assert.equal(achievementCalls.length, 0, "授权 ready 前不得请求 achievements")

  resolveEntitlements({ modules: ["base"] })
  await flush()
  assert.equal(api.entitlementReady.value, true)
  assert.equal(api.unavailable.value, true)
  assert.equal(achievementCalls.length, 0, "未开通时不得请求 achievements")

  await showHandler()
  await flush()
  assert.equal(achievementCalls.length, 0, "onShow 仍未开通时不得请求 achievements")

  state.value = "active"
  await showHandler()
  await flush()
  assert.equal(achievementCalls.length, 1, "续费恢复 active 后必须补拉 achievements")
  assert.deepEqual(achievementCalls[0], { silent: true })
  assert.equal(api.achievements.value[0].name, "成长徽章")

  state.value = "unpurchased"
  boundaryCallback.value()
  assert.deepEqual(api.achievements.value, [], "从未开通边界切换时必须清空已加载的 achievements")

  failAchievements = true
  state.value = "grace"
  await showHandler()
  await flush()
  assert.equal(achievementCalls.length, 2, "恢复 grace 后也必须补拉 achievements")
  assert.deepEqual(achievementCalls[1], { silent: true })
  assert.deepEqual(toasts, [], "achievements 可选加载失败不得弹全局 toast")
  unloadHandler()
})

for (const scenario of ["unpurchased", "failure"]) {
  test(`TC-NEW-ENT-0030 teacher growth detail 首次 ${scenario} 后 onShow 续费恢复可重试`, async () => {
    const calls = []
    const state = { value: scenario === "unpurchased" ? "unpurchased" : "active" }
    const boundaryCallback = { value: null }
    let loadHandler
    let showHandler
    let unloadHandler
    let detailCalls = 0
    let commentCalls = 0
    const record = { id: 101, content: "续费后重新加载的正文", media: [] }
    const noopAsync = async () => ({ data: {} })
    const bindings = {
      ...vueBindings,
      ...time,
      ...entitlementBindings(state, calls, boundaryCallback),
      ensureLogin: async () => calls.push(["login"]),
      fetchTeacherGrowthLog: async () => {
        detailCalls += 1
        calls.push(["detail"])
        if (scenario === "failure" && detailCalls === 1) throw new Error("first detail request failed")
        return { data: record }
      },
      fetchTeacherGrowthComments: async () => {
        commentCalls += 1
        calls.push(["comments"])
        return { data: { list: [], total: 0, root_total: 0, has_more: false } }
      },
      createTeacherGrowthComment: noopAsync,
      fetchGrowthTaggingStatus: noopAsync,
      reviewMediaSuggestion: noopAsync,
      confirmHighSuggestions: noopAsync,
      fetchPresentStudents: noopAsync,
      applyClassRoster: noopAsync,
      likeTeacherGrowthComment: noopAsync,
      unlikeTeacherGrowthComment: noopAsync,
      fetchTeacherClassStudents: async () => ({ data: { list: [] } }),
      fetchTeacherAchievements: async () => ({ data: { list: [] } }),
      grantAchievement: noopAsync,
      relationLabel: (value) => value || "家长",
      createMediaErrorHandler: (reload) => reload,
      PageShell: { render() { return vue.h("main", this.$slots.default?.()) } },
      onLoad(handler) { loadHandler = handler },
      onShow(handler) { showHandler = handler },
      onUnload(handler) { unloadHandler = handler },
      uni: uniStub(calls, [], [])
    }
    const { api } = loadPage("../src/pages/growth/detail.vue", `teacher-growth-detail-entitlement-retry-${scenario}`, bindings)

    loadHandler({ id: "101" })
    await flush()
    assert.equal(api.hasLoaded.value, false)
    if (scenario === "unpurchased") {
      assert.equal(api.unavailable.value, true)
      assert.equal(detailCalls, 0)
      assert.equal(commentCalls, 0)
    } else {
      assert.equal(api.showError.value, true)
      assert.equal(detailCalls, 1)
      assert.equal(commentCalls, 1)
    }

    state.value = "active"
    await showHandler()
    await flush()
    assert.equal(api.unavailable.value, false)
    assert.equal(api.loadError.value, "")
    assert.equal(api.hasLoaded.value, true)
    assert.equal(api.record.value.content, record.content)
    assert.equal(detailCalls, scenario === "unpurchased" ? 1 : 2)
    assert.equal(commentCalls, scenario === "unpurchased" ? 1 : 2)
    assert.equal(calls.filter(([name]) => name === "entitlements").at(-1)[1], true)
    unloadHandler()
  })
}

test("TC-NEW-ENT-0030 teacher growth write pages keep real-time handlers guarded", () => {
  const create = readFileSync(join(HERE, "../src/pages/growth/create.vue"), "utf8")
  const detail = readFileSync(join(HERE, "../src/pages/growth/detail.vue"), "utf8")
  assert.match(create, /loadEntitlements\(true\)/)
  assert.match(create, /watchModuleBoundary\("growth"/)
  assert.match(create, /if \(!canWriteModule\("growth"\)/)
  assert.match(detail, /loadEntitlements\(true\)/)
  assert.match(detail, /watchModuleBoundary\("growth"/)
  for (const handler of ["submitComment", "toggleCommentLike", "goEdit", "confirmAllHigh", "reviewSuggestion", "applyRoster", "doGrant"]) {
    assert.match(detail, new RegExp(`function\\s+${handler}\\b`), handler)
  }
})

for (const [page, file, invoke] of [
  ["create", "../src/pages/growth/create.vue", "grantAfterPublish"],
  ["detail", "../src/pages/growth/detail.vue", "doGrant"]
]) {
  test(`TC-NEW-ENT-0032 teacher growth ${page} 授徽章入口与调用仅 active 放行`, async () => {
    for (const state of ["grace", "expired", "unpurchased", "active"]) {
      const calls = []
      const boundaryCallback = { value: null }
      const stateRef = { value: state }
      const grantCalls = []
      const noopAsync = async () => ({ data: {} })
      let loadHandler
      let unloadHandler
      const bindings = {
        ...vueBindings,
        ...time,
        ...entitlementBindings(stateRef, calls, boundaryCallback),
        ensureLogin: async () => calls.push(["login"]),
        createTeacherGrowthLog: noopAsync,
        fetchTeacherGrowthLog: noopAsync,
        updateTeacherGrowthLog: noopAsync,
        uploadGrowthMedia: noopAsync,
        fetchPresentStudents: noopAsync,
        fetchTeacherGrowthComments: noopAsync,
        createTeacherGrowthComment: noopAsync,
        fetchGrowthTaggingStatus: noopAsync,
        reviewMediaSuggestion: noopAsync,
        confirmHighSuggestions: noopAsync,
        applyClassRoster: noopAsync,
        likeTeacherGrowthComment: noopAsync,
        unlikeTeacherGrowthComment: noopAsync,
        fetchTeacherClassStudents: async () => ({ data: { list: [] } }),
        fetchTeacherClassInfo: noopAsync,
        fetchDict: async () => ({ data: { items: [] } }),
        fetchTeacherAchievements: async () => ({ data: { list: [{ id: 1, name: "成长徽章" }] } }),
        grantAchievement: async (...args) => { grantCalls.push(args) },
        relationLabel: (value) => value || "家长",
        pickImages: async () => [],
        createMediaErrorHandler: (reload) => reload,
        PageShell: { render() { return vue.h("main", this.$slots.default?.()) } },
        onLoad(handler) { loadHandler = handler },
        onShow() {},
        onUnload(handler) { unloadHandler = handler },
        uni: uniStub(calls, [], [])
      }
      const { api, source } = loadPage(file, `teacher-growth-${page}-grant-${state}`, bindings)

      if (page === "create") {
        await loadHandler({})
        await flush()
      } else {
        boundaryCallback.value()
      }
      stateRef.value = state
      boundaryCallback.value()

      assert.equal(api.canGrant.value, state === "active", `${page} ${state} 授徽章可用状态`)
      api.grant.value.achievement_id = 1
      api.grant.value.student_ids = [11]
      await api[invoke](page === "create" ? 99 : undefined)
      assert.equal(grantCalls.length, state === "active" ? 1 : 0, `${page} ${state} 授徽章调用次数`)

      if (page === "create") {
        assert.match(source, /v-if="!isEdit && canGrant && achievements.length"/)
      } else {
        assert.match(source, /v-if="canGrant && card\.achievements\.length"/)
        assert.match(source, /v-if="grantOpen && canGrant"/)
      }
      unloadHandler()
    }
  })
}
