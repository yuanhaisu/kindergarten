import test from "node:test"
import { parentForegroundSession, parentPageSession } from "./dedicated-fixture.mjs"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { parse, compileScript, compileTemplate } from "@vue/compiler-sfc"
import * as vue from "vue"
import { renderToString } from "@vue/server-renderer"

const url = new URL("../src/pages/profile/dedicated.vue", import.meta.url)
const source = readFileSync(url, "utf8")
const { descriptor } = parse(source, { filename: url.pathname })
const script = compileScript(descriptor, { id: "school-profile" })
const page = script.content.replace(/^import\s+[\s\S]*?\s+from\s+["'][^"']+["'];?\s*$/gm, "").replace("export default", "return")
const template = compileTemplate({
  source: descriptor.template.content, filename: url.pathname, id: "school-profile",
  compilerOptions: { bindingMetadata: script.bindings }
}).code
const bindings = Object.fromEntries(Object.entries(vue).filter(([key]) => /^[a-zA-Z_$][\w$]*$/.test(key)))
for (const specifier of template.match(/^import\s*\{([^}]*)\}\s*from\s*["']vue["']/m)?.[1].split(",") || []) {
  const [name, alias] = specifier.trim().split(/\s+as\s+/)
  bindings[alias || name] = vue[name]
}
const render = new Function(...Object.keys(bindings), template
  .replace(/^import\s+[\s\S]*?\s+from\s+["'][^"']+["'];?\s*$/gm, "")
  .replace("export function render", "return function render"))(...Object.values(bindings))
function harness(t, overrides = {}) {
  let show, hide, unload
  const calls = []
  const user = { id: 6, nickname: "松树家长", phone: "138****0000" }
  const pupils = [{ id: 1, name: "小松", class_name: "小班" }, { id: 2, name: "小树", class_name: "中班" }]
  const content = { render() { return vue.h("section", this.$slots.default?.()) } }
  const previous = globalThis.uni
  globalThis.uni = {
    showToast() {}, navigateTo(o) { calls.push(o.url) }, reLaunch(o) { calls.push(o.url) },
    showModal(o) { o.success({ confirm: true }) }
  }
  t.after(() => { globalThis.uni = previous })
  const handlers = {
    ...bindings, onShow(cb) { show = cb }, onHide(cb) { hide = cb }, onUnload(cb) { unload = cb }, syncTabBar(index) { calls.push(index) },
    school: { name: "松树幼儿园", logo: "/static/dedicated/logo.png", color: "#173220", version: "2.0" },
    parentSession: { version: 2, consented: true, studentId: 1, user, studentChoices: async rows => rows,
      redirectToAuth: platform => platform.reLaunch({ url: "/pages/auth/login" }) },
    fetchStudents: async () => ({ data: { list: pupils } }),
    getCurrentStudentId: () => 1, getUser: () => user, setUser() {},
    fetchCurrentUser: async () => ({ data: user }),
    fetchParentHomeOverview: async () => ({ data: { students: pupils, current_student: pupils[0] } }),
    loadEntitlements: async () => ({}), entitlementExpiresAt() {}, expiryHintText() { return "" },
    clearAuth() { calls.push("clear") }, logout: async () => { calls.push("logout") },
    switchSchoolStudent: async (id, path) => calls.push([id, path]),
    DnaPage: content, DnaCard: content, DnaButton: content,
    DnaStateBlock: { props: ["title"], render() { return vue.h("span", this.title) } },
    ...overrides
  }
  const component = new Function(...Object.keys(handlers), page)(...Object.values(handlers))
  const api = component.setup({}, { expose() {} })
  return { show, hide: () => hide?.(), unload: () => unload?.(), calls, api, async render() { return renderToString(vue.createSSRApp({ setup: () => api, render })) } }
}

test("专属个人页离开后不提交旧切换，再显示不能复活旧请求", async t => {
  let current
  const h = harness(t, { switchSchoolStudent: async (_id, _path, active) => { current = active } })
  await h.show()
  await h.api.choose(2)
  assert.ok(current())
  h.hide()
  assert.equal(current(), false)
  await h.show()
  assert.equal(current(), false)
  await h.api.choose(2)
  assert.ok(current())
  h.unload()
  assert.equal(current(), false)
})

test("专属个人页呈现本园与当前孩子、服务入口和退出，没有切园和学号加绑", async t => {
  const h = harness(t)
  await h.show()
  const html = await h.render()
  for (const text of ["松树幼儿园", "小松", "小班", "幼儿信息", "班级信息", "消息", "隐私", "退出登录"]) assert.ok(html.includes(text), text)
  assert.doesNotMatch(source, /学号|添加孩子|绑定孩子|kindergartens|auth\/bind|switchKindergarten/)
  assert.equal(h.calls[0], 3)
  await h.api.choose(2)
  assert.deepEqual(h.calls.at(-1), [2, "/pages/profile/index"])
  await h.api.signOut()
  assert.deepEqual(h.calls.slice(-3), ["logout", "clear", "/pages/auth/login"])
})

test("个人页退出后首次跳转失败可回前台恢复，迟到的失败不重开新会话", async t => {
  const { parentSession, foreground } = parentForegroundSession([{ id: 1 }])
  const h = harness(t, { parentSession, clearAuth: () => parentSession.clear() })
  const attempts = []
  uni.reLaunch = o => attempts.push(o)
  await h.api.signOut()
  assert.equal(parentSession.token, "")
  attempts[0].fail?.()
  await foreground()
  assert.deepEqual(attempts.map(o => o.url), ["/pages/auth/login", "/pages/auth/login"])
  assert.equal(parentSession.takeAutomaticLogin(), false)
  parentSession.acceptLogin({ token: "new", refresh_token: "next", user: { id: 6, roles: [] } })
  attempts[1].fail()
  await foreground()
  assert.equal(attempts.length, 2)
  assert.equal(parentSession.token, "new")
  assert.deepEqual(h.calls, ["logout"])
})

test("个人页拉取失败不显示上次孩子或头像", async t => {
  const h = harness(t, { fetchParentHomeOverview: async () => { throw { code: 40300 } } })
  await h.show()
  const html = await h.render()
  assert.doesNotMatch(html, /小松|小班/)
  assert.match(html, /加载失败/)
})

test("在读孩子个人页的切换列表区分只读同胞，只读时不初始化个人页", async t => {
  const list = [{ id: 1 }, { id: 3, name: "小竹", album_read_only: true }]
  const parentSession = parentPageSession(list)
  parentSession.choose(1, list[0])
  const h = harness(t, { parentSession, fetchStudents: async () => ({ data: { list } }) })
  await h.show()
  h.api.chooser.value = true
  assert.deepEqual(h.api.students.value.map(row => row.id), [1, 3])
  assert.match(await h.render(), /小竹.*班级相册只读/)
  parentSession.choose(3, list[1])
  let requests = 0
  const blocked = harness(t, { parentSession, fetchCurrentUser: () => { requests++ } })
  await blocked.show()
  assert.equal(requests, 0)
})
