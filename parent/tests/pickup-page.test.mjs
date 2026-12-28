import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { compileScript, compileTemplate, parse } from "@vue/compiler-sfc"
import * as vue from "vue"
import { renderToString } from "@vue/server-renderer"

import { relationLabel } from "../src/utils/relation.js"
import * as time from "../src/utils/time.js"
import * as pickup from "../src/utils/pickup.mjs"
import * as auth from "../src/utils/auth.js"
import * as selection from "../src/utils/currentStudent.js"

const vueBindings = Object.fromEntries(
  Object.entries(vue).filter(([key]) => /^[A-Za-z_$][\w$]*$/.test(key))
)

const HERE = dirname(fileURLToPath(import.meta.url))
const PAGE_FILE = join(HERE, "../src/pages/pickup/index.vue")
const { descriptor } = parse(readFileSync(PAGE_FILE, "utf8"), { filename: PAGE_FILE })
const compiledScript = compileScript(descriptor, { id: "parent-pickup-page-test" })
const compiledPage = compiledScript.content
  .replace(/^import\s+[\s\S]*?\s+from\s+["'][^"']+["'];?\s*$/gm, "")
  .replace("export default", "return")
const templateSource = compileTemplate({
  source: descriptor.template.content,
  filename: PAGE_FILE,
  id: "parent-pickup-page-test",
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

const TODAY = "2026-12-04"
const at = (year, month, day, hour, minute) => new Date(year, month - 1, day, hour, minute).toISOString()
const todayFixture = {
  state: "in_park",
  state_label: "在园中",
  pickup_deadline: "17:00",
  in_park_minutes: null,
  is_abnormal: false,
  timeline: [{
    id: 1,
    type: 1,
    type_label: "送入",
    recorded_at: at(2026, 12, 4, 7, 52),
    pickup_name: "妈妈",
    method_label: "已核验"
  }]
}
const designationFixture = {
  state: "active",
  person: { id: 11, name: "王磊", relation: "father", review_status_label: "已通过" }
}
const personsFixture = [
  { id: 10, name: "李静", relation: "mother", phone: "13800000000", review_status_label: "已通过" },
  { id: 11, name: "王磊", relation: "father", phone: "13900000000", review_status_label: "已通过" }
]
const recordsFixture = [
  { id: 20, date: TODAY, type: 1, type_label: "送入", recorded_at: at(2026, 12, 4, 7, 52), pickup_name: "妈妈", pickup_relation: "mother", is_abnormal: false },
  { id: 21, date: "2026-12-03", type: 2, type_label: "接走", recorded_at: at(2026, 12, 3, 17, 12), pickup_name: "王磊", pickup_relation: "father", is_abnormal: false }
]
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

const DnaPage = {
  render() { return vue.h("main", this.$slots.default?.()) }
}
const PageShell = {
  render() { return vue.h("main", this.$slots.default?.()) }
}
const DnaCard = {
  props: ["padded", "customClass"],
  render() {
    return vue.h("section", { class: this.customClass }, this.$slots.default?.())
  }
}
const DnaButton = {
  props: ["type", "size", "block", "disabled"],
  emits: ["click"],
  render() {
    return vue.h("button", { disabled: this.disabled }, this.$slots.default?.())
  }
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

function createPickupHarness(t, overrides = {}) {
  const cache = new Map()
  const syncedStudents = []
  let showHandler
  let hideHandler
  let unloadHandler
  let pullHandler
  const calls = []
  const toasts = []
  const modals = []
  const navigations = []
  const tabCalls = []
  const timerCalls = []
  const previousUni = globalThis.uni
  const uniMock = {
    getStorageSync: key => cache.get(key) ?? "",
    setStorageSync(key, value) { cache.set(key, value) },
    removeStorageSync(key) { cache.delete(key) },
    showToast(options) { toasts.push(options) },
    showModal(options) { modals.push(options) },
    navigateTo(options) { navigations.push(options) },
    stopPullDownRefresh() { calls.push(["stopPullDownRefresh"]) }
  }
  globalThis.uni = uniMock
  auth.setToken("dummy-session")
  auth.setUser({ id: 1, roles: [{ kindergarten_id: 2 }] })
  selection.setCurrentStudentId("initialSid" in overrides ? overrides.initialSid : 7)
  t.mock.method(globalThis, "setInterval", (handler, delay) => {
    timerCalls.push(["set", handler, delay])
    return 1
  })
  t.mock.method(globalThis, "clearInterval", (timer) => {
    timerCalls.push(["clear", timer])
  })
  t.after(() => {
    if (previousUni === undefined) delete globalThis.uni
    else globalThis.uni = previousUni
  })

  const fetchers = {
    fetchParentHomeOverview: async (requestedSid) => {
      calls.push(["overview", requestedSid])
      return {
        data: {
          date: TODAY,
          current_student: { id: requestedSid, name: "乐乐", class_name: "小一班" }
        }
      }
    },
    fetchPickupToday: async (studentId) => {
      calls.push(["today", studentId])
      return { data: todayFixture }
    },
    fetchDesignatedPerson: async (studentId) => {
      calls.push(["designation", studentId])
      return { data: designationFixture }
    },
    fetchAuthorizedPersons: async (studentId) => {
      calls.push(["persons", studentId])
      return { data: { list: personsFixture, total: personsFixture.length } }
    },
    fetchAllAuthorizedPersons: async (studentId) => {
      calls.push(["allPersons", studentId])
      return { list: personsFixture, total: personsFixture.length }
    },
    fetchPickupRecords: async (params) => {
      calls.push(["records", params.student_id])
      return { data: { list: recordsFixture } }
    },
    designatePickupPerson: async (personId, studentId) => {
      calls.push(["designate", personId, studentId])
      return { data: {} }
    },
    fetchGrowthFeed: async () => ({ data: { list: [] } }),
    ...overrides.fetchers
  }

  const bindings = {
    ...vueBindings,
    onShow(handler) { showHandler = handler },
    onHide(handler) { hideHandler = handler },
    onUnload(handler) { unloadHandler = handler },
    onPullDownRefresh(handler) { pullHandler = handler },
    ensureLogin: async () => {},
    ...auth,
    ...selection,
    syncCurrentStudentFromOverview: (data) => {
      syncedStudents.push(data?.current_student?.id)
      selection.syncCurrentStudentFromOverview(data)
    },
    syncTabBar: (index) => tabCalls.push(index),
    relationLabel,
    formatClock: time.formatClock,
    formatDateLabel: time.formatDateLabel,
    ...pickup,
    DnaPage,
    DnaCard,
    DnaButton,
    DnaStateBlock,
    PageShell,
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
    tabCalls,
    timerCalls,
    syncedStudents,
    setSid: selection.setCurrentStudentId,
    currentSid: selection.getCurrentStudentId,
    render,
    load: async () => {
      await showHandler?.()
      await flush()
    },
    show: () => showHandler?.(),
    hide: () => hideHandler?.(),
    unload: () => unloadHandler?.(),
    pull: () => pullHandler?.()
  }
}

test("接送页按 overview 先行加载，并以 B 卡片结构渲染在园、指定与管理入口", async (t) => {
  t.mock.method(console, "warn", () => {})
  const harness = createPickupHarness(t)

  await harness.show()
  await flush()
  const html = await harness.render()

  assert.deepEqual(harness.calls.slice(0, 4).map(([name]) => name), [
    "overview",
    "today",
    "designation",
    "persons"
  ])
  for (const [, studentId] of harness.calls.filter(([name]) => name !== "overview" && name !== "stopPullDownRefresh")) {
    assert.equal(studentId, 7)
  }
  assert.deepEqual(harness.tabCalls, [2])
  assert.match(html, /乐乐 · 小一班/)
  assert.match(html, /在园中/)
  assert.match(html, /王磊/)
  assert.match(html, /class="designate-rel">爸爸 · 已通过/)
  assert.match(html, /接送码已就绪/)
  assert.match(html, /出示接送码/)
  assert.equal(html.match(/出示接送码/g)?.length, 1)
  assert.match(html, /class="credential-summary"/)
  assert.match(html, /今日接走人/)
  assert.doesNotMatch(html, /icon-qr\.svg/)
  assert.match(html, /可接送人 · 历史记录/)
  assert.doesNotMatch(html, /12月3日/)
  assert.doesNotMatch(html, /class="history"/)
  assert.match(html, /class="status-card"/)
  assert.match(html, /class="designate-card"/)
  assert.match(html, /class="code-card"/)
  assert.match(html, /class="manage-row"/)
  assert.ok(html.indexOf("status-card") < html.indexOf("designate-card"))
  assert.ok(html.indexOf("designate-card") < html.indexOf("code-card"))
  assert.ok(html.indexOf("code-card") < html.indexOf("manage-row"))
})

test("未指定时只保留一个主行动：指定今日接走人", async (t) => {
  t.mock.method(console, "warn", () => {})
  const harness = createPickupHarness(t, {
    fetchers: {
      fetchDesignatedPerson: async () => ({ data: { state: "none" } })
    }
  })

  await harness.load()
  const html = await harness.render()

  assert.equal(harness.api.primaryAction.value.kind, "designate")
  assert.match(html, /指定今日接走人/)
  assert.doesNotMatch(html, /去指定/)
  assert.doesNotMatch(html, /出示接送码/)
})

test("指定人姓名与关系标签相同时不重复渲染关系", async (t) => {
  t.mock.method(console, "warn", () => {})
  const harness = createPickupHarness(t, {
    fetchers: {
      fetchDesignatedPerson: async () => ({
        data: { state: "active", person: { id: 11, name: "爸爸", relation: "father", review_status_label: "已通过" } }
      })
    }
  })

  await harness.load()
  const html = await harness.render()

  assert.match(html, /class="designate-name">爸爸/)
  assert.doesNotMatch(html, /class="designate-rel"/)
  assert.doesNotMatch(html, /爸爸 爸爸/)
})

test("接送页复用 Phase 0 DNA 组件与 token，不保留本地 DNA 变量、raw rgba 或卡片阴影", () => {
  const source = readFileSync(PAGE_FILE, "utf8")
  assert.match(source, /import DnaPage from "@\/dna\/DnaPage\.vue"/)
  assert.match(source, /import DnaCard from "@\/dna\/DnaCard\.vue"/)
  assert.match(source, /import DnaButton from "@\/dna\/DnaButton\.vue"/)
  assert.match(source, /import DnaStateBlock from "@\/dna\/DnaStateBlock\.vue"/)
  assert.match(source, /<DnaPage\b/)
  assert.match(source, /<DnaCard\b/)
  assert.match(source, /<DnaButton\b/)
  assert.match(source, /<DnaStateBlock\b/)
  assert.doesNotMatch(source, /PageShell|\$dna-[A-Za-z]/)
  assert.doesNotMatch(source, /rgba?\(/)
  assert.doesNotMatch(source, /box-shadow\s*:/)
  assert.doesNotMatch(source, /#(?:ece6d7|173220|ffffff)\b/i)
})

test("接送页交互控件满足 44px 命中区并保留对话框与选项语义", () => {
  const source = readFileSync(PAGE_FILE, "utf8")
  assert.doesNotMatch(source, /size="sm"/)
  assert.match(source, /min-width:\s*88rpx/)
  assert.match(source, /min-height:\s*88rpx/)
  assert.match(source, /aria-role="dialog"/)
  assert.match(source, /<button[\s\S]*?class="person-option"/)
  assert.match(source, /:aria-pressed=/)
  assert.match(source, /aria-label="打开接送管理，查看可接送人和历史记录"/)
})

test("未入园状态保留等待送入与可接时间，并允许提前指定和取码", async (t) => {
  t.mock.method(console, "warn", () => {})
  const harness = createPickupHarness(t, {
    fetchers: {
      fetchPickupToday: async () => ({
        data: { ...todayFixture, state: "not_arrived", state_label: "未入园", timeline: [] }
      })
    }
  })

  await harness.load()
  const html = await harness.render()

  assert.match(html, /未入园/)
  assert.match(html, /等待送入/)
  assert.match(html, /17:00 后可接/)
  assert.match(html, /王磊/)
  assert.match(html, /出示接送码/)
  assert.doesNotMatch(html, /在园中/)
  assert.equal(harness.api.canDesignate.value, true)
  assert.equal(harness.api.canShowCode.value, true)
  assert.equal(harness.api.primaryAction.value.kind, "code")

  harness.api.goQRCode()
  harness.api.openDesignateSheet()
  await flush()
  harness.api.handleDesignate(personsFixture[0])

  assert.equal(harness.api.sheetOpen.value, true)
  assert.equal(harness.modals.length, 1)
  assert.equal(harness.navigations.length, 1)
  assert.match(harness.navigations[0].url, /pages\/pickup\/qrcode/)
})

test("已接走状态隐藏指定与二维码，只保留失效说明和成长入口", async (t) => {
  t.mock.method(console, "warn", () => {})
  const harness = createPickupHarness(t, {
    fetchers: {
      fetchPickupToday: async () => ({
        data: {
          ...todayFixture,
          state: "picked_up",
          state_label: "已接走",
          in_park_minutes: 560,
          timeline: [
            ...todayFixture.timeline,
            { id: 2, type: 2, type_label: "接走", recorded_at: at(2026, 12, 4, 17, 12), pickup_name: "妈妈", method_label: "已核验" }
          ]
        }
      })
    }
  })

  await harness.load()
  const html = await harness.render()

  assert.match(html, /已接走/)
  assert.match(html, /9小时20分/)
  assert.match(html, /今日接送码已失效/)
  assert.match(html, /看看今天的成长记录/)
  assert.equal(harness.api.primaryAction.value.kind, "growth")
  assert.doesNotMatch(html, /class="designate-card"/)
  assert.doesNotMatch(html, /出示接送码/)
})

test("未知今日状态禁用接送码与指定操作，不回落成未指定", async (t) => {
  t.mock.method(console, "warn", () => {})
  const harness = createPickupHarness(t, {
    fetchers: {
      fetchPickupToday: async () => ({ data: { ...todayFixture, state: "mystery", state_label: "未知状态" } })
    }
  })

  await harness.load()
  const html = await harness.render()
  harness.api.goQRCode()
  harness.api.openDesignateSheet()
  harness.api.handleDesignate(personsFixture[0])

  assert.match(html, /状态暂不可用/)
  assert.match(html, /今日状态暂不可用/)
  assert.equal(harness.api.primaryAction.value.kind, "retry-today")
  assert.doesNotMatch(html, /出示接送码/)
  assert.doesNotMatch(html, /还没指定今天接走人/)
  assert.equal(harness.api.sheetOpen.value, false)
  assert.equal(harness.modals.length, 0)
  assert.equal(harness.navigations.length, 0)
  assert.equal(harness.calls.some(([name]) => name === "designate"), false)
  assert.ok(harness.toasts.some((toast) => /状态暂不可用/.test(toast.title)))
})

// TC-NEW-PKU-212 成长请求在途时切孩/代际变化，旧响应不得导航旧孩子记录或弹旧孩子错误。
test("成长请求迟到且已切孩时不导航旧孩子记录", async (t) => {
  t.mock.method(console, "warn", () => {})
  const pending = deferred()
  const harness = createPickupHarness(t, {
    fetchers: {
      fetchPickupToday: async () => ({ data: { ...todayFixture, state: "picked_up", state_label: "已接走" } }),
      fetchGrowthFeed: async () => pending.promise
    }
  })

  await harness.load()
  const navigating = harness.api.goGrowth()
  await flush()
  harness.setSid(8)
  await harness.api.loadData()
  pending.resolve({ data: { list: [{ id: 99, date: TODAY }] } })
  await navigating

  assert.equal(harness.navigations.length, 0)
})

test("成长请求切孩后失败不弹旧孩子错误 toast", async (t) => {
  t.mock.method(console, "warn", () => {})
  const pending = deferred()
  const harness = createPickupHarness(t, {
    fetchers: {
      fetchPickupToday: async () => ({ data: { ...todayFixture, state: "picked_up", state_label: "已接走" } }),
      fetchGrowthFeed: async (_params, options) => {
        if (!options?.silent) harness.toasts.push({ title: "旧孩子请求失败", icon: "none" })
        return pending.promise
      }
    }
  })

  await harness.load()
  const navigating = harness.api.goGrowth()
  await flush()
  harness.setSid(8)
  await harness.api.loadData()
  pending.reject(Object.assign(new Error("旧孩子请求失败"), { code: 50000 }))
  await navigating

  assert.equal(harness.navigations.length, 0)
  assert.equal(harness.toasts.length, 0)
})

test("成长请求在页面隐藏后返回不得导航", async (t) => {
  t.mock.method(console, "warn", () => {})
  const pending = deferred()
  const harness = createPickupHarness(t, {
    fetchers: {
      fetchPickupToday: async () => ({ data: { ...todayFixture, state: "picked_up", state_label: "已接走" } }),
      fetchGrowthFeed: async () => pending.promise
    }
  })

  await harness.load()
  const navigating = harness.api.goGrowth()
  await flush()
  harness.hide()
  pending.resolve({ data: { list: [{ id: 99, date: TODAY }] } })
  await navigating

  assert.equal(harness.navigations.length, 0)
})

test("成长请求在页面卸载后失败不得弹 toast", async (t) => {
  t.mock.method(console, "warn", () => {})
  const pending = deferred()
  const harness = createPickupHarness(t, {
    fetchers: {
      fetchPickupToday: async () => ({ data: { ...todayFixture, state: "picked_up", state_label: "已接走" } }),
      fetchGrowthFeed: async () => pending.promise
    }
  })

  await harness.load()
  const navigating = harness.api.goGrowth()
  await flush()
  harness.unload()
  pending.reject(Object.assign(new Error("页面已卸载"), { code: 50000 }))
  await navigating

  assert.equal(harness.navigations.length, 0)
  assert.equal(harness.toasts.length, 0)
})

test("当前孩子成长请求失败仍保留一条错误 toast", async (t) => {
  t.mock.method(console, "warn", () => {})
  const harness = createPickupHarness(t, {
    fetchers: {
      fetchPickupToday: async () => ({ data: { ...todayFixture, state: "picked_up", state_label: "已接走" } }),
      fetchGrowthFeed: async (_params, options) => {
        if (!options?.silent) harness.toasts.push({ title: "成长记录加载失败", icon: "none" })
        throw Object.assign(new Error("成长记录加载失败"), { code: 50000 })
      }
    }
  })

  await harness.load()
  await harness.api.goGrowth()

  assert.equal(harness.navigations.length, 0)
  assert.equal(harness.toasts.length, 1)
  assert.equal(harness.toasts[0].title, "成长记录加载失败")
})

test("指定抽屉展示有效授权人，更换时明确警告旧接送码失效", async (t) => {
  t.mock.method(console, "warn", () => {})
  const harness = createPickupHarness(t)

  await harness.load()
  harness.api.openDesignateSheet()
  await flush()
  const sheetHtml = await harness.render()

  assert.match(sheetHtml, /选择今天接走的人/)
  assert.match(sheetHtml, /李静/)
  assert.match(sheetHtml, /王磊/)
  assert.match(sheetHtml, /is-current/)
  assert.ok(harness.calls.some(([name, studentId]) => name === "allPersons" && studentId === 7))

  harness.api.handleDesignate(personsFixture[0])
  assert.equal(harness.modals.length, 1)
  assert.equal(harness.modals[0].title, "更换今日接走人")
  assert.match(harness.modals[0].content, /接送码会失效/)

  await harness.modals[0].success({ confirm: true })
  await flush()
  assert.ok(harness.calls.some(([name, personId, studentId]) => name === "designate" && personId === 10 && studentId === 7))
  assert.equal(harness.api.sheetOpen.value, false)
  assert.equal(harness.api.actingId.value, null)
})

test("甲未指定时后台切到乙，旧入口不打开乙的名单，复核乙后需重新选择并提示旧码失效", async (t) => {
  const harness = createPickupHarness(t, {
    fetchers: {
      fetchParentHomeOverview: async id => ({
        data: { current_student: { id, name: id === 7 ? "甲" : "乙" }, students: [{ id: 7 }, { id: 8 }] }
      }),
      fetchDesignatedPerson: async id => ({ data: id === 7 ? { state: "none" } : designationFixture })
    }
  })
  await harness.load()
  assert.match(await harness.render(), /甲.*指定今日接走人/)
  harness.setSid(8)
  await harness.api.handlePrimaryAction()
  await flush()
  if (harness.api.sheetOpen.value) {
    harness.api.handleDesignate(harness.api.sheetPersons.value[0])
    await harness.modals[0]?.success({ confirm: true })
  }
  assert.deepEqual(harness.calls.filter(([name]) => name === "designate" || name === "allPersons"), [])
  assert.equal(harness.modals.length, 0)
  assert.match(await harness.render(), /乙.*王磊/)

  harness.api.openDesignateSheet()
  await flush()
  harness.api.handleDesignate(harness.api.sheetPersons.value[0])
  assert.match(harness.modals[0].content, /接送码会失效/)
  await harness.modals[0].success({ confirm: true })
  assert.deepEqual(harness.calls.filter(([name]) => name === "designate"), [["designate", 10, 8]])
})

for (const [change, apply] of [
  ["切孩", () => selection.setCurrentStudentId(8)],
  ["切回原孩子", () => {
    selection.setCurrentStudentId(8)
    selection.setCurrentStudentId(7)
  }],
  ["会话更替", () => auth.setToken("dummy-next-session")],
  ["园所变化", () => auth.setUser({ id: 1, roles: [{ kindergarten_id: 3 }] })]
]) {
  test(`已打开的抽屉在${change}后不接受旧名单点击，须重新核验`, async t => {
    const harness = createPickupHarness(t)
    await harness.load()
    harness.api.openDesignateSheet()
    await flush()
    const person = harness.api.sheetPersons.value[0]
    apply()
    harness.api.handleDesignate(person)
    assert.equal(harness.modals.length, 0)
    assert.equal(harness.api.sheetOpen.value, false)
    assert.doesNotMatch(await harness.render(), /乐乐|王磊|李静/)
    await flush()
    assert.equal(harness.calls.filter(([name]) => name === "overview").length, 2)
    assert.match(await harness.render(), /出示接送码/)
  })
}

for (const stage of ["弹窗", "预检"]) {
  test(`指定${stage}期间切孩再切回，旧确认不提交也不沿用旧名单`, async t => {
    const preflight = deferred()
    let calls = 0
    const harness = createPickupHarness(t, { fetchers: {
      fetchPickupToday: async () => ++calls === 2 ? preflight.promise : { data: todayFixture }
    } })
    await harness.load()
    harness.api.openDesignateSheet()
    await flush()
    harness.api.handleDesignate(harness.api.sheetPersons.value[0])
    const confirm = () => harness.modals[0].success({ confirm: true })
    const pending = stage === "预检" ? confirm() : null
    harness.setSid(8)
    harness.setSid(7)
    preflight.resolve({ data: todayFixture })
    await (pending || confirm())
    await flush()
    assert.equal(harness.calls.some(([name]) => name === "designate"), false)
    assert.equal(harness.api.sheetOpen.value, false)
    assert.equal(harness.toasts.length, 0)
    assert.match(await harness.render(), /出示接送码/)
  })
}

for (const leave of ["hide", "unload"]) {
  test(`接送页 ${leave} 后旧预检不得提交，重新进入可正常指定`, async t => {
    const delayed = deferred()
    let requests = 0
    const harness = createPickupHarness(t, { fetchers: {
      fetchPickupToday: async () => ++requests === 2 ? delayed.promise : { data: todayFixture }
    } })
    const confirm = async () => {
      harness.api.openDesignateSheet()
      await flush()
      harness.api.handleDesignate(harness.api.sheetPersons.value[0])
      return harness.modals.at(-1).success({ confirm: true })
    }
    await harness.load()
    const pending = confirm()
    await flush()
    harness[leave]()
    delayed.resolve({ data: todayFixture })
    await pending
    assert.equal(harness.calls.some(([name]) => name === "designate"), false)
    assert.equal(harness.api.sheetOpen.value, false)
    assert.equal(harness.toasts.length, 0)
    if (leave === "hide") {
      await harness.load()
      await confirm()
      assert.deepEqual(harness.calls.filter(([name]) => name === "designate"), [["designate", 10, 7]])
    }
  })
}

for (const result of ["成功", "SESSION_CHANGED"]) {
  test(`概览在途切孩再切回，旧请求返回${result}时重新拉取最新身份`, async t => {
    const pending = deferred()
    let calls = 0
    const harness = createPickupHarness(t, { fetchers: {
      fetchParentHomeOverview: async id => ++calls === 1 ? pending.promise :
        { data: { current_student: { id, name: "新抬头" } } }
    } })
    await harness.load()
    harness.setSid(8)
    harness.setSid(7)
    if (result === "成功") pending.resolve({ data: { current_student: { id: 7, name: "旧抬头" } } })
    else pending.reject({ code: "SESSION_CHANGED" })
    await flush()
    assert.deepEqual(harness.syncedStudents, [7])
    assert.match(await harness.render(), /新抬头/)
    assert.doesNotMatch(await harness.render(), /旧抬头/)
  })
}

for (const [resource, fetcher, recovered] of [
  ["今日状态", "fetchPickupToday", { data: todayFixture }],
  ["今日指定", "fetchDesignatedPerson", { data: designationFixture }],
  ["授权摘要", "fetchAuthorizedPersons", { data: { list: personsFixture, total: 2 } }],
  ["抽屉名单", "fetchAllAuthorizedPersons", { list: personsFixture, total: 2 }]
]) {
  test(`${resource}在途切孩，旧拒绝不得误伤新页面并自动按新选择恢复`, async t => {
    const pending = deferred()
    const harness = createPickupHarness(t, { fetchers: {
      [fetcher]: async id => id === 7 ? pending.promise : recovered
    } })
    await harness.load()
    if (fetcher === "fetchAllAuthorizedPersons") harness.api.openDesignateSheet()
    harness.setSid(8)
    pending.reject({ code: 40300, message: "甲已失效" })
    await flush()
    assert.deepEqual(harness.syncedStudents, [7, 8])
    assert.equal(harness.api.sheetOpen.value, false)
    assert.equal(harness.api.loading.value, false)
    assert.match(await harness.render(), /出示接送码/)
    assert.doesNotMatch(await harness.render(), /甲已失效|选择今天接走的人/)
  })
}

test("授权失效的复核在切孩后才拒绝，不能撤下新孩子的信息", async t => {
  t.mock.method(console, "warn", () => {})
  const recheck = deferred()
  let calls = 0
  const harness = createPickupHarness(t, { fetchers: {
    fetchParentHomeOverview: async id => ++calls === 2 ? recheck.promise :
      { data: { current_student: { id, name: id === 7 ? "甲" : "乙" } } },
    designatePickupPerson: async () => { throw { code: 40300, message: "甲的授权失效" } }
  } })
  await harness.load()
  harness.api.openDesignateSheet()
  await flush()
  harness.api.handleDesignate(harness.api.sheetPersons.value[0])
  const pending = harness.modals[0].success({ confirm: true })
  await flush()
  harness.setSid(8)
  await harness.pull()
  recheck.reject({ code: "SESSION_CHANGED" })
  await pending
  assert.match(await harness.render(), /乙.*出示接送码/)
  assert.doesNotMatch(await harness.render(), /甲的授权失效/)
})

for (const [reason, leave] of [
  ["隐藏", harness => harness.hide()],
  ["退出登录", () => auth.clearAuth()],
  ["会话改变", () => auth.setToken("dummy-next-session")]
]) {
  test(`指定已提交后${reason}，迟到成功不得回填、提示或在后台重发`, async t => {
    const post = deferred()
    const harness = createPickupHarness(t, { fetchers: { designatePickupPerson: () => post.promise } })
    await harness.load()
    harness.api.openDesignateSheet()
    await flush()
    harness.api.handleDesignate(harness.api.sheetPersons.value[0])
    const pending = harness.modals[0].success({ confirm: true })
    await flush()
    leave(harness)
    post.resolve({ data: { person: { name: "迟到接走人" } } })
    await pending
    await flush()
    assert.deepEqual(harness.toasts, [])
    assert.doesNotMatch(await harness.render(), /迟到接走人|选择今天接走的人/)
    assert.deepEqual(harness.calls.filter(([name]) => name === "overview").map(([, id]) => id),
      reason === "会话改变" ? [7, 7] : [7])
  })
}

for (const action of ["goQRCode", "goAuthorized", "goAddAuthorized", "goGrowth", "refreshToday", "refreshDesignation", "refreshSheetPersons"]) {
  test(`${action} 在选择变化后先复核，不沿用旧页面跳转或单独请求新孩子分区`, async t => {
    const harness = createPickupHarness(t, { fetchers: {
      fetchGrowthFeed: async () => ({ data: { list: [{ id: 99, date: TODAY }] } })
    } })
    await harness.load()
    harness.setSid(8)
    await harness.api[action]()
    await flush()
    assert.deepEqual(harness.navigations, [])
    assert.deepEqual(harness.syncedStudents, [7, 8])
    assert.deepEqual(harness.calls.filter(([, id]) => id === 8).map(([name]) => name),
      ["overview", "today", "designation", "persons"])
  })
}

test("已换到乙的抽屉后，不接受甲的迟到选人事件", async t => {
  const harness = createPickupHarness(t, { fetchers: {
    fetchAllAuthorizedPersons: async id => ({ list: id === 7 ? personsFixture : [{ id: 33, name: "乙的亲属" }] })
  } })
  await harness.load()
  harness.api.openDesignateSheet()
  await flush()
  const oldPerson = harness.api.sheetPersons.value[0]
  harness.setSid(8)
  await harness.pull()
  harness.api.openDesignateSheet()
  await flush()
  harness.api.handleDesignate(oldPerson)
  assert.equal(harness.modals.length, 0)
  assert.match(await harness.render(), /乙的亲属/)
})

test("已加载页面 overview 刷新失败时展示整页重试，不卡在禁用加载态", async (t) => {
  t.mock.method(console, "warn", () => {})
  let overviewCalls = 0
  const harness = createPickupHarness(t, {
    fetchers: {
      fetchParentHomeOverview: async (requestedSid) => {
        overviewCalls += 1
        if (overviewCalls > 1) throw new Error("network")
        return {
          data: {
            date: TODAY,
            current_student: { id: requestedSid, name: "乐乐", class_name: "小一班" }
          }
        }
      }
    }
  })

  await harness.load()
  await harness.api.loadData()
  const html = await harness.render()

  assert.equal(harness.api.showError.value, true)
  assert.equal(harness.api.loadError.value, "刷新失败，请稍后重试")
  assert.equal(harness.api.todayResolved.value, true)
  assert.equal(harness.api.designationResolved.value, true)
  assert.equal(harness.api.validResolved.value, true)
  assert.match(html, /刷新失败，请稍后重试/)
  assert.match(html, /重试/)
  assert.equal(harness.toasts.length, 0)
})

test("overview 刷新失败时关闭旧指定面板，错误与重试不被遮挡", async (t) => {
  t.mock.method(console, "warn", () => {})
  let overviewCalls = 0
  const harness = createPickupHarness(t, {
    fetchers: {
      fetchParentHomeOverview: async (requestedSid) => {
        overviewCalls += 1
        if (overviewCalls > 1) throw new Error("network")
        return {
          data: {
            date: TODAY,
            current_student: { id: requestedSid, name: "乐乐", class_name: "小一班" }
          }
        }
      }
    }
  })

  await harness.load()
  harness.api.openDesignateSheet()
  await flush()
  assert.equal(harness.api.sheetOpen.value, true)

  await harness.api.loadData()
  const html = await harness.render()

  assert.equal(harness.api.sheetOpen.value, false)
  assert.match(html, /刷新失败，请稍后重试/)
  assert.match(html, /重试/)
  assert.doesNotMatch(html, /选择今天接走的人/)
  assert.doesNotMatch(html, /李静/)
})

test("指定面板旧请求被 onShow 新代际取代后结束加载并提供重试", async (t) => {
  t.mock.method(console, "warn", () => {})
  const pending = deferred()
  let deferPersons = false
  const harness = createPickupHarness(t, {
    fetchers: {
      fetchAllAuthorizedPersons: async () => {
        if (deferPersons) return pending.promise
        return { list: personsFixture, total: personsFixture.length }
      }
    }
  })

  await harness.load()
  deferPersons = true
  harness.api.openDesignateSheet()
  await flush()
  assert.equal(harness.api.sheetLoading.value, true)

  harness.show()
  await flush()
  pending.resolve({ list: personsFixture, total: personsFixture.length })
  await flush()
  const html = await harness.render()

  assert.equal(harness.api.sheetLoading.value, false)
  assert.equal(harness.api.sheetError.value, "可接送人加载失败")
  assert.match(html, /可接送人加载失败/)
  assert.match(html, /重试/)
  assert.doesNotMatch(html, /正在加载可接送人/)
})

test("指定提交期间触发刷新时，成功后重拉最新接走人", async (t) => {
  t.mock.method(console, "warn", () => {})
  const pendingPost = deferred()
  let serverId = designationFixture.person.id
  const harness = createPickupHarness(t, {
    fetchers: {
      fetchDesignatedPerson: async () => ({
        data: serverId === personsFixture[0].id
          ? { state: "active", person: personsFixture[0] }
          : designationFixture
      }),
      designatePickupPerson: async (personId) => {
        await pendingPost.promise
        serverId = personId
      }
    }
  })

  await harness.load()
  harness.api.openDesignateSheet()
  await flush()
  harness.api.handleDesignate(personsFixture[0])
  harness.modals[0].success({ confirm: true })
  await flush()

  // 刷新先读到旧接走人 A，随后指定 POST 才提交 B。
  await harness.api.loadData()
  assert.equal(harness.api.designatedId.value, designationFixture.person.id)
  pendingPost.resolve()
  await flush()
  await flush()

  assert.equal(harness.api.designatedId.value, personsFixture[0].id)
  assert.match(await harness.render(), /李静/)
})

test("已接走状态刷新失败时显示重试，不保留旧终态主动作", async (t) => {
  t.mock.method(console, "warn", () => {})
  let todayCalls = 0
  const harness = createPickupHarness(t, {
    fetchers: {
      fetchPickupToday: async () => {
        todayCalls += 1
        if (todayCalls > 1) throw new Error("network")
        return {
          data: {
            ...todayFixture,
            state: "picked_up",
            state_label: "已接走",
            timeline: [
              ...todayFixture.timeline,
              { id: 2, type: 2, type_label: "接走", recorded_at: at(2026, 12, 4, 17, 12), pickup_name: "妈妈", method_label: "已核验" }
            ]
          }
        }
      }
    }
  })

  await harness.load()
  assert.equal(harness.api.primaryAction.value.kind, "growth")
  await harness.api.refreshToday()
  const html = await harness.render()

  assert.equal(harness.api.todayInfo.value, null)
  assert.equal(harness.api.primaryAction.value.kind, "retry-today")
  assert.match(html, /重试今日状态/)
  assert.doesNotMatch(html, /看看今天的成长记录/)
})

test("今日页指定预检 403 清空旧孩数据并关闭面板", async (t) => {
  t.mock.method(console, "warn", () => {})
  let todayCalls = 0
  const harness = createPickupHarness(t, {
    fetchers: {
      fetchPickupToday: async () => {
        todayCalls += 1
        if (todayCalls > 1) throw Object.assign(new Error("当前孩子无权访问"), { code: 40300 })
        return { data: todayFixture }
      }
    }
  })

  await harness.load()
  harness.api.openDesignateSheet()
  await flush()
  harness.api.handleDesignate(personsFixture[0])
  harness.modals[0].success({ confirm: true })
  await flush()
  const html = await harness.render()

  assert.equal(harness.api.showError.value, true)
  assert.equal(harness.api.sheetOpen.value, false)
  assert.equal(harness.api.todayInfo.value, null)
  assert.match(html, /当前孩子无权访问/)
  assert.doesNotMatch(html, /李静/)
})

test("今日页 designate 40300 复核孩子失效时清空旧孩数据", async (t) => {
  t.mock.method(console, "warn", () => {})
  let overviewCalls = 0
  const harness = createPickupHarness(t, {
    fetchers: {
      fetchParentHomeOverview: async (requestedSid) => {
        overviewCalls += 1
        if (overviewCalls > 1) throw new Error("当前孩子已失效")
        return { data: { date: TODAY, current_student: { id: requestedSid, name: "乐乐", class_name: "小一班" } } }
      },
      designatePickupPerson: async () => {
        throw Object.assign(new Error("无权查看该孩子的接送信息"), { code: 40300 })
      }
    }
  })

  await harness.load()
  harness.api.openDesignateSheet()
  await flush()
  harness.api.handleDesignate(personsFixture[0])
  harness.modals[0].success({ confirm: true })
  await flush()
  const html = await harness.render()

  assert.equal(harness.api.showError.value, true)
  assert.equal(harness.api.sheetOpen.value, false)
  assert.match(html, /无权查看该孩子的接送信息/)
})

test("今日页 designate 40300 复核孩子有效时显示授权失效", async (t) => {
  t.mock.method(console, "warn", () => {})
  const harness = createPickupHarness(t, {
    fetchers: {
      designatePickupPerson: async () => {
        harness.toasts.push({ title: "授权已失效", icon: "none" })
        throw Object.assign(new Error("授权已失效"), { code: 40300 })
      }
    }
  })

  await harness.load()
  harness.api.openDesignateSheet()
  await flush()
  harness.api.handleDesignate(personsFixture[0])
  harness.modals[0].success({ confirm: true })
  await flush()
  const html = await harness.render()

  assert.equal(harness.api.showError.value, false)
  assert.equal(harness.api.designatedState.value, "auth_invalid")
  assert.equal(harness.api.sheetOpen.value, false)
  assert.match(html, /今日接走人授权已失效/)
  assert.equal(harness.toasts.length, 1)
  assert.equal(harness.toasts[0].title, "授权已失效")
})

test("今日页 designate 40900 进入已接走终态并关闭面板", async (t) => {
  t.mock.method(console, "warn", () => {})
  const harness = createPickupHarness(t, {
    fetchers: {
      designatePickupPerson: async () => {
        harness.toasts.push({ title: "今日接送已完成，不能更改接走人", icon: "none" })
        throw Object.assign(new Error("今日接送已完成"), { code: 40900 })
      }
    }
  })

  await harness.load()
  harness.api.openDesignateSheet()
  await flush()
  harness.api.handleDesignate(personsFixture[0])
  harness.modals[0].success({ confirm: true })
  await flush()
  const html = await harness.render()

  assert.equal(harness.api.todayState.value, "picked_up")
  assert.equal(harness.api.sheetOpen.value, false)
  assert.equal(harness.api.primaryAction.value.kind, "growth")
  assert.match(html, /看看今天的成长记录/)
  assert.match(html, /今日已接走/)
  assert.doesNotMatch(html, /等待接走|选择今天接走的人/)
  assert.equal(harness.toasts.length, 1)
  assert.equal(harness.toasts[0].title, "今日接送已完成，不能更改接走人")
})

for (const [partition, fetcherName, success] of [
  ["today", "fetchPickupToday", async () => ({ data: todayFixture })],
  ["designation", "fetchDesignatedPerson", async () => ({ data: designationFixture })],
  ["authorized-persons", "fetchAuthorizedPersons", async () => ({ data: { list: personsFixture, total: personsFixture.length } })]
]) {
  test(`今日页 ${partition} 分区 403 清空旧孩数据并关闭面板`, async (t) => {
    t.mock.method(console, "warn", () => {})
    let deny = false
    const harness = createPickupHarness(t, {
      fetchers: {
        [fetcherName]: async (...args) => {
          if (deny) throw Object.assign(new Error("当前孩子无权访问"), { code: 40300 })
          return success(...args)
        }
      }
    })

    await harness.load()
    harness.api.openDesignateSheet()
    await flush()
    deny = true
    await harness.api.loadData()
    await flush()
    const html = await harness.render()

    assert.equal(harness.api.showError.value, true)
    assert.equal(harness.api.sheetOpen.value, false)
    assert.equal(harness.api.todayInfo.value, null)
    assert.equal(harness.api.designation.value, null)
    assert.deepEqual(harness.api.validPersons.value, [])
    assert.match(html, /当前孩子无权访问/)
    assert.doesNotMatch(html, /王磊|李静/)
  })
}

test("今日页指定抽屉刷新遇 403 时清空旧孩数据并关闭面板", async (t) => {
  t.mock.method(console, "warn", () => {})
  const harness = createPickupHarness(t, {
    fetchers: {
      fetchAllAuthorizedPersons: async () => {
        throw Object.assign(new Error("当前孩子无权访问"), { code: 40300 })
      }
    }
  })

  await harness.load()
  harness.api.openDesignateSheet()
  await flush()
  const html = await harness.render()

  assert.equal(harness.api.showError.value, true)
  assert.equal(harness.api.sheetOpen.value, false)
  assert.equal(harness.api.todayInfo.value, null)
  assert.equal(harness.api.designation.value, null)
  assert.deepEqual(harness.api.validPersons.value, [])
  assert.match(html, /当前孩子无权访问/)
  assert.doesNotMatch(html, /王磊|李静|选择今天接走的人/)
})

test("今日页今日状态重试忽略迟到旧响应", async (t) => {
  t.mock.method(console, "warn", () => {})
  const older = deferred()
  let todayCalls = 0
  const harness = createPickupHarness(t, {
    fetchers: {
      fetchPickupToday: async () => {
        todayCalls += 1
        if (todayCalls === 1) return { data: todayFixture }
        if (todayCalls === 2) return older.promise
        return { data: { ...todayFixture, state: "picked_up", state_label: "已接走" } }
      }
    }
  })

  await harness.load()
  const oldRefresh = harness.api.refreshToday()
  await flush()
  await harness.api.refreshToday()
  assert.equal(harness.api.todayState.value, "picked_up")

  older.resolve({ data: todayFixture })
  await oldRefresh
  const html = await harness.render()

  assert.equal(harness.api.todayState.value, "picked_up")
  assert.equal(harness.api.primaryAction.value.kind, "growth")
  assert.doesNotMatch(html, /指定今日接走人|出示接送码/)
})

test("今日页指定状态重试忽略迟到旧响应", async (t) => {
  t.mock.method(console, "warn", () => {})
  const older = deferred()
  const nextPerson = { ...personsFixture[0], id: 88, name: "李雷" }
  let designationCalls = 0
  const harness = createPickupHarness(t, {
    fetchers: {
      fetchDesignatedPerson: async () => {
        designationCalls += 1
        if (designationCalls === 1) return { data: designationFixture }
        if (designationCalls === 2) return older.promise
        return { data: { state: "active", person: nextPerson } }
      }
    }
  })

  await harness.load()
  const oldRefresh = harness.api.refreshDesignation()
  await flush()
  await harness.api.refreshDesignation()
  assert.equal(harness.api.designatedId.value, nextPerson.id)

  older.resolve({ data: designationFixture })
  await oldRefresh
  const html = await harness.render()

  assert.equal(harness.api.designatedId.value, nextPerson.id)
  assert.match(html, /李雷/)
  assert.doesNotMatch(html, /王磊/)
})

test("分区 403 清错时停止原生下拉刷新", async (t) => {
  t.mock.method(console, "warn", () => {})
  let deny = false
  const harness = createPickupHarness(t, {
    fetchers: {
      fetchPickupToday: async () => {
        if (deny) throw Object.assign(new Error("当前孩子无权访问"), { code: 40300 })
        return { data: todayFixture }
      }
    }
  })

  await harness.load()
  const before = harness.calls.filter(([name]) => name === "stopPullDownRefresh").length
  deny = true
  await harness.pull()
  await flush()
  const after = harness.calls.filter(([name]) => name === "stopPullDownRefresh").length

  assert.equal(after, before + 1)
  assert.equal(harness.api.showError.value, true)
})

test("指定成功后指定刷新失败仍展示新接走人", async (t) => {
  t.mock.method(console, "warn", () => {})
  let designationCalls = 0
  const harness = createPickupHarness(t, {
    fetchers: {
      fetchDesignatedPerson: async () => {
        designationCalls += 1
        if (designationCalls > 1) throw new Error("network")
        return { data: designationFixture }
      },
      designatePickupPerson: async (personId) => ({
        data: {
          authorization_id: personId,
          person: { name: "李静", relation: "mother", avatar: "" }
        }
      })
    }
  })

  await harness.load()
  harness.api.openDesignateSheet()
  await flush()
  harness.api.handleDesignate(personsFixture[0])
  harness.modals[0].success({ confirm: true })
  await flush()
  await flush()
  const html = await harness.render()

  assert.equal(harness.api.designatedId.value, personsFixture[0].id)
  assert.equal(harness.api.designatedPerson.value.name, "李静")
  assert.equal(harness.api.designationError.value, "今日接走人加载失败")
  assert.equal(harness.api.primaryAction.value.kind, "retry-designation")
  assert.match(html, /李静/)
  assert.doesNotMatch(html, /王磊/)
})

test("切孩后旧指定面板响应不能覆盖新孩子名单", async (t) => {
  t.mock.method(console, "warn", () => {})
  const pending = deferred()
  const personB = { ...personsFixture[0], id: 88, name: "李雷" }
  let deferOld = false
  const harness = createPickupHarness(t, {
    fetchers: {
      fetchAuthorizedPersons: async (studentId) => {
        if (studentId === 8) return { data: { list: [personB], total: 1 } }
        return { data: { list: personsFixture, total: personsFixture.length } }
      },
      fetchAllAuthorizedPersons: async (studentId) => {
        if (studentId === 7 && deferOld) return pending.promise
        if (studentId === 8) return { list: [personB], total: 1 }
        return { list: personsFixture, total: personsFixture.length }
      }
    }
  })

  await harness.load()
  deferOld = true
  harness.api.openDesignateSheet()
  await flush()
  harness.setSid(8)
  await harness.api.loadData()
  harness.api.openDesignateSheet()
  await flush()

  pending.resolve({ list: personsFixture, total: personsFixture.length })
  await flush()

  assert.deepEqual(harness.api.sheetPersons.value.map((person) => person.name), ["李雷"])
  assert.deepEqual(harness.api.validPersons.value.map((person) => person.name), ["李雷"])
  assert.equal(harness.api.validTotal.value, 1)
})

test("提交前重验发现已接走时不再发送指定请求", async (t) => {
  t.mock.method(console, "warn", () => {})
  let todayCalls = 0
  const harness = createPickupHarness(t, {
    fetchers: {
      fetchPickupToday: async () => {
        todayCalls += 1
        if (todayCalls === 1) return { data: todayFixture }
        return { data: { ...todayFixture, state: "picked_up", state_label: "已接走" } }
      }
    }
  })

  await harness.load()
  harness.api.openDesignateSheet()
  await flush()
  harness.api.handleDesignate(personsFixture[0])
  await harness.modals[0].success({ confirm: true })
  await flush()

  assert.equal(todayCalls, 2)
  assert.equal(harness.calls.some(([name]) => name === "designate"), false)
  assert.equal(harness.api.sheetOpen.value, false)
  assert.equal(harness.api.todayState.value, "picked_up")
  assert.ok(harness.toasts.some((toast) => /今日接送已完成/.test(toast.title)))
})

test("指定网络失败只保留请求层的一条错误提示", async (t) => {
  t.mock.method(console, "warn", () => {})
  const harness = createPickupHarness(t, {
    fetchers: {
      designatePickupPerson: async () => {
        harness.toasts.push({ title: "网络异常", icon: "none" })
        throw { message: "网络异常" }
      }
    }
  })

  await harness.load()
  harness.api.openDesignateSheet()
  await flush()
  harness.api.handleDesignate(personsFixture[0])
  await harness.modals[0].success({ confirm: true })
  await flush()

  assert.equal(harness.toasts.length, 1)
  assert.equal(harness.toasts[0].title, "网络异常")
})

test("指定抽屉空态引导添加授权人，加载失败可重试", async (t) => {
  t.mock.method(console, "warn", () => {})
  let attempts = 0
  const harness = createPickupHarness(t, {
    fetchers: {
      fetchAllAuthorizedPersons: async () => {
        attempts += 1
        if (attempts === 1) throw new Error("network")
        return { list: [], total: 0 }
      }
    }
  })

  await harness.load()
  harness.api.openDesignateSheet()
  await flush()
  const failedHtml = await harness.render()
  assert.match(failedHtml, /可接送人加载失败/)
  assert.match(failedHtml, /重试/)

  await harness.api.refreshSheetPersons()
  const emptyHtml = await harness.render()
  assert.match(emptyHtml, /还没有可接送的授权人/)
  assert.match(emptyHtml, /添加授权人/)
  assert.equal(attempts, 2)
})

test("整页首次加载失败显示错误态，重试成功后恢复", async (t) => {
  t.mock.method(console, "warn", () => {})
  let attempts = 0
  let overviewOptions
  const harness = createPickupHarness(t, {
    fetchers: {
      fetchParentHomeOverview: async (_sid, options) => {
        overviewOptions = options
        attempts += 1
        if (attempts === 1) throw new Error("network")
        return { data: { date: TODAY, current_student: { id: 7, name: "乐乐", class_name: "小一班" } } }
      }
    }
  })

  await harness.load()
  const failedHtml = await harness.render()
  assert.match(failedHtml, /接送信息加载失败/)
  assert.match(failedHtml, /重试/)
  assert.deepEqual(overviewOptions, { silent: true })
  assert.equal(harness.toasts.length, 0)

  await harness.api.handleRetry()
  const recoveredHtml = await harness.render()
  assert.match(recoveredHtml, /在园中/)
  assert.match(recoveredHtml, /接送码已就绪/)
  assert.equal(attempts, 2)
})

test("今日状态分区失败不阻断指定与管理入口，重试后恢复接送码", async (t) => {
  t.mock.method(console, "warn", () => {})
  let todayAttempts = 0
  const harness = createPickupHarness(t, {
    fetchers: {
      fetchPickupToday: async () => {
        todayAttempts += 1
        if (todayAttempts === 1) throw new Error("network")
        return { data: todayFixture }
      }
    }
  })

  await harness.load()
  const failedHtml = await harness.render()
  assert.match(failedHtml, /今日状态加载失败/)
  assert.match(failedHtml, /王磊/)
  assert.match(failedHtml, /接送管理/)
  assert.match(failedHtml, /今日状态暂不可用/)
  assert.doesNotMatch(failedHtml, /出示接送码/)

  await harness.api.refreshToday()
  const recoveredHtml = await harness.render()
  assert.match(recoveredHtml, /在园中/)
  assert.match(recoveredHtml, /出示接送码/)
  assert.equal(todayAttempts, 2)
})

test("onShow 启动时钟与整页加载，onHide 清理，下拉刷新重走 overview", async (t) => {
  t.mock.method(console, "warn", () => {})
  const harness = createPickupHarness(t)

  await harness.load()
  assert.deepEqual(harness.tabCalls, [2])
  assert.equal(harness.timerCalls[0][0], "set")
  assert.equal(harness.timerCalls[0][2], 60000)

  harness.hide()
  assert.deepEqual(harness.timerCalls[1], ["clear", 1])

  await harness.pull()
  await flush()
  assert.equal(harness.calls.filter(([name]) => name === "overview").length, 2)
  assert.ok(harness.calls.some(([name]) => name === "stopPullDownRefresh"))
})

test("指定分区在途时显示加载态，不提前宣称未指定或允许操作", async (t) => {
  t.mock.method(console, "warn", () => {})
  const pending = deferred()
  const harness = createPickupHarness(t, {
    fetchers: {
      fetchDesignatedPerson: () => pending.promise
    }
  })

  harness.show()
  await flush()
  const loadingHtml = await harness.render()
  assert.match(loadingHtml, /正在加载今日接走人/)
  assert.match(loadingHtml, /加载中…/)
  assert.doesNotMatch(loadingHtml, /还没指定今天接走人/)
  assert.doesNotMatch(loadingHtml, /今日接走人状态暂不可用/)

  pending.resolve({ data: designationFixture })
  await flush()
  const readyHtml = await harness.render()
  assert.match(readyHtml, /王磊/)
  assert.match(readyHtml, /出示接送码/)
})

test("未知指定状态禁用抽屉与提交，不回落成未指定", async (t) => {
  t.mock.method(console, "warn", () => {})
  const harness = createPickupHarness(t, {
    fetchers: {
      fetchDesignatedPerson: async () => ({ data: { state: "mystery", person: personsFixture[0] } })
    }
  })

  await harness.load()
  const html = await harness.render()
  harness.api.openDesignateSheet()
  harness.api.handleDesignate(personsFixture[0])

  assert.match(html, /状态暂不可用/)
  assert.match(html, /今日接走人状态暂不可用/)
  assert.equal(harness.api.primaryAction.value.kind, "retry-designation")
  assert.doesNotMatch(html, /还没指定今天接走人/)
  assert.doesNotMatch(html, /出示接送码/)
  assert.equal(harness.api.sheetOpen.value, false)
  assert.equal(harness.modals.length, 0)
  assert.equal(harness.calls.some(([name]) => name === "designate"), false)
})

for (const [label, payload] of [
  ["缺少人员", { state: "active", person: null }],
  ["空人员", { state: "active", authorization_id: 11, person: {} }],
  ["空姓名", { state: "active", authorization_id: 11, person: { name: "" } }]
]) {
  test(`指定状态${label}时按未知态处理，不渲染空姓名或允许取码`, async (t) => {
    t.mock.method(console, "warn", () => {})
    const harness = createPickupHarness(t, {
      fetchers: {
        fetchDesignatedPerson: async () => ({ data: payload })
      }
    })

    await harness.load()
    const html = await harness.render()

    assert.equal(harness.api.primaryAction.value.kind, "retry-designation")
    assert.match(html, /今日接走人状态暂不可用/)
    assert.doesNotMatch(html, /credential-summary/)
    assert.doesNotMatch(html, /还没指定今天接走人/)
  })
}

test("active 指定仅返回顶层 authorization_id 时按同一人短路，不作废旧码", async (t) => {
  t.mock.method(console, "warn", () => {})
  const person = personsFixture[0]
  const harness = createPickupHarness(t, {
    fetchers: {
      fetchDesignatedPerson: async () => ({
        data: {
          state: "active",
          authorization_id: person.id,
          person: { name: person.name, relation: person.relation }
        }
      })
    }
  })

  await harness.load()
  assert.equal(harness.api.designatedState.value, "active")
  assert.equal(harness.api.designatedId.value, person.id)

  harness.api.openDesignateSheet()
  await flush()
  harness.api.handleDesignate(person)

  assert.equal(harness.api.sheetOpen.value, false)
  assert.equal(harness.modals.length, 0)
  assert.equal(harness.calls.some(([name]) => name === "designate"), false)
})

test("auth_invalid 指定不保留顶层 authorization_id", async (t) => {
  t.mock.method(console, "warn", () => {})
  const harness = createPickupHarness(t, {
    fetchers: {
      fetchDesignatedPerson: async () => ({
        data: { state: "auth_invalid", authorization_id: personsFixture[0].id }
      })
    }
  })

  await harness.load()

  assert.equal(harness.api.designatedState.value, "auth_invalid")
  assert.equal(harness.api.designatedId.value, null)
})

test("多孩家庭缺少本地当前孩子时不落盘首孩，也不加载分区数据", async (t) => {
  t.mock.method(console, "warn", () => {})
  const harness = createPickupHarness(t, {
    initialSid: null,
    fetchers: {
      fetchParentHomeOverview: async () => ({
        data: {
          date: TODAY,
          current_student: { id: 7, name: "乐乐", class_name: "小一班" },
          students: [
            { id: 7, name: "乐乐", class_name: "小一班" },
            { id: 8, name: "朵朵", class_name: "小二班" }
          ]
        }
      })
    }
  })

  await harness.load()
  const html = await harness.render()

  assert.equal(harness.api.loadError.value, "请先在首页选择孩子")
  assert.deepEqual(harness.syncedStudents, [])
  assert.equal(harness.calls.some(([name]) => ["today", "designation", "persons"].includes(name)), false)
  assert.match(html, /请先在首页选择孩子/)
})

test("已加载后当前孩子失效时隐藏旧数据并展示可重试错误态", async (t) => {
  t.mock.method(console, "warn", () => {})
  let overviewCalls = 0
  const harness = createPickupHarness(t, {
    fetchers: {
      fetchParentHomeOverview: async () => {
        overviewCalls += 1
        if (overviewCalls === 1) {
          return {
            data: {
              date: TODAY,
              current_student: { id: 7, name: "乐乐", class_name: "小一班" },
              students: [{ id: 7, name: "乐乐", class_name: "小一班" }]
            }
          }
        }
        return {
          data: {
            date: TODAY,
            current_student: { id: 8, name: "朵朵", class_name: "小二班" },
            students: [{ id: 8, name: "朵朵", class_name: "小二班" }]
          }
        }
      }
    }
  })

  await harness.load()
  assert.equal(harness.api.hasLoaded.value, true)
  await harness.api.loadData()
  const html = await harness.render()

  assert.match(html, /当前孩子已失效，请重新选择/)
  assert.match(html, /重试/)
  assert.doesNotMatch(html, /乐乐 · 小一班/)
})

test("overview 在途时切孩，迟到响应不得写回旧孩子", async (t) => {
  t.mock.method(console, "warn", () => {})
  const pending = deferred()
  let overviewCalls = 0
  const harness = createPickupHarness(t, {
    fetchers: {
      fetchParentHomeOverview: async (requestedSid) => {
        overviewCalls += 1
        if (overviewCalls === 1) {
          return { data: { date: TODAY, current_student: { id: requestedSid, name: "乐乐", class_name: "小一班" } } }
        }
        if (overviewCalls === 2) return pending.promise
        return {
          data: {
            date: TODAY,
            current_student: { id: 8, name: "朵朵", class_name: "小二班" },
            students: [{ id: 7 }, { id: 8 }]
          }
        }
      }
    }
  })

  await harness.load()
  const reload = harness.api.loadData()
  await flush()
  harness.setSid(8)
  pending.resolve({
    data: {
      date: TODAY,
      current_student: { id: 7, name: "乐乐", class_name: "小一班" },
      students: [{ id: 7 }, { id: 8 }]
    }
  })
  await reload

  assert.equal(harness.currentSid(), 8)
  assert.deepEqual(harness.syncedStudents, [7, 8])
  assert.equal(harness.api.loading.value, false)
  assert.equal(harness.api.showError.value, false)
  assert.ok(harness.calls.some(([name, studentId]) => name === "today" && studentId === 8))
})

test("切孩 overview 在途时清空旧孩子抬头并显示新孩子", async (t) => {
  t.mock.method(console, "warn", () => {})
  const pending = deferred()
  let overviewCalls = 0
  const harness = createPickupHarness(t, {
    fetchers: {
      fetchParentHomeOverview: async (requestedSid) => {
        overviewCalls += 1
        if (overviewCalls === 1) {
          return { data: { date: TODAY, current_student: { id: requestedSid, name: "乐乐", class_name: "小一班" } } }
        }
        return pending.promise
      }
    }
  })

  await harness.load()
  harness.setSid(8)
  const reload = harness.api.loadData()
  await flush()
  const pendingHtml = await harness.render()
  assert.doesNotMatch(pendingHtml, /乐乐 · 小一班/)

  pending.resolve({
    data: {
      date: TODAY,
      current_student: { id: 8, name: "朵朵", class_name: "小二班" },
      students: [{ id: 7 }, { id: 8 }]
    }
  })
  await reload
  assert.match(await harness.render(), /朵朵 · 小二班/)
})

test("切孩后旧分区刷新不能覆盖新孩子状态", async (t) => {
  t.mock.method(console, "warn", () => {})
  const pending = deferred()
  let deferOldRefresh = false
  const harness = createPickupHarness(t, {
    fetchers: {
      fetchPickupToday: async (studentId) => {
        if (studentId === 7 && deferOldRefresh) return pending.promise
        if (studentId === 8) {
          return { data: { ...todayFixture, state: "not_arrived", state_label: "未入园", timeline: [] } }
        }
        return { data: todayFixture }
      }
    }
  })

  await harness.load()
  deferOldRefresh = true
  const oldRefresh = harness.api.refreshToday()
  await flush()
  harness.setSid(8)
  await harness.api.loadData()
  assert.equal(harness.api.todayInfo.value.state, "not_arrived")

  pending.resolve({ data: todayFixture })
  await oldRefresh
  assert.equal(harness.api.todayInfo.value.state, "not_arrived")
})

test("本地当前孩子已失效时拒绝 overview 静默回退首孩", async (t) => {
  t.mock.method(console, "warn", () => {})
  const harness = createPickupHarness(t, {
    initialSid: 7,
    fetchers: {
      fetchParentHomeOverview: async () => ({
        data: {
          date: TODAY,
          current_student: { id: 8, name: "朵朵", class_name: "小二班" },
          students: [{ id: 8, name: "朵朵", class_name: "小二班" }]
        }
      })
    }
  })

  await harness.load()
  const html = await harness.render()
  const partitionCalls = harness.calls.filter(([name]) => ["today", "designation", "persons"].includes(name))

  assert.equal(harness.api.loadError.value, "当前孩子已失效，请重新选择")
  assert.deepEqual(harness.syncedStudents, [])
  assert.equal(partitionCalls.length, 0)
  assert.match(html, /当前孩子已失效，请重新选择/)
})

test("请假不覆盖接送事实，只有独立签到冲突提示核对", async t => {
  t.mock.method(console, "warn", () => {})
  const harness = createPickupHarness(t, {
    fetchers: { fetchPickupToday: async () => ({
      data: { ...todayFixture, state: "not_arrived", state_label: "未入园", on_leave: true, timeline: [] }
    }) }
  })
  await harness.load()
  const html = await harness.render()
  assert.match(html, /今日已请假/)
  assert.doesNotMatch(html, /等待送入|待园长核对|未入园/)
  assert.equal(harness.api.canDesignate.value, true)
  harness.api.todayInfo.value = { ...todayFixture, on_leave: true, state: "in_park", state_label: "在园中" }
  const arrived = await harness.render()
  assert.match(arrived, /在园中/)
  assert.match(arrived, /今日已请假/)
  assert.doesNotMatch(arrived, /待园长核对/)
  harness.api.todayInfo.value.attendance_conflict = true
  assert.match(await harness.render(), /签到待园长核对/)
})
