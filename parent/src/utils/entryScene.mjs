// 园所入口 scene 的捕获、暂存与落园决策（#176）。
//
// 关键时序：小程序码的 scene 只在「冷启动」经 App.onLaunch 的
// getLaunchOptionsSync/options 可见；「热启动」（已在后台被扫码唤起）走
// App.onShow 的 options。两处都必须在登录之前、独立于登录写入暂存，
// 否则登录/绑定流程跑完时入口已经丢了。
//
// storage 由调用方注入（小程序里是 uni），纯逻辑便于 node --test 覆盖。
import { isPublicCode, parseScenePublicCode } from "./scene.mjs"
import { parentSession } from "./dedicatedSession.mjs"

let schoolEntry = null

// App 的一次冷启动按 onLaunch、onShow 顺序交给同一入口，之后每次 onShow 都是恢复。
// 由 createApp 传入名单接口，场景模块自身不依赖请求层，也不触发共享的二维码暂存。
export function registerSchoolEntry(fetchStudents) {
  let launched = false
  let initialShow = true
  let offline = false
  let resume
  let checkingVersion
  schoolEntry = async (options = {}, platform) => {
    function redirect() {
      const version = parentSession.version
      setTimeout(() => {
        if (version !== parentSession.version) return
        if (parentSession.identityConflict) {
          // 仅保留已经独占整栈的核实页。微信也可能先打开任务页，再触发前台事件。
          try {
            const pages = getCurrentPages()
            if (pages.length === 1 && pages[0]?.route === "pages/auth/login") return
          } catch { /* 无法核实页面栈时仍回到登录页 */ }
        }
        parentSession.redirectToAuth(platform)
      }, 0)
    }
    function openSchool(cold = false) {
      if (parentSession.beginEntry(options) === false) return
      if (cold && options.path === "pages/auth/login") return
      // 等待首屏挂载后再替换整个页面栈。beginEntry 已同步阻断旧页请求。
      redirect()
    }
    if (!launched) {
      launched = true
      openSchool(true)
      platform.onNetworkStatusChange?.(({ isConnected }) => {
        if (isConnected === false && !offline) {
          offline = true
          const signedIn = !!parentSession.token
          const pending = parentSession.authRedirectPending
          // 立即使在途登录、请求和下载失效。离线登录页不自行换码。
          parentSession.clear({ interrupted: true })
          if (signedIn || pending || parentSession.identityConflict) resume = { version: parentSession.version, signedIn }
          if (signedIn) {
            try { platform.closePreviewImage?.({ fail() {} }) } catch { /* 旧基础库可能不支持 */ }
            redirect()
          }
        } else if (isConnected === true && offline) {
          offline = false
          const interrupted = resume
          resume = undefined
          if (interrupted?.version !== parentSession.version) return
          // 401 先于断网时只恢复空白登录页。仅中断前仍登录的用户自动重验。
          if (interrupted.signedIn) parentSession.beginEntry({})
          redirect()
        }
      })
      return
    }
    if (initialShow) {
      initialShow = false
      return
    }
    if (offline) return
    // 普通回前台可能带回上次入口的参数。只复核当前关系，保留场景用于保护排队中的新入口。
    if (options.scene === 1001) options = { scene: 1001 }
    if (parentSession.identityConflict || Object.keys(options.query || {}).length ||
        options.referrerInfo?.appId || options.path === "pages/messages/index") {
      openSchool()
      return
    }
    if (parentSession.retryAuthRedirect(platform)) return
    if (!parentSession.studentId || !parentSession.consented) return
    const version = parentSession.version
    if (checkingVersion === version) return
    checkingVersion = version
    try {
      const res = await fetchStudents()
      if (parentSession.matchesSelection(res.data?.list)) return
    } catch {
      // 401、同意失效或新入口已处理清理和导航，不要再次跳转。
    } finally {
      if (checkingVersion === version) checkingVersion = undefined
    }
    if (version !== parentSession.version) return
    parentSession.forgetStudent()
    openSchool()
  }
}

export const PENDING_ENTRY_KEY = "parent_pending_entry"

