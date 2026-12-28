// 首登、手机号绑定与同意接口的错误分档。
//
// 同意接口和 bind-parent-phone 都用 40030/40031，但含义不同：
//   同意：40030 = 政策版本已更新；40031 = 无法识别账号来源端
//   绑手机号：40030 = wx_phone_code 无效/已用；40031 = 园所尚未录入该手机号
// 页面必须按接口取文案，不能共用一套 fallback。

import { hasParentRole } from "./onboarding.mjs"

export function nextAfterLogin(data) {
  // 只接受真正的登录响应；非对象（例如 ensureLogin 在已有 token 时返回 true）
  // 不能猜成待绑定，否则会误丢深链并跳过同意检查。
  if (!data || typeof data !== "object") return "home"
  if (data.consent_required) return "consent"
  if (!hasParentRole(data.user)) return "bind-phone"
  return "home"
}

export function toPhoneBindError(err) {
  const code = Number(err?.code)
  if (code === 40900) {
    return { kind: "identity-conflict", message: "请联系园所管理员核实微信身份" }
  }
  if (code === 40100) return { kind: "login", message: "请重新登录" }
  if (code === 40030) {
    return { kind: "reauth", message: "手机号授权已失效，请重新授权" }
  }
  if (code === 40031) {
    return { kind: "not-registered", message: "园所还没有录入你的手机号，请联系班级老师核对" }
  }
  if (code === 40032) {
    return { kind: "phone-taken", message: "该手机号已绑定其他微信，请联系班级老师" }
  }
  if (code === 40033) {
    return { kind: "wrong-channel", message: "当前入口不适用于该园所，请从园所入口重新进入" }
  }
  return { kind: "error", message: String(err?.message || "").trim() || "手机号绑定失败，请重试" }
}

export function toConsentError(err) {
  const code = Number(err?.code)
  if (code === 40030) {
    return { kind: "policy-updated", message: "政策已更新，请重新阅读" }
  }
  if (code === 40031) {
    return { kind: "terminal", message: "无法识别登录端，请重新登录" }
  }
  if (code === 40301) {
    return { kind: "consent-required", message: "请先同意当前政策" }
  }
  return { kind: "error", message: String(err?.message || "").trim() || "提交失败，请重试" }
}
