// 首登分流：手机号绑定后零孩子去 03，有孩子回首页；家长角色判断用于区分
// 「手机号未绑定」与「手机号已绑定但还没有孩子」。
import test from "node:test"
import assert from "node:assert/strict"

import { hasParentRole, routeAfterPhoneBind } from "../src/utils/onboarding.mjs"

test("手机号绑定后零孩子去绑孩子", () => {
  assert.equal(routeAfterPhoneBind([]), "bind-child")
  assert.equal(routeAfterPhoneBind(undefined), "home", "列表缺失按回首页处理，不误跳")
})

test("手机号绑定后已有孩子回首页", () => {
  assert.equal(routeAfterPhoneBind([{ id: 1 }]), "home")
})

test("只有 parent 角色才算已绑手机号", () => {
  assert.equal(hasParentRole({ roles: [{ role: "parent" }] }), true)
  assert.equal(hasParentRole({ roles: [{ role: "teacher" }] }), false)
  assert.equal(hasParentRole({ roles: [] }), false)
  assert.equal(hasParentRole(null), false)
})
