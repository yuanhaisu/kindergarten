import test from "node:test"
import assert from "node:assert/strict"
import { computed, ref } from "vue"

import { loadSfcSetup } from "./helpers/sfc-setup.mjs"
import {
  filterHomeGrowth,
  homeClassLine,
  homeFeedSub,
  homeGrowthCard,
  homeInviteRow,
  homeTodoKey,
  homeTodoSub,
  mergeHomeTodos
} from "../src/utils/teacher-home.mjs"
import { canWriteModuleAccess, hasModuleAccess } from "../src/utils/entitlement-cache.mjs"
import * as time from "../src/utils/time.js"

const NOW = Date.parse("2026-12-10T12:00:00Z")
const overviewData = {
  date: "2026-12-10",
  teacher_name: "林老师",
  class_info: { name: "向日葵班", title_label: "配班老师" },
  attendance: { present: 18, leave: 2 },
  unread_notices: 1
}

function entitlementData(growthState) {
  return {
    modules: ["base", "growth"],
    expires_at: null,
    module_states: {
      base: { state: "active", expires_at: null, grace_until: null },
      growth: { state: growthState, expires_at: null, grace_until: null }
    }
  }
}

function createHomeHarness({
  growthState = "active",
  growthLogs = [],
  growthError = "",
  todos = [],
  updateAction,
  clipboard = options => options.success()
} = {}) {
  const hooks = {}
  const calls = { growth: 0, overview: 0, todos: 0, update: [] }
  const toasts = []
  const warnings = []
  const navigations = []
  const data = entitlementData(growthState)

  const imports = {
    vue: { computed, ref },
    "@dcloudio/uni-app": {
      onLoad: fn => { hooks.onLoad = fn },
      onShow: fn => { hooks.onShow = fn },
      onPullDownRefresh: fn => { hooks.onPullDownRefresh = fn },
      onShareAppMessage: fn => { hooks.onShareAppMessage = fn }
    },
    "@/api/teacher-home": {
      fetchTeacherHomeOverview: async () => {
        calls.overview += 1
        return { data: overviewData }
      },
      fetchTeacherTodos: async () => {
        calls.todos += 1
        return { data: { list: todos } }
      },
      updateTeacherTodoAction: async (id, action, remark) => {
        calls.update.push({ id, action, remark })
        return updateAction
          ? updateAction(id, action, remark)
          : { data: { message: "处理成功" } }
      }
    },
    "@/api/teacher-class": {
      fetchTeacherClassStudents: async () => ({ data: { list: [] } })
    },
    "@/api/teacher-growth": {
      fetchTeacherGrowthLogs: async () => {
        calls.growth += 1
        if (growthError) throw new Error(growthError)
        return { data: { list: growthLogs } }
      }
    },
    "@/utils/login": { ensureLogin: async () => {} },
    "@/utils/entitlements": {
      canWriteModule: code => canWriteModuleAccess(data, code, NOW),
      entitlementExpiresAt: () => data.expires_at,
      expiryHintText: () => "",
      hasModule: code => hasModuleAccess(data, code, NOW),
      loadEntitlements: async () => data
    },
    "@/utils/nav": { goTab: path => navigations.push(path) },
    "@/utils/time": time,
    "@/utils/teacher-home.mjs": {
      filterHomeGrowth,
      homeClassLine,
      homeFeedSub,
      homeGrowthCard,
      homeInviteRow,
      homeTodoKey,
      homeTodoSub,
      mergeHomeTodos
    },
    "@/components/BottomNav.vue": { default: {} },
    "@/components/PageShell.vue": { default: {} }
  }

  const uni = {
    showToast: options => toasts.push(options),
    showModal: () => {},
    navigateTo: options => navigations.push(options.url),
    stopPullDownRefresh: () => {},
    setClipboardData: options => clipboard(options)
  }
  const consoleMock = {
    warn: (...args) => warnings.push(args),
    info: () => {},
    error: () => {}
  }
  const loaded = loadSfcSetup(new URL("../src/pages/index/index.vue", import.meta.url), {
    imports,
    uni,
    console: consoleMock
  })
  const state = loaded.setup()
  return { state, hooks, calls, toasts, warnings, navigations }
}

