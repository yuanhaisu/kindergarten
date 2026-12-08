import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { compileScript, compileTemplate, parse } from "@vue/compiler-sfc"
import * as vue from "vue"
import { renderToString } from "@vue/server-renderer"

import { relationLabel } from "../src/utils/relation.js"
import { isDisplayableMediaUrl } from "../src/utils/pickup.mjs"

const vueBindings = Object.fromEntries(
  Object.entries(vue).filter(([key]) => /^[A-Za-z_$][\w$]*$/.test(key))
)
const HERE = dirname(fileURLToPath(import.meta.url))
const PAGE_FILE = join(HERE, "../src/pages/pickup/qrcode.vue")
const { descriptor } = parse(readFileSync(PAGE_FILE, "utf8"), { filename: PAGE_FILE })
const compiledScript = compileScript(descriptor, { id: "parent-pickup-qrcode-test" })
const compiledPage = compiledScript.content
  .replace(/^import\s+[\s\S]*?\s+from\s+["'][^"']+["'];?\s*$/gm, "")
  .replace("export default", "return")
const templateSource = compileTemplate({
  source: descriptor.template.content,
  filename: PAGE_FILE,
  id: "parent-pickup-qrcode-test",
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

function createHarness(t, fetchPickupQRCode) {
  let loadHandler
  let showHandler
  const toasts = []
  const previousUni = globalThis.uni
  globalThis.uni = {
    showToast(options) { toasts.push(options) },
    createCanvasContext() {
      return {
        setFillStyle() {},
        fillRect() {},
        draw() {}
      }
    },
    navigateTo() {},
    navigateBack() {},
    switchTab() {}
  }
  t.after(() => {
    if (previousUni === undefined) delete globalThis.uni
    else globalThis.uni = previousUni
  })

  const bindings = {
    ...vueBindings,
    onLoad(handler) { loadHandler = handler },
    onShow(handler) { showHandler = handler },
    onHide() {},
    onUnload() {},
    qrcode: () => ({
      addData() {},
      make() {},
      getModuleCount: () => 1,
      isDark: () => false
    }),
    ensureLogin: async () => {},
    resolvePickupStudentId: async () => 7,
    relationLabel,
    isDisplayableMediaUrl,
    fetchPickupQRCode,
    createMediaErrorHandler: () => () => {},
    getCurrentInstance: () => ({ proxy: {} }),
    nextTick: vue.nextTick,
    getCurrentPages: () => []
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
    toasts,
    render,
    load: async () => {
      await loadHandler?.()
      await flush()
    },
    show: async () => {
      await showHandler?.()
      await flush()
    }
  }
}

for (const [label, failure] of [
  ["网络失败", new Error("network")],
  ["严格 403", Object.assign(new Error("当前孩子无权访问"), { code: 40300 })]
]) {
  test(`接送码刷新${label}清空旧 active 码并进入错误态`, async (t) => {
    let calls = 0
    const harness = createHarness(t, async () => {
      calls += 1
      if (calls === 1) {
        return {
          data: {
            state: "active",
            state_label: "可出示",
            qr_code: "QR-OLD",
            student: { id: 7, name: "乐乐" },
            person: { name: "王磊", relation: "father" },
            expire_at: new Date(Date.now() + 60_000).toISOString()
          }
        }
      }
      throw failure
    })

    await harness.load()
    assert.equal(harness.api.state.value, "active")
    await harness.api.loadData(true)
    const html = await harness.render()

    assert.equal(harness.api.state.value, "")
    assert.deepEqual(harness.api.qrData.value, {})
    assert.equal(harness.api.error.value, failure.message)
    assert.match(html, /接送码加载失败/)
    assert.match(html, /当前孩子无权访问|network/)
    assert.doesNotMatch(html, /乐乐的接送码|刷新接送码/)
  })
}
