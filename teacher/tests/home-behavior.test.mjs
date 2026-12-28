import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import * as vue from "vue"
import { compileScript, compileTemplate, parse } from "@vue/compiler-sfc"
import { renderToString } from "@vue/server-renderer"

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
import { canWriteModuleAccess, entitlementModuleCodes, hasModuleAccess, nextModuleBoundaryDelay } from "../src/utils/entitlement-cache.mjs"
import { expiryHintText } from "../src/utils/expiry-hint.mjs"
import * as time from "../src/utils/time.js"

const { computed, ref } = vue
const NOW = Date.parse("2026-12-10T12:00:00Z")
const HOME_FILE = new URL("../src/pages/index/index.vue", import.meta.url)
const homeFilename = fileURLToPath(HOME_FILE)
const { descriptor: homeDescriptor } = parse(readFileSync(HOME_FILE, "utf8"), { filename: homeFilename })
const compiledHomeScript = compileScript(homeDescriptor, { id: "teacher-home-behavior-test" })
const compiledHomeTemplate = compileTemplate({
  source: homeDescriptor.template.content,
  filename: homeFilename,
  id: "teacher-home-behavior-test",
  compilerOptions: { bindingMetadata: compiledHomeScript.bindings }
}).code
const homeTemplateBindings = Object.fromEntries(
  Object.entries(vue).filter(([key]) => /^[A-Za-z_$][\w$]*$/.test(key))
)
const homeTemplateImport = compiledHomeTemplate.match(/^import\s*\{([^}]*)\}\s*from\s*["']vue["']/m)
for (const specifier of homeTemplateImport?.[1].split(",") || []) {
  const [imported, local] = specifier.trim().split(/\s+as\s+/)
  if (imported) homeTemplateBindings[local || imported] = vue[imported]
}
const homeTemplateSource = compiledHomeTemplate
  .replace(/^import\s+[\s\S]*?\s+from\s+["']vue["'];?\s*$/gm, "")
  .replace("export function render", "return function render")
const homeRender = new Function(...Object.keys(homeTemplateBindings), homeTemplateSource)(...Object.values(homeTemplateBindings))

function renderHome(api) {
  const app = vue.createSSRApp({ setup() { return api }, render: homeRender })
  app.config.warnHandler = () => {}
  return renderToString(app)
}

function findVNode(node, predicate) {
  if (!node) return null
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findVNode(child, predicate)
      if (found) return found
    }
    return null
  }
  if (predicate(node)) return node
  const children = node.children && !Array.isArray(node.children) && typeof node.children === "object"
    ? Object.values(node.children).map(slot => typeof slot === "function" ? slot() : slot)
    : node.children
  return findVNode(children, predicate)
}

async function renderHomeVNode(api) {
  let root
  const app = vue.createSSRApp({
    setup() { return api },
    render(...args) {
      root = homeRender(...args)
      return root
    }
  })
  app.config.warnHandler = () => {}
  await renderToString(app)
  return root
}

async function clickHomeButton(api, className) {
  const vnode = await renderHomeVNode(api)
  const button = findVNode(vnode, node => node.type === "button" && String(node.props?.class || "").split(/\s+/).includes(className))
  assert.ok(button, `${className} 按钮必须渲染`)
  assert.equal(typeof button.props.onClick, "function", `${className} 按钮必须保留真实点击处理器`)
  await button.props.onClick()
}

const overviewData = {
  date: "2026-12-10",
  teacher_name: "林老师",
  class_info: { name: "向日葵班", title_label: "配班老师" },
  attendance: { present: 18, leave: 2 },
  unread_notices: 1
}

function entitlementData(growthState, { expiresAt = null, graceUntil = null } = {}) {
  return {
    modules: ["base", "growth"],
    expires_at: expiresAt,
    module_states: {
      base: { state: "active", expires_at: null, grace_until: null },
      growth: { state: growthState, expires_at: expiresAt, grace_until: graceUntil }
    }
  }
}

function createBoundaryClock(data, initialNow) {
  const readData = typeof data === "function" ? data : () => data
  const source = readFileSync(new URL("../src/utils/entitlements.js", import.meta.url), "utf8")
  const start = source.indexOf("export function watchModuleBoundary")
  const end = source.indexOf("\nexport function entitlementExpiresAt", start)
  assert.ok(start >= 0 && end > start)
  const watcherSource = source.slice(start, end).replace("export function", "function")
  const maxDelaySource = source.match(/const MAX_TIMER_DELAY_MS = ([^\n]+)/)?.[1]
  assert.ok(maxDelaySource)
  const maxTimerDelay = new Function(`return (${maxDelaySource})`)()
  let now = initialNow
  let nextTimerId = 1
  const timers = new Map()
  const setTimeoutStub = (callback, delay) => {
    const id = nextTimerId++
    timers.set(id, { callback, dueAt: now + delay })
    return id
  }
  const clearTimeoutStub = id => timers.delete(id)
  const factory = new Function(
    "readCache",
    "nextModuleBoundaryDelay",
    "setTimeout",
    "clearTimeout",
    "MAX_TIMER_DELAY_MS",
    `${watcherSource}\nreturn watchModuleBoundary`
  )
  const watch = factory(
    readData,
    (_data, code) => nextModuleBoundaryDelay(_data, code, now),
    setTimeoutStub,
    clearTimeoutStub,
    maxTimerDelay
  )
  return {
    watch,
    now: () => now,
    nextDelay() {
      const delays = [...timers.values()].map(timer => timer.dueAt - now)
      return delays.length ? Math.min(...delays) : null
    },
    advanceTo(target) {
      assert.ok(target >= now)
      while (true) {
        const next = [...timers.entries()]
          .filter(([, timer]) => timer.dueAt <= target)
          .sort(([, left], [, right]) => left.dueAt - right.dueAt)[0]
        if (!next) break
        const [id, timer] = next
        now = timer.dueAt
        timers.delete(id)
        timer.callback()
      }
      now = target
    },
    pendingTimers: () => timers.size
  }
}

function createHomeHarness({
  data: initialData,
  growthState = "active",
  growthExpiresAt = null,
  growthGraceUntil = null,
  growthLogs = [],
  growthError = "",
  todos = [],
  updateAction,
  clipboard = options => options.success(),
  now = () => NOW,
  onEntitlementsLoaded,
  watchModuleBoundary = () => ({ restart() {}, stop() {} })
} = {}) {
  const hooks = {}
  const calls = { growth: 0, overview: 0, todos: 0, update: [], entitlements: [] }
  const toasts = []
  const warnings = []
  const navigations = []
  let data = initialData === undefined ? entitlementData(growthState, { expiresAt: growthExpiresAt, graceUntil: growthGraceUntil }) : initialData

  const imports = {
    vue: { computed, ref },
    "@dcloudio/uni-app": {
      onLoad: fn => { hooks.onLoad = fn },
      onShow: fn => { hooks.onShow = fn },
      onUnload: fn => { hooks.onUnload = fn },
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
    "@/utils/dedicatedBrand.mjs": { school:null },
    "@/utils/entitlements": {
      canWriteModule: code => canWriteModuleAccess(data, code, now()),
      entitlementExpiresAt: () => data.expires_at,
      entitlementModuleCodes: () => entitlementModuleCodes(data),
      expiryHintText: expiresAt => expiryHintText(expiresAt, now(), "请提醒园所管理员续费", data),
      hasModule: code => hasModuleAccess(data, code, now()),
      loadEntitlements: async force => {
        calls.entitlements.push(force)
        if (onEntitlementsLoaded) data = onEntitlementsLoaded(force) ?? data
        return data
      },
      watchModuleBoundary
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
    "@/components/BottomNav.vue": {
      default: { render() { return vue.h("nav") } }
    },
    "@/components/PageShell.vue": {
      default: { render() { return vue.h("main", this.$slots.default?.()) } }
    }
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
  return {
    state,
    hooks,
    calls,
    toasts,
    warnings,
    navigations,
    data,
    setData(next) { data = next },
    render: () => renderHome(state)
  }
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

test("工作台快捷入口渲染图标字形，不显示 HTML 实体文本", async () => {
  const harness = createHomeHarness()
  harness.hooks.onLoad({})
  await harness.hooks.onShow()
  const html = await harness.render()
  assert.match(html, /quick-icon[^>]*>[\uE000-\uF8FF]<\/text>/)
  assert.doesNotMatch(html, /&amp;#x[0-9a-f]+;/i)
})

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

test("TC-NEW-ENT-0029 工作台跨 expiry/grace 边界即时降级，真实按钮点击强制刷新后续费恢复", async () => {
  const expiresAt = NOW + 60_000
  const graceUntil = NOW + 120_000
  const data = entitlementData("active", {
    expiresAt: new Date(expiresAt).toISOString(),
    graceUntil: new Date(graceUntil).toISOString()
  })
  const clock = createBoundaryClock(data, NOW)
  const harness = createHomeHarness({
    data,
    growthExpiresAt: data.expires_at,
    growthGraceUntil: data.module_states.growth.grace_until,
    now: clock.now,
    watchModuleBoundary: clock.watch,
    todos: [leaveTodo(1), growthTodo]
  })
  harness.hooks.onLoad({})
  await harness.hooks.onShow()

  assert.equal(harness.state.growthWritable.value, true)
  assert.deepEqual(harness.state.visibleTodos.value.map(todo => todo.id), [1, "growth-pending"])
  assert.equal(harness.state.pendingCount.value, 2)
  assert.match(harness.state.expiryHint.value, /将于 2026-12-10 到期/)
  const writableHtml = await harness.render()
  assert.match(writableHtml, /<button[^>]*class="fab"[^>]*aria-label="写成长记录"/)
  assert.match(writableHtml, /<button[^>]*class="state-btn"[^>]*>写第一条记录<\/button>/)
  assert.doesNotMatch(writableHtml, /<button[^>]*class="fab"[^>]*\sdisabled(?=[\s>])/)
  assert.doesNotMatch(writableHtml, /<button[^>]*class="state-btn"[^>]*\sdisabled(?=[\s>])/)

  clock.advanceTo(expiresAt)
  assert.equal(harness.state.growthWritable.value, true)
  assert.deepEqual(harness.state.visibleTodos.value.map(todo => todo.id), [1, "growth-pending"])
  assert.equal(harness.state.pendingCount.value, 2)
  assert.match(harness.state.expiryHint.value, /已到期/)

  clock.advanceTo(graceUntil)
  assert.equal(harness.state.growthWritable.value, false)
  assert.deepEqual(harness.state.visibleTodos.value.map(todo => todo.id), [1])
  assert.equal(harness.state.pendingCount.value, 1)
  assert.equal(harness.state.showGrowthLink.value, true)
  assert.equal(harness.state.feedCards.value.length, 0)
  const readOnlyHtml = await harness.render()
  assert.match(readOnlyHtml, /<button(?=[^>]*class="fab(?: [^"]*)?")(?=[^>]*aria-disabled="true")(?=[^>]*is-disabled)(?=[^>]*aria-label="写成长记录")[^>]*>/)
  assert.match(readOnlyHtml, /<button(?=[^>]*class="state-btn(?: [^"]*)?")(?=[^>]*aria-disabled="true")(?=[^>]*is-disabled)[^>]*>写第一条记录<\/button>/)
  assert.doesNotMatch(readOnlyHtml, /<button[^>]*\sdisabled(?=[\s>])/)

  await clickHomeButton(harness.state, "fab")
  assert.equal(harness.calls.entitlements.at(-1), true)
  assert.deepEqual(harness.navigations, [])
  assert.match(harness.toasts.at(-1).title, /暂不可发布/)

  await clickHomeButton(harness.state, "state-btn")
  assert.equal(harness.calls.entitlements.at(-1), true)
  assert.deepEqual(harness.navigations, [])
  assert.match(harness.toasts.at(-1).title, /暂不可发布/)

  const renewedExpiresAt = NOW + 40 * 24 * 60 * 60 * 1000
  data.expires_at = new Date(renewedExpiresAt).toISOString()
  data.module_states.growth = {
    state: "active",
    expires_at: data.expires_at,
    grace_until: new Date(renewedExpiresAt + 15 * 24 * 60 * 60 * 1000).toISOString()
  }
  await clickHomeButton(harness.state, "fab")
  assert.equal(harness.calls.entitlements.at(-1), true)
  assert.equal(harness.state.growthWritable.value, true)
  assert.deepEqual(harness.state.visibleTodos.value.map(todo => todo.id), [1, "growth-pending"])
  assert.equal(harness.state.pendingCount.value, 2)
  assert.deepEqual(harness.navigations, ["/pages/growth/create?from=02"])

  await clickHomeButton(harness.state, "state-btn")
  assert.deepEqual(harness.navigations, ["/pages/growth/create?from=02", "/pages/growth/create?from=02"])

  harness.hooks.onUnload()
  assert.equal(clock.pendingTimers(), 0)
})

test("TC-NEW-ENT-0029 工作台按 growth/album 最近边界即时刷新全局到期横幅", async () => {
  const albumExpiresAt = NOW + 60_000
  const albumGraceUntil = NOW + 120_000
  const growthExpiresAt = NOW + 180_000
  const data = {
    modules: ["base", "growth", "album"],
    expires_at: new Date(albumExpiresAt).toISOString(),
    module_states: {
      base: { state: "active", expires_at: null, grace_until: null },
      growth: {
        state: "active",
        expires_at: new Date(growthExpiresAt).toISOString(),
        grace_until: new Date(growthExpiresAt + 15 * 24 * 60 * 60 * 1000).toISOString()
      },
      album: {
        state: "active",
        expires_at: new Date(albumExpiresAt).toISOString(),
        grace_until: new Date(albumGraceUntil).toISOString()
      }
    }
  }
  const clock = createBoundaryClock(data, NOW)
  const harness = createHomeHarness({
    data,
    now: clock.now,
    watchModuleBoundary: clock.watch
  })
  harness.hooks.onLoad({})
  await harness.hooks.onShow()

  assert.match(harness.state.expiryHint.value, /将于 2026-12-10 到期/)
  assert.equal(harness.state.growthWritable.value, true)

  clock.advanceTo(albumExpiresAt)
  assert.match(harness.state.expiryHint.value, /已到期.*成长记录/, "album 先到期时横幅必须在边界立即更新")
  assert.equal(harness.state.growthWritable.value, true, "album 到期不得提前锁死 growth 写入")

  clock.advanceTo(albumGraceUntil)
  assert.match(harness.state.expiryHint.value, /已到期/)
  assert.equal(harness.state.growthWritable.value, true)

  clock.advanceTo(growthExpiresAt)
  assert.match(harness.state.expiryHint.value, /已到期/)
  assert.equal(harness.state.growthWritable.value, true, "growth 到期后仍处于宽限期")

  harness.hooks.onUnload()
  assert.equal(clock.pendingTimers(), 0)
})

test("TC-NEW-ENT-0029 工作台按 diet 等全部模块的最近边界刷新全局到期横幅", async () => {
  const dietExpiresAt = NOW + 60_000
  const dietGraceUntil = NOW + 120_000
  const growthExpiresAt = NOW + 180_000
  const data = {
    modules: ["base", "growth", "diet"],
    expires_at: new Date(dietExpiresAt).toISOString(),
    module_states: {
      base: { state: "active", expires_at: null, grace_until: null },
      growth: {
        state: "active",
        expires_at: new Date(growthExpiresAt).toISOString(),
        grace_until: new Date(growthExpiresAt + 15 * 24 * 60 * 60 * 1000).toISOString()
      },
      diet: {
        state: "active",
        expires_at: new Date(dietExpiresAt).toISOString(),
        grace_until: new Date(dietGraceUntil).toISOString()
      }
    }
  }
  const clock = createBoundaryClock(data, NOW)
  const harness = createHomeHarness({
    data,
    now: clock.now,
    watchModuleBoundary: clock.watch
  })
  harness.hooks.onLoad({})
  await harness.hooks.onShow()

  assert.match(harness.state.expiryHint.value, /将于 2026-12-10 到期/)
  assert.equal(harness.state.growthWritable.value, true)

  clock.advanceTo(dietExpiresAt)
  assert.match(harness.state.expiryHint.value, /已到期/, "diet 先到期时横幅必须在边界立即更新")
  assert.equal(harness.state.growthWritable.value, true, "diet 到期不得提前锁死 growth 写入")

  clock.advanceTo(dietGraceUntil)
  assert.match(harness.state.expiryHint.value, /已到期/)
  assert.equal(harness.state.growthWritable.value, true)

  harness.hooks.onUnload()
  assert.equal(clock.pendingTimers(), 0)
})

test("TC-NEW-ENT-0029 工作台冷缓存 onShow 加载后按 diet 最近边界重排 timer", async () => {
  const dietExpiresAt = NOW + 60_000
  const growthExpiresAt = NOW + 180_000
  const loadedData = {
    modules: ["base", "growth", "album", "diet"],
    expires_at: new Date(dietExpiresAt).toISOString(),
    module_states: {
      base: { state: "active", expires_at: null, grace_until: null },
      growth: {
        state: "active",
        expires_at: new Date(growthExpiresAt).toISOString(),
        grace_until: new Date(growthExpiresAt + 15 * 24 * 60 * 60 * 1000).toISOString()
      },
      album: {
        state: "active",
        expires_at: new Date(NOW + 120_000).toISOString(),
        grace_until: new Date(NOW + 240_000).toISOString()
      },
      diet: {
        state: "active",
        expires_at: new Date(dietExpiresAt).toISOString(),
        grace_until: new Date(NOW + 120_000).toISOString()
      }
    }
  }
  let currentData = null
  const clock = createBoundaryClock(() => currentData, NOW)
  const harness = createHomeHarness({
    data: null,
    now: clock.now,
    watchModuleBoundary: clock.watch,
    onEntitlementsLoaded: () => {
      currentData = loadedData
      return loadedData
    }
  })

  assert.equal(clock.pendingTimers(), 0, "setup 时冷缓存没有可调度的模块边界")
  harness.hooks.onLoad({})
  await harness.hooks.onShow()

  assert.equal(clock.nextDelay(), 60_000, "onShow 加载授权后必须按新缓存中的 diet 最近边界重排")
  clock.advanceTo(dietExpiresAt)
  assert.match(harness.state.expiryHint.value, /已到期/)
  assert.equal(harness.state.growthWritable.value, true, "diet 到期不得提前锁死 growth 写入")

  harness.hooks.onUnload()
  assert.equal(clock.pendingTimers(), 0)
})

test("TC-NEW-ENT-0029 工作台清缓存后移除旧模块边界 timer", async () => {
  const data = entitlementData("active", {
    expiresAt: new Date(NOW + 60_000).toISOString(),
    graceUntil: new Date(NOW + 120_000).toISOString()
  })
  let currentData = data
  const clock = createBoundaryClock(() => currentData, NOW)
  const harness = createHomeHarness({ data, now: clock.now, watchModuleBoundary: clock.watch })

  harness.hooks.onLoad({})
  await harness.hooks.onShow()
  assert.equal(clock.nextDelay(), 60_000)

  currentData = null
  harness.setData(null)
  await harness.hooks.onShow()
  assert.equal(clock.pendingTimers(), 0, "清缓存后 restart 不得保留旧园所模块边界")

  harness.hooks.onUnload()
})

test("TC-NEW-ENT-0029 工作台切园后按新模块集合重排最近边界", async () => {
  const firstData = {
    modules: ["base", "growth", "album"],
    expires_at: new Date(NOW + 60_000).toISOString(),
    module_states: {
      base: { state: "active", expires_at: null, grace_until: null },
      growth: {
        state: "active",
        expires_at: new Date(NOW + 180_000).toISOString(),
        grace_until: new Date(NOW + 360_000).toISOString()
      },
      album: {
        state: "active",
        expires_at: new Date(NOW + 60_000).toISOString(),
        grace_until: new Date(NOW + 120_000).toISOString()
      }
    }
  }
  const dietExpiresAt = NOW + 30_000
  const secondData = {
    modules: ["base", "growth", "album", "diet"],
    expires_at: new Date(dietExpiresAt).toISOString(),
    module_states: {
      ...firstData.module_states,
      diet: {
        state: "active",
        expires_at: new Date(dietExpiresAt).toISOString(),
        grace_until: new Date(NOW + 90_000).toISOString()
      }
    }
  }
  let currentData = firstData
  const clock = createBoundaryClock(() => currentData, NOW)
  const harness = createHomeHarness({ data: firstData, now: clock.now, watchModuleBoundary: clock.watch })

  harness.hooks.onLoad({})
  await harness.hooks.onShow()
  assert.equal(clock.nextDelay(), 60_000)

  currentData = secondData
  harness.setData(secondData)
  await harness.hooks.onShow()
  assert.equal(clock.nextDelay(), 30_000, "切园后新增 diet 必须参与最近边界计算")

  clock.advanceTo(dietExpiresAt)
  assert.match(harness.state.expiryHint.value, /已到期/)
  assert.equal(harness.state.growthWritable.value, true)

  harness.hooks.onUnload()
  assert.equal(clock.pendingTimers(), 0)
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
