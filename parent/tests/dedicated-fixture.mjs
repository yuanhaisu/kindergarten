import { createParentSession } from "../src/utils/dedicatedSession.mjs"

export function parentPageSession(list = [{ id: 7 }], readOnly = false) {
  const session = createParentSession({
    role: "parent", app_id: "demo", environment: "staging", release_version: "1", kindergarten_id: 17
  }, {}, () => ({ appId: "demo", envVersion: "trial" }))
  session.acceptLogin({
    user: { id: 5, roles: [{ role: "parent", kindergarten_id: 17 }] },
    token: "demo", refresh_token: "next", ...(readOnly ? { album_read_only: true } : {})
  })
  session.setConsent(true)
  session.restoreStudents(list)
  return session
}
