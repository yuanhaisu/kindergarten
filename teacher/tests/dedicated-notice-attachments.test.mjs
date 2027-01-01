import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { compileScript, compileTemplate, parse } from "@vue/compiler-sfc"
import { transformWithEsbuild } from "vite"
import * as vue from "vue"
import { createTeacherSession } from "../src/utils/dedicatedSession.mjs"
import { app, login } from "./helpers/dedicated.mjs"

const id = "notice-attachments"
const filename = fileURLToPath(new URL("../src/pages/notice/create.vue", import.meta.url))
const { descriptor } = parse(readFileSync(filename, "utf8"), { filename })
const script = compileScript(descriptor, { id })
const { code } = await transformWithEsbuild(script.content, filename, {
  loader: "ts", target: "es2020", format: "cjs"
})
const load = new Function("module", "require", "uni", "getCurrentPages", code)
const template = compileTemplate({
  filename, id, source: descriptor.template.content,
  compilerOptions: { mode: "function", bindingMetadata: script.bindings }
})
assert.deepEqual(template.errors, [])
const render = new Function("Vue", template.code)({
  ...vue,
  resolveComponent: name => name,
  withDirectives: node => node
})
const flush = () => new Promise(resolve => setImmediate(resolve))

function* nodes(node, matches) {
  if (node?.props && matches(node.props)) yield node
  for (const child of Array.isArray(node?.children) ? node.children : []) yield* nodes(child, matches)
}

const small = { path: "tmp/first.jpg", size: 100 }
const second = { path: "tmp/second.jpg", size: 200 }
const oversized = { path: "tmp/large.jpg", size: 20 * 1024 * 1024 + 1 }

const defaultClasses = [{ class_id: 1, class_name: "测试班" }]

async function noticeEditor({
  dedicated = true,
  upload = async path => ({ file_url: path }),
  noticeId = 101,
  previewClassNames = ["测试班"],
  fetchClasses = async () => ({ data: { list: defaultClasses } }),
  fetchNotice = async id => ({
    data: {
      id, status: 0, can_edit: true, title: "测试通知", content: "测试正文",
      class_ids: [1], class_names: ["测试班"]
    }
  })
} = {}) {
  const session = dedicated ? createTeacherSession(app, () => ({ appId: app.app_id, envVersion: "trial" })) : null
  session?.accept(login())
  session?.consent("v2")
  const pages = [{ route: "pages/notice/index" }]
  const pickers = [], uploads = [], toasts = [], previews = [], writes = []

  async function open(noticeId) {
    pages.push({ route: "pages/notice/create", options: { id: String(noticeId) } })
    const hooks = {}
    const runtime = {
      chooseImage(options) { pickers.push(options) },
      setNavigationBarTitle() {},
      showToast({ title }) { toasts.push(title) }
    }
    const modules = {
      vue: { ...vue, onMounted(fn) { hooks.mount = fn } },
      "@dcloudio/uni-app": {
        onLoad(fn) { hooks.load = fn },
        onShow(fn) { hooks.show = fn },
        onHide(fn) { hooks.hide = fn },
        onUnload(fn) { hooks.unload = fn }
      },
      "@/components/StateBlock.vue": {},
      "@/utils/dedicatedSession.mjs": { teacherSession: session },
      "@/utils/mediaRefresh": { createMediaErrorHandler: () => () => {} },
      "@/utils/notice": { NOTICE_CATEGORIES: [], noticeCategoryLabel: () => "作业" },
      "@/api/http": {
        requestWithAuth: fetchClasses
      },
      "@/api/teacher-notices": {
        fetchTeacherNoticeTemplates: async () => ({ data: { list: [] } }),
        fetchTeacherNotice: fetchNotice,
        async previewTeacherNotice(payload) {
          previews.push(payload)
          return { data: { recipient_count: 3, class_names: previewClassNames } }
        },
        async updateTeacherNotice(id, payload) {
          writes.push({ id, payload })
          throw new Error("模拟写入失败，保留表单供复验")
        },
        async createTeacherNotice(payload) {
          writes.push({ payload })
          throw new Error("模拟写入失败，保留表单供复验")
        },
        async uploadNoticeAttachment(path) {
          uploads.push(path)
          return upload(path)
        }
      }
    }
    const mod = {}
    load(mod, key => {
      assert.ok(Object.hasOwn(modules, key), key)
      return modules[key]
    }, runtime, () => [...pages])
    const bindings = vue.proxyRefs(mod.exports.default.setup({}, { expose() {} }))
    hooks.load({ id: String(noticeId) })
    hooks.show?.()
    await hooks.mount()

    const rendered = matches => [...nodes(render({}, [], modules, bindings), matches)]
    const elements = name => rendered(props => props.class?.split(" ").includes(name))
    function click(name, index = 0) {
      const handler = elements(name)[index]?.props?.onClick
      assert.equal(typeof handler, "function", `${name} 必须绑定点击事件`)
      return () => handler({ type: "tap" })
    }
    return {
      hooks, click, elements,
      editState: () => rendered(props => props["loading-text"] === "正在核对通知…")[0]?.props,
      editTitle: title => elements("field-input")[0].props["onUpdate:modelValue"](title),
      images: () => elements("thumb-img").map(node => node.props.src),
      canRetry: () => elements("thumb-mask--error").length > 0
    }
  }

  return { open, page: await open(noticeId), session, pages, pickers, uploads, toasts, previews, writes }
}

