import test from "node:test"
import assert from "node:assert/strict"
import { consentPageHarness } from "./helpers/consent-page.mjs"
import { login } from "./helpers/dedicated.mjs"

const mount = await consentPageHarness(true)

test("专属老师端提交成功后等待跳转时，真实同意按钮保持禁用并拒绝再次发送", async t => {
  const page = await mount(t)
  page.click("agree-row")
  const submit = page.click("btn")
  assert.equal(page.control("btn").props.disabled, true)
  assert.deepEqual(page.requests[1].data, { policy_version: "v2" })

  await page.respond(1, "POST", {})
  await submit
  assert.deepEqual(page.toasts, ["已同意"])
  assert.deepEqual(page.launches, [])
  assert.equal(page.control("btn").props.disabled, true)
  page.click("btn")
  page.click("agree-row")
  page.click("decline")
  assert.match(page.control("agree-box").props.class, /\bis-checked\b/)
  assert.deepEqual(page.modals, [])
  assert.deepEqual(page.requests.map(({ method }) => method), ["GET", "POST"])

  t.mock.timers.tick(600)
  assert.deepEqual(page.launches.map(({ url }) => url), ["/pages/auth/login"])
  assert.equal(page.control("btn").props.disabled, true)
  page.click("btn")
  page.click("decline")
  assert.deepEqual(page.modals, [])
  assert.deepEqual(page.requests.map(({ method }) => method), ["GET", "POST"])
})

test("专属老师端提交期间保持勾选并屏蔽重复提交和退出确认", async t => {
  const page = await mount(t)
  page.click("agree-row")
  const submit = page.click("btn")

  page.click("agree-row")
  page.click("decline")
  page.click("btn")
  assert.match(page.control("agree-box").props.class, /\bis-checked\b/)
  assert.deepEqual(page.modals, [])
  assert.deepEqual(page.launches, [])
  assert.deepEqual(page.requests.map(({ method }) => method), ["GET", "POST"])

  await page.respond(1, "POST", {})
  await submit
})

for (const afterResponse of [false, true]) {
  test(`专属老师端忽略${afterResponse ? "收到成功响应后" : "等待请求时"}迟到的退出确认`, async t => {
    const page = await mount(t)
    page.click("decline")
    assert.equal(page.modals.length, 1)
    page.click("agree-row")
    const submit = page.click("btn")
    const respond = () => page.respond(1, "POST", {})
    if (afterResponse) await respond()

    page.modals[0].success({ confirm: true })
    assert.ok(page.auth.getToken())
    assert.deepEqual(page.launches, [])
    if (!afterResponse) await respond()
    await submit

    t.mock.timers.tick(600)
    assert.deepEqual(page.launches.map(({ url }) => url), ["/pages/auth/login"])
    assert.ok(page.auth.getToken())
  })
}

test("专属老师端提交失败后，旧退出确认失效并可主动重新拒绝", async t => {
  const page = await mount(t)
  page.click("decline")
  page.click("agree-row")
  const submit = page.click("btn")
  await page.respond(1, "POST", null, { statusCode: 503, code: 50000 })
  await submit
  assert.equal(page.control("error").children, "提交失败，请重试")

  page.modals[0].success({ confirm: true })
  assert.ok(page.auth.getToken())
  assert.deepEqual(page.launches, [])

  page.click("decline")
  assert.equal(page.modals.length, 2)
  page.modals[1].success({ confirm: false })
  assert.ok(page.auth.getToken())
  page.click("decline")
  page.modals[2].success({ confirm: true })
  assert.equal(page.auth.getToken(), "")
  assert.deepEqual(page.launches.map(({ url }) => url), ["/pages/auth/login"])
  assert.deepEqual(page.requests.map(({ method }) => method), ["GET", "POST"])
})

test("专属老师端初次读取已同意时先等待跳转，导航失败后只重新读取", async t => {
  const page = await mount(t, { consented: true })
  assert.deepEqual(page.launches.map(({ url }) => url), ["/pages/auth/login"])
  assert.equal(page.control("btn").props.disabled, true)
  assert.equal(page.control("agree-row"), undefined)
  page.click("decline")
  page.click("btn")
  assert.deepEqual(page.modals, [])
  assert.deepEqual(page.requests.map(({ method }) => method), ["GET"])

  page.launches[0].fail()
  assert.equal(page.control("error").children, "暂时无法返回，请重新读取协议")
  assert.equal(page.control("btn").props.disabled, false)
  page.click("decline")
  assert.deepEqual(page.modals, [])
  const reload = page.click("btn")
  await page.respond(1, "GET", { policy_version: "v2", consented: true })
  await reload

  assert.deepEqual(page.launches.map(({ url }) => url), ["/pages/auth/login", "/pages/auth/login"])
  assert.equal(page.control("btn").props.disabled, true)
  assert.equal(page.control("agree-row"), undefined)
  assert.deepEqual(page.requests.map(({ method }) => method), ["GET", "GET"])
})

