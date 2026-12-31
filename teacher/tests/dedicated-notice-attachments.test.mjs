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

function* controls(node, name) {
  if (node?.props?.class?.split(" ").includes(name)) yield node
  for (const child of Array.isArray(node?.children) ? node.children : []) yield* controls(child, name)
}

const small = { path: "tmp/first.jpg", size: 100 }
const second = { path: "tmp/second.jpg", size: 200 }
const oversized = { path: "tmp/large.jpg", size: 20 * 1024 * 1024 + 1 }

async function noticeEditor({ dedicated = true, upload = async path => ({ file_url: path }) } = {}) {
  const session = dedicated ? createTeacherSession(app, () => ({ appId: app.app_id, envVersion: "trial" })) : null
  session?.accept(login())
  session?.consent("v2")
  const pages = [{ route: "pages/notice/index" }]
  const pickers = [], uploads = [], toasts = []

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
        requestWithAuth: async () => ({ data: { list: [{ class_id: 1, class_name: "测试班" }] } })
      },
      "@/api/teacher-notices": {
        fetchTeacherNoticeTemplates: async () => ({ data: { list: [] } }),
        fetchTeacherNotice: async id => ({
          data: { id, status: 0, can_edit: true, title: "测试通知", content: "测试正文", class_names: ["测试班"] }
        }),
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

    const elements = name => [...controls(render({}, [], modules, bindings), name)]
    function click(name) {
      const handler = elements(name)[0]?.props?.onClick
      assert.equal(typeof handler, "function", `${name} 必须绑定点击事件`)
      return () => handler({ type: "tap" })
    }
    return {
      hooks, click,
      images: () => elements("thumb-img").map(node => node.props.src),
      canRetry: () => elements("thumb-mask--error").length > 0
    }
  }

  return { open, page: await open(101), session, pages, pickers, uploads, toasts }
}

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