test("编辑通知时，同名班级以原班级 ID 选中并贯穿草稿、预览和确认发布", async () => {
  const e = await noticeEditor({
    previewClassNames: ["同名班"],
    fetchClasses: async () => ({ data: { list: [
      { class_id: 11, class_name: "同名班" },
      { class_id: 22, class_name: "同名班" }
    ] } }),
    fetchNotice: async id => ({ data: {
      id, status: 0, can_edit: true, title: "原稿", content: "原文",
      class_ids: [22], class_names: ["同名班"]
    } })
  })
  e.page.click("cell-tap", 1)()
  const selected = e.page.elements("check-dot").map(node => node.props.class.split(" ").includes("on"))
  assert.deepEqual(e.page.elements("pick-name").map(node => node.children), ["同名班（编号 11）", "同名班（编号 22）"])
  e.page.click("sheet-btn--strong")()
  e.page.click("draft-btn")()
  await flush()
  await e.page.click("publish-btn")()
  assert.match(e.page.elements("preview-meta")[0].children, /同名班（编号 22）/)
  await e.page.click("dialog-btn--primary")()
  assert.deepEqual({
    selected,
    previews: e.previews.map(payload => payload.class_ids),
    writes: e.writes.map(({ id, payload }) => [id, payload.status, payload.class_ids])
  }, {
    selected: [false, true],
    previews: [[22]],
    writes: [[101, 0, [22]], [101, 2, [22]]]
  })
})

const one = { class_id: 11, class_name: "一班" }
const three = { class_id: 33, class_name: "三班" }

for (const scenario of [
  { name: "加载失败", original: [33], createFirst: () => { throw new Error("模拟名单不可用") } },
  { name: "缺少原班级", original: [11, 33], createFirst: () => [one] },
  { name: "班级 ID 重复", original: [33], createFirst: () => [three, { ...one, class_id: "33" }] },
  { name: "班级 ID 无效", original: [33], createFirst: () => [three, { ...one, class_id: true }] },
  { name: "响应结构不完整", original: [33], createFirst: () => undefined }
]) {
  test(`通知编辑的名单${scenario.name}时，重试前不写入且重试后保留原范围和新标题`, async () => {
    let reads = 0, recover
    const e = await noticeEditor({
      fetchClasses: async () => ({ data: { list: ++reads === 1 ? scenario.createFirst() :
        await new Promise(resolve => { recover = resolve }) } }),
      fetchNotice: async id => ({ data: {
        id, status: 0, can_edit: true, title: "服务器原标题", content: "服务器原正文",
        class_ids: scenario.original, class_names: ["一班", "三班"]
      } })
    })
    e.page.editTitle("本地新标题")
    assert.equal(e.page.elements("draft-btn")[0].props.disabled, true)
    e.page.click("draft-btn")()
    await e.page.click("publish-btn")()
    assert.deepEqual([e.writes, e.previews], [[], []])
    assert.match(e.page.elements("class-error")[0]?.children, /重试/)

    const retry = e.page.click("cell-tap", 1)
    retry()
    retry()
    assert.equal(reads, 2, "同一次名单恢复中不得重复发请求")
    e.page.click("draft-btn")()
    await e.page.click("publish-btn")()
    assert.deepEqual([e.writes, e.previews], [[], []])

    recover([one, { ...three, class_id: "33" }])
    await flush()
    assert.equal(e.page.elements("draft-btn")[0].props.disabled, false)
    e.page.click("draft-btn")()
    await flush()
    await e.page.click("publish-btn")()
    assert.deepEqual(e.writes.map(({ payload }) => [payload.title, payload.class_ids]),
      [["本地新标题", scenario.original]])
    assert.deepEqual(e.previews.map(payload => payload.class_ids), [scenario.original])
  })
}

