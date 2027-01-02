import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { compileScript, parse } from "@vue/compiler-sfc"
import { transformWithEsbuild } from "vite"
import * as vue from "vue"

const HERE = dirname(fileURLToPath(import.meta.url))
const FILE = join(HERE, "../src/pages/notice/detail.vue")
const vueBindings = Object.fromEntries(
  Object.entries(vue).filter(([key]) => /^[A-Za-z_$][\w$]*$/.test(key))
)
const flush = () => new Promise((resolve) => setImmediate(resolve))

async function loadSetup(bindings) {
  const { descriptor } = parse(readFileSync(FILE, "utf8"), { filename: FILE })
  const compiled = compileScript(descriptor, { id: "parent-notice-revoked-test" }).content
  const transformed = await transformWithEsbuild(compiled, FILE, {
    loader: "js",
    target: "es2020",
    format: "esm"
  })
  const javascript = transformed.code
    .replace(/^import\s+[\s\S]*?\s+from\s+["'][^"']+["'];?\s*$/gm, "")
    .replace(/export\s*\{\s*(\w+)\s+as\s+default\s*\};?/, "return $1")
    .replace("export default", "return")
  const component = new Function(
    ...Object.keys({ _defineComponent: vue.defineComponent, ...bindings }),
    javascript
  )(...Object.values({ _defineComponent: vue.defineComponent, ...bindings }))
  return component.setup({}, { expose() {} })
}

test("家长确认 PRD 与 v1 契约一致，不保留截止 409 分支", () => {
  const repoRoot = join(HERE, "../..")
  const prd = readFileSync(join(repoRoot, "docs/product/prd/pages/parent-07a-notice-confirm.md"), "utf8")
  const api = readFileSync(join(repoRoot, "backend/api/api-parent/02-notice.md"), "utf8")
  assert.doesNotMatch(prd, /409 截止|契约有截止 409|确认接口忽略截止|后端保证不触发/)
  assert.match(prd, /v1 不做确认截止/)
  assert.match(api, /v1 不设确认截止/)
  assert.doesNotMatch(api, /确认.*409|409.*确认截止/)
})

test("存量撤回通知只读展示，不标记已读也不显示确认栏", async () => {
  let loadHandler
  let markReadCalls = 0
  let confirmCalls = 0
  const api = await loadSetup({
    ...vueBindings,
    parentSession: null,
    onLoad(handler) { loadHandler = handler },
    fetchNoticeDetail: async () => ({ data: {
      id: 202,
      status: 3,
      title: "撤回通知",
      content: "撤回前正文",
      need_confirm: true,
      is_read: false,
      is_confirmed: false,
      attachments: []
    } }),
    markNoticeRead: async () => { markReadCalls += 1 },
    confirmNotice: async () => { confirmCalls += 1 },
    formatCommentTime: () => "",
    DnaPage: { render() { return null } },
    DnaCard: { render() { return null } },
    DnaButton: { render() { return null } },
    DnaStateBlock: { render() { return null } },
    navigationBarStyle: () => ({}),
    readWechatNavigationMetrics: () => ({ top: 0, height: 44, right: 0 }),
    PageShell: { render() { return null } }
  })

  loadHandler({ id: "202" })
  await flush()

  assert.equal(api.revoked.value, true)
  assert.equal(api.detail.value.content, "撤回前正文")
  assert.equal(api.needConfirmBar.value, false)
  assert.equal(api.showConfirmBanner.value, false)
  assert.equal(markReadCalls, 0)
  assert.equal(confirmCalls, 0)
  assert.match(readFileSync(FILE, "utf8"), /class="revoked-note-text">该通知已撤回，无需确认。/)
})
