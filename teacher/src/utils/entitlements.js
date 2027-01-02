import { fetchEntitlements } from "@/api/entitlements"
import { teacherSession } from "./dedicatedSession.mjs"
import {
  ENTITLEMENT_CACHE_KEY as CACHE_KEY,
  ENTITLEMENT_CACHE_AT_KEY as CACHE_AT_KEY,
  entitlementCacheEpoch,
  entitlementModuleCodes as moduleCodesAt,
  moduleAccess as accessAt,
  hasModuleAccess,
  canWriteModuleAccess,
  nextModuleBoundaryDelay
} from "./entitlement-cache.mjs"
import { EXPIRY_WARNING_DAYS, expiryHintText as baseExpiryHintText } from "./expiry-hint.mjs"

// 缓存不是永久真相：园所续费/延长后必须在有限时间内反映到 30 天到期提示。
const CACHE_TTL_MS = 10 * 60 * 1000
// 浏览器/小程序把超过 2^31-1ms 的定时器延迟回绕为 1ms；长订阅必须分段排程。
const MAX_TIMER_DELAY_MS = 2 ** 31 - 1

// ADR-0018 #1：存量园所在到期前 30 天开始提示转付费。
export { EXPIRY_WARNING_DAYS }

const RENEW_HINT = "请提醒园所管理员续费"

let inflight = null
// inflight 发起时的缓存代数：代数变了说明会话被清理过（登出/换账号），旧响应不可再复用。
let inflightEpoch = 0
// 每次网络请求的代际：强制刷新会绕过旧 inflight，旧响应不得覆盖新响应。
let requestGeneration = 0
// 最新成功落缓存的代际：更新的请求失败时，较早的成功仍可兜底；已有更新成功则禁止回退。
let latestSuccessfulGeneration = 0

function readCache() {
  try {
    return (teacherSession?.cache || uni).getStorageSync(CACHE_KEY) || null
  } catch {
    return null
  }
}

function readCacheAt() {
  try {
    return Number((teacherSession?.cache || uni).getStorageSync(CACHE_AT_KEY)) || 0
  } catch {
    return 0
  }
}

// 无时间戳的旧缓存（升级前写入）视为已过期，强制拉一次新数据。
function isCacheFresh() {
  const cachedAt = readCacheAt()
  return !!readCache() && cachedAt > 0 && Date.now() - cachedAt < CACHE_TTL_MS
}

function writeCache(data) {
  try {
    const cache = teacherSession?.cache || uni
    cache.setStorageSync(CACHE_KEY, data)
    cache.setStorageSync(CACHE_AT_KEY, Date.now())
  } catch {
    // 存储失败不影响本次使用
  }
}

/**
 * 当前园所的功能授权。未加载成功时返回 null —— 调用方应「不隐藏」任何入口，
 * 由服务端继续做强校验；隐藏入口只是体验优化，不能替代服务端。
 */
export function getEntitlements() {
  return readCache()
}

export function entitlementModuleCodes() {
  return moduleCodesAt(readCache())
}

export function getModuleAccess(code, now = Date.now()) {
  return accessAt(readCache(), code, now)
}

export function hasModule(code) {
  return hasModuleAccess(readCache(), code)
}

export function canWriteModule(code, now = Date.now()) {
  return canWriteModuleAccess(readCache(), code, now)
}

// 页面常驻时按一个或多个模块的最近状态边界唤醒，避免 canWrite/readOnly 一直缓存到下一次请求。
// moduleCodes 可为 getter：授权缓存加载、清空或切园后，restart 必须读取最新模块集合。
export function watchModuleBoundary(moduleCodes, onChange) {
  let timer = null
  let stopped = false
  const currentModuleCodes = () => typeof moduleCodes === "function" ? moduleCodes() : moduleCodes
  const schedule = () => {
    if (stopped || timer !== null) return
    const delay = nextModuleBoundaryDelay(readCache(), currentModuleCodes())
    if (delay === null) return
    timer = setTimeout(() => {
      timer = null
      onChange()
      schedule()
    }, Math.min(MAX_TIMER_DELAY_MS, Math.max(50, delay)))
  }
  schedule()
  return {
    restart() {
      if (timer !== null) clearTimeout(timer)
      timer = null
      schedule()
    },
    stop() {
      stopped = true
      if (timer !== null) clearTimeout(timer)
      timer = null
    }
  }
}

export function entitlementExpiresAt() {
  const data = readCache()
  return data?.expires_at || null
}

/**
 * 到期提示文案：先按时间戳判断已到期，再按剩余天数决定是否进入 30 天提示窗口。
 */
export function expiryHintText(expiresAt, now = Date.now()) {
  return baseExpiryHintText(expiresAt, now, RENEW_HINT, readCache())
}

export async function loadEntitlements(force = false) {
  if (!force && isCacheFresh()) return readCache()

  const requestEpoch = entitlementCacheEpoch()
  // 普通加载可复用同代会话的在途请求；强制刷新必须绕过续费前的慢请求。
  if (!force && inflight && inflightEpoch === requestEpoch) return inflight

  const generation = ++requestGeneration
  const request = fetchEntitlements()
    .then((res) => {
      const data = res?.data || { modules: [], expires_at: null }
      // 请求在途期间会话被清理则结果只返回给调用方；同一 epoch 内允许较早成功兜底，
      // 但一旦有更新成功落缓存，较早响应不得再覆盖它。
      if (entitlementCacheEpoch() === requestEpoch && generation > latestSuccessfulGeneration) {
        writeCache(data)
        latestSuccessfulGeneration = generation
      }
      return data
    })
    // 网络失败时退回旧缓存：断网仍能按上次授权展示，不把入口全关掉。
    .catch(() => entitlementCacheEpoch() === requestEpoch ? readCache() : null)
    .finally(() => {
      // 只清自己：旧请求晚于新请求结束，不能把新的 inflight 清掉。
      if (inflight === request) inflight = null
    })
  inflight = request
  inflightEpoch = requestEpoch
  return request
}
