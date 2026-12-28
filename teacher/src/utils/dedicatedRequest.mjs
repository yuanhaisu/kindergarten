function forbidden() {
  throw Object.assign(new Error("请从本园老师端重新进入"), { code:"INVALID_SCOPE" })
}

function exact(data, reference) {
  return data && Object.keys(data).length === Object.keys(reference).length &&
    Object.entries(reference).every(([key,value]) => data[key] === value)
}

// 用请求的业务编号复核详情。应用、老师与班级可见范围仍由服务端逐次裁决。
export function checkTeacherResponse(session, url, method, data) {
  if (method !== "GET") return
  if (data?.kindergarten_id != null && data.kindergarten_id !== session.app.kindergarten_id) forbidden()
  const notice = url.match(/^\/teacher\/notices\/([1-9]\d*)$/)
  if (notice && data?.id !== Number(notice[1])) forbidden()
  const task = url.match(/^\/teacher\/tasks\/([1-9]\d*)\/detail$/)
  if (task && data?.task?.id !== Number(task[1])) forbidden()
}

export function checkTeacherRequest(session, { url, method, auth, header, data, upload }) {
  const expected = session.identity()
  if (session.entry.invalid) forbidden()
  if (!auth && url === "/auth/logout" && session.token && method === "POST" &&
      exact(header,{ Authorization:"Bearer " + session.token }) && exact(data,{refresh_token:session.refreshToken})) return
  if (Object.keys(header).length) forbidden()
  if (session.entry.taskId) {
    if (!auth && !upload && url === "/public/miniapps/parent-target" && method === "GET" && exact(data,expected)) return
    forbidden()
  }
  if (!auth) {
    if (url === "/auth/login/wechat" && method === "POST" && typeof data?.code === "string" && data.code &&
        exact(data,{ ...expected, code:data.code, role:"teacher" })) return
    forbidden()
  }
  if (!session.token) forbidden()
  if (upload) {
    if (url !== "/common/upload") forbidden()
    return session.requireReady()
  }
  if (url === "/common/consent" && (method === "GET" ||
      method === "POST" && exact(data,{ policy_version:session.policy }))) return
  if (url === "/common/user/bind-invite" && method === "POST" && session.invite &&
      session.consented && !session.bound && exact(data,{ invite_code:session.invite })) return
  session.requireReady()
  if (url === "/common/user/profile" && method === "GET") return
  if (url === "/common/entitlements" && method === "GET") return
  if (!/^\/(teacher|doctor)\/[^\\#]+$/.test(url) || url.includes("..")) forbidden()
}
