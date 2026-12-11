import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { compileScript, parse } from "vue/compiler-sfc"

function rewriteImports(code) {
  return code.replace(
    /^import\s+([\s\S]*?)\s+from\s+["']([^"']+)["'];?\s*$/gm,
    (_match, clause, source) => {
      const binding = clause.trim().replace(/\s+as\s+/g, ": ")
      const moduleRef = `__imports[${JSON.stringify(source)}]`
      return binding.startsWith("{")
        ? `const ${binding} = ${moduleRef};`
        : `const ${binding} = ${moduleRef}.default;`
    }
  )
}

// 在组件 setup 的公共边界执行真实 SFC 脚本；API / uni / 生命周期由测试注入。
// 不读取模板文本，也不把私有实现拆出来跑，避免源码正则式回归。
export function loadSfcSetup(fileUrl, { imports, uni, console: consoleMock = console }) {
  const filename = fileURLToPath(fileUrl)
  const { descriptor } = parse(readFileSync(filename, "utf8"), { filename })
  const compiled = compileScript(descriptor, { id: filename }).content
  const executable = rewriteImports(compiled).replace("export default", "return")
  const factory = new Function("__imports", "uni", "console", `"use strict";\n${executable}`)
  const component = factory(imports, uni, consoleMock)
  return {
    component,
    setup() {
      return component.setup({}, { expose() {} })
    }
  }
}