// 入口码 7 天有效：足够「今天扫码、明天登录」，又不会让一个久远的码
// 在换设备后突然把会话切走。
export const PENDING_ENTRY_TTL_MS = 7 * 24 * 60 * 60 * 1000

// 与后端公开码字母表一致（Crockford base32，去掉 i/l/o/u）；校验统一走 scene.mjs。
function normalizePublicCode(value) {
  const code = String(value || "").trim().toLowerCase()
  return isPublicCode(code) ? code : ""
}

function writePending(storage, code, now) {
  try {
    storage.setStorageSync(PENDING_ENTRY_KEY, JSON.stringify({ public_code: code, captured_at: now }))
  } catch (err) {
    // 存储不可用只影响跨启动保留；本次启动仍可按返回值继续处理入口。
    console.warn("[entry] persist pending kindergarten failed:", err?.message || err)
  }
}

// 从一次启动/唤醒的 options 里提取园所入口并暂存。
//
// 只认 query.scene 与 query.public_code：options.scene 是微信的启动场景常量
// （如 1047 = 扫小程序码），不是业务 payload，绝不能当园所码解析。
// 返回识别到的公开码（没有则返回空串），便于调用方打日志。
export function captureEntryScene(options, storage, now = Date.now()) {
  if (parentSession) {
    if (!schoolEntry) throw new Error("未初始化本园入口")
    schoolEntry(options || {}, storage)
    return ""
  }
  const query = options && options.query ? options.query : {}
  const code = parseScenePublicCode(query.scene) || normalizePublicCode(query.public_code)
  if (!code) return ""
  if (storage) writePending(storage, code, now)
  return code
}

// 读取待处理入口；过期或损坏时清除并返回 null，避免坏数据反复触发入口流程。
export function readPendingEntry(storage, now = Date.now()) {
  if (!storage) return null
  let raw = ""
  try {
    raw = storage.getStorageSync(PENDING_ENTRY_KEY)
  } catch (err) {
    console.warn("[entry] read pending kindergarten failed:", err?.message || err)
    return null
  }
  if (!raw) return null

  let parsed = null
  try {
    parsed = typeof raw === "string" ? JSON.parse(raw) : raw
  } catch (err) {
    // 坏数据按「无入口」处理并清除；留日志便于排查写入方。
    console.warn("[entry] pending kindergarten is corrupted:", err?.message || err)
    parsed = null
  }

  const code = normalizePublicCode(parsed && parsed.public_code)
  const capturedAt = Number(parsed && parsed.captured_at)
  if (!code || !Number.isFinite(capturedAt) || now - capturedAt > PENDING_ENTRY_TTL_MS) {
    clearPendingEntry(storage)
    return null
  }
  return { public_code: code, captured_at: capturedAt }
}

export function clearPendingEntry(storage) {
  if (!storage) return
  try {
    storage.removeStorageSync(PENDING_ENTRY_KEY)
  } catch (err) {
    console.warn("[entry] clear pending kindergarten failed:", err?.message || err)
  }
}

// 落园决策：只依据「我的园所」成员列表，绝不枚举其它园所。
// - 目标园在列表且不是当前园 → 自动切换（#169）
// - 目标园就是当前园 → 无需动作
// - 不在列表 → 绑定引导（携带公开码，绑定即落到该园，#167）
export function resolveEntryAction({ publicCode, memberships, currentKindergartenID } = {}) {
  const code = normalizePublicCode(publicCode)
  if (!code) return { action: "none" }

  const list = Array.isArray(memberships) ? memberships : []
  const match = list.find((item) => normalizePublicCode(item && item.public_code) === code)
  if (!match) return { action: "bind", publicCode: code }

  const kindergartenID = Number(match.kindergarten_id) || 0
  if (!kindergartenID) return { action: "bind", publicCode: code }
  if (kindergartenID === (Number(currentKindergartenID) || 0)) {
    return { action: "none", kindergartenID, name: match.name || "" }
  }
  return { action: "switch", kindergartenID, name: match.name || "" }
}
