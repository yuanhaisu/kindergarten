<script setup>
/**
 * 接送记录（家长端 tab 页）
 *
 * 页面状态全部来自服务端：
 * - GET /parent/pickup/today       今日三态、时间轴、在园时长、可接时间
 * - GET /parent/pickup/designation 今日接走人指定
 * - GET /parent/pickup/authorized-persons?valid=1 可接送人摘要与指定面板
 *
 * 历史流水已移到接送管理页；今日页只回答“现在什么状态、今天谁来接、下一步做什么”。
 *
 * 多孩家庭必须先拉 overview 落盘 current_student，再带显式 student_id 请求
 * 其余接口。反过来先打 records 会在缺 student_id 时被后端 422。
 */
import { computed, ref } from "vue"
import { onShow, onHide, onUnload, onPullDownRefresh } from "@dcloudio/uni-app"
import { ensureLogin } from "@/utils/login"
import { getCurrentKindergartenID, getSessionVersion, getToken, getUser } from "@/utils/auth"
import { getCurrentStudentId, getSelectionRevision, syncCurrentStudentFromOverview } from "@/utils/currentStudent"
import { syncTabBar } from "@/utils/tabbar"
import {
  designatePickupPerson,
  fetchAllAuthorizedPersons,
  fetchAuthorizedPersons,
  fetchDesignatedPerson,
  fetchPickupToday
} from "@/api/parent-pickup"
import { fetchParentHomeOverview } from "@/api/parent-home"
import { fetchGrowthFeed } from "@/api/parent-growth"
import { relationLabel } from "@/utils/relation"
import { formatClock, formatDateLabel } from "@/utils/time"
import { formatDurationMinutes, pickupCodePhase, pickupStateLabel } from "@/utils/pickup.mjs"
import DnaPage from "@/dna/DnaPage.vue"
import DnaCard from "@/dna/DnaCard.vue"
import DnaButton from "@/dna/DnaButton.vue"
import DnaStateBlock from "@/dna/DnaStateBlock.vue"

const WEEKDAYS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"]

const todayInfo = ref(null)
const designation = ref(null)
const validPersons = ref([])
const validTotal = ref(0)
const loading = ref(false)
const retrying = ref(false)
const hasLoaded = ref(false)
// 分区数据是否已返回。返回前不能渲染确定性的空态（未入园/还没指定），
// 否则慢网下会把「未知」读成「未指定」，家长据此覆盖真实指定并作废旧接送码。
const todayResolved = ref(false)
const designationResolved = ref(false)
const validResolved = ref(false)
const loadError = ref("")
const todayError = ref("")
const designationError = ref("")
const validError = ref("")
const student = ref({ name: "", class_name: "" })
// 服务端 overview 的 date 是园所时区的「今天」；设备时区一致时与本地等价，
// 拿不到时退回设备日期，避免整页卡在 loading。
const overviewDate = ref("")
const nowClock = ref(formatClock(new Date()))

const sheetOpen = ref(false)
const sheetLoading = ref(false)
const sheetError = ref("")
const sheetPersons = ref([])
const actingId = ref(null)
let sheetSeq = 0

function pad(n) {
  return String(n).padStart(2, "0")
}

function localDateKey(date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

function parseDateParts(value) {
  const m = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})/)
  return m ? { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) } : null
}

function weekdayOf(value) {
  const p = parseDateParts(value)
  if (!p) return ""
  return WEEKDAYS[new Date(p.y, p.m - 1, p.d).getDay()] || ""
}

const todayKey = computed(() => overviewDate.value || localDateKey(new Date()))
const todayDateText = computed(() => formatDateLabel(todayKey.value) || todayKey.value)
const todayWeekday = computed(() => weekdayOf(todayKey.value))
const childLabel = computed(() => [student.value.name, student.value.class_name].filter(Boolean).join(" · "))

// ---- 今日状态 -------------------------------------------------
const todayState = computed(() => {
  const state = todayInfo.value && todayInfo.value.state
  return ["not_arrived", "in_park", "picked_up"].includes(state) ? state : ""
})
const statusMain = computed(() => {
  if (todayError.value && !todayInfo.value) return "状态暂不可用"
  if (!todayInfo.value) return todayResolved.value ? "状态暂不可用" : "加载中…"
  if (!todayState.value) return "状态暂不可用"
  if (todayState.value === "not_arrived" && todayInfo.value.on_leave) return "今日已请假"
  return todayInfo.value.state_label || pickupStateLabel(todayState.value)
})

const timeline = computed(() => {
  const list = todayInfo.value && todayInfo.value.timeline
  return Array.isArray(list) ? list : []
})
const inEntry = computed(() => timeline.value.find((item) => Number(item.type) === 1) || null)
const outEntry = computed(() => {
  const list = timeline.value.filter((item) => Number(item.type) === 2)
  return list[list.length - 1] || null
})
const pickupDeadline = computed(() => String((todayInfo.value && todayInfo.value.pickup_deadline) || ""))
const inParkMinutes = computed(() => (todayInfo.value ? todayInfo.value.in_park_minutes : null))
const isAbnormal = computed(() => Boolean(todayInfo.value && todayInfo.value.is_abnormal))

const statusSubText = computed(() => {
  if (!todayInfo.value) return ""
  if (todayState.value === "not_arrived" && todayInfo.value.on_leave) return "暂无入园登记"
  if (todayState.value === "not_arrived") return `截至 ${nowClock.value || "--:--"} 未入园`
  if (todayState.value === "in_park") {
    const meta = inEntry.value
      ? `${formatClock(inEntry.value.recorded_at)} 由${inEntry.value.pickup_name || "家长"}送入`
      : "已入园"
    return pickupDeadline.value ? `${meta}，${pickupDeadline.value} 后可接` : meta
  }
  if (todayState.value === "picked_up") {
    const meta = outEntry.value
      ? `${formatClock(outEntry.value.recorded_at)} 由${outEntry.value.pickup_name || "家长"}接走`
      : "今日已接走"
    const duration = formatDurationMinutes(inParkMinutes.value)
    return duration ? `${meta}，在园 ${duration}` : meta
  }
  return ""
})

const leaveNote = computed(() => {
  if (!todayState.value || !todayInfo.value?.on_leave) return ""
  const parts = []
  if (todayState.value !== "not_arrived") parts.push("今日已请假")
  if (todayInfo.value.attendance_conflict) parts.push("签到待园长核对")
  return parts.join(" · ")
})

