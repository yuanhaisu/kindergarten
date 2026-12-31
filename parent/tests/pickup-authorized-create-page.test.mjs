import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { compileScript, compileTemplate, parse } from "@vue/compiler-sfc"
import * as vue from "vue"
import { renderToString } from "@vue/server-renderer"

import { RELATION_OPTIONS, relationCode, relationLabel } from "../src/utils/relation.js"
import * as pickup from "../src/utils/pickup.mjs"
import { todayKey } from "../src/utils/time.js"
import { bindParentDraft } from "../src/utils/dedicatedDraft.mjs"
import { parentPageSession } from "./dedicated-fixture.mjs"

const vueBindings = Object.fromEntries(
  Object.entries(vue).filter(([key]) => /^[A-Za-z_$][\w$]*$/.test(key))
)
const HERE = dirname(fileURLToPath(import.meta.url))
const PAGE_FILE = join(HERE, "../src/pages/pickup/authorized-create.vue")
const source = readFileSync(PAGE_FILE, "utf8")
const { descriptor } = parse(source, { filename: PAGE_FILE })
const compiledScript = compileScript(descriptor, { id: "parent-pickup-authorized-create-test" })
const compiledPage = compiledScript.content
  .replace(/^import\s+[\s\S]*?\s+from\s+["'][^"']+["'];?\s*$/gm, "")
  .replace("export default", "return")
