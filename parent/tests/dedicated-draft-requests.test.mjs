import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"
import { parentHttp, parentPageSession } from "./dedicated-fixture.mjs"

function connect() {
  const app = { role: "parent", app_id: "demo", environment: "staging", release_version: "1", kindergarten_id: 17 }
  const session = parentPageSession([{ id: 7 }])
  const requests = []
  const toasts = []
  const { requestWithAuth } = parentHttp(app, session, {
    request(options) { requests.push(options) },
    showToast(options) { toasts.push(options) }
  })
  const source = ["parent-leave.js", "parent-pickup.js"].map(file =>
    readFileSync(new URL("../src/api/" + file, import.meta.url), "utf8")
      .replace(/^import .*$/gm, "")
      .replace(/^export /gm, "")
  ).join("\n")
  const apis = new Function("requestWithAuth", source +
    "\nreturn { createLeave, createAuthorizedPerson, updateAuthorizedPerson }")(requestWithAuth)
  return { apis, requests, toasts }
}

const operations = [
  {
    name: "createLeave",
    args: [{ student_id: 7, reason: "合成请假" }],
    url: "/api/parent/leaves?student_id=7",
    method: "POST",
    data: { student_id: 7, reason: "合成请假" }
  },
  {
    name: "createAuthorizedPerson",
    args: [{ name: "合成接送人" }, 7],
    url: "/api/parent/pickup/authorized-persons?student_id=7",
    method: "POST",
    data: { name: "合成接送人" }
  },
  {
    name: "updateAuthorizedPerson",
    args: [31, { name: "合成接送人" }, 7],
    url: "/api/parent/pickup/authorized-persons/31?student_id=7",
    method: "PUT",
    data: { name: "合成接送人" }
  }
]

const businessError = { statusCode: 422, data: { code: 42200, message: "合成填写错误" } }

for (const { name, args, url, method, data } of operations) {
  test(`${name} 只接受 silent 选项，延迟到达的业务和网络错误直接交还调用方`, async () => {
    const { apis, requests, toasts } = connect()
    const options = {
      silent: true,
      url: "/parent/tasks",
      method: "DELETE",
      data: { student_id: 12 },
      header: { Authorization: "overridden" },
      studentId: 12
    }

    const business = apis[name](...args, options)
    assert.equal(requests.length, 1)
    assert.equal(requests[0].url, url)
    assert.equal(requests[0].method, method)
    assert.deepEqual(requests[0].data, data)
    assert.equal(requests[0].header.Authorization, "Bearer demo")
    await Promise.resolve()
    requests[0].success(businessError)
    await assert.rejects(business, { code: 42200, message: "合成填写错误" })

    const network = apis[name](...args, options)
    assert.equal(requests.length, 2)
    await Promise.resolve()
    requests[1].fail({ errMsg: "request:fail test" })
    await assert.rejects(network, { message: "网络异常" })
    assert.deepEqual(toasts, [])
  })

  test(`${name} 省略静默选项或给出非布尔值仍显示原有错误提示`, async () => {
    const { apis, requests, toasts } = connect()
    const business = apis[name](...args)
    requests[0].success(businessError)
    await assert.rejects(business, { code: 42200, message: "合成填写错误" })

    const network = apis[name](...args, { silent: "true" })
    requests[1].fail({ errMsg: "request:fail test" })
    await assert.rejects(network, { message: "网络异常" })
    assert.deepEqual(toasts, [
      { title: "合成填写错误", icon: "none" },
      { title: "网络异常", icon: "none" }
    ])
  })
}
