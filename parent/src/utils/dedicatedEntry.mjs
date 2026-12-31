import { decodeScene, isPublicCode } from "./scene.mjs"

const TASK = "/pages/tasks/detail"
const NOTICE = "/pages/notice/detail"
const INBOX = "/pages/messages/index"
// 单聊、群聊、带 shareTicket 的卡片，二维码和小程序码的三种打开方式。
// https://developers.weixin.qq.com/miniprogram/dev/reference/scene-list.html
const EXPLICIT_SCENES = new Set([1007, 1008, 1044, 1011, 1012, 1013, 1047, 1048, 1049])

function validId(value) {
  return typeof value === "string" && /^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value))
}

export function schoolMessagePath(path, selected) {
  if (typeof path !== "string" || !selected) return ""
  if (/^\/pages\/(pickup|growth|notice|tasks|leave|album)\/index$/.test(path)) return path
  const parts = path.match(/^(\/pages\/(?:tasks|notice|leave|album|growth)\/detail)\?id=([1-9]\d*)(?:&student_id=([1-9]\d*))?$/)
  if (!parts || !validId(parts[2]) || (parts[3] && parts[3] !== String(selected))) return ""
  return parts[1] + "?id=" + parts[2]
}

// 专属入口只传递业务 ID 与待核对的园所码。永不落盘，也永不把链接中的孩子或园所当成选择。
export function createParentEntry(app) {
  let destination = ""
  let publicCode = ""
  let invalid = false

  function clear() {
    destination = ""
    publicCode = ""
    invalid = false
  }

  function reject() {
    clear()
    invalid = true
  }

  function capture(options = {}) {
    clear()
    const referrer = options?.referrerInfo?.appId
    if (referrer && referrer !== app.peer_app_id) return reject()
    const path = "/" + String(options?.path || "").replace(/^\//, "")
    const query = options?.query || {}
    if (Object.keys(query).some(key => !["scene", "id", "public_code"].includes(key))) return reject()
    if ("public_code" in query) {
      if (typeof query.public_code !== "string" || !isPublicCode(query.public_code)) return reject()
      publicCode = query.public_code
    }
    if ("scene" in query) {
      if (typeof query.scene !== "string") return reject()
      for (const part of decodeScene(query.scene).split("&")) {
        if (!publicCode && part.startsWith("kg_") && isPublicCode(part.slice(3))) publicCode = part.slice(3)
        else if (!destination && part.startsWith("t=") && validId(part.slice(2))) destination = TASK + "?id=" + part.slice(2)
        else return reject()
      }
    }
    if ("id" in query) {
      if (destination || ![TASK, NOTICE].includes(path) || !validId(query.id)) return reject()
      destination = path + "?id=" + query.id
    }
    if (path === INBOX && !destination) destination = INBOX
    if ([TASK, NOTICE].includes(path) && !destination.startsWith(path + "?id=")) return reject()
    // 回前台可能带回上次的路径和参数。冲突后只接受主动打开的卡片、码或配对老师端直达。
    // 场景只决定能否尝试重新登录，园码归属和业务权限仍须按新身份核对。
    if (!destination && !publicCode) return false
    return EXPLICIT_SCENES.has(options.scene) || (options.scene === 1037 && !!referrer)
  }

  function remember(path) {
    if (path === INBOX || /^\/pages\/(tasks|notice)\/detail\?id=[1-9]\d*$/.test(path) &&
      validId(path.split("=")[1])) destination = path
  }

  return {
    capture, clear, remember,
    get publicCode() { return publicCode },
    get taskId() {
      return !invalid && destination.startsWith(TASK + "?id=") ? Number(destination.split("=")[1]) : null
    },
    get invalid() { return invalid },
    matches(list) {
      return !invalid && Array.isArray(list) && list.length === 1 &&
        list[0]?.kindergarten_id === app.kindergarten_id && (!publicCode || list[0].public_code === publicCode)
    },
    take() {
      const value = invalid ? "" : destination
      clear()
      return value
    }
  }
}
