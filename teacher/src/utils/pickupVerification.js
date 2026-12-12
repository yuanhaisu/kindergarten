export const PICKUP_VERIFICATION_PHASES = Object.freeze({
  SCAN: "scan",
  LOADING: "loading",
  VERIFIED: "verified",
  CONFIRMED: "confirmed",
  UNAUTHORIZED: "unauthorized",
  ERROR: "error"
})

const ALLOWED_TRANSITIONS = Object.freeze({
  scan: new Set(["loading", "unauthorized", "error"]),
  loading: new Set(["verified", "unauthorized", "error", "scan"]),
  // verified/error 允许自转移：确认失败补填理由留在 verified、重试失败仍为 error，
  // 都是同一状态的刷新，不应被状态机当成非法跳转抛异常。
  verified: new Set(["verified", "loading", "confirmed", "unauthorized", "error", "scan"]),
  confirmed: new Set(["scan"]),
  unauthorized: new Set(["scan", "loading"]),
  error: new Set(["error", "scan", "loading", "verified", "confirmed", "unauthorized"])
})

export function canTransitionPickupPhase(from, to) {
  return Boolean(ALLOWED_TRANSITIONS[from]?.has(to))
}

export function transitionPickupPhase(from, to) {
  if (!canTransitionPickupPhase(from, to)) {
    throw new Error(`invalid pickup verification transition: ${from} -> ${to}`)
  }
  return to
}

export function pickupVerificationErrorPhase(err) {
  return err?.code === 40310 ? PICKUP_VERIFICATION_PHASES.UNAUTHORIZED : PICKUP_VERIFICATION_PHASES.ERROR
}

export function canConfirmPickupVerification(result, remark, submitting = false) {
  if (!result?.verification_id || submitting) return false
  if (!result.remark_required) return true
  return String(remark || "").trim().length > 0
}

export function pickupUnauthorizedCopy() {
  return {
    title: "未在授权名单",
    description:
      "本页不提供在线通知或电话呼叫。请按园所流程人工联系家长，核对接送人身份后再决定是否放行。",
    guide: [
      "按园所流程人工联系家长，核对接送人姓名与关系",
      "家长确认前不要放行",
      "家长确认后，可请家长在家长端补充授权再重新扫码，或按园所流程手动登记"
    ]
  }
}
