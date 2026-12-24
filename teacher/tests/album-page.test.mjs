import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { compileScript, parse } from "@vue/compiler-sfc"
import * as vue from "vue"

import * as time from "../src/utils/time.js"
import * as albums from "../src/utils/albums.js"
import { createMediaErrorHandler } from "../src/utils/mediaRefresh.js"

const HERE = dirname(fileURLToPath(import.meta.url))
const vueBindings = Object.fromEntries(
  Object.entries(vue).filter(([key]) => /^[A-Za-z_$][\w$]*$/.test(key))
)
const flush = () => new Promise((resolve) => setImmediate(resolve))
const settle = async () => {
  for (let i = 0; i < 6; i += 1) await flush()
}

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

function albumFixture(overrides = {}) {
  return {
    id: 1,
    title: "秋日郊游",
    album_date: "2026-12-11",
    status: "draft",
    category: "activity",
    photo_count: 2,
    cover_url: "https://example.com/old-1.jpg",
    ...overrides
  }
}

function detailFixture(overrides = {}) {
  return {
    ...albumFixture(overrides),
    photos: overrides.photos || [
      { id: 11, file_id: 101, file_url: "https://example.com/old-1.jpg", thumb_url: "https://example.com/old-1.jpg" },
      { id: 12, file_id: 102, file_url: "https://example.com/old-2.jpg", thumb_url: "https://example.com/old-2.jpg" }
    ]
  }
}

function loadAlbumPage({
  state = { value: "active" },
  list = { value: [] },
  detail = { value: null },
  showModal,
  fetchAlbum
} = {}) {
  const calls = []
  const toasts = []
  const apiCalls = { create: 0, update: 0, publish: 0, unpublish: 0, delete: 0, upload: 0, pick: 0, list: 0, detail: 0, modal: 0 }
  const boundary = { value: null }
  let loadHandler
  let showHandler
  let unloadHandler
  const noopAsync = async () => ({ data: {} })
  const bindings = {
    ...vueBindings,
    ...time,
    ...albums,
    loadEntitlements: async (force) => {
      calls.push(["entitlements", force])
      return { modules: ["base", "album"] }
    },
    hasModule: (code) => code === "base" || code === "album",
    getModuleAccess: () => ({ state: state.value, read_only: state.value === "expired" }),
    canWriteModule: () => state.value === "active" || state.value === "grace",
    watchModuleBoundary: (_code, callback) => {
      boundary.value = callback
      return { restart() {}, stop() {} }
    },
    ensureLogin: async () => calls.push(["login"]),
    fetchTeacherAlbumStats: async () => ({ data: { total_photos: 2, monthly_new: 2, album_count: 1 } }),
    fetchTeacherAlbums: async () => {
      apiCalls.list += 1
      return { data: { list: list.value, total: list.value.length } }
    },
    fetchTeacherAlbum: fetchAlbum || (async () => {
      apiCalls.detail += 1
      return { data: detail.value }
    }),
    fetchTeacherClassStudents: async () => ({ data: { list: [] } }),
    createTeacherAlbum: async () => { apiCalls.create += 1 },
    updateTeacherAlbum: async () => { apiCalls.update += 1 },
    publishTeacherAlbum: async () => { apiCalls.publish += 1 },
    unpublishTeacherAlbum: async () => { apiCalls.unpublish += 1 },
    deleteTeacherAlbum: async () => { apiCalls.delete += 1 },
    uploadAlbumPhoto: async () => { apiCalls.upload += 1; return { data: {} } },
    pickImages: async () => { apiCalls.pick += 1; return [] },
    createMediaErrorHandler: (reload) => createMediaErrorHandler(reload, 0),
    PageShell: { render() { return vue.h("main", this.$slots.default?.()) } },
    onLoad(handler) { loadHandler = handler },
    onShow(handler) { showHandler = handler },
    onUnload(handler) { unloadHandler = handler },
    uni: {
      showToast(options) { toasts.push(options) },
      showModal: showModal || (options => { apiCalls.modal += 1; options?.success?.({ confirm: false }) }),
      navigateTo() {},
      stopPullDownRefresh() {},
      setNavigationBarTitle() {}
    }
  }
  const loaded = loadPage("../src/pages/album/index.vue", "teacher-album-a20", bindings)
  return {
    ...loaded,
    state,
    list,
    detail,
    calls,
    toasts,
    apiCalls,
    boundary,
    load: () => loadHandler(),
    show: () => showHandler(),
    unload: () => unloadHandler()
  }
}

