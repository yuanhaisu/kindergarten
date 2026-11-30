// 绑定孩子失败分档：404 可换码重填；409 已绑定、422 格式错、其他服务错都不清空输入。
import test from "node:test"
import assert from "node:assert/strict"

import { toBindError } from "../src/utils/bindError.js"

test("404 学号不存在：可重填", () => {
  const mapped = toBindError({ code: 40400, message: "" })
  assert.equal(mapped.kind, "server")
  assert.equal(mapped.message, "学号无效，请向老师确认孩子的学号后重新输入。")
  assert.equal(mapped.refill, true)
})

test("404 保留服务端文案", () => {
  const mapped = toBindError({ code: 404, message: "学号无效，请向老师确认孩子的学号后重新输入。" })
  assert.equal(mapped.message, "学号无效，请向老师确认孩子的学号后重新输入。")
  assert.equal(mapped.refill, true)
})

test("409 已绑定：不清空输入", () => {
  const mapped = toBindError({ code: 40900, message: "" })
  assert.equal(mapped.message, "已绑定过该孩子")
  assert.equal(mapped.refill, false)
})

test("422 学号格式错误：不清空输入", () => {
  const mapped = toBindError({ code: 42200, message: "" })
  assert.equal(mapped.message, "学号格式不正确")
  assert.equal(mapped.refill, false)
})

test("其他服务错误：保留输入可重试", () => {
  const mapped = toBindError({ code: 50000, message: "绑定学生失败" })
  assert.equal(mapped.message, "绑定学生失败")
  assert.equal(mapped.refill, false)
})
