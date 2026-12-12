import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { compileScript, compileTemplate, parse } from "@vue/compiler-sfc"
import { transformWithEsbuild } from "vite"
import { compileString } from "sass"
import * as vue from "vue"
import { renderToString } from "@vue/server-renderer"

import * as calendar from "../src/utils/calendar.js"

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, "..")
const vueBindings = Object.fromEntries(
  Object.entries(vue).filter(([key]) => /^[A-Za-z_$][\w$]*$/.test(key))
)
const flush = () => new Promise((resolve) => setImmediate(resolve))
const settle = async () => {
  for (let i = 0; i < 6; i += 1) await flush()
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

function hasClass(node, className) {
  return String(node.props?.class || "").split(/\s+/).includes(className)
}

async function clickRendered(page, targetClass, containerClass) {
  const { root } = await page.render()
  const container = containerClass ? findVNode(root, node => hasClass(node, containerClass)) : root
  assert.ok(container, `${containerClass} 必须渲染`)
  const target = findVNode(container, node => hasClass(node, targetClass))
  assert.ok(target, `${targetClass} 必须渲染`)
  assert.equal(typeof target.props.onClick, "function", `${targetClass} 必须绑定真实点击处理器`)
  await target.props.onClick()
  await settle()
}

async function loadSetup(relativeFile, bindings) {
  const filename = join(ROOT, relativeFile)
  const { descriptor } = parse(readFileSync(filename, "utf8"), { filename })
  const compiledScript = compileScript(descriptor, { id: `calendar-test-${relativeFile}` })
  const compiled = await transformWithEsbuild(compiledScript.content, filename, {
    loader: "js",
    target: "es2020",
    format: "esm"
  })
  const javascript = compiled.code
    .replace(/^import\s+[\s\S]*?\s+from\s+["'][^"']+["'];?\s*$/gm, "")
    .replace(/export\s*\{\s*(\w+)\s+as\s+default\s*\};?/, "return $1")
    .replace("export default", "return")
  const component = new Function(
    ...Object.keys({ _defineComponent: vue.defineComponent, ...bindings }),
    javascript
  )(...Object.values({ _defineComponent: vue.defineComponent, ...bindings }))
  const template = compileTemplate({
    source: descriptor.template.content,
    filename,
    id: `calendar-test-${relativeFile}`,
    compilerOptions: { bindingMetadata: compiledScript.bindings }
  }).code
  const templateBindings = { ...vueBindings }
  const templateImport = template.match(/^import\s*\{([^}]*)\}\s*from\s*["']vue["']/m)
  for (const specifier of templateImport?.[1].split(",") || []) {
    const [imported, local] = specifier.trim().split(/\s+as\s+/)
    if (imported) templateBindings[local || imported] = vueBindings[imported]
  }
  const executableTemplate = template
    .replace(/^import\s+[\s\S]*?\s+from\s+["'][^"']+["'];?\s*$/gm, "")
    .replace("export function render", "return function render")
  const renderTemplate = new Function(...Object.keys(templateBindings), executableTemplate)(...Object.values(templateBindings))
  return {
    api: component.setup({}, { expose() {} }),
    renderTemplate
  }
}

function publishedEvent(overrides = {}) {
  return {
    id: 9,
    title: "春游活动",
    description: "请家长准备出行物品",
    event_type: "activity",
    event_type_label: "活动",
    event_date: "2026-12-18",
    start_time: "09:00",
    end_time: "10:00",
    location: "森林公园",
    is_all_day: false,
    status: "published",
    ...overrides
  }
}

async function createHarness(t, { event = publishedEvent(), update, create } = {}) {
  let loaded
  const calls = { create: [], update: [] }
  const toasts = []
  const previousUni = globalThis.uni
  globalThis.uni = {
    showToast(options) { toasts.push(options) },
    navigateBack() {},
    setNavigationBarTitle() {},
    hideKeyboard() {},
    stopPullDownRefresh() {}
  }
  t.after(() => {
    if (previousUni === undefined) delete globalThis.uni
    else globalThis.uni = previousUni
  })
  t.mock.timers.enable({ apis: ["setTimeout"] })

  const bindings = {
    ...vueBindings,
    ...calendar,
    onLoad(handler) { loaded = handler },
    fetchDict: async () => ({ data: { items: [
      { item_key: "activity", item_label: "活动" }
    ] } }),
    fetchTeacherCalendarEvent: async () => ({ data: { event } }),
    createTeacherCalendarEvent: create || (async (payload) => {
      calls.create.push(payload)
      return { data: { id: 10 } }
    }),
    updateTeacherCalendarEvent: update || (async (id, payload) => {
      calls.update.push({ id, payload })
      return { data: { id } }
    }),
    PageShell: {
      render() {
        return vue.h("main", [this.$slots.default?.(), this.$slots.bottom?.()])
      }
    }
  }
  const { api, renderTemplate } = await loadSetup("src/pages/calendar/create.vue", bindings)
  const render = async () => {
    let root
    const app = vue.createSSRApp({
      setup() { return api },
      render(...args) {
        root = renderTemplate(...args)
        return root
      }
    })
    app.config.warnHandler = () => {}
    const html = await renderToString(app)
    return { html, root }
  }
  return {
    api,
    render,
    calls,
    toasts,
    load: (options = {}) => loaded?.(options)
  }
}

test("TC-TCH-CAL-026 default: 新建活动存草稿不经过转草稿确认", async (t) => {
  const page = await createHarness(t)
  page.load()
  await settle()
  page.api.form.value.title = "新的活动"
  page.api.form.value.event_date = "2026-12-18"

  page.api.submitDraft()
  await settle()

  assert.equal(page.api.confirmVisible.value, false)
  assert.equal(page.calls.create.length, 1)
  assert.equal(page.calls.create[0].status, "draft")
  assert.equal(page.calls.create[0].notify, false)
  assert.equal(page.calls.update.length, 0)
})

test("TC-TCH-CAL-026 validation: 已发布活动必填缺失时不弹确认也不写请求", async (t) => {
  const page = await createHarness(t)
  page.load({ id: "9" })
  await settle()
  page.api.form.value.title = ""

  page.api.submitDraft()
  await settle()

  assert.equal(page.api.touched.value, true)
  assert.equal(page.api.confirmVisible.value, false)
  assert.equal(page.calls.update.length, 0)
})

test("TC-TCH-CAL-026 published-to-draft-confirm: 已发布活动转草稿先确认，取消零写请求", async (t) => {
  const page = await createHarness(t)
  page.load({ id: "9" })
  await settle()

  page.api.submitDraft()
  await settle()

  assert.equal(page.api.confirmVisible.value, true)
  assert.equal(page.api.confirmMode.value, "draft")
  assert.equal(page.calls.update.length, 0)
  const { html } = await page.render()
  assert.match(html, /class="[^"]*\bconfirm-sheet\b/)
  assert.match(html, /class="confirm-warning"[^>]*><text>转为草稿后家长端立即不可见<\/text>/)

  await clickRendered(page, "btn-draft", "confirm-sheet")

  assert.equal(page.api.confirmVisible.value, false)
  assert.equal(page.calls.update.length, 0)
  assert.doesNotMatch((await page.render()).html, /class="confirm-warning"/)
})

test("TC-TCH-CAL-026 published-to-draft-confirm: 确认后才提交草稿", async (t) => {
  const page = await createHarness(t)
  page.load({ id: "9" })
  await settle()

  page.api.submitDraft()
  await settle()

  assert.equal(page.api.confirmVisible.value, true)
  assert.equal(page.api.confirmMode.value, "draft")
  assert.equal(page.calls.update.length, 0)

  await clickRendered(page, "btn-publish", "confirm-sheet")

  assert.equal(page.calls.update.length, 1)
  assert.equal(page.calls.update[0].id, 9)
  assert.equal(page.calls.update[0].payload.status, "draft")
  assert.equal(page.calls.update[0].payload.notify, false)
  assert.equal(page.api.confirmVisible.value, false)
  assert.equal(page.api.done.value, true)
})

test("TC-TCH-CAL-026 error: 确认失败保留表单并可重试成功", async (t) => {
  let attempts = 0
  const page = await createHarness(t, {
    update: async (id, payload) => {
      attempts += 1
      if (attempts === 1) throw new Error("网络异常")
      page.calls.update.push({ id, payload })
      return { data: { id } }
    }
  })
  page.load({ id: "9" })
  await settle()

  page.api.submitDraft()
  await settle()

  assert.equal(page.api.confirmVisible.value, true)
  assert.equal(page.api.confirmMode.value, "draft")
  assert.equal(attempts, 0)
  assert.match((await page.render()).html, /转为草稿后家长端立即不可见/)

  await clickRendered(page, "btn-publish", "confirm-sheet")

  assert.equal(attempts, 1)
  assert.equal(page.api.confirmVisible.value, false)
  assert.match(page.api.failureText.value, /保存失败：网络异常，请重试/)
  assert.equal(page.api.form.value.title, "春游活动")
  assert.match((await page.render()).html, /class="failure-retry"/)

  await clickRendered(page, "failure-retry")

  assert.equal(attempts, 2)
  assert.equal(page.calls.update.length, 1)
  assert.equal(page.calls.update[0].payload.status, "draft")
  assert.equal(page.api.failureText.value, "")
  assert.equal(page.api.done.value, true)
})

test("TC-TCH-CAL-026 token: 转草稿确认警示使用共享间距与字重 token", () => {
  const filename = join(ROOT, "src/pages/calendar/create.vue")
  const { descriptor } = parse(readFileSync(filename, "utf8"), { filename })
  const style = descriptor.styles.find((item) => item.lang === "scss")?.content
  assert.ok(style, "create.vue SCSS 样式必须存在")
  const css = compileString(`@import "kindergarten-design-tokens/tokens-teacher";\n${style}`, {
    loadPaths: [join(ROOT, "node_modules")],
    silenceDeprecations: ["import", "legacy-js-api"]
  }).css
  const warningStyle = css.match(/\.confirm-warning\s*\{([^}]*)\}/s)?.[1]
  assert.ok(warningStyle, ".confirm-warning 编译后样式必须存在")
  assert.match(warningStyle, /margin:\s*0\s+32rpx;/)
  assert.match(warningStyle, /font-weight:\s*500;/)
  assert.match(style, /margin:\s*0\s+\$spacing-xl;/)
  assert.match(style, /font-weight:\s*\$typography-font-weight-medium;/)
})
