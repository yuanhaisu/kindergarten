import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { compileScript, compileStyle, compileTemplate, parse } from "@vue/compiler-sfc"
import * as vue from "vue"
import { renderToString } from "@vue/server-renderer"

import { navigationBarStyle, readWechatNavigationMetrics } from "../src/dna/navigationLayout.js"

import * as time from "../src/utils/time.js"

const vueBindings = Object.fromEntries(
  Object.entries(vue).filter(([key]) => /^[A-Za-z_$][\w$]*$/.test(key))
)
const HERE = dirname(fileURLToPath(import.meta.url))
const PAGE_FILE = join(HERE, "../src/pages/calendar/index.vue")
const TOKENS_FILE = join(HERE, "../../shared-design-tokens/build/scss/tokens-parent.scss")
const TOKENS_SOURCE_FILE = join(HERE, "../../shared-design-tokens/tokens.json")
const DNA_BUTTON_FILE = join(HERE, "../src/dna/DnaButton.vue")
const source = readFileSync(PAGE_FILE, "utf8")
const { descriptor } = parse(source, { filename: PAGE_FILE })
const compiledScript = compileScript(descriptor, { id: "parent-calendar-page-test" })
const compiledPage = compiledScript.content
  .replace(/^import\s+[\s\S]*?\s+from\s+["'][^"']+["'];?\s*$/gm, "")
  .replace("export default", "return")
