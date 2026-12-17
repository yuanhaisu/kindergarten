import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { parse } from "@vue/compiler-sfc"
import { compileString, Logger } from "sass"

const read = relative => readFileSync(new URL(relative, import.meta.url), "utf8")
const theme = read("../src/uni.scss")

// At 390 logical pixels, 60rpx renders as 31px and misses the 30px DNA title.
for (const [page, selectors] of [
  ["leave/detail", ["page-title", "status-title"]],
  ["tasks/index", ["child-label"]]
]) {
  test(`${page} 标题编译为 30px，避免随模拟器宽度放大`, () => {
    const { descriptor } = parse(read(`../src/pages/${page}.vue`))
    const { css } = compileString(theme + "\n" + descriptor.styles.map(s => s.content).join("\n"), {
      loadPaths: [fileURLToPath(new URL("../node_modules/", import.meta.url))],
      logger: Logger.silent
    })
    for (const selector of selectors) {
      const rule = css.match(new RegExp(`\\.${selector}\\s*\\{([^}]*)\\}`))
      assert.match(rule?.[1] ?? "", /font-size:\s*30px;/, selector)
    }
  })
}