const inMeta = computed(() => {
  if (!inEntry.value) return todayInfo.value?.on_leave ? "未登记" : "等待送入"
  return [formatClock(inEntry.value.recorded_at), inEntry.value.pickup_name || "接送人未记录", inEntry.value.method_label]
    .filter(Boolean)
    .join(" · ")
})
const outMeta = computed(() => {
  if (outEntry.value) {
    return [formatClock(outEntry.value.recorded_at), outEntry.value.pickup_name || "接送人未记录", outEntry.value.method_label]
      .filter(Boolean)
      .join(" · ")
  }
  if (todayState.value === "not_arrived") {
    if (todayInfo.value?.on_leave) return "暂无接走记录"
    return pickupDeadline.value ? `到园后核验 · ${pickupDeadline.value} 后可接` : "到园后核验"
  }
  return pickupDeadline.value ? `等待接走 · ${pickupDeadline.value} 后可接` : "等待接走"
})

// ---- 今日指定 -------------------------------------------------
const designatedState = computed(() => {
  const state = designation.value && designation.value.state
  if (state === "active") {
    const person = designation.value.person
    const activeId = designation.value.authorization_id || person?.id
    if (!activeId || !String(person?.name || "").trim()) return ""
  }
  return ["none", "active", "auth_invalid"].includes(state) ? state : ""
})
const designatedPerson = computed(() => (designatedState.value === "active" ? designation.value.person : null))
const designatedId = computed(() =>
  designatedState.value === "active"
    ? designation.value?.authorization_id || designatedPerson.value?.id || null
    : null
)
const designatedRelation = computed(() => {
  const person = designatedPerson.value
  return person ? relationLabel(person.relation, "") : ""
})
const designatedReviewLabel = computed(() => {
  const person = designatedPerson.value
  return person ? String(person.review_status_label || "已通过") : ""
})
const designatedRelationSuffix = computed(() => {
  const person = designatedPerson.value
  if (!person || !designatedRelation.value) return ""
  if (String(person.name || "").trim() === designatedRelation.value) return ""
  return `${designatedRelation.value} · ${designatedReviewLabel.value}`
})

const codePhase = computed(() =>
  pickupCodePhase({ todayState: todayState.value, designationState: designatedState.value })
)

// ---- 可接送人摘要 ---------------------------------------------
const validSummary = computed(() => {
  if (!validResolved.value) return "正在加载…"
  if (validError.value && validPersons.value.length === 0) return "可接送人加载失败"
  if (validTotal.value <= 0) return "还没有可接送人"
  return `共 ${validTotal.value} 位可接送人`
})

// 状态未知时禁止所有会作废旧码的操作。区分「还在加载」与「返回了未知状态」，
// 前者显示加载，后者显示可重试的不可用态，不能回落成「还没指定」。
const todayPending = computed(() => !todayResolved.value)
const todayUnavailable = computed(() => todayPending.value || !todayState.value || Boolean(todayError.value))
const designationPending = computed(() => !designationResolved.value)
const designationUnknown = computed(() => designationResolved.value && !designatedState.value)
const designationUnavailable = computed(
  () => designationPending.value || designationUnknown.value || Boolean(designationError.value)
)
const canDesignate = computed(
  () => todayState.value !== "picked_up" && !todayUnavailable.value && !designationUnavailable.value
)
const canShowCode = computed(
  () => codePhase.value === "ready" && !todayUnavailable.value && !designationUnavailable.value
)
const primaryAction = computed(() => {
  if (todayState.value === "picked_up") return { kind: "growth", label: "看看今天的成长记录" }
  if (todayPending.value || designationPending.value) return { kind: "loading", label: "正在加载…" }
  if (todayUnavailable.value) {
    return {
      kind: "retry-today",
      scope: "today",
      label: "重试今日状态"
    }
  }
  if (designationUnavailable.value) {
    return {
      kind: "retry-designation",
      scope: "designation",
      label: "重试接走人状态"
    }
  }
  if (canShowCode.value) return { kind: "code", label: "出示接送码" }
  return {
    kind: "designate",
    label: designatedState.value === "auth_invalid" ? "重新指定今日接走人" : "指定今日接走人"
  }
})
const actionTitle = computed(() => {
  const action = primaryAction.value
  if (action.kind === "growth") return "今日接送码已失效"
  if (action.kind === "loading") {
    return designationPending.value && !todayPending.value ? "正在加载今日接走人" : "正在确认今日接送信息"
  }
  if (action.kind === "code") return "接送码已就绪"
  if (action.kind === "designate") {
    return designatedState.value === "auth_invalid" ? "今日接走人授权已失效" : "指定今天谁来接"
  }
  return action.scope === "designation" ? "今日接走人状态暂不可用" : "今日状态暂不可用"
})
const actionCopy = computed(() => {
  const action = primaryAction.value
  if (action.kind === "growth") return "孩子今天已被接走，明天会重新生成接送码。"
  if (action.kind === "loading") return "加载完成后再指定或出示接送码。"
  if (action.kind === "code") return "当日有效 · 核验后失效"
  if (action.kind === "designate") {
    return designatedState.value === "auth_invalid"
      ? "请重新指定一位有效授权人。"
      : "可提前设置；指定后即可获取接送码。"
  }
  return action.scope === "designation"
    ? "请先确认今天谁来接。"
    : "请先确认孩子今天的接送状态。"
})

const isFirstLoading = computed(() => loading.value && !hasLoaded.value)
const showError = computed(() => Boolean(loadError.value))

// ---- 加载 -----------------------------------------------------
// 同一时刻只认最后一次 onShow 的结果，避免快速切页时旧响应回填。
let loadSeq = 0
let todayVersion = 0
let designationVersion = 0
let loadedStudentId = null
let displayedScope = ""
let visible = false

function pickupScope() {
  return [getSessionVersion(), getUser()?.id, getCurrentKindergartenID(), getSelectionRevision(), getCurrentStudentId()].join("/")
}

function reloadCurrentStudent() {
  // 退出或撤权不能由旧操作触发静默登录、首孩回退。
  if (!getToken() || !getCurrentStudentId()) {
    clearPickupData("请先在首页选择孩子")
    return false
  }
  return loadData()
}

// 原生底栏页仍在前台时，全局选择也可能变化。旧点击只能触发重新核验，
// 不能把甲的「未指定」状态用于乙的接送操作。
function displayedStudentId(seq = loadSeq) {
  if (!visible || seq !== loadSeq || !displayedScope) return null
  if (displayedScope !== pickupScope()) {
    reloadCurrentStudent()
    return null
  }
  return loadedStudentId
}

