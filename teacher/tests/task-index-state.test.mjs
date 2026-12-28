import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { compileScript, parse } from "@vue/compiler-sfc"
import * as vue from "vue"

import * as time from "../src/utils/time.js"
import * as tasks from "../src/utils/tasks.js"
import * as taskRecord from "../src/utils/task-record.mjs"
import { createTeacherSession } from "../src/utils/dedicatedSession.mjs"
import { app as schoolApp } from "./helpers/dedicated.mjs"

const vueBindings = Object.fromEntries(
  Object.entries(vue).filter(([key]) => /^[A-Za-z_$][\w$]*$/.test(key))
)
const HERE = dirname(fileURLToPath(import.meta.url))
const INDEX_FILE = join(HERE, "../src/pages/tasks/index.vue")
const { descriptor } = parse(readFileSync(INDEX_FILE, "utf8"), { filename: INDEX_FILE })
const compiledScript = compileScript(descriptor, { id: "teacher-task-index-state-test" })
const compiledIndex = compiledScript.content
  .replace(/^import\s+[\s\S]*?\s+from\s+["'][^"']+["'];?\s*$/gm, "")
  .replace("export default", "return")
const flush = () => new Promise((resolve) => setImmediate(resolve))

function createIndexHarness(t, { classInfo, classList, tasksResponse, fetchTasks, teacherSession = null }) {
  let loadHandler
  let pullDownRegistered = false
  const classListCalls = []
  const navigation = []
  const previousUni = globalThis.uni
  globalThis.uni = {
    showToast() {},
    stopPullDownRefresh() {},
    navigateTo(options) { navigation.push({ method: "navigateTo", ...options }) },
    reLaunch(options) { navigation.push({ method: "reLaunch", ...options }) }
  }
  t.after(() => {
    if (previousUni === undefined) delete globalThis.uni
    else globalThis.uni = previousUni
  })
  const bindings = {
    ...vueBindings,
    onLoad(handler) { loadHandler = handler },
    onUnload(handler) { t.after(handler) },
    teacherSession,
    isTaskAccessDenied: taskRecord.isTaskAccessDenied,
    onShow() {},
    onPullDownRefresh() { pullDownRegistered = true },
    fetchTeacherTasks: fetchTasks || (async () => tasksResponse || { data: { list: [], stats: {}, business_date: "2026-12-10" } }),
    reportTaskRequestFailure: taskRecord.reportTaskRequestFailure,
    fetchTeacherClassInfo: async () => ({ data: classInfo }),
    fetchTeacherClassList: async () => {
      classListCalls.push(true)
      return { data: classList }
    },
    formatDateLabel: time.formatDateLabel,
    shanghaiTodayKey: time.shanghaiTodayKey,
    freqLabel: tasks.freqLabel,
    isRecordTask: taskRecord.isRecordTask,
    isTaskActive: taskRecord.isTaskActive,
    PageShell: { render() { return null } }
  }
  const component = new Function(...Object.keys(bindings), compiledIndex)(...Object.values(bindings))
  const api = component.setup({}, { expose() {} })
  return { api, classListCalls, navigation, load: (options) => loadHandler(options), pullDownRegistered: () => pullDownRegistered }
}

const activeTask = {
  id: 1,
  status: 1,
  end_date: "2026-12-10",
  allow_late_submission: false,
  participant_count: 28,
  current_participant_count: 28,
  pending_responses: 0,
  pending_period: 0,
  unsubmitted_count: 0,
  unsubmitted_only: 0,
  unbound_count: 0,
  student_count: 28
}