for (const [scenario, detailIds, dedicated = true, status = 0] of [
  ["字段缺失", {}],
  ["字段为 null", { class_ids: null }],
  ["ID 重复", { class_ids: [33, 33] }],
  ["ID 无效", { class_ids: [33, -1] }],
  ["ID 类型不符", { class_ids: ["33"] }],
  ["字段在共享端缺失", {}, false],
  ["在定时通知中为空", { class_ids: [] }, true, 1],
  ["为空且与班名矛盾", { class_ids: [] }]
]) {
  test(`通知编辑的详情班级${scenario}时，重试用同一份详情恢复内容和班级`, async () => {
    let reads = 0, recover
    const e = await noticeEditor({
      dedicated,
      fetchClasses: async () => ({ data: { list: [one, three] } }),
      fetchNotice: async id => ({
        data: {
          id, status, can_edit: dedicated ? true : undefined,
          title: "服务器原标题", content: "服务器原正文", class_names: ["三班"],
          ...(++reads === 1 ? detailIds : await new Promise(resolve => { recover = resolve }))
        }
      })
    })
    assert.equal(e.page.elements("field-input").length, 0)
    assert.equal(e.page.elements("draft-btn").length, 0)
    assert.deepEqual([e.writes, e.previews], [[], []])
    assert.equal(e.page.editState()?.error, "原接收班级无法确认，请重试")
    assert.equal(e.page.editState()?.retryable, true)

    const retry = e.page.editState().onRetry
    retry()
    retry()
    assert.equal(reads, 2, "同一次详情恢复中不得重复发请求")
    assert.equal(e.page.elements("field-input").length, 0)
    assert.equal(e.page.editState()?.loading, true)
    assert.deepEqual([e.writes, e.previews], [[], []])
    recover({ title: "另一版本标题", content: "另一版本正文", class_ids: [11], class_names: ["一班"] })
    await flush()
    e.page.click("draft-btn")()
    await flush()
    e.page.editTitle("核对后修改的标题")
    retry()
    assert.equal(reads, 2, "迟到的错误页事件不能重新加载已打开的表单")
    e.page.click("draft-btn")()
    await flush()
    assert.deepEqual(e.writes.map(({ payload }) => [payload.title, payload.content, payload.class_ids]), [
      ["另一版本标题", "另一版本正文", [11]],
      ["核对后修改的标题", "另一版本正文", [11]]
    ])
  })
}

test("名单中的空白班名显示编号，编辑仍按原 ID 预览和保存", async () => {
  const e = await noticeEditor({
    previewClassNames: ["   "],
    fetchClasses: async () => ({ data: { list: [
      one, { class_id: 22, class_name: "" }, { class_id: 33, class_name: "   " }
    ] } }),
    fetchNotice: async id => ({ data: {
      id, status: 0, can_edit: true, title: "通知", content: "正文", class_ids: [33], class_names: ["   "]
    } })
  })
  e.page.click("cell-tap", 1)()
  assert.deepEqual(e.page.elements("pick-name").map(node => node.children), [
    "一班", "未命名班级（编号 22）", "未命名班级（编号 33）"
  ])
  e.page.click("sheet-btn--strong")()
  e.page.click("draft-btn")()
  await flush()
  await e.page.click("publish-btn")()
  assert.deepEqual(e.writes.map(({ payload }) => payload.class_ids), [[33]])
  assert.deepEqual(e.previews.map(payload => payload.class_ids), [[33]])
  assert.match(e.page.elements("preview-meta")[0].children, /未命名班级（编号 33）/)
})