async function loadToday(sid, seq, requestVersion = todayVersion) {
  try {
    const res = await fetchPickupToday(sid, { silent: true })
    if (requestVersion !== todayVersion || !displayedStudentId(seq)) return
    todayInfo.value = res?.data || null
    todayError.value = ""
  } catch (err) {
    if (requestVersion !== todayVersion || !displayedStudentId(seq)) return
    if (isPickupAccessDenied(err)) {
      clearPickupData(err?.message || "当前孩子已失效，请重新选择")
      return
    }
    console.warn("[pickup-index] today failed:", err?.message || err)
    // 刷新失败不能继续把旧终态当成当前事实，否则已接走会遮住重试入口。
    todayInfo.value = null
    todayError.value = "今日状态加载失败"
  } finally {
    if (seq === loadSeq && requestVersion === todayVersion) todayResolved.value = true
  }
}

async function loadDesignation(sid, seq, requestVersion = designationVersion) {
  try {
    const res = await fetchDesignatedPerson(sid, { silent: true })
    if (requestVersion !== designationVersion || !displayedStudentId(seq)) return
    designation.value = res?.data || null
    designationError.value = ""
  } catch (err) {
    if (requestVersion !== designationVersion || !displayedStudentId(seq)) return
    if (isPickupAccessDenied(err)) {
      clearPickupData(err?.message || "当前孩子已失效，请重新选择")
      return
    }
    console.warn("[pickup-index] designation failed:", err?.message || err)
    designationError.value = "今日接走人加载失败"
  } finally {
    if (seq === loadSeq && requestVersion === designationVersion) designationResolved.value = true
  }
}

async function loadValidPersons(sid, seq) {
  try {
    const res = await fetchAuthorizedPersons(sid, { valid: 1, pageSize: 50 }, { silent: true })
    if (!displayedStudentId(seq)) return
    const list = res?.data?.list || []
    validPersons.value = list
    validTotal.value = Number(res?.data?.total || list.length)
    validError.value = ""
  } catch (err) {
    if (!displayedStudentId(seq)) return
    if (isPickupAccessDenied(err)) {
      clearPickupData(err?.message || "当前孩子已失效，请重新选择")
      return
    }
    console.warn("[pickup-index] authorized persons failed:", err?.message || err)
    validError.value = "可接送人加载失败"
  } finally {
    if (seq === loadSeq) validResolved.value = true
  }
}

function resetDisplayedStudent() {
  displayedScope = ""
  loadedStudentId = null
  todayInfo.value = null
  designation.value = null
  validPersons.value = []
  validTotal.value = 0
  student.value = { name: "", class_name: "" }
  overviewDate.value = ""
  hasLoaded.value = false
  sheetSeq += 1
  sheetOpen.value = false
  sheetPersons.value = []
  sheetLoading.value = false
  sheetError.value = ""
  actingId.value = null
}

async function loadData() {
  const seq = ++loadSeq
  let scope = pickupScope()
  loading.value = true
  loadError.value = ""
  todayResolved.value = false
  designationResolved.value = false
  validResolved.value = false
  todayError.value = ""
  designationError.value = ""
  validError.value = ""
  // 切孩请求在途时旧分区必须立刻失效，不能继续用旧孩子状态放行操作。
  if (displayedScope && displayedScope !== scope) resetDisplayedStudent()
  try {
    await ensureLogin()
    if (seq !== loadSeq) return false
    scope = pickupScope()
    if (displayedScope && displayedScope !== scope) resetDisplayedStudent()
    const requestedSid = getCurrentStudentId()
    // 第一步必须是 overview：多孩家庭靠它落盘 current_student。
    const overviewRes = await fetchParentHomeOverview(requestedSid || undefined, { silent: true })
    if (!visible || seq !== loadSeq) return false
    if (scope !== pickupScope()) return reloadCurrentStudent()
    const data = overviewRes?.data
    if (!data) throw new Error("overview empty")
    const students = Array.isArray(data.students) ? data.students : []
    if (!requestedSid && students.length > 1) {
      loadError.value = "请先在首页选择孩子"
      resetDisplayedStudent()
      return false
    }
    const resolvedSid = Number(data.current_student?.id || 0)
    if (requestedSid && (
      resolvedSid !== requestedSid ||
      (students.length > 0 && !students.some(item => Number(item.id) === requestedSid))
    )) {
      loadError.value = "当前孩子已失效，请重新选择"
      resetDisplayedStudent()
      return false
    }
    syncCurrentStudentFromOverview(data)
    const sid = getCurrentStudentId()
    // 多孩且服务端也没给当前孩子时，宁可报错也不静默挑一个默认孩子。
    if (!sid || sid !== resolvedSid) {
      loadError.value = "请先在首页选择孩子"
      resetDisplayedStudent()
      return false
    }
    loadedStudentId = sid
    displayedScope = pickupScope()
    const stu = data.current_student || {}
    student.value = { name: stu.name || "", class_name: stu.class_name || "" }
    const date = String(data.date || "")
    if (/^\d{4}-\d{2}-\d{2}$/.test(date)) overviewDate.value = date
    hasLoaded.value = true
    // 三块互不阻断：today 挂了也不影响指定卡片与管理入口。
    await Promise.all([
      loadToday(sid, seq),
      loadDesignation(sid, seq),
      loadValidPersons(sid, seq)
    ])
  } catch (err) {
    if (!visible || seq !== loadSeq) return false
    if (scope !== pickupScope()) return reloadCurrentStudent()
    console.warn("[pickup-index] load failed:", err?.message || err)
    // 已加载页刷新失败也必须退出可操作态，整页错误提供重试并结束分区 loading。
    todayResolved.value = true
    designationResolved.value = true
    validResolved.value = true
    loadError.value = hasLoaded.value ? "刷新失败，请稍后重试" : "接送信息加载失败"
    resetDisplayedStudent()
    return false
  } finally {
    if (seq === loadSeq) {
      loading.value = false
      uni.stopPullDownRefresh()
    }
  }
  return true
}

async function handleRetry() {
  if (loading.value) return
  retrying.value = true
  await loadData()
  retrying.value = false
}

async function refreshToday() {
  const sid = displayedStudentId()
  if (!sid) return
  const seq = loadSeq
  const requestVersion = ++todayVersion
  todayResolved.value = false
  todayError.value = ""
  await loadToday(sid, seq, requestVersion)
}

async function refreshDesignation() {
  const sid = displayedStudentId()
  if (!sid) return
  const seq = loadSeq
  const requestVersion = ++designationVersion
  designationResolved.value = false
  designationError.value = ""
  await loadDesignation(sid, seq, requestVersion)
}