const templateSource = compileTemplate({
  source: descriptor.template.content,
  filename: PAGE_FILE,
  id: "parent-calendar-page-test",
  compilerOptions: {
    bindingMetadata: compiledScript.bindings,
    isCustomElement: (tag) => ["image", "video", "scroll-view"].includes(tag)
  }
}).code
const templateBindings = { ...vueBindings }
const templateImport = templateSource.match(/^import\s*\{([^}]*)\}\s+from\s+["']vue["']/m)
for (const specifier of templateImport?.[1]?.split(",") || []) {
  const [imported, local] = specifier.trim().split(/\s+as\s+/)
  if (imported) templateBindings[local || imported] = vueBindings[imported]
}
const compiledTemplate = templateSource
  .replace(/^import\s+[\s\S]*?\s+from\s+["'][^"']+["'];?\s*$/gm, "")
  .replace("export function render", "return function render")

const flush = () => new Promise((resolve) => setImmediate(resolve))
const waitFor = async (predicate, message) => {
  for (let i = 0; i < 20; i += 1) {
    if (predicate()) return
    await flush()
  }
  assert.fail(message)
}
const WECHAT_390X844 = {
  getWindowInfo: () => ({ windowWidth: 390, statusBarHeight: 47 }),
  getMenuButtonBoundingClientRect: () => ({ top: 53, bottom: 85, height: 32, left: 291, right: 378 })
}
class FixedDate extends Date {
  constructor(...args) {
    if (args.length === 0) super(2026, 10, 12, 10, 20, 0, 0)
    else super(...args)
  }
  static now() {
    return new Date(2026, 10, 12, 10, 20, 0, 0).getTime()
  }
}

const DnaPage = {
  props: ["bottomSpace", "maxWidth", "flushTop"],
  render() { return vue.h("main", { "data-dna-page": "" }, this.$slots.default?.()) }
}
const DnaCard = {
  props: ["padded", "customClass", "variant"],
  render() { return vue.h("section", { class: this.customClass }, this.$slots.default?.()) }
}
const DnaButton = {
  props: ["type", "size", "block", "disabled", "pill"],
  emits: ["click"],
  render() {
    return vue.h("button", {
      class: ["dna-button", `is-${this.type}`, `is-${this.size}`],
      disabled: this.disabled
    }, this.$slots.default?.())
  }
}
const DnaStateBlock = {
  props: ["state", "title", "description", "actionText", "actionSize"],
  emits: ["action"],
  render() {
    return vue.h("div", { class: `dna-state is-${this.state}` }, [
      vue.h("p", this.title),
      this.description ? vue.h("p", this.description) : null,
      this.actionText ? vue.h("button", { "data-action-size": this.actionSize }, this.actionText) : null
    ])
  }
}

const calendarEvents = [
  {
    id: 1,
    title: "班级生日会",
    description: "一起庆祝十一月生日",
    event_type: "activity",
    event_type_label: "班级活动",
    event_date: "2026-11-12",
    start_time: "15:30",
    end_time: "16:30",
    location: "小一班教室",
    is_all_day: false,
    change_summary: null
  },
  {
    id: 2,
    title: "秋季亲子运动会",
    description: "请家长按时到操场集合",
    event_type: "activity",
    event_type_label: "亲子活动",
    event_date: "2026-11-14",
    start_time: "09:00",
    end_time: "11:30",
    location: "幼儿园操场",
    is_all_day: false,
    change_summary: null,
    notice_id: 201
  },
  {
    id: 3,
    title: "秋季家长会",
    description: "",
    event_type: "meeting",
    event_type_label: "家长会",
    event_date: "2026-11-18",
    start_time: "19:00",
    end_time: "20:00",
    location: "小一班教室",
    is_all_day: false,
    change_summary: null
  },
  {
    id: 4,
    title: "秋日假期",
    description: "",
    event_type: "holiday",
    event_type_label: "假期",
    event_date: "2026-11-06",
    start_time: "",
    end_time: "",
    location: "",
    is_all_day: true,
    change_summary: null
  }
]

function createCalendarHarness(t, overrides = {}) {
  let loadHandler
  let showHandler
  let unloadHandler
  const calls = []
  const toasts = []
  const navigations = []
  const previousUni = globalThis.uni
  globalThis.uni = {
    showToast(options) { toasts.push(options) },
    navigateBack(options) {
      navigations.push(["navigateBack", options])
      options?.fail?.()
    },
    switchTab(options) { navigations.push(["switchTab", options]) },
    navigateTo(options) { navigations.push(["navigateTo", options]) },
    createSelectorQuery() {
      return {
        select() { return this },
        boundingClientRect() { return this },
        selectViewport() { return this },
        scrollOffset() { return this },
        exec(callback) { callback([null, null]) }
      }
    },
    pageScrollTo() {},
    ...overrides.uni
  }
  t.after(() => {
    if (previousUni === undefined) delete globalThis.uni
    else globalThis.uni = previousUni
  })

  const fetchers = {
    Date: FixedDate,
    ensureLogin: async () => { calls.push(["ensureLogin"]) },
    getCurrentStudentId: () => 7,
    fetchClassCalendar: async (params) => {
      calls.push(["fetchClassCalendar", params])
      if (overrides.fetchClassCalendar) return overrides.fetchClassCalendar(params)
      return { data: { list: calendarEvents, total: calendarEvents.length } }
    },
    withStudentScope: async (fetcher) => ({ sid: 7, result: await fetcher(7) }),
    ...time,
    PageShell: { render() { return vue.h("main", this.$slots.default?.()) } },
    DnaPage,
    DnaCard,
    DnaButton,
    DnaStateBlock,
    navigationBarStyle,
    readWechatNavigationMetrics,
    ...overrides.fetchers
  }
  const bindings = {
    ...vueBindings,
    onLoad(handler) { loadHandler = handler },
    onShow(handler) { showHandler = handler },
    onUnload(handler) { unloadHandler = handler },
    ...fetchers
  }
  const component = new Function(...Object.keys(bindings), compiledPage)(...Object.values(bindings))
  const api = component.setup({}, { expose() {} })
  const renderTemplate = new Function(...Object.keys(templateBindings), compiledTemplate)(...Object.values(templateBindings))
  const render = async () => {
    const app = vue.createSSRApp({ setup() { return api }, render: renderTemplate })
    return renderToString(app)
  }
  return {
    api,
    calls,
    toasts,
    navigations,
    render,
    load: async (query = {}) => { loadHandler?.(query); await flush() },
    show: async () => { await showHandler?.(); await flush() },
    unload: () => unloadHandler?.()
  }
}

test("26 页自绘页头在 390×844 窗口避让状态栏与微信胶囊", async (t) => {
  const harness = createCalendarHarness(t, { uni: WECHAT_390X844 })
  await harness.load()
  const html = await harness.render()

  assert.match(html, /class="page-bar"[^>]*style="[^"]*padding-top:47px/)
  assert.match(html, /class="page-bar"[^>]*style="[^"]*min-height:91px/)
  assert.match(html, /class="page-bar"[^>]*style="[^"]*padding-right:99px/)
})

