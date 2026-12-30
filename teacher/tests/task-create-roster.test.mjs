import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { compileScript, compileTemplate, parse } from "@vue/compiler-sfc"
import * as vue from "vue"
import { renderToString } from "@vue/server-renderer"

import {
  canSubmitTaskForm,
  watchTaskAccess,
  isRecordTask,
  lockedFieldsForTask,
  taskCreatePayload,
  reportTaskRequestFailure,
  taskEditPayload
} from "../src/utils/task-record.mjs"
import { FREQ_OPTIONS, freqLabel } from "../src/utils/tasks.js"
import { buildTaskSharePayload, taskSharePalette } from "../src/utils/task-share.mjs"
import { addDays, formatDateLabel, shanghaiTodayKey } from "../src/utils/time.js"
import { createTeacherSession } from "../src/utils/dedicatedSession.mjs"
import { app as schoolApp } from "./helpers/dedicated.mjs"

const vueBindings = Object.fromEntries(
  Object.entries(vue).filter(([key]) => /^[A-Za-z_$][\w$]*$/.test(key))
)

const HERE = dirname(fileURLToPath(import.meta.url))
const designTokens = JSON.parse(readFileSync(join(HERE, "../../shared-design-tokens/tokens.json"), "utf8"))
const CREATE_FILE = join(HERE, "../src/pages/tasks/create.vue")
const { descriptor } = parse(readFileSync(CREATE_FILE, "utf8"), { filename: CREATE_FILE })
const compiledScript = compileScript(descriptor, { id: "task-create-roster-test" })
const compiledCreate = compiledScript.content
  .replace(/^import\s+[\s\S]*?\s+from\s+["'][^"']+["'];?\s*$/gm, "")
  .replace("export default", "return")