// ---- 导航 -----------------------------------------------------
function goQRCode() {
  if (!displayedStudentId()) return
  if (todayState.value === "picked_up") {
    uni.showToast({ title: "今日接送已完成", icon: "none" })
    return
  }
  if (todayUnavailable.value) {
    uni.showToast({ title: "今日状态暂不可用，请稍后重试", icon: "none" })
    return
  }
  if (designationUnavailable.value) {
    uni.showToast({ title: "今日接走人状态暂不可用，请稍后重试", icon: "none" })
    return
  }
  if (!canShowCode.value) {
    uni.showToast({ title: "请先指定今日接走人", icon: "none" })
    return
  }
  uni.navigateTo({ url: "/pages/pickup/qrcode" })
}

function goAuthorized() {
  if (!displayedStudentId()) return
  uni.navigateTo({ url: "/pages/pickup/authorized" })
}

async function handlePrimaryAction() {
  const action = primaryAction.value
  if (action.kind === "code") return goQRCode()
  if (action.kind === "designate") return openDesignateSheet()
  if (action.kind === "growth") return goGrowth()
  if (action.kind === "retry-today") return refreshToday()
  if (action.kind === "retry-designation") return refreshDesignation()
}

// 首页 overview 不提供成长记录 id。按 PRD 17 §2/§6 必须进 12-growth-detail，
// 因此先查当月 feed 找今天的记录；当天没有则停留本页并说明，不退化成成长 tab。
const growthNavigating = ref(false)
let growthSeq = 0
async function goGrowth() {
  if (growthNavigating.value) return
  const sid = displayedStudentId()
  if (!sid) return
  const seq = ++growthSeq
  const pageSeq = loadSeq
  const dateKey = todayKey.value
  const parts = parseDateParts(dateKey)
  growthNavigating.value = true
  try {
    const res = await fetchGrowthFeed({
      student_id: sid,
      year: parts ? parts.y : undefined,
      month: parts ? parts.m : undefined,
      page: 1,
      page_size: 20
    }, { silent: true })
    if (seq !== growthSeq || !displayedStudentId(pageSeq)) return
    const list = Array.isArray(res?.data?.list) ? res.data.list : []
    const record = list.find(item => String(item.date || "").slice(0, 10) === dateKey)
    if (!record) {
      // feed 按日期倒序，今天没记录说明今天确实没有；不编造 id 也不猜别天的记录。
      uni.showToast({ title: "今天还没有成长记录", icon: "none" })
      return
    }
    uni.navigateTo({ url: `/pages/growth/detail?id=${record.id}` })
  } catch (err) {
    if (seq !== growthSeq || !displayedStudentId(pageSeq)) return
    // 请求 silent，当前孩子的错误由页面统一提示；旧代际错误直接丢弃。
    console.warn("[pickup-index] growth feed failed:", err?.message || err)
    uni.showToast({ title: err?.message || "成长记录加载失败", icon: "none" })
  } finally {
    if (seq === growthSeq) growthNavigating.value = false
  }
}

// ---- 指定面板 -------------------------------------------------
async function refreshSheetPersons() {
  const sid = displayedStudentId()
  if (!sid) return
  const seq = ++sheetSeq
  const pageSeq = loadSeq
  sheetLoading.value = true
  sheetError.value = ""
  try {
    const data = await fetchAllAuthorizedPersons(sid, { valid: 1 }, { silent: true })
    if (seq !== sheetSeq || !displayedStudentId(pageSeq)) return
    sheetPersons.value = data.list
    validPersons.value = data.list
    validTotal.value = Number(data.total || data.list.length)
    validError.value = ""
  } catch (err) {
    if (seq !== sheetSeq || !displayedStudentId(pageSeq)) return
    if (isPickupAccessDenied(err)) {
      clearPickupData(err?.message || "当前孩子已失效，请重新选择")
      return
    }
    console.warn("[pickup-index] sheet persons failed:", err?.message || err)
    sheetError.value = "可接送人加载失败"
  } finally {
    if (seq === sheetSeq) {
      sheetLoading.value = false
      if (pageSeq !== loadSeq) {
        // 旧代际响应不能回填名单，也不能让面板永久停在加载态。
        sheetError.value = "可接送人加载失败"
      }
    }
  }
}

function openDesignateSheet() {
  if (!displayedStudentId()) return
  if (todayUnavailable.value) {
    uni.showToast({ title: "今日状态暂不可用，请稍后重试", icon: "none" })
    return
  }
  if (todayState.value === "picked_up") {
    uni.showToast({ title: "今天已接走，无需更改", icon: "none" })
    return
  }
  if (designationPending.value) {
    uni.showToast({ title: "正在加载今日接走人，请稍候", icon: "none" })
    return
  }
  if (designationUnknown.value) {
    uni.showToast({ title: "今日接走人状态暂不可用，请先重试", icon: "none" })
    return
  }
  if (designationError.value) {
    uni.showToast({ title: "今日接走人加载失败，请先重试", icon: "none" })
    return
  }
  sheetOpen.value = true
  sheetError.value = ""
  sheetPersons.value = validPersons.value.slice()
  refreshSheetPersons()
}

function closeSheet() {
  if (actingId.value) return
  sheetOpen.value = false
}

function goAddAuthorized() {
  if (!displayedStudentId()) return
  sheetOpen.value = false
  uni.navigateTo({ url: "/pages/pickup/authorized-create" })
}

function clearPickupData(message) {
  loadSeq += 1
  todayVersion += 1
  designationVersion += 1
  loading.value = false
  uni.stopPullDownRefresh()
  resetDisplayedStudent()
  todayError.value = ""
  designationError.value = ""
  validError.value = ""
  loadError.value = message
}

function isPickupAccessDenied(err) {
  return Number(err?.statusCode) === 403 || [40300, 40301, 40302].includes(Number(err?.code))
}

async function currentStudentAccessible(current) {
  const overview = await fetchParentHomeOverview(current, { silent: true })
  const data = overview?.data || {}
  const students = Array.isArray(data.students) ? data.students : []
  return Number(data.current_student?.id || 0) === current &&
    (students.length === 0 || students.some(item => Number(item.id) === current))
}