test("26 页本地孩子缺失时不请求接口回退首孩", async (t) => {
  const harness = createCalendarHarness(t, {
    fetchers: { getCurrentStudentId: () => null }
  })
  await harness.load()
  const html = await harness.render()

  assert.equal(harness.calls.some(([name]) => name === "fetchClassCalendar"), false)
  assert.deepEqual(harness.api.events.value, [])
  assert.match(html, /日历加载失败/)
  assert.match(html, /未选择孩子信息/)
  assert.doesNotMatch(html, /班级生日会/)
})

test("26 页失效孩子只按显式 ID 请求一次，不刷新 overview 回退首孩", async (t) => {
  t.mock.method(console, "warn", () => {})
  const requests = []
  const harness = createCalendarHarness(t, {
    fetchers: {
      getCurrentStudentId: () => 999,
      fetchClassCalendar: async (params) => {
        requests.push(params)
        throw Object.assign(new Error("forbidden"), { code: 40300 })
      }
    }
  })
  await harness.load()
  const html = await harness.render()

  assert.equal(requests.length, 1)
  assert.equal(requests[0].student_id, 999)
  assert.deepEqual(harness.api.events.value, [])
  assert.match(html, /日历加载失败/)
  assert.match(html, /当前孩子信息已失效，请重新选择/)
  assert.doesNotMatch(html, /班级生日会/)
})

test("26 页 DNA B 默认展示周一启动日历与当日真实议程", async (t) => {
  const harness = createCalendarHarness(t)
  await harness.load()
  const html = await harness.render()

  assert.match(html, /2026年11月/)
  assert.ok(html.indexOf("周一") < html.indexOf("周二"))
  assert.ok(html.indexOf("周二") < html.indexOf("周三"))
  assert.ok(html.indexOf("周六") < html.indexOf("周日"))
  assert.match(html, /班级生日会/)
  assert.match(html, /15:30–16:30/)
  assert.match(html, /小一班教室/)
  assert.match(html, /班级活动/)
  assert.doesNotMatch(html, /秋季亲子运动会/)
})