const templateSource = compileTemplate({
  source: descriptor.template.content,
  filename: PAGE_FILE,
  id: "parent-pickup-authorized-create-test",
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

const DnaPage = {
  props: ["bottomSpace", "maxWidth"],
  render() { return vue.h("main", [this.$slots.default?.(), this.$slots.bottom?.()]) }
}
const DnaCard = {
  props: ["padded", "customClass"],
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

function createHarness(t, overrides = {}) {
  let loadHandler
  let unloadHandler
  let sid = 7
  const calls = []
  const toasts = []
  const navigations = []
  const timers = []
  const pickers = []
  const previousUni = globalThis.uni
  globalThis.uni = {
    showToast(options) { toasts.push(options) },
    setNavigationBarTitle(options) { calls.push(["title", options.title]) },
    navigateBack(options) { navigations.push(["back", options]) },
    redirectTo(options) { navigations.push(["redirect", options]) },
    hideKeyboard() {},
    chooseImage(options) { pickers.push(options) }
  }
  t.mock.method(globalThis, "setTimeout", (handler, delay) => {
    timers.push({ handler, delay })
    return timers.length
  })
  t.after(() => {
    if (previousUni === undefined) delete globalThis.uni
    else globalThis.uni = previousUni
  })

  const person = {
    id: 2,
    name: "王磊",
    relation: "father",
    phone: "139****2035",
    status: 1,
    review_status: 1,
    review_status_label: "已通过",
    auth_type: "permanent",
    auth_type_label: "长期授权",
    expire_at: null,
    avatar: "",
    allow_pickup: true,
    allow_view_record: false,
    allow_view_status: false,
    allow_growth_view: false,
    notify_on_pickup: true
  }
  const fetchers = {
    ensureLogin: async () => {},
    getCurrentStudentId: () => sid,
    syncCurrentStudentFromOverview() {},
    resolvePickupStudentId: async () => sid,
    fetchParentHomeOverview: async () => ({
      data: { current_student: { id: sid, name: "乐乐", class_name: "小一班" } }
    }),
    fetchAllAuthorizedPersons: async () => ({ list: [person], total: 1 }),
    createAuthorizedPerson: async (payload, studentId) => {
      calls.push(["create", payload, studentId])
      return { data: { id: 99, review_status: 0, review_status_label: "待审核" } }
    },
    updateAuthorizedPerson: async (id, payload, studentId) => {
      calls.push(["update", id, payload, studentId])
      return { data: { id, review_status: 0, review_status_label: "待审核" } }
    },
    uploadFile: async (options) => {
      calls.push(["upload", options])
      return { data: { file_url: "https://cdn.example.com/pickup/person.jpg" } }
    },
    readAuthorizedPersonSnapshot: () => null,
    clearAuthorizedPersonSnapshot() {},
    ...overrides.fetchers
  }
  const bindings = {
    ...vueBindings,
    onLoad(handler) { loadHandler = handler },
    onUnload(handler) { unloadHandler = handler },
    bindParentDraft,
    parentSession: overrides.parentSession ?? null,
    getCurrentPages: () => [{}, {}],
    RELATION_OPTIONS,
    relationCode,
    relationLabel,
    ...pickup,
    todayKey,
    config: { uploadURL: "/common/upload" },
    PageShell: {
      props: ["bottomSpace", "maxWidth"],
      render() { return vue.h("main", [this.$slots.default?.(), this.$slots.bottom?.()]) }
    },
    DnaPage,
    readWechatNavigationMetrics: () => ({ top: 47, contentHeight: 44, height: 91 }),
    navigationBarStyle: ({ top, height }) => ({ paddingTop: top + "px", minHeight: height + "px" }),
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
  const failChoice = (err, picker = -1) => pickers.at(picker)?.fail?.(err)
  return {
    api,
    calls,
    toasts,
    navigations,
    timers,
    render,
    load: async (options = {}) => {
      await loadHandler?.(options)
      await flush()
    },
    unload: () => unloadHandler?.(),
    choose: async (path = "wxfile://tmp/pickup.jpg", picker = -1) => {
      const chooseOptions = pickers.at(picker)
      assert.ok(chooseOptions, "chooseImage must be opened first")
      chooseOptions.success({ tempFilePaths: [path], tempFiles: [{ path }] })
      await flush()
    },
    failChoice,
    cancelChoice: () => failChoice({ errMsg: "chooseImage:fail cancel" })
  }
}

function fillValidForm(api) {
  api.form.value.name = "陈秀兰"
  api.form.value.phone = "13700004418"
  api.form.value.relation = "maternal_grandmother"
}

test("添加授权人拒绝无效手机号段且不提交", async (t) => {
  const harness = createHarness(t)
  await harness.load()
  fillValidForm(harness.api)
  harness.api.form.value.phone = "12345678901"

  await harness.api.handleSubmit()

  assert.equal(harness.calls.filter(([name]) => name === "create").length, 0)
  assert.equal(harness.api.phoneError.value, true)
  assert.match(await harness.render(), /手机号格式不正确/)
})

test("添加授权人用严格当前孩子解析，失效时不显示首孩姓名", async (t) => {
  t.mock.method(console, "warn", () => {})
  const harness = createHarness(t, {
    fetchers: {
      resolvePickupStudentId: async () => { throw new Error("当前孩子已失效，请重新选择") },
      fetchParentHomeOverview: async () => ({ data: { current_student: { id: 8, name: "朵朵" } } })
    }
  })

  await harness.load()

  assert.equal(harness.api.loadError.value, "当前孩子已失效，请重新选择")
  assert.equal(harness.api.studentName.value, "")
  assert.doesNotMatch(await harness.render(), /朵朵/)
})

test("关闭允许接走时提示暂时不能接走", async (t) => {
  const harness = createHarness(t)
  await harness.load()

  harness.api.togglePerm("allowPickup")

  assert.equal(harness.api.form.value.allowPickup, false)
  assert.ok(harness.toasts.some(options => options.title === "暂时不能接走"))
})

test("添加授权人说明出示接送码与老师扫码核验", async (t) => {
  const harness = createHarness(t)
  await harness.load()

  const html = await harness.render()

  assert.match(html, /出示接送码/)
  assert.match(html, /老师扫码核验/)
})

test("添加授权人 DNA B 默认态使用组件与 token，手机号独立行展示", async (t) => {
  const harness = createHarness(t)
  await harness.load()
  const html = await harness.render()

  assert.match(source, /import DnaPage from "@\/dna\/DnaPage\.vue"/)
  assert.match(source, /import DnaCard from "@\/dna\/DnaCard\.vue"/)
  assert.match(source, /import DnaButton from "@\/dna\/DnaButton\.vue"/)
  assert.match(source, /import DnaStateBlock from "@\/dna\/DnaStateBlock\.vue"/)
  assert.match(html, /class="page-title">添加授权人/)
  for (const name of ["form-card", "extra-card", "perm-card"]) {
    assert.ok(html.includes(`<view class="${name}">`), `${name} 应在页面内层应用留白`)
  }
  assert.match(html, /data-field="phone"/)
  assert.match(html, /短信验证即将开放/)
  assert.match(html, /提交审核/)
  assert.doesNotMatch(source, /PageShell|\$gradient-brand|box-shadow\s*:|remixicon/)
})

test("必填校验就地显示错误，不创建授权人也不弹 toast", async (t) => {
  t.mock.method(console, "warn", () => {})
  const harness = createHarness(t)
  await harness.load()

  await harness.api.handleSubmit()
  const html = await harness.render()

  assert.equal(harness.api.submitAttempted.value, true)
  assert.match(html, /请填写姓名/)
  assert.match(html, /请填写 11 位手机号/)
  assert.match(html, /还需填写：姓名、手机号/)
  assert.equal(harness.calls.some(([name]) => name === "create"), false)
  assert.equal(harness.toasts.length, 0)
})

test("提交失败保留表单并提供重试，重试成功后返回列表", async (t) => {
  t.mock.method(console, "warn", () => {})
  let attempts = 0
  const harness = createHarness(t, {
    fetchers: {
      createAuthorizedPerson: async (payload, studentId) => {
        attempts += 1
        harness.calls.push(["create", payload, studentId])
        if (attempts === 1) throw new Error("网络不太稳定")
        return { data: { id: 99, review_status: 0, review_status_label: "待审核" } }
      }
    }
  })
  await harness.load()
  fillValidForm(harness.api)

  await harness.api.handleSubmit()
  const failedHtml = await harness.render()
  assert.match(failedHtml, /网络不太稳定/)
  assert.match(failedHtml, /重试提交/)
  assert.doesNotMatch(failedHtml, /class="fail-retry"/)
  assert.equal(harness.api.form.value.name, "陈秀兰")
  assert.equal(harness.api.form.value.phone, "13700004418")
  assert.equal(harness.api.submitting.value, false)

  await harness.api.handleSubmit()
  assert.equal(attempts, 2)
  assert.equal(harness.api.submitted.value, true)
  assert.equal(harness.toasts.at(-1).title, "已提交，待园所审核")
  harness.timers.at(-1).handler()
  assert.equal(harness.navigations.at(-1)[0], "back")
})

test("提交中显示提交中并拒绝重复提交", async (t) => {
  const pending = deferred()
  let createCalls = 0
  const harness = createHarness(t, {
    fetchers: {
      createAuthorizedPerson: async () => {
        createCalls += 1
        return pending.promise
      }
    }
  })
  await harness.load()
  fillValidForm(harness.api)

  const submitting = harness.api.handleSubmit()
  await flush()
  const html = await harness.render()
  assert.equal(harness.api.submitting.value, true)
  assert.match(html, /提交中…/)

  await harness.api.handleSubmit()
  assert.equal(createCalls, 1)

  pending.resolve({ data: { id: 99, review_status: 0, review_status_label: "待审核" } })
  await submitting
  assert.equal(harness.api.submitting.value, false)
})

test("编辑预填保留脱敏手机号提示，提交不把掩码写回", async (t) => {
  t.mock.method(console, "warn", () => {})
  const person = {
    id: 2,
    name: "王磊",
    relation: "father",
    phone: "139****2035",
    status: 1,
    review_status: 1,
    review_status_label: "已通过",
    auth_type: "permanent",
    auth_type_label: "长期授权",
    expire_at: null,
    avatar: "",
    allow_pickup: true,
    allow_view_record: false,
    allow_view_status: false,
    allow_growth_view: false,
    notify_on_pickup: true
  }
  const harness = createHarness(t, {
    fetchers: {
      readAuthorizedPersonSnapshot: () => person
    }
  })
  await harness.load({ mode: "edit", id: "2" })
  const defaultHtml = await harness.render()

  assert.match(defaultHtml, /class="page-title">编辑授权人/)
  assert.match(defaultHtml, /原手机号 139\*\*\*\*2035；留空表示不修改/)
  assert.equal(harness.api.form.value.phone, "")
  assert.equal(harness.api.isEdit.value, true)

  harness.api.form.value.name = "王磊（更新）"
  await harness.api.handleSubmit()
  const updateCall = harness.calls.find(([name]) => name === "update")
  assert.ok(updateCall)
  assert.equal(updateCall[1], "2")
  assert.equal(updateCall[3], 7)
  assert.equal(updateCall[2].name, "王磊（更新）")
  assert.equal(Object.hasOwn(updateCall[2], "phone"), false)
  assert.doesNotMatch(JSON.stringify(updateCall[2]), /139\*\*\*\*2035/)
  assert.equal(harness.toasts.at(-1).title, "已保存，修改需重新审核")
})

function dedicatedEdit(t) {
  const students = [{ id: 7 }, { id: 8 }]
  const session = parentPageSession(students)
  session.choose(8, students[1])
  const avatar = "https://media.invalid/pickup/original.jpg?signature=synthetic"
  const person = { id: 12, name: "合成接送人", relation: "mother", avatar, allow_pickup: true }
  const requests = []
  const requestWithAuth = async options => {
    requests.push(options)
    if (options.method === "GET") {
      return { data: { list: [{ ...person, id: 11, avatar: "" }, person], total: 2 } }
    }
    return { data: { id: 12, review_status: 1, review_status_label: "已通过" } }
  }
  // 保留专属端的快照规则、名单查询与 PUT 封装，只替换 HTTP 边界。
  const modules = ["utils/pickup-cache.js", "api/parent-pickup.js"].map(file =>
    readFileSync(join(HERE, "../src", file), "utf8")
      .replace(/^import\s+[\s\S]*?\s+from\s+["'][^"']+["'];?\s*$/gm, "")
      .replace(/^export /gm, "")
  ).join("\n")
  const endpoints = new Function("parentSession", "requestWithAuth", modules + `
    return { readAuthorizedPersonSnapshot, clearAuthorizedPersonSnapshot, fetchAllAuthorizedPersons, updateAuthorizedPerson }
  `)(session, requestWithAuth)
  const harness = createHarness(t, {
    parentSession: session,
    fetchers: {
      ...endpoints,
      getCurrentStudentId: () => session.studentId,
      resolvePickupStudentId: async () => session.studentId,
      fetchParentHomeOverview: async () => ({ data: { current_student: students[1], students } })
    }
  })
  globalThis.uni.getStorageSync = () => ({ ...person, avatar: "https://media.invalid/stale.jpg" })
  return { harness, avatar, requests, session, students }
}

test("专属家长编辑时从当前孩子名单找到授权人，关闭接走权限仍回传原图", async (t) => {
  const { harness, avatar, requests } = dedicatedEdit(t)
  await harness.load({ mode: "edit", id: "12" })
  assert.ok((await harness.render()).includes(`src="${avatar}"`))
  harness.api.togglePerm("allowPickup")
  await harness.api.handleSubmit()

  assert.deepEqual(requests.map(r => [r.method, r.url]), [
    ["GET", "/parent/pickup/authorized-persons"],
    ["PUT", "/parent/pickup/authorized-persons/12?student_id=8"]
  ])
  assert.equal(requests[0].data.student_id, 8)
  assert.equal(requests[1].silent, true)
  assert.equal(requests[1].data.avatar, avatar)
  assert.equal(requests[1].data.allow_pickup, false)
  assert.equal(harness.calls.some(([kind]) => kind === "upload"), false)
  assert.equal(harness.toasts.at(-1).title, "已保存（已通过）")
})

test("专属家长撤销本次换图后恢复原图，保存时不提交新照片或清空头像", async (t) => {
  const { harness, avatar, requests } = dedicatedEdit(t)
  await harness.load({ mode: "edit", id: "12" })
  harness.api.pickAvatar()
  await harness.choose()
  assert.match(await harness.render(), /cdn\.example\.com\/pickup\/person\.jpg/)

  harness.api.removeAvatar()
  assert.ok((await harness.render()).includes(`src="${avatar}"`))
  await harness.api.handleSubmit()
  const writes = requests.filter(r => r.method === "PUT")
  assert.equal(writes.length, 1)
  assert.equal(writes[0].data.avatar, avatar)
})

test("专属家长换孩后撤下原头像并忽略迟到的选图结果", async (t) => {
  const { harness, avatar, requests, session, students } = dedicatedEdit(t)
  await harness.load({ mode: "edit", id: "12" })
  assert.ok((await harness.render()).includes(`src="${avatar}"`))
  harness.api.pickAvatar()

  session.choose(7, students[0])
  await harness.choose()
  await harness.api.handleSubmit()

  assert.equal(harness.calls.some(([kind]) => kind === "upload"), false)
  assert.equal(requests.some(r => r.method === "PUT"), false)
  assert.doesNotMatch(await harness.render(), /media\.invalid|cdn\.example\.com|合成接送人/)
  assert.equal(harness.toasts.length, 0)
})

test("专属家长失去同意状态后丢弃在途头像并阻止旧页面重试", async (t) => {
  const pending = deferred()
  const session = parentPageSession()
  const uploads = []
  const harness = createHarness(t, {
    parentSession: session,
    fetchers: {
      uploadFile: options => { uploads.push(options); return pending.promise }
    }
  })
  await harness.load()
  harness.api.pickAvatar()
  await harness.choose()
  assert.match(await harness.render(), /wxfile:\/\/tmp\/pickup\.jpg/)

  session.setConsent(false)
  harness.api.retryAvatar()
  pending.resolve({ data: { file_url: "https://media.invalid/revoked.jpg" } })
  await flush()

  assert.equal(uploads.length, 1)
  assert.doesNotMatch(await harness.render(), /wxfile:|media\.invalid|上传中…/)
  assert.equal(harness.toasts.length, 0)
})

test("专属家长提交等待登录时更换身份，旧表单不得发起写入", async (t) => {
  const login = deferred()
  const session = parentPageSession()
  let loginCalls = 0
  const harness = createHarness(t, {
    parentSession: session,
    fetchers: { ensureLogin: () => ++loginCalls === 1 ? Promise.resolve() : login.promise }
  })
  await harness.load()
  fillValidForm(harness.api)

  const saving = harness.api.handleSubmit()
  session.clear()
  login.resolve()
  await saving

  assert.equal(harness.calls.some(([kind]) => kind === "create"), false)
  assert.equal(harness.toasts.length, 0)
  assert.equal(harness.timers.length, 0)
})

test("专属家长提交在途时卸载页面，迟到成功不得提示或安排返回", async (t) => {
  const pending = deferred()
  let writes = 0
  const harness = createHarness(t, {
    parentSession: parentPageSession(),
    fetchers: { createAuthorizedPerson: () => { writes += 1; return pending.promise } }
  })
  await harness.load()
  fillValidForm(harness.api)

  const saving = harness.api.handleSubmit()
  await flush()
  assert.equal(writes, 1)
  harness.unload()
  pending.resolve({ data: { review_status: 0 } })
  await saving

  assert.equal(harness.toasts.length, 0)
  assert.equal(harness.timers.length, 0)
  assert.doesNotMatch(await harness.render(), /陈秀兰|已提交/)
})

test("专属家长创建在途时卸载页面，限于表单的失败不弹出全局提示", async (t) => {
  const pending = deferred()
  const harness = createHarness(t, {
    parentSession: parentPageSession(),
    fetchers: {
      async createAuthorizedPerson(_payload, _studentId, options) {
        try {
          return await pending.promise
        } catch (err) {
          if (!options?.silent) uni.showToast({ title: err.message, icon: "none" })
          throw err
        }
      }
    }
  })
  await harness.load()
  fillValidForm(harness.api)
  const saving = harness.api.handleSubmit()
  await flush()
  assert.match(await harness.render(), /提交中…/)

  harness.unload()
  pending.reject(new Error("合成请求失败"))
  await saving

  assert.equal(harness.toasts.length, 0)
  assert.doesNotMatch(await harness.render(), /合成请求失败|重试提交/)
})

test("专属家长保存失败在表单显示原因，并可重试保存", async (t) => {
  t.mock.method(console, "warn", () => {})
  let writes = 0
  const harness = createHarness(t, {
    parentSession: parentPageSession(),
    fetchers: {
      async updateAuthorizedPerson(_id, _payload, _studentId, options) {
        if (++writes === 1) {
          if (!options?.silent) uni.showToast({ title: "合成网络错误", icon: "none" })
          throw new Error("合成网络错误")
        }
        return { data: { review_status: 1 } }
      }
    }
  })
  await harness.load({ mode: "edit", id: "2" })
  await harness.api.handleSubmit()
  const failedHtml = await harness.render()
  assert.match(failedHtml, /合成网络错误/)
  assert.match(failedHtml, /重试提交/)
  assert.equal(harness.toasts.length, 0)

  await harness.api.handleSubmit()
  assert.equal(writes, 2)
  assert.equal(harness.toasts.at(-1)?.title, "已保存（已通过）")
})

test("专属家长提交成功后换孩，旧页面定时器不得关闭新页面", async (t) => {
  const { harness, session, students } = dedicatedEdit(t)
  await harness.load({ mode: "edit", id: "12" })
  await harness.api.handleSubmit()
  assert.equal(harness.toasts.at(-1)?.title, "已保存（已通过）")
  assert.equal(harness.timers.length, 1)

  session.choose(7, students[0])
  harness.timers[0].handler()

  assert.equal(harness.navigations.length, 0)
})

test("专属接送人换孩后，迟到的原生输入与关系选择不再恢复旧联系人", async t => {
  const students = [{ id: 7 }, { id: 8 }]
  const session = parentPageSession(students)
  session.choose(7, students[0])
  const { api, load, render } = createHarness(t, { parentSession: session })
  await load()
  api.form.value.name = "合成旧联系人"
  assert.equal(api.onPhoneInput({ detail: { value: "321" } }), "321")
  session.choose(8, students[1])
  const clean = { ...api.form.value }
  assert.equal(clean.name, "")
  assert.equal(clean.phone, "")
  // 原生输入组件最后的更新可能在页面失效后才交给 v-model。
  api.form.value.name = "失效输入"
  api.onPhoneInput({ detail: { value: "456" } })
  api.onIdInput({ detail: { value: "789" } })
  api.onExpireChange({ detail: { value: "2099-03-20" } })
  api.selectRelation("other")
  assert.deepEqual(api.form.value, clean)
  assert.equal(api.touched.value.expire, false)
  assert.doesNotMatch(await render(), /失效输入|合成旧联系人|456|789|2099-03-20/)
})

test("专属家长等待解析孩子期间换孩，旧页面不再请求概览", async (t) => {
  const selection = deferred()
  const students = [{ id: 7 }, { id: 8 }]
  const session = parentPageSession(students)
  session.choose(7, students[0])
  let overviews = 0
  const harness = createHarness(t, {
    parentSession: session,
    fetchers: {
      resolvePickupStudentId: () => selection.promise,
      fetchParentHomeOverview: async () => {
        overviews += 1
        return { data: { current_student: { id: 8, name: "另一名合成幼儿" } } }
      }
    }
  })
  await harness.load()

  session.choose(8, students[1])
  selection.resolve(8)
  await flush()

  assert.equal(overviews, 0)
  assert.doesNotMatch(await harness.render(), /另一名合成幼儿/)
})

test("专属家长切走后，迟到的名单不得回填旧授权人", async (t) => {
  const pending = deferred()
  const session = parentPageSession()
  const harness = createHarness(t, {
    parentSession: session,
    fetchers: { fetchAllAuthorizedPersons: () => pending.promise }
  })
  await harness.load({ mode: "edit", id: "2" })
  session.clear()
  pending.resolve({ list: [{ id: 2, name: "旧合成授权人", avatar: "https://media.invalid/stale.jpg" }] })
  await flush()

  assert.equal(harness.api.form.value.name, "")
  assert.equal(harness.api.avatarPreview.value, "")
  assert.doesNotMatch(await harness.render(), /旧合成授权人|media\.invalid/)
})

test("专属接送人选图未返回时不能先提交，取消后可以提交", async t => {
  const h = createHarness(t, { parentSession: parentPageSession() })
  await h.load()
  fillValidForm(h.api)
  h.api.pickAvatar()
  await h.api.handleSubmit()
  assert.equal(h.calls.filter(([kind]) => kind === "create").length, 0)
  h.cancelChoice()
  await h.api.handleSubmit()
  assert.equal(h.calls.filter(([kind]) => kind === "create").length, 1)
})

test("专属家长取消选图后仍可选择头像，已结束的选择回调不得上传", async (t) => {
  const harness = createHarness(t, { parentSession: parentPageSession() })
  await harness.load()
  harness.api.pickAvatar()
  harness.cancelChoice()
  harness.api.pickAvatar()

  await harness.choose("wxfile://tmp/cancelled.jpg", 0)
  await harness.choose("wxfile://tmp/current.jpg")

  assert.deepEqual(harness.calls.filter(([kind]) => kind === "upload").map(([, options]) => options.filePath), [
    "wxfile://tmp/current.jpg"
  ])
  assert.match(await harness.render(), /cdn\.example\.com\/pickup\/person\.jpg/)
})

test("专属头像选择失败提示重试且日志不含平台原始错误，主动取消静默", async (t) => {
  const warnings = []
  t.mock.method(console, "warn", (...args) => warnings.push(args))
  const harness = createHarness(t, { parentSession: parentPageSession() })
  await harness.load()
  harness.api.pickAvatar()
  harness.cancelChoice()
  assert.deepEqual(harness.toasts, [])
  assert.deepEqual(warnings, [])

  harness.api.pickAvatar()
  harness.failChoice({ errMsg: "chooseImage:fail denied wxfile://tmp/synthetic-private.jpg?signature=test" })
  assert.equal(harness.toasts.length, 1)
  assert.match(harness.toasts[0].title, /选择照片失败.*重试/)
  assert.equal(warnings.length, 1)
  assert.doesNotMatch(JSON.stringify([harness.toasts, warnings]), /wxfile:|synthetic-private|signature=/)

  harness.api.pickAvatar()
  await harness.choose()
  assert.equal(harness.calls.filter(([kind]) => kind === "upload").length, 1)
  assert.equal(harness.toasts.at(-1)?.title, "照片已上传")
})

test("专属头像选择失效后，迟到的失败不提示也不记录", async (t) => {
  const warnings = []
  t.mock.method(console, "warn", (...args) => warnings.push(args))
  const session = parentPageSession()
  const harness = createHarness(t, { parentSession: session })
  await harness.load()
  harness.api.pickAvatar()

  session.setConsent(false)
  harness.failChoice({ errMsg: "chooseImage:fail denied" })

  assert.deepEqual(harness.toasts, [])
  assert.deepEqual(warnings, [])
})

test("专属家长取消改选后可重试原头像，连续点击只发出一次重试", async (t) => {
  t.mock.method(console, "warn", () => {})
  const retry = deferred()
  const paths = []
  const harness = createHarness(t, {
    parentSession: parentPageSession(),
    fetchers: {
      uploadFile: ({ filePath }) => {
        paths.push(filePath)
        if (paths.length === 1) return Promise.reject(new Error("合成网络异常"))
        return retry.promise
      }
    }
  })
  await harness.load()
  harness.api.pickAvatar()
  await harness.choose()
  assert.match(await harness.render(), /合成网络异常/)

  harness.api.pickAvatar()
  harness.cancelChoice()
  harness.api.retryAvatar()
  harness.api.retryAvatar()
  retry.resolve({ data: { file_url: "https://media.invalid/retry.jpg" } })
  await flush()

  assert.deepEqual(paths, ["wxfile://tmp/pickup.jpg", "wxfile://tmp/pickup.jpg"])
  assert.match(await harness.render(), /media\.invalid\/retry\.jpg/)
  assert.equal(harness.toasts.filter(options => options.title === "照片已上传").length, 1)
})

test("上下文加载失败显示 DNA 错误态并可重试", async (t) => {
  t.mock.method(console, "warn", () => {})
  let attempts = 0
  const harness = createHarness(t, {
    fetchers: {
      fetchParentHomeOverview: async () => {
        attempts += 1
        if (attempts === 1) throw new Error("当前孩子无权访问")
        return { data: { current_student: { id: 7, name: "乐乐", class_name: "小一班" } } }
      }
    }
  })
  await harness.load()
  const failedHtml = await harness.render()
  assert.match(failedHtml, /页面加载失败/)
  assert.match(failedHtml, /当前孩子无权访问/)
  assert.match(failedHtml, /重试/)

  await harness.api.handleRetryLoad()
  assert.equal(attempts, 2)
  assert.equal(harness.api.loadError.value, "")
  assert.match(await harness.render(), /添加授权人/)
})
