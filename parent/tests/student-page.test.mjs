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
const PAGE_FILE = join(HERE, "../src/pages/student/index.vue")
const source = readFileSync(PAGE_FILE, "utf8")
const { descriptor } = parse(source, { filename: PAGE_FILE })
const compiledScript = compileScript(descriptor, { id: "parent-student-page-test" })
const compiledPage = compiledScript.content
  .replace(/^import\s+[\s\S]*?\s+from\s+["'][^"']+["'];?\s*$/gm, "")
  .replace("export default", "return")
const templateSource = compileTemplate({
  source: descriptor.template.content,
  filename: PAGE_FILE,
  id: "parent-student-page-test",
  compilerOptions: { bindingMetadata: compiledScript.bindings }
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
function deferred() {
  let resolve
  let reject
  const promise = new Promise((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

const DnaPage = {
  props: ["bottomSpace", "maxWidth", "flushTop"],
  render() { return vue.h("main", this.$slots.default?.()) }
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
  props: ["state", "title", "description", "actionText"],
  emits: ["action"],
  render() {
    return vue.h("div", { class: `dna-state is-${this.state}` }, [
      vue.h("p", this.title),
      this.description ? vue.h("p", this.description) : null,
      this.actionText ? vue.h("button", this.actionText) : null
    ])
  }
}

const STUDENTS = [
  { id: 7, name: "乐乐", class_name: "小一班", relation: "mother" },
  { id: 8, name: "朵朵", class_name: "小二班", relation: "mother" }
]
const profileFor = (id) => ({
  id,
  name: id === 8 ? "朵朵" : "乐乐",
  avatar: "",
  gender: id === 8 ? 2 : 1,
  birthday: id === 8 ? "2021-03-05" : "2022-09-08",
  age: id === 8 ? "4岁" : "3岁",
  enroll_date: id === 8 ? "2024-09-01" : "2025-09-01",
  class_name: id === 8 ? "小二班" : "小一班",
  health_note: id === 8 ? "乙的备注" : "甲的备注",
  parents: id === 8 ? [] : [
    { id: 1, name: "李静", nickname: "李静", relation: "mother", relation_label: "妈妈", phone: "138****6721", avatar: "" },
    { id: 2, name: "王明", nickname: "王明", relation: "father", relation_label: "爸爸", phone: "139****9034", avatar: "" }
  ]
})

function createStudentHarness(t, overrides = {}) {
  let loadHandler, hideHandler, unloadHandler, showHandler
  let revision = 0
  let version = 1
  let currentSid = Object.prototype.hasOwnProperty.call(overrides, "initialSid") ? overrides.initialSid : 7
  const calls = []
  const toasts = []
  const previousUni = globalThis.uni
  globalThis.uni = {
    showToast(options) { toasts.push(options) },
    navigateBack() { calls.push(["navigateBack"]) },
    reLaunch(options) { calls.push(["reLaunch", options]) }
  }
  t.after(() => {
    if (previousUni === undefined) delete globalThis.uni
    else globalThis.uni = previousUni
  })

  const fetchers = {
    ensureLogin: async () => { calls.push(["ensureLogin"]) },
    getSessionVersion: () => version,
    getToken: () => "dummy",
    getSelectionRevision: () => revision,
    getCurrentStudentId: () => currentSid,
    setCurrentStudentId: (id) => { currentSid = Number(id) || null; calls.push(["setCurrentStudentId", currentSid]) },
    fetchStudents: async () => {
      calls.push(["fetchStudents"])
      return { data: { list: overrides.students || STUDENTS } }
    },
    fetchStudentProfile: async (id) => {
      calls.push(["fetchStudentProfile", id])
      if (overrides.fetchStudentProfile) return overrides.fetchStudentProfile(id)
      return { data: profileFor(id) }
    },
    updateStudentProfile: async (id, data) => {
      calls.push(["updateStudentProfile", id, data])
      if (overrides.updateStudentProfile) return overrides.updateStudentProfile(id, data)
      return { data: { id, ...data, updated_at: "2026-12-10T00:00:00Z" } }
    },
    fetchHealthRecords: async () => ({ data: { list: [] } }),
    unbindStudent: async () => ({ data: {} }),
    formatDateOnly: (value) => value || "",
    formatMonthDayWeekday: (value) => value || "",
    createMediaErrorHandler: () => () => {},
    PageShell: { render() { return vue.h("main", this.$slots.default?.()) } },
    ...overrides.fetchers
  }
  const bindings = {
    ...vueBindings,
    onLoad(handler) { loadHandler = handler },
    onShow(handler) { showHandler = handler },
    onHide(handler) { hideHandler = handler },
    onUnload(handler) { unloadHandler = handler },
    DnaPage,
    DnaCard,
    DnaButton,
    DnaStateBlock,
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
    render,
    load: async (query = {}) => { loadHandler?.(query); await flush() },
    show: async () => { showHandler?.(); await flush() },
    hide: () => hideHandler?.(),
    unload: () => unloadHandler?.(),
    changeSession: () => { version++ },
    changeSelection: () => { revision++ },
    currentSid: () => currentSid
  }
}

for (const exit of ["hide", "unload", "changeSession", "changeSelection"]) {
  test("档案迟到不能覆盖当前选择 " + exit, async t => {
    const pending = deferred()
    const h = createStudentHarness(t, { fetchers: { fetchStudents: async () => pending.promise } })
    await h.load({ student_id: "8" })
    h[exit]()
    pending.resolve({ data: { list: STUDENTS } })
    await flush()
    assert.equal(h.currentSid(), 7)
    assert.equal(h.calls.some(([name]) => name === "fetchStudentProfile"), false)
    if (exit === "hide") {
      await h.show()
      assert.match(await h.render(), /朵朵/)
    }
  })
}

test("档案在途时离开并更换会话，再次显示不自动采纳原路由孩子", async t => {
  const pending = deferred()
  const h = createStudentHarness(t, { fetchers: { fetchStudents: async () => pending.promise } })
  await h.load({ student_id: "8" })
  h.hide()
  h.changeSession()
  await h.show()
  pending.resolve({ data: { list: STUDENTS } })
  await flush()
  assert.equal(h.currentSid(), 7)
  assert.equal(h.calls.some(([name]) => name === "fetchStudentProfile"), false)
})

test("档案加载核验前不切换孩子，旧档案不能保存新会话的健康备注", async t => {
  const pending = deferred()
  const h = createStudentHarness(t, { fetchStudentProfile: async () => pending.promise })
  await h.load({ student_id: "8" })
  assert.equal(h.currentSid(), 7)
  pending.resolve({ data: profileFor(8) })
  await flush()
  assert.equal(h.currentSid(), 8)
  h.api.openHealthEdit()
  h.api.healthDraft.value = "合成数据"
  h.changeSession()
  await h.api.saveHealthNote()
  assert.equal(h.calls.some(([name]) => name === "updateStudentProfile"), false)
})

test("路由 student_id 优先于本地选择，B 档案与保存上下文都落到 B", async (t) => {
  const harness = createStudentHarness(t, { initialSid: 7 })
  await harness.load({ student_id: "8" })

  assert.ok(harness.calls.some(([name, id]) => name === "fetchStudentProfile" && id === 8))
  assert.equal(harness.currentSid(), 8)
  assert.match(await harness.render(), /朵朵/)

  harness.api.openHealthEdit()
  harness.api.healthDraft.value = "朵朵的新备注"
  await harness.api.saveHealthNote()
  assert.ok(harness.calls.some(([name, id, data]) =>
    name === "updateStudentProfile" && id === 8 && data.health_note === "朵朵的新备注"
  ))
})

test("非法或未绑定路由孩子失败关闭，不请求档案", async (t) => {
  for (const query of [{ student_id: "abc" }, { student_id: "1.0" }, { student_id: "1e2" }, { student_id: "0x10" }, { student_id: "999" }]) {
    const harness = createStudentHarness(t)
    await harness.load(query)
    assert.equal(harness.calls.some(([name]) => name === "fetchStudentProfile"), false)
    assert.match(await harness.render(), /无权查看该孩子的档案|无效的孩子信息/)
  }
})

test("多孩家庭没有路由或本地选择时不回退首孩", async (t) => {
  const harness = createStudentHarness(t, { initialSid: null })
  await harness.load()
  assert.equal(harness.calls.some(([name]) => name === "fetchStudentProfile"), false)
  assert.match(await harness.render(), /请选择孩子后查看档案/)
})

test("单孩家庭没有选择时自动解析唯一孩子", async (t) => {
  const harness = createStudentHarness(t, { initialSid: null, students: [STUDENTS[0]] })
  await harness.load()
  assert.ok(harness.calls.some(([name, id]) => name === "fetchStudentProfile" && id === 7))
  assert.equal(harness.currentSid(), 7)
})

test("陈旧家长身份的 403 不被误判为零孩子，也不清空当前选择", async (t) => {
  t.mock.method(console, "warn", () => {})
  const harness = createStudentHarness(t, {
    fetchers: {
      fetchStudents: async () => { throw Object.assign(new Error("stale parent"), { code: 40300 }) }
    }
  })
  await harness.load({ student_id: "7" })
  assert.equal(harness.currentSid(), 7)
  assert.doesNotMatch(await harness.render(), /还没有绑定孩子/)
  assert.match(await harness.render(), /无权查看该孩子的档案/)
})

test("首次加载展示联系人骨架，命中 contact-loading 状态", async (t) => {
  const pending = deferred()
  const harness = createStudentHarness(t, {
    fetchers: { fetchStudents: () => pending.promise }
  })
  harness.api.requestedStudentId.value = 7
  const loading = harness.api.loadData()
  const html = await harness.render()
  assert.match(html, /contact-skeleton/)
  assert.match(html, /正在加载幼儿档案/)
  pending.resolve({ data: { list: STUDENTS } })
  await loading
})

test("紧急联系人只展示真实脱敏数据，无拨号或维护入口", async (t) => {
  const harness = createStudentHarness(t)
  await harness.load({ student_id: "7" })
  const html = await harness.render()

  assert.match(html, /紧急联系人/)
  assert.match(html, /妈妈 · 李静/)
  assert.match(html, /138\*\*\*\*6721/)
  assert.doesNotMatch(html, /13800099701|拨打|编辑联系人|删除联系人|新增联系人/)
  assert.doesNotMatch(source, /unbindStudent|fetchHealthRecords|最近晨检|已绑定的孩子/)
})

test("无联系人时显示中性不可用，不编造数据", async (t) => {
  const harness = createStudentHarness(t)
  await harness.load({ student_id: "8" })
  const html = await harness.render()
  assert.match(html, /暂无紧急联系人信息/)
  assert.doesNotMatch(html, /妈妈 ·|爸爸 ·|\d{3}\*{4}\d{4}/)
})

test("联系人查询失败时仅降级联系人区，可重试而不拖垮档案", async (t) => {
  let profileCalls = 0
  const harness = createStudentHarness(t, {
    fetchers: {
      fetchStudentProfile: async (id) => {
        profileCalls += 1
        return { data: { ...profileFor(id), parents: [], contacts_status: "unavailable" } }
      }
    }
  })
  await harness.load({ student_id: "7" })
  const html = await harness.render()
  assert.match(html, /乐乐/)
  assert.match(html, /联系人信息暂不可用/)
  assert.match(html, /重试/)
  await harness.api.handleRetry()
  assert.equal(profileCalls, 2)
})

test("健康备注保存失败时保留编辑层并显示可重试错误", async (t) => {
  t.mock.method(console, "warn", () => {})
  const harness = createStudentHarness(t, {
    updateStudentProfile: async () => { throw new Error("network") }
  })
  await harness.load({ student_id: "8" })
  harness.api.openHealthEdit()
  harness.api.healthDraft.value = "新备注"
  await harness.api.saveHealthNote()

  assert.equal(harness.api.healthEditing.value, true)
  assert.match(await harness.render(), /保存失败，请重试/)
})

test("27 页使用批准 DNA B 组件与 token，不保留旧 PageShell/暖阴影", () => {
  assert.match(source, /import DnaPage from "@\/dna\/DnaPage\.vue"/)
  assert.match(source, /import DnaCard from "@\/dna\/DnaCard\.vue"/)
  assert.match(source, /import DnaButton from "@\/dna\/DnaButton\.vue"/)
  assert.match(source, /import DnaStateBlock from "@\/dna\/DnaStateBlock\.vue"/)
  assert.doesNotMatch(source, /PageShell|\$color-brand-primary|\$shadow-(sm|md|lg)/)
  assert.doesNotMatch(source, /#[0-9a-f]{3,8}\b|rgba?\(/i)
})

test("更新 API 强制使用页面校验后的 student_id，调用方不能用 body 覆盖", async () => {
  const apiSource = readFileSync(join(HERE, "../src/api/parent-student.js"), "utf8")
    .replace(/^import\s+[\s\S]*?\s+from\s+["'][^"']+["'];?\s*$/gm, "")
    .replace(/^export /gm, "")
  const requests = []
  const requestWithAuth = async (options) => {
    requests.push(options)
    return { data: {} }
  }
  const updateStudentProfile = new Function("requestWithAuth", `${apiSource}\nreturn updateStudentProfile`)(requestWithAuth)

  await updateStudentProfile(8, { health_note: "新备注", student_id: 7 })

  assert.equal(requests.length, 1)
  assert.deepEqual(requests[0].data, { health_note: "新备注", student_id: 8 })
})

test("ADR-0009 安全例外与学生档案契约引用同一批准口径", () => {
  const adr = readFileSync(join(HERE, "../../docs/adr/0009-miniprogram-api-backward-compatibility.md"), "utf8")
  const contract = readFileSync(join(HERE, "../../backend/api/api-parent/09-student.md"), "utf8")
  assert.match(adr, /#290.*H12\/G12/)
  assert.match(adr, /#302\/G12/)
  assert.match(adr, /#307/)
  assert.match(adr, /fail closed/)
  assert.match(contract, /ADR-0009 安全例外/)
  assert.match(contract, /#290 H12\/G12、#302\/G12 与 #307/)
  assert.match(contract, /多孩客户端省略 `student_id` 时立即失败关闭/)
})