function handleDesignate(person) {
  if (!person || actingId.value) return
  const sid = displayedStudentId()
  if (!sid) return
  // 指定状态未知时确认框无法判断是否会覆盖旧指定，也就给不出「旧码失效」警告；
  // 此时提交会静默作废家长已出示的接送码，必须拦住。
  if (todayUnavailable.value) {
    uni.showToast({ title: "今日状态暂不可用，请稍后重试", icon: "none" })
    return
  }
  if (todayState.value === "picked_up") {
    uni.showToast({ title: "今天已接走，无需更改", icon: "none" })
    return
  }
  if (designationPending.value) {
    uni.showToast({ title: "正在加载今日接走人，请稍候", icon: "none" })
    return
  }
  if (designationUnknown.value) {
    uni.showToast({ title: "今日接走人状态暂不可用，请先重试", icon: "none" })
    return
  }
  if (designationError.value) {
    uni.showToast({ title: "今日接走人加载失败，请先重试", icon: "none" })
    return
  }
  if (!sheetOpen.value || sheetLoading.value || sheetError.value ||
      !sheetPersons.value.some(item => item.id === person.id)) return
  if (person.id === designatedId.value) {
    sheetOpen.value = false
    return
  }
  const name = person.name || "该接送人"
  const changing = designatedState.value === "active"
  const seq = loadSeq
  const sheet = sheetSeq
  const scope = displayedScope
  uni.showModal({
    title: changing ? "更换今日接走人" : "指定今日接走人",
    content: changing
      ? `换为${name}后，今日已生成的接送码会失效，需要重新获取。确定继续？`
      : `确定指定${name}为今天接走孩子的人吗？`,
    confirmText: "确定",
    success: async (res) => {
      if (!res.confirm || actingId.value || sheet !== sheetSeq || !sheetOpen.value || !displayedStudentId(seq)) return
      actingId.value = person.id
      try {
        let latestToday
        try {
          latestToday = await fetchPickupToday(sid, { silent: true })
        } catch (err) {
          if (!displayedStudentId(seq)) return
          console.warn("[pickup-index] preflight today failed:", err?.message || err)
          if (isPickupAccessDenied(err)) {
            clearPickupData(err?.message || "当前孩子已失效，请重新选择")
            return
          }
          todayVersion += 1
          todayInfo.value = null
          todayError.value = "今日状态加载失败"
          uni.showToast({ title: "今日状态确认失败，请稍后重试", icon: "none" })
          return
        }
        if (!displayedStudentId(seq)) return
        todayVersion += 1
        const latestState = latestToday?.data?.state
        todayInfo.value = latestToday.data
        todayError.value = ""
        if (latestState === "picked_up") {
          sheetOpen.value = false
          uni.showToast({ title: "今日接送已完成，无需更改", icon: "none" })
          return
        }
        if (!["not_arrived", "in_park"].includes(latestState)) {
          uni.showToast({ title: "今日状态暂不可用，请稍后重试", icon: "none" })
          return
        }
        const designateRes = await designatePickupPerson(person.id, sid)
        if (seq !== loadSeq) {
          // 只为仍展示同一选择的并发刷新对账，不能在后台或其他孩子页面重发。
          if (scope === displayedScope && displayedStudentId()) await loadData()
          return
        }
        if (!displayedStudentId(seq)) return
        // POST 已提交时先用真实响应替换旧指定，避免随后 GET 刷新失败仍显示前一位接走人。
        designationVersion += 1
        designation.value = {
          state: "active",
          person: {
            ...person,
            ...(designateRes?.data?.person || {})
          }
        }
        designationResolved.value = true
        designationError.value = ""
        sheetOpen.value = false
        uni.showToast({ title: "已指定", icon: "success" })
        await Promise.all([refreshToday(), refreshDesignation()])
        if (displayedStudentId(seq)) loadValidPersons(sid, seq)
      } catch (err) {
        if (!displayedStudentId(seq)) return
        // requestWithAuth 已弹服务端或网络错误，这里只保留日志避免双重 toast。
        console.warn("[pickup-index] designate failed:", err?.message || err)
        if (isPickupAccessDenied(err)) {
          if (Number(err?.code) === 40300) {
            try {
              const accessible = await currentStudentAccessible(sid)
              if (!displayedStudentId(seq)) return
              if (accessible) {
                designationVersion += 1
                designation.value = { state: "auth_invalid" }
                designationError.value = ""
                sheetOpen.value = false
                return
              }
            } catch (accessErr) {
              if (!displayedStudentId(seq)) return
              console.warn("[pickup-index] access recheck failed:", accessErr?.message || accessErr)
            }
          }
          clearPickupData(err?.message || "当前孩子已失效，请重新选择")
          return
        }
        if (Number(err?.code) === 40900) {
          todayVersion += 1
          todayInfo.value = {
            state: "picked_up",
            state_label: "已接走",
            timeline: [],
            pickup_deadline: "",
            in_park_minutes: null,
            is_abnormal: false
          }
          todayError.value = ""
          designationError.value = ""
          sheetOpen.value = false
        }
      } finally {
        if (sheet === sheetSeq) actingId.value = null
      }
    }
  })
}

// tabBar 页必须用 onShow：switchTab 切回来不重跑 onLoad，切完孩子会看不到变化。
// 同时把原生底栏高亮校正到「接送」（index 2）——组件内算不准当前 tab，见 utils/tabbar.js。
let clockTimer = 0
function syncClock() {
  nowClock.value = formatClock(new Date())
}

onShow(() => {
  visible = true
  syncClock()
  if (!clockTimer) clockTimer = setInterval(syncClock, 60000)
  syncTabBar(2)
  loadData()
})

function stopClock() {
  if (clockTimer) {
    clearInterval(clockTimer)
    clockTimer = 0
  }
}

function leavePickup() {
  visible = false
  stopClock()
  growthSeq += 1
  growthNavigating.value = false
  clearPickupData("")
}

onHide(leavePickup)
onUnload(leavePickup)

// 刷新粒度是整页：接口只有整页 GET，历史日期组不再单独提供刷新。
onPullDownRefresh(loadData)
</script>

