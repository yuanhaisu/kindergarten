import test from "node:test"
import assert from "node:assert/strict"
import { registerHooks } from "node:module"

const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "@/config/env") {
      return { shortCircuit: true, url: "data:text/javascript,export default {baseURL:'https://example.invalid'}" }
    }
    if (specifier.startsWith("@/")) {
      return { shortCircuit: true, url: new URL("../src/" + specifier.slice(2) + ".js", import.meta.url).href }
    }
    return next(specifier, context)
  }
})
const { rawRequest } = await import("../src/api/http.js")
hooks.deregister()

test("非成功 HTTP 响应不能向工作台返回 success 或网关原文", async t => {
  t.after(() => { delete globalThis.uni })
  let response
  globalThis.uni = { request({ success }) { success(response) } }
  const send = () => rawRequest({ url: "/auth/login/wechat", method: "POST", silent: true })
  for (const data of ["<html>gateway</html>", null, { success: true }, { code: 0, message: "success" }]) {
    response = { statusCode: 502, data }
    await assert.rejects(send(), { message: "请求失败，请稍后重试", statusCode: 502, data: null })
  }
  response = { statusCode: 400, data: { code: 40001, message: "登录信息不完整" } }
  await assert.rejects(send(), { code: 40001, message: "登录信息不完整" })
  response = { statusCode: 200, data: { success: true, data: { ok: true } } }
  assert.deepEqual((await send()).data, { ok: true })
})