test("专属详情撤权后清掉栈内旧列表，迟到的数据和拒绝后的失败提示不恢复旧任务", async t => {
  const session = createTeacherSession(schoolApp)
  const data = {list:[{...activeTask,...taskRecord.RECORD_TASK_FIXED,title:"家庭任务"}],stats:{all:1}}
  const stale = Promise.withResolvers()
  let reads = 0
  const {api} = createIndexHarness(t,{teacherSession:session, fetchTasks:async () => {
    reads++
    if (reads === 2) return stale.promise
    if (reads === 4) throw {code:40300}
    return {data}
  }})
  await api.loadTasks()
  assert.equal(api.taskList.value.length, 1)
  const pending = api.loadTasks()
  session.invalidateTask(1)
  stale.resolve({data})
  await pending
  assert.deepEqual(api.taskList.value, [])
  assert.deepEqual(api.stats.value, {})
  await api.loadTasks()
  assert.equal(api.taskList.value.length, 1)
  await api.loadTasks()
  assert.deepEqual(api.taskList.value, [])
  assert.equal(api.viewState.value,"error")
})

test("09 会话失效立即撤下班名、家长数和所有任务，旧页面不能重新加载或新建", async t => {
  const session = createTeacherSession(schoolApp)
  let reads = 0
  const { api, load, navigation } = createIndexHarness(t, {
    teacherSession: session,
    classInfo: { id: 7, name: "合成一班" },
    classList: [{ class_id: 7, parent_count: 28 }],
    fetchTasks: async () => {
      reads++
      return { data: {
        list: [{ ...activeTask, ...taskRecord.RECORD_TASK_FIXED, title: "家庭阅读", description: "阅读安排" }],
        stats: { all: 1, pending_responses: 3 }
      } }
    }
  })
  await load()
  await api.loadTasks()
  assert.equal(api.classSubtitle.value, "合成一班 · 28 位家长")
  assert.equal(api.listViews.value[0][0].description, "阅读安排")
  assert.equal(api.summaryViews.value[0].pending, 3)
  session.clear()
  assert.equal(api.classSubtitle.value, "本班")
  assert.deepEqual(api.classList.value, [])
  assert.deepEqual(api.classInfo.value, {})
  await api.loadTasks()
  api.goCreate()
  api.goDetail(1)
  assert.equal(reads, 1)
  assert.deepEqual(navigation, [])
  assert.deepEqual(api.taskList.value, [])
  assert.deepEqual(api.stats.value, {})
  for (const name of ["listViews", "summaryViews"]) {
    assert.deepEqual(api[name].value, [])
    assert.ok(descriptor.template.content.includes(' in ' + name + '"'))
  }
})

test("09 班级请求晚于会话失效返回时不能恢复原班级", async t => {
  const session = createTeacherSession(schoolApp)
  const { api, load } = createIndexHarness(t, {
    teacherSession: session,
    classInfo: { id: 1, name: "旧班级" },
    classList: [{ class_id: 1, parent_count: 19 }]
  })
  const pending = load()
  session.clear()
  await pending
  assert.equal(api.classSubtitle.value, "本班")
  assert.deepEqual(api.classList.value, [])
})

test("09 仅单个任务被拒时，重新读取列表成功后再恢复当前班级", async t => {
  const session = createTeacherSession(schoolApp)
  const info = { id: 7, name: "原班级" }
  const list = [{ class_id: 7, parent_count: 12 }]
  let reads = 0
  const { api, load, classListCalls } = createIndexHarness(t, {
    teacherSession: session, classInfo: info, classList: list,
    fetchTasks: async () => {
      if (++reads === 2) throw { code: 50300 }
      const task = { ...activeTask, ...taskRecord.RECORD_TASK_FIXED, id: reads }
      return { data: { list: [task], stats: { all: 1 } } }
    }
  })
  await load()
  await api.loadTasks()
  session.invalidateTask(1)
  assert.equal(api.classSubtitle.value, "本班")
  assert.deepEqual(api.listViews.value, [])
  assert.deepEqual(api.summaryViews.value, [])
  await api.loadTasks()
  assert.equal(api.viewState.value, "error")
  assert.equal(classListCalls.length, 1)
  info.name = "复核班级"
  list[0].parent_count = 17
  await api.handleRetry()
  await flush()
  assert.equal(classListCalls.length, 2)
  assert.equal(api.classSubtitle.value, "复核班级 · 17 位家长")
  assert.equal(api.listViews.value[0][0].id, 3)
})