<template>
  <DnaPage class="pickup-page" bottom-space="176rpx" max-width="430px">
    <!-- 首屏骨架：静态占位，不把「未知」画成确定状态。 -->
    <view v-if="isFirstLoading" class="loading-state">
      <DnaCard custom-class="sk-pass">
        <view class="sk-top">
          <view class="sk sk-chip" />
          <view class="sk sk-chip sk-chip--sm" />
        </view>
        <view class="sk sk-title" />
        <view class="sk-status">
          <view class="sk sk-seal" />
          <view class="sk-lines">
            <view class="sk sk-line sk-line--lg" />
            <view class="sk sk-line" />
          </view>
        </view>
        <view class="sk sk-kicker" />
        <view class="sk-track">
          <view class="sk sk-dot" />
          <view class="sk sk-line sk-line--track" />
        </view>
        <view class="sk-track">
          <view class="sk sk-dot" />
          <view class="sk sk-line sk-line--track" />
        </view>
        <view class="sk sk-cta" />
      </DnaCard>
      <DnaCard custom-class="sk-list">
        <view v-for="i in 3" :key="i" class="sk-item">
          <view class="sk sk-pill" />
          <view class="sk sk-line sk-line--name" />
          <view class="sk sk-time" />
        </view>
      </DnaCard>
    </view>

    <!-- 整页错误先于正常态，避免把加载失败误读成「没有记录」。 -->
    <DnaStateBlock
      v-else-if="showError"
      state="error"
      :title="loadError || '接送信息加载失败'"
      :description="loadError ? '' : '网络好像不太稳定'"
      :action-text="retrying ? '重试中…' : '重试'"
      @action="handleRetry"
    />

    <template v-else>
      <view class="pickup-head">
        <view class="pickup-head-copy">
          <text class="pickup-overline">{{ childLabel || `${todayDateText}${todayWeekday ? " · " + todayWeekday : ""}` }}</text>
          <text class="pickup-title">接送</text>
        </view>
      </view>

      <DnaCard class="status-card">
        <text class="card-overline">今天 · {{ todayDateText }}<text v-if="todayWeekday"> {{ todayWeekday }}</text></text>
        <view class="status-headline">
          <text class="status-title">{{ statusMain }}</text>
          <text v-if="isAbnormal" class="abnormal-tag">异常</text>
        </view>
        <text v-if="statusSubText" class="status-desc">{{ statusSubText }}</text>
        <text v-else-if="todayError" class="status-desc status-desc--error">{{ todayError }}</text>
        <text v-else-if="todayUnavailable" class="status-desc status-desc--error">今日状态暂不可用，请稍后重试</text>

        <text v-if="leaveNote" class="status-desc">{{ leaveNote }}</text>
        <view v-if="todayInfo && (todayState !== 'picked_up' || inEntry || outEntry)" class="timeline" aria-label="今日接送进度">
          <view class="tl-step" :class="{ 'is-done': Boolean(inEntry) }">
            <view class="tl-dot" />
            <view class="tl-body">
              <text class="tl-label">送入</text>
              <text class="tl-note">{{ inMeta }}</text>
            </view>
          </view>
          <view class="tl-step" :class="{ 'is-done': Boolean(outEntry) }">
            <view class="tl-dot" />
            <view class="tl-body">
              <text class="tl-label">接走</text>
              <text class="tl-note">{{ outMeta }}</text>
            </view>
          </view>
        </view>
      </DnaCard>

      <DnaCard v-if="todayState !== 'picked_up'" class="designate-card">
        <view class="designate-head">
          <text class="designate-title">今天谁来接</text>
          <DnaButton
            v-if="designatedState === 'active' && canDesignate"
            type="ghost"
            size="md"
            :block="false"
            aria-haspopup="dialog"
            :aria-expanded="sheetOpen ? 'true' : 'false'"
            aria-controls="pickup-person-sheet"
            @click="openDesignateSheet"
          >
            更换
          </DnaButton>
        </view>
        <view class="designate-body">
          <view v-if="designatedState === 'active' && designatedPerson" class="designate-person">
            <text class="designate-name">{{ designatedPerson.name }}</text>
            <text v-if="designatedRelationSuffix" class="designate-rel">{{ designatedRelationSuffix }}</text>
          </view>
          <text v-else-if="designationPending" class="designate-name designate-name--muted">加载中…</text>
          <text v-else-if="designationUnavailable" class="designate-name designate-name--error">状态暂不可用</text>
          <text v-else-if="designatedState === 'auth_invalid'" class="designate-name designate-name--error">指定已失效</text>
          <text v-else class="designate-name designate-name--muted">还没指定今天接走人</text>
        </view>
        <text v-if="designatedState === 'auth_invalid'" class="designate-desc">原接走人的授权已失效，请重新指定。</text>
      </DnaCard>

      <DnaCard class="code-card">
        <view v-if="primaryAction.kind === 'code'" class="code-ready">
          <view class="code-head">
            <text class="code-title">接送码已就绪</text>
            <text class="code-badge">有效</text>
          </view>
          <view class="credential-summary">
            <text class="credential-label">今日接走人</text>
            <text class="credential-name">{{ designatedPerson.name }}</text>
            <text v-if="designatedRelationSuffix" class="credential-meta">{{ designatedRelationSuffix }}</text>
          </view>
          <DnaButton type="primary" size="md" @click="goQRCode">出示接送码</DnaButton>
          <text class="code-caption">{{ actionCopy }}</text>
        </view>

        <view v-else class="code-action">
          <text class="code-action-title">{{ actionTitle }}</text>
          <text class="code-action-copy">{{ actionCopy }}</text>
          <DnaButton
            :type="primaryAction.kind === 'growth' ? 'secondary' : 'primary'"
            size="md"
            :disabled="primaryAction.kind === 'loading'"
            :aria-haspopup="primaryAction.kind === 'designate' ? 'dialog' : undefined"
            :aria-expanded="primaryAction.kind === 'designate' ? (sheetOpen ? 'true' : 'false') : undefined"
            :aria-controls="primaryAction.kind === 'designate' ? 'pickup-person-sheet' : undefined"
            @click="handlePrimaryAction"
          >
            {{ primaryAction.label }}
          </DnaButton>
        </view>
      </DnaCard>

      <button
        type="button"
        class="manage-row"
        aria-label="打开接送管理，查看可接送人和历史记录"
        @click="goAuthorized"
      >
        <view class="manage-icon" aria-hidden="true">
          <image class="manage-icon-image" src="/static/icons/dna/muted/icon-clock.svg" mode="aspectFit" />
        </view>
        <view class="manage-copy">
          <text class="manage-title">接送管理</text>
          <text class="manage-sub">可接送人 · 历史记录</text>
        </view>
        <text class="manage-count">{{ validSummary }}</text>
        <text class="manage-arrow" aria-hidden="true">›</text>
      </button>
    </template>

    <view v-if="sheetOpen" class="sheet-layer">
      <view class="sheet-scrim" aria-hidden="true" @click="closeSheet" />
      <view class="sheet" id="pickup-person-sheet" role="dialog" aria-role="dialog" aria-modal="true" aria-labelledby="pickup-sheet-title">
        <view class="sheet-head">
          <text id="pickup-sheet-title" class="sheet-title">选择今天接走的人</text>
          <DnaButton
            type="ghost"
            size="md"
            :block="false"
            :disabled="Boolean(actingId)"
            class="sheet-close"
            aria-label="关闭"
            @click="closeSheet"
          >
            ×
          </DnaButton>
        </view>

        <DnaStateBlock v-if="sheetLoading" state="loading" title="正在加载可接送人" />
        <DnaStateBlock
          v-else-if="sheetError"
          state="error"
          title="可接送人加载失败"
          description="请稍后重试"
          action-text="重试"
          @action="refreshSheetPersons"
        />
        <DnaStateBlock
          v-else-if="sheetPersons.length === 0"
          state="empty"
          title="还没有可接送的授权人"
          description="添加并通过审核后，就能在这里指定今天谁来接。"
          action-text="添加授权人"
          @action="goAddAuthorized"
        />
        <scroll-view v-else scroll-y class="sheet-list">
          <button
            v-for="person in sheetPersons"
            :key="person.id"
            type="button"
            class="person-option"
            :class="{ 'is-current': person.id === designatedId }"
            :aria-label="person.name + '，设为今日接走人'"
            :aria-pressed="person.id === designatedId ? 'true' : 'false'"
            :disabled="Boolean(actingId)"
            hover-class="none"
            @click="handleDesignate(person)"
          >
            <view class="person-option-body">
              <text class="person-option-name">{{ person.name }}</text>
              <text class="person-option-meta">
                {{ relationLabel(person.relation) }} · {{ person.review_status_label || "已通过" }} · {{ person.phone || "未留手机号" }}
              </text>
            </view>
            <image v-if="person.id === designatedId" class="option-check" src="/static/icons/dna/pine/icon-check.svg" mode="aspectFit" aria-hidden="true" />
            <text v-else-if="actingId === person.id" class="person-processing">处理中…</text>
          </button>
        </scroll-view>
      </view>
    </view>
  </DnaPage>
