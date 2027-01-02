import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import * as vue from "vue"
import { compileScript, compileTemplate, parse } from "vue/compiler-sfc"
import { app, install, login } from "./dedicated.mjs"
import { loadSfcSetup } from "./sfc-setup.mjs"

const pageFile = new URL("../../src/pages/auth/consent.vue", import.meta.url)
const filename = fileURLToPath(pageFile)
const { descriptor } = parse(readFileSync(pageFile, "utf8"), { filename })
const id = "teacher-consent-page"
const { code, errors } = compileTemplate({
  id,
  filename,
  source: descriptor.template.content,
  compilerOptions: { mode: "function", bindingMetadata: compileScript(descriptor, { id }).bindings }
})
assert.deepEqual(errors, [])
const render = new Function("Vue", code)(vue)
const settle = () => new Promise(resolve => setImmediate(resolve))

function find(node, className) {
  if (node?.props?.class?.split(" ").includes(className)) return node
  for (const child of Array.isArray(node?.children) ? node.children : []) {
    const match = find(child, className)
    if (match) return match
  }
}

// 每个测试文件只加载一个发行模式，两个模式使用同一实际页面、请求层及会话入口。
export async function consentPageHarness(dedicated) {
  const { hooks, requests } = install(dedicated ? app : null)
  const [consent, auth, session, brand, { default: config }] = await Promise.all([
    import("../../src/api/consent.js"),
    import("../../src/utils/auth.js"),
    import("../../src/utils/dedicatedSession.mjs"),
    import("../../src/utils/dedicatedBrand.mjs"),
    import("@/config/env")
  ]).finally(() => hooks.deregister())

  return async function mount(t, { consented = false } = {}) {
    requests.length = 0
    if (session.teacherSession) {
      session.teacherSession.begin({})
      session.teacherSession.accept(login())
    } else {
      auth.clearAuth()
      auth.setToken(login().token)
      auth.setRefreshToken(login().refresh_token)
      auth.setUser(login().user)
    }
    const toasts = []
    const modals = []
    const launches = []
    const previousUni = globalThis.uni
    const uni = {
      ...previousUni,
      showToast: options => toasts.push(options.title),
      showModal: options => modals.push(options),
      reLaunch(options) { launches.push(options) }
    }
    globalThis.uni = uni
    t.after(() => { globalThis.uni = previousUni })
    t.mock.timers.enable({ apis: ["setTimeout"] })

    let load, unload
    const page = loadSfcSetup(pageFile, { uni, imports: {
      vue,
      "@dcloudio/uni-app": { onLoad: fn => { load = fn }, onUnload: fn => { unload = fn } },
      "@/api/consent": consent,
      "@/utils/auth": auth,
      "@/utils/dedicatedSession.mjs": session,
      "@/utils/dedicatedBrand.mjs": brand,
      "@/config/env": { default: config }
    } })
    const bindings = vue.proxyRefs(page.setup())
    const control = className => find(render({}, [], {}, bindings), className)

    function clickHandler(className) {
      const target = control(className)
      assert.equal(typeof target?.props.onClick, "function", `${className} 必须绑定点击事件`)
      return target.props.onClick
    }
    async function respond(index, method, data, { statusCode = 200, code = 0, message } = {}) {
      const request = requests[index]
      assert.equal(request?.url, "https://example.invalid/common/consent")
      assert.equal(request.method, method)
      request.success({ statusCode, data: { code, data, message } })
      await settle()
    }

    const loaded = load()
    await respond(0, "GET", { policy_version: "v2", consented })
    await loaded
    return {
      click: className => clickHandler(className)(), clickHandler, control,
      launches, modals, requests, respond, toasts, unload, auth, teacherSession: session.teacherSession
    }
  }
}
