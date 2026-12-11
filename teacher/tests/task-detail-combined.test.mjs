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
const DETAIL_FILE = join(HERE, "../src/pages/tasks/detail.vue")
const { descriptor } = parse(readFileSync(DETAIL_FILE, "utf8"), { filename: DETAIL_FILE })
const compiledScript = compileScript(descriptor, { id: "teacher-task-detail-combined-test" })
const compiledDetail = compiledScript.content
  .replace(/^import\s+[\s\S]*?\s+from\s+["'][^"']+["'];?\s*$/gm, "")
  .replace("export default", "return")
const flush = () => new Promise((resolve) => setImmediate(resolve))

function createDetailHarness(t, fetchTeacherTaskDetail) {
  let loadHandler
  const previousUni = globalThis.uni
  globalThis.uni = {
    showToast() {},
    showLoading() {},
    hideLoading() {},
    stopPullDownRefresh() {},
    navigateTo() {},
    navigateBack() {},
    reLaunch() {},
    previewImage() {}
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
    onShareAppMessage() {},
    fetchTeacherTaskDetail,
    fetchTeacherTaskCheckinHistory: async () => ({ data: { list: [], total: 0 } }),
    respondTeacherTask: async () => ({}),
    supplementTeacherResponse: async () => ({}),
    fetchTaskShareCard: async () => ({}),
    fetchTeacherClassInfo: async () => ({ data: { name: "测试班" } }),
    formatClock: time.formatClock,
    formatCommentTime: time.formatCommentTime,
    formatDateLabel: time.formatDateLabel,
    formatRecordTime: time.formatRecordTime,
    shanghaiTodayKey: time.shanghaiTodayKey,
    freqLabel: tasks.freqLabel,
    legacyStickerGlyph: tasks.stickerGlyph,
    ...taskRecord,
    saveTaskShareCard: async () => ({}),
    PageShell: { render() { return null } }
  }
  const component = new Function(...Object.keys(bindings), compiledDetail)(...Object.values(bindings))
  const api = component.setup({}, { expose() {} })
  return { api, load: (options) => loadHandler(options) }
}

test("老师详情不把存量 star 或未知贴纸渲染成星星", async (t) => {
  const { api } = createDetailHarness(t, async () => ({ data: {} }))
  assert.equal(api.stickerGlyph("star"), "•")
  assert.equal(api.stickerGlyph("future-sticker"), "•")
  assert.equal(api.stickerGlyph("heart"), "")
  assert.equal(api.stickerGlyph("flower"), "")
})

test("老师详情只发一次 combined 请求并同时落任务统计与队列", async (t) => {
  const calls = []
  const { api, load } = createDetailHarness(t, async (id, params, options) => {
    calls.push({ id, params, options })
    return {
      data: {
        task: {
          id: 7,
          title: " combined 任务 ",
          recognition_ritual: "sticker",
          allow_public: false,
          star_scope: "task",
          star_goal: 0,
          business_date: "2026-12-05",
          frequency: "daily",
          start_date: "2026-12-01",
          end_date: "2026-12-10",
          target_student_id: 0,
          requirements: []
        },
        stats: { current_participant_count: 1, total_students: 2, pending_count: 1, responded_count: 0, unsubmitted_count: 1 },
        checkins: { list: [{ id: 70, student_id: 9, response_id: 0, withdrawn_at: null }], total: 1 }
      }
    }
  })
  load({ id: "7", from: "09" })
  await flush()
  assert.equal(calls.length, 1)
  assert.deepEqual(calls[0], { id: 7, params: {}, options: { silent: true } })
  assert.equal(api.task.value.title, " combined 任务 ")
  assert.equal(api.stats.value.pending_count, 1)
  assert.equal(api.allRows.value.length, 1)
  assert.equal(api.hasLoaded.value, true)
})