const templateSource = compileTemplate({
  source: descriptor.template.content,
  filename: CREATE_FILE,
  id: "task-create-roster-test",
  compilerOptions: { bindingMetadata: compiledScript.bindings }
}).code
const templateBindings = { ...vueBindings }
const templateImport = templateSource.match(/^import\s*\{([^}]*)\}\s*from\s*["']vue["']/m)
for (const specifier of templateImport?.[1].split(",") || []) {
  const [imported, local] = specifier.trim().split(/\s+as\s+/)
  if (imported) templateBindings[local || imported] = vueBindings[imported]
}
const compiledTemplate = templateSource
  .replace(/^import\s+[\s\S]*?\s+from\s+["'][^"']+["'];?\s*$/gm, "")
  .replace("export function render", "return function render")

const recordTask = {
  id: 123,
  recognition_ritual: "sticker",
  allow_public: false,
  star_scope: "task",
  star_goal: 0,
  title: "个别任务",
  description: "",
  requirements: ["记录"],
  learning_link: "学习关系",
  target_student_id: 9,
  target_student: { id: 9, name: "历史目标" },
  frequency: "once",
  start_date: "2026-12-01",
  end_date: "2026-12-10",
  allow_late_submission: false,
  activity_id: ""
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

const flush = () => new Promise((resolve) => setImmediate(resolve))

function createCreateHarness(t, { fetchTeacherClassStudents, createTeacherTask, updateTeacherTask, fetchTeacherTaskDetail, pages = [], prepareTaskSharePoster, schoolShare, session }) {
  let loadHandler
  let showHandler
  let shareHandler
  const navigation = []
  const shareMenus = []
  const previousUni = globalThis.uni
  const previousGetCurrentPages = globalThis.getCurrentPages
  globalThis.getCurrentPages = () => pages
  globalThis.uni = {
    setNavigationBarTitle() {},
    showToast() {},
    showShareMenu(options) { shareMenus.push({ method: "show", ...options }) },
    hideShareMenu(options) { shareMenus.push({ method: "hide", ...options }) },
    pageScrollTo() {},
    previewImage() {},
    navigateTo(options) { navigation.push({ method: "navigateTo", ...options }) },
    navigateBack(options) { navigation.push({ method: "navigateBack", ...options }) },
    redirectTo(options) { navigation.push({ method: "redirectTo", ...options }) },
    reLaunch(options) { navigation.push({ method: "reLaunch", ...options }) },
    getStorageSync() { return "" },
    setStorageSync() {},
    removeStorageSync() {}
  }
  t.after(() => {
    if (previousUni === undefined) delete globalThis.uni
    else globalThis.uni = previousUni
    if (previousGetCurrentPages === undefined) delete globalThis.getCurrentPages
    else globalThis.getCurrentPages = previousGetCurrentPages
  })

  let inspectBody
  const PageShell = {
    render() {
      const body = this.$slots.default?.()
      inspectBody?.(body)
      return vue.h("main", [body, this.$slots.bottom?.()])
    }
  }
  const bindings = {
    ...vueBindings,
    designTokens,
    taskSharePalette,
    teacherSession: session || (schoolShare ? createTeacherSession(schoolApp) : null),
    buildTaskSharePayload: schoolShare || buildTaskSharePayload,
    onLoad(handler) { loadHandler = handler },
    onUnload(handler) { t.after(handler) },
    onShow(handler) { showHandler = handler },
    onShareAppMessage(handler) { shareHandler = handler },
    createTeacherTask: createTeacherTask || (async () => ({ data: { id: 123 } })),
    updateTeacherTask: updateTeacherTask || (async () => ({ data: { id: 123 } })),
    fetchTeacherTaskDetail: fetchTeacherTaskDetail || (async () => ({
      data: { task: structuredClone(recordTask), stats: { submission_history_count: 0 }, checkins: { list: [] } }
    })),
    fetchTaskShareCard: async () => ({}),
    fetchTeacherClassInfo: async () => ({ data: { name: "测试班", parent_count: 1 } }),
    fetchTeacherClassList: async () => ({ data: [{ class_id: 1, class_name: "测试班", parent_count: 28 }] }),
    fetchTeacherClassStudents,
    addDays,
    formatDateLabel,
    shanghaiTodayKey,
    FREQ_OPTIONS,
    freqLabel,
    canSubmitTaskForm,
    watchTaskAccess,
    isRecordTask,
    lockedFieldsForTask,
    taskCreatePayload,
    reportTaskRequestFailure,
    taskEditPayload,
    prepareTaskSharePoster: prepareTaskSharePoster || (async () => ({ filePath: "/tmp/task-share/task-123-poster.png", width: 750, height: 1000 })),
    saveTaskSharePoster: async () => "/tmp/task-share/task-123-poster.png",
    PageShell
  }
  const component = new Function(...Object.keys(bindings), compiledCreate)(...Object.values(bindings))
  const api = component.setup({}, { expose() {} })
  const renderTemplate = new Function(...Object.keys(templateBindings), compiledTemplate)(...Object.values(templateBindings))
  const render = async (inspect) => {
    inspectBody = inspect
    const app = vue.createSSRApp({ setup() { return api }, render: renderTemplate })
    app.config.warnHandler = () => {}
    return renderToString(app)
  }
  return { api, load: (options) => loadHandler(options), show: () => showHandler?.(), render, navigation, shareMenus, share: () => shareHandler() }
}

test("学生名单慢加载时显示加载态，不误报历史目标已移除", async (t) => {
  const students = deferred()
  const { api, load, render } = createCreateHarness(t, {
    fetchTeacherClassStudents: () => students.promise
  })

  load({ id: "123", from: "10" })
  await flush()

  assert.equal(api.loading.value, false)
  assert.equal(api.studentsLoading.value, true)
  assert.equal(api.preservesHistoricalTarget.value, false)
  const html = await render()
  assert.match(html, /学生名单加载中/)
  assert.doesNotMatch(html, /原目标已不在当前名单/)

  students.resolve({ data: { list: [{ student_id: 9, name: "历史目标" }] } })
  await flush()

  assert.equal(api.studentRosterState.value, "present")
  assert.equal(api.preservesHistoricalTarget.value, false)
  const readyHtml = await render()
  assert.match(readyHtml, /仅该家长可见/)
  assert.doesNotMatch(readyHtml, /学生名单加载中|原目标已不在当前名单/)
})

test("学生名单失败后重试成功，恢复真实目标校验", async (t) => {
  t.mock.method(console, "error", () => {})
  const firstLoad = deferred()
  const retryLoad = deferred()
  let calls = 0
  const { api, load, render } = createCreateHarness(t, {
    fetchTeacherClassStudents: () => ++calls === 1 ? firstLoad.promise : retryLoad.promise
  })

  load({ id: "123", from: "10" })
  await flush()
  firstLoad.reject(Object.assign(new Error("network"), { code: 50000 }))
  await flush()

  assert.equal(api.studentRosterState.value, "error")
  assert.equal(api.preservesHistoricalTarget.value, false)
  const failedHtml = await render()
  assert.match(failedHtml, /学生名单加载失败，点击重试/)
  assert.match(failedHtml, /学生名单尚未加载，请重试/)
  assert.doesNotMatch(failedHtml, /原目标已不在当前名单/)

  const retryPromise = api.loadStudents()
  await flush()
  assert.equal(api.studentRosterState.value, "loading")
  assert.equal(api.preservesHistoricalTarget.value, false)
  const retryLoadingHtml = await render()
  assert.match(retryLoadingHtml, /学生名单加载中/)
  assert.doesNotMatch(retryLoadingHtml, /学生名单加载失败|原目标已不在当前名单/)
  retryLoad.resolve({ data: { list: [{ student_id: 8, name: "其他幼儿" }] } })
  await retryPromise

  assert.equal(api.studentsError.value, "")
  assert.equal(api.studentRosterState.value, "missing")
  assert.equal(api.preservesHistoricalTarget.value, true)
  assert.equal(api.canSubmit.value, true)
  const retriedHtml = await render()
  assert.match(retriedHtml, /原目标已不在当前名单，保留时仍可保存/)
  assert.doesNotMatch(retriedHtml, /学生名单加载中|学生名单尚未加载/)
})

test("名单加载成功但为空时显示空班级，不冒充目标缺失", async (t) => {
  const { api, load, render } = createCreateHarness(t, {
    fetchTeacherClassStudents: async () => ({ data: { list: [] } })
  })

  load({ id: "123", from: "10" })
  await flush()

  assert.equal(api.studentRosterState.value, "empty")
  assert.equal(api.preservesHistoricalTarget.value, true)
  const html = await render()
  assert.match(html, /本班暂无在读幼儿，保留原目标仍可保存/)
  assert.doesNotMatch(html, /原目标已不在当前名单/)
})

test("名单非空但目标不在其中时，才显示历史目标已移除", async (t) => {
  const { api, load, render } = createCreateHarness(t, {
    fetchTeacherClassStudents: async () => ({ data: { list: [{ student_id: 8, name: "其他幼儿" }] } })
  })

  load({ id: "123", from: "10" })
  await flush()

  assert.equal(api.studentRosterState.value, "missing")
  assert.equal(api.preservesHistoricalTarget.value, true)
  const html = await render()
  assert.match(html, /原目标已不在当前名单，保留时仍可保存/)
  assert.doesNotMatch(html, /本班暂无在读幼儿/)
})

test("创建中断保留草稿和补交选择，提示先核对列表，避免自动重发", async t => {
  let attempts = 0
  const { api, load, render } = createCreateHarness(t, {
    fetchTeacherClassStudents: async () => ({ data: { list: [] } }),
    createTeacherTask: async () => {
      attempts++
      throw { errMsg: "request:fail timeout", message: "网络异常" }
    }
  })
  load({ from: "09" })
  api.form.value.title = "未完成的草稿"
  api.form.value.learning_link = "观察"
  api.toggleLateSubmission(true)
  await api.submitTask()
  assert.equal(attempts, 1)
  assert.equal(api.form.value.title, "未完成的草稿")
  assert.equal(api.form.value.allow_late_submission, true)
  assert.equal(api.succeeded.value, false)
  assert.equal(api.submitting.value, false)
  assert.match(await render(), /请先检查任务列表，避免重复提交/)
})

test("创建页补交开关进入真实提交载荷", async (t) => {
  let payload
  const { api, load } = createCreateHarness(t, {
    fetchTeacherClassStudents: async () => ({ data: { list: [] } }),
    createTeacherTask: async (data) => {
      payload = data
      return { data: { id: 123 } }
    }
  })
  load({ from: "09" })
  api.form.value.title = "补交任务"
  api.form.value.learning_link = "学习关系"
  assert.equal(api.form.value.allow_late_submission, false)
  api.toggleLateSubmission()
  assert.equal(api.form.value.allow_late_submission, true)
  await api.submitTask()
  assert.equal(payload.allow_late_submission, true)
})

test("活动任务编辑不得把补交开关放进真实更新载荷", async (t) => {
  let payload
  const activityTask = { ...structuredClone(recordTask), activity_id: "act-1" }
  const { api, load } = createCreateHarness(t, {
    fetchTeacherClassStudents: async () => ({ data: { list: [{ student_id: 9, name: "历史目标" }] } }),
    fetchTeacherTaskDetail: async () => ({
      data: { task: activityTask, stats: { submission_history_count: 0 }, checkins: { list: [] } }
    }),
    updateTeacherTask: async (_id, data) => {
      payload = data
      return { data: { id: 123 } }
    }
  })
  load({ id: "123", from: "10" })
  await flush()
  assert.equal(api.lateLocked.value, true)
  api.form.value.allow_late_submission = true
  await api.submitTask()
  assert.equal(Object.hasOwn(payload, "allow_late_submission"), false)
  assert.equal(Object.hasOwn(payload, "frequency"), false)
  assert.equal(Object.hasOwn(payload, "start_date"), false)
})

test("有提交的编辑页仍可切换并发送补交安全字段", async (t) => {
  let payload
  const { api, load } = createCreateHarness(t, {
    fetchTeacherClassStudents: async () => ({ data: { list: [{ student_id: 9, name: "历史目标" }] } }),
    fetchTeacherTaskDetail: async () => ({
      data: { task: structuredClone(recordTask), stats: { submission_history_count: 2 }, checkins: { list: [] } }
    }),
    updateTeacherTask: async (_id, data) => {
      payload = data
      return { data: { id: 123 } }
    }
  })
  load({ id: "123", from: "10" })
  await flush()
  assert.equal(api.structureLocked.value, true)
  api.toggleLateSubmission()
  await api.submitTask()
  assert.equal(payload.allow_late_submission, true)
  assert.equal(Object.hasOwn(payload, "title"), false)
  assert.equal(Object.hasOwn(payload, "frequency"), false)
})

test("10a 编辑成功提供查看任务，并从 10 深链无历史时回详情", async (t) => {
  const { api, load, render, navigation } = createCreateHarness(t, {
    fetchTeacherClassStudents: async () => ({ data: [{ student_id: 9, name: "历史目标" }] }),
    updateTeacherTask: async () => ({ data: { id: 123 } })
  })
  load({ id: "123", from: "10" })
  await flush()
  await api.submitTask()
  assert.match(await render(), /查看任务/)
  api.goDetail()
  assert.equal(navigation.at(-1).method, "redirectTo")
  assert.equal(navigation.at(-1).url, "/pages/tasks/detail?from=10&id=123")
})

test("10a 返回按 from 与页面历史正确兜底", async (t) => {
  const withHistory = createCreateHarness(t, {
    pages: [{}, {}],
    fetchTeacherClassStudents: async () => ({ data: [] })
  })
  withHistory.load({ id: "123", from: "10" })
  await flush()
  withHistory.api.goBack()
  assert.equal(withHistory.navigation.at(-1).method, "navigateBack")

  const deepLink = createCreateHarness(t, {
    pages: [{}],
    fetchTeacherClassStudents: async () => ({ data: [] })
  })
  deepLink.load({ id: "123", from: "10" })
  await flush()
  deepLink.api.goBack()
  assert.equal(deepLink.navigation.at(-1).method, "redirectTo")
  assert.equal(deepLink.navigation.at(-1).url, "/pages/tasks/detail?from=10&id=123")

  const listDeepLink = createCreateHarness(t, {
    pages: [{}],
    fetchTeacherClassStudents: async () => ({ data: [] })
  })
  listDeepLink.load({ from: "09" })
  await flush()
  listDeepLink.api.goBack()
  assert.equal(listDeepLink.navigation.at(-1).method, "reLaunch")
  assert.equal(listDeepLink.navigation.at(-1).url, "/pages/tasks/index")
})

test("专属编辑回前台仅复核权限，保留草稿，撤权后撤下目标幼儿、选择器与迟到保存结果", async t => {
  let denied = false
  const saving = deferred()
  const { api, load, show, render, share } = createCreateHarness(t, {
    schoolShare: input => input,
    fetchTeacherClassStudents: async () => ({ data:{ list:[{student_id:9, name:"测试幼儿"}] } }),
    fetchTeacherTaskDetail: async () => {
      if (denied) throw {code:40400, message:"PRIVATE"}
      return {data:{task:structuredClone(recordTask)}}
    },
    updateTeacherTask: () => saving.promise
  })
  load({id:"123",from:"10"})
  await flush()
  api.form.value.description = "未保存草稿"
  show()
  await flush()
  assert.equal(api.form.value.description, "未保存草稿")
  api.openPicker()
  assert.match(await render(), /测试幼儿/)
  const pending = api.submitTask()
  assert.equal(api.submitting.value, true)
  denied = true
  show()
  await flush()
  assert.match(await render(), /任务已删除或无权查看/)
  saving.resolve({data:{id:123}})
  await pending
  assert.doesNotMatch(await render(), /未保存草稿|测试幼儿|个别任务|PRIVATE|任务已更新|保存修改|返回检查/)
  assert.equal(api.form.value.description, "")
  assert.deepEqual(api.students.value, [])
  assert.deepEqual(api.task.value, {})
  assert.equal(api.canSubmit.value, false)
  assert.equal(api.succeeded.value, false)
  assert.equal(share().poster, null)
})

test("10a 会话失效后，旧表单和选人搜索框的迟到输入不能写回", async t => {
  const session = createTeacherSession(schoolApp)
  const { api, load, render } = createCreateHarness(t, {
    session,
    fetchTeacherClassStudents: async () => ({ data: { list: [{ student_id: 9, name: "合成幼儿" }] } })
  })
  load({ id: "123", from: "10" })
  await flush()
  api.openPicker()
  const inputs = []
  function collect(nodes) {
    for (const node of nodes) {
      if (node.type === "input" || node.type === "textarea") {
        const props = node.props
        inputs.push(value => props.onInput ? props.onInput({ detail: { value } }) : props["onUpdate:modelValue"](value))
      }
      if (Array.isArray(node.children)) collect(node.children)
    }
  }
  assert.match(await render(collect), /合成幼儿/)
  assert.equal(inputs.length, 5)
  const values = ["阅读练习", "家庭说明", "提交文字", "学习联系", "合成"]
  inputs.forEach((send, i) => send(values[i]))
  const fields = ["title", "description", "requirements", "learning_link"]
  assert.deepEqual(fields.map(field => api.editorViews.value[0].form[field]), values.slice(0, 4))
  assert.equal(api.pickerSheets.value[0].query, values[4])
  const student = api.pickerSheets.value[0].students[0]
  assert.match(api.dockViews.value[0].scope, /合成幼儿/)
  session.clear()
  inputs.forEach(send => send("迟到的输入"))
  api.selectStudent(student)
  assert.equal(api.form.value.target_student_id, 0)
  assert.equal(api.form.value.title, "")
  assert.equal(api.form.value.description, "")
  assert.doesNotMatch(api.form.value.requirements, /提交文字|迟到的输入/)
  assert.equal(api.form.value.learning_link, "")
  assert.equal(api.studentQuery.value, "")
  assert.deepEqual(api.students.value, [])
  for (const name of ["editorViews", "dockViews", "pickerSheets"]) {
    assert.deepEqual(api[name].value, [])
    assert.ok(descriptor.template.content.includes(' in ' + name + '"'))
  }
  assert.doesNotMatch(await render(), /阅读练习|家庭说明|合成幼儿|迟到的输入|测试班/)
})

test("10a 已保存的个别任务被拒后，成功摘要和底栏同时撤下", async t => {
  const session = createTeacherSession(schoolApp)
  const { api, load, render } = createCreateHarness(t, {
    session,
    fetchTeacherClassStudents: async () => ({ data: { list: [{ student_id: 9, name: "合成幼儿" }] } })
  })
  load({ id: "123", from: "10" })
  await flush()
  api.form.value.description = "旧提交说明"
  await api.submitTask()
  await flush()
  assert.match(await render(), /任务已更新[\s\S]*合成幼儿[\s\S]*旧提交说明/)
  session.invalidateTask(123)
  assert.deepEqual(api.editorViews.value, [])
  assert.deepEqual(api.dockViews.value, [])
  const html = await render()
  assert.match(html, /任务已删除或无权查看/)
  assert.doesNotMatch(html, /合成幼儿|旧提交说明|个别任务|任务已更新|继续编辑/)
})

test("专属编辑提交被拒时只撤下同一任务，迟到的名单不能回填", async t => {
  const session = createTeacherSession(schoolApp)
  const revoked = []
  session.onTaskInvalidated(id => revoked.push(id))
  const roster = deferred()
  const { api, load, render } = createCreateHarness(t, {
    session,
    fetchTeacherClassStudents: () => roster.promise,
    updateTeacherTask: async () => { throw {code:40300,message:"PRIVATE"} }
  })
  load({id:"123",from:"10"})
  await flush()
  await api.submitTask()
  roster.resolve({data:{list:[{student_id:9,name:"迟到名单"}]}})
  await flush()
  assert.deepEqual(revoked, [123])
  assert.deepEqual(api.students.value, [])
  assert.match(await render(), /任务已删除或无权查看/)
  assert.doesNotMatch(await render(), /迟到名单|PRIVATE|个别任务/)
})

test("10a 专属原生分享只把已核验海报引用和任务编号传给通用预览", async t => {
  const inputs = []
  let current
  const preview = { title:"亲子任务", path:"/pages/auth/login?id=123", imageUrl:"/static/images/task-share-cover.png" }
  const { api, share, load } = createCreateHarness(t, {
    fetchTeacherClassStudents: async () => ({ data:[] }),
    prepareTaskSharePoster: async options => { current = options.current; return { filePath:"prepared.png" } },
    schoolShare: input => { inputs.push(input); return preview }
  })
  load({ from:"09" })
  await flush()
  api.form.value.title = "PRIVATE"
  api.form.value.learning_link = "PRIVATE"
  await api.submitTask()
  const poster = await api.ensureSharePoster()
  assert.deepEqual(share(),preview)
  assert.deepEqual(inputs,[{taskId:123,poster}])
  assert.equal(current(),true)
  api.form.value.title = "new"
  assert.equal(current(),false)
  share()
  assert.equal(inputs.at(-1).poster,null)
})

test("10a 原生分享 payload 使用合成海报并打开老师端分享落地页", async (t) => {
  const { api, load, share } = createCreateHarness(t, {
    fetchTeacherClassStudents: async () => ({ data: [] }),
    createTeacherTask: async () => ({ data: { id: 123 } })
  })
  load({ from: "09" })
  await flush()
  api.form.value.title = "每日阅读"
  api.form.value.learning_link = "学习关系"
  await api.submitTask()
  const poster = await api.ensureSharePoster()
  const payload = share()
  assert.equal(payload.imagePath, poster.filePath)
  assert.deepEqual(payload, {
    ...buildTaskSharePayload({
      taskId: 123,
      title: "每日阅读",
      requirements: api.form.value.requirements,
      targetStudentId: 0
    }),
    imagePath: poster.filePath
  })
})

test("10a 再建一个与继续编辑都会清空旧海报、签名并隐藏分享菜单", async (t) => {
  const created = createCreateHarness(t, {
    fetchTeacherClassStudents: async () => ({ data: [] }),
    createTeacherTask: async () => ({ data: { id: 123 } })
  })
  created.load({ from: "09" })
  await flush()
  created.api.form.value.title = "旧任务"
  created.api.form.value.learning_link = "学习关系"
  await created.api.submitTask()
  await created.api.ensureSharePoster()
  assert.ok(created.api.sharePoster.value)
  created.api.createAnother()
  assert.equal(created.api.sharePoster.value, null)
  assert.equal(created.api.sharePosterSignature.value, "")
  assert.equal(created.shareMenus.at(-1)?.method, "hide")
  assert.equal(created.share().imagePath, "")

  const editing = createCreateHarness(t, {
    fetchTeacherClassStudents: async () => ({ data: [] }),
    updateTeacherTask: async () => ({ data: { id: 123 } })
  })
  editing.load({ id: "123", from: "10" })
  await flush()
  await editing.api.submitTask()
  await editing.api.ensureSharePoster()
  assert.ok(editing.api.sharePoster.value)
  editing.api.continueEditing()
  assert.equal(editing.api.sharePoster.value, null)
  assert.equal(editing.api.sharePosterSignature.value, "")
  assert.equal(editing.shareMenus.at(-1)?.method, "hide")
})

test("10a 服务失败后先返回草稿，禁止直接重复创建", async (t) => {
  let attempts = 0
  const { api, load } = createCreateHarness(t, {
    fetchTeacherClassStudents: async () => ({ data: [] }),
    createTeacherTask: async () => {
      attempts++
      throw { code: 50300, message: "服务暂不可用" }
    }
  })
  load({ from: "09" })
  await flush()
  api.form.value.title = "验收草稿"
  api.form.value.learning_link = "观察叶片"
  await api.submitTask()
  assert.equal(api.submitError.value, "服务暂不可用")
  assert.equal(api.canSubmit.value, false)
  await api.submitTask()
  assert.equal(attempts, 1)
  api.dismissSubmitError()
  assert.equal(api.form.value.title, "验收草稿")
  assert.equal(api.form.value.learning_link, "观察叶片")
  assert.equal(api.canSubmit.value, true)
  assert.equal(attempts, 1)
})

test("10a 重置后迟到的旧海报不能回填分享状态", async (t) => {
  const poster = deferred()
  const harness = createCreateHarness(t, {
    fetchTeacherClassStudents: async () => ({ data: [] }),
    createTeacherTask: async () => ({ data: { id: 123 } }),
    prepareTaskSharePoster: () => poster.promise
  })
  harness.load({ from: "09" })
  await flush()
  harness.api.form.value.title = "旧任务"
  harness.api.form.value.learning_link = "学习关系"
  await harness.api.submitTask()
  const pending = harness.api.ensureSharePoster()
  harness.api.createAnother()
  poster.resolve({ filePath: "/tmp/old-poster.png", width: 750, height: 1320 })
  await pending.catch(() => {})
  await flush()
  assert.equal(harness.api.sharePoster.value, null)
  assert.equal(harness.api.sharePosterSignature.value, "")
  assert.equal(harness.share().imagePath, "")
})
