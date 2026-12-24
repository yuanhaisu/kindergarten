import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { compileScript, compileTemplate, parse } from "@vue/compiler-sfc"
import * as vue from "vue"
import { site, policyDocuments } from "../../website/content/site.ts"
import { renderToString } from "@vue/server-renderer"

const vueBindings = Object.fromEntries(
  Object.entries(vue).filter(([key]) => /^[A-Za-z_$][\w$]*$/.test(key))
)
const HERE = dirname(fileURLToPath(import.meta.url))
const POLICY_FILE = join(HERE, "../src/pages/auth/policy.vue")
const CONSENT_FILE = join(HERE, "../src/pages/auth/consent.vue")
const policySource = readFileSync(POLICY_FILE, "utf8")
const consentSource = readFileSync(CONSENT_FILE, "utf8")
const { descriptor } = parse(policySource, { filename: POLICY_FILE })
const compiledScript = compileScript(descriptor, { id: "parent-policy-route-test" })
const compiledPage = compiledScript.content
  .replace(/^import\s+[\s\S]*?\s+from\s+["'][^"']+["'];?\s*$/gm, "")
  .replace("export default", "return")
const templateSource = compileTemplate({
  source: descriptor.template.content,
  filename: POLICY_FILE,
  id: "parent-policy-route-test",
  compilerOptions: { bindingMetadata: compiledScript.bindings }
}).code
const templateBindings = { ...vueBindings }
const templateImport = templateSource.match(/^import\s*\{([^}]*)\}\s*from\s+["']vue["']/m)
for (const specifier of templateImport?.[1].split(",") || []) {
  const [imported, local] = specifier.trim().split(/\s+as\s+/)
  if (imported) templateBindings[local || imported] = vueBindings[imported]
}
const compiledTemplate = templateSource
  .replace(/^import\s+[\s\S]*?\s+from\s+["'][^"']+["'];?\s*$/gm, "")
  .replace("export function render", "return function render")

function createPolicyHarness(network = ({ complete }) => complete({ networkType: "wifi" })) {
  let loadHandler
  const bindings = {
    ...vueBindings,
    site, policyDocuments,
    DnaPage: { render() { return vue.h("main", this.$slots.default()) } },
    DnaButton: { render() { return vue.h("button", this.$slots.default()) } },
    uni: { getNetworkType: network },
    config: { siteURL: "https://official.example" },
    onLoad(handler) { loadHandler = handler }
  }
  const component = new Function(...Object.keys(bindings), compiledPage)(...Object.values(bindings))
  const api = component.setup({}, { expose() {} })
  const renderTemplate = new Function(...Object.keys(templateBindings), compiledTemplate)(...Object.values(templateBindings))
  const render = async () => {
    const app = vue.createSSRApp({ setup() { return api }, render: renderTemplate })
    app.component("scroll-view", {
      render() { return vue.h("div", this.$slots.default()) }
    })
    app.component("web-view", {
      props: ["src"],
      render() { return vue.h("web-view", { src: this.src }) }
    })
    return renderToString(app)
  }
  return { api, render, load: (query) => loadHandler?.(query) }
}

test("policy 保留 doc/type 兼容、未知值回退隐私与官网 URL", async () => {
  const cases = [
    [{ doc: "terms", type: "minor" }, "https://official.example/terms"],
    [{ type: "minor" }, "https://official.example/minor"],
    [{ doc: "privacy" }, "https://official.example/privacy"],
    [{ doc: "unknown" }, "https://official.example/privacy"],
    [{}, "https://official.example/privacy"]
  ]
  for (const [query, expected] of cases) {
    const harness = createPolicyHarness()
    harness.load(query)
    assert.equal(harness.api.src.value, expected)
    const html = await harness.render()
    assert.doesNotMatch(html, /web-view/)
    assert.ok(html.includes(expected))
    assert.ok(html.includes("官网全文"))
    assert.ok(html.includes(site.policyVersion))
    assert.ok(html.includes("生效日期：" + site.policyEffectiveDate))
    const doc = policyDocuments[expected.split("/").at(-1)]
    for (const line of [doc.title, doc.lede, ...doc.sections.flatMap(s =>
      [s.heading, ...s.paragraphs || [], ...s.items || [], ...s.paragraphsAfter || []])].filter(Boolean)) {
      assert.ok(html.includes(line), line)
    }
    harness.api.openDocument()
    assert.ok((await harness.render()).includes(`<web-view src="${expected}"`))
  }
})

test("consent 只使用 navigateTo 的 type 路由，policy 不拦截原生返回", () => {
  assert.match(consentSource, /uni\.navigateTo\(\{\s*url:\s*`\/pages\/auth\/policy\?type=\$\{[^}]+\}`\s*\}\)/)
  assert.doesNotMatch(consentSource, /uni\.switchTab\(\{\s*url:\s*["']\/pages\/auth\/policy/)
  assert.doesNotMatch(policySource, /navigateBack|switchTab|reLaunch|navigateTo/)
})


test("policy 离线可重试，网页错误保留原文档，旧回调不影响后续加载", async () => {
  const calls = []
  const harness = createPolicyHarness(({ complete }) => calls.push(complete))
  const { api, render } = harness
  harness.load({ type: "minor" })
  assert.equal(calls.length, 0)
  api.openDocument()
  assert.match(await render(), /正在加载政策全文/)
  calls[0]({ networkType: "none" })
  assert.match(await render(), /当前网络不可用/)
  assert.doesNotMatch(await render(), /web-view/)
  api.openDocument()
  api.openDocument()
  assert.equal(calls.length, 2)
  assert.match(await render(), /正在重新加载/)
  calls[1]({ networkType: "wifi" })
  assert.match(await render(), /https:\/\/official\.example\/minor/)
  api.documentFailed({ currentTarget: { dataset: { attempt: "2" } } })
  assert.match(await render(), /政策全文加载失败/)
  api.openDocument()
  calls[2]({ errMsg: "getNetworkType:fail" })
  calls[1]({ networkType: "none" })
  api.documentFailed({ currentTarget: { dataset: { attempt: 2 } } })
  assert.match(await render(), /https:\/\/official\.example\/minor/)
})

test("policy 加载或重试中返回阅读后，迟到的网络结果不会打开网页或覆盖新选择", async () => {
  const calls = []
  const { api, render, load } = createPolicyHarness(({ complete }) => calls.push(complete))
  load({ doc: "minor" })
  api.openDocument()
  assert.match(await render(), /返回阅读/)
  api.returnToReader()
  calls[0]({ networkType: "wifi" })
  assert.ok((await render()).includes(policyDocuments.minor.title))
  api.openDocument()
  calls[1]({ networkType: "none" })
  api.openDocument()
  assert.match(await render(), /policy-spinner/)
  assert.match(await render(), /返回阅读/)
  api.returnToReader()
  api.selected.value = "terms"
  api.openDocument()
  calls[2]({ networkType: "wifi" })
  assert.match(await render(), /正在加载政策全文/)
  calls[3]({ networkType: "wifi" })
  assert.ok((await render()).includes('src="https://official.example/terms"'))
})
