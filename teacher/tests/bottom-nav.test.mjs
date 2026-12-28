import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import * as vue from "vue"
import { renderToString } from "@vue/server-renderer"
import { compileScript, compileTemplate, parse } from "vue/compiler-sfc"
import { loadSfcSetup } from "./helpers/sfc-setup.mjs"

test("四个主页面使用统一画布和对应的导航选中项", () => {
  for (const [index, name] of ["index", "class", "messages", "profile"].entries()) {
    const file = new URL("../src/pages/" + name + "/index.vue", import.meta.url)
    const { template } = parse(readFileSync(file, "utf8")).descriptor
    assert.match(template.content, /background="var\(--color-identity-dna-canvas-light\)"/)
    assert.match(template.content, new RegExp('<BottomNav :active="' + index + '"'))
  }
})

test("我的页面区分班级总人数和今日实际出勤，未知总数不显示虚假零值", () => {
  const file = new URL("../src/pages/profile/index.vue", import.meta.url)
  const api = loadSfcSetup(file, { imports: {
    vue, "@dcloudio/uni-app": { onLoad() {} },
    "@/utils/auth": { getUser: () => ({}) },
    "@/utils/dedicatedSession.mjs": { teacherSession:null },
    "@/utils/dedicatedBrand.mjs": { school:null },
    "@/utils/login": {}, "@/api/http": {}, "@/api/teacher-home": {},
    "@/components/PageShell.vue": {}, "@/components/BottomNav.vue": {}
  } }).setup()
  api.overview.value = { class_name: "小一班", student_count: 1, attendance: { present: 0 } }
  assert.equal(api.classMetaText.value, "小一班 · 班级共 1 人")
  assert.equal(api.stats.value.present, 0)
  api.overview.value.student_count = 0
  assert.equal(api.classMetaText.value, "小一班 · 班级共 0 人")
  delete api.overview.value.student_count
  assert.equal(api.classMetaText.value, "小一班")
})

test("非消息页读取服务端全量角标，消息页直接使用传入值", async () => {
  const file = new URL("../src/components/BottomNav.vue", import.meta.url)
  let mounted, shown, requests = 0
  const {component} = loadSfcSetup(file, { imports: {
    vue: { ...vue, onMounted(fn) { mounted = fn } },
    "@/utils/nav": { goTab() {} },
    "@dcloudio/uni-app": { onPageShow(fn) { shown = fn } },
    "@/api/messages": { async fetchTeacherMessages(params) {
      requests++
      assert.deepEqual(params, {page: 1, page_size: 1})
      return { data: { unread_count: 6 } }
    } }
  } })
  const nav = component.setup({unreadCount: null}, { expose() {} })
  await Promise.all([mounted(), shown()])
  assert.equal(nav.count.value, 6)
  const inbox = component.setup({unreadCount: 0}, { expose() {} })
  await mounted()
  assert.equal(inbox.count.value, 0)
  assert.equal(requests, 1)
})

test("DNA 导航使用本地图标，活动项随页面切换，保留消息角标", async () => {
  const file = new URL("../src/components/BottomNav.vue", import.meta.url)
  const { component } = loadSfcSetup(file, { imports: {
    vue, "@/utils/nav": { goTab() {} },
    "@dcloudio/uni-app": { onPageShow() {} },
    "@/api/messages": { fetchTeacherMessages() { throw Error("SSR should not fetch") } }
  } })
  const { descriptor } = parse(readFileSync(file, "utf8"))
  const id = "bottom-nav"
  const { code } = compileTemplate({
    id, filename: file.pathname, source: descriptor.template.content,
    compilerOptions: { mode: "function", bindingMetadata: compileScript(descriptor, { id }).bindings }
  })
  component.render = new Function("Vue", code)(vue)
  for (const active of [0, 1, 2, 3]) {
    const app = vue.createSSRApp(component, { active, unreadCount: 102 })
    const html = await renderToString(app)
    const paths = [...html.matchAll(/src="(\/static\/icons\/dna\/nav-[^"]+\.svg)"/g)].map(m => m[1])
    assert.equal(paths.length, 4)
    assert.match(html, /99\+/)
    for (const [i, path] of paths.entries()) {
      assert.equal(path.endsWith("-active.svg"), i === active)
      const svg = readFileSync(new URL("../src" + path, import.meta.url), "utf8")
      assert.match(svg, /<path /)
      assert.doesNotMatch(svg, /currentColor/)
    }
  }
})
