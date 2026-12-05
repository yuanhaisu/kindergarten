<script setup>
/**
 * 接送记录（家长端 tab 页）
 *
 * 页面状态全部来自服务端：
 * - GET /parent/pickup/today       今日三态、时间轴、在园时长、可接时间
 * - GET /parent/pickup/designation 今日接走人指定
 * - GET /parent/pickup/authorized-persons?valid=1 可接送人摘要与指定面板
 * - GET /parent/pickup/records     历史流水（今天的两条不重复展示）
 *
 * 多孩家庭必须先拉 overview 落盘 current_student，再带显式 student_id 请求
 * 其余接口。反过来先打 records 会在缺 student_id 时被后端 422。
 */
import { computed, ref } from "vue"
import { onShow, onHide, onUnload, onPullDownRefresh } from "@dcloudio/uni-app"
import { ensureLogin } from "@/utils/login"
import { getCurrentStudentId, syncCurrentStudentFromOverview } from "@/utils/currentStudent"
import { syncTabBar } from "@/utils/tabbar"
import {
  designatePickupPerson,
  fetchAllAuthorizedPersons,
  fetchAuthorizedPersons,
  fetchDesignatedPerson,
  fetchPickupRecords,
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

const records = ref([])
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
const recordsError = ref("")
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

function timestampOf(value) {
  const t = new Date(value).getTime()
  return Number.isNaN(t) ? 0 : t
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

const inMeta = computed(() => {
  if (!inEntry.value) return "等待送入"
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
    return pickupDeadline.value ? `到园后核验 · ${pickupDeadline.value} 后可接` : "到园后核验"
  }
  return pickupDeadline.value ? `等待接走 · 预计 ${pickupDeadline.value}` : "等待接走"
})

// ---- 今日指定 -------------------------------------------------
const designatedState = computed(() => {
  const state = designation.value && designation.value.state
  return ["none", "active", "auth_invalid"].includes(state) ? state : ""
})
const designatedPerson = computed(() => (designatedState.value === "active" ? designation.value.person : null))
const designatedId = computed(() => (designatedPerson.value && designatedPerson.value.id) || null)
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
  () => todayState.value === "in_park" && !todayUnavailable.value && !designationUnavailable.value
)
const canShowCode = computed(
  () => todayState.value === "in_park" && codePhase.value === "ready" && !todayUnavailable.value && !designationUnavailable.value
)

// ---- 历史 -----------------------------------------------------
const historyGroups = computed(() => {
  const groups = []
  const seen = new Map()
  for (const r of records.value) {
    if (r.date === todayKey.value) continue
    const key = String(r.date || "") || "unknown"
    if (!seen.has(key)) {
      const group = {
        key,
        label: formatDateLabel(key) || "日期未知",
        weekday: weekdayOf(key),
        rows: []
      }
      seen.set(key, group)
      groups.push(group)
    }
    seen.get(key).rows.push(r)
  }
  return groups.map((group) => ({
    ...group,
    rows: group.rows
      .slice()
      .sort((a, b) => timestampOf(a.recorded_at) - timestampOf(b.recorded_at))
      .map((r) => ({
        id: r.id,
        typeLabel: r.type_label || (Number(r.type) === 2 ? "接走" : "入园"),
        isOut: Number(r.type) === 2,
        name: r.pickup_name || "",
        relation: relationLabel(r.pickup_relation) || "其他关系",
        time: formatClock(r.recorded_at),
        abnormal: Boolean(r.is_abnormal)
      }))
  }))
})

const isFirstLoading = computed(() => loading.value && !hasLoaded.value)
const showError = computed(() => Boolean(loadError.value) && !hasLoaded.value && records.value.length === 0)

// ---- 加载 -----------------------------------------------------
// 同一时刻只认最后一次 onShow 的结果，避免快速切页时旧响应回填。
let loadSeq = 0
let loadedStudentId = null

async function loadToday(sid, seq) {
  try {
    const res = await fetchPickupToday(sid, { silent: true })
    if (seq && seq !== loadSeq) return
    todayInfo.value = res?.data || null
    todayError.value = ""
  } catch (err) {
    if (seq && seq !== loadSeq) return
    console.warn("[pickup-index] today failed:", err?.message || err)
    todayError.value = "今日状态加载失败"
  } finally {
    if (!seq || seq === loadSeq) todayResolved.value = true
  }
}