test("26 页类型标签与颜色消费服务端字段，图例只聚合当月真实类型", async (t) => {
  const typedEvents = [
    {
      ...calendarEvents[0],
      event_type: "activity",
      event_type_label: "园庆活动",
      color: "#123ABC"
    },
    {
      ...calendarEvents[1],
      id: 5,
      event_type: "open_day",
      event_type_label: "开放日",
      color: "#ABCDEF",
      event_date: "2026-11-13",
      notice_id: null
    }
  ]
  const harness = createCalendarHarness(t, {
    fetchClassCalendar: async () => ({ data: { list: typedEvents, total: typedEvents.length } })
  })
  await harness.load()
  const html = await harness.render()

  assert.match(html, /园庆活动/)
  assert.match(html, /开放日/)
  assert.match(html, /background-color:#123ABC/i)
  assert.match(html, /background-color:#ABCDEF/i)
  assert.equal((html.match(/class="legend-item"/g) || []).length, 2)
  assert.doesNotMatch(html, /家长会|假期|体检/)
  assert.doesNotMatch(source, /TYPE_INFO|TYPE_ORDER|type-dot--activity/)
})

test("26 页未注册类型在议程、标签与图例统一降级为活动，不泄露内部键", async (t) => {
  const unknownEvents = [
    { ...calendarEvents[0], event_type: "open_day", event_type_label: "open_day" },
    {
      ...calendarEvents[1],
      id: 5,
      event_type: "legacy_type",
      event_type_label: "",
      event_date: "2026-11-13",
      notice_id: null
    }
  ]
  const harness = createCalendarHarness(t, {
    fetchClassCalendar: async () => ({ data: { list: unknownEvents, total: unknownEvents.length } })
  })
  await harness.load()
  const html = await harness.render()

  assert.match(html, /class="type-highlight"[^>]*>活动<\/text>/)
  assert.equal((html.match(/class="legend-label">活动<\/text>/g) || []).length, 2)
  assert.doesNotMatch(html, /open_day|legacy_type/)
})

test("26 页活动仅在存在真实 notice_id 时打开对应通知详情", async (t) => {
  const harness = createCalendarHarness(t)
  await harness.load()
  harness.api.selectDate("2026-11-14")
  const html = await harness.render()

  assert.match(html, /秋季亲子运动会/)
  assert.match(html, /09:00–11:30/)
  assert.match(html, /幼儿园操场/)
  assert.match(html, /查看通知/)

  harness.api.openNotice(harness.api.dayEvents.value[0])
  assert.ok(harness.navigations.some(([name, options]) =>
    name === "navigateTo" && options.url === "/pages/notice/detail?id=201&from=26"
  ))

  harness.api.selectDate("2026-11-12")
  assert.doesNotMatch(await harness.render(), /查看通知/)
})

test("26 页复用批准 DNA B 组件与 token，不保留 legacy PageShell、暖阴影或原型色值", () => {
  assert.match(source, /import DnaPage from "@\/dna\/DnaPage\.vue"/)
  assert.match(source, /import DnaCard from "@\/dna\/DnaCard\.vue"/)
  assert.match(source, /import DnaButton from "@\/dna\/DnaButton\.vue"/)
  assert.match(source, /import DnaStateBlock from "@\/dna\/DnaStateBlock\.vue"/)
  assert.match(source, /<DnaPage\b/)
  assert.match(source, /<DnaCard\b/)
  assert.match(source, /<DnaButton\b/)
  assert.match(source, /<DnaStateBlock\b/)
  assert.doesNotMatch(source, /PageShell|\$color-brand-primary|\$shadow-(sm|md|lg)|remixicon/)
  assert.doesNotMatch(source, /#[0-9a-f]{3,8}\b|rgba?\(/i)
  assert.doesNotMatch(source, /(?:padding|margin(?:-top)?|gap):[^;]*\b(?:8|12|16|24|32)rpx/)
  const tokens = JSON.parse(readFileSync(TOKENS_SOURCE_FILE, "utf8"))
  const generatedTokens = readFileSync(TOKENS_FILE, "utf8")
  const dayDots = source.match(/\.day-dots\s*\{([\s\S]*?)\}/)?.[1] || ""
  assert.equal(tokens.shared.component.calendar?.detailGap?.value, 3)
  assert.match(generatedTokens, /\$component-calendar-detail-gap:\s*6rpx/)
  assert.match(dayDots, /gap:\s*\$component-calendar-detail-gap/)
  assert.doesNotMatch(dayDots, /\$dna-detail-gap|gap:\s*6rpx/)
})

test("26 页通知、变更展开与议程描述命中区不低于 88rpx", () => {
  const agendaLink = source.match(/\.agenda-link\s*\{([\s\S]*?)\}/)?.[1] || ""
  const changesToggle = source.match(/\.changes-toggle\s*\{([\s\S]*?)\}/)?.[1] || ""
  const agendaDesc = source.match(/\.agenda-desc\s*\{([\s\S]*?)\}/)?.[1] || ""

  assert.match(agendaLink, /min-height:\s*\$component-input-height/)
  assert.match(changesToggle, /min-height:\s*\$component-input-height/)
  assert.match(agendaDesc, /min-height:\s*\$component-input-height/)
  assert.doesNotMatch(agendaLink, /min-height:\s*72rpx/)
  assert.doesNotMatch(changesToggle, /min-height:\s*72rpx/)
  assert.doesNotMatch(agendaDesc, /min-height:\s*72rpx/)
})

test("26 页今天按钮命中 88rpx 可触尺寸，不被 is-sm 覆盖", async (t) => {
  const harness = createCalendarHarness(t)
  await harness.load()
  harness.api.shiftMonth(1)
  await flush()
  const html = await harness.render()
  assert.match(html, /class="dna-button is-ghost is-md today-button"/)

  const buttonSource = readFileSync(DNA_BUTTON_FILE, "utf8")
  const { descriptor: buttonDescriptor } = parse(buttonSource, { filename: DNA_BUTTON_FILE })
  const tokenImport = `@import "${TOKENS_FILE.replace(/\\/g, "/")}";\n`
  const buttonCss = compileStyle({
    source: `${tokenImport}${buttonDescriptor.styles[0].content}`,
    filename: DNA_BUTTON_FILE,
    id: "parent-calendar-button-test",
    scoped: true,
    preprocessLang: "scss"
  }).code
  const pageCss = compileStyle({
    source: `${tokenImport}${descriptor.styles[0].content}`,
    filename: PAGE_FILE,
    id: "parent-calendar-page-test",
    scoped: true,
    preprocessLang: "scss"
  }).code
  const buttonRule = buttonCss.match(/\.dna-button\.is-md\[data-v-[^\]]+\]\s*\{([^}]*)\}/)?.[1] || ""
  const todayRule = pageCss.match(/\.today-button\[data-v-[^\]]+\]\s*\{([^}]*)\}/)?.[1] || ""
  const buttonHeight = Number(buttonRule.match(/height:\s*(\d+)rpx/)?.[1])
  const todayHeight = Number(todayRule.match(/height:\s*(\d+)rpx/)?.[1])

  assert.equal(buttonHeight, 88)
  assert.equal(todayHeight, 88)
  assert.ok(buttonHeight * 390 / 750 >= 44, "390px 宽下今天按钮命中高度必须至少 44px")
})