for (const noticeId of [101, 0]) {
  test(noticeId ? "空的旧草稿等名单重试成功后才能保存，仍不预选班级" : "未选班级的新草稿在名单不可用时仍可保存", async () => {
    let reads = 0
    const e = await noticeEditor({
      noticeId,
      fetchClasses: async () => ++reads === 1 ? { data: {} } : { data: { list: [one] } },
      fetchNotice: async id => ({ data: { id, status: 0, can_edit: true, class_ids: [], class_names: [] } })
    })
    e.page.editTitle("暂不指定班级")
    if (noticeId) {
      assert.equal(e.page.elements("draft-btn")[0].props.disabled, true)
      e.page.click("draft-btn")()
      await e.page.click("publish-btn")()
      await flush()
      assert.deepEqual([e.writes, e.previews], [[], []])
      e.page.click("cell-tap", 1)()
      await flush()
      assert.equal(reads, 2)
    }
    assert.equal(e.page.elements("draft-btn")[0].props.disabled, false)
    e.page.click("draft-btn")()
    await flush()
    await e.page.click("publish-btn")()
    assert.deepEqual(e.writes.map(({ payload }) => [payload.status, payload.class_ids]), [[0, []]])
    assert.deepEqual(e.previews, [])
  })
}

test("新建通知首次取得名单仍预选第一个班，老师取消后可主动保存空草稿", async () => {
  const e = await noticeEditor({ noticeId: 0 })
  e.page.editTitle("新草稿")
  e.page.click("cell-tap", 1)()
  assert.match(e.page.elements("check-dot")[0].props.class, /\bon\b/)
  e.page.click("pick-row")()
  e.page.click("sheet-btn--strong")()
  e.page.click("draft-btn")()
  await flush()
  assert.deepEqual(e.writes.map(({ payload }) => payload.class_ids), [[]])
})

for (const [scenario, dedicated] of [["专属身份失效", true], ["共享页卸载", false]]) {
  test(`通知编辑的名单重试在${scenario}后返回时不解除草稿保护`, async () => {
    let reads = 0, recover
    const e = await noticeEditor({
      dedicated,
      fetchClasses: async () => ({ data: { list: ++reads === 1 ? [one] :
        await new Promise(resolve => { recover = resolve }) } }),
      fetchNotice: async id => ({ data: {
        id, status: 0, can_edit: true, title: "原稿", content: "原内容", class_ids: [33], class_names: ["三班"]
      } })
    })
    e.page.click("cell-tap", 1)()
    if (dedicated) e.session.clear()
    else e.page.hooks.unload?.()
    recover([three])
    await flush()
    assert.equal(e.page.elements("draft-btn")[0].props.disabled, true)
    await e.page.click("publish-btn")()
    e.page.click("draft-btn")()
    await flush()
    assert.deepEqual([e.previews, e.writes], [[], []])
  })
}

test("重试原接收范围时服务端收回专属编辑权限，不能重新开放表单", async () => {
  let reads = 0
  const e = await noticeEditor({
    fetchNotice: async id => ({
      data: ++reads === 1
        ? { id, status: 0, can_edit: true, title: "原稿", content: "原内容", class_names: ["测试班"] }
        : { id, status: 0, can_edit: false, class_ids: [1] }
    })
  })
  e.page.editState().onRetry()
  await flush()
  assert.deepEqual(e.page.elements("draft-btn"), [])
  assert.equal(e.page.elements("publish-btn")[0].children, "返回通知列表")
  assert.deepEqual([e.previews, e.writes], [[], []])
})