test("09 切换筛选失败不展示其他筛选的记录，重试保留当前筛选", async t => {
  const calls = []
  const task = { ...activeTask, ...taskRecord.RECORD_TASK_FIXED }
  const { api } = createIndexHarness(t, { fetchTasks: async ({ filter }) => {
    calls.push(filter)
    if (calls.length === 2 || calls.length === 4) throw { code: 50300, message: "服务暂不可用" }
    return { data: { list: filter === "all" ? [task, task] : [task], stats: { all: 2, pending: 1 } } }
  } })
  await api.loadTasks()
  api.selectFilter("pending")
  assert.equal(api.viewState.value, "loading")
  await flush()
  assert.equal(api.viewState.value, "error")
  assert.equal(api.filter.value, "pending")
  await api.handleRetry()
  assert.equal(api.viewState.value, "normal")
  assert.equal(api.taskList.value.length, 1)
  await api.loadTasks()
  assert.equal(api.viewState.value, "normal")
  assert.equal(api.taskList.value.length, 1)
  assert.ok(api.loadError.value)
  assert.deepEqual(calls, ["all", "pending", "pending", "pending"])
})

test("09 已处理的网络异常保留诊断，程序错误仍上报且不输出原始响应", t => {
  const warn = t.mock.method(console, "warn", () => {})
  const error = t.mock.method(console, "error", () => {})
  for (const failure of [{code:50300}, {errMsg:"request:fail timeout"}, new TypeError("private")]) {
    taskRecord.reportTaskRequestFailure("list", failure)
  }
  assert.equal(warn.mock.callCount(), 2)
  assert.equal(error.mock.callCount(), 1)
  assert.doesNotMatch(JSON.stringify(error.mock.calls[0].arguments), /private/)
})

test("09 页头从 class/list 恢复班级名与真实家长数", async (t) => {
  const { api, classListCalls, load } = createIndexHarness(t, {
    classInfo: { id: 7, name: "小一班" },
    classList: [{ class_id: 7, class_name: "小一班", parent_count: 28 }]
  })
  load()
  await flush()
  assert.equal(classListCalls.length, 1)
  assert.equal(api.classSubtitle.value, "小一班 · 28 位家长")
})

test("09 家长数缺失或 null 时只显示中性班级名", async (t) => {
  for (const parentCount of [undefined, null]) {
    const { api, load } = createIndexHarness(t, {
      classInfo: { id: 7, name: "小一班" },
      classList: [{ class_id: 7, class_name: "小一班", parent_count: parentCount }]
    })
    load()
    await flush()
    assert.equal(api.classSubtitle.value, "小一班")
  }
})

test("09 已收齐只用于字段齐全的进行中、无待回应且无未提交", (t) => {
  const { api } = createIndexHarness(t, { classInfo: {}, classList: [] })
  api.today.value = "2026-12-10"
  assert.equal(api.responseStateText(activeTask), "已收齐")
  assert.equal(api.responseStateText({ ...activeTask, unsubmitted_count: 2, unsubmitted_only: 2 }), "未提交 2")
  assert.equal(api.responseStateText({ ...activeTask, pending_responses: 1 }), "待回应 1")
})

test("09 未提交必须按真实字段拆分未提交与未绑定", (t) => {
  const { api } = createIndexHarness(t, { classInfo: {}, classList: [] })
  api.today.value = "2026-12-10"
  const task = {
    ...activeTask,
    pending_responses: 0,
    unsubmitted_count: 11,
    unsubmitted_only: 8,
    unbound_count: 3
  }
  assert.equal(api.responseStateText(task), "未提交 8")
  assert.equal(api.missingLabel(task), "未提交 8 · 未绑定 3")
})