test("26 页切到空月后显示动态空态，不沿用旧事件或剩余场次", async (t) => {
  const harness = createCalendarHarness(t, {
    fetchClassCalendar: async (params) => ({
      data: { list: params.start.startsWith("2026-11") ? calendarEvents : [], total: 0 }
    })
  })
  await harness.load()
  harness.api.shiftMonth(-1)
  await flush()
  const html = await harness.render()

  assert.match(html, /2026年10月/)
  assert.match(html, /本月暂无安排/)
  assert.match(html, /切回 2026年11月 查看班级日历。/)
  const monthAction = source.match(/<DnaButton v-if="!isCurrentMonth"[\s\S]*?<\/DnaButton>/)?.[0] || ""
  assert.match(monthAction, /size="md"/)
  assert.doesNotMatch(monthAction, /size="sm"/)
  assert.doesNotMatch(html, /class="agenda"/)
  assert.doesNotMatch(html, /11月12日 周四|这一天没有安排/)
  assert.doesNotMatch(html, /班级生日会|秋季亲子运动会|本月还有/)
  assert.ok(harness.calls.some(([name, params]) =>
    name === "fetchClassCalendar" && params.student_id === 7 && params.start === "2026-10-01"
  ))
})

test("26 页无安排日显示中性文案与读屏公告", async (t) => {
  const harness = createCalendarHarness(t)
  await harness.load()
  harness.api.selectDate("2026-11-15")
  const html = await harness.render()

  assert.match(html, /周日/)
  assert.match(html, /这一天没有安排。/)
  assert.match(html, /已选择 11月15日，周日，无安排/)
})

