import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { compileScript, compileStyle, compileTemplate, parse } from "@vue/compiler-sfc"
import * as vue from "vue"
import { renderToString } from "@vue/server-renderer"

import { navigationBarStyle, readWechatNavigationMetrics } from "../src/dna/navigationLayout.js"

const vueBindings = Object.fromEntries(
  Object.entries(vue).filter(([key]) => /^[A-Za-z_$][\w$]*$/.test(key))
)
const HERE = dirname(fileURLToPath(import.meta.url))
const PAGE_FILE = join(HERE, "../src/pages/class/index.vue")
const PAGES_FILE = join(HERE, "../src/pages.json")
const BUILD_DIR = join(HERE, "../dist/build/mp-weixin")
const TOKENS_FILE = join(HERE, "../../shared-design-tokens/build/scss/tokens-parent.scss")
const source = readFileSync(PAGE_FILE, "utf8")
const { descriptor } = parse(source, { filename: PAGE_FILE })
const compiledScript = compileScript(descriptor, { id: "parent-class-page-test" })
const compiledPage = compiledScript.content
  .replace(/^import\s+[\s\S]*?\s+from\s+["'][^"']+["'];?\s*$/gm, "")
  .replace("export default", "return")
const templateSource = compileTemplate({
  source: descriptor.template.content,
  filename: PAGE_FILE,
  id: "parent-class-page-test",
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
const WECHAT_390X844 = {
  getWindowInfo: () => ({ windowWidth: 390, statusBarHeight: 47 }),
  getMenuButtonBoundingClientRect: () => ({ top: 53, bottom: 85, height: 32, left: 291, right: 378 })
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
  render() { return vue.h("button", { disabled: this.disabled }, this.$slots.default?.()) }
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

const classInfo = {
  id: 1,
  name: "小一班",
  grade: "小班",
  academic_year: "2025-2026",
  student_count: 28,
  teachers: [
    { id: 1, nickname: "李老师", avatar: "", title_label: "主班老师", phone: "138****1234" },
    { id: 2, nickname: "王老师", avatar: "", title_label: "配班老师", phone: "139****5678" }
  ]
}

function createClassHarness(t, overrides = {}) {
  let loadHandler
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
    ...overrides.uni
  }
  t.after(() => {
    if (previousUni === undefined) delete globalThis.uni
    else globalThis.uni = previousUni
  })

  const fetchers = {
    ensureLogin: async () => { calls.push(["ensureLogin"]) },
    getCurrentStudentId: () => 7,
    fetchClassInfo: async (studentId) => {
      calls.push(["fetchClassInfo", studentId])
      if (overrides.fetchClassInfo) return overrides.fetchClassInfo(studentId)
      return { data: classInfo }
    },
    createMediaErrorHandler: () => () => {},
    loadEntitlements: async () => {},
    hasModule: () => false,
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
    load: async (query = {}) => { loadHandler?.(query); await flush() }
  }
}

test("微信端即使 uni 没有同步度量也能避让状态栏和胶囊", t => {
  const previous = globalThis.wx
  t.after(() => {
    if (previous === undefined) delete globalThis.wx
    else globalThis.wx = previous
  })
  globalThis.wx = WECHAT_390X844
  assert.deepEqual(navigationBarStyle(readWechatNavigationMetrics(), { reserveCapsule: true }), {
    paddingTop: "47px", minHeight: "91px", paddingRight: "99px"
  })
})

test("自绘页头在源码与构建产物均关闭原生导航栏", () => {
  const pages = JSON.parse(readFileSync(PAGES_FILE, "utf8"))
  for (const pagePath of [
    "pages/class/index", "pages/calendar/index", "pages/unavailable/index",
    "pages/notice/index", "pages/notice/detail",
    "pages/leave/index", "pages/leave/create", "pages/leave/detail",
    "pages/pickup/authorized", "pages/pickup/authorized-create"
  ]) {
    const page = pages.pages.find((item) => item.path === pagePath)
    assert.equal(page?.style?.navigationStyle, "custom", `${pagePath} source navigationStyle`)

    const built = JSON.parse(readFileSync(join(BUILD_DIR, `${pagePath}.json`), "utf8"))
    assert.equal(built.navigationStyle, "custom", `${pagePath} built navigationStyle`)
  }
})

test("25 页自绘页头在 390×844 窗口避让状态栏", async (t) => {
  const harness = createClassHarness(t, { uni: WECHAT_390X844 })
  await harness.load()
  const html = await harness.render()

  assert.match(html, /class="page-bar"[^>]*style="[^"]*padding-top:47px/)
  assert.match(html, /class="page-bar"[^>]*style="[^"]*min-height:91px/)
  assert.doesNotMatch(html, /class="page-bar"[^>]*style="[^"]*padding-top:0px/)
})

test("25 页使用 DNA B 真实契约字段，缺口中性不可用且脱敏电话不可拨", async (t) => {
  const harness = createClassHarness(t)
  await harness.load()
  const html = await harness.render()

  assert.ok(harness.calls.some(([name, id]) => name === "fetchClassInfo" && id === 7))
  assert.match(html, /小一班/)
  assert.match(html, /28 名幼儿/)
  assert.match(html, /李老师/)
  assert.match(html, /王老师/)
  assert.match(html, /主班老师/)
  assert.match(html, /138\*\*\*\*1234/)
  assert.match(html, /139\*\*\*\*5678/)
  assert.match(html, /园所暂未提供/)
  assert.match(html, /教室[\s\S]*暂未提供/)
  assert.match(html, /在园时间[\s\S]*暂未提供/)
  assert.match(html, /学科暂未提供/)
  assert.match(html, /暂不支持拨号/)
  assert.doesNotMatch(html, /拨打|正在呼叫|call-button/)
  assert.doesNotMatch(source, /uni\.makePhoneCall|wx\.makePhoneCall/)
  assert.doesNotMatch(html, /13800001234|13900005678/)
})

