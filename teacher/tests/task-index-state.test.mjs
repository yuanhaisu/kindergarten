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

function createIndexHarness(t, { classInfo, classList }) {
  let loadHandler
  const classListCalls = []
  const previousUni = globalThis.uni
  globalThis.uni = {
    showToast() {},
    stopPullDownRefresh() {},
    navigateTo() {},
    reLaunch() {}
  }
  t.after(() => {
    if (previousUni === undefined) delete globalThis.uni
    else globalThis.uni = previousUni
  })
  const bindings = {
    ...vueBindings,
    onLoad(handler) { loadHandler = handler },
    onShow() {},
    onPullDownRefresh() {},
    fetchTeacherTasks: async () => ({ data: { list: [], stats: {}, business_date: "2026-12-10" } }),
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
  return { api, classListCalls, load: (options) => loadHandler(options) }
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
  assert.equal(api.responseStateText(task), "未提交 11")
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
  assert.equal(api.responseStateText(ended), "已完成 · 未提交 3")
  assert.equal(api.missingLabel(ended), "未提交 1 · 未绑定 2")
})