test("26 页跨月延迟请求期间不根据旧事件误报无安排", async (t) => {
  let resolveDecember
  const decemberEvent = {
    ...calendarEvents[0],
    id: 5,
    title: "十二月班级活动",
    event_date: "2026-12-12"
  }
  const harness = createCalendarHarness(t, {
    fetchClassCalendar: (params) => {
      if (params.end.startsWith("2026-12")) {
        return new Promise((resolve) => { resolveDecember = resolve })
      }
      return Promise.resolve({ data: { list: calendarEvents, total: calendarEvents.length } })
    }
  })
  await harness.load()

  harness.api.shiftMonth(1)
  await flush()

  assert.equal(harness.api.selected.value, "2026-12-12")
  assert.doesNotMatch(harness.api.selectionAnnouncement.value, /无安排/)
  assert.match(await harness.render(), /aria-live="polite"/)

  resolveDecember({ data: { list: [decemberEvent], total: 1 } })
  await waitFor(
    () => /已选择 12月12日，周六，1 个安排/.test(harness.api.selectionAnnouncement.value),
    "跨月请求成功后应播报真实安排数"
  )

  assert.match(harness.api.selectionAnnouncement.value, /已选择 12月12日，周六，1 个安排/)
})

test("26 页回到今天的延迟请求期间不根据旧月份误报无安排", async (t) => {
  let resolveNovember
  let deferNovember = false
  const decemberEvent = {
    ...calendarEvents[0],
    id: 5,
    title: "十二月班级活动",
    event_date: "2026-12-12"
  }
  const harness = createCalendarHarness(t, {
    fetchClassCalendar: (params) => {
      if (params.end.startsWith("2026-12")) {
        return Promise.resolve({ data: { list: [decemberEvent], total: 1 } })
      }
      if (deferNovember) {
        return new Promise((resolve) => { resolveNovember = resolve })
      }
      return Promise.resolve({ data: { list: calendarEvents, total: calendarEvents.length } })
    }
  })
  await harness.load()
  harness.api.shiftMonth(1)
  await waitFor(
    () => /已选择 12月12日，周六，1 个安排/.test(harness.api.selectionAnnouncement.value),
    "十二月请求成功后应播报真实安排数"
  )
  assert.match(harness.api.selectionAnnouncement.value, /已选择 12月12日，周六，1 个安排/)

  deferNovember = true
  harness.api.goToday()
  await flush()

  assert.equal(harness.api.selected.value, "2026-11-12")
  assert.doesNotMatch(harness.api.selectionAnnouncement.value, /无安排/)
  assert.match(await harness.render(), /aria-live="polite"/)

  resolveNovember({ data: { list: calendarEvents, total: calendarEvents.length } })
  await waitFor(
    () => /已选择 11月12日，周四，1 个安排/.test(harness.api.selectionAnnouncement.value),
    "回到今天请求成功后应播报真实安排数"
  )

  assert.match(harness.api.selectionAnnouncement.value, /已选择 11月12日，周四，1 个安排/)
})

test("26 页读屏直播区域在骨架与错误态常驻", async (t) => {
  t.mock.method(console, "warn", () => {})
  let rejectFetch
  const harness = createCalendarHarness(t, {
    fetchClassCalendar: () => new Promise((resolve, reject) => { rejectFetch = reject })
  })
  await harness.load()
  const loadingHtml = await harness.render()
  assert.match(loadingHtml, /aria-live="polite"/)
  assert.match(loadingHtml, /calendar-skeleton/)

  rejectFetch(new Error("network"))
  await flush()
  const errorHtml = await harness.render()
  assert.match(errorHtml, /aria-live="polite"/)
  assert.match(errorHtml, /日历加载失败/)

  function findLiveRegion(node, conditional = false) {
    if (!node || typeof node !== "object") return null
    const inBranch = conditional || (node.props || []).some((prop) => ["if", "else-if", "else"].includes(prop.name))
    if ((node.props || []).some((prop) => prop.name === "aria-live")) return { node, inBranch }
    for (const child of node.children || []) {
      const found = findLiveRegion(child, inBranch)
      if (found) return found
    }
    return null
  }
  const live = findLiveRegion(descriptor.template.ast)
  assert.ok(live, "日历必须包含读屏直播区域")
  assert.equal(live.inBranch, false, "直播区域不能随骨架/错误分支卸载")
})

