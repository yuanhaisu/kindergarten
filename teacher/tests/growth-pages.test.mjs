import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { compileScript, compileTemplate, parse } from "@vue/compiler-sfc"
import * as vue from "vue"
import { renderToString } from "@vue/server-renderer"

import * as time from "../src/utils/time.js"
import * as relation from "../src/utils/relation.js"
import { createTeacherSession } from "../src/utils/dedicatedSession.mjs"
import { app as teacherApp, login as teacherLogin } from "./helpers/dedicated.mjs"

const HERE = dirname(fileURLToPath(import.meta.url))
const vueBindings = Object.fromEntries(
  Object.entries(vue).filter(([key]) => /^[A-Za-z_$][\w$]*$/.test(key))
)
const flush = () => new Promise((resolve) => setImmediate(resolve))
const settle = async () => {
  for (let i = 0; i < 5; i += 1) await flush()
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

function loadPage(relative, id, bindings) {
  const filename = join(HERE, relative)
  const source = readFileSync(filename, "utf8")
  const { descriptor } = parse(source, { filename })
  const compiled = compileScript(descriptor, { id })
  const script = compiled.content
    .replace(/^import\s+[\s\S]*?\s+from\s+["'][^"']+["'];?\s*$/gm, "")
    .replace("export default", "return")
  const component = new Function(...Object.keys(bindings), script)(...Object.values(bindings))
  const api = component.setup({}, { expose() {} })
  const template = compileTemplate({
    source: descriptor.template.content,
    filename,
    id,
    compilerOptions: { bindingMetadata: compiled.bindings }
  }).code
  const templateBindings = { ...vueBindings }
  const templateImport = template.match(/^import\s*\{([^}]*)\}\s*from\s*["']vue["']/m)
  for (const specifier of templateImport?.[1].split(",") || []) {
    const [imported, local] = specifier.trim().split(/\s+as\s+/)
    if (imported) templateBindings[local || imported] = vueBindings[imported]
  }
  const renderSource = template
    .replace(/^import\s+[\s\S]*?\s+from\s+["'][^"']+["'];?\s*$/gm, "")
    .replace("export function render", "return function render")
  const renderTemplate = new Function(...Object.keys(templateBindings), renderSource)(...Object.values(templateBindings))
  const render = async () => {
    const app = vue.createSSRApp({ setup() { return api }, render: renderTemplate })
    app.config.warnHandler = () => {}
    return renderToString(app)
  }
  return { source, api, render }
}

function entitlementBindings(state, calls, boundaryCallback) {
  return {
    loadEntitlements: async (force) => {
      calls.push(["entitlements", force])
      return { modules: ["base", "growth"] }
    },
    hasModule: (code) => code === "base" || code === "growth",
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
    navigateBack() { navigations.push({ back: true }) },
    showToast(options) { toasts.push(options) },
    stopPullDownRefresh() { calls.push(["stopPullDownRefresh"]) },
    setNavigationBarTitle({ title }) { calls.push(["title", title]) }
  }
}

function loadGrowthCreate({
  state = { value: "active" },
  createLog,
  fetchLog,
  updateLog,
  grantAchievement: grantAchievementImpl,
  students,
  classInfo,
  fetchClassInfo: fetchClassInfoImpl,
  fetchStudents: fetchStudentsImpl,
  fetchDict: fetchDictImpl,
  fetchAchievements: fetchAchievementsImpl
} = {}) {
  const calls = []
  const navigations = []
  const toasts = []
  const boundary = { value: null }
  let loadHandler
  let showHandler
  let unloadHandler
  const noopAsync = async () => ({ data: {} })
  const bindings = {
    ...vueBindings,
    ...time,
    ...entitlementBindings(state, calls, boundary),
    ensureLogin: async () => calls.push(["login"]),
    createTeacherGrowthLog: createLog || noopAsync,
    fetchTeacherGrowthLog: fetchLog || noopAsync,
    updateTeacherGrowthLog: updateLog || noopAsync,
    uploadGrowthMedia: noopAsync,
    fetchPresentStudents: noopAsync,
    fetchTeacherClassStudents: fetchStudentsImpl || (async () => ({ data: { list: students || [{ student_id: 11, name: "乐乐" }] } })),
    fetchTeacherClassInfo: fetchClassInfoImpl || (async () => ({ data: classInfo || { name: "小一班", student_count: 1 } })),
    fetchDict: fetchDictImpl || (async () => ({ data: { items: [] } })),
    fetchTeacherAchievements: fetchAchievementsImpl || noopAsync,
    grantAchievement: grantAchievementImpl || noopAsync,
    pickImages: async () => [],
    createMediaErrorHandler: (reload) => reload,
    PageShell: { render() { return vue.h("main", [this.$slots.default?.(), this.$slots.bottom?.()]) } },
    onLoad(handler) { loadHandler = handler },
    onShow(handler) { showHandler = handler },
    onUnload(handler) { unloadHandler = handler },
    uni: uniStub(calls, navigations, toasts)
  }
  const loaded = loadPage("../src/pages/growth/create.vue", "teacher-growth-create-316", bindings)
  return {
    ...loaded,
    state,
    calls,
    navigations,
    toasts,
    boundary,
    load: (options = {}) => loadHandler(options),
    show: () => showHandler(),
    unload: () => unloadHandler()
  }
}

function makeGrowthSession() {
  const session = createTeacherSession(teacherApp, () => ({ envVersion: "develop", appId: teacherApp.app_id }))
  session.accept(teacherLogin(true))
  return session
}

function loadGrowthDetail({ teacherSession = null, fetchStudents, state = { value: "active" }, fetchLog, fetchComments, createComment } = {}) {
  const calls = []
  const navigations = []
  const toasts = []
  const boundary = { value: null }
  let loadHandler
  let showHandler
  let unloadHandler
  const noopAsync = async () => ({ data: {} })
  const bindings = {
    ...vueBindings,
    ...time,
    ...relation,
    ...entitlementBindings(state, calls, boundary),
    ensureLogin: async () => calls.push(["login"]),
    teacherSession,
    fetchTeacherGrowthLog: fetchLog || noopAsync,
    fetchTeacherGrowthComments: fetchComments || (async () => ({ data: { list: [], total: 0, root_total: 0, has_more: false } })),
    createTeacherGrowthComment: createComment || noopAsync,
    fetchGrowthTaggingStatus: async () => ({ data: { pending: false, media: [] } }),
    reviewMediaSuggestion: noopAsync,
    confirmHighSuggestions: noopAsync,
    fetchPresentStudents: noopAsync,
    applyClassRoster: noopAsync,
    likeTeacherGrowthComment: noopAsync,
    unlikeTeacherGrowthComment: noopAsync,
    fetchTeacherClassStudents: fetchStudents || (async () => ({ data: { list: [] } })),
    fetchTeacherAchievements: noopAsync,
    grantAchievement: noopAsync,
    createMediaErrorHandler: (reload) => reload,
    PageShell: { render() { return vue.h("main", [this.$slots.default?.(), this.$slots.bottom?.()]) } },
    onLoad(handler) { loadHandler = handler },
    onShow(handler) { showHandler = handler },
    onUnload(handler) { unloadHandler = handler },
    uni: uniStub(calls, navigations, toasts)
  }
  const loaded = loadPage("../src/pages/growth/detail.vue", "teacher-growth-detail-316", bindings)
  return {
    ...loaded,
    state,
    calls,
    navigations,
    toasts,
    boundary,
    load: (options = {}) => loadHandler(options),
    show: () => showHandler(),
    unload: () => unloadHandler()
  }
}

function loadGrowthIndex({ state = { value: "active" }, fetchLogs } = {}) {
  const calls = []
  const navigations = []
  const toasts = []
  const boundary = { value: null }
  let showHandler
  let pullHandler
  let unloadHandler
  const bindings = {
    ...vueBindings,
    ...time,
    ...entitlementBindings(state, calls, boundary),
    ensureLogin: async () => calls.push(["login"]),
    fetchTeacherGrowthLogs: fetchLogs || (async () => ({ data: { list: [] } })),
    fetchTeacherClassInfo: async () => ({ data: { name: "小一班" } }),
    createMediaErrorHandler: (reload) => reload,
    PageShell: { render() { return vue.h("main", [this.$slots.default?.(), this.$slots.bottom?.()]) } },
    onShow(handler) { showHandler = handler },
    onPullDownRefresh(handler) { pullHandler = handler },
    onUnload(handler) { unloadHandler = handler },
    uni: uniStub(calls, navigations, toasts)
  }
  const loaded = loadPage("../src/pages/growth/index.vue", "teacher-growth-index-316", bindings)
  return {
    ...loaded,
    state,
    calls,
    navigations,
    toasts,
    boundary,
    show: () => showHandler(),
    pull: () => pullHandler(),
    unload: () => unloadHandler()
  }
}

test("TC-NEW-TGR-0008 01 默认路径先照片和一句话，补充观察收起且不暴露 G4 已移出能力", async () => {
  const page = loadGrowthCreate()
  await page.load()
  await flush()

  assert.equal(page.api.extraOpen.value, false)
  assert.equal(page.api.dnaState.value, "default")
  const html = await page.render()
  assert.ok(html.indexOf('class="photo-block"') < html.indexOf('class="note-block"'))
  assert.ok(html.indexOf('class="note-block"') < html.indexOf('class="extra card"'))
  assert.doesNotMatch(html, /语音转文字|WechatSI|startRecord|删除这条成长记录/)
  page.unload()
})

test("TC-NEW-TGR-0009 01 发布状态机覆盖 publishing、success、error 与重试，不自动跳走", async () => {
  let createImpl = async () => ({ data: { id: 41 } })
  const page = loadGrowthCreate({ createLog: (data) => createImpl(data) })
  await page.load()
  await flush()

  page.api.form.value.content = "今天第一次自己系好了鞋带。"
  let resolveCreate
  createImpl = () => new Promise((resolve) => { resolveCreate = resolve })
  const publishing = page.api.submit()
  assert.equal(page.api.publishState.value, "publishing")
  assert.equal(page.api.dnaState.value, "publishing")
  assert.equal(page.api.canSubmit.value, false)
  const pending = await page.render()
  assert.match(pending, /正在发布/)
  assert.match(pending, /今天第一次自己系好了鞋带。/)
  assert.doesNotMatch(pending, /class="(?:photo-add|note-input|link-btn|extra-head|date-arrow)"/)

  resolveCreate({ data: { id: 41 } })
  await publishing
  assert.equal(page.api.publishState.value, "success")
  assert.equal(page.api.dnaState.value, "success")
  assert.equal(page.api.publishedRecordId.value, 41)
  assert.equal(page.navigations.length, 0, "成功后留在本页，由老师选择查看记录或再写一条")

  page.api.resetAfterSuccess()
  assert.equal(page.api.publishState.value, "editing")
  assert.equal(page.api.dnaState.value, "default")
  assert.equal(page.api.form.value.content, "")

  createImpl = async () => { throw new Error("network") }
  page.api.form.value.content = "失败后保留这句话"
  await page.api.submit()
  assert.equal(page.api.publishState.value, "error")
  assert.equal(page.api.dnaState.value, "error")
  assert.equal(page.api.form.value.content, "失败后保留这句话")
  assert.equal(page.api.canSubmit.value, true)

  createImpl = async () => ({ data: { id: 42 } })
  await page.api.submit()
  assert.equal(page.api.publishState.value, "success")
  assert.equal(page.api.publishedRecordId.value, 42)
  page.unload()
})

test("01 到期新增页明确只读并可查看历史，续费后恢复新增标题", async () => {
  const state = { value: "expired" }
  const page = loadGrowthCreate({ state })
  await page.load()
  const lastTitle = () => page.calls.filter(([method]) => method === "title").at(-1)?.[1]
  assert.equal(lastTitle(), "成长记录（只读）")
  const html = await page.render()
  assert.match(html, /查看历史记录/)
  assert.doesNotMatch(html, /发布班级记录/)
  page.api.openGrowthHistory()
  assert.equal(page.navigations.at(-1).url, "/pages/growth/index")
  state.value = "active"
  await page.show()
  assert.equal(lastTitle(), "添加成长记录")
  page.unload()
})

test("TC-NEW-TGR-0010 01 到期编辑保留历史只读内容并阻断提交", async () => {
  const page = loadGrowthCreate({
    state: { value: "expired" },
    fetchLog: async () => ({
      data: {
        id: 9,
        date: "2026-12-10",
        content: "昨天的成长记录",
        breakfast_rating: 3,
        lunch_rating: 2,
        nap_duration: 60,
        sleep_quality: 3,
        morning_mood: 2,
        afternoon_mood: 3,
        performance_tags: ["专注"],
        target_type: 2,
        related_students: [{ id: 11, name: "乐乐" }],
        media: [{ id: 3, file_id: 8, file_url: "https://example.com/9.jpg" }]
      }
    })
  })
  await page.load({ id: "9" })
  await flush()

  assert.equal(page.api.dnaState.value, "expired-readonly")
  assert.equal(page.api.existingLoaded.value, true)
  assert.equal(page.api.form.value.content, "昨天的成长记录")
  assert.equal(page.api.form.value.media.length, 1)
  assert.equal(page.api.canSubmit.value, false)
  assert.equal(page.api.className.value, "小一班")
  const html = await page.render()
  assert.match(html, /readonly-card/)
  assert.match(html, /补充观察/)
  assert.match(html, /早餐 好/)
  assert.match(html, /午餐 一般/)
  assert.match(html, /午睡 60 分钟 · 质量 很好/)
  assert.match(html, /上午 一般 · 下午 好/)
  assert.match(html, /乐乐的家长可见/)
  page.unload()
})

test("TC-NEW-TGR-0011 07 评论加载中不阻塞正文渲染", async () => {
  let resolveComments
  let createCalls = 0
  const page = loadGrowthDetail({
    fetchLog: async () => ({ data: { id: 1, content: "正文先到", media: [], comments_count: 0 } }),
    fetchComments: () => new Promise((resolve) => { resolveComments = resolve }),
    createComment: async () => {
      createCalls += 1
      return { data: { id: 20 } }
    }
  })
  page.load({ id: "1" })
  await settle()

  assert.equal(page.api.record.value.content, "正文先到")
  assert.equal(page.api.hasLoaded.value, true)
  assert.equal(page.api.commentsLoading.value, true)
  const initialHtml = await page.render()
  assert.match(initialHtml, /正文先到/)
  assert.match(initialHtml, /评论加载中/)
  assert.doesNotMatch(initialHtml, /0 条评论|（0条）|class="send-btn|class="comment-input/)
  assert.equal(page.api.showError.value, false)
  page.api.commentText.value = "加载期间不应发送"
  assert.equal(page.api.sendDisabled.value, true)
  await page.api.submitComment()
  assert.equal(createCalls, 0)

  resolveComments({ data: { list: [], total: 0, root_total: 0, has_more: false } })
  await settle()
  assert.equal(page.api.commentsLoading.value, false)
  assert.equal(page.api.commentsLoaded.value, true)
  assert.match(await page.render(), /class="comment-input/)
  page.unload()
})

test("TC-NEW-TGR-0012 07 评论失败保留正文并可只重试评论", async () => {
  let detailCalls = 0
  let commentCalls = 0
  let commentImpl = async () => { throw new Error("comments down") }
  const page = loadGrowthDetail({
    fetchLog: async () => {
      detailCalls += 1
      return { data: { id: 1, content: "评论失败也看得见", media: [], comments_count: 0 } }
    },
    fetchComments: () => {
      commentCalls += 1
      return commentImpl()
    }
  })
  page.load({ id: "1" })
  await settle()

  assert.equal(page.api.record.value.content, "评论失败也看得见")
  assert.equal(page.api.showError.value, false)
  assert.equal(page.api.commentsError.value, "评论加载失败，请重试")
  assert.equal(detailCalls, 1)

  commentImpl = async () => ({
    data: { list: [{ id: 5, content: "家长留言", user: { nickname: "乐乐妈妈" }, replies: [] }], total: 1, root_total: 1, has_more: false }
  })
  await page.api.retryComments()
  await settle()
  assert.equal(page.api.comments.value.length, 1)
  assert.equal(page.api.commentsError.value, "")
  assert.equal(detailCalls, 1, "评论重试不得重新请求正文")
  assert.equal(commentCalls, 2)
  page.unload()
})

test("TC-NEW-TGR-0013 07 正文失败不吞掉已成功加载的评论", async () => {
  const page = loadGrowthDetail({
    fetchLog: async () => { throw new Error("detail down") },
    fetchComments: async () => ({
      data: { list: [{ id: 6, content: "评论独立成功", user: { nickname: "朵朵妈妈" }, replies: [] }], total: 1, root_total: 1, has_more: false }
    })
  })
  page.load({ id: "1" })
  await settle()

  assert.equal(page.api.showError.value, true)
  assert.equal(page.api.commentsLoaded.value, true)
  assert.equal(page.api.comments.value.length, 1)
  assert.equal(page.api.commentsError.value, "")
  const html = await page.render()
  assert.match(html, /加载失败，请重试/)
  assert.match(html, /家长评论/)
  assert.match(html, /评论独立成功/)
  page.unload()
})

test("TC-NEW-TGR-0014 07 编辑与评论入口保持可用，且不暴露 G4 已移出的删除和语音", async () => {
  const commentCalls = []
  const page = loadGrowthDetail({
    fetchLog: async () => ({ data: { id: 1, content: "可编辑记录", media: [], comments_count: 0 } }),
    createComment: async (...args) => {
      commentCalls.push(args)
      return { data: { id: 20 } }
    }
  })
  page.load({ id: "1" })
  await settle()

  page.api.goEdit()
  assert.deepEqual(page.navigations.at(-1), { url: "/pages/growth/create?id=1" })

  page.api.commentText.value = "老师回复"
  await page.api.submitComment()
  assert.deepEqual(commentCalls, [[1, "老师回复", null]])
  assert.equal(page.api.commentText.value, "")
  const html = await page.render()
  assert.match(html, /编辑/)
  assert.match(html, /请输入评论/)
  assert.doesNotMatch(html, /语音转文字|WechatSI|startRecord|删除这条成长记录|>删除</)
  page.unload()
})

test("TC-NEW-TGR-0016 01 编辑态可把已发布全班记录改为仅内部记录", async () => {
  const updates = []
  const page = loadGrowthCreate({
    fetchLog: async () => ({
      data: {
        id: 9,
        date: "2026-12-10",
        content: "误发布的全班记录",
        sync_to_feed: true,
        target_type: 1,
        related_students: [],
        media: []
      }
    }),
    updateLog: async (id, payload) => {
      updates.push({ id, payload })
      return { data: { id } }
    }
  })
  await page.load({ id: "9" })
  await settle()

  assert.equal(page.api.form.value.sync_to_feed, true)
  const editingHtml = await page.render()
  assert.match(editingHtml, /role="switch"/)
  assert.match(editingHtml, /同步到班级动态/)

  page.api.toggleSyncFeed()
  assert.equal(page.api.form.value.sync_to_feed, false)
  assert.equal(page.api.scopeText.value, "小一班 · 仅内部记录，不在家长端显示")
  await page.api.submit()
  assert.equal(updates.length, 1)
  assert.equal(updates[0].id, "9")
  assert.equal(updates[0].payload.sync_to_feed, false)
  page.unload()
})

test("TC-NEW-TGR-0017 07 旧首屏评论响应不得覆盖发帖后的刷新", async () => {
  const oldFirst = deferred()
  let commentCalls = 0
  const page = loadGrowthDetail({
    fetchLog: async () => ({ data: { id: 1, content: "正文", media: [], comments_count: 1 } }),
    fetchComments: () => {
      commentCalls += 1
      if (commentCalls === 1) {
        return Promise.resolve({
          data: { list: [{ id: 1, content: "旧首屏", user: { nickname: "家长" }, replies: [] }], total: 1, root_total: 1, has_more: false }
        })
      }
      if (commentCalls === 2) return oldFirst.promise
      return Promise.resolve({
        data: { list: [{ id: 20, content: "发帖后的新列表", user: { nickname: "王老师" }, replies: [] }], total: 1, root_total: 1, has_more: false }
      })
    }
  })
  page.load({ id: "1" })
  await settle()
  assert.equal(page.api.comments.value[0].id, 1)

  const staleRequest = page.api.loadComments()
  await flush()
  await page.api.refreshComments(20, true)
  assert.deepEqual(page.api.comments.value.map(comment => comment.id), [20])

  oldFirst.resolve({
    data: { list: [{ id: 1, content: "过期首屏", user: { nickname: "家长" }, replies: [] }], total: 1, root_total: 1, has_more: false }
  })
  await staleRequest
  await settle()
  assert.deepEqual(page.api.comments.value.map(comment => comment.id), [20])
  page.unload()
})

test("TC-NEW-TGR-0018 01 publishing 冻结提交载荷、范围与徽章快照", async () => {
  const create = deferred()
  const grants = []
  let submittedPayload
  const page = loadGrowthCreate({
    students: [{ student_id: 11, name: "乐乐" }, { student_id: 12, name: "朵朵" }],
    createLog: (payload) => {
      submittedPayload = payload
      return create.promise
    },
    grantAchievement: async (...args) => {
      grants.push(args)
      return { data: {} }
    }
  })
  await page.load()
  await flush()

  page.api.form.value.content = "只发布给乐乐"
  page.api.form.value.target_type = 2
  page.api.form.value.student_ids = [11]
  page.api.form.value.performance_tags = ["专注"]
  page.api.grant.value = { achievement_id: 7, student_ids: [11], as_witness: true }

  const publishing = page.api.submit()
  assert.equal(page.api.publishState.value, "publishing")
  assert.equal(page.api.displayScopeText.value, "乐乐的家长可见")

  page.api.form.value.content = " publishing 期间被改写的正文"
  assert.equal(page.api.publishSnapshot.value.content, submittedPayload.content)
  assert.equal(page.api.publishSnapshot.value.photoCount, submittedPayload.media.length)
  page.api.form.value.target_type = 1
  page.api.form.value.student_ids.push(12)
  page.api.form.value.performance_tags.push("分享")
  page.api.grant.value.achievement_id = 8
  page.api.grant.value.student_ids.push(12)

  create.resolve({ data: { id: 41 } })
  await publishing
  assert.equal(submittedPayload.content, "只发布给乐乐")
  assert.equal(submittedPayload.target_type, 2)
  assert.deepEqual(submittedPayload.student_ids, [11])
  assert.deepEqual(submittedPayload.performance_tags, ["专注"])
  assert.deepEqual(grants, [[7, { student_ids: [11], log_id: 41 }]])
  assert.equal(page.api.displayScopeText.value, "乐乐的家长可见")
  const successHtml = await page.render()
  assert.match(successHtml, /乐乐的家长可见/)
  assert.doesNotMatch(successHtml, /朵朵的家长可见|小一班全体家长可见/)
  page.unload()
})

test("TC-NEW-TGR-0019 01 纯文字可发布表单不标为 DNA default", async () => {
  const page = loadGrowthCreate()
  await page.load()
  await flush()

  page.api.form.value.content = "今天主动和小朋友分享绘本。"
  assert.equal(page.api.canSubmit.value, true)
  assert.equal(page.api.dnaState.value, "text")
  const html = await page.render()
  assert.match(html, /data-state="text"/)
  page.unload()
})

test("TC-NEW-TGR-0020 01 到期全班编辑展示真实班级名与补充观察", async () => {
  const page = loadGrowthCreate({
    state: { value: "expired" },
    fetchLog: async () => ({
      data: {
        id: 10,
        date: "2026-12-10",
        content: "全班历史记录",
        sync_to_feed: true,
        target_type: 1,
        related_students: [],
        media: [],
        lunch_rating: 2,
        nap_duration: 90,
        sleep_quality: 2,
        afternoon_mood: 3
      }
    })
  })
  await page.load({ id: "10" })
  await settle()

  assert.equal(page.api.className.value, "小一班")
  const html = await page.render()
  assert.match(html, /小一班全体家长可见/)
  assert.match(html, /午餐 一般/)
  assert.match(html, /午睡 90 分钟 · 质量 一般/)
  assert.match(html, /下午 好/)
  page.unload()
})

test("TC-NEW-TGR-0015 06 baseline 覆盖 default、empty、error、expired-readonly，不计 DNA", async () => {
  const state = { value: "active" }
  let list = [{ id: 1, date: "2026-12-11", content: "默认记录", target_type: 1, media_preview: [] }]
  let failure = new Error("list down")
  const page = loadGrowthIndex({
    state,
    fetchLogs: async () => {
      if (failure) throw failure
      return { data: { list } }
    }
  })

  await page.show()
  await settle()
  assert.equal(page.api.viewState.value, "error")
  assert.equal(page.api.showError.value, true)
  assert.doesNotMatch(await page.render(), /class="page state-error"/)

  failure = null
  await page.api.handleRetry()
  assert.equal(page.api.viewState.value, "normal")
  assert.equal(page.api.logs.value.length, 1)

  list = []
  await page.api.loadLogs()
  assert.equal(page.api.viewState.value, "empty")
  assert.doesNotMatch(await page.render(), /class="page state-empty"/)

  list = [{ id: 2, date: "2026-12-11", content: "历史记录", target_type: 1, media_preview: [] }]
  await page.api.loadLogs()
  assert.equal(page.api.viewState.value, "normal")

  state.value = "expired"
  page.boundary.value()
  assert.equal(page.api.readOnly.value, true)
  assert.equal(page.api.canWrite.value, false)
  assert.equal(page.api.publishLabel.value, "到期只读")
  const expiredHtml = await page.render()
  assert.match(expiredHtml, /到期只读/)
  assert.doesNotMatch(expiredHtml, /publish-plus|publish-btn/)
  page.api.goCreate()
  assert.equal(page.navigations.length, 0)
  page.api.goDetail(2)
  assert.deepEqual(page.navigations.at(-1), { url: "/pages/growth/detail?id=2" })
  page.unload()
})

test("TC-NEW-TGR-0021 01 编辑加载中或失败均禁止提交，重试成功后才激活表单", async () => {
  const firstLoad = deferred()
  let fetchCalls = 0
  let updateCalls = 0
  const page = loadGrowthCreate({
    fetchLog: () => {
      fetchCalls += 1
      if (fetchCalls === 1) return firstLoad.promise
      return Promise.resolve({
        data: {
          id: 9,
          date: "2026-12-10",
          content: "原记录",
          target_type: 1,
          sync_to_feed: false,
          related_students: [],
          media: []
        }
      })
    },
    updateLog: async () => {
      updateCalls += 1
      return { data: { id: 9 } }
    }
  })

  await page.load({ id: "9" })
  page.api.form.value.content = "加载期间误输入的内容"
  assert.equal(page.api.existingLoaded.value, false)
  assert.equal(page.api.existingLoading.value, true)
  assert.equal(page.api.canSubmit.value, false)
  const loadingHtml = await page.render()
  assert.match(loadingHtml, /正在加载记录/)
  assert.doesNotMatch(loadingHtml, /class="note-input"/)
  await page.api.submit()
  assert.equal(updateCalls, 0, "既有记录未加载完成时不得 PUT")

  firstLoad.reject(new Error("detail down"))
  await settle()
  assert.equal(page.api.existingLoaded.value, false)
  assert.equal(page.api.loadError.value, "detail down")
  assert.equal(page.api.canSubmit.value, false)
  const errorHtml = await page.render()
  assert.match(errorHtml, /记录加载失败/)
  assert.match(errorHtml, /重试/)
  await page.api.submit()
  assert.equal(updateCalls, 0, "既有记录加载失败时不得 PUT")

  await page.api.loadExistingLog("9")
  await settle()
  assert.equal(page.api.existingLoaded.value, true)
  assert.equal(page.api.form.value.content, "原记录")
  assert.equal(page.api.canSubmit.value, true)
  await page.api.submit()
  assert.equal(updateCalls, 1)
  page.unload()
})

test("TC-NEW-TGR-0022 01 个人改回全班只清个人选择，不隐式重新公开内部记录", async () => {
  const page = loadGrowthCreate({
    fetchLog: async () => ({
      data: {
        id: 9,
        date: "2026-12-10",
        content: "内部记录",
        target_type: 1,
        sync_to_feed: false,
        related_students: [],
        media: []
      }
    })
  })
  await page.load({ id: "9" })
  await settle()

  page.api.openPickSheet()
  page.api.sheetPicked.value = new Set([11])
  page.api.confirmSheet()
  assert.equal(page.api.form.value.target_type, 2)
  assert.equal(page.api.form.value.sync_to_feed, false)

  page.api.setClassScope()
  assert.equal(page.api.form.value.target_type, 1)
  assert.deepEqual(page.api.form.value.student_ids, [])
  assert.equal(page.api.form.value.sync_to_feed, false)
  assert.equal(page.api.extraOpen.value, true)
  assert.match(page.toasts.at(-1).title, /仍仅内部保存/)
  page.unload()
})

test("TC-NEW-TGR-0023 01 午睡小时 chip 写入分钟，创建仍携带 date", async () => {
  const payloads = []
  const page = loadGrowthCreate({
    createLog: async (payload) => {
      payloads.push(payload)
      return { data: { id: 41 } }
    }
  })
  await page.load()
  await flush()

  page.api.setNapDuration(60)
  assert.equal(page.api.form.value.nap_duration, 60)
  page.api.form.value.content = "午睡一小时"
  await page.api.submit()
  assert.equal(payloads.length, 1)
  assert.equal(payloads[0].nap_duration, 60)
  assert.equal(payloads[0].date, page.api.form.value.date)
  page.unload()
})

test("TC-NEW-TGR-0024 01 编辑 PUT 不包含 date", async () => {
  const updates = []
  const page = loadGrowthCreate({
    fetchLog: async () => ({
      data: {
        id: 9,
        date: "2026-12-10",
        content: "编辑时不改日期",
        target_type: 1,
        sync_to_feed: true,
        related_students: [],
        media: []
      }
    }),
    updateLog: async (id, payload) => {
      updates.push({ id, payload })
      return { data: { id } }
    }
  })
  await page.load({ id: "9" })
  await settle()

  await page.api.submit()
  assert.equal(updates.length, 1)
  assert.equal(Object.hasOwn(updates[0].payload, "date"), false)
  assert.equal(page.api.form.value.date, "2026-12-10")
  page.unload()
})

test("TC-NEW-TGR-0025 01 发布失败后的范围文案沿用失败载荷快照", async () => {
  const request = deferred()
  const page = loadGrowthCreate({
    students: [{ student_id: 11, name: "乐乐" }, { student_id: 12, name: "朵朵" }],
    createLog: () => request.promise
  })
  await page.load()
  await flush()

  page.api.form.value.content = "发布给乐乐"
  page.api.form.value.target_type = 2
  page.api.form.value.student_ids = [11]
  const publishing = page.api.submit()
  page.api.form.value.target_type = 1
  page.api.form.value.student_ids = [12]
  request.reject(new Error("network"))
  await publishing

  assert.equal(page.api.publishState.value, "error")
  assert.equal(page.api.displayScopeText.value, "乐乐的家长可见")
  const html = await page.render()
  assert.match(html, /class="dock-scope">乐乐的家长可见</)
  assert.doesNotMatch(html, /class="dock-scope">朵朵的家长可见|class="dock-scope">小一班全体家长可见/)
  page.unload()
})

test("TC-NEW-TGR-0026 01 到期只读展示照片说明与真实班级，续费后补载标签徽章并可重试班级信息", async () => {
  const state = { value: "expired" }
  let classCalls = 0
  let dictCalls = 0
  let achievementCalls = 0
  const page = loadGrowthCreate({
    state,
    fetchLog: async () => ({
      data: {
        id: 10,
        date: "2026-12-10",
        content: "内部全班历史记录",
        target_type: 1,
        sync_to_feed: false,
        related_students: [],
        media: [{ id: 3, file_id: 8, file_url: "https://example.com/10.jpg", ref_desc: "孩子们在搭积木" }]
      }
    }),
    fetchClassInfo: async () => {
      classCalls += 1
      if (classCalls === 1) throw new Error("class down")
      return { data: { name: "小一班" } }
    },
    fetchDict: async () => {
      dictCalls += 1
      return { data: { items: [{ item_label: "专注" }] } }
    },
    fetchAchievements: async () => {
      achievementCalls += 1
      return { data: { list: [{ id: 7, name: "成长徽章" }] } }
    }
  })
  await page.load({ id: "10" })
  await settle()

  assert.equal(page.api.classError.value, "class down")
  assert.equal(dictCalls, 0)
  assert.equal(achievementCalls, 0)
  const failedHtml = await page.render()
  assert.match(failedHtml, /孩子们在搭积木/)
  assert.match(failedHtml, /班级信息加载失败/)

  await page.api.loadClassInfo()
  await settle()
  assert.equal(page.api.className.value, "小一班")
  assert.equal(page.api.classError.value, "")
  const readonlyHtml = await page.render()
  assert.match(readonlyHtml, /小一班 · 仅内部记录，不在家长端显示/)

  state.value = "active"
  await page.show()
  await settle()
  assert.equal(dictCalls, 1, "续费恢复 active 后必须补载表现标签")
  assert.equal(achievementCalls, 1, "续费恢复 active 后必须补载徽章")
  assert.deepEqual(page.api.performanceOptions.value, ["专注"])
  assert.equal(page.api.achievements.value[0].name, "成长徽章")
  page.unload()
})

test("TC-NEW-TGR-0027 07 评论 POST 成功后刷新失败保留已加载分页并可重试失败操作", async () => {
  const firstPage = Array.from({ length: 20 }, (_, index) => ({
    id: index + 1,
    content: `第 ${index + 1} 条评论`,
    user: { nickname: "家长" },
    replies: []
  }))
  const secondPageComment = { id: 21, content: "已加载的第二页评论", user: { nickname: "家长" }, replies: [] }
  const createdComment = { id: 100, content: "老师的新评论", user: { nickname: "王老师" }, replies: [] }
  const requestedPages = []
  let commentCalls = 0
  let createCalls = 0
  const page = loadGrowthDetail({
    fetchLog: async () => ({ data: { id: 1, content: "正文", media: [], comments_count: 21 } }),
    fetchComments: (_id, options = {}) => {
      commentCalls += 1
      requestedPages.push(options.page)
      if (commentCalls === 1) {
        return Promise.resolve({ data: { list: firstPage, total: 21, root_total: 21, has_more: true } })
      }
      if (commentCalls === 2) {
        return Promise.resolve({ data: { list: [secondPageComment], total: 21, root_total: 21, has_more: false } })
      }
      if (commentCalls === 3) {
        return Promise.resolve({ data: { list: firstPage, total: 22, root_total: 22, has_more: true } })
      }
      if (commentCalls === 4) return Promise.reject(new Error("refresh down"))
      if (commentCalls === 5) {
        return Promise.resolve({ data: { list: firstPage, total: 22, root_total: 22, has_more: true } })
      }
      return Promise.resolve({ data: { list: [secondPageComment, createdComment], total: 22, root_total: 22, has_more: false } })
    },
    createComment: async () => {
      createCalls += 1
      return { data: { id: 100 } }
    }
  })
  page.load({ id: "1" })
  await settle()
  await page.api.loadMoreComments()
  await settle()
  assert.equal(page.api.commentPage.value, 2)
  assert.equal(page.api.comments.value.length, 21)

  page.api.commentText.value = "老师的新评论"
  await page.api.submitComment()
  assert.equal(createCalls, 1)
  assert.equal(page.api.commentText.value, "")
  assert.equal(page.toasts.at(-1).title, "评论成功")
  assert.match(page.api.commentsError.value, /刷新失败/)
  assert.equal(page.api.commentPage.value, 2)
  assert.deepEqual(page.api.comments.value.map(comment => comment.id), [...firstPage.map(comment => comment.id), 21])
  page.api.commentText.value = "避免重复发送"
  assert.ok(page.api.sendDisabled.value)

  const failedHtml = await page.render()
  assert.match(failedHtml, /评论已发布，但列表刷新失败，请重试/)
  assert.match(failedHtml, /已加载的第二页评论/, "刷新失败不得用错误态遮住已加载评论")
  assert.deepEqual(requestedPages, [1, 2, 1, 2])

  await page.api.retryComments()
  await settle()
  assert.equal(page.api.commentsError.value, "")
  assert.equal(page.api.commentPage.value, 2)
  assert.deepEqual(page.api.comments.value.map(comment => comment.id), [
    ...firstPage.map(comment => comment.id),
    21,
    100
  ])
  assert.deepEqual(requestedPages, [1, 2, 1, 2, 1, 2], "重试必须刷新失败操作涉及的已加载页")
  page.unload()
})

test("#316 07 评论加载更多失败后重试同一页并保留分页", async () => {
  const makePage = (from, to) => Array.from({ length: to - from + 1 }, (_, index) => ({
    id: from + index,
    content: `第 ${from + index} 条评论`,
    user: { nickname: "家长" },
    replies: []
  }))
  const requestedPages = []
  let failThirdPage = true
  const page = loadGrowthDetail({
    fetchLog: async () => ({ data: { id: 1, content: "正文", media: [], comments_count: 60 } }),
    fetchComments: (_id, options = {}) => {
      requestedPages.push(options.page)
      if (options.page === 1) {
        return Promise.resolve({ data: { list: makePage(1, 20), total: 60, root_total: 60, has_more: true } })
      }
      if (options.page === 2) {
        return Promise.resolve({ data: { list: makePage(21, 40), total: 60, root_total: 60, has_more: true } })
      }
      if (failThirdPage) return Promise.reject(new Error("page 3 down"))
      return Promise.resolve({ data: { list: makePage(41, 60), total: 60, root_total: 60, has_more: false } })
    }
  })
  page.load({ id: "1" })
  await settle()
  await page.api.loadMoreComments()
  page.api.commentText.value = "失败后保留的输入"
  await page.api.loadMoreComments()

  assert.deepEqual(requestedPages, [1, 2, 3])
  assert.equal(page.api.commentPage.value, 2)
  assert.equal(page.api.comments.value.length, 40)
  assert.equal(page.api.commentsError.value, "更多评论加载失败，请重试")
  assert.ok(page.api.sendDisabled.value)
  const failedHtml = await page.render()
  assert.match(failedHtml, /草稿已保留，重试成功后可发送/)
  assert.doesNotMatch(failedHtml, /class="send-btn/)

  failThirdPage = false
  await page.api.retryComments()
  await settle()

  assert.deepEqual(requestedPages, [1, 2, 3, 3], "重试必须请求失败的第 3 页，不能回落第 1 页")
  assert.equal(page.api.commentText.value, "失败后保留的输入")
  assert.match(await page.render(), /class="send-btn/)
  assert.equal(page.api.commentPage.value, 3)
  assert.equal(page.api.comments.value.length, 60)
  assert.equal(page.api.comments.value.at(-1).id, 60)
  assert.equal(page.api.commentsError.value, "")
  assert.equal(page.api.sendDisabled.value, false)
  page.unload()
})

test("#316 07 直接加载更多成功清除错误并恢复发送", async () => {
  const makePage = (from, to) => Array.from({ length: to - from + 1 }, (_, index) => ({
    id: from + index,
    content: `第 ${from + index} 条评论`,
    user: { nickname: "家长" },
    replies: []
  }))
  const requestedPages = []
  let failThirdPage = true
  const page = loadGrowthDetail({
    fetchLog: async () => ({ data: { id: 1, content: "正文", media: [], comments_count: 60 } }),
    fetchComments: (_id, options = {}) => {
      requestedPages.push(options.page)
      if (options.page === 1) {
        return Promise.resolve({ data: { list: makePage(1, 20), total: 60, root_total: 60, has_more: true } })
      }
      if (options.page === 2) {
        return Promise.resolve({ data: { list: makePage(21, 40), total: 60, root_total: 60, has_more: true } })
      }
      if (failThirdPage) return Promise.reject(new Error("page 3 down"))
      return Promise.resolve({ data: { list: makePage(41, 60), total: 60, root_total: 60, has_more: false } })
    }
  })
  page.load({ id: "1" })
  await settle()
  await page.api.loadMoreComments()
  page.api.commentText.value = "恢复后可发送"
  await page.api.loadMoreComments()
  assert.equal(page.api.commentsError.value, "更多评论加载失败，请重试")
  assert.ok(page.api.sendDisabled.value)

  failThirdPage = false
  await page.api.loadMoreComments()
  await settle()

  assert.deepEqual(requestedPages, [1, 2, 3, 3])
  assert.equal(page.api.comments.value.length, 60)
  assert.equal(page.api.commentsError.value, "")
  assert.equal(page.api.sendDisabled.value, false)
  page.unload()
})

test("#316 07 首条评论发布成功但刷新失败不显示零条空态", async () => {
  const createdComment = { id: 100, content: "老师的第一条评论", user: { nickname: "王老师" }, replies: [] }
  let commentCalls = 0
  const page = loadGrowthDetail({
    fetchLog: async () => ({ data: { id: 1, content: "正文", media: [], comments_count: 0 } }),
    fetchComments: () => {
      commentCalls += 1
      if (commentCalls === 1) {
        return Promise.resolve({ data: { list: [], total: 0, root_total: 0, has_more: false } })
      }
      if (commentCalls === 2) return Promise.reject(new Error("refresh down"))
      return Promise.resolve({ data: { list: [createdComment], total: 1, root_total: 1, has_more: false } })
    },
    createComment: async () => ({ data: { id: 100 } })
  })
  page.load({ id: "1" })
  await settle()
  assert.match(await page.render(), /还没有家长评论/)

  page.api.commentText.value = "老师的第一条评论"
  await page.api.submitComment()

  assert.equal(page.api.commentsLoaded.value, true)
  assert.equal(page.api.comments.value.length, 0)
  assert.equal(page.api.commentsError.value, "评论已发布，但列表刷新失败，请重试")
  const failedHtml = await page.render()
  assert.match(failedHtml, /评论已发布，但列表刷新失败，请重试/)
  assert.doesNotMatch(failedHtml, /还没有家长评论|写第一条评论/)
  assert.equal(page.api.displayCommentTotal.value, 1, "POST 已成功时不能继续把评论数显示为 0")

  await page.api.retryComments()
  await settle()
  assert.equal(page.api.commentsError.value, "")
  assert.deepEqual(page.api.comments.value.map(comment => comment.id), [100])
  assert.equal(page.api.displayCommentTotal.value, 1)
  page.unload()
})

test("#316 07 首条评论刷新与重试在途保留已发布状态且不显示零条空态", async () => {
  const createdComment = { id: 100, content: "老师的第一条评论", user: { nickname: "王老师" }, replies: [] }
  const firstRefresh = deferred()
  const retryRefresh = deferred()
  let commentCalls = 0
  const page = loadGrowthDetail({
    fetchLog: async () => ({ data: { id: 1, content: "正文", media: [], comments_count: 0 } }),
    fetchComments: () => {
      commentCalls += 1
      if (commentCalls === 1) {
        return Promise.resolve({ data: { list: [], total: 0, root_total: 0, has_more: false } })
      }
      if (commentCalls === 2) return firstRefresh.promise
      if (commentCalls === 3) return retryRefresh.promise
      return Promise.resolve({ data: { list: [createdComment], total: 1, root_total: 1, has_more: false } })
    },
    createComment: async () => ({ data: { id: 100 } })
  })
  page.load({ id: "1" })
  await settle()

  page.api.commentText.value = "老师的第一条评论"
  const submitting = page.api.submitComment()
  await settle()

  assert.equal(page.api.commentsLoading.value, true)
  assert.equal(page.api.commentsError.value, "")
  assert.equal(page.api.comments.value.length, 0)
  assert.equal(page.api.displayCommentTotal.value, 1)
  const refreshingHtml = await page.render()
  assert.match(refreshingHtml, /评论已发布，正在刷新/)
  assert.doesNotMatch(refreshingHtml, /还没有家长评论|写第一条评论/)

  firstRefresh.reject(new Error("refresh down"))
  await submitting
  assert.match(page.api.commentsError.value, /刷新失败/)

  const retrying = page.api.retryComments()
  await flush()
  assert.equal(page.api.commentsLoading.value, true)
  assert.equal(page.api.commentsError.value, "")
  assert.equal(page.api.comments.value.length, 0)
  assert.equal(page.api.displayCommentTotal.value, 1)
  const retryingHtml = await page.render()
  assert.match(retryingHtml, /评论已发布，正在刷新/)
  assert.doesNotMatch(retryingHtml, /还没有家长评论|写第一条评论/)

  retryRefresh.resolve({ data: { list: [createdComment], total: 1, root_total: 1, has_more: false } })
  await retrying
  await settle()
  assert.deepEqual(page.api.comments.value.map(comment => comment.id), [100])
  assert.equal(page.api.displayCommentTotal.value, 1)
  page.unload()
})

test("#316 07 并发评论加载已包含新评论时 POST 成功不重复计数", async () => {
  const post = deferred()
  const oldComment = { id: 1, content: "旧评论", user: { nickname: "家长" }, replies: [] }
  const createdComment = { id: 20, content: "老师的新评论", user: { nickname: "王老师" }, replies: [] }
  let commentCalls = 0
  const page = loadGrowthDetail({
    fetchLog: async () => ({ data: { id: 1, content: "正文", media: [], comments_count: 1 } }),
    fetchComments: () => {
      commentCalls += 1
      if (commentCalls === 1) {
        return Promise.resolve({ data: { list: [oldComment], total: 1, root_total: 1, has_more: false } })
      }
      if (commentCalls === 2) {
        return Promise.resolve({ data: { list: [oldComment, createdComment], total: 2, root_total: 2, has_more: false } })
      }
      return Promise.reject(new Error("refresh down"))
    },
    createComment: () => post.promise
  })
  page.load({ id: "1" })
  await settle()

  page.api.commentText.value = "老师的新评论"
  const submitting = page.api.submitComment()
  await flush()
  await page.api.loadComments()
  await settle()
  assert.equal(page.api.commentTotal.value, 2, "并发 GET 已返回服务端提交后的新评论")

  post.resolve({ data: { id: 20 } })
  await submitting

  assert.equal(commentCalls, 3)
  assert.equal(page.api.commentTotal.value, 2, "POST 成功不得把 GET 已包含的新评论再计一次")
  assert.equal(page.api.displayCommentTotal.value, 2)
  assert.match(page.api.commentsError.value, /刷新失败/)
  page.unload()
})

test("TC-NEW-TGR-0028 07 评论 POST 成功时 loadSeq 变化仍清空输入并刷新当前记录", async () => {
  const post = deferred()
  let commentCalls = 0
  const page = loadGrowthDetail({
    fetchLog: async () => ({ data: { id: 1, content: "正文", media: [], comments_count: 1 } }),
    fetchComments: () => {
      commentCalls += 1
      if (commentCalls <= 2) {
        return Promise.resolve({
          data: { list: [{ id: 1, content: "旧评论", user: { nickname: "家长" }, replies: [] }], total: 1, root_total: 1, has_more: false }
        })
      }
      return Promise.resolve({
        data: { list: [{ id: 20, content: "发帖后的新评论", user: { nickname: "王老师" }, replies: [] }], total: 1, root_total: 1, has_more: false }
      })
    },
    createComment: () => post.promise
  })
  page.load({ id: "1" })
  await settle()

  page.api.replyTo.value = { id: 1, name: "家长" }
  page.api.commentText.value = "老师回复"
  const submitting = page.api.submitComment()
  await page.api.loadDetail(1, { refreshEntitlements: false })
  await settle()
  post.resolve({ data: { id: 20 } })
  await submitting
  await settle()

  assert.equal(page.api.commentText.value, "")
  assert.equal(page.api.replyTo.value, null)
  assert.equal(page.toasts.at(-1).title, "评论成功")
  assert.ok(commentCalls >= 3, "POST 成功后必须针对当前代际再刷新评论")
  assert.deepEqual(page.api.comments.value.map(comment => comment.id), [20])
  page.unload()
})

test("TC-NEW-TGR-0029 07 loadMore 与旧 loadComments 竞态结束后不残留 commentsLoading", async () => {
  const staleFirst = deferred()
  const nextPage = deferred()
  let commentCalls = 0
  const page = loadGrowthDetail({
    fetchLog: async () => ({ data: { id: 1, content: "正文", media: [], comments_count: 2 } }),
    fetchComments: () => {
      commentCalls += 1
      if (commentCalls === 1) {
        return Promise.resolve({
          data: { list: [{ id: 1, content: "第一条", user: { nickname: "家长" }, replies: [] }], total: 2, root_total: 2, has_more: true }
        })
      }
      if (commentCalls === 2) return staleFirst.promise
      return nextPage.promise
    }
  })
  page.load({ id: "1" })
  await settle()

  const staleLoad = page.api.loadComments()
  await flush()
  const moreLoad = page.api.loadMoreComments()
  await flush()

  staleFirst.resolve({
    data: { list: [{ id: 99, content: "过期首屏", user: { nickname: "家长" }, replies: [] }], total: 2, root_total: 2, has_more: true }
  })
  await staleLoad
  nextPage.resolve({
    data: { list: [{ id: 2, content: "第二条", user: { nickname: "家长" }, replies: [] }], total: 2, root_total: 2, has_more: false }
  })
  await moreLoad
  await settle()

  assert.equal(page.api.commentsLoading.value, false)
  assert.equal(page.api.loadingMore.value, false)
  assert.deepEqual(page.api.comments.value.map(comment => comment.id), [1, 2])
  page.unload()
})

test("TC-NEW-TGR-0030 06 个体记录不因 sync_to_feed=false 显示待处理或未同步", async () => {
  const page = loadGrowthIndex({
    fetchLogs: async () => ({
      data: {
        list: [
          { id: 1, date: "2026-12-11", content: "个体记录", target_type: 2, sync_to_feed: false, related_students_count: 1, media_preview: [] },
          { id: 2, date: "2026-12-11", content: "内部全班记录", target_type: 1, sync_to_feed: false, media_preview: [] }
        ]
      }
    })
  })
  await page.show()
  await settle()

  assert.equal(page.api.pendingCount.value, 0)
  const html = await page.render()
  const cards = html.split('<view class="record-card">').slice(1)
  assert.match(cards[0], /目标幼儿家长可见/)
  assert.doesNotMatch(cards[0], /未同步给家长/)
  assert.match(cards[1], /未同步给家长/)
  page.unload()
})

test("TC-NEW-TGR-0031 01 既有 60/120/180 分钟记录正确命中午睡小时 chip", async () => {
  for (const [minutes, label] of [[60, "1 小时"], [120, "2 小时"], [180, "3 小时"]]) {
    const page = loadGrowthCreate({
      fetchLog: async () => ({
        data: {
          id: minutes,
          date: "2026-12-10",
          content: "午睡记录",
          target_type: 1,
          sync_to_feed: true,
          nap_duration: minutes,
          related_students: [],
          media: []
        }
      })
    })
    await page.load({ id: String(minutes) })
    await settle()
    const html = await page.render()
    assert.match(html, new RegExp(`class="chip is-on"[^>]*>${label}</button>`))
    page.unload()
  }
})

test("成长提交待审时不提示已发布，再写一条后恢复免审结果", async () => {
  let status = "pending"
  const page = loadGrowthCreate({ createLog: async () => ({ data: { id: 42, audit_status: status } }) })
  await page.load()
  await flush()
  page.api.form.value.content = "测试园成长审核"
  await page.api.submit()
  const html = await page.render()
  assert.match(html, /已提交审核/)
  assert.doesNotMatch(html, /已发布/)
  page.api.resetAfterSuccess()
  status = "exempt"
  page.api.form.value.content = "测试园免审"
  await page.api.submit()
  assert.match(await page.render(), /已发布/)
  page.unload()
})

for (const mode of ["active", "expired", "unpurchased", "shared"]) {
  test(`成长评论仅专属版使用中性缺省署名和头像，保留回复目标与授权边界 ${mode}`, async () => {
    const list = [{
      id: 51, user: { nickname: "" }, content: "第一条历史评论", replies: [
        { id: 52, user: null, content: "第一条历史回复" },
        { id: 53, user: { nickname: "本园署名" }, content: "有效回复" }
      ]
    }]
    const page = loadGrowthDetail({
      teacherSession: mode === "shared" ? null : makeGrowthSession(),
      state: { value: mode === "shared" ? "active" : mode },
      fetchLog: async () => ({ data: { id: 1, content: "正文", media: [], comments_count: 3 } }),
      fetchComments: async () => ({ data: { list, total: 3, root_total: 1, has_more: false } })
    })
    page.load({ id: "1" })
    await settle()
    const html = await page.render()
    if (mode === "unpurchased") {
      assert.match(html, /成长记录未开通/)
      assert.doesNotMatch(html, /第一条历史|本园署名|评论者/)
      return
    }
    const shared = mode === "shared"
    assert.match(html, /第一条历史回复/)
    assert.match(html, /class="reply-name"[^>]*>本园署名</)
    assert.match(html, shared ? /class="comment-name"[^>]*>家长</ : /class="comment-name"[^>]*>评论者</)
    assert.match(html, shared ? /class="reply-name"[^>]*>老师</ : /class="reply-name"[^>]*>评论者</)
    assert.match(html, shared ? /class="comment-avatar"[^>]*>家</ : /class="comment-avatar"[^>]*>评</)
    if (!shared && mode === "active") {
      page.api.startReply(list[0])
      assert.deepEqual(page.api.replyTo.value, { id: 51, name: "这条评论" })
      page.api.startReply(list[0].replies[1])
      assert.deepEqual(page.api.replyTo.value, { id: 53, name: "本园署名" })
    }
    if (mode === "expired") assert.doesNotMatch(html, /class="comment-actions"/)
  })
}

test("专属老师身份失效立即清除成长详情、草稿和回复，迟到的评论与学生列表不恢复", async () => {
  const session = makeGrowthSession()
  const more = deferred()
  const roster = deferred()
  const comment = { id: 22, user: { nickname: "测试署名" }, content: "原评论" }
  let reads = 0
  const h = loadGrowthDetail({
    teacherSession: session,
    fetchStudents: () => roster.promise,
    fetchLog: async () => ({ data: { id: 3, content: "原成长正文", media: [], comments_count: 2 } }),
    fetchComments: async () => ++reads === 1
      ? { data: { list: [comment], root_total: 2, total: 2, has_more: true } }
      : more.promise
  })
  h.load({ id: "3" })
  await settle()
  h.api.startReply(comment)
  h.api.onCommentInput({ detail: { value: "原评论草稿" } })
  assert.equal(h.api.commentText.value, "原评论草稿")
  const before = await h.render()
  assert.match(before, /原成长正文/)
  assert.match(before, /回复 测试署名/)
  const pending = h.api.loadMoreComments()
  await settle()
  assert.equal(reads, 2)
  session.clear()
  assert.doesNotMatch(await h.render(), /原成长正文|原评论|测试署名|comment-actions|comment-bar/)
  h.api.onCommentInput({ detail: { value: "迟到草稿" } })
  assert.equal(h.api.commentText.value, "")
  assert.equal(h.api.replyTo.value, null)
  more.resolve({ data: { list: [{ ...comment, id: 23 }], total: 2, root_total: 2 } })
  roster.resolve({ data: { list: [{ student_id: 5, name: "原学生" }] } })
  await pending
  await h.show()
  await settle()
  h.api.startReply(comment)
  assert.equal(h.api.replyTo.value, null)
  assert.deepEqual(h.api.students.value, [])
  assert.deepEqual(h.api.comments.value, [])
  assert.equal(reads, 2)
  assert.doesNotMatch(await h.render(), /原成长正文|原学生|原评论|测试署名|comment-actions|comment-bar/)
  h.unload()
})
