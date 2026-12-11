// 授权缓存的 key、清理与「清理代数」独立于 uni 与 api 层。
// entitlements.js 依赖 @/api/entitlements → @/api/http → utils/auth，
// 若在 utils/auth.js 里反向 import entitlements.js 会成环；登录/登出流程只依赖本模块。
export const ENTITLEMENT_CACHE_KEY = "entitlement_cache"
export const ENTITLEMENT_CACHE_AT_KEY = "entitlement_cache_at"

// 每次清理递增。在途请求带着发起时的代数返回；代数已变说明会话被清理过，
// 其结果不得写回缓存，否则旧租户数据会在换账号后继续续命一整个 TTL。
let epoch = 0

export function entitlementCacheEpoch() {
  return epoch
}

// storage 由调用方注入（小程序里是 uni），便于 node --test 直接验证清理行为。
export function clearEntitlementCache(storage) {
  // 先递增：即使 storage 不可用，在途请求也必须失去写回资格。
  epoch += 1
  if (!storage) return
  try {
    storage.removeStorageSync(ENTITLEMENT_CACHE_KEY)
    storage.removeStorageSync(ENTITLEMENT_CACHE_AT_KEY)
  } catch (err) {
    // 存储不可用不能卡住登出/登录：缓存本身只是展示优化，但要留痕便于排查。
    console.warn("[entitlements] clear cache failed:", err?.message || err)
  }
}

const GRACE_MS = 15 * 24 * 60 * 60 * 1000

function timestamp(value) {
  if (!value) return null
  const ms = new Date(value).getTime()
  return Number.isFinite(ms) ? ms : null
}

export function entitlementModuleCodes(data) {
  const states = data?.module_states
  const codes = states && typeof states === "object" && !Array.isArray(states)
    ? Object.keys(states)
    : []
  for (const code of Array.isArray(data?.modules) ? data.modules : []) {
    if (typeof code === "string" && code && !codes.includes(code)) codes.push(code)
  }
  return codes
}

/**
 * 按当前时刻重算缓存中的模块状态。服务端缓存可能仍是 active，但本地时钟
 * 已越过 expires_at / grace_until；写入口必须立即降级，不能等下一次 TTL 刷新。
 */
export function moduleAccess(data, code, now = Date.now()) {
  if (!code) return { state: "active", read_only: false }
  const states = data?.module_states
  if (states && Object.prototype.hasOwnProperty.call(states, code)) {
    const raw = states[code] || {}
    const expiresAt = timestamp(raw.expires_at)
    const graceUntil = timestamp(raw.grace_until) || (expiresAt === null ? null : expiresAt + GRACE_MS)
    let state = raw.state
    if (state === "active" && expiresAt !== null && now >= expiresAt) {
      state = graceUntil !== null && now < graceUntil ? "grace" : "expired"
    } else if (state === "grace" && graceUntil !== null && now >= graceUntil) {
      state = "expired"
    }
    if (!["active", "grace", "expired", "unpurchased"].includes(state)) {
      state = "unpurchased"
    }
    return {
      state,
      expires_at: raw.expires_at || null,
      grace_until: raw.grace_until || null,
      read_only: state === "expired" || state === "unpurchased"
    }
  }

  // 旧契约没有逐模块时间：保留原来的显隐口径，服务端仍负责最终写校验。
  if (data && Array.isArray(data.modules)) {
    return data.modules.includes(code)
      ? { state: "active", read_only: false }
      : { state: "unpurchased", read_only: true }
  }
  return { state: "active", read_only: false }
}

export function hasModuleAccess(data, code, now = Date.now()) {
  return moduleAccess(data, code, now).state !== "unpurchased"
}

export function canWriteModuleAccess(data, code, now = Date.now()) {
  return !moduleAccess(data, code, now).read_only
}

export function nextModuleBoundaryDelay(data, moduleCodes, now = Date.now()) {
  const codes = Array.isArray(moduleCodes) ? moduleCodes : [moduleCodes]
  const delays = codes.map(moduleCode => {
    const access = moduleAccess(data, moduleCode, now)
    if (access.state !== "active" && access.state !== "grace") return null
    const boundaries = [access.expires_at, access.grace_until]
      .map(timestamp)
      .filter(value => value !== null && value > now)
    if (!boundaries.length) return null
    return Math.min(...boundaries) - now
  }).filter(value => value !== null)
  if (!delays.length) return null
  return Math.min(...delays)
}
