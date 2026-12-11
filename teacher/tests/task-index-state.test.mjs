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
    fetchTeacherClassList: async () => ({ data: classList }),
    formatDateLabel: time.formatDateLabel,
    shanghaiTodayKey: time.shanghaiTodayKey,
    freqLabel: tasks.freqLabel,
    isRecordTask: taskRecord.isRecordTask,
    isTaskActive: taskRecord.isTaskActive,
    PageShell: { render() { return null } }
  }
  const component = new Function(...Object.keys(bindings), compiledIndex)(...Object.values(bindings))
  const api = component.setup({}, { expose() {} })
  return { api, load: (options) => loadHandler(options) }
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

test("09 家长数不可用时只显示中性班级名", async (t) => {
  const { api, load } = createIndexHarness(t, {
    classInfo: { id: 7, name: "小一班" },
    classList: [{ class_id: 7, class_name: "小一班", parent_count: 28 }]
  })
  load()
  await flush()
  assert.equal(api.classSubtitle.value, "小一班")
})

test("09 不读取不存在的 class/info.parent_count", () => {
  const source = readFileSync(INDEX_FILE, "utf8")
  assert.doesNotMatch(source, /classInfo\.value\?\.parent_count/)
  assert.doesNotMatch(source, /fetchTeacherClassList/)
  assert.match(source, /const classSubtitle = computed\(\(\) => className\.value\)/)
})

test("09 已收齐只用于进行中、无待回应且无未提交", (t) => {
  const { api } = createIndexHarness(t, { classInfo: {}, classList: [] })
  api.today.value = "2026-12-10"
  assert.equal(api.responseStateText(activeTask), "已收齐")
  assert.equal(api.responseStateText({ ...activeTask, unsubmitted_count: 2, unsubmitted_only: 2 }), "未提交 2")
  assert.equal(api.responseStateText({ ...activeTask, pending_responses: 1 }), "待回应 1")
})

test("09 已结束保留未提交总数并单独暴露未绑定人数", (t) => {
  const { api } = createIndexHarness(t, { classInfo: {}, classList: [] })
  api.today.value = "2026-12-10"
  const ended = {
    ...activeTask,
    status: 0,
    unsubmitted_count: 3,
    unsubmitted_only: 1,
    unbound_count: 2
  }
  assert.equal(api.responseStateText(ended), "已完成 · 未提交 3")
  assert.equal(api.missingLabel(ended), "其中未绑定 2")
})