test("26 页同月已加载变更跳转后同步更新选择、议程与读屏公告", async (t) => {
  const changedEvent = { ...calendarEvents[1], change_summary: "时间调整" }
  const harness = createCalendarHarness(t, {
    fetchClassCalendar: async () => ({ data: { list: [calendarEvents[0], changedEvent], total: 2 } })
  })
  t.after(() => harness.unload())
  await harness.load()
  assert.match(harness.api.selectionAnnouncement.value, /11月12日/)

  await harness.api.jumpToChange(changedEvent)

  assert.equal(harness.api.selected.value, "2026-11-14")
  assert.deepEqual(harness.api.dayEvents.value.map((event) => event.id), [2])
  assert.match(harness.api.selectionAnnouncement.value, /11月14日，周六，1 个安排/)
  assert.doesNotMatch(harness.api.selectionAnnouncement.value, /11月12日/)
  assert.equal(harness.calls.filter(([name]) => name === "fetchClassCalendar").length, 1)
  assert.equal(harness.api.highlightId.value, "2")
  await new Promise((resolve) => setTimeout(resolve, 80))
})

test("26 页跨月变更跳转延迟请求期间播报加载中，成功后播报真实议程", async (t) => {
  class MonthBoundaryDate extends Date {
    constructor(...args) {
      if (args.length === 0) super(2026, 10, 30, 10, 20, 0, 0)
      else super(...args)
    }
    static now() {
      return new Date(2026, 10, 30, 10, 20, 0, 0).getTime()
    }
  }
  const novemberEvent = {
    ...calendarEvents[0],
    id: 6,
    title: "十一月最后一天活动",
    event_date: "2026-11-30",
    change_summary: "时间调整"
  }
  const changedEvent = {
    ...calendarEvents[0],
    id: 7,
    title: "十二月首次活动",
    event_date: "2026-12-01",
    change_summary: "日期调整"
  }
  const anotherDecemberEvent = {
    ...calendarEvents[0],
    id: 8,
    title: "十二月第二次活动",
    event_date: "2026-12-01",
    start_time: "10:00",
    end_time: "11:00"
  }
  let resolveDecember
  const harness = createCalendarHarness(t, {
    fetchers: { Date: MonthBoundaryDate },
    fetchClassCalendar: (params) => {
      if (params.end === "2026-12-31") {
        return new Promise((resolve) => { resolveDecember = resolve })
      }
      return Promise.resolve({ data: { list: [novemberEvent, changedEvent], total: 2 } })
    }
  })
  t.after(() => harness.unload())
  await harness.load()
  assert.equal(harness.api.selected.value, "2026-11-30")
  assert.deepEqual(harness.api.view.value, { y: 2026, m: 10 })
  assert.equal(harness.api.events.value.length, 2)

  const jumping = harness.api.jumpToChange(changedEvent)
  await waitFor(() => Boolean(resolveDecember), "跨月变更跳转应发起延迟请求")

  assert.equal(harness.api.selected.value, "2026-12-01")
  assert.equal(harness.api.selectionAnnouncement.value, "已选择 12月1日，周二，正在加载安排")
  const pendingHtml = await harness.render()
  assert.equal((pendingHtml.match(/aria-live="polite"/g) || []).length, 1)
  assert.match(pendingHtml, /已选择 12月1日，周二，正在加载安排/)

  resolveDecember({ data: { list: [changedEvent, anotherDecemberEvent], total: 2 } })
  await jumping

  assert.equal(harness.api.selectionAnnouncement.value, "已选择 12月1日，周二，2 个安排")
  assert.equal(harness.api.dayEvents.value.length, 2)
  assert.equal(harness.api.highlightId.value, "7")
  const loadedHtml = await harness.render()
  assert.equal((loadedHtml.match(/aria-live="polite"/g) || []).length, 1)
  assert.match(loadedHtml, /已选择 12月1日，周二，2 个安排/)
  await new Promise((resolve) => setTimeout(resolve, 80))
})

