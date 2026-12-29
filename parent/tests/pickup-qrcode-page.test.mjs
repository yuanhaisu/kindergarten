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
function deferred() {
  let resolve
  const promise = new Promise((res) => { resolve = res })
  return { promise, resolve }
}

function createHarness(t, fetchPickupQRCode) {
  let loadHandler
  let showHandler
  let hideHandler
  let unloadHandler
  let drawCalls = 0
  const toasts = []
  const previousUni = globalThis.uni
  globalThis.uni = {
    showToast(options) { toasts.push(options) },
    createCanvasContext() {
      return {
        setFillStyle() {},
        fillRect() {},
        draw() { drawCalls += 1 }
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
  t.mock.method(globalThis, "setInterval", () => 1)
  t.mock.method(globalThis, "clearInterval", () => {})

  const bindings = {
    ...vueBindings,
    onLoad(handler) { loadHandler = handler },
    onShow(handler) { showHandler = handler },
    onHide(handler) { hideHandler = handler },
    onUnload(handler) { unloadHandler = handler },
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
    drawCalls: () => drawCalls,
    render,
    load: async () => {
      await loadHandler?.()
      await showHandler?.()
      await flush()
    },
    show: async () => {
      await showHandler?.()
      await flush()
    },
    hide: () => hideHandler?.(),
    unload: () => unloadHandler?.()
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

for (const [state, action] of [
  ["not_designated", "去指定今日接走人"],
  ["auth_invalid", "去重新指定"]
]) {
  test(`接送管理返回后重查为 ${state}，撤下原接走人照片和接送码`, async (t) => {
    const visits = []
    let data = {
      state: "active", qr_code: "QR-SYNTHETIC",
      student: { id: 7, name: "乐乐" },
      person: { name: "合成接送人", relation: "mother", photo: "https://media.invalid/original.jpg" },
      expire_at: new Date(Date.now() + 60_000).toISOString()
    }
    const harness = createHarness(t, async sid => {
      visits.push(sid)
      return { data }
    })
    await harness.load()
    const initial = await harness.render()
    assert.match(initial, /original\.jpg/)
    assert.match(initial, /<canvas/)

    harness.hide()
    data = { state, qr_code: null, person: null, expire_at: null }
    await harness.show()
    const returned = await harness.render()
    assert.deepEqual(visits, [7, 7])
    assert.ok(returned.includes(action))
    assert.doesNotMatch(returned, /合成接送人|original\.jpg|<canvas|刷新接送码/)
    assert.equal(harness.drawCalls(), 1)
  })
}

test("接送码在途刷新返回前再次 onShow，旧响应不得覆盖新状态", async (t) => {
  const pending = deferred()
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
    if (calls === 2) return pending.promise
    return { data: { state: "verified", state_label: "已核验", qr_code: null, student: { id: 7, name: "乐乐" }, person: null, expire_at: null } }
  })

  await harness.load()
  const oldRefresh = harness.api.loadData(true)
  await flush()
  await harness.show()
  assert.equal(harness.api.state.value, "verified")

  pending.resolve({
    data: {
      state: "active",
      state_label: "可出示",
      qr_code: "QR-STALE",
      student: { id: 7, name: "乐乐" },
      person: { name: "王磊", relation: "father" },
      expire_at: new Date(Date.now() + 60_000).toISOString()
    }
  })
  await oldRefresh
  const html = await harness.render()

  assert.equal(harness.api.state.value, "verified")
  assert.equal(harness.api.qrData.value.qr_code, null)
  assert.match(html, /已核验/)
  assert.doesNotMatch(html, /乐乐的接送码|QR-STALE/)
})

test("二维码页卸载后失效在途刷新，不再绘制或弹成功提示", async (t) => {
  const pending = deferred()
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
    return pending.promise
  })

  await harness.load()
  assert.equal(harness.drawCalls(), 1)
  const refresh = harness.api.loadData(true)
  await flush()
  harness.unload()
  pending.resolve({
    data: {
      state: "active",
      state_label: "可出示",
      qr_code: "QR-STALE",
      student: { id: 7, name: "乐乐" },
      person: { name: "王磊", relation: "father" },
      expire_at: new Date(Date.now() + 60_000).toISOString()
    }
  })
  await refresh

  assert.equal(harness.drawCalls(), 1)
  assert.equal(harness.toasts.some((toast) => /已重新获取接送码/.test(toast.title)), false)
})