test("25 页本地孩子缺失时不请求接口回退首孩", async (t) => {
  const harness = createClassHarness(t, {
    fetchers: { getCurrentStudentId: () => null }
  })
  await harness.load()
  const html = await harness.render()

  assert.equal(harness.calls.some(([name]) => name === "fetchClassInfo"), false)
  assert.deepEqual(harness.api.info.value, {})
  assert.match(html, /班级信息加载失败/)
  assert.match(html, /未选择孩子信息/)
  assert.doesNotMatch(html, /小一班|李老师/)
})

test("25 页复用批准 DNA B 组件与 token，不保留 legacy PageShell、暖阴影或原型色值", () => {
  assert.match(source, /import DnaPage from "@\/dna\/DnaPage\.vue"/)
  assert.match(source, /import DnaCard from "@\/dna\/DnaCard\.vue"/)
  assert.match(source, /import DnaStateBlock from "@\/dna\/DnaStateBlock\.vue"/)
  assert.match(source, /<DnaPage\b/)
  assert.match(source, /<DnaCard\b/)
  assert.match(source, /<DnaStateBlock\b/)
  assert.doesNotMatch(source, /PageShell|\$color-brand-primary|\$shadow-(sm|md|lg)|remixicon/)
  assert.doesNotMatch(source, /#[0-9a-f]{3,8}\b|rgba?\(/i)
})

test("25 页骨架电话行参与 SFC 样式编译并真实渲染", async (t) => {
  const style = descriptor.styles[0]
  assert.ok(style, "班级页必须保留 SFC style 块")
  assert.match(style.content, /\.sk-phone\s*\{/)

  const compiledStyle = compileStyle({
    source: `@import "${TOKENS_FILE.replace(/\\/g, "/")}";\n${style.content}`,
    filename: PAGE_FILE,
    id: "parent-class-page-test",
    scoped: true,
    preprocessLang: "scss"
  })
  assert.deepEqual(compiledStyle.errors, [])
  assert.match(compiledStyle.code, /\.sk-phone\[data-v-parent-class-page-test\]/)
  assert.match(compiledStyle.code, /width:\s*208rpx/)
  assert.match(compiledStyle.code, /height:\s*24rpx/)

  let resolveFetch
  const harness = createClassHarness(t, {
    fetchClassInfo: () => new Promise((resolve) => { resolveFetch = resolve })
  })
  await harness.load()
  const html = await harness.render()
  assert.equal((html.match(/class="sk sk-phone"/g) || []).length, 2)
  resolveFetch({ data: classInfo })
  await flush()
})

test("25 页老师为空时显示中性空态，不编造老师或电话", async (t) => {
  const harness = createClassHarness(t, {
    fetchClassInfo: async () => ({ data: { ...classInfo, teachers: [] } })
  })
  await harness.load()
  const html = await harness.render()

  assert.match(html, /小一班/)
  assert.match(html, /暂无老师信息/)
  assert.match(html, /班级老师尚未配置/)
  assert.doesNotMatch(html, /李老师|王老师|138\*\*\*\*1234|139\*\*\*\*5678/)
})

test("25 页加载失败显示错误与重试，重试成功后才恢复真实数据", async (t) => {
  t.mock.method(console, "warn", () => {})
  let attempts = 0
  const harness = createClassHarness(t, {
    fetchClassInfo: async () => {
      attempts += 1
      if (attempts === 1) throw new Error("network")
      return { data: classInfo }
    }
  })
  await harness.load()
  assert.match(await harness.render(), /班级信息加载失败/)
  assert.match(await harness.render(), /重试/)

  await harness.api.handleRetry()
  const html = await harness.render()
  assert.equal(attempts, 2)
  assert.match(html, /小一班/)
  assert.doesNotMatch(html, /班级信息加载失败/)
})

test("25 页错误与老师空态操作区使用 88rpx DNA 按钮", async (t) => {
  t.mock.method(console, "warn", () => {})
  const harness = createClassHarness(t, {
    fetchClassInfo: async () => { throw new Error("network") }
  })
  await harness.load()
  assert.match(await harness.render(), /data-action-size="md"/)

  const teacherEmpty = source.match(/<DnaButton\b[\s\S]*?<\/DnaButton>/)?.[0] || ""
  assert.match(teacherEmpty, /size="md"/)
  assert.doesNotMatch(teacherEmpty, /size="sm"/)
})

test("25 页人数缺失或 null 时显示中性不可用，不误报为 0 人", async (t) => {
  for (const studentCount of [undefined, null, ""]) {
    const harness = createClassHarness(t, {
      fetchClassInfo: async () => ({ data: { ...classInfo, student_count: studentCount } })
    })
    await harness.load()
    const html = await harness.render()
    assert.match(html, /幼儿人数暂未提供/)
    assert.doesNotMatch(html, /0 名幼儿/)
  }
})

test("25 页返回优先回退到我的 tab，不依赖原型 history", async (t) => {
  const harness = createClassHarness(t)
  await harness.load()
  harness.api.goBack()

  assert.ok(harness.navigations.some(([name]) => name === "navigateBack"))
  assert.ok(harness.navigations.some(([name, options]) =>
    name === "switchTab" && options.url === "/pages/profile/index"
  ))
})