test("26 页加载失败不编造活动，重试成功后恢复真实数据", async (t) => {
  t.mock.method(console, "warn", () => {})
  let attempts = 0
  const harness = createCalendarHarness(t, {
    fetchClassCalendar: async () => {
      attempts += 1
      if (attempts === 1) throw new Error("network")
      return { data: { list: calendarEvents, total: calendarEvents.length } }
    }
  })
  await harness.load()
  const errorHtml = await harness.render()
  assert.match(errorHtml, /日历加载失败/)
  assert.match(errorHtml, /data-action-size="md"/)
  assert.doesNotMatch(errorHtml, /班级生日会|秋季亲子运动会/)

  await harness.api.retry()
  const html = await harness.render()
  assert.equal(attempts, 2)
  assert.match(html, /班级生日会/)
  assert.doesNotMatch(html, /日历加载失败/)
})

test("26 页今天与返回按钮使用真实导航，不依赖原型路由", async (t) => {
  const harness = createCalendarHarness(t)
  await harness.load()
  harness.api.shiftMonth(1)
  await flush()
  assert.match(await harness.render(), /2026年12月/)

  harness.api.goToday()
  await flush()
  assert.match(await harness.render(), /2026年11月/)
  assert.match(await harness.render(), /班级生日会/)

  harness.api.goBack()
  assert.ok(harness.navigations.some(([name]) => name === "navigateBack"))
  assert.ok(harness.navigations.some(([name, options]) =>
    name === "switchTab" && options.url === "/pages/index/index"
  ))
})

test("26 页跨日跨月返回时重算今天，今天按钮回到新月份", async (t) => {
  let current = new Date(2026, 10, 30, 10, 20, 0, 0)
  class MutableDate extends Date {
    constructor(...args) {
      if (args.length === 0) super(current.getTime())
      else super(...args)
    }
    static now() {
      return current.getTime()
    }
  }
  const harness = createCalendarHarness(t, {
    fetchers: { Date: MutableDate }
  })
  await harness.load()
  await harness.show()

  current = new Date(2026, 11, 1, 0, 5, 0, 0)
  await harness.show()
  const requests = harness.calls.filter(([name]) => name === "fetchClassCalendar")
  assert.equal(requests.at(-1)[1].end, "2026-12-08")
  assert.match(await harness.render(), /2026年11月/)
  assert.doesNotMatch(await harness.render(), /<button disabled class="[^"]*today-button"/)

  harness.api.goToday()
  await flush()
  const html = await harness.render()
  assert.match(html, /2026年12月/)
  assert.match(html, /本月暂无安排/)
})

test("26 页非全天事件缺少时间时显示时间未提供，不误报全天", async (t) => {
  const untimedEvent = {
    ...calendarEvents[0],
    start_time: "",
    end_time: "",
    is_all_day: false
  }
  const harness = createCalendarHarness(t, {
    fetchClassCalendar: async () => ({ data: { list: [untimedEvent], total: 1 } })
  })
  await harness.load()
  const html = await harness.render()

  assert.match(html, /时间未提供/)
  assert.doesNotMatch(html, /全天/)
})

test("26 页全天事件与剩余场次只按真实日期计算", async (t) => {
  const harness = createCalendarHarness(t)
  await harness.load()
  assert.match(await harness.render(), /本月还有 2 场活动/)

  harness.api.selectDate("2026-11-06")
  const html = await harness.render()
  assert.match(html, /秋日假期/)
  assert.match(html, /全天/)
})
