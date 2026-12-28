// 首登分流与 40030/40031 按接口分档。
import test from "node:test"
import assert from "node:assert/strict"

import { nextAfterLogin, toConsentError, toPhoneBindError } from "../src/utils/authErrors.mjs"

test("绑定微信身份冲突不透露详情，交园所管理员核实，不引导重试", () => {
  assert.deepEqual(toPhoneBindError({ code: 40900, message: "内部信息" }), {
    kind: "identity-conflict", message: "请联系园所管理员核实微信身份"
  })
})

test("登录后分流：未同意去同意页，待绑定账号去首页手机号门禁，家长就绪回首页", () => {
  assert.equal(nextAfterLogin({ consent_required: true }), "consent")
  assert.equal(nextAfterLogin({ consent_required: false, user: { roles: [] } }), "bind-phone")
  assert.equal(
    nextAfterLogin({ consent_required: false, user: { roles: [{ role: "parent" }] } }),
    "home"
  )
  assert.equal(
    nextAfterLogin({ consent_required: true, user: { roles: [] } }),
    "consent",
    "同意优先于待绑定判断"
  )
})

test("非登录响应不能误判为待绑定", () => {
  assert.equal(nextAfterLogin(true), "home", "ensureLogin 已有 token 时返回 true")
  assert.equal(nextAfterLogin(null), "home")
  assert.equal(nextAfterLogin(undefined), "home")
})

test("bind-parent-phone 的 40030/40031/40032/40033 文案", () => {
  assert.equal(toPhoneBindError({ code: 40030 }).kind, "reauth")
  assert.match(toPhoneBindError({ code: 40030 }).message, /重新授权/)
  assert.equal(toPhoneBindError({ code: 40031 }).kind, "not-registered")
  assert.match(toPhoneBindError({ code: 40031 }).message, /班级老师核对/)
  assert.equal(toPhoneBindError({ code: 40032 }).kind, "phone-taken")
  assert.match(toPhoneBindError({ code: 40032 }).message, /其他微信/)
  assert.equal(toPhoneBindError({ code: 40033 }).kind, "wrong-channel")
  assert.match(toPhoneBindError({ code: 40033 }).message, /园所入口/)
})

test("同意接口的 40030/40031 与绑定手机号不共用文案", () => {
  assert.equal(toConsentError({ code: 40030 }).kind, "policy-updated")
  assert.match(toConsentError({ code: 40030 }).message, /政策已更新/)
  assert.equal(toConsentError({ code: 40031 }).kind, "terminal")
  assert.match(toConsentError({ code: 40031 }).message, /无法识别登录端/)
  assert.equal(toConsentError({ code: 40301 }).kind, "consent-required")
})

test("未知错误保留服务端文案或给兜底", () => {
  assert.equal(toPhoneBindError({ code: 50000, message: "绑定学生失败" }).message, "绑定学生失败")
  assert.equal(toConsentError({ code: 50000 }).message, "提交失败，请重试")
})