test("TC-NEW-ALB-0023 album default/empty/expired states keep browsing and block every write entry", async () => {
  const album = albumFixture()
  const detail = detailFixture()
  const state = { value: "active" }
  const list = { value: [album] }
  const detailRef = { value: detail }
  const page = loadAlbumPage({ state, list, detail: detailRef })

  await page.load()
  await settle()
  await page.show()
  await settle()
  assert.equal(page.api.viewState.value, "normal")
  assert.equal(page.api.albums.value.length, 1)

  await page.api.openViewer(album, 0)
  await settle()
  assert.equal(page.api.viewerOpen.value, true)

  page.api.entitlementReady.value = false
  await page.api.runViewerAction("publish")
  page.api.onViewerEdit()
  assert.equal(page.apiCalls.publish, 0, "授权未 ready 时不得发布")
  assert.equal(page.api.uploadOpen.value, false, "授权未 ready 时不得进入编辑")
  page.api.entitlementReady.value = true

  state.value = "expired"
  page.boundary.value()
  assert.equal(page.api.canWrite.value, false)
  assert.equal(page.api.readOnly.value, true)
  assert.equal(page.api.viewerOpen.value, true, "到期后仍保留大图浏览")

  const before = { ...page.apiCalls }
  await page.api.runViewerAction("publish")
  await page.api.runViewerAction("unpublish")
  await page.api.runViewerAction("delete")
  page.api.onViewerEdit()
  page.api.mediaList.value = [{ status: "failed", _temp: "https://example.com/old-1.jpg" }]
  page.api.retryPhoto(0)
  await page.api.submitForm()
  page.api.openUpload()
  assert.deepEqual(page.apiCalls, before, "到期后所有写入口都必须零调用")
  assert.equal(page.api.uploadOpen.value, false)
  assert.equal(page.api.viewerOpen.value, true)

  list.value = []
  await page.api.loadAlbums({ skeleton: true })
  await settle()
  assert.equal(page.api.viewState.value, "empty")
  page.unload()
})

test("TC-NEW-ALB-0024 editing a published album keeps the immediate-visibility warning visible", async () => {
  const album = albumFixture({ status: "published" })
  const detail = detailFixture({ status: "published" })
  const page = loadAlbumPage({ list: { value: [album] }, detail: { value: detail } })

  await page.load()
  await settle()
  await page.show()
  await settle()
  await page.api.openViewer(album, 0)
  await settle()
  page.api.onViewerEdit()
  assert.equal(page.api.uploadOpen.value, true)
  assert.equal(page.api.editingAlbum.value.status, "published")
  assert.equal(page.api.editWarning.value, true)
  assert.match(page.source, /保存后家长端立即生效/)

  page.api.editingAlbum.value = { ...page.api.editingAlbum.value, status: "draft" }
  assert.equal(page.api.editWarning.value, false)
  page.unload()
})

test("TC-NEW-ALB-0025 large-image error refreshes the current signed photo and preserves the index", async () => {
  const album = albumFixture()
  const detail = detailFixture()
  const detailRef = { value: detail }
  const page = loadAlbumPage({ list: { value: [album] }, detail: detailRef })

  await page.load()
  await settle()
  await page.api.openViewer(album, 1)
  await settle()
  assert.equal(page.api.viewerIndex.value, 1)
  assert.equal(page.api.currentPhoto.value.file_url, "https://example.com/old-2.jpg")
  assert.equal(page.api.viewerLoading.value, false)
  assert.equal(typeof page.api.refreshViewerPhoto, "function")
  const listCalls = page.apiCalls.list

  detailRef.value = detailFixture({
    photos: [
      { id: 11, file_id: 101, file_url: "https://example.com/new-1.jpg", thumb_url: "https://example.com/new-1.jpg" },
      { id: 12, file_id: 102, file_url: "https://example.com/new-2.jpg", thumb_url: "https://example.com/new-2.jpg" }
    ]
  })
  await page.api.onViewerMediaError()
  assert.equal(page.api.viewerIndex.value, 1, "刷新签名必须保留当前大图索引")
  assert.equal(page.api.currentPhoto.value.file_url, "https://example.com/new-2.jpg")
  assert.equal(page.api.viewerError.value, "")
  assert.equal(page.apiCalls.list, listCalls, "大图错误不得退化为刷新整个列表")
  page.unload()
})

test("TC-NEW-ALB-0023 album action rechecks expiry after confirm even before boundary invalidation", async () => {
  const album = albumFixture()
  const detail = detailFixture({ unauthorized_photo_count: 1 })
  const state = { value: "active" }
  let confirm
  const page = loadAlbumPage({
    state,
    detail: { value: detail },
    showModal(options) { confirm = options.success }
  })

  await page.load()
  await settle()
  await page.show()
  await settle()
  await page.api.openViewer(album, 0)
  await settle()
  assert.equal(page.api.canWrite.value, true)

  const pending = page.api.runViewerAction("publish")
  await flush()
  assert.equal(typeof confirm, "function")
  state.value = "expired"
  confirm({ confirm: true })
  await pending

  assert.equal(page.apiCalls.publish, 0, "到期后确认弹窗不得再发发布请求")
  page.unload()
})

