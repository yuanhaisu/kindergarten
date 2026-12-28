import { isPublicCode } from "./scene.mjs"

function requireScope(condition) {
  if (!condition) throw Object.assign(new Error("请先确认本园身份及孩子"), { code: "INVALID_SCOPE" })
}

function matches(value, expected) {
  return value === expected || value === String(expected)
}

// uni.request 的 GET data 会再拼到 URL。保留已有合法 query，避免双写和路径注入。
function queryStudent(query) {
  let value
  for (const pair of query ? query.split("&") : []) {
    const [key, raw, extra] = pair.split("=")
    requireScope(key && raw && !extra && !key.includes("%"))
    if (key !== "student_id") continue
    requireScope(value === undefined)
    value = raw
  }
  return value
}

const STUDENTS = "/parent/students"
const SWITCH = "/parent/home/switch-student"
const BIND = "/common/user/bind-parent-phone"
const MESSAGES = /^\/common\/messages(?:\/|$)/
const CLASS_ALBUM = /^\/parent\/class-albums(?:\/[1-9]\d*)?$/

export function prepareParentRequest(session, { url, method, data, auth }) {
  const identity = session.loginIdentity()
  const [path, query, extra] = url.split("?")
  requireScope(/^\/[a-zA-Z0-9_/-]+$/.test(path) && !path.includes("//") && extra === undefined && !url.includes("#"))
  const selected = queryStudent(query)

  if (!auth) {
    requireScope(url === "/auth/login/wechat" && method === "POST" && data?.role === "parent" &&
      data.app_id === identity.app_id && data.kindergarten_id === identity.kindergarten_id &&
      data.release_version === identity.release_version)
    return { url, data }
  }
  requireScope(session.token)
  if (url === "/auth/logout" && method === "POST") return { url, data }
  if (url === "/common/consent" && ["GET", "POST"].includes(method)) return { url, data }
  requireScope(session.consented)
  // 账号和当前孩子任一受限时，只允许读名单和班级相册。下方仍会校验并显式附上孩子。
  if (session.albumReadOnly) requireScope(method === "GET" && (path === STUDENTS || CLASS_ALBUM.test(path)))
  if (url === BIND) {
    requireScope(!session.bound && method === "POST" && data?.kindergarten_id === identity.kindergarten_id &&
      data.wx_phone_code && (!data.public_code || isPublicCode(data.public_code)))
    return { url, data }
  }
  requireScope(session.bound)
  if (path === STUDENTS || path === SWITCH) {
    requireScope(url === path)
    if (path === STUDENTS) requireScope(method === "GET" && !data)
    else requireScope(method === "PUT" && session.canChoose(data?.student_id) &&
      !session.isAlbumStudent(data.student_id) && Object.keys(data).length === 1)
    return { url, data }
  }
  if (url === "/common/user/kindergartens" && method === "GET") return { url, data }

  const id = session.studentId
  requireScope(id)
  if (path.startsWith(STUDENTS + "/")) {
    requireScope(method === "DELETE" && url === STUDENTS + "/" + id && !data)
    return { url, data }
  }
  if (url === "/common/user/profile" || url === "/common/entitlements" || url === "/common/upload") {
    return { url, data }
  }
  requireScope(path.startsWith("/parent/") || MESSAGES.test(path))
  requireScope(selected === undefined || matches(selected, id))
  requireScope(data?.student_id === undefined || matches(data.student_id, id))
  if (data?.class_share) requireScope(matches(data.class_share.student_id, id))
  if (method === "GET") {
    const params = { ...data }
    if (selected !== undefined) {
      requireScope(params.student_id === undefined)
      delete params.student_id
    } else params.student_id = id
    return { url, data: params }
  }
  return { url: selected === undefined ? url + (query ? "&" : "?") + "student_id=" + id : url, data }
}

export function checkParentResponse(session, { url, data }, result) {
  const identity = session.loginIdentity()
  const path = url.split("?")[0]
  if (path === SWITCH) requireScope(result?.current_student?.id === data.student_id)
  if (path === "/common/user/profile") {
    const role = result?.roles?.[0]
    requireScope(result?.id === session.user.id && result.roles?.length === 1 &&
      role?.role === "parent" && role.kindergarten_id === identity.kindergarten_id)
  }
  if (path === "/parent/home/overview") requireScope(result?.current_student?.id === session.studentId)
  if (/^\/parent\/tasks\/\d+$/.test(path)) requireScope(result?.id === Number(path.split("/").pop()))
  if (path === "/common/user/kindergartens") {
    requireScope(Array.isArray(result) && result.length === 1 && result[0].kindergarten_id === identity.kindergarten_id)
  }
  if (result?.kindergarten_id !== undefined) requireScope(result.kindergarten_id === identity.kindergarten_id)
  if (MESSAGES.test(path) && result?.context && typeof result.context === "object") {
    requireScope(result.context.kindergarten_id === identity.kindergarten_id && result.context.current_student_id === session.studentId)
  }
}
