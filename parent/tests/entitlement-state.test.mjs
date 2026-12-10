import test from "node:test"
import assert from "node:assert/strict"

import {
  canWriteModuleAccess,
  hasModuleAccess,
  moduleAccess,
  nextModuleBoundaryDelay
} from "../src/utils/entitlement-cache.mjs"

const NOW = Date.parse("2026-12-10T12:00:00Z")
const EXPIRES_AT = "2026-12-10T12:00:00Z"
const GRACE_UNTIL = "2026-12-25T12:00:00Z"

function entitlementData(state = "active") {
  return {
    modules: ["base", "growth"],
    module_states: {
      base: { state: "active", expires_at: null, grace_until: null, read_only: false },
      growth: { state, expires_at: EXPIRES_AT, grace_until: GRACE_UNTIL, read_only: state === "expired" },
      album: { state: "unpurchased", expires_at: null, grace_until: null, read_only: true }
    }
  }
}

test("TC-NEW-ENT-0028 缓存 active 在到期前仍可读写", () => {
  const data = entitlementData()
  assert.equal(moduleAccess(data, "growth", NOW - 1).state, "active")
  assert.equal(hasModuleAccess(data, "growth", NOW - 1), true)
  assert.equal(canWriteModuleAccess(data, "growth", NOW - 1), true)
})

test("TC-NEW-ENT-0028 缓存 active 越过 expiry 进入 grace 仍可写", () => {
  const data = entitlementData()
  assert.equal(moduleAccess(data, "growth", NOW).state, "grace")
  assert.equal(canWriteModuleAccess(data, "growth", NOW), true)
})

test("TC-NEW-ENT-0028 缓存 active 越过 grace_until 立即只读", () => {
  const data = entitlementData()
  const access = moduleAccess(data, "growth", Date.parse(GRACE_UNTIL))
  assert.equal(access.state, "expired")
  assert.equal(access.read_only, true)
  assert.equal(hasModuleAccess(data, "growth", Date.parse(GRACE_UNTIL)), true)
  assert.equal(canWriteModuleAccess(data, "growth", Date.parse(GRACE_UNTIL)), false)
})

test("TC-NEW-ENT-0028 到期模块保留历史入口，未购买模块保持锁定", () => {
  const data = entitlementData("expired")
  assert.equal(hasModuleAccess(data, "growth", NOW + 1), true)
  assert.equal(canWriteModuleAccess(data, "growth", NOW + 1), false)
  assert.equal(hasModuleAccess(data, "album", NOW), false)
  assert.equal(canWriteModuleAccess(data, "album", NOW), false)
})

test("TC-NEW-ENT-0028 强制刷新到 active 后写入口立即恢复", () => {
  const expired = entitlementData("expired")
  const renewed = entitlementData("active")
  assert.equal(canWriteModuleAccess(expired, "growth", NOW - 1), false)
  assert.equal(canWriteModuleAccess(renewed, "growth", NOW - 1), true)
})

test("TC-NEW-ENT-0028 旧契约按 modules 兼容，不误锁历史", () => {
  const legacy = { modules: ["base", "growth"], expires_at: EXPIRES_AT }
  assert.equal(hasModuleAccess(legacy, "growth", NOW), true)
  assert.equal(canWriteModuleAccess(legacy, "growth", NOW), true)
  assert.equal(hasModuleAccess(legacy, "album", NOW), false)
})

test("TC-NEW-ENT-0028 缓存缺失时保持旧口径，由服务端最终强校验", () => {
  assert.equal(hasModuleAccess(null, "growth", NOW), true)
  assert.equal(canWriteModuleAccess(null, "growth", NOW), true)
})

test("TC-NEW-ENT-0029 可见页面按最近 expiry/grace 边界调度刷新", () => {
  const data = entitlementData()
  assert.equal(nextModuleBoundaryDelay(data, "growth", NOW - 60_000), 60_000)
  assert.equal(nextModuleBoundaryDelay(data, "growth", NOW), Date.parse(GRACE_UNTIL) - NOW)
  assert.equal(nextModuleBoundaryDelay(data, "growth", Date.parse(GRACE_UNTIL)), null)
  assert.equal(nextModuleBoundaryDelay(data, "album", NOW), null)
})