const leaveTodo = (id, title = `请假 ${id}`) => ({
  id,
  type: "leave_approval",
  title,
  reference_id: id,
  actions: ["approve", "reject"]
})
const growthTodo = {
  id: "growth-pending",
  type: "growth_pending",
  title: "今日成长记录待提交",
  reference_id: null,
  actions: ["go_record"]
}

test("growth 未开通时不请求作品流、不展示故障，并过滤写待办", async () => {
  const harness = createHomeHarness({
    growthState: "unpurchased",
    todos: [leaveTodo(1), growthTodo]
  })
  harness.hooks.onLoad({})
  await harness.hooks.onShow()

  assert.equal(harness.calls.growth, 0)
  assert.equal(harness.state.homeLoaded.value, true)
  assert.equal(harness.state.feedError.value, "")
  assert.equal(harness.state.showGrowthLink.value, false)
  assert.deepEqual(harness.state.visibleTodos.value.map(todo => todo.id), [1])
  assert.equal(harness.state.pendingCount.value, 1)
})

test("growth 到期只读仍加载历史作品，但过滤写待办", async () => {
  const harness = createHomeHarness({
    growthState: "expired",
    todos: [leaveTodo(1), growthTodo],
    growthLogs: [{ id: 11, date: "2026-12-10", target_type: 1, content: "今天的作品" }]
  })
  harness.hooks.onLoad({})
  await harness.hooks.onShow()

  assert.equal(harness.calls.growth, 1)
  assert.equal(harness.state.feedLoaded.value, true)
  assert.equal(harness.state.feedCards.value.length, 1)
  assert.equal(harness.state.showGrowthLink.value, true)
  assert.deepEqual(harness.state.visibleTodos.value.map(todo => todo.id), [1])
})

test("成长请求失败不污染首页概览与待办", async () => {
  const harness = createHomeHarness({
    growthError: "作品接口故障",
    todos: [leaveTodo(1)]
  })
  harness.hooks.onLoad({})
  await harness.hooks.onShow()

  assert.equal(harness.state.homeLoaded.value, true)
  assert.equal(harness.state.homeError.value, "")
  assert.equal(harness.state.feedError.value, "作品接口故障")
  assert.deepEqual(harness.state.visibleTodos.value.map(todo => todo.id), [1])
  assert.equal(harness.state.pendingCount.value, 1)
})

test("单条 todo pending 隔离，另一条仍可处理", async () => {
  let resolveFirst
  const first = leaveTodo(1)
  const second = leaveTodo(2)
  const harness = createHomeHarness({
    todos: [first, second],
    updateAction: id => id === 1
      ? new Promise(resolve => { resolveFirst = resolve })
      : Promise.resolve({ data: { message: "第二条已处理" } })
  })
  harness.hooks.onLoad({})
  await harness.hooks.onShow()

  const firstPending = harness.state.handleTodoAction(first, "approve")
  assert.equal(harness.state.isTodoPending(first), true)
  assert.equal(harness.state.isTodoPending(second), false)

  await harness.state.handleTodoAction(second, "approve")
  assert.equal(harness.state.isProcessed(second), true)
  assert.equal(harness.state.isTodoPending(first), true)

  resolveFirst({ data: { message: "第一条已处理" } })
  await firstPending
  assert.equal(harness.state.isProcessed(first), true)
  assert.equal(harness.state.isTodoPending(first), false)
})

test("复制学号失败给出明确 toast 与日志", () => {
  const failure = new Error("clipboard denied")
  const harness = createHomeHarness({
    clipboard: options => options.fail(failure)
  })

  harness.state.copyStudentNo({ canCopy: true, studentNo: "2025001" })

  assert.equal(harness.toasts.length, 1)
  assert.match(harness.toasts[0].title, /复制失败/)
  assert.equal(harness.warnings.length, 1)
  assert.match(String(harness.warnings[0][1]), /clipboard denied/)
})

test("remind 缺少真实 reference_id 时不导航、不伪造通知", () => {
  const harness = createHomeHarness()
  harness.state.goNoticeReceipts({ reference_id: null })

  assert.deepEqual(harness.navigations, [])
  assert.equal(harness.toasts.length, 1)
  assert.match(harness.toasts[0].title, /暂无具体通知/)
})

test("remind 使用真实 reference_id 进入未读回执深链", () => {
  const harness = createHomeHarness()
  harness.state.goNoticeReceipts({ reference_id: 201 })

  assert.deepEqual(harness.navigations, ["/pages/notice/index?id=201&tab=unread&from=02"])
})