</template>

<style scoped lang="scss">
// B 17-pickup：bone 画布、pine 主色、发丝线分层；卡片不用阴影。
.pickup-page :deep(.dna-button) {
  min-width: 88rpx;
  min-height: 88rpx;
}

.pickup-page :deep(.dna-button)::after {
  border: none;
}

.pickup-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: $spacing-lg;
  margin-bottom: $spacing-lg;
}

.pickup-head-copy {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.pickup-overline {
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-caption;
  font-weight: $typography-font-weight-semibold;
  letter-spacing: 0.14em;
  line-height: 1.4;
}

.pickup-title {
  margin-top: 4rpx;
  color: $color-identity-dna-pine;
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-h1;
  font-weight: $typography-font-weight-normal;
  line-height: 1.35;
}

.status-card {
  display: block;
  margin-bottom: $spacing-md;
}

.card-overline {
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-caption;
  font-weight: $typography-font-weight-semibold;
  letter-spacing: 0.14em;
  line-height: 1.4;
}

.status-headline {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: $spacing-sm;
  margin-top: $spacing-sm;
}

.status-title {
  min-width: 0;
  color: $color-identity-dna-pine;
  font-family: $typography-font-family-serif;
  font-size: calc($typography-font-size-display3 / 2rpx * 1px);
  font-weight: $typography-font-weight-normal;
  line-height: 1.22;
}

.status-desc {
  display: block;
  margin-top: $spacing-md;
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-base;
  line-height: 1.65;
}

.status-desc--error {
  color: $color-identity-dna-terracotta-text;
}

.timeline {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: $spacing-md;
  margin-top: $spacing-lg;
  padding-top: $spacing-md;
  border-top: 1rpx solid $color-identity-dna-hair-soft;
}

.tl-step {
  display: flex;
  align-items: flex-start;
  gap: $spacing-sm;
  min-width: 0;
}

.tl-dot {
  flex: none;
  width: 18rpx;
  height: 18rpx;
  margin-top: 6rpx;
  border: 3rpx solid $color-identity-dna-pine;
  border-radius: $border-radius-full;
  background: $color-identity-dna-card;
}

.tl-step.is-done .tl-dot {
  background: $color-identity-dna-pine;
}

.tl-body {
  display: flex;
  flex-direction: column;
  gap: 2rpx;
  min-width: 0;
}

.tl-label {
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-sm;
  font-weight: $typography-font-weight-semibold;
  line-height: 1.4;
}

.tl-note {
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-caption;
  line-height: 1.55;
  overflow-wrap: anywhere;
}

.designate-card {
  display: block;
  margin-bottom: $spacing-md;
}

.designate-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: $spacing-sm;
}

.designate-title {
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-caption;
  font-weight: $typography-font-weight-semibold;
  letter-spacing: 0.08em;
}

.designate-card :deep(.dna-button) {
  flex: none;
  min-height: 88rpx;
  padding: 0 $spacing-md;
  font-size: $typography-font-size-sm;
}

.designate-body {
  min-width: 0;
  margin-top: $spacing-xs;
}

.designate-person {
  display: flex;
  flex-direction: column;
  gap: 4rpx;
  min-width: 0;
}

.designate-name {
  min-width: 0;
  color: $color-identity-dna-pine;
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-h2;
  font-weight: $typography-font-weight-normal;
  line-height: 1.4;
  overflow-wrap: anywhere;
}

.designate-rel {
  color: $color-identity-dna-ink-card;
  font-family: $typography-font-family-base;
  font-size: $typography-font-size-sm;
  line-height: 1.5;
}

.designate-name--muted {
  color: $color-identity-dna-ink-card;
  font-family: $typography-font-family-base;
  font-size: $typography-font-size-base;
}

.designate-name--error {
  color: $color-identity-dna-terracotta-text;
  font-family: $typography-font-family-base;
  font-size: $typography-font-size-base;
}

.designate-desc {
  display: block;
  margin-top: $spacing-xs;
  color: $color-identity-dna-terracotta-text;
  font-size: $typography-font-size-caption;
  line-height: 1.5;
}

.code-card {
  display: block;
  margin-bottom: $spacing-md;
}

.code-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: $spacing-sm;
}

.code-title {
  min-width: 0;
  color: $color-identity-dna-pine;
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-h2;
  font-weight: $typography-font-weight-normal;
  line-height: 1.4;
}

.code-badge {
  flex: none;
  padding: 4rpx 18rpx;
  border-radius: $border-radius-full;
  background: $color-identity-dna-sage-pale;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-caption;
  font-weight: $typography-font-weight-semibold;
  line-height: 1.4;
}

.code-ready,
.code-action {
  display: flex;
  flex-direction: column;
  gap: $spacing-md;
}

.credential-summary {
  display: flex;
  flex-direction: column;
  gap: 4rpx;
  padding: $spacing-md;
  border-radius: $border-radius-dna-card;
  background: $color-identity-dna-card-soft;
}

