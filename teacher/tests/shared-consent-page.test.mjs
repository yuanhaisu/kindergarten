import test from "node:test"
import assert from "node:assert/strict"
import { consentPageHarness } from "./helpers/consent-page.mjs"

// 本轮只改专属版。共享版的已知问题留在 #324，处理共享版时应把以下对照换成修复后的断言。
const mount = await consentPageHarness(false)

test("共享老师端保留提交期间切换勾选和确认退出的原行为", async t => {
  const page = await mount(t)
  assert.equal(page.teacherSession, null)
  page.click("agree-row")
  const submit = page.click("btn")
  assert.equal(page.control("btn").props.disabled, true)
  page.click("agree-row")
  assert.equal(page.control("agree-box").props.class, "agree-box")
  page.click("decline")
  page.modals[0].success({ confirm: true })
  await page.respond(1, "POST", {})
  await submit
  assert.equal(page.auth.getToken(), "")
  assert.deepEqual(page.launches.map(({ url }) => url), ["/pages/auth/login"])
  assert.deepEqual(page.requests.map(({ method }) => method), ["GET", "POST"])
})

test("共享老师端保留提交成功后的按钮状态和工作台跳转", async t => {
  const page = await mount(t)
  page.click("agree-row")
  const submit = page.click("btn")
  await page.respond(1, "POST", {})
  await submit
  assert.equal(page.control("btn").props.disabled, false)
  assert.equal(page.control("btn").children, "同意并继续")
  const repeat = page.click("btn")
  assert.deepEqual(page.requests.map(({ method }) => method), ["GET", "POST", "POST"])
  assert.deepEqual(page.toasts, ["已同意"])

  t.mock.timers.tick(600)
  assert.deepEqual(page.launches.map(({ url }) => url), ["/pages/index/index"])
  page.unload()
  await page.respond(2, "POST", {})
  await repeat
})