test("09 待回应或未提交字段缺失、null、拆分冲突时显示暂不可用", (t) => {
  const { api } = createIndexHarness(t, { classInfo: {}, classList: [] })
  api.today.value = "2026-12-10"
  for (const patch of [
    { pending_responses: undefined },
    { pending_responses: null },
    { unsubmitted_count: undefined },
    { unsubmitted_count: null },
    { unsubmitted_only: null },
    { unbound_count: undefined },
    { unsubmitted_count: 11, unsubmitted_only: 8, unbound_count: 2 }
  ]) {
    const task = { ...activeTask, ...patch }
    assert.equal(api.responseStateText(task), "暂不可用")
    assert.equal(api.missingLabel(task), "统计暂不可用")
  }
})

test("09 已完成与无人参与使用含转班历史的 participant_count", (t) => {
  const { api } = createIndexHarness(t, { classInfo: {}, classList: [] })
  api.today.value = "2026-12-10"
  const transferredOnly = {
    ...activeTask,
    status: 0,
    participant_count: 1,
    current_participant_count: 0,
    transferred_count: 1,
    pending_responses: 0,
    unsubmitted_count: 0,
    unsubmitted_only: 0,
    unbound_count: 0
  }
  assert.equal(api.statusText(transferredOnly), "已完成")
  assert.equal(api.responseStateText(transferredOnly), "已完成")
  assert.equal(api.participantCount(transferredOnly), 0)
  assert.equal(api.transferLabel(transferredOnly), "另 1 位已转班")
  assert.equal(api.statusText({ ...transferredOnly, participant_count: 0, transferred_count: 0 }), "已结束")
  assert.equal(api.responseStateText({ ...transferredOnly, participant_count: 0, transferred_count: 0 }), "无人参与")
})

test("09 已结束保留未提交总数并单独暴露未绑定人数", (t) => {
  const { api } = createIndexHarness(t, { classInfo: {}, classList: [] })
  api.today.value = "2026-12-10"
  const ended = {
    ...activeTask,
    status: 0,
    participant_count: 17,
    unsubmitted_count: 3,
    unsubmitted_only: 1,
    unbound_count: 2
  }
  assert.equal(api.responseStateText(ended), "已完成 · 未提交 1")
  assert.equal(api.missingLabel(ended), "未提交 1 · 未绑定 2")
})

test("09 未绑定人数不混进进度区，全部未绑定时卡脚只显示未绑定", (t) => {
  const { api } = createIndexHarness(t, { classInfo: {}, classList: [] })
  api.today.value = "2026-12-10"
  const task = { ...activeTask, unsubmitted_count: 3, unsubmitted_only: 0, unbound_count: 3 }
  assert.equal(api.responseStateText(task), "已收齐")
  assert.equal(api.missingLabel(task), "未绑定 3")
})

test("09 v1 不注册下拉刷新，pages.json 也不启用", (t) => {
  const { pullDownRegistered } = createIndexHarness(t, { classInfo: {}, classList: [] })
  assert.equal(pullDownRegistered(), false)
  const pages = JSON.parse(readFileSync(join(HERE, "../src/pages.json"), "utf8"))
  const index = pages.pages.find((page) => page.path === "pages/tasks/index")
  assert.notEqual(index.style?.enablePullDownRefresh, true)
})

test("09 汇总与筛选统计缺失或 null 时不静默显示 0", async (t) => {
  const { api, load } = createIndexHarness(t, {
    classInfo: {},
    classList: [],
    tasksResponse: { data: { list: [activeTask], stats: { all: null, pending_responses: null }, business_date: "2026-12-10" } }
  })
  load()
  await flush()
  assert.equal(api.counts.value.all, null)
  assert.equal(api.summaryPending.value, null)
})

test("09 任务卡与新建入口使用真实生产导航 URL", (t) => {
  const { api, navigation } = createIndexHarness(t, { classInfo: {}, classList: [] })
  api.goDetail(301)
  api.goCreate()
  assert.deepEqual(navigation, [
    { method: "navigateTo", url: "/pages/tasks/detail?from=09&id=301" },
    { method: "navigateTo", url: "/pages/tasks/create?from=09" }
  ])
})