test("TC-NEW-ALB-0023 album submit blocks a valid expired form before boundary invalidation", async () => {
  const state = { value: "active" }
  const page = loadAlbumPage({ state })

  await page.load()
  await settle()
  await page.show()
  await settle()
  page.api.openUpload()
  await settle()
  page.api.form.value = {
    title: "秋日郊游",
    category: "activity",
    date: "2026-12-11",
    participants: [1]
  }
  page.api.students.value = [{ student_id: 1, name: "幼儿甲" }]
  page.api.rosterLoaded.value = true
  page.api.participantsReady.value = true
  page.api.mediaList.value = [{
    id: 0,
    file_id: 101,
    file_url: "https://example.com/new-1.jpg",
    thumb_url: "https://example.com/new-1.jpg",
    width: 390,
    height: 844,
    status: "done",
    student_ids: null
  }]
  assert.equal(page.api.canSubmit.value, true, "测试必须使用可通过表单校验的有效数据")
  assert.equal(page.api.canWrite.value, true, "测试必须先在 active 状态预热 canWrite computed")

  state.value = "expired"
  await page.api.submitForm()

  assert.equal(page.apiCalls.create, 0, "到期且 boundary 未触发时也不得创建相册")
  assert.equal(page.apiCalls.update, 0, "到期且 boundary 未触发时也不得更新相册")
  page.unload()
})

test("TC-NEW-ALB-0023 album denial toast uses fresh expiry state before boundary invalidation", async () => {
  const state = { value: "active" }
  const page = loadAlbumPage({ state })

  await page.load()
  await settle()
  await page.show()
  await settle()
  assert.equal(page.api.canWrite.value, true, "先预热 active 状态的 computed")

  state.value = "expired"
  page.api.openUpload()

  assert.equal(page.api.uploadOpen.value, false)
  assert.equal(page.toasts.at(-1)?.title, "班级相册已到期，仅可查看历史")
  page.unload()
})

test("TC-NEW-ALB-0025 signature refresh preserves an index changed while refresh is pending", async () => {
  const album = albumFixture()
  const detail = detailFixture()
  let resolveRefresh
  let fetchCount = 0
  const page = loadAlbumPage({
    detail: { value: detail },
    fetchAlbum: async () => {
      fetchCount += 1
      if (fetchCount === 1) return { data: detail }
      return new Promise(resolve => { resolveRefresh = resolve })
    }
  })

  await page.load()
  await settle()
  await page.api.openViewer(album, 0)
  await settle()
  assert.equal(page.api.viewerIndex.value, 0)

  const pending = page.api.onViewerMediaError()
  await flush()
  assert.equal(typeof resolveRefresh, "function")
  page.api.stepViewer(1)
  assert.equal(page.api.viewerIndex.value, 1)

  resolveRefresh({
    data: detailFixture({
      photos: [
        { id: 11, file_id: 101, file_url: "https://example.com/new-1.jpg", thumb_url: "https://example.com/new-1.jpg" },
        { id: 12, file_id: 102, file_url: "https://example.com/new-2.jpg", thumb_url: "https://example.com/new-2.jpg" }
      ]
    })
  })
  await pending

  assert.equal(page.api.viewerIndex.value, 1, "刷新返回不得把用户已切换的索引弹回旧值")
  assert.equal(page.api.currentPhoto.value.file_url, "https://example.com/new-2.jpg")
  page.unload()
})

test("相册预选名单须经老师逐张确认，恢复默认后撤销确认",async t=>{
  const h=loadAlbumPage()
  t.after(()=>h.unload())
  const item={status:"done",student_ids:null,file_url:"https://example.com/a.jpg"}
  h.api.mediaList.value=[item]
  h.api.form.value.participants=[7]
  assert.equal(h.api.photoPayload(item).subjects_confirmed,undefined)
  h.api.openPhotoParticipants(0)
  h.api.confirmPicker()
  assert.equal(h.api.photoPayload(item).subjects_confirmed,true)
  assert.deepEqual(item.student_ids,[7])
  h.api.openPhotoParticipants(0)
  h.api.restorePhotoParticipants()
  assert.equal(h.api.photoPayload(item).subjects_confirmed,undefined)
})

test("相册四个主操作的启用态文字对比度至少为 4.5:1", async () => {
  const sass = await import("sass")
  const page = readFileSync(join(HERE, "../src/pages/album/index.vue"), "utf8")
  const global = readFileSync(join(HERE, "../src/uni.scss"), "utf8")
  const { css } = sass.compileString(global + "\n" + parse(page).descriptor.styles[0].content, {
    loadPaths: [join(HERE, "../node_modules")],
    logger: sass.Logger.silent
  })
  function luminance(hex) {
    assert.match(hex, /^#[0-9a-f]{6}$/i)
    const [r, g, b] = hex.slice(1).match(/../g).map(pair => {
      const x = parseInt(pair, 16) / 255
      return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4
    })
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  const failures = []
  for (const name of ["btn-upload", "viewer-nav--next", "upload-submit", "picker-confirm"]) {
    const rule = css.split("." + name + " {")[1]?.split("}")[0]
    assert.ok(rule, name)
    const fg = luminance(rule.match(/\scolor: ([^;]+)/)?.[1])
    const bg = luminance(rule.match(/\sbackground: ([^;]+)/)?.[1])
    const ratio = (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05)
    if (ratio < 4.5) failures.push([name, ratio.toFixed(2)])
  }
  assert.deepEqual(failures, [])
})
