/**
 * 接送模块的纯逻辑。
 *
 * 这些判断同时被页面与 node --test 使用，所以不依赖 uni / Vue。
 * 契约见 backend/api/api-parent/05-pickup.md。
 */

export const PICKUP_STATE_LABELS = {
  not_arrived: "未入园",
  in_park: "在园中",
  picked_up: "已接走"
}

export const PICKUP_STATE_TONES = {
  not_arrived: "muted",
  in_park: "pine",
  picked_up: "picked"
}

export function pickupStateLabel(state, fallback = "未入园") {
  return PICKUP_STATE_LABELS[state] || fallback
}

export function pickupStateTone(state) {
  return PICKUP_STATE_TONES[state] || "muted"
}

/**
 * 接送首页 / 二维码页的 CTA 形态。
 * - used：今天已接走，码已失效（不再展示二维码）
 * - ready：今日接走人有效，可以出示
 * - empty：未指定或授权失效，先解决指定问题
 */
export function pickupCodePhase({ todayState, designationState } = {}) {
  if (todayState === "picked_up") return "used"
  if (designationState === "active") return "ready"
  return "empty"
}

/** 分钟 → 「4小时12分」；空值/非法返回空串，由调用方省略整段文案 */
export function formatDurationMinutes(minutes) {
  const value = Number(minutes)
  if (minutes === null || minutes === undefined || minutes === "" || Number.isNaN(value) || value < 0) {
    return ""
  }
  const total = Math.floor(value)
  if (total < 60) return `${total}分钟`
  const hours = Math.floor(total / 60)
  const rest = total % 60
  return rest ? `${hours}小时${rest}分` : `${hours}小时`
}

function expireTimestamp(expireAt) {
  if (!expireAt) return null
  const ts = new Date(expireAt).getTime()
  return Number.isNaN(ts) ? null : ts
}

/** 只有明确可解析且早于 now 的 expire_at 才算过期；脏值不隐藏授权人 */
export function isAuthorizedPersonExpired(person, nowMs = Date.now()) {
  const ts = expireTimestamp(person && person.expire_at)
  return ts !== null && ts < nowMs
}

/**
 * 可接走 = 授权未撤销 + 园所已通过 + 未过期 + 允许接走。
 * 四者缺一，后端 designate 会拒绝，前端必须先自己拦住。
 */
export function isAuthorizedPersonEffective(person, nowMs = Date.now()) {
  if (!person) return false
  return (
    Number(person.status) === 1 &&
    Number(person.review_status) === 1 &&
    person.allow_pickup !== false &&
    !isAuthorizedPersonExpired(person, nowMs)
  )
}

/**
 * 列表徽标优先级：撤销 > 已拒绝 > 待审核 > 已过期 > 暂时不能接走 > 已通过。
 * 已过期排在待审核之后，因为「待审核 + 过期」应先告诉用户去催审核。
 * pickup_disabled 只表示允许接走关闭，不代表其他 allow_* 权限也被关闭。
 * 审核态文案优先消费服务端 review_status_label（契约要求的展示来源），
 * 缺失时才回落到本地标签。
 */
export function authorizedPersonBadge(person, nowMs = Date.now()) {
  if (!person) return null
  const reviewLabel = String(person.review_status_label || "").trim()
  if (Number(person.status) === 0) return { key: "revoked", label: "已撤销", tone: "muted" }
  if (Number(person.review_status) === 2) {
    return { key: "rejected", label: reviewLabel || "已拒绝", tone: "danger" }
  }
  if (Number(person.review_status) !== 1) {
    return { key: "pending", label: reviewLabel || "待审核", tone: "warning" }
  }
  if (isAuthorizedPersonExpired(person, nowMs)) return { key: "expired", label: "已过期", tone: "muted" }
  if (person.allow_pickup === false) return { key: "pickup_disabled", label: "暂时不能接走", tone: "muted" }
  return { key: "active", label: reviewLabel || "已通过", tone: "success" }
}