.credential-label {
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-caption;
  font-weight: $typography-font-weight-semibold;
  line-height: 1.4;
}

.credential-name {
  color: $color-identity-dna-pine;
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-h2;
  font-weight: $typography-font-weight-normal;
  line-height: 1.4;
  overflow-wrap: anywhere;
}

.credential-meta {
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-sm;
  line-height: 1.5;
}

.code-action-title {
  color: $color-identity-dna-pine;
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-h2;
  font-weight: $typography-font-weight-normal;
  line-height: 1.4;
}

.code-action-copy {
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-base;
  line-height: 1.65;
}

.code-caption {
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-caption;
  line-height: 1.5;
  text-align: center;
}

.manage-row {
  display: flex;
  align-items: center;
  gap: $spacing-md;
  box-sizing: border-box;
  width: 100%;
  min-height: 104rpx;
  margin-top: $spacing-lg;
  padding: $spacing-sm $spacing-lg;
  border: 1rpx solid $color-identity-dna-hair;
  border-radius: $border-radius-dna-card;
  background: $color-identity-dna-card;
  color: $color-identity-dna-pine;
  text-align: left;
}

.manage-row::after {
  border: none;
}

.manage-icon {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 72rpx;
  height: 72rpx;
  border-radius: $border-radius-full;
  background: $color-identity-dna-bone-cool;
}

.manage-icon-image {
  width: 36rpx;
  height: 36rpx;
}

.manage-copy {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 2rpx;
  min-width: 0;
}

.manage-title {
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-medium;
  line-height: 1.4;
}

.manage-sub {
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-caption;
  line-height: 1.5;
}

.manage-count {
  flex: none;
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-caption;
  line-height: 1.5;
  text-align: right;
}

.manage-arrow {
  flex: none;
  color: $color-identity-dna-ink-card;
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-2xl;
  line-height: 1;
}

.abnormal-tag {
  flex: none;
  padding: 2rpx $spacing-sm;
  border-radius: $border-radius-full;
  background: $color-identity-dna-terracotta-soft;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-caption;
  font-weight: $typography-font-weight-medium;
  line-height: 1.5;
}

.sheet-layer {
  position: fixed;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  z-index: 100;
  display: flex;
  align-items: flex-end;
  justify-content: center;
}

.sheet-scrim {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  background: $color-identity-dna-pine;
  opacity: 0.55;
}

.sheet {
  position: relative;
  box-sizing: border-box;
  width: 100%;
  max-width: 430px;
  max-height: 82vh;
  padding: $spacing-md $spacing-xl;
  padding-bottom: calc(#{$spacing-xl} + env(safe-area-inset-bottom));
  overflow: hidden;
  border-radius: $border-radius-dna-lg $border-radius-dna-lg 0 0;
  background: $color-identity-dna-card;
}

.sheet-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: $spacing-sm;
  margin-bottom: $spacing-sm;
}

.sheet-title {
  min-width: 0;
  color: $color-identity-dna-pine;
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-h2;
  font-weight: $typography-font-weight-normal;
  line-height: 1.4;
}

.sheet-close {
  flex: none;
  width: 88rpx;
  height: 88rpx;
  padding: 0;
  border-radius: $border-radius-full;
  color: $color-identity-dna-pine;
  font-family: $typography-font-family-base;
  font-size: $typography-font-size-2xl;
  line-height: 1;
}

.sheet-list {
  height: 520rpx;
}

.person-option {
  display: flex;
  align-items: center;
  gap: $spacing-sm;
  box-sizing: border-box;
  width: 100%;
  min-height: 124rpx;
  margin: 0;
  padding: $spacing-md $spacing-lg;
  border: 1rpx solid $color-identity-dna-hair;
  border-radius: $border-radius-dna-card;
  background: $color-identity-dna-card-soft;
  color: $color-identity-dna-pine;
  line-height: 1.4;
  text-align: left;
}

.person-option::after {
  border: none;
}

.person-option + .person-option {
  margin-top: $spacing-sm;
}

.person-option.is-current {
  border-color: $color-identity-dna-sage-deep;
  background: $color-identity-dna-sage-pale;
}

.person-option-body {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 2rpx;
  min-width: 0;
}

.person-option-name {
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-base;
  line-height: 1.4;
}

.person-option-meta {
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-caption;
  line-height: 1.5;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.option-check {
  flex: none;
  width: 36rpx;
  height: 36rpx;
}

.person-processing {
  flex: none;
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-caption;
}

.loading-state {
  padding-top: 4rpx;
}

.sk {
  border-radius: $border-radius-full;
  background: $color-identity-dna-skeleton;
}

.sk-pass {
  margin-bottom: $spacing-xl;
}

.sk-top {
  display: flex;
  justify-content: space-between;
  margin-bottom: $spacing-lg;
}

.sk-chip {
  width: 120rpx;
  height: 20rpx;
}

.sk-chip--sm {
  width: 80rpx;
}

.sk-title {
  width: 300rpx;
  max-width: 100%;
  height: 56rpx;
  margin-bottom: $spacing-lg;
}

.sk-status {
  display: flex;
  align-items: center;
  gap: $spacing-lg;
  margin-bottom: $spacing-xl;
}

.sk-seal {
  flex: none;
  width: 96rpx;
  height: 96rpx;
}

.sk-lines {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: $spacing-sm;
  min-width: 0;
}

.sk-line {
  width: 100%;
  height: 20rpx;
}

.sk-line--lg {
  width: 60%;
  height: 28rpx;
}

.sk-kicker {
  width: 40%;
  height: 16rpx;
  margin-bottom: $spacing-md;
}

.sk-track {
  display: flex;
  align-items: center;
  gap: $spacing-md;
  margin-bottom: $spacing-lg;
}

.sk-dot {
  flex: none;
  width: 24rpx;
  height: 24rpx;
}

.sk-line--track {
  width: 120rpx;
  height: 4rpx;
  border-radius: 0;
}

.sk-cta {
  width: 100%;
  height: 96rpx;
}

.sk-list {
  overflow: hidden;
}

.sk-item {
  display: flex;
  align-items: center;
  gap: $spacing-md;
  min-height: 112rpx;
  padding: 0 $spacing-lg;
}

.sk-item + .sk-item {
  border-top: 1rpx solid $color-identity-dna-hair;
}

.sk-pill {
  flex: none;
  width: 88rpx;
  height: 34rpx;
}

.sk-line--name {
  width: 40%;
  height: 20rpx;
}

.sk-time {
  flex: none;
  width: 60rpx;
  height: 20rpx;
  margin-left: auto;
}
</style>
