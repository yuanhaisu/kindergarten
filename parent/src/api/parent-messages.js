import { requestWithAuth } from "@/api/http"

function scopeQuery(params = {}) {
  const entries = Object.entries(params)
    .filter(([, value]) => value !== undefined && value !== null && value !== "")
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
  return entries.length ? `?${entries.join("&")}` : ""
}

export function fetchMessages(params = {}) {
  return requestWithAuth({
    url: "/common/messages",
    method: "GET",
    data: params
  })
}

export function fetchMessage(id, params = {}) {
  return requestWithAuth({
    url: `/common/messages/${id}`,
    method: "GET",
    data: params
  })
}

// 单条已读。silent：标记失败不该打断用户看内容，错误由调用方记日志。
export function markMessageRead(id, params = {}) {
  return requestWithAuth({
    url: `/common/messages/${id}/read${scopeQuery(params)}`,
    method: "PUT",
    data: {},
    silent: true
  })
}

export function fetchUnreadCount(params = {}) {
  return requestWithAuth({
    url: "/common/messages/unread-count",
    method: "GET",
    data: params
  })
}

export function markAllMessagesRead(params = {}, body = {}) {
  return requestWithAuth({
    url: `/common/messages/read-all${scopeQuery(params)}`,
    method: "PUT",
    data: body
  })
}
