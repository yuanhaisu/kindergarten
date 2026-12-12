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
  verified: new Set(["loading", "confirmed", "unauthorized", "error", "scan"]),
  confirmed: new Set(["scan"]),
  unauthorized: new Set(["scan", "loading"]),
  error: new Set(["scan", "loading", "verified", "confirmed", "unauthorized"])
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
    description: "本页不提供在线联系家长，请按园所流程人工核实后再试。"
  }
}
