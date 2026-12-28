import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"

const source = readFileSync(new URL("../src/api/parent-home.js", import.meta.url), "utf8")
  .replace('import { requestWithAuth } from "@/api/http"', "const requestWithAuth = options => options")
const { fetchParentHomeOverview } = await import("data:text/javascript;base64," + Buffer.from(source).toString("base64"))

test("首次概览没有选择时省略编号键，不能交给 GET 适配器拼成空值", () => {
  for (const id of [undefined, null]) {
    const { method, url, data } = fetchParentHomeOverview(id)
    assert.equal(method, "GET")
    assert.equal(url, "/parent/home/overview")
    assert.equal(Object.hasOwn(data, "student_id"), false)
    assert.equal(new URLSearchParams(data).toString(), "")
  }
})

test("带选择请求保留原编号和恢复标记，不修正越界输入为另一个孩子", () => {
  for (const id of [42, "bad", -1]) {
    const req = fetchParentHomeOverview(id, { silent: true, reselect: true, homeRecovery: true })
    assert.deepEqual(req.data, { student_id: id })
    assert.equal(req.silent && req.reselect && req.homeRecovery, true)
  }
})