async function loadDesignation(sid, seq) {
  try {
    const res = await fetchDesignatedPerson(sid, { silent: true })
    if (seq && seq !== loadSeq) return
    designation.value = res?.data || null
    designationError.value = ""
  } catch (err) {
    if (seq && seq !== loadSeq) return
    console.warn("[pickup-index] designation failed:", err?.message || err)
    designationError.value = "今日接走人加载失败"
  } finally {
    if (!seq || seq === loadSeq) designationResolved.value = true
  }
}

async function loadValidPersons(sid, seq) {
  try {
    const res = await fetchAuthorizedPersons(sid, { valid: 1, pageSize: 50 }, { silent: true })
    if (seq && seq !== loadSeq) return
    const list = res?.data?.list || []
    validPersons.value = list
    validTotal.value = Number(res?.data?.total || list.length)
    validError.value = ""
  } catch (err) {
    if (seq && seq !== loadSeq) return
    console.warn("[pickup-index] authorized persons failed:", err?.message || err)
    validError.value = "可接送人加载失败"
  } finally {
    if (!seq || seq === loadSeq) validResolved.value = true
  }
}

async function loadRecords(sid, seq) {
  try {
    const res = await fetchPickupRecords({ student_id: sid }, { silent: true })
    if (seq && seq !== loadSeq) return
    records.value = res?.data?.list || []
    recordsError.value = ""
  } catch (err) {
    if (seq && seq !== loadSeq) return
    console.warn("[pickup-index] records failed:", err?.message || err)
    recordsError.value = "历史记录加载失败"
  }
}

async function loadData() {
  const seq = ++loadSeq
  loading.value = true
  loadError.value = ""
  todayResolved.value = false
  designationResolved.value = false
  validResolved.value = false
  todayError.value = ""
  designationError.value = ""
  validError.value = ""
  recordsError.value = ""
  try {
    await ensureLogin()
    // 第一步必须是 overview：多孩家庭靠它落盘 current_student。
    const overviewRes = await fetchParentHomeOverview(getCurrentStudentId() || undefined)
    if (seq !== loadSeq) return false
    const data = overviewRes?.data
    if (!data) throw new Error("overview empty")
    syncCurrentStudentFromOverview(data)
    const sid = getCurrentStudentId()
    // 多孩且服务端也没给当前孩子时，宁可报错也不静默挑一个默认孩子。
    if (!sid) {
      if (seq === loadSeq) loadError.value = "请先在首页选择孩子"
      return false
    }
    if (loadedStudentId !== sid) {
      // 切孩子后旧分区数据不能在新孩子标签下继续可操作。
      todayInfo.value = null
      designation.value = null
      validPersons.value = []
      validTotal.value = 0
      records.value = []
    }
    loadedStudentId = sid
    const stu = data.current_student || {}
    student.value = { name: stu.name || "", class_name: stu.class_name || "" }
    const date = String(data.date || "")
    if (/^\d{4}-\d{2}-\d{2}$/.test(date)) overviewDate.value = date
    hasLoaded.value = true
    // 其余四块互不阻断：today 挂了也不影响指定卡片与历史。
    await Promise.all([
      loadToday(sid, seq),
      loadDesignation(sid, seq),
      loadValidPersons(sid, seq),
      loadRecords(sid, seq)
    ])
  } catch (err) {
    console.warn("[pickup-index] load failed:", err?.message || err)
    if (seq === loadSeq) {
      if (!hasLoaded.value) loadError.value = "接送信息加载失败"
      else uni.showToast({ title: "刷新失败，请稍后再试", icon: "none" })
    }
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
  if (loadError.value) {
    uni.showToast({ title: "仍无法加载，请稍后再试", icon: "none" })
  } else {
    uni.showToast({ title: "已重新加载", icon: "none" })
  }
}

async function refreshToday() {
  const sid = getCurrentStudentId()
  if (!sid) return
  todayResolved.value = false
  todayError.value = ""
  await loadToday(sid)
}

async function refreshDesignation() {
  const sid = getCurrentStudentId()
  if (!sid) return
  designationResolved.value = false
  designationError.value = ""
  await loadDesignation(sid)
}

// ---- 导航 -----------------------------------------------------
function goQRCode() {
  if (todayState.value === "picked_up") {
    uni.showToast({ title: "今日接送已完成", icon: "none" })
    return
  }
  if (todayState.value === "not_arrived") {
    uni.showToast({ title: "孩子还未入园，暂不能出示接送码", icon: "none" })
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
  uni.navigateTo({ url: "/pages/pickup/authorized" })
}

// 首页 overview 不提供成长记录 id。按 PRD 17 §2/§6 必须进 12-growth-detail，
// 因此先查当月 feed 找今天的记录；当天没有则停留本页并说明，不退化成成长 tab。
const growthNavigating = ref(false)
async function goGrowth() {
  if (growthNavigating.value) return
  const sid = getCurrentStudentId()
  if (!sid) {
    uni.showToast({ title: "请先选择孩子", icon: "none" })
    return
  }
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
    })
    const list = Array.isArray(res?.data?.list) ? res.data.list : []
    const record = list.find(item => String(item.date || "").slice(0, 10) === dateKey)
    if (!record) {
      // feed 按日期倒序，今天没记录说明今天确实没有；不编造 id 也不猜别天的记录。
      uni.showToast({ title: "今天还没有成长记录", icon: "none" })
      return
    }
    uni.navigateTo({ url: `/pages/growth/detail?id=${record.id}` })
  } catch (err) {
    // http.js 已弹出具体错误，这里只留日志避免双重 toast。
    console.warn("[pickup-index] growth feed failed:", err?.message || err)
  } finally {
    growthNavigating.value = false
  }
}

