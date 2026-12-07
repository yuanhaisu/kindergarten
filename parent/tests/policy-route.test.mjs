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

function createPolicyHarness() {
  let loadHandler
  const bindings = {
    ...vueBindings,
    config: { siteURL: "https://official.example" },
    onLoad(handler) { loadHandler = handler }
  }
  const component = new Function(...Object.keys(bindings), compiledPage)(...Object.values(bindings))
  const api = component.setup({}, { expose() {} })
  const renderTemplate = new Function(...Object.keys(templateBindings), compiledTemplate)(...Object.values(templateBindings))
  const render = async () => {
    const app = vue.createSSRApp({ setup() { return api }, render: renderTemplate })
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
    assert.match(await harness.render(), new RegExp(expected.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")))
  }
})

test("consent 只使用 navigateTo 的 type 路由，policy 不拦截原生返回", () => {
  assert.match(consentSource, /uni\.navigateTo\(\{\s*url:\s*`\/pages\/auth\/policy\?type=\$\{[^}]+\}`\s*\}\)/)
  assert.doesNotMatch(consentSource, /uni\.switchTab\(\{\s*url:\s*["']\/pages\/auth\/policy/)
  assert.doesNotMatch(policySource, /navigateBack|switchTab|reLaunch|navigateTo/)
})
