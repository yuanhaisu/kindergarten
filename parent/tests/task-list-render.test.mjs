import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { compileScript, compileTemplate, parse } from "@vue/compiler-sfc"
import * as vue from "vue"
import { renderToString } from "@vue/server-renderer"

import * as time from "../src/utils/time.js"
import * as tasks from "../src/utils/tasks.js"
import * as taskRecord from "../src/utils/taskRecord.mjs"

const vueBindings = Object.fromEntries(
  Object.entries(vue).filter(([key]) => /^[A-Za-z_$][\w$]*$/.test(key))
)

const HERE = dirname(fileURLToPath(import.meta.url))
const INDEX_FILE = join(HERE, "../src/pages/tasks/index.vue")
const { descriptor } = parse(readFileSync(INDEX_FILE, "utf8"), { filename: INDEX_FILE })
const compiledScript = compileScript(descriptor, { id: "parent-task-list-render-test" })
const compiledIndex = compiledScript.content
  .replace(/^import\s+[\s\S]*?\s+from\s+["'][^"']+["'];?\s*$/gm, "")
  .replace("export default", "return")
const templateSource = compileTemplate({
  source: descriptor.template.content,
  filename: INDEX_FILE,
  id: "parent-task-list-render-test",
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

const TODAY = "2026-12-04"
const recordTask = {
  recognition_ritual: "sticker",
  allow_public: false,
  star_scope: "task",
  star_goal: 0
}
const activeTask = {
  ...recordTask,
  id: 11,
  title: "今晚一件事",
  status: 1,
  start_date: "2026-12-01",
  end_date: "2026-12-10",
  frequency: "daily",
  creator: { nickname: "王老师" },
  submitted_current_period: false,
  current_checkin: null
}
const endedTask = {
  ...recordTask,
  id: 12,
  title: "上周记录",
  status: 0,
  start_date: "2026-11-01",
  end_date: "2026-11-30",
  frequency: "once",
  creator: { nickname: "李老师" },
  submitted_current_period: true,
  responded: true,
  current_checkin: {
    id: 21,
    date: TODAY,
    created_at: "2026-12-04T01:00:00Z",
    version: 1
  }
}
const legacyTask = {
  ...activeTask,
  id: 13,
  title: "旧版语音任务",
  recognition_ritual: "voice"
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

function createListHarness(t, { fetchTasks }) {
  let loadHandler
  const previousUni = globalThis.uni
  globalThis.uni = {
    navigateTo() {},
    showToast() {},
    stopPullDownRefresh() {}
  }
  t.after(() => {
    if (previousUni === undefined) delete globalThis.uni
    else globalThis.uni = previousUni
  })

  const PageShell = {
    render() {
      return vue.h("main", this.$slots.default?.())
    }
  }
  const bindings = {
    ...vueBindings,
    onLoad(handler) { loadHandler = handler },
    onShow() {},
    onPullDownRefresh() {},
    ensureLogin: async () => {},
    fetchParentHomeOverview: async (studentId) => ({
      data: {
        date: TODAY,
        current_student: { id: studentId, name: "朵朵", class_name: "小二班" }
      }
    }),
    fetchTasks,
    withStudentScope: async (fetcher) => ({ sid: 7, result: await fetcher(7) }),
    getCurrentStudentId: () => 7,
    formatClock: time.formatClock,
    formatDateLabel: time.formatDateLabel,
    shiftDateKey: time.shiftDateKey,
    frequencyLabel: tasks.frequencyLabel,
    ...taskRecord,
    PageShell
  }
  const component = new Function(...Object.keys(bindings), compiledIndex)(...Object.values(bindings))
  const api = component.setup({}, { expose() {} })
  const renderTemplate = new Function(...Object.keys(templateBindings), compiledTemplate)(...Object.values(templateBindings))
  const render = async () => {
    const app = vue.createSSRApp({ setup() { return api }, render: renderTemplate })
    return renderToString(app)
  }
  return { api, load: () => loadHandler(), render }
}

test("任务列表真实 SFC 渲染进行中与已结束分组时不触发 pageerror", async (t) => {
  t.mock.method(console, "warn", () => {})
  const requests = []
  const { load, render } = createListHarness(t, {
    fetchTasks: async (params) => {
      requests.push(params)
      return { data: { business_date: TODAY, list: [activeTask, endedTask, legacyTask] } }
    }
  })

  await load()
  const html = await render()

  assert.match(html, /进行中/)
  assert.match(html, /今晚一件事/)
  assert.match(html, /已结束/)
  assert.match(html, /上周记录/)
  assert.doesNotMatch(html, /旧版语音任务/)
  assert.doesNotMatch(html, /skeleton-card/)
  assert.deepEqual(requests, [{ student_id: 7, page: 1, page_size: 50, scope: "all", record_only: true }])
})

test("空任务列表渲染空态且不触发 pageerror", async (t) => {
  t.mock.method(console, "warn", () => {})
  const { load, render } = createListHarness(t, {
    fetchTasks: async () => ({ data: { business_date: TODAY, list: [] } })
  })

  await load()
  const html = await render()

  assert.match(html, /还没有亲子任务/)
  assert.doesNotMatch(html, /task-section|task-row|skeleton-card/)
})

test("首次加载失败渲染错误态，重试成功后恢复列表", async (t) => {
  t.mock.method(console, "warn", () => {})
  let calls = 0
  const { api, load, render } = createListHarness(t, {
    fetchTasks: async () => {
      calls += 1
      if (calls === 1) throw new Error("network")
      return { data: { business_date: TODAY, list: [activeTask] } }
    }
  })

  await load()
  const failedHtml = await render()
  assert.match(failedHtml, /任务加载失败/)
  assert.match(failedHtml, /重新加载/)
  assert.doesNotMatch(failedHtml, /task-row|skeleton-card/)

  await api.handleRetry()
  const recoveredHtml = await render()
  assert.match(recoveredHtml, /今晚一件事/)
  assert.doesNotMatch(recoveredHtml, /任务加载失败|skeleton-card/)
})

test("已有任务刷新失败渲染行内错误并保留列表", async (t) => {
  t.mock.method(console, "warn", () => {})
  let calls = 0
  const { api, load, render } = createListHarness(t, {
    fetchTasks: async () => {
      calls += 1
      if (calls > 1) throw new Error("network")
      return { data: { business_date: TODAY, list: [activeTask] } }
    }
  })

  await load()
  await api.loadData({ keepView: true })
  const html = await render()

  assert.match(html, /加载失败，点击重试/)
  assert.match(html, /今晚一件事/)
  assert.match(html, /class="inline-error"/)
  assert.match(html, /class="task-row"/)
})

test("满页分页数据从加载骨架进入列表时不触发 pageerror", async (t) => {
  t.mock.method(console, "warn", () => {})
  const pending = deferred()
  const page = Array.from({ length: 50 }, (_, index) => ({
    ...activeTask,
    id: 100 + index,
    title: `分页任务 ${index + 1}`
  }))
  const { load, render } = createListHarness(t, { fetchTasks: () => pending.promise })

  const loading = load()
  await flush()
  const loadingHtml = await render()
  assert.match(loadingHtml, /skeleton-card/)
  assert.doesNotMatch(loadingHtml, /task-row/)

  pending.resolve({ data: { business_date: TODAY, list: page } })
  await loading
  const readyHtml = await render()
  assert.equal((readyHtml.match(/class="task-row"/g) || []).length, 50)
  assert.match(readyHtml, /分页任务 1/)
  assert.match(readyHtml, /分页任务 50/)
  assert.doesNotMatch(readyHtml, /skeleton-card/)
})
