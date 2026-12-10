import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { compileScript, compileTemplate, parse } from "@vue/compiler-sfc"
import * as vue from "vue"
import { renderToString } from "@vue/server-renderer"

const vueBindings = Object.fromEntries(
  Object.entries(vue).filter(([key]) => /^[A-Za-z_$][\w$]*$/.test(key))
)

const HERE = dirname(fileURLToPath(import.meta.url))
const PAGE_FILE = join(HERE, "../src/pages/kindergartens/index.vue")
const source = readFileSync(PAGE_FILE, "utf8")
const { descriptor } = parse(source, { filename: PAGE_FILE })
const compiledScript = compileScript(descriptor, { id: "parent-kindergartens-page-test" })
const compiledPage = compiledScript.content
  .replace(/^import\s+[\s\S]*?\s+from\s+["'][^"']+["'];?\s*$/gm, "")
  .replace("export default", "return")
const templateSource = compileTemplate({
  source: descriptor.template.content,
  filename: PAGE_FILE,
  id: "parent-kindergartens-page-test",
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

const flush = () => new Promise((resolve) => setImmediate(resolve))
function deferred() {
  let resolve
  let reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const PageShell = {
  props: ["maxWidth"],
  render() { return vue.h("main", this.$slots.default?.()) }
}

const USER = {
  id: 9,
  roles: [{ role: "parent", kindergarten_id: 4, kindergarten_name: "阳光幼儿园" }]
}
const ITEMS = [
  { kindergarten_id: 4, name: "阳光幼儿园", role: "parent", public_code: "k3m9x2qa7t" },
  { kindergarten_id: 7, name: "星光幼儿园", role: "parent", public_code: "p8w2n5re4c" }
]

function createKindergartensHarness(t, overrides = {}) {
  let loadHandler
  const calls = []
  const toasts = []
  const modals = []
  const navigations = []
  const timers = []
  const previousUni = globalThis.uni
  const uniMock = {
    showToast(options) { toasts.push(options) },
    showModal(options) { modals.push(options) },
    switchTab(options) {
      navigations.push(["switchTab", options])
      if (overrides.switchTabFails) options?.fail?.({ errMsg: "switchTab:fail" })
    },
    navigateBack(options) {
      navigations.push(["back", options])
      if (overrides.backFails) options?.fail?.()
    }
  }
  globalThis.uni = uniMock
  t.mock.method(globalThis, "setTimeout", (handler, delay) => {
    timers.push({ handler, delay })
    return timers.length
  })
  t.after(() => {
    if (previousUni === undefined) delete globalThis.uni
    else globalThis.uni = previousUni
  })

  const fetchers = {
    getUser: () => USER,
    ensureLogin: async () => { calls.push(["ensureLogin"]) },
    fetchMyKindergartens: async () => {
      calls.push(["list"])
      return { data: ITEMS }
    },
    switchKindergarten: async (id) => {
      calls.push(["switch", id])
      return { data: {} }
    },
    loadCurrentKindergartenBrand: async (_items, id) => {
      calls.push(["brand", id])
      return null
    },
    normalizeBrandColor: () => "",
    tintBrandColor: () => "",
    PageShell,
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
    modals,
    navigations,
    timers,
    uniMock,
    render,
    load: async () => {
      await loadHandler?.()
      await flush()
    },
    runTimers: async () => {
      for (const timer of timers.splice(0)) timer.handler()
      await flush()
    }
  }
}

test("加载中显示骨架，成功后显示当前园所状态", async (t) => {
  const pendingList = deferred()
  const harness = createKindergartensHarness(t, {
    fetchers: {
      fetchMyKindergartens: () => pendingList.promise
    }
  })
  const loading = harness.load()
  await flush()
  assert.match(await harness.render(), /kg-skeleton/)

  pendingList.resolve({ data: ITEMS })
  await loading
  const html = await harness.render()
  assert.match(html, /阳光幼儿园/)
  assert.match(html, /当前使用中/)
  assert.match(html, /星光幼儿园/)
})

test("园所列表无权加载时显示服务端错误、重试与返回我的", async (t) => {
  t.mock.method(console, "warn", () => {})
  const harness = createKindergartensHarness(t, {
    backFails: true,
    fetchers: {
      fetchMyKindergartens: async () => {
        throw Object.assign(new Error("无权查看园所列表"), { code: 40300 })
      }
    }
  })
  await harness.load()
  const html = await harness.render()

  assert.match(html, /园所列表加载失败/)
  assert.match(html, /无权查看园所列表/)
  assert.match(html, /重试/)
  assert.match(html, /返回我的/)

  harness.api.returnToProfile()
  assert.deepEqual(harness.navigations.at(-1), [
    "switchTab",
    { url: "/pages/profile/index" }
  ])
})

test("空园所列表显示加入说明与返回我的", async (t) => {
  const harness = createKindergartensHarness(t, {
    fetchers: {
      fetchMyKindergartens: async () => ({ data: [] })
    }
  })
  await harness.load()
  const html = await harness.render()

  assert.match(html, /还没有加入任何园所/)
  assert.match(html, /园所由园方邀请加入/)
  assert.match(html, /返回我的/)

  harness.api.returnToProfile()
  const [navigation, options] = harness.navigations.at(-1)
  assert.equal(navigation, "back")
  assert.equal(options.delta, 1)
  assert.equal(typeof options.fail, "function")
})

test("切换确认期间防重复打开，取消不发起切换", async (t) => {
  const harness = createKindergartensHarness(t)
  await harness.load()

  harness.api.confirmSwitch(ITEMS[0])
  assert.equal(harness.modals.length, 0)

  harness.api.confirmSwitch(ITEMS[1])
  harness.api.confirmSwitch(ITEMS[1])
  assert.equal(harness.modals.length, 1)
  assert.equal(harness.modals[0].title, "切换园所")
  assert.match(harness.modals[0].content, /星光幼儿园/)

  harness.modals[0].success({ confirm: false })
  assert.equal(harness.calls.some(([name]) => name === "switch"), false)

  harness.api.confirmSwitch(ITEMS[1])
  assert.equal(harness.modals.length, 2)
})

test("切换请求与成功跳转期间保持锁定，只发起一次切换", async (t) => {
  const pending = deferred()
  const harness = createKindergartensHarness(t, {
    fetchers: {
      switchKindergarten: (id) => {
        harness.calls.push(["switch", id])
        return pending.promise
      }
    }
  })
  await harness.load()

  harness.api.confirmSwitch(ITEMS[1])
  harness.modals[0].success({ confirm: true })
  await flush()
  assert.equal(harness.calls.filter(([name]) => name === "switch").length, 1)
  assert.equal(harness.api.switchingID.value, 7)
  assert.equal(harness.api.switching.value, true)

  harness.api.confirmSwitch(ITEMS[1])
  harness.api.confirmSwitch(ITEMS[0])
  assert.equal(harness.modals.length, 1)

  pending.resolve({ data: {} })
  await flush()
  assert.match(harness.toasts.at(-1).title, /已切换到星光幼儿园/)
  assert.equal(harness.timers.length, 1)
  assert.equal(harness.timers[0].delay, 600)
  assert.equal(harness.api.switchingID.value, 7)
  assert.equal(harness.api.switching.value, true)

  harness.api.confirmSwitch(ITEMS[1])
  assert.equal(harness.modals.length, 1)

  await harness.runTimers()
  const [navigation, options] = harness.navigations.at(-1)
  assert.equal(navigation, "switchTab")
  assert.equal(options.url, "/pages/index/index")
  assert.equal(typeof options.success, "function")
  assert.equal(typeof options.fail, "function")
  assert.equal(harness.api.switchingID.value, 7)
  assert.equal(harness.api.switching.value, true)

  options.success()
  await flush()
  assert.equal(harness.api.switchingID.value, 0)
  assert.equal(harness.api.switching.value, false)
})

test("切园成功后品牌后台刷新，不阻塞完成态与首页导航", async (t) => {
  const oldBrand = { logo_url: "https://example.test/old-logo.png", brand_color: "#aa0000" }
  const newBrand = { logo_url: "https://example.test/new-logo.png", brand_color: "#00aa00" }
  const pendingBrand = deferred()
  const brandCalls = []
  const harness = createKindergartensHarness(t, {
    fetchers: {
      switchKindergarten: async () => ({
        user: { roles: [{ role: "parent", kindergarten_id: 7 }] }
      }),
      loadCurrentKindergartenBrand: async (_items, id) => {
        brandCalls.push(id)
        return id === 7 ? pendingBrand.promise : oldBrand
      },
      normalizeBrandColor: (value) => value,
      tintBrandColor: (value) => value
    }
  })
  await harness.load()
  assert.match(await harness.render(), /old-logo\.png/)

  harness.api.confirmSwitch(ITEMS[1])
  harness.modals[0].success({ confirm: true })
  await flush()

  assert.equal(harness.api.switchCompleted.value, true)
  assert.equal(harness.api.brand.value, null)
  assert.match(harness.toasts.at(-1).title, /已切换到星光幼儿园/)
  assert.equal(harness.timers.length, 1)
  assert.equal(harness.timers[0].delay, 600)
  assert.equal(harness.navigations.length, 0)
  const pendingHtml = await harness.render()
  assert.doesNotMatch(pendingHtml, /old-logo\.png/)
  assert.doesNotMatch(pendingHtml, /#aa0000/)

  pendingBrand.resolve(newBrand)
  await flush()
  assert.deepEqual(brandCalls, [4, 7])
  assert.deepEqual(harness.api.brand.value, newBrand)
  const brandedHtml = await harness.render()
  assert.match(brandedHtml, /new-logo\.png/)
  assert.match(brandedHtml, /#00aa00/)

  await harness.runTimers()
  assert.equal(harness.navigations.at(-1)[0], "switchTab")
  assert.equal(harness.navigations.at(-1)[1].url, "/pages/index/index")
})

test("切园 API 成功但首页跳转失败时更新当前园所与品牌并提供返回首页", async (t) => {
  const oldBrand = { logo_url: "https://example.test/old-logo.png", brand_color: "#aa0000" }
  const newBrand = { logo_url: "https://example.test/new-logo.png", brand_color: "#00aa00" }
  const harness = createKindergartensHarness(t, {
    switchTabFails: true,
    fetchers: {
      switchKindergarten: async () => ({
        user: { roles: [{ role: "parent", kindergarten_id: 7 }] }
      }),
      loadCurrentKindergartenBrand: async (_items, id) => {
        harness.calls.push(["brand", id])
        return id === 7 ? newBrand : oldBrand
      },
      normalizeBrandColor: (value) => value,
      tintBrandColor: (value) => value
    }
  })
  await harness.load()

  harness.api.confirmSwitch(ITEMS[1])
  harness.modals[0].success({ confirm: true })
  await flush()
  await harness.runTimers()
  const html = await harness.render()

  assert.equal(harness.api.switchCompleted.value, true)
  assert.equal(harness.api.currentKindergartenID.value, 7)
  assert.equal(harness.api.isCurrent(ITEMS[0]), false)
  assert.equal(harness.api.isCurrent(ITEMS[1]), true)
  assert.deepEqual(harness.calls.filter(([name]) => name === "brand"), [["brand", 4], ["brand", 7]])
  assert.deepEqual(harness.api.brand.value, newBrand)
  assert.match(html, /new-logo\.png/)
  assert.match(html, /#00aa00/)
  assert.doesNotMatch(html, /old-logo\.png/)
  assert.doesNotMatch(html, /#aa0000/)
  assert.match(html, /已切换到星光幼儿园，但返回首页失败，请手动返回/)
  assert.match(html, /返回首页/)
  assert.doesNotMatch(html, /返回我的/)

  harness.uniMock.switchTab = (options) => {
    harness.navigations.push(["switchTab", options])
    options.success?.()
  }
  harness.api.returnHome()
  assert.equal(harness.navigations.at(-1)[0], "switchTab")
  assert.equal(harness.navigations.at(-1)[1].url, "/pages/index/index")
})

test("切换失败保留当前页并显示错误与返回入口", async (t) => {
  const harness = createKindergartensHarness(t, {
    fetchers: {
      switchKindergarten: async () => {
        throw Object.assign(new Error("无权切换到星光幼儿园"), { code: 40300 })
      }
    }
  })
  await harness.load()

  harness.api.confirmSwitch(ITEMS[1])
  harness.modals[0].success({ confirm: true })
  await flush()
  const html = await harness.render()

  assert.match(html, /无权切换到星光幼儿园/)
  assert.match(html, /返回我的/)
  assert.equal(harness.api.switchCompleted.value, false)
  assert.equal(harness.api.currentKindergartenID.value, 4)
  assert.equal(harness.api.isCurrent(ITEMS[0]), true)
  assert.equal(harness.api.isCurrent(ITEMS[1]), false)
  assert.equal(harness.api.switchingID.value, 0)
  assert.equal(harness.api.switching.value, false)
  assert.equal(harness.navigations.length, 0)

  harness.api.returnToProfile()
  assert.equal(harness.navigations.at(-1)[0], "back")
})