// ---- 指定面板 -------------------------------------------------
async function refreshSheetPersons() {
  const sid = getCurrentStudentId()
  if (!sid) return
  sheetLoading.value = true
  sheetError.value = ""
  try {
    const data = await fetchAllAuthorizedPersons(sid, { valid: 1 }, { silent: true })
    sheetPersons.value = data.list
    validPersons.value = data.list
    validTotal.value = Number(data.total || data.list.length)
    validError.value = ""
  } catch (err) {
    console.warn("[pickup-index] sheet persons failed:", err?.message || err)
    sheetError.value = "可接送人加载失败"
  } finally {
    sheetLoading.value = false
  }
}

function openDesignateSheet() {
  if (todayUnavailable.value) {
    uni.showToast({ title: "今日状态暂不可用，请稍后重试", icon: "none" })
    return
  }
  if (todayState.value === "picked_up") {
    uni.showToast({ title: "今天已接走，无需更改", icon: "none" })
    return
  }
  if (todayState.value === "not_arrived") {
    uni.showToast({ title: "孩子还未入园，请等待入园后再指定", icon: "none" })
    return
  }
  if (!getCurrentStudentId()) {
    uni.showToast({ title: "请先选择孩子", icon: "none" })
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
  sheetOpen.value = false
  uni.navigateTo({ url: "/pages/pickup/authorized-create" })
}

function handleDesignate(person) {
  if (!person || actingId.value) return
  const sid = getCurrentStudentId()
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
  if (todayState.value === "not_arrived") {
    uni.showToast({ title: "孩子还未入园，请等待入园后再指定", icon: "none" })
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
  if (person.id === designatedId.value) {
    sheetOpen.value = false
    return
  }
  const name = person.name || "该接送人"
  const changing = designatedState.value === "active"
  uni.showModal({
    title: changing ? "更换今日接走人" : "指定今日接走人",
    content: changing
      ? `换为${name}后，今日已生成的接送码会失效，需要重新获取。确定继续？`
      : `确定指定${name}为今天接走孩子的人吗？`,
    confirmText: "确定",
    success: async (res) => {
      if (!res.confirm) return
      actingId.value = person.id
      try {
        await designatePickupPerson(person.id, sid)
        sheetOpen.value = false
        uni.showToast({ title: "已指定", icon: "success" })
        await Promise.all([refreshToday(), refreshDesignation()])
        loadValidPersons(sid)
      } catch (err) {
        // requestWithAuth 已弹服务端文案，这里只补网络/未知错误的兜底。
        console.warn("[pickup-index] designate failed:", err?.message || err)
        if (!err?.code) uni.showToast({ title: "指定失败，请稍后重试", icon: "none" })
      } finally {
        actingId.value = null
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

onHide(stopClock)
onUnload(stopClock)

// 刷新粒度是整页：接口只有整页 GET，历史日期组不再单独提供刷新。
onPullDownRefresh(loadData)
</script>

<template>
  <DnaPage bottom-space="176rpx" max-width="430px">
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
      title="接送信息加载失败"
      description="网络好像不太稳定"
      :action-text="retrying ? '重试中…' : '重试'"
      @action="handleRetry"
    />

    <template v-else>
      <view class="pickup-head">
        <view class="pickup-head-copy">
          <text class="pickup-overline">{{ childLabel || `${todayDateText}${todayWeekday ? " · " + todayWeekday : ""}` }}</text>
          <text class="pickup-title">接送</text>
        </view>
        <DnaButton
          type="secondary"
          size="sm"
          :block="false"
          :disabled="!canShowCode"
          class="head-cta"
          @click="goQRCode"
        >
          接送码
        </DnaButton>
      </view>

      <DnaCard custom-class="status-card">
        <text class="card-overline">今天 · {{ todayDateText }}<text v-if="todayWeekday"> {{ todayWeekday }}</text></text>
        <view class="status-headline">
          <text class="status-title">{{ statusMain }}</text>
          <text v-if="isAbnormal" class="abnormal-tag">异常</text>
        </view>
        <text v-if="statusSubText" class="status-desc">{{ statusSubText }}</text>
        <view v-else-if="todayError" class="status-desc status-desc--error" @click="refreshToday">
          {{ todayError }} · 点击重试
        </view>
        <text v-else-if="todayUnavailable" class="status-desc status-desc--error">今日状态暂不可用，请稍后重试</text>

        <view v-if="todayInfo" class="timeline" aria-label="今日接送进度">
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

      <DnaCard v-if="todayState !== 'picked_up'" :padded="false" custom-class="designate-card">
        <view class="designate-head">
          <text class="designate-title">今天谁来接</text>
          <DnaButton v-if="designationPending" type="secondary" size="sm" :block="false" disabled>
            加载中
          </DnaButton>
          <DnaButton
            v-else-if="designationUnavailable"
            type="secondary"
            size="sm"
            :block="false"
            @click="refreshDesignation"
          >
            重试
          </DnaButton>
          <DnaButton
            v-else
            type="secondary"
            size="sm"
            :block="false"
            :disabled="!canDesignate"
            @click="openDesignateSheet"
          >
            {{ designatedState === "active" ? "更换" : designatedState === "auth_invalid" ? "重新指定" : "去指定" }}
          </DnaButton>
        </view>
        <view class="designate-body">
          <text v-if="designatedState === 'active' && designatedPerson" class="designate-name">
            {{ designatedPerson.name }}
            <text v-if="designatedRelationSuffix" class="designate-rel">{{ designatedRelationSuffix }}</text>
          </text>
          <text v-else-if="designationPending" class="designate-name designate-name--muted">加载中…</text>
          <text v-else-if="designationUnavailable" class="designate-name designate-name--error">状态暂不可用</text>
          <text v-else-if="designatedState === 'auth_invalid'" class="designate-name designate-name--error">指定已失效</text>
          <text v-else class="designate-name designate-name--muted">还没指定今天接走人</text>
        </view>
        <text v-if="designatedState === 'auth_invalid'" class="designate-desc">原接走人的授权已失效，请重新指定。</text>
      </DnaCard>

      <DnaCard custom-class="code-card">
        <template v-if="codePhase === 'used'">
          <view class="code-done">
            <text class="code-done-title">今日接送码已失效</text>
            <text class="code-done-copy">孩子今天已被接走，明天会重新生成。</text>
            <DnaButton type="ghost" size="sm" :block="false" class="growth-link" @click="goGrowth">
              看看今天的成长记录
            </DnaButton>
          </view>
        </template>

        <template v-else-if="canShowCode">
          <view class="code-head">
            <text class="code-title">今日接送码 · 到门口出示</text>
            <text class="code-badge">有效</text>
          </view>
          <view class="code-live">
            <view class="qr-frame" aria-hidden="true">
              <image class="qr-icon" src="/static/icons/dna/pine/icon-qr.svg" mode="aspectFit" />
            </view>
            <DnaButton type="secondary" size="sm" :block="false" @click="goQRCode">全屏出示</DnaButton>
            <text class="code-caption">当日有效 · 请勿转发给他人</text>
          </view>
        </template>

        <template v-else-if="todayState === 'not_arrived'">
          <view class="code-empty">
            <text class="code-empty-title">孩子还未入园</text>
            <text class="code-empty-copy">入园后才能指定接走人并出示接送码。</text>
            <DnaButton type="secondary" size="sm" :block="false" disabled>等待入园</DnaButton>
          </view>
        </template>

        <template v-else-if="todayPending">
          <view class="code-empty">
            <text class="code-empty-title">正在加载今日接送信息…</text>
            <text class="code-empty-copy">加载完成后再生成接送码</text>
            <DnaButton type="secondary" size="sm" :block="false" disabled>正在加载…</DnaButton>
          </view>
        </template>

        <template v-else-if="designationPending">
          <view class="code-empty">
            <text class="code-empty-title">正在加载今日接走人…</text>
            <text class="code-empty-copy">加载完成后再生成接送码</text>
            <DnaButton type="secondary" size="sm" :block="false" disabled>正在加载…</DnaButton>
          </view>
        </template>

        <template v-else-if="todayUnavailable">
          <view class="code-empty">
            <text class="code-empty-title">今日接送码暂不可用</text>
            <text class="code-empty-copy">先确认孩子今天的接送状态，再生成接送码。</text>
            <DnaButton v-if="todayError" type="secondary" size="sm" :block="false" @click="refreshToday">重新加载</DnaButton>
          </view>
        </template>

        <template v-else-if="designationUnavailable">
          <view class="code-empty">
            <text class="code-empty-title">今日接走人状态暂不可用</text>
            <text class="code-empty-copy">先确认今天谁来接，才能生成接送码。</text>
            <DnaButton type="secondary" size="sm" :block="false" @click="refreshDesignation">重新加载</DnaButton>
          </view>
        </template>

        <template v-else>
          <view class="code-empty">
            <text class="code-empty-title">今天的接送码还没生成</text>
            <text class="code-empty-copy">
              {{ designatedState === "auth_invalid" ? "今日接走人的授权已失效，请重新指定。" : "指定接走人后，码会立即显示在这里。" }}
            </text>
            <DnaButton type="primary" size="sm" :block="false" @click="openDesignateSheet">
              {{ designatedState === "auth_invalid" ? "去重新指定" : "去指定今日接走人" }}
            </DnaButton>
          </view>
        </template>
      </DnaCard>

      <DnaCard :padded="false" custom-class="manage-row" @click="goAuthorized">
        <view class="manage-icon">
          <image class="manage-icon-image" src="/static/icons/dna/muted/icon-clock.svg" mode="aspectFit" />
        </view>
        <view class="manage-copy">
          <text class="manage-title">接送管理</text>
          <text class="manage-sub">可接送人 · 历史记录</text>
        </view>
        <text class="manage-count">{{ validSummary }}</text>
        <text class="manage-arrow">›</text>
      </DnaCard>

      <view v-if="recordsError" class="section-error" @click="loadData">
        {{ recordsError }} · 点击重试
      </view>
      <view v-if="historyGroups.length" class="history">
        <view class="history-head">
          <text class="history-title">历史记录</text>
        </view>
        <DnaCard :padded="false" custom-class="ledger">
          <view v-for="group in historyGroups" :key="group.key" class="day">
            <view class="day-head">
              <text class="day-title">{{ group.label }}</text>
              <text v-if="group.weekday" class="day-week">{{ group.weekday }}</text>
            </view>
            <view v-for="row in group.rows" :key="row.id" class="rec-row">
              <view class="rec-type" :class="row.isOut ? 'rec-type--out' : 'rec-type--in'">
                <image
                  class="rec-type-icon"
                  :src="row.isOut ? '/static/icons/dna/pine/icon-logout.svg' : '/static/icons/dna/pine/icon-login.svg'"
                  mode="aspectFit"
                />
                <text>{{ row.typeLabel }}</text>
              </view>
              <view class="rec-main">
                <view class="rec-name-row">
                  <text class="rec-name" :class="{ 'is-missing': !row.name }">{{ row.name || "接送人未记录" }}</text>
                  <text v-if="row.abnormal" class="abnormal-tag">异常</text>
                </view>
                <text v-if="row.relation && row.relation !== row.name" class="rec-rel">{{ row.relation }}</text>
              </view>
              <text class="rec-time">{{ row.time }}</text>
            </view>
          </view>
        </DnaCard>
      </view>
    </template>

    <view v-if="sheetOpen" class="sheet-layer">
      <view class="sheet-scrim" @click="closeSheet" />
      <view class="sheet" role="dialog" aria-modal="true" aria-labelledby="pickup-sheet-title">
        <view class="sheet-head">
          <text id="pickup-sheet-title" class="sheet-title">选择今天接走的人</text>
          <DnaButton
            type="ghost"
            size="sm"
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
          <view
            v-for="person in sheetPersons"
            :key="person.id"
            class="person-option"
            :class="{ 'is-current': person.id === designatedId }"
            @click="handleDesignate(person)"
          >
            <view class="person-option-body">
              <text class="person-option-name">{{ person.name }}</text>
              <text class="person-option-meta">
                {{ relationLabel(person.relation) }} · {{ person.review_status_label || "已通过" }} · {{ person.phone || "未留手机号" }}
              </text>
            </view>
            <image v-if="person.id === designatedId" class="option-check" src="/static/icons/dna/pine/icon-check.svg" mode="aspectFit" />
            <text v-else-if="actingId === person.id" class="person-processing">处理中…</text>
          </view>
        </scroll-view>
      </view>
    </view>
  </DnaPage>
</template>

<style scoped lang="scss">
// B 17-pickup：bone 画布、pine 主色、发丝线分层；卡片不用阴影。
:deep(.dna-button)::after {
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
  font-size: $typography-font-size-xs2;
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

.head-cta {
  flex: none;
  height: 64rpx;
  padding: 0 $spacing-lg;
  border-radius: $border-radius-full;
  font-size: $typography-font-size-sm;
}

.status-card {
  margin-bottom: $spacing-md;
}

.card-overline {
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-xs2;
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
  font-size: $typography-font-size-display3;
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
  font-size: $typography-font-size-xs2;
  line-height: 1.55;
  overflow-wrap: anywhere;
}

.designate-card {
  margin-bottom: $spacing-md;
  padding: $spacing-sm $spacing-lg;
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
  min-height: 56rpx;
  padding: 0 $spacing-md;
  font-size: $typography-font-size-sm;
}

.designate-body {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: $spacing-sm;
  min-width: 0;
  margin-top: $spacing-xs;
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
  margin-left: $spacing-sm;
  color: $color-identity-dna-ink-card;
  font-family: $typography-font-family-base;
  font-size: $typography-font-size-sm;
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
  font-size: $typography-font-size-xs2;
  line-height: 1.5;
}

.code-card {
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
  color: $color-identity-dna-sage-deep;
  font-size: $typography-font-size-caption;
  font-weight: $typography-font-weight-semibold;
  line-height: 1.4;
}

.code-live {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: $spacing-sm;
  margin-top: $spacing-md;
}

.qr-frame {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 280rpx;
  height: 280rpx;
  border: 1rpx solid $color-identity-dna-hair;
  border-radius: $border-radius-dna-card;
  background: $color-identity-dna-card-soft;
}

.qr-icon {
  width: 176rpx;
  height: 176rpx;
}

.code-live :deep(.dna-button) {
  width: auto;
  min-width: 200rpx;
  border-radius: $border-radius-full;
}

.code-caption {
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-caption;
  line-height: 1.5;
  text-align: center;
}

.code-done,
.code-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: $spacing-sm;
  padding: $spacing-sm 0;
  text-align: center;
}

.code-done-title,
.code-empty-title {
  color: $color-identity-dna-pine;
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-h2;
  font-weight: $typography-font-weight-normal;
  line-height: 1.4;
}

.code-done-copy,
.code-empty-copy {
  max-width: 520rpx;
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-sm;
  line-height: 1.65;
}

.code-empty :deep(.dna-button),
.code-done :deep(.dna-button) {
  width: auto;
  min-width: 200rpx;
  border-radius: $border-radius-full;
}

.growth-link {
  min-height: 64rpx;
  padding: 0 $spacing-md;
  text-decoration: underline;
  text-underline-offset: 8rpx;
}

.manage-row {
  display: flex;
  align-items: center;
  gap: $spacing-md;
  margin-top: $spacing-lg;
  padding: $spacing-sm $spacing-lg;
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
  font-size: $typography-font-size-xs2;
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
  color: $color-identity-dna-ink-soft;
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-2xl;
  line-height: 1;
}

.history {
  margin-top: $spacing-xl;
}

.history-head {
  padding: 0 4rpx $spacing-sm;
}

.history-title {
  color: $color-identity-dna-pine;
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-h2;
  font-weight: $typography-font-weight-normal;
  line-height: 1.4;
}

.ledger {
  overflow: hidden;
}

.day + .day {
  border-top: 1rpx solid $color-identity-dna-hair;
}

.day-head {
  display: flex;
  align-items: center;
  gap: $spacing-sm;
  min-height: 88rpx;
  padding: $spacing-xs $spacing-lg;
}

.day-title {
  color: $color-identity-dna-pine;
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-md;
  font-weight: $typography-font-weight-normal;
  line-height: 1.35;
}

.day-week {
  padding: 4rpx $spacing-sm;
  border-radius: $border-radius-full;
  background: $color-identity-dna-card-soft;
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-xs2;
  line-height: 1.5;
}

.rec-row {
  display: flex;
  align-items: center;
  gap: $spacing-md;
  min-height: 116rpx;
  padding: $spacing-sm $spacing-lg;
  border-top: 1rpx solid $color-identity-dna-hair;
}

.rec-type {
  display: flex;
  align-items: center;
  flex: none;
  gap: 6rpx;
  padding: 6rpx $spacing-md;
  border-radius: $border-radius-full;
  background: $color-identity-dna-sage-pale;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-xs2;
  font-weight: $typography-font-weight-medium;
  line-height: 1.2;
}

.rec-type--out {
  background: $color-identity-dna-marigold-soft;
}

.rec-type-icon {
  width: 28rpx;
  height: 28rpx;
}

.rec-main {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 2rpx;
  min-width: 0;
}

.rec-name-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: $spacing-sm;
  min-width: 0;
}

.rec-name {
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-sm2;
  font-weight: $typography-font-weight-medium;
  line-height: 1.35;
  overflow-wrap: anywhere;
}

.rec-name.is-missing {
  color: $color-identity-dna-terracotta-text;
  font-weight: $typography-font-weight-semibold;
}

.rec-rel {
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-xs2;
  line-height: 1.5;
}

.abnormal-tag {
  flex: none;
  padding: 2rpx $spacing-sm;
  border-radius: $border-radius-full;
  background: $color-identity-dna-terracotta-soft;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-xs2;
  font-weight: $typography-font-weight-medium;
  line-height: 1.5;
}

.rec-time {
  flex: none;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-sm;
  font-weight: $typography-font-weight-medium;
  line-height: 1.35;
}

.section-error {
  margin-top: $spacing-lg;
  padding: $spacing-md $spacing-lg;
  border: 1rpx solid $color-identity-dna-hair;
  border-radius: $border-radius-dna-card;
  color: $color-identity-dna-terracotta-text;
  font-size: $typography-font-size-sm;
  line-height: 1.5;
  text-align: center;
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
  width: 64rpx;
  height: 64rpx;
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
  width: 100%;
  min-height: 124rpx;
  padding: $spacing-md $spacing-lg;
  border: 1rpx solid $color-identity-dna-hair;
  border-radius: $border-radius-dna-card;
  background: $color-identity-dna-card-soft;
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
