// 绑定孩子失败分档：页面只消费稳定文案与动作，不暴露服务端内部信息。
import test from "node:test"
import assert from "node:assert/strict"

import { toBindError } from "../src/utils/bindError.js"

test("404 学号不存在：返回 B 没找到态与重新输入动作", () => {
  assert.deepEqual(toBindError({ code: 40400, message: "内部查询细节" }), {
    kind: "notfound",
    title: "没有找到这个学号",
    body: "学号无效，请向老师确认孩子的学号后重新输入。",
    action: "重新输入",
    refill: true,
    switchChild: false
  })
})

test("重号提示园所核对，不提供切换已绑孩子动作", () => {
  const state = toBindError({ code: 40902 })
  assert.equal(state.kind, "ambiguous")
  assert.equal(state.switchChild, false)
  assert.match(state.body, /园所/)
})

test("409 已绑定：返回换学号与切换孩子动作", () => {
  assert.deepEqual(toBindError({ code: 40900, message: "内部绑定细节" }), {
    kind: "bound",
    title: "你已经绑定过这个孩子",
    body: "这个孩子已经在你的账号下。可以在「我的」里切换孩子，或向老师索取另一个孩子的学号。",
    action: "换个学号",
    refill: true,
    switchChild: true
  })
})

test("422 学号格式错误：返回 B 学号无效态", () => {
  assert.deepEqual(toBindError({ code: 42200, message: "内部校验细节" }), {
    kind: "invalid",
    title: "学号无效",
    body: "请向班级老师确认孩子的学号，或重新输入。",
    action: "重新输入",
    refill: true,
    switchChild: false
  })
})

test("网络失败与学号错误分开，保留输入并允许重试", () => {
  for (const err of [
    { message: "网络异常" },
    { errMsg: "request:fail timeout" },
    new Error("network")
  ]) {
    assert.deepEqual(toBindError(err), {
      kind: "network",
      title: "网络不稳定",
      body: "网络不稳定，请重试。",
      action: "重试",
      refill: false,
      switchChild: false
    })
  }
})

test("403/40302 映射到首页手机号门禁，不暴露权限内部信息", () => {
  for (const code of [403, 40302]) {
    assert.deepEqual(toBindError({ code, message: "内部权限细节" }), {
      kind: "phone-required",
      title: "绑定手机号以查看孩子信息",
      body: "园所已为你创建家长账号。授权微信手机号后，系统会自动匹配孩子的在园信息。",
      action: "去首页绑定手机号",
      refill: false,
      switchChild: false
    })
  }
})

test("真实 40300 无家长角色 envelope 映射到首页手机号门禁", () => {
  assert.deepEqual(toBindError({
    code: 40300,
    message: "未绑定家长身份,请联系管理员",
    data: null
  }), {
    kind: "phone-required",
    title: "绑定手机号以查看孩子信息",
    body: "园所已为你创建家长账号。授权微信手机号后，系统会自动匹配孩子的在园信息。",
    action: "去首页绑定手机号",
    refill: false,
    switchChild: false
  })
})

test("通用服务错误与 422 一致，返回学号无效和重新输入动作", () => {
  for (const err of [
    { code: 50000, message: "SQL 语句内部细节" },
    { statusCode: 500, message: "服务端内部细节" }
  ]) {
    assert.deepEqual(toBindError(err), {
      kind: "invalid",
      title: "学号无效",
      body: "请向班级老师确认孩子的学号，或重新输入。",
      action: "重新输入",
      refill: true,
      switchChild: false
    })
  }
})