test("专属老师端提交成功后的导航失败可重读，读取失败不解锁提交或退出", async t => {
  const page = await mount(t)
  page.click("agree-row")
  const submit = page.click("btn")
  await page.respond(1, "POST", {})
  await submit
  t.mock.timers.tick(600)

  page.launches[0].fail()
  assert.equal(page.control("btn").children, "重新读取协议")
  assert.equal(page.control("agree-row"), undefined)
  const reload = page.click("btn")
  assert.equal(page.control("btn").props.disabled, true)
  await page.respond(2, "GET", null, { statusCode: 503, code: 50000 })
  await reload
  assert.equal(page.control("error").children, "读取协议状态失败，请检查网络后重试")
  page.click("decline")
  assert.deepEqual(page.modals, [])

  const retry = page.click("btn")
  await page.respond(3, "GET", { policy_version: "v2", consented: true })
  await retry
  assert.deepEqual(page.launches.map(({ url }) => url), ["/pages/auth/login", "/pages/auth/login"])
  assert.deepEqual(page.requests.map(({ method }) => method), ["GET", "POST", "GET", "GET"])
})

test("专属老师端提交失败可在保留勾选的情况下手动重试", async t => {
  const page = await mount(t)
  page.click("agree-row")
  const submit = page.click("btn")
  await page.respond(1, "POST", null, { statusCode: 503, code: 50000, message: "synthetic server detail" })
  await submit
  assert.equal(page.control("error").children, "提交失败，请重试")
  assert.equal(page.control("btn").props.disabled, false)
  assert.match(page.control("agree-box").props.class, /\bis-checked\b/)

  const retry = page.click("btn")
  await page.respond(2, "POST", {})
  await retry
  assert.deepEqual(page.toasts, ["已同意"])
  assert.deepEqual(page.requests.map(({ method, data }) => [method, data]), [
    ["GET", undefined], ["POST", { policy_version: "v2" }], ["POST", { policy_version: "v2" }]
  ])
})

test("专属老师端协议换版后重新读取，服务端版本与会话不符时不能重提", async t => {
  const page = await mount(t)
  page.click("agree-row")
  const onSubmit = page.clickHandler("btn")
  const submit = onSubmit()
  await page.respond(1, "POST", null, { statusCode: 400, code: 40030 })
  assert.equal(page.control("agree-row"), undefined)
  assert.equal(page.control("btn").children, "正在读取协议…")
  onSubmit()

  await page.respond(2, "GET", { policy_version: "v3", consented: false })
  await submit
  assert.equal(page.control("error").children, "协议已更新，请从本园入口重新打开老师端")
  assert.equal(page.control("agree-row"), undefined)
  assert.equal(page.control("btn").children, "重新读取协议")
  assert.deepEqual(page.requests.map(({ method }) => method), ["GET", "POST", "GET"])
  assert.deepEqual(page.launches, [])
})

test("专属老师端提交遇到会话失效时，迟到的退出确认不再次跳转", async t => {
  const page = await mount(t)
  page.click("decline")
  page.click("agree-row")
  const submit = page.click("btn")
  await page.respond(1, "POST", null, { statusCode: 401, code: 40100 })
  await submit
  page.modals[0].success({ confirm: true })
  t.mock.timers.tick(600)
  assert.equal(page.auth.getToken(), "")
  assert.deepEqual(page.toasts, [])
  assert.deepEqual(page.launches.map(({ url }) => url), ["/pages/auth/login"])
  assert.deepEqual(page.requests.map(({ method }) => method), ["GET", "POST"])
})

for (const afterResponse of [false, true]) {
  test(`专属老师端${afterResponse ? "成功反馈后" : "请求中"}卸载，旧页面不再跳转`, async t => {
    const page = await mount(t)
    page.click("decline")
    page.click("agree-row")
    const submit = page.click("btn")
    if (afterResponse) await page.respond(1, "POST", {})

    page.unload()
    page.modals[0].success({ confirm: true })
    if (!afterResponse) await page.respond(1, "POST", {})
    await submit
    t.mock.timers.tick(600)

    assert.ok(page.auth.getToken())
    assert.deepEqual(page.launches, [])
    assert.deepEqual(page.toasts, afterResponse ? ["已同意"] : [])
  })
}

test("专属老师端等待跳转期间切换会话，旧页面不会覆盖新会话或触发跳转", async t => {
  const page = await mount(t)
  page.click("decline")
  page.click("agree-row")
  const submit = page.click("btn")
  await page.respond(1, "POST", {})
  await submit

  const next = login()
  next.user.id = 20
  page.teacherSession.accept(next)
  page.modals[0].success({ confirm: true })
  t.mock.timers.tick(600)
  assert.equal(page.auth.getUser().id, 20)
  assert.deepEqual(page.launches, [])
})