function pick(e, ...tempFiles) {
  const picker = e.pickers.at(-1)
  assert.ok(picker, "添加图片应打开微信选择器")
  picker.success({ tempFiles })
  picker.complete?.()
}

test("专属通知编辑页卸载后，同会话迟到的多图和超限结果不上传、不提示", async () => {
  const e = await noticeEditor()
  e.page.click("add-thumb")()
  e.page.hooks.unload()
  pick(e, small, oversized, second)
  await flush()
  assert.deepEqual({ uploads: e.uploads, toasts: e.toasts, images: e.page.images() }, {
    uploads: [], toasts: [], images: []
  })
})

test("专属老师打开另一通知编辑页，旧选图结果不能上传或进入任一页", async () => {
  const e = await noticeEditor()
  e.page.click("add-thumb")()
  e.pages.pop()
  const next = await e.open(102)
  pick(e, small, oversized)
  await flush()
  assert.deepEqual({ uploads: e.uploads, toasts: e.toasts, old: e.page.images(), next: next.images() }, {
    uploads: [], toasts: [], old: [], next: []
  })
  next.click("add-thumb")()
  pick(e, second)
  await flush()
  assert.deepEqual(next.images(), [second.path])
  assert.deepEqual(e.uploads, [second.path])
})

test("专属老师身份失效后，迟到的选图结果不上传、不提示", async () => {
  const e = await noticeEditor()
  e.page.click("add-thumb")()
  e.session.clear()
  pick(e, small, oversized)
  await flush()
  assert.deepEqual({ uploads: e.uploads, toasts: e.toasts }, { uploads: [], toasts: [] })
})

for (const leave of ["卸载", "身份失效", "被另一页面覆盖"]) {
  test(`专属通知编辑页${leave}后，旧添加与重试点击不会打开选择器或上传`, async () => {
    const e = await noticeEditor({ upload: async () => { throw new Error("模拟上传失败") } })
    const add = e.page.click("add-thumb")
    add()
    pick(e, small)
    await flush()
    const retry = e.page.click("thumb-mask--error")

    if (leave === "卸载") e.page.hooks.unload()
    if (leave === "身份失效") e.session.clear()
    if (leave === "被另一页面覆盖") {
      e.page.hooks.hide()
      e.pages.push({ route: "pages/notice/index" })
    }
    add()
    retry()
    await flush()
    assert.deepEqual({ pickers: e.pickers.length, uploads: e.uploads, toasts: e.toasts }, {
      pickers: 1, uploads: [small.path], toasts: []
    })
  })
}

for (const when of ["onHide 前", "onShow 前"]) {
  test(`原生选择器在 ${when}回调，专属通知编辑页仍保留本页选图`, async () => {
    const e = await noticeEditor()
    e.page.click("add-thumb")()
    if (when === "onShow 前") e.page.hooks.hide()
    pick(e, small, second)
    if (when === "onHide 前") e.page.hooks.hide()
    e.page.hooks.show()
    await flush()
    assert.deepEqual(e.uploads, [small.path, second.path])
    assert.deepEqual(e.page.images(), [small.path, second.path])
    assert.deepEqual(e.toasts, [])
  })
}

for (const dedicated of [true, false]) {
  test(`${dedicated ? "专属" : "共享"}老师当前编辑页只上传合规图片，失败后可点击重试`, async () => {
    let attempts = 0
    const e = await noticeEditor({ dedicated, upload: async path => {
      if (++attempts === 1) throw new Error("模拟上传失败")
      return { file_url: path }
    } })
    e.page.click("add-thumb")()
    pick(e, oversized, small)
    await flush()
    assert.deepEqual(e.uploads, [small.path])
    assert.deepEqual(e.page.images(), [small.path])
    assert.deepEqual(e.toasts, ["单张图片不能超过 20MB"])
    e.page.click("thumb-mask--error")()
    await flush()
    assert.deepEqual(e.uploads, [small.path, small.path])
    assert.deepEqual(e.page.images(), [small.path])
    assert.equal(e.page.canRetry(), false)
  })
}
