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
    setNavigationBarTitle() {}
  }
}

function loadGrowthCreate({ state = { value: "active" }, createLog, fetchLog, updateLog, grantAchievement: grantAchievementImpl, students, classInfo } = {}) {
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
    fetchTeacherClassStudents: async () => ({ data: { list: students || [{ student_id: 11, name: "乐乐" }] } }),
    fetchTeacherClassInfo: async () => ({ data: classInfo || { name: "小一班", student_count: 1 } }),
    fetchDict: async () => ({ data: { items: [] } }),
    fetchTeacherAchievements: noopAsync,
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

function loadGrowthDetail({ state = { value: "active" }, fetchLog, fetchComments, createComment } = {}) {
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
    fetchTeacherClassStudents: async () => ({ data: { list: [] } }),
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
  assert.equal(page.api.showError.value, false)
  page.api.commentText.value = "加载期间不应发送"
  assert.equal(page.api.sendDisabled.value, true)
  await page.api.submitComment()
  assert.equal(createCalls, 0)

  resolveComments({ data: { list: [], total: 0, root_total: 0, has_more: false } })
  await settle()
  assert.equal(page.api.commentsLoading.value, false)
  assert.equal(page.api.commentsLoaded.value, true)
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
  assert.equal(page.api.scopeText.value, "仅内部记录，不在家长端显示")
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

  failure = null
  await page.api.handleRetry()
  assert.equal(page.api.viewState.value, "normal")
  assert.equal(page.api.logs.value.length, 1)

  list = []
  await page.api.loadLogs()
  assert.equal(page.api.viewState.value, "empty")

  list = [{ id: 2, date: "2026-12-11", content: "历史记录", target_type: 1, media_preview: [] }]
  await page.api.loadLogs()
  assert.equal(page.api.viewState.value, "normal")

  state.value = "expired"
  page.boundary.value()
  assert.equal(page.api.readOnly.value, true)
  assert.equal(page.api.canWrite.value, false)
  assert.equal(page.api.publishLabel.value, "到期只读")
  page.api.goCreate()
  assert.equal(page.navigations.length, 0)
  page.api.goDetail(2)
  assert.deepEqual(page.navigations.at(-1), { url: "/pages/growth/detail?id=2" })
  page.unload()
})
