import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"

import {
  canWriteModuleAccess,
  entitlementModuleCodes,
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

test("TC-NEW-ENT-0029 模块边界集合覆盖 entitlement 中全部模块状态", () => {
  const data = entitlementData()
  data.modules.push("diet", "growth_report")
  data.module_states.diet = { state: "active", expires_at: EXPIRES_AT, grace_until: GRACE_UNTIL }
  data.module_states.growth_report = { state: "active", expires_at: null, grace_until: null }

  assert.deepEqual(entitlementModuleCodes(data), ["base", "growth", "album", "diet", "growth_report"])
  assert.deepEqual(entitlementModuleCodes({ modules: ["base", "growth"] }), ["base", "growth"])
  assert.deepEqual(entitlementModuleCodes(null), [])
})

test("TC-NEW-ENT-0029 可见页面按最近 expiry/grace 边界调度刷新", () => {
  const data = entitlementData()
  assert.equal(nextModuleBoundaryDelay(data, "growth", NOW - 60_000), 60_000)
  assert.equal(nextModuleBoundaryDelay(data, "growth", NOW), Date.parse(GRACE_UNTIL) - NOW)
  assert.equal(nextModuleBoundaryDelay(data, "growth", Date.parse(GRACE_UNTIL)), null)
  assert.equal(nextModuleBoundaryDelay(data, "album", NOW), null)
})

test("TC-NEW-ENT-0029 多模块组合按最近 expiry/grace 边界调度", () => {
  const data = entitlementData()
  data.module_states.album = {
    state: "active",
    expires_at: new Date(NOW + 30_000).toISOString(),
    grace_until: new Date(NOW + 90_000).toISOString(),
    read_only: false
  }

  assert.equal(nextModuleBoundaryDelay(data, ["growth", "album"], NOW), 30_000)
  assert.equal(nextModuleBoundaryDelay(data, ["album", "growth"], NOW + 30_000), 60_000)
  assert.equal(nextModuleBoundaryDelay(data, ["growth", "album"], NOW + 90_000), Date.parse(GRACE_UNTIL) - NOW - 90_000)
  assert.equal(nextModuleBoundaryDelay(data, [], NOW), null)
})

test("TC-NEW-ENT-0029 boundary restart 重新读取动态模块集合", () => {
  let data = null
  const clock = loadBoundaryWatcher(() => data, NOW)
  const handle = clock.watch(() => entitlementModuleCodes(data), () => {})

  assert.equal(clock.timers.length, 0, "冷缓存没有模块边界时不排程")

  data = {
    modules: ["base", "diet"],
    module_states: {
      base: { state: "active", expires_at: null, grace_until: null },
      diet: {
        state: "active",
        expires_at: new Date(NOW + 60_000).toISOString(),
        grace_until: new Date(NOW + 120_000).toISOString()
      }
    }
  }
  handle.restart()
  assert.equal(clock.timers.length, 1)
  assert.equal(clock.timers[0].delay, 60_000, "加载授权后必须按新缓存中的最近边界重排")

  data = null
  handle.restart()
  assert.equal(clock.timers.length, 0, "清缓存后必须移除旧模块边界 timer")
  handle.stop()
})

function loadEntitlementLoader(initialCache = null) {
  const source = readFileSync(new URL("../src/utils/entitlements.js", import.meta.url), "utf8")
  const cacheStart = source.indexOf("const CACHE_TTL_MS")
  const cacheEnd = source.indexOf("/**", cacheStart)
  const loaderStart = source.indexOf("export async function loadEntitlements")
  const loaderEnd = source.indexOf("\n}", loaderStart) + 2
  assert.ok(cacheStart >= 0 && cacheEnd > cacheStart)
  assert.ok(loaderStart >= 0 && loaderEnd > loaderStart)

  const storage = new Map()
  if (initialCache) {
    storage.set("entitlement_cache", initialCache)
    storage.set("entitlement_cache_at", Date.now())
  }
  const requests = []
  const factory = new Function(
    "uni",
    "teacherSession",
    "fetchEntitlements",
    "entitlementCacheEpoch",
    "CACHE_KEY",
    "CACHE_AT_KEY",
    `${source.slice(cacheStart, cacheEnd).replace("export { EXPIRY_WARNING_DAYS }", "")}\n${source.slice(loaderStart, loaderEnd).replace("export async function", "async function")}\nreturn { loadEntitlements, getEntitlements: readCache }`
  )
  const loader = factory(
    {
      getStorageSync(key) { return storage.get(key) },
      setStorageSync(key, value) { storage.set(key, value) }
    },
    null,
    () => {
      let resolve
      let reject
      const promise = new Promise((res, rej) => {
        resolve = res
        reject = rej
      })
      requests.push({ promise, resolve, reject })
      return promise
    },
    () => 1,
    "entitlement_cache",
    "entitlement_cache_at"
  )
  return { ...loader, storage, requests }
}

test("TC-NEW-ENT-0033 teacher 强制刷新绕过旧 inflight，旧响应不能覆盖续费结果", async () => {
  const loader = loadEntitlementLoader()
  const first = loader.loadEntitlements()
  const forced = loader.loadEntitlements(true)

  assert.equal(loader.requests.length, 2, "force refresh 必须发起新请求，不能复用续费前的慢请求")

  const renewed = entitlementData("active")
  const expired = entitlementData("expired")
  loader.requests[1].resolve({ data: renewed })
  assert.deepEqual(await forced, renewed)

  loader.requests[0].resolve({ data: expired })
  assert.deepEqual(await first, expired)
  assert.deepEqual(loader.getEntitlements(), renewed, "旧请求晚到不得把 expired 写回缓存")
})

test("TC-NEW-ENT-0033 teacher A 旧请求成功在 B 强制刷新失败后仍落缓存", async () => {
  const stale = entitlementData("expired")
  const renewed = entitlementData("active")
  const loader = loadEntitlementLoader(stale)
  const older = loader.loadEntitlements(true)
  const newer = loader.loadEntitlements(true)

  assert.equal(loader.requests.length, 2)
  loader.requests[1].reject(new Error("force refresh failed"))
  assert.deepEqual(await newer, stale)

  loader.requests[0].resolve({ data: renewed })
  assert.deepEqual(await older, renewed)
  assert.deepEqual(loader.getEntitlements(), renewed, "新请求失败不能丢掉旧请求刚拿到的续费结果")
})

function loadBoundaryWatcher(data, initialNow) {
  const readData = typeof data === "function" ? data : () => data
  const source = readFileSync(new URL("../src/utils/entitlements.js", import.meta.url), "utf8")
  const start = source.indexOf("export function watchModuleBoundary")
  const end = source.indexOf("\nexport function entitlementExpiresAt", start)
  assert.ok(start >= 0 && end > start)
  const watcherSource = source.slice(start, end).replace("export function", "function")
  const maxDelaySource = source.match(/const MAX_TIMER_DELAY_MS = ([^\n]+)/)?.[1]
  assert.ok(maxDelaySource, "watchModuleBoundary 必须声明安全定时器上限")
  const maxTimerDelay = new Function(`return (${maxDelaySource})`)()
  let now = initialNow
  let nextTimerId = 1
  const timers = []
  const setTimeoutStub = (callback, delay) => {
    const id = nextTimerId++
    timers.push({ id, callback, delay })
    return id
  }
  const clearTimeoutStub = (id) => {
    const index = timers.findIndex(timer => timer.id === id)
    if (index >= 0) timers.splice(index, 1)
  }
  const factory = new Function(
    "readCache",
    "nextModuleBoundaryDelay",
    "setTimeout",
    "clearTimeout",
    "MAX_TIMER_DELAY_MS",
    `${watcherSource}\nreturn watchModuleBoundary`
  )
  const watch = factory(
    readData,
    (_data, code) => nextModuleBoundaryDelay(_data, code, now),
    setTimeoutStub,
    clearTimeoutStub,
    maxTimerDelay
  )
  return {
    watch,
    timers,
    advance(ms) { now += ms },
    now() { return now }
  }
}

for (const [label, days] of [["30 天试用", 30], ["半年订阅", 183]]) {
  test(`TC-NEW-ENT-0031 teacher 长间隔到期不溢出为 1ms 忙循环（${label}）`, () => {
    const expiresAt = NOW + days * 24 * 60 * 60 * 1000
    const graceUntil = expiresAt + 15 * 24 * 60 * 60 * 1000
    const data = {
      modules: ["base", "growth"],
      module_states: {
        growth: { state: "active", expires_at: new Date(expiresAt).toISOString(), grace_until: new Date(graceUntil).toISOString(), read_only: false }
      }
    }
    const clock = loadBoundaryWatcher(data, NOW)
    let changes = 0
    const handle = clock.watch("growth", () => { changes += 1 })

    for (let fired = 0; clock.timers.length; fired += 1) {
      assert.ok(fired < 20, "长间隔只能按安全上限少量排程，不能形成忙循环")
      const timer = clock.timers.shift()
      assert.ok(timer.delay <= 2 ** 31 - 1, `setTimeout 延迟 ${timer.delay}ms 超出安全上限`)
      assert.ok(timer.delay >= 50, `setTimeout 延迟 ${timer.delay}ms 过小，可能形成忙循环`)
      clock.advance(timer.delay)
      timer.callback()
    }

    const dayMs = 24 * 60 * 60 * 1000
    const expectedWakeups = Math.ceil(days * dayMs / (2 ** 31 - 1)) + 1
    assert.equal(changes, expectedWakeups, "长间隔按安全上限分段唤醒，并在 expiry 与 grace 结束各刷新")
    assert.equal(clock.now(), graceUntil)
    handle.stop()
  })
}

test("teacher boundary watcher 在 onChange 内 restart 时只保留一个可清理 timer", () => {
  const expiresAt = NOW + 24 * 60 * 60 * 1000
  const data = {
    modules: ["base", "growth"],
    module_states: {
      growth: { state: "active", expires_at: new Date(expiresAt).toISOString(), grace_until: new Date(expiresAt + 15 * 24 * 60 * 60 * 1000).toISOString(), read_only: false }
    }
  }
  const clock = loadBoundaryWatcher(data, NOW)
  let changes = 0
  let handle
  handle = clock.watch("growth", () => {
    changes += 1
    handle.restart()
  })

  assert.equal(clock.timers.length, 1)
  const fired = clock.timers.shift()
  clock.advance(fired.delay)
  fired.callback()

  assert.equal(changes, 1)
  assert.equal(clock.timers.length, 1, "回调内 restart 后不得遗留第二个 timer")
  handle.stop()
  assert.equal(clock.timers.length, 0, "stop 必须清理回调内 restart 排出的 timer")
})
