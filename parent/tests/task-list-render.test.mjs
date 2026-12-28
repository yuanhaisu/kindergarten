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
const NEXT_DAY = "2026-12-05"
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

function createListHarness(t, { fetchTasks, initialSid = 7, withStudentScope }) {
  let currentSid = initialSid
  let loadHandler
  let reachBottomHandler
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
  const DnaPage = {
    render() {
      return vue.h("main", [this.$slots.default?.(), this.$slots.bottom?.()])
    }
  }
  const DnaCard = {
    props: ["padded", "variant", "customClass"],
    render() {
      return vue.h("section", { class: this.customClass }, this.$slots.default?.())
    }
  }
  const DnaButton = {
    props: ["type", "size", "block", "disabled", "pill"],
    emits: ["click"],
    render() {
      return vue.h("button", { disabled: this.disabled }, this.$slots.default?.())
    }
  }
  const DnaStateBlock = {
    props: ["state", "title", "description", "actionText", "actionSize"],
    emits: ["action"],
    render() {
      return vue.h("div", { class: `dna-state is-${this.state}` }, [
        vue.h("p", this.title),
        this.description ? vue.h("p", this.description) : null,
        this.actionText ? vue.h("button", this.actionText) : null
      ])
    }
  }
  const bindings = {
    ...vueBindings,
    onLoad(handler) { loadHandler = handler },
    onShow() {},
    onHide() {},
    onUnload() {},
    getToken: () => "test-session",
    taskSelectionKey: () => String(currentSid),
    onPullDownRefresh() {},
    onReachBottom(handler) { reachBottomHandler = handler },
    ensureLogin: async () => {},
    fetchParentHomeOverview: async (studentId) => ({
      data: {
        date: TODAY,
        current_student: { id: studentId, name: "朵朵", class_name: "小二班" }
      }
    }),
    fetchTasks,
    withStudentScope: withStudentScope || (async (fetcher) => ({ sid: currentSid, key: String(currentSid), result: await fetcher(currentSid) })),
    getCurrentStudentId: () => currentSid,
    formatClock: time.formatClock,
    formatDateLabel: time.formatDateLabel,
    shiftDateKey: time.shiftDateKey,
    frequencyLabel: tasks.frequencyLabel,
    ...taskRecord,
    DnaPage,
    DnaCard,
    DnaButton,
    DnaStateBlock,
    PageShell
  }
  const component = new Function(...Object.keys(bindings), compiledIndex)(...Object.values(bindings))
  const api = component.setup({}, { expose() {} })
  const renderTemplate = new Function(...Object.keys(templateBindings), compiledTemplate)(...Object.values(templateBindings))
  const render = async () => {
    const app = vue.createSSRApp({ setup() { return api }, render: renderTemplate })
    return renderToString(app)
  }
  return { api, load: () => loadHandler(), reachBottom: () => reachBottomHandler(), render, setSid(value) { currentSid = Number(value) || 0 } }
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

test("截止后重交任务行按最近版本时间显示已补交", async (t) => {
  t.mock.method(console, "warn", () => {})
  const { load, render } = createListHarness(t, {
    fetchTasks: async () => ({
      data: {
        business_date: TODAY,
        list: [{
          ...activeTask,
          frequency: "once",
          end_date: "2026-12-03",
          allow_late_submission: true,
          submitted_current_period: true,
          current_checkin: {
            id: 21,
            date: "2026-12-02",
            created_at: "2026-12-02T01:00:00Z",
            updated_at: "2026-12-04T03:00:00+08:00",
            version: 3,
            withdrawn: false
          }
        }]
      }
    })
  })
  await load()
  const html = await render()
  assert.match(html, /已补交·等老师看到/)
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

test("未绑定孩子渲染真实空态卡片与绑定入口，不伪装成整页加载错误", async (t) => {
  t.mock.method(console, "warn", () => {})
  let taskRequests = 0
  const { load, render } = createListHarness(t, {
    fetchTasks: async () => {
      taskRequests += 1
      return { data: { list: [] } }
    },
    withStudentScope: async () => null
  })

  await load()
  const html = await render()
  assert.match(html, /未绑定孩子/)
  assert.match(html, /还未绑定孩子/)
  assert.match(html, /未绑定/)
  assert.match(html, /绑定孩子后即可查看本班任务、老师和截止时间，并提交记录。/)
  assert.match(html, /绑定孩子/)
  assert.doesNotMatch(html, /任务加载失败|网络开了小差|task-row|skeleton-card/)
  assert.equal(taskRequests, 0)
})

test("切换当前孩子后重取任务，旧孩子任务与未读不串入新列表", async (t) => {
  t.mock.method(console, "warn", () => {})
  const requests = []
  const { api, load, render, setSid } = createListHarness(t, {
    fetchTasks: async (params) => {
      requests.push(params.student_id)
      return {
        data: {
          business_date: TODAY,
          list: [{
            ...activeTask,
            id: params.student_id === 7 ? 11 : 21,
            title: params.student_id === 7 ? "乐乐的任务" : "朵朵的任务",
            has_unread_response: params.student_id === 7
          }]
        }
      }
    }
  })

  await load()
  setSid(8)
  await api.loadData({ keepView: true })
  const html = await render()

  assert.match(html, /朵朵 · 小二班/)
  assert.match(html, /朵朵的任务/)
  assert.doesNotMatch(html, /乐乐的任务|1 条新回应/)
  assert.deepEqual(requests, [7, 8])
})

test("已撤回任务行不显示与撤回矛盾的已提交元信息", async (t) => {
  t.mock.method(console, "warn", () => {})
  const { load, render } = createListHarness(t, {
    fetchTasks: async () => ({
      data: {
        business_date: TODAY,
        list: [{
          ...activeTask,
          submitted_current_period: false,
          current_checkin: {
            id: 21,
            date: TODAY,
            created_at: "2026-12-04T01:00:00Z",
            updated_at: "2026-12-04T02:00:00Z",
            version: 2,
            withdrawn: true
          }
        }]
      }
    })
  })
  await load()
  const html = await render()
  assert.match(html, /已撤回/)
  assert.doesNotMatch(html, /已提交|已修改/)
  assert.equal((html.match(/>已撤回</g) || []).length, 1)
})

test("列表只按本期真实事件标记修改和重交，缺少事件时不猜测", async (t) => {
  t.mock.method(console, "warn", () => {})
  for (const [event, expected] of [["modified", "已修改"], ["resubmitted", "已重新提交"], [undefined, ""]]) {
    const { load, render } = createListHarness(t, {
      fetchTasks: async () => ({ data: { business_date: TODAY, list: [{
        ...activeTask, submitted_current_period: true, current_period_event: event,
        current_checkin: { id: 21, date: TODAY, version: 3 }
      }] } })
    })
    await load()
    assert.deepEqual((await render()).match(/已修改|已重新提交/g) || [], expected ? [expected] : [])
  }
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

test("超过 50 条记录型任务触底追加第二页，旧任务仍可达且结束态不重复请求", async (t) => {
  t.mock.method(console, "warn", () => {})
  const requests = []
  const firstPage = Array.from({ length: 50 }, (_, index) => ({
    ...activeTask,
    id: 100 + index,
    title: `分页任务 ${index + 1}`
  }))
  const secondPage = [
    { ...endedTask, id: 201, title: "旧任务一" },
    { ...endedTask, id: 202, title: "旧任务二" }
  ]
  const { load, reachBottom, render } = createListHarness(t, {
    fetchTasks: async (params) => {
      requests.push(params)
      return {
        data: {
          business_date: TODAY,
          total: 52,
          list: params.page === 1 ? firstPage : secondPage
        }
      }
    }
  })

  await load()
  const firstHtml = await render()
  assert.equal((firstHtml.match(/class="task-row"/g) || []).length, 50)
  assert.match(firstHtml, /分页任务 1/)
  assert.doesNotMatch(firstHtml, /旧任务一/)
  assert.match(firstHtml, /加载更多/)

  await reachBottom()
  assert.equal(requests.length, 2)
  const secondHtml = await render()
  assert.equal((secondHtml.match(/class="task-row/g) || []).length, 52)
  assert.match(secondHtml, /分页任务 1/)
  assert.match(secondHtml, /旧任务一/)
  assert.match(secondHtml, /旧任务二/)
  assert.match(secondHtml, /没有更多了/)
  assert.deepEqual(requests.map(({ page, page_size, scope, record_only }) => ({ page, page_size, scope, record_only })), [
    { page: 1, page_size: 50, scope: "all", record_only: true },
    { page: 2, page_size: 50, scope: "all", record_only: true }
  ])

  await reachBottom()
  assert.equal(requests.length, 2)
})

test("第二页失败保留第一页并可重试同一页，不跳页", async (t) => {
  t.mock.method(console, "warn", () => {})
  const requests = []
  const firstPage = Array.from({ length: 50 }, (_, index) => ({
    ...activeTask,
    id: 300 + index,
    title: `重试任务 ${index + 1}`
  }))
  let page2Attempts = 0
  const { load, reachBottom, render } = createListHarness(t, {
    fetchTasks: async (params) => {
      requests.push(params)
      if (params.page === 1) return { data: { business_date: TODAY, total: 51, list: firstPage } }
      page2Attempts += 1
      if (page2Attempts === 1) throw new Error("network")
      return { data: { business_date: TODAY, total: 51, list: [{ ...endedTask, id: 401, title: "重试后的旧任务" }] } }
    }
  })

  await load()
  await reachBottom()
  const failedHtml = await render()
  assert.match(failedHtml, /重试任务 1/)
  assert.match(failedHtml, /加载更多失败，点击重试/)
  assert.doesNotMatch(failedHtml, /重试后的旧任务/)

  await reachBottom()
  const recoveredHtml = await render()
  assert.match(recoveredHtml, /重试任务 1/)
  assert.match(recoveredHtml, /重试后的旧任务/)
  assert.match(recoveredHtml, /没有更多了/)
  assert.deepEqual(requests.map(({ page }) => page), [1, 2, 2])
})

test("加载更多进行中重复触底只发起一次第二页请求", async (t) => {
  t.mock.method(console, "warn", () => {})
  const requests = []
  const pending = deferred()
  const firstPage = Array.from({ length: 50 }, (_, index) => ({
    ...activeTask,
    id: 500 + index,
    title: `防重任务 ${index + 1}`
  }))
  const { load, reachBottom } = createListHarness(t, {
    fetchTasks: async (params) => {
      requests.push(params)
      if (params.page === 1) return { data: { business_date: TODAY, total: 51, list: firstPage } }
      return pending.promise
    }
  })

  await load()
  const loading = reachBottom()
  await reachBottom()
  await flush()
  assert.deepEqual(requests.map(({ page }) => page), [1, 2])

  pending.resolve({ data: { business_date: TODAY, total: 51, list: [{ ...endedTask, id: 601, title: "防重后的旧任务" }] } })
  await loading
  assert.deepEqual(requests.map(({ page }) => page), [1, 2])
})

test("第二页空页立即结束，不继续重复请求", async (t) => {
  t.mock.method(console, "warn", () => {})
  const requests = []
  const firstPage = Array.from({ length: 50 }, (_, index) => ({
    ...activeTask,
    id: 700 + index,
    title: `空页任务 ${index + 1}`
  }))
  const { load, reachBottom, render } = createListHarness(t, {
    fetchTasks: async (params) => {
      requests.push(params)
      return {
        data: {
          business_date: TODAY,
          total: 150,
          list: params.page === 1 ? firstPage : []
        }
      }
    }
  })

  await load()
  await reachBottom()
  const html = await render()
  assert.match(html, /空页任务 1/)
  assert.match(html, /没有更多了/)
  assert.doesNotMatch(html, /加载更多/)

  await reachBottom()
  assert.deepEqual(requests.map(({ page }) => page), [1, 2])
})

test("任务列表使用 DNA B 组件与空态，不保留旧 PageShell 卡片", async (t) => {
  t.mock.method(console, "warn", () => {})
  const source = readFileSync(INDEX_FILE, "utf8")
  assert.match(source, /import DnaPage from "@\/dna\/DnaPage\.vue"/)
  assert.match(source, /import DnaCard from "@\/dna\/DnaCard\.vue"/)
  assert.match(source, /import DnaStateBlock from "@\/dna\/DnaStateBlock\.vue"/)
  assert.match(source, /<DnaPage\b/)
  assert.match(source, /<DnaCard\b/)
  assert.match(source, /<DnaStateBlock\b/)
  assert.doesNotMatch(source, /PageShell/)
  assert.doesNotMatch(source, /box-shadow\s*:|rgba?\(|#(?:ece6d7|173220|ffffff)\b/i)
  assert.match(source, /\.task-status\s*\{[^}]*border-radius:\s*\$border-radius-md/)
  assert.match(source, /\.status--todo\s*\{[^}]*background:\s*\$color-identity-dna-orange-soft/)
  assert.match(source, /\.status--wait\s*\{[^}]*background:\s*\$color-identity-dna-orange-soft/)
  assert.match(source, /\.status--reply\s*\{[^}]*background:\s*\$color-identity-dna-sage-pale/)
  assert.match(source, /\.status--withdrawn\s*\{[^}]*background:\s*\$color-identity-dna-bone-cool/)
  assert.doesNotMatch(source, /\.status--todo,\s*\.status--wait\s*\{[^}]*sage-pale/)

  const { load, render } = createListHarness(t, {
    fetchTasks: async () => ({ data: { business_date: TODAY, list: [] } })
  })
  await load()
  const html = await render()
  assert.match(html, /class="dna-state is-empty"/)
  assert.match(html, /还没有亲子任务/)
  assert.match(html, /老师发布后，会出现在这里。/)
  assert.doesNotMatch(html, /class="state-card"/)
})

test("加载更多与失败重试的整个 88rpx 动作容器都可点击", () => {
  const source = readFileSync(INDEX_FILE, "utf8")
  const actions = source.match(/class="list-status-action"[^>]*@click="loadMore"/g) || []
  assert.equal(actions.length, 2)
  assert.match(source, /\.list-status-action\s*\{[^}]*min-height:\s*88rpx/)
  assert.match(source, /v-else-if="hasMore && !loadError" class="list-status-action"[^>]*role="button"/)
})

test("触底跨午夜时按新业务日期重取第一页，不混用两个快照", async (t) => {
  t.mock.method(console, "warn", () => {})
  const requests = []
  let firstPageCalls = 0
  const firstPage = Array.from({ length: 50 }, (_, index) => ({
    ...activeTask,
    id: 900 + index,
    title: `午夜前任务 ${index + 1}`
  }))
  const { load, reachBottom, render } = createListHarness(t, {
    fetchTasks: async (params) => {
      requests.push(params)
      if (params.page === 2) {
        return {
          data: {
            business_date: NEXT_DAY,
            total: 51,
            list: [{ ...endedTask, id: 1001, title: "跨午夜页任务" }]
          }
        }
      }
      firstPageCalls += 1
      if (firstPageCalls === 1) {
        return { data: { business_date: TODAY, total: 51, list: firstPage } }
      }
      return {
        data: {
          business_date: NEXT_DAY,
          total: 1,
          list: [{ ...endedTask, id: 1002, title: "午夜刷新任务" }]
        }
      }
    }
  })

  await load()
  await reachBottom()
  const html = await render()
  assert.match(html, /午夜刷新任务/)
  assert.doesNotMatch(html, /跨午夜页任务|午夜前任务/)
  assert.deepEqual(requests.map(({ page }) => page), [1, 2, 1])
})
