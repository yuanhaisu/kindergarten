import { requestWithAuth } from "@/api/http"

// student_id 以 query 传给后端（parentCtx 读的是 c.Query("student_id")）。
// 共享版允许缺省，专属版由请求层确认并注入有效选择。
export function fetchParentHomeOverview(studentId, options = {}) {
  return requestWithAuth({
    url: "/parent/home/overview",
    method: "GET",
    data: studentId ? { student_id: studentId } : {},
    homeRecovery: options.homeRecovery === true,
    reselect: options.reselect === true,
    silent: Boolean(options.silent)
  })
}

export function switchStudent(studentId, options = {}) {
  return requestWithAuth({
    url: "/parent/home/switch-student",
    method: "PUT",
    data: { student_id: studentId },
    reselect: options.reselect === true,
    silent: Boolean(options.silent),
    deferConsentRedirect: Boolean(options.deferConsentRedirect)
  })
}

export function fetchAnnouncements(limit = 5) {
  return requestWithAuth({
    url: "/parent/home/announcements",
    method: "GET",
    data: { limit }
  })
}

export function fetchHomeFeeds(params = {}, options = {}) {
  return requestWithAuth({
    url: "/parent/home/feeds",
    method: "GET",
    data: params,
    reselect: options.reselect === true,
    silent: Boolean(options.silent)
  })
}
