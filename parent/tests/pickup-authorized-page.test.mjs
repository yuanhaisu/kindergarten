import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { compileScript, compileTemplate, parse } from "@vue/compiler-sfc"
import * as vue from "vue"
import { renderToString } from "@vue/server-renderer"

import { relationLabel } from "../src/utils/relation.js"
import * as pickup from "../src/utils/pickup.mjs"
import { groupPickupHistory } from "../src/utils/pickupHistory.mjs"

const vueBindings = Object.fromEntries(
  Object.entries(vue).filter(([key]) => /^[A-Za-z_$][\w$]*$/.test(key))
)
const HERE = dirname(fileURLToPath(import.meta.url))
const PAGE_FILE = join(HERE, "../src/pages/pickup/authorized.vue")
const { descriptor } = parse(readFileSync(PAGE_FILE, "utf8"), { filename: PAGE_FILE })
const compiledScript = compileScript(descriptor, { id: "parent-pickup-authorized-test" })
const compiledPage = compiledScript.content
  .replace(/^import\s+[\s\S]*?\s+from\s+["'][^"']+["'];?\s*$/gm, "")
  .replace("export default", "return")
const templateSource = compileTemplate({
  source: descriptor.template.content,
  filename: PAGE_FILE,
  id: "parent-pickup-authorized-test",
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

const persons = [
  { id: 11, name: "王磊", relation: "father", phone: "139****0000", status: 1, review_status: 1, review_status_label: "已通过", auth_type_label: "长期授权", expire_at: null }
]
const records = [
  { id: 1, date: "2026-12-04", type: 1, type_label: "送入", recorded_at: "2026-12-04T07:52:00+08:00", pickup_name: "妈妈", pickup_relation: "mother", is_abnormal: false },
  { id: 2, date: "2026-12-04", type: 2, type_label: "接走", recorded_at: "2026-12-04T17:12:00+08:00", pickup_name: "王磊", pickup_relation: "father", is_abnormal: false }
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

function createHarness(t, overrides = {}) {
  let sid = 7
  let showHandler
  const calls = []
  const modals = []
  const toasts = []
  const navigations = []
  const previousUni = globalThis.uni
  globalThis.uni = {
    showToast(options) { toasts.push(options) },
    showModal(options) { modals.push(options) },
    navigateTo(options) { navigations.push(["navigate", options]) },
    navigateBack(options) { navigations.push(["back", options]) },
    redirectTo(options) { navigations.push(["redirect", options]) },
    switchTab(options) { navigations.push(["switchTab", options]) },
    setNavigationBarTitle() {}
  }
  t.after(() => {
    if (previousUni === undefined) delete globalThis.uni
    else globalThis.uni = previousUni
  })

  const fetchers = {
    fetchAllAuthorizedPersons: async (studentId) => {
      calls.push(["persons", studentId])
      return { list: persons, total: persons.length }
    },
    fetchDesignatedPerson: async (studentId) => {
      calls.push(["designation", studentId])
      return { data: { state: "active", person: persons[0] } }
    },
    fetchPickupToday: async (studentId) => {
      calls.push(["today", studentId])
      return { data: { state: "in_park", state_label: "在园中" } }
    },
    fetchPickupRecords: async (params) => {
      calls.push(["records", params.student_id])
      return { data: { list: records } }
    },
    deleteAuthorizedPerson: async () => {},
    designatePickupPerson: async () => {},
    ...overrides.fetchers
  }
  const bindings = {
    ...vueBindings,
    onShow(handler) { showHandler = handler },
    ensureLogin: async () => {},
    resolvePickupStudentId: async () => sid,
    getCurrentStudentId: () => sid,
    relationLabel,
    ...pickup,
    groupPickupHistory,
    cacheAuthorizedPersonSnapshot() {},
    PageShell: { render() { return vue.h("main", this.$slots.default?.()) } },
    DnaPage: { render() { return vue.h("main", this.$slots.default?.()) } },
    DnaCard: {
      props: ["padded", "customClass"],
      render() { return vue.h("section", { class: this.customClass }, this.$slots.default?.()) }
    },
    DnaButton: {
      props: ["type", "size", "block", "disabled", "pill"],
      emits: ["click"],
      render() { return vue.h("button", { disabled: this.disabled }, this.$slots.default?.()) }
    },
    DnaStateBlock: {
      props: ["state", "title", "description", "actionText"],
      emits: ["action"],
      render() {
        return vue.h("div", { class: `dna-state is-${this.state}` }, [
          vue.h("p", this.title),
          this.description ? vue.h("p", this.description) : null,
          this.actionText ? vue.h("button", this.actionText) : null
        ])
      }
    },
    ...overrides.bindings,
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
    modals,
    toasts,
    navigations,
    setSid(value) { sid = value },
    render,
    load: async () => {
      await showHandler?.()
      await flush()
    }
  }
}

test("接送管理页加载当前孩子的授权人、指定与历史记录", async (t) => {
  t.mock.method(console, "warn", () => {})
  const harness = createHarness(t)

  await harness.load()
  const html = await harness.render()

  assert.deepEqual(harness.calls.map(([name]) => name), ["persons", "designation", "today", "records"])
  for (const [, studentId] of harness.calls) assert.equal(studentId, 7)
  assert.match(html, /王磊/)
  harness.api.switchTab("history")
  const historyHtml = await harness.render()
  assert.match(historyHtml, /class="history-section"/)
  assert.match(historyHtml, /12月4日/)
  assert.match(historyHtml, /送入/)
  assert.match(historyHtml, /接走/)
})

test("单页栈返回失败时使用 switchTab 回接送 tab", async (t) => {
  const harness = createHarness(t)
  await harness.load()
  globalThis.uni.navigateBack = (options) => {
    harness.navigations.push(["back", options])
    options.fail?.()
  }

  harness.api.goBack()

  assert.deepEqual(harness.navigations.map(([kind]) => kind), ["back", "switchTab"])
  assert.equal(harness.navigations[1][1].url, "/pages/pickup/index")
})

test("历史 tab 全局 403 自动回 people 并显示错误", async (t) => {
  t.mock.method(console, "warn", () => {})
  let deny = false
  const harness = createHarness(t, {
    fetchers: {
      fetchAllAuthorizedPersons: async () => {
        if (deny) throw Object.assign(new Error("当前孩子无权访问"), { statusCode: 403 })
        return { list: persons, total: persons.length }
      }
    }
  })
  await harness.load()
  harness.api.switchTab("history")
  deny = true

  await harness.api.loadData()

  assert.equal(harness.api.activeTab.value, "people")
  assert.equal(harness.api.showError.value, true)
  const html = await harness.render()
  assert.match(html, /当前孩子无权访问/)
  assert.match(html, /重试/)
  assert.doesNotMatch(html, /class="history-section"/)

  harness.api.switchTab("history")
  const history = await harness.render()
  assert.match(history, /当前孩子无权访问/)
  assert.match(history, /重试/)
  assert.doesNotMatch(history, /暂无接送记录|class="history-list"/)
})

test("切孩首屏加载自动回 people，历史 tab 不空白", async (t) => {
  t.mock.method(console, "warn", () => {})
  const pending = deferred()
  let deferNext = false
  const harness = createHarness(t, {
    fetchers: {
      fetchAllAuthorizedPersons: async () => {
        if (deferNext) return pending.promise
        return { list: persons, total: persons.length }
      }
    }
  })
  await harness.load()
  harness.api.switchTab("history")
  harness.setSid(8)
  deferNext = true

  const loading = harness.api.loadData()
  await flush()

  assert.equal(harness.api.activeTab.value, "people")
  assert.equal(harness.api.isFirstLoading.value, true)
  const html = await harness.render()
  assert.match(html, /toolbar-skeleton|roster-skeleton/)
  harness.api.switchTab("history")
  const history = await harness.render()
  assert.match(history, /正在加载历史记录/)
  assert.doesNotMatch(history, /暂无接送记录|class="history-list"/)
  pending.resolve({ list: [], total: 0 })
  await loading
})

test("接送管理页 DNA B 提供可接送人与历史 tabs，手机号独立行展示", async (t) => {
  t.mock.method(console, "warn", () => {})
  const harness = createHarness(t)

  await harness.load()
  const peopleHtml = await harness.render()

  assert.match(peopleHtml, /class="manage-tabs"/)
  assert.match(peopleHtml, /data-tab="people"/)
  assert.match(peopleHtml, /data-tab="history"/)
  assert.match(peopleHtml, /class="[^"]*\bperson-phone\b/)
  assert.match(peopleHtml, /139\*\*\*\*0000/)
  assert.doesNotMatch(peopleHtml, /爸爸 · 139\*\*\*\*0000/)

  harness.api.switchTab("history")
  const historyHtml = await harness.render()
  assert.match(historyHtml, /class="history-section"/)
  assert.doesNotMatch(historyHtml, /class="roster"/)
})

for (const [label, person, expected, forbidden] of [
  ["已通过", { status: 1, review_status: 1, review_status_label: "已通过" }, ["编辑信息", "删除"], ["重新提交"]],
  ["待审核", { status: 1, review_status: 0, review_status_label: "待审核" }, ["删除"], ["编辑信息", "重新提交"]],
  ["已拒绝", { status: 1, review_status: 2, review_status_label: "已拒绝" }, ["重新提交", "删除"], ["编辑信息"]],
  ["已撤销", { status: 0, review_status: 1, review_status_label: "已通过" }, ["删除"], ["编辑信息", "重新提交"]]
]) {
  test(`接送管理页${label}详情只展示允许的操作`, async (t) => {
    t.mock.method(console, "warn", () => {})
    const harness = createHarness(t, {
      fetchers: {
        fetchAllAuthorizedPersons: async () => ({ list: [{ ...persons[0], ...person }], total: 1 }),
        fetchDesignatedPerson: async () => ({ data: { state: "none" } })
      }
    })
    await harness.load()
    harness.api.openDetail(harness.api.cards.value[0])
    const html = await harness.render()

    for (const text of expected) assert.match(html, new RegExp(text))
    for (const text of forbidden) assert.doesNotMatch(html, new RegExp(text))
  })
}

test("已通过详情进入编辑页并携带授权人 id", async (t) => {
  t.mock.method(console, "warn", () => {})
  const harness = createHarness(t, {
    fetchers: { fetchDesignatedPerson: async () => ({ data: { state: "none" } }) }
  })
  await harness.load()
  harness.api.openDetail(harness.api.cards.value[0])
  harness.api.goEdit(harness.api.detailCard.value)

  assert.deepEqual(harness.navigations.at(-1), [
    "navigate",
    { url: "/pages/pickup/authorized-create?mode=edit&id=11" }
  ])
})

test("编辑返回重查名单和今日指定，同图改开关仍已通过，换图后转为待审核", async (t) => {
  let person = { ...persons[0], allow_pickup: true, avatar: "https://media.invalid/original.jpg?signature=old" }
  let designation = { state: "active", person }
  const harness = createHarness(t, {
    fetchers: {
      fetchAllAuthorizedPersons: async () => ({ list: [person], total: 1 }),
      fetchDesignatedPerson: async () => ({ data: designation })
    }
  })
  await harness.load()
  harness.api.openDetail(harness.api.cards.value[0])
  assert.match(await harness.render(), />今日接走人</)
  harness.api.goEdit(harness.api.detailCard.value)

  person = { ...person, allow_pickup: false, avatar: "https://media.invalid/original.jpg?signature=fresh" }
  designation = { state: "none" }
  await harness.load()
  const disabled = await harness.render()
  assert.match(disabled, /今日尚未指定接走人/)
  assert.match(disabled, /暂时不能接走/)
  assert.match(disabled, /已通过/)
  assert.match(disabled, /original\.jpg\?signature=fresh/)
  assert.doesNotMatch(disabled, /signature=old/)

  harness.api.goEdit(harness.api.detailCard.value)
  person = { ...person, avatar: "https://media.invalid/new.jpg", review_status: 0, review_status_label: "待审核" }
  await harness.load()
  const pending = await harness.render()
  assert.match(pending, /new\.jpg/)
  assert.match(pending, /待审核/)
  assert.doesNotMatch(pending, /original\.jpg|已通过|编辑信息/)
})

test("删除授权人携带当前孩子 id，成功后关闭详情并刷新名单", async (t) => {
  t.mock.method(console, "warn", () => {})
  const deletions = []
  const harness = createHarness(t, {
    fetchers: {
      fetchDesignatedPerson: async () => ({ data: { state: "none" } }),
      deleteAuthorizedPerson: async (id, studentId) => { deletions.push([id, studentId]) }
    }
  })
  await harness.load()
  harness.api.openDetail(harness.api.cards.value[0])
  const pending = harness.api.handleDelete(harness.api.detailCard.value)
  await flush()
  await harness.api.resolveConfirmation(true)
  await pending

  assert.deepEqual(deletions, [[11, 7]])
  assert.equal(harness.api.detailId.value, null)
  assert.equal(harness.toasts.at(-1).title, "已删除")
})

test("删除确认使用 DNA B 底部 sheet，取消不删除", async (t) => {
  t.mock.method(console, "warn", () => {})
  const deletions = []
  const harness = createHarness(t, {
    fetchers: {
      fetchDesignatedPerson: async () => ({ data: { state: "none" } }),
      deleteAuthorizedPerson: async (id, studentId) => { deletions.push([id, studentId]) }
    }
  })
  await harness.load()
  harness.api.openDetail(harness.api.cards.value[0])
  const pending = harness.api.handleDelete(harness.api.detailCard.value)
  await flush()
  assert.equal(harness.api.confirmation.value?.title, "确认删除")
  const html = await harness.render()

  assert.equal(harness.modals.length, 0, "删除确认不得再调用居中原生弹窗")
  assert.match(html, /class="[^"]*\bconfirm-sheet\b/)
  assert.match(html, /role="dialog"/)
  assert.match(html, /接送码会失效/)

  harness.api.resolveConfirmation(false)
  await pending
  assert.deepEqual(deletions, [])
})

// TC-NEW-PKU-220 正常送入不记录送托人，空接送人必须使用中性色而非危险异常色。
test("正常送入记录的空接送人使用中性色，不标危险异常", async (t) => {
  t.mock.method(console, "warn", () => {})
  const harness = createHarness(t, {
    fetchers: {
      fetchPickupRecords: async () => ({
        data: {
          list: [{
            id: 1,
            date: "2026-12-04",
            type: 1,
            type_label: "送入",
            recorded_at: "2026-12-04T07:52:00+08:00",
            pickup_name: "",
            pickup_relation: "",
            is_abnormal: false
          }]
        }
      })
    }
  })

  await harness.load()
  harness.api.switchTab("history")
  const html = await harness.render()

  assert.match(html, /class="history-name">接送人未记录/)
  assert.doesNotMatch(html, /class="history-name is-missing">接送人未记录/)
})

for (const [label, payload] of [
  ["空响应", {}],
  ["未知状态", { state: "unexpected" }],
  ["未知状态配合 designated=false", { state: "unexpected", designated: false }],
  ["未知状态配合 designated=true", { state: "unexpected", designated: true, authorization_id: 11 }],
  ["active 空人员", { state: "active", authorization_id: 11, person: {} }],
  ["active 空姓名", { state: "active", authorization_id: 11, person: { name: "" } }]
]) {
  test(`管理页指定${label}时禁止覆盖旧指定`, async (t) => {
    t.mock.method(console, "warn", () => {})
    const harness = createHarness(t, {
      fetchers: {
        fetchDesignatedPerson: async () => ({ data: payload })
      }
    })

    await harness.load()
    const html = await harness.render()

    assert.equal(harness.api.designationError.value, "今日接走人加载失败")
    assert.equal(harness.api.canDesignate.value, false)
    assert.match(html, /今日接走人加载失败/)
    assert.doesNotMatch(html, /设为今日接走人/)

    await harness.api.handleDesignate(harness.api.cards.value[0])
    assert.equal(harness.modals.length, 0, "指定态未知时不得打开覆盖确认框")
  })
}

test("管理页今日状态重试忽略迟到旧响应", async (t) => {
  t.mock.method(console, "warn", () => {})
  const older = deferred()
  let todayCalls = 0
  const harness = createHarness(t, {
    fetchers: {
      fetchPickupToday: async () => {
        todayCalls += 1
        if (todayCalls === 1) return { data: { state: "in_park", state_label: "在园中" } }
        if (todayCalls === 2) return older.promise
        return { data: { state: "picked_up", state_label: "已接走" } }
      }
    }
  })

  await harness.load()
  const oldRefresh = harness.api.refreshToday()
  await flush()
  await harness.api.refreshToday()
  assert.equal(harness.api.todayState.value, "picked_up")

  older.resolve({ data: { state: "in_park", state_label: "在园中" } })
  await oldRefresh
  const html = await harness.render()

  assert.equal(harness.api.todayState.value, "picked_up")
  assert.equal(harness.api.canDesignate.value, false)
  assert.match(html, /今日接送已完成/)
  assert.doesNotMatch(html, /设为今日接走人/)
})

test("同孩刷新指定态期间隐藏指定 CTA，不沿用旧 none 放行", async (t) => {
  t.mock.method(console, "warn", () => {})
  const pending = deferred()
  let deferDesignation = false
  const harness = createHarness(t, {
    fetchers: {
      fetchDesignatedPerson: async () => {
        if (deferDesignation) return pending.promise
        return { data: { state: "none" } }
      }
    }
  })

  await harness.load()
  deferDesignation = true
  const reload = harness.api.loadData()
  await flush()
  const pendingHtml = await harness.render()

  assert.equal(harness.api.canDesignate.value, false)
  assert.match(pendingHtml, /正在确认今日接走人/)
  assert.doesNotMatch(pendingHtml, /设为今日接走人/)

  pending.resolve({ data: { state: "active", authorization_id: persons[0].id, person: persons[0] } })
  await reload
  assert.equal(harness.api.designationState.value, "active")
})

test("切孩加载期间显示骨架，不短暂误报空名单/空历史", async (t) => {
  t.mock.method(console, "warn", () => {})
  const pending = deferred()
  const personB = { ...persons[0], id: 22, name: "李雷" }
  let deferPersons = false
  const harness = createHarness(t, {
    fetchers: {
      fetchAllAuthorizedPersons: async () => {
        if (deferPersons) return pending.promise
        return { list: [personB], total: 1 }
      }
    }
  })

  await harness.load()
  deferPersons = true
  harness.setSid(8)
  const reload = harness.api.loadData()
  await flush()
  const pendingHtml = await harness.render()

  assert.match(pendingHtml, /roster-skeleton/)
  assert.doesNotMatch(pendingHtml, /还没有授权接送人|暂无接送记录/)

  pending.resolve({ list: [personB], total: 1 })
  await reload
  assert.match(await harness.render(), /李雷/)
})

test("当前孩子失效后清空旧授权人、历史与状态并展示重试", async (t) => {
  t.mock.method(console, "warn", () => {})
  let valid = true
  const resolveCalls = []
  const harness = createHarness(t, {
    bindings: {
      resolvePickupStudentId: async (options) => {
        resolveCalls.push(options)
        if (!valid) throw new Error("当前孩子已失效，请重新选择")
        return 7
      }
    }
  })

  await harness.load()
  assert.match(await harness.render(), /王磊/)
  valid = false
  await harness.api.loadData()
  const html = await harness.render()

  assert.deepEqual(resolveCalls, [{ validateCurrent: true }, { validateCurrent: true }])
  assert.deepEqual(harness.api.persons.value, [])
  assert.deepEqual(harness.api.records.value, [])
  assert.equal(harness.api.todayState.value, "")
  assert.equal(harness.api.designationState.value, "none")
  assert.equal(harness.api.showError.value, true)
  assert.match(html, /当前孩子已失效，请重新选择/)
  assert.match(html, /重试/)
  assert.doesNotMatch(html, /王磊/)
  assert.doesNotMatch(html, /12月4日/)
})

test("关闭允许接走后不能指定并提示暂时不能接走", async (t) => {
  t.mock.method(console, "warn", () => {})
  let designateCalls = 0
  const harness = createHarness(t, {
    fetchers: {
      fetchAllAuthorizedPersons: async () => ({ list: [{ ...persons[0], allow_pickup: false }], total: 1 }),
      fetchDesignatedPerson: async () => ({ data: { state: "none" } }),
      designatePickupPerson: async () => { designateCalls += 1 }
    }
  })
  await harness.load()

  await harness.api.handleDesignate(harness.api.cards.value[0])

  assert.equal(designateCalls, 0)
  assert.ok(harness.toasts.some(options => options.title === "暂时不能接走"))
  assert.match(await harness.render(), /暂时不能接走/)
})

test("关闭允许接走后其他已开放权限仍独立展示", async (t) => {
  t.mock.method(console, "warn", () => {})
  const harness = createHarness(t, {
    fetchers: {
      fetchAllAuthorizedPersons: async () => ({
        list: [{
          ...persons[0],
          allow_pickup: false,
          allow_view_record: true,
          allow_view_status: true,
          allow_growth_view: true
        }],
        total: 1
      }),
      fetchDesignatedPerson: async () => ({ data: { state: "none" } })
    }
  })
  await harness.load()
  const card = harness.api.cards.value[0]

  assert.deepEqual(card.perms.map((perm) => perm.key), ["record", "status", "growth"])
  const listHtml = await harness.render()
  assert.match(listHtml, /看记录/)
  assert.match(listHtml, /看状态/)
  assert.match(listHtml, /看成长/)
  harness.api.openDetail(card)
  const detailHtml = await harness.render()
  assert.match(detailHtml, /已开放权限/)
  assert.match(detailHtml, /看记录/)
  assert.match(detailHtml, /看状态/)
  assert.match(detailHtml, /看成长/)
  assert.match(detailHtml, /permission-tag--status/)
  assert.doesNotMatch(detailHtml, /permission-tag--pickup/)
})

// TC-NEW-PKU-154 补充：允许查看在园状态时，列表与详情都必须出现「看状态」标签。
test("查看在园状态独立生成看状态标签（列表与详情都消费）", async (t) => {
  t.mock.method(console, "warn", () => {})
  const harness = createHarness(t, {
    fetchers: {
      fetchAllAuthorizedPersons: async () => ({
        list: [{
          ...persons[0],
          allow_pickup: false,
          allow_view_record: false,
          allow_view_status: true,
          allow_growth_view: false
        }],
        total: 1
      }),
      fetchDesignatedPerson: async () => ({ data: { state: "none" } })
    }
  })
  await harness.load()
  const card = harness.api.cards.value[0]

  assert.deepEqual(card.perms.map((perm) => perm.key), ["status"])
  const listHtml = await harness.render()
  assert.match(listHtml, /class="[^"]*permission-tag--status[^"]*"[^>]*>看状态/)
  assert.doesNotMatch(listHtml, /看记录/)
  assert.doesNotMatch(listHtml, /看成长/)

  harness.api.openDetail(card)
  const detailHtml = await harness.render()
  assert.match(detailHtml, /已开放权限/)
  assert.match(detailHtml, /看状态/)
  assert.doesNotMatch(detailHtml, /看记录/)
  assert.doesNotMatch(detailHtml, /看成长/)
})

test("同孩刷新中的旧指定快照不得覆盖刚成功的更换", async (t) => {
  t.mock.method(console, "warn", () => {})
  const pending = deferred()
  const pendingPost = deferred()
  const personB = { ...persons[0], id: 22, name: "李雷" }
  let serverId = persons[0].id
  let deferDesignation = false
  const harness = createHarness(t, {
    fetchers: {
      fetchAllAuthorizedPersons: async () => ({ list: [persons[0], personB], total: 2 }),
      fetchDesignatedPerson: async () => {
        if (deferDesignation && serverId === persons[0].id) return pending.promise
        return {
          data: {
            state: "active",
            authorization_id: serverId,
            person: serverId === personB.id ? personB : persons[0]
          }
        }
      },
      designatePickupPerson: async (personId) => {
        await pendingPost.promise
        serverId = personId
      }
    }
  })

  await harness.load()
  assert.equal(harness.api.designatedId.value, persons[0].id)
  const designatePending = harness.api.handleDesignate(harness.api.cards.value.find((card) => card.id === personB.id))
  await flush()
  await harness.api.resolveConfirmation(true)
  await flush()

  deferDesignation = true
  const reload = harness.api.loadData()
  await flush()
  pendingPost.resolve()
  await designatePending
  assert.equal(harness.api.designatedId.value, personB.id)

  pending.resolve({ data: { state: "active", authorization_id: persons[0].id, person: persons[0] } })
  await reload
  await flush()

  assert.equal(harness.api.designatedId.value, personB.id)
  assert.equal(harness.api.designatedName.value, personB.name)
  assert.equal(harness.api.designatedDisplayName.value, personB.name)
})

// TC-NEW-PKU-218 指定成功必须使用服务端响应中的最新姓名/ID，不沿用旧名单快照。
test("指定成功使用服务端返回的最新接走人姓名", async (t) => {
  t.mock.method(console, "warn", () => {})
  const harness = createHarness(t, {
    fetchers: {
      fetchDesignatedPerson: async () => ({ data: { state: "none" } }),
      designatePickupPerson: async () => ({
        data: {
          authorization_id: persons[0].id,
          person: { ...persons[0], name: "王磊（新）" }
        }
      })
    }
  })

  await harness.load()
  const pending = harness.api.handleDesignate(harness.api.cards.value[0])
  await flush()
  await harness.api.resolveConfirmation(true)
  await pending

  assert.equal(harness.api.designatedName.value, "王磊（新）")
  assert.equal(harness.api.designatedDisplayName.value, "王磊（新）")
  assert.equal(harness.api.persons.value[0].name, "王磊（新）")
  assert.equal(harness.api.cards.value.find((card) => card.designated).name, "王磊（新）")
  assert.equal(harness.toasts.at(-1).title, "今日接走人：王磊（新）")
})

test("指定成功时已有更新代际在途则再拉一次最新指定", async (t) => {
  t.mock.method(console, "warn", () => {})
  const pendingPost = deferred()
  const personB = { ...persons[0], id: 22, name: "李雷" }
  let serverId = persons[0].id
  let pendingOld = deferred()
  const harness = createHarness(t, {
    fetchers: {
      fetchAllAuthorizedPersons: async () => ({ list: [persons[0], personB], total: 2 }),
      fetchDesignatedPerson: async () => {
        const snapshot = serverId
        if (snapshot === persons[0].id) return pendingOld.promise
        return { data: { state: "active", authorization_id: snapshot, person: snapshot === personB.id ? personB : persons[0] } }
      },
      designatePickupPerson: async (personId) => {
        await pendingPost.promise
        serverId = personId
      }
    }
  })

  // 首次加载使用已完成请求，随后把旧指定读取挂起。
  pendingOld.resolve({ data: { state: "active", authorization_id: persons[0].id, person: persons[0] } })
  await harness.load()
  pendingOld = deferred()

  const designatePending = harness.api.handleDesignate(harness.api.cards.value.find((card) => card.id === personB.id))
  await flush()
  await harness.api.resolveConfirmation(true)
  await flush()

  const oldReload = harness.api.loadData()
  await flush()
  const newerReload = harness.api.loadData()
  await flush()
  pendingPost.resolve()
  await designatePending
  pendingOld.resolve({ data: { state: "active", authorization_id: persons[0].id, person: persons[0] } })
  await Promise.all([oldReload, newerReload])
  await flush()

  assert.equal(harness.api.designatedId.value, personB.id)
  assert.equal(harness.api.designatedDisplayName.value, personB.name)
})

test("并行指定请求返回 403 时清空旧孩数据并进入整页错误", async (t) => {
  t.mock.method(console, "warn", () => {})
  let deny = false
  const harness = createHarness(t, {
    fetchers: {
      fetchDesignatedPerson: async () => {
        if (deny) throw Object.assign(new Error("当前孩子无权访问"), { code: 40300 })
        return { data: { state: "active", person: persons[0] } }
      }
    }
  })

  await harness.load()
  deny = true
  await harness.api.loadData()
  const html = await harness.render()

  assert.equal(harness.api.showError.value, true)
  assert.deepEqual(harness.api.persons.value, [])
  assert.deepEqual(harness.api.records.value, [])
  assert.match(html, /当前孩子无权访问/)
  assert.match(html, /重试/)
  assert.doesNotMatch(html, /王磊/)
})

test("并行今日状态请求返回 403 时清空旧孩数据并进入整页错误", async (t) => {
  t.mock.method(console, "warn", () => {})
  let deny = false
  const harness = createHarness(t, {
    fetchers: {
      fetchPickupToday: async () => {
        if (deny) throw Object.assign(new Error("当前孩子无权访问"), { statusCode: 403 })
        return { data: { state: "in_park", state_label: "在园中" } }
      }
    }
  })

  await harness.load()
  deny = true
  await harness.api.loadData()
  const html = await harness.render()

  assert.equal(harness.api.showError.value, true)
  assert.deepEqual(harness.api.persons.value, [])
  assert.match(html, /当前孩子无权访问/)
  assert.doesNotMatch(html, /王磊/)
})

test("今日状态未知时显示错误与重试，不伪装成未指定", async (t) => {
  t.mock.method(console, "warn", () => {})
  const harness = createHarness(t, {
    fetchers: {
      fetchPickupToday: async () => ({ data: { state: "mystery", state_label: "未知" } })
    }
  })

  await harness.load()
  const html = await harness.render()

  assert.equal(harness.api.todayState.value, "")
  assert.equal(harness.api.todayError.value, "今日状态加载失败")
  assert.match(html, /今日状态加载失败/)
  assert.match(html, /重试/)
  assert.doesNotMatch(html, /今日尚未指定接走人/)
})

test("指定前预检 403 时清空旧孩数据并进入整页重试", async (t) => {
  t.mock.method(console, "warn", () => {})
  let todayCalls = 0
  const harness = createHarness(t, {
    fetchers: {
      fetchDesignatedPerson: async () => ({ data: { state: "none" } }),
      fetchPickupToday: async () => {
        todayCalls += 1
        if (todayCalls > 1) throw Object.assign(new Error("当前孩子无权访问"), { code: 40300 })
        return { data: { state: "in_park", state_label: "在园中" } }
      }
    }
  })

  await harness.load()
  const pending = harness.api.handleDesignate(harness.api.cards.value[0])
  await flush()
  await harness.api.resolveConfirmation(true)
  await pending
  const html = await harness.render()

  assert.equal(harness.api.showError.value, true)
  assert.deepEqual(harness.api.persons.value, [])
  assert.match(html, /当前孩子无权访问/)
  assert.doesNotMatch(html, /王磊/)
})

test("指定前预检未知状态时显示错误与重试", async (t) => {
  t.mock.method(console, "warn", () => {})
  let todayCalls = 0
  const harness = createHarness(t, {
    fetchers: {
      fetchDesignatedPerson: async () => ({ data: { state: "none" } }),
      fetchPickupToday: async () => {
        todayCalls += 1
        if (todayCalls > 1) return { data: { state: "mystery", state_label: "未知" } }
        return { data: { state: "in_park", state_label: "在园中" } }
      }
    }
  })

  await harness.load()
  const pending = harness.api.handleDesignate(harness.api.cards.value[0])
  await flush()
  await harness.api.resolveConfirmation(true)
  await pending
  const html = await harness.render()

  assert.equal(harness.api.todayState.value, "")
  assert.equal(harness.api.todayError.value, "今日状态加载失败")
  assert.match(html, /今日状态加载失败/)
  assert.match(html, /重试/)
  assert.doesNotMatch(html, /今日尚未指定接走人/)
})

test("designate 返回 409 后立即显示已接走终态并隐藏指定 CTA", async (t) => {
  t.mock.method(console, "warn", () => {})
  const harness = createHarness(t, {
    fetchers: {
      fetchDesignatedPerson: async () => ({ data: { state: "none" } }),
      designatePickupPerson: async () => {
        harness.toasts.push({ title: "今日接送已完成，不能更改接走人", icon: "none" })
        throw Object.assign(new Error("今日接送已完成"), { code: 40900 })
      }
    }
  })

  await harness.load()
  const pending = harness.api.handleDesignate(harness.api.cards.value[0])
  await flush()
  await harness.api.resolveConfirmation(true)
  await pending
  const html = await harness.render()

  assert.equal(harness.api.todayState.value, "picked_up")
  assert.equal(harness.api.canDesignate.value, false)
  assert.match(html, /今日接送已完成/)
  assert.doesNotMatch(html, /设为今日接走人/)
  assert.equal(harness.toasts.length, 1)
  assert.equal(harness.toasts[0].title, "今日接送已完成，不能更改接走人")
})

test("旧 loadData 的 today 响应不得覆盖指定预检发现的已接走终态", async (t) => {
  t.mock.method(console, "warn", () => {})
  const pendingToday = deferred()
  let todayCalls = 0
  const harness = createHarness(t, {
    fetchers: {
      fetchDesignatedPerson: async () => ({ data: { state: "none" } }),
      fetchPickupToday: async () => {
        todayCalls += 1
        if (todayCalls === 2) return pendingToday.promise
        if (todayCalls === 3) return { data: { state: "picked_up", state_label: "已接走" } }
        return { data: { state: "in_park", state_label: "在园中" } }
      }
    }
  })

  await harness.load()
  const designatePending = harness.api.handleDesignate(harness.api.cards.value[0])
  await flush()
  const reload = harness.api.loadData()
  await flush()
  await harness.api.resolveConfirmation(true)
  await designatePending
  assert.equal(harness.api.todayState.value, "picked_up")

  pendingToday.resolve({ data: { state: "in_park", state_label: "在园中" } })
  await reload
  const html = await harness.render()

  assert.equal(harness.api.todayState.value, "picked_up")
  assert.equal(harness.api.canDesignate.value, false)
  assert.match(html, /今日接送已完成/)
  assert.doesNotMatch(html, /设为今日接走人/)
})

test("designate 授权失效 40300 保留名单并显示指定失效", async (t) => {
  t.mock.method(console, "warn", () => {})
  const harness = createHarness(t, {
    fetchers: {
      fetchDesignatedPerson: async () => ({ data: { state: "none" } }),
      designatePickupPerson: async () => {
        harness.toasts.push({ title: "被指定人不在有效授权范围内", icon: "none" })
        throw Object.assign(new Error("授权已失效"), { code: 40300 })
      }
    }
  })

  await harness.load()
  const pending = harness.api.handleDesignate(harness.api.cards.value[0])
  await flush()
  await harness.api.resolveConfirmation(true)
  await pending
  const html = await harness.render()

  assert.equal(harness.api.showError.value, false)
  assert.equal(harness.api.persons.value.length, 1)
  assert.equal(harness.api.designationState.value, "auth_invalid")
  assert.match(html, /今日接走人授权已失效/)
  assert.match(html, /王磊/)
  assert.equal(harness.toasts.length, 1)
  assert.equal(harness.toasts[0].title, "被指定人不在有效授权范围内")
})

test("旧孩子指定预检 403 不得清空新孩子数据", async (t) => {
  t.mock.method(console, "warn", () => {})
  const pendingPreflight = deferred()
  const personB = { ...persons[0], id: 88, name: "李雷" }
  let deferPreflight = false
  const harness = createHarness(t, {
    fetchers: {
      fetchAllAuthorizedPersons: async (studentId) => ({ list: studentId === 7 ? persons : [personB], total: studentId === 7 ? persons.length : 1 }),
      fetchDesignatedPerson: async () => ({ data: { state: "none" } }),
      fetchPickupToday: async (studentId) => {
        if (studentId === 7 && deferPreflight) return pendingPreflight.promise
        return { data: { state: "in_park", state_label: "在园中" } }
      }
    }
  })

  await harness.load()
  deferPreflight = true
  const designatePending = harness.api.handleDesignate(harness.api.cards.value[0])
  await flush()
  harness.api.resolveConfirmation(true)
  await flush()

  harness.setSid(8)
  await harness.api.loadData()
  pendingPreflight.reject(Object.assign(new Error("旧孩子无权访问"), { code: 40300 }))
  await designatePending
  const html = await harness.render()

  assert.equal(harness.api.showError.value, false)
  assert.deepEqual(harness.api.persons.value.map((person) => person.name), ["李雷"])
  assert.match(html, /李雷/)
  assert.doesNotMatch(html, /旧孩子无权访问/)
})

test("designate 40300 复核孩子失效时清空旧孩数据", async (t) => {
  t.mock.method(console, "warn", () => {})
  let resolverCalls = 0
  const harness = createHarness(t, {
    bindings: {
      resolvePickupStudentId: async () => {
        resolverCalls += 1
        if (resolverCalls > 1) throw new Error("当前孩子已失效，请重新选择")
        return 7
      }
    },
    fetchers: {
      fetchDesignatedPerson: async () => ({ data: { state: "none" } }),
      designatePickupPerson: async () => {
        throw Object.assign(new Error("无权查看该孩子的接送信息"), { code: 40300 })
      }
    }
  })

  await harness.load()
  const pending = harness.api.handleDesignate(harness.api.cards.value[0])
  await flush()
  await harness.api.resolveConfirmation(true)
  await pending
  const html = await harness.render()

  assert.equal(harness.api.showError.value, true)
  assert.deepEqual(harness.api.persons.value, [])
  assert.match(html, /当前孩子已失效/)
  assert.doesNotMatch(html, /王磊/)
})

test("删除授权人返回 403 时清空旧孩数据", async (t) => {
  t.mock.method(console, "warn", () => {})
  const harness = createHarness(t, {
    fetchers: {
      deleteAuthorizedPerson: async () => {
        throw Object.assign(new Error("当前孩子无权访问"), { code: 40300 })
      }
    }
  })

  await harness.load()
  harness.api.openDetail(harness.api.cards.value[0])
  const pending = harness.api.handleDelete(harness.api.detailCard.value)
  await flush()
  await harness.api.resolveConfirmation(true)
  await pending
  const html = await harness.render()

  assert.equal(harness.api.showError.value, true)
  assert.equal(harness.api.detailId.value, null)
  assert.deepEqual(harness.api.persons.value, [])
  assert.match(html, /当前孩子无权访问/)
})

test("clearStudentData 取消在途刷新且错误态不被骨架遮挡", async (t) => {
  t.mock.method(console, "warn", () => {})
  const pending = deferred()
  const harness = createHarness(t, {
    fetchers: {
      fetchAllAuthorizedPersons: async () => pending.promise
    }
  })

  const reload = harness.api.loadData()
  await flush()
  harness.api.clearStudentData("当前孩子已失效")
  pending.resolve({ list: persons, total: persons.length })
  await reload
  const html = await harness.render()

  assert.equal(harness.api.loading.value, false)
  assert.equal(harness.api.showError.value, true)
  assert.deepEqual(harness.api.persons.value, [])
  assert.match(html, /当前孩子已失效/)
  assert.doesNotMatch(html, /王磊/)
})

test("切孩后旧名单响应不能覆盖新孩子数据", async (t) => {
  t.mock.method(console, "warn", () => {})
  const pending = deferred()
  const personB = { ...persons[0], id: 88, name: "李雷" }
  let deferOld = false
  const harness = createHarness(t, {
    fetchers: {
      fetchAllAuthorizedPersons: async (studentId) => {
        if (studentId === 7 && deferOld) return pending.promise
        if (studentId === 8) return { list: [personB], total: 1 }
        return { list: persons, total: persons.length }
      }
    }
  })

  await harness.load()
  deferOld = true
  const oldLoad = harness.api.loadData()
  await flush()
  harness.setSid(8)
  await harness.api.loadData()
  const newHtml = await harness.render()
  assert.match(newHtml, /李雷/)
  assert.deepEqual(harness.api.persons.value.map((person) => person.name), ["李雷"])

  pending.resolve({ list: persons, total: persons.length })
  await oldLoad
  const afterLateResponse = await harness.render()
  assert.match(afterLateResponse, /李雷/)
  assert.deepEqual(harness.api.persons.value.map((person) => person.name), ["李雷"])
})

test("已接走时管理页不再提供今日接走人指定", async (t) => {
  t.mock.method(console, "warn", () => {})
  const harness = createHarness(t, {
    fetchers: {
      fetchPickupToday: async () => ({ data: { state: "picked_up", state_label: "已接走" } })
    }
  })

  await harness.load()
  const html = await harness.render()

  assert.match(html, /今日接送已完成/)
  assert.doesNotMatch(html, /设为今日接走人/)
  assert.equal(harness.api.canDesignate.value, false)
})

test("今日状态加载失败单独提示并允许独立重试，不伪装成未指定", async (t) => {
  t.mock.method(console, "warn", () => {})
  let todayAttempts = 0
  let personAttempts = 0
  const harness = createHarness(t, {
    fetchers: {
      fetchAllAuthorizedPersons: async () => {
        personAttempts += 1
        if (personAttempts > 1) throw new Error("roster unavailable")
        return { list: persons, total: persons.length }
      },
      fetchPickupToday: async () => {
        todayAttempts += 1
        if (todayAttempts === 1) throw new Error("network")
        return { data: { state: "in_park", state_label: "在园中" } }
      }
    }
  })

  await harness.load()
  const failedHtml = await harness.render()
  assert.match(failedHtml, /今日状态加载失败/)
  assert.match(failedHtml, /重试/)
  assert.equal(harness.api.canDesignate.value, false)

  await harness.api.refreshToday()
  const recoveredHtml = await harness.render()
  assert.doesNotMatch(recoveredHtml, /今日状态加载失败/)
  assert.equal(harness.api.canDesignate.value, true)
  assert.equal(todayAttempts, 2)
  assert.equal(personAttempts, 1, "今日状态重试不得重新请求名单")
})

test("空名单时今日状态错误与重试仍可见", async (t) => {
  t.mock.method(console, "warn", () => {})
  const harness = createHarness(t, {
    fetchers: {
      fetchAllAuthorizedPersons: async () => ({ list: [], total: 0 }),
      fetchPickupToday: async () => { throw new Error("network") }
    }
  })

  await harness.load()
  const html = await harness.render()

  assert.match(html, /今日状态加载失败/)
  assert.match(html, /重试/)
  assert.match(html, /还没有添加其他接送人/)
})

test("空态与错误态主操作使用至少 44px 命中区", () => {
  const source = readFileSync(PAGE_FILE, "utf8")
  assert.match(source, /class="pickup-state"/)
  assert.match(source, /\.pickup-state\s+:deep\(\.dna-button\.is-sm\)\s*\{[^}]*height:\s*104rpx/s)
})

test("今日状态重试使用 44px 按钮语义", () => {
  const source = readFileSync(PAGE_FILE, "utf8")
  assert.match(source, /<button[^>]*class="banner-action"/)
  assert.match(source, /\.banner-action\s*\{[^}]*min-height:\s*88rpx/s)
})

test("提交前重验发现已接走时不再发送指定请求", async (t) => {
  t.mock.method(console, "warn", () => {})
  let todayCalls = 0
  const harness = createHarness(t, {
    fetchers: {
      fetchDesignatedPerson: async () => ({ data: { state: "none" } }),
      fetchPickupToday: async () => {
        todayCalls += 1
        if (todayCalls === 1) return { data: { state: "in_park", state_label: "在园中" } }
        return { data: { state: "picked_up", state_label: "已接走" } }
      },
      designatePickupPerson: async (personId, studentId) => {
        harness.calls.push(["designate", personId, studentId])
      }
    }
  })

  await harness.load()
  const designatePending = harness.api.handleDesignate(harness.api.cards.value[0])
  await flush()
  assert.equal(harness.api.confirmation.value !== null, true)
  await harness.api.resolveConfirmation(true)
  await designatePending
  await flush()

  assert.equal(todayCalls, 2)
  assert.equal(harness.calls.some(([name]) => name === "designate"), false)
  assert.equal(harness.api.todayState.value, "picked_up")
  assert.equal(harness.api.canDesignate.value, false)
})

test("历史记录失败不阻断授权人名单，并提供独立重试", async (t) => {
  t.mock.method(console, "warn", () => {})
  let attempts = 0
  const harness = createHarness(t, {
    fetchers: {
      fetchPickupRecords: async () => {
        attempts += 1
        if (attempts === 1) throw new Error("network")
        return { data: { list: records } }
      }
    }
  })

  await harness.load()
  harness.api.switchTab("history")
  const failedHtml = await harness.render()
  assert.match(failedHtml, /历史记录加载失败/)
  assert.match(failedHtml, /重试/)

  await harness.api.loadRecords(7)
  const recoveredHtml = await harness.render()
  assert.match(recoveredHtml, /12月4日/)
  assert.doesNotMatch(recoveredHtml, /历史记录加载失败/)
  assert.equal(attempts, 2)
})