/**
 * 只渲染可直接加载的 HTTPS URL（小程序 <image> 只认已配置的 https 域）。
 * 响应层媒体签名白名单不含 photo：qrcode 的 student.photo / person.photo 可能是
 * 未签名的裸 OSS key，塞给 <image> 只会破图并触发 @error 反复重拉，应先退回首字占位。
 */
export function isDisplayableMediaUrl(value) {
  return /^https:\/\//i.test(String(value || ""))
}

/** 授权类型展示：优先用服务端 auth_type_label，临时授权补上到期日 */
export function authorizedTypeLabel(person) {
  if (!person) return ""
  if (person.auth_type_label) return person.auth_type_label
  if (person.auth_type === "temporary") return "临时授权"
  if (person.auth_type === "permanent") return "长期授权"
  return ""
}

/** ISO 时刻 → 「2026年12月31日」；列表与详情展示用，空值/脏值返回空串 */
export function expiryDateLabel(expireAt) {
  if (!expireAt) return ""
  const date = new Date(expireAt)
  if (Number.isNaN(date.getTime())) return ""
  return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日`
}

/** ISO 时刻 → 本地日期 YYYY-MM-DD；<input type="date"> / picker 用 */
export function expiryDateKey(expireAt) {
  if (!expireAt) return ""
  const date = new Date(expireAt)
  if (Number.isNaN(date.getTime())) return ""
  const pad = (n) => String(n).padStart(2, "0")
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/**
 * 纯日期 → 当天 23:59:59 的 RFC3339。
 * 到期日按「当天仍可用」理解，不能用零点把最后一天截掉。
 */
export function endOfDayRfc3339(dateKey) {
  const match = String(dateKey || "").match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (!match) return ""
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 23, 59, 59, 0)
  if (Number.isNaN(date.getTime())) return ""
  return date.toISOString()
}

export function isPhoneNumber(value) {
  return /^1[3-9]\d{9}$/.test(String(value || "").trim())
}

/**
 * 组装创建/更新授权人的提交载荷。
 *
 * 后端 UpdateAuthorizedPersonInput 没有 id_card_number，且空字符串字段会被跳过：
 * - 编辑时绝不提交身份证号（提交了也不会生效）
 * - 编辑时手机号留空表示不修改，避免把 138****0000 这样的掩码写回去
 * - expire_at 无法清空，因此「已有到期日 → 改为长期」必须在前端拒绝
 * - sms_code 当前不接真实短信（GAP #162），任何模式都不提交
 */
export function buildAuthorizedPersonPayload(input = {}) {
  const mode = input.mode === "edit" ? "edit" : "create"
  const name = String(input.name || "").trim()
  const relation = String(input.relation || "").trim()
  const phone = String(input.phone || "").trim()
  const idCard = String(input.idCard || "").trim()
  const avatar = String(input.avatar || "").trim()
  const authType = input.authType === "temporary" ? "temporary" : "permanent"

  if (!name) throw new Error("请填写接送人姓名")
  if (!relation) throw new Error("请选择与孩子的关系")

  if (mode === "create" && !phone) throw new Error("请填写手机号")
  if (/\*/.test(phone)) throw new Error("请重新输入完整手机号")
  if (phone && !isPhoneNumber(phone)) throw new Error("请填写正确的 11 位手机号")

  if (mode === "edit" && input.hadExpiry && authType === "permanent") {
    throw new Error("已设置到期日，如需改为长期，请删除后重新添加")
  }

  const payload = {
    name,
    relation,
    auth_type: authType,
    allow_pickup: Boolean(input.allowPickup),
    allow_view_record: Boolean(input.allowViewRecord),
    allow_view_status: Boolean(input.allowViewStatus),
    allow_growth_view: Boolean(input.allowGrowthView),
    notify_on_pickup: Boolean(input.notifyOnPickup)
  }

  if (phone) payload.phone = phone
  if (avatar) payload.avatar = avatar
  if (mode === "create" && idCard) payload.id_card_number = idCard

  if (authType === "temporary") {
    const expireAt = endOfDayRfc3339(input.expireDate)
    if (!expireAt) throw new Error("请选择授权到期日")
    payload.expire_at = expireAt
  }

  return payload
}
