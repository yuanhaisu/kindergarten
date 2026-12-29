import { readFileSync } from "node:fs"
import { createParentSession } from "../src/utils/dedicatedSession.mjs"
import { prepareParentRequest, checkParentResponse } from "../src/utils/dedicatedRequest.mjs"

export function parentHttp(dedicated, session, uni) {
  const bindings = {
    config: { baseURL: "/api", uploadURL: "/api/common/upload", dedicated },
    uni, parentSession: session, prepareParentRequest, checkParentResponse,
    getToken: () => session.token, getRefreshToken: () => session.refreshToken,
    getSessionVersion: () => session.version, clearAuth: () => session.clear(),
    getCurrentPages: () => [], rememberPendingRoute() {}
  }
  const source = ["http.js", "parent-student.js"].map(file =>
    readFileSync(new URL("../src/api/" + file, import.meta.url), "utf8")
      .replace(/^import\s+[\s\S]*?\s+from\s+["'][^"']+["'];?\s*$/gm, "")
      .replace(/^export /gm, "")
  ).join("\n")
  const create = new Function(...Object.keys(bindings), source + "\nreturn { requestWithAuth, rawRequest, switchKindergartenSession, uploadFile, fetchStudents }")
  return create(...Object.values(bindings))
}

export function parentPageSession(list = [{ id: 7 }], readOnly = false, beforeLogin) {
  const session = createParentSession({
    role: "parent", app_id: "demo", environment: "staging", release_version: "1", kindergarten_id: 17
  }, {}, () => ({ appId: "demo", envVersion: "trial" }))
  beforeLogin?.(session)
  session.acceptLogin({
    user: { id: 5, roles: [{ role: "parent", kindergarten_id: 17 }] },
    token: "demo", refresh_token: "next", ...(readOnly ? { album_read_only: true } : {})
  })
  session.setConsent(true)
  session.restoreStudents(list)
  return session
}

// 用实际的 App 入口重放冷启和首次 onShow，再交给页面测试触发普通回前台。
export function parentForegroundSession(list, readOnly = false) {
  const entry = readFileSync(new URL("../src/utils/entryScene.mjs", import.meta.url), "utf8")
    .replace(/^import .*$/gm, "").replace(/^export /gm, "")
  let show
  const parentSession = parentPageSession(list, readOnly, session => {
    show = new Function("parentSession", "fetchStudents", entry + "\nregisterSchoolEntry(fetchStudents); return schoolEntry")(
      session, async () => ({ data: { list } })
    )
    show({ path: "pages/auth/login" }, {})
    show({}, {})
  })
  return { parentSession, foreground: () => show({}, uni) }
}
