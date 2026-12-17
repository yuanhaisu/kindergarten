import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { isHiddenPage, redirectUnavailable } from "../src/utils/unavailable.mjs"

const config = JSON.parse(readFileSync(new URL("../src/pages.json", import.meta.url)))

test("家长端仅四条隐藏路由整体禁用，普通通知详情和首页仍可访问", () => {
  assert.deepEqual(config.pages.map(page => page.path).filter(isHiddenPage).sort(), [
    "pages/feedback/index", "pages/growth/report", "pages/points/index", "pages/tasks/wall"
  ])
})

test("32 已注册且不被再次拦截，替换失败时仍能冷启动兜底页", t => {
  const calls = []
  t.after(() => { delete globalThis.uni })
  globalThis.uni = {
    redirectTo({ url, fail }) { calls.push(url); fail({ errMsg: "busy" }) },
    reLaunch({ url }) { calls.push(url) }
  }
  redirectUnavailable()
  assert.deepEqual(calls, ["/pages/unavailable/index", "/pages/unavailable/index"])
  assert.ok(config.pages.some(page => page.path === calls[0].slice(1)))
  assert.equal(isHiddenPage(calls[0].slice(1)), false)
})
