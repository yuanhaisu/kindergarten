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
import { formatDurationMinutes, pickupCodePhase, pickupStateLabel, pickupStateTone } from "@/utils/pickup.mjs"
import PageShell from "@/components/PageShell.vue"

// DNA 图标按色调导出（WXML 的 image 不能继承 currentColor）：
// pine 用于浅底，muted 用于次级，bone 只用于 pine 实底上的图标。
function iconSrc(name, tone = "pine") {
  return `/static/icons/dna/${tone}/icon-${name}.svg`
}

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
const avatarErrors = ref({})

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

// 三个短键只服务既有 DNA 样式（seal / rail），不再推导业务状态。
const dayState = computed(() => ({ not_arrived: "pre", in_park: "in", picked_up: "picked" }[todayState.value] || "pre"))
const statusMain = computed(() => {
  if (todayError.value && !todayInfo.value) return "状态暂不可用"
  if (!todayInfo.value) return todayResolved.value ? "状态暂不可用" : "加载中…"
  return (todayInfo.value.state_label) || pickupStateLabel(todayState.value)
})
const sealIcon = computed(() => (dayState.value === "picked" ? "check" : dayState.value === "in" ? "sprout" : "clock"))
const sealTone = computed(() => (pickupStateTone(todayState.value) === "muted" ? "muted" : "pine"))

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
      ? `${formatClock(inEntry.value.recorded_at)} 由 ${inEntry.value.pickup_name || "家长"} 送入`
      : "已入园"
    return pickupDeadline.value ? `${meta}，${pickupDeadline.value} 后可接` : meta
  }
  if (todayState.value === "picked_up") {
    const meta = outEntry.value
      ? `${formatClock(outEntry.value.recorded_at)} 由 ${outEntry.value.pickup_name || "家长"} 接走`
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
  return ["none", "active", "auth_invalid"].includes(state) ? state : "none"
})
const designatedPerson = computed(() => (designatedState.value === "active" ? designation.value.person : null))
const designatedId = computed(() => (designatedPerson.value && designatedPerson.value.id) || null)
const designatedRelation = computed(() => {
  const person = designatedPerson.value
  return person ? relationLabel(person.relation, "") : ""
})

const codePhase = computed(() =>
  pickupCodePhase({ todayState: todayState.value, designationState: designatedState.value })
)

// ---- 可接送人摘要 ---------------------------------------------
const validPreview = computed(() => validPersons.value.slice(0, 3))
const validSummary = computed(() => {
  if (!validResolved.value) return "正在加载…"
  if (validError.value && validPersons.value.length === 0) return "可接送人加载失败"
  if (validTotal.value <= 0) return "还没有可接送人"
  return `共 ${validTotal.value} 位可接送人`
})
// 指定状态未知时，指定入口必须禁用：点选后无法判断是否在覆盖旧指定，
// 也就不会提示「旧码失效」，确认即作废已出示的接送码。
const designationPending = computed(() => !designationResolved.value)
const todayPending = computed(() => !todayResolved.value)

function initialOf(name) {
  return String(name || "").trim().slice(0, 1) || "亲"
}

function markAvatarError(id) {
  avatarErrors.value = { ...avatarErrors.value, [id]: true }
}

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
  try {
    await ensureLogin()
    // 第一步必须是 overview：多孩家庭靠它落盘 current_student。
    const overviewRes = await fetchParentHomeOverview(getCurrentStudentId() || undefined)
    if (seq !== loadSeq) return false
    const data = overviewRes?.data
    if (!data) throw new Error("overview empty")
    syncCurrentStudentFromOverview(data)
    const sid = getCurrentStudentId()
    // 多孩且服务端也没给当前孩子时，宁可报错也不静默挑一个默认孩子
    if (!sid) {
      if (seq === loadSeq) loadError.value = "请先在首页选择孩子"
      return false
    }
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
  todayError.value = ""
  await loadToday(sid)
}

async function refreshDesignation() {
  const sid = getCurrentStudentId()
  if (!sid) return
  designationError.value = ""
  await loadDesignation(sid)
}

// ---- 导航 -----------------------------------------------------
function goQRCode() {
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
  if (todayState.value === "picked_up") {
    uni.showToast({ title: "今天已接走，无需更改", icon: "none" })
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
  if (designationPending.value) {
    uni.showToast({ title: "正在加载今日接走人，请稍候", icon: "none" })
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
  <PageShell background="#ece6d7" bottom-space="140rpx" max-width="430px">
    <!-- ===== 加载：凭证卡骨架 + 3 行列表骨架 ===== -->
    <view v-if="isFirstLoading" class="loading-state">
      <view class="sk-pass">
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
      </view>
      <view class="sk-list">
        <view v-for="i in 3" :key="i" class="sk-item">
          <view class="sk sk-pill" />
          <view class="sk sk-line sk-line--name" />
          <view class="sk sk-time" />
        </view>
      </view>
    </view>

    <!-- ===== 错误：先于正常态判定，避免把加载失败误读成「没有记录」 ===== -->
    <view v-else-if="showError" class="error-state">
      <view class="error-art">
        <image class="error-illustration" src="/static/illustrations/pickup-error.svg" mode="aspectFit" />
      </view>
      <text class="error-title">接送信息加载失败</text>
      <text class="error-desc">网络好像不太稳定</text>
      <button class="retry-btn" :disabled="retrying" @click="handleRetry">
        {{ retrying ? "重试中…" : "重试" }}
      </button>
    </view>

    <!-- ===== 正常 ===== -->
    <template v-else>
      <!-- 大标题与日期：DNA 里标题承担层级，不再放进卡片 -->
      <view class="pickup-head">
        <view class="pickup-head-copy">
          <text class="pickup-overline">{{ childLabel || `${todayDateText}${todayWeekday ? " · " + todayWeekday : ""}` }}</text>
          <text class="pickup-title">接送</text>
        </view>
        <button class="head-cta" @click="goQRCode">接送码</button>
      </view>

      <!-- 今日接送凭证：状态、时间轴、码入口都在卡内 -->
      <view class="pass">
        <view class="pass-head">
          <view class="pass-copy">
            <text class="pass-eyebrow">今天 · {{ todayDateText }}<text v-if="todayWeekday"> {{ todayWeekday }}</text></text>
            <view class="pass-state-row">
              <text class="pass-state">{{ statusMain }}</text>
              <text v-if="isAbnormal" class="abnormal-tag">异常</text>
            </view>
            <text v-if="statusSubText" class="pass-sub">{{ statusSubText }}</text>
            <view v-else-if="todayError" class="pass-sub pass-sub--error" @click="refreshToday">
              {{ todayError }} · 点击重试
            </view>
          </view>
          <view class="seal" :class="'seal--' + dayState">
            <image class="seal-glyph" :src="iconSrc(sealIcon, sealTone)" mode="aspectFit" />
          </view>
        </view>

        <view v-if="todayInfo" class="pass-rail" aria-label="今日接送进度">
          <view class="rail-step rail-step--in" :class="{ 'is-done': Boolean(inEntry) }">
            <view class="rail-dot">
              <image
                class="rail-glyph"
                :src="iconSrc(inEntry ? 'check' : 'clock', inEntry ? 'bone' : 'muted')"
                mode="aspectFit"
              />
            </view>
            <view class="rail-copy">
              <text class="rail-label">送入</text>
              <text class="rail-meta">{{ inMeta }}</text>
            </view>
          </view>
          <view class="rail-line" :class="{ 'is-done': Boolean(outEntry) }" />
          <view class="rail-step rail-step--out" :class="{ 'is-done': Boolean(outEntry) }">
            <view class="rail-dot">
              <image
                class="rail-glyph"
                :src="iconSrc(outEntry ? 'check' : 'clock', outEntry ? 'bone' : 'muted')"
                mode="aspectFit"
              />
            </view>
            <view class="rail-copy">
              <text class="rail-label">接走</text>
              <text class="rail-meta">{{ outMeta }}</text>
            </view>
          </view>
        </view>

        <view class="pass-foot">
          <!-- 已接走是终态：再出示二维码会与「今日接送已完成」自相矛盾 -->
          <template v-if="codePhase === 'used'">
            <view class="done-note">
              <image class="done-icon" src="/static/icons/dna/pine/icon-check.svg" mode="aspectFit" />
              <text>今日接送已完成 · 接送码已失效</text>
            </view>
            <button class="growth-link" @click="goGrowth">看看今天的成长记录</button>
          </template>

          <!-- 指定有效：正常出示 -->
          <template v-else-if="codePhase === 'ready'">
            <button class="qr-cta" :disabled="loading" @click="goQRCode">
              <image class="qr-cta-icon" src="/static/icons/dna/bone/icon-qr.svg" mode="aspectFit" />
              <text>出示接送二维码</text>
            </button>
            <view class="pass-note">
              <text>当日有效</text>
              <text>请勿转发给他人</text>
            </view>
          </template>

          <!-- 指定数据拿不到：不要让用户以为「没指定」 -->
          <template v-else-if="designationError">
            <view class="code-empty">
              <text class="code-empty-title">今日接走人加载失败</text>
              <text class="code-empty-desc">先确认今天谁来接，才能生成接送码</text>
            </view>
            <button class="qr-cta" @click="refreshDesignation">重新加载</button>
          </template>

          <!-- 分区数据未返回：渲染加载态，不能提前给出「去指定」 -->
          <template v-else-if="designationPending || todayPending">
            <view class="code-empty">
              <text class="code-empty-title">正在加载今日接送信息…</text>
              <text class="code-empty-desc">加载完成后再指定接走人</text>
            </view>
            <button class="qr-cta" disabled>正在加载…</button>
          </template>

          <!-- 未指定 / 授权失效：不展示二维码，先解决指定 -->
          <template v-else>
            <view class="code-empty">
              <text class="code-empty-title">今天的接送码还没生成</text>
              <text class="code-empty-desc">
                {{ designatedState === "auth_invalid" ? "今日接走人的授权已失效，请重新指定。" : "指定接走人后，码会立即显示在这里。" }}
              </text>
            </view>
            <button class="qr-cta" @click="openDesignateSheet">
              {{ designatedState === "auth_invalid" ? "去重新指定" : "去指定今日接走人" }}
            </button>
          </template>
        </view>
      </view>

      <!-- 今天谁来接 -->
      <view v-if="todayState !== 'picked_up'" class="designate">
        <view class="designate-head">
          <view class="designate-copy">
            <text class="designate-kicker">今天谁来接</text>
            <text v-if="designatedState === 'active' && designatedPerson" class="designate-name">
              {{ designatedPerson.name }}
              <text v-if="designatedRelation" class="designate-rel">{{ designatedRelation }}</text>
            </text>
            <text v-else-if="designationPending" class="designate-name designate-name--muted">加载中…</text>
            <text v-else-if="designationError" class="designate-name designate-name--error">加载失败</text>
            <text v-else-if="designatedState === 'auth_invalid'" class="designate-name designate-name--error">
              指定已失效
            </text>
            <text v-else class="designate-name designate-name--muted">还没指定</text>
            <text v-if="designatedState === 'auth_invalid'" class="designate-desc">原接走人的授权已失效，请重新指定。</text>
          </view>
          <view class="designate-side">
            <view
              v-if="designatedState === 'active' && designatedPerson"
              class="designate-avatar"
            >
              <image
                v-if="designatedPerson.avatar && !avatarErrors[designatedPerson.id]"
                class="designate-avatar-img"
                :src="designatedPerson.avatar"
                mode="aspectFill"
                @error="markAvatarError(designatedPerson.id)"
              />
              <text v-else class="designate-avatar-text">{{ initialOf(designatedPerson.name) }}</text>
            </view>
            <button v-if="designationPending" class="designate-btn" disabled>加载中</button>
            <button v-else-if="designationError" class="designate-btn" @click="refreshDesignation">重试</button>
            <button v-else-if="designatedState === 'active'" class="designate-btn" @click="openDesignateSheet">更换</button>
            <button v-else class="designate-btn" @click="openDesignateSheet">
              {{ designatedState === "auth_invalid" ? "重新指定" : "去指定" }}
            </button>
          </view>
        </view>
      </view>

      <!-- 接送管理入口：可接送人摘要 + 完整名单 -->
      <view class="manage" @click="goAuthorized">
        <view class="manage-main">
          <text class="manage-title">接送管理</text>
          <view class="manage-sub">
            <view v-if="validPreview.length" class="avatar-stack">
              <view v-for="person in validPreview" :key="person.id" class="mini-avatar">
                <image
                  v-if="person.avatar && !avatarErrors[person.id]"
                  class="mini-avatar-img"
                  :src="person.avatar"
                  mode="aspectFill"
                  @error="markAvatarError(person.id)"
                />
                <text v-else class="mini-avatar-text">{{ initialOf(person.name) }}</text>
              </view>
            </view>
            <text class="manage-meta">{{ validSummary }}</text>
          </view>
        </view>
        <text class="manage-arrow">›</text>
      </view>

      <!-- 历史：按日期分组，今天的两条不在这里重复出现 -->
      <view v-if="recordsError" class="section-error" @click="loadData">
        <text>{{ recordsError }} · 点击重试</text>
      </view>
      <view v-if="historyGroups.length" class="history">
        <view class="history-head">
          <text class="history-title">历史记录</text>
        </view>
        <view class="ledger">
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
              <view class="rec-end">
                <text class="rec-time">{{ row.time }}</text>
              </view>
            </view>
          </view>
        </view>
      </view>
    </template>

    <!-- ===== 指定面板 ===== -->
    <view v-if="sheetOpen" class="sheet-mask" @click="closeSheet">
      <view class="sheet" @click.stop>
        <view class="sheet-grip" />
        <view class="sheet-head">
          <text class="sheet-title">选择今天接走的人</text>
          <text class="sheet-sub">仅展示已通过审核、未过期的授权人</text>
        </view>

        <view v-if="sheetLoading" class="sheet-state">
          <text class="sheet-state-text">加载中…</text>
        </view>
        <view v-else-if="sheetError" class="sheet-state">
          <text class="sheet-state-text">{{ sheetError }}</text>
          <button class="sheet-action" @click="refreshSheetPersons">重试</button>
        </view>
        <view v-else-if="sheetPersons.length === 0" class="sheet-state">
          <text class="sheet-state-text">还没有可接送的授权人</text>
          <button class="sheet-action" @click="goAddAuthorized">添加授权人</button>
        </view>
        <scroll-view v-else scroll-y class="sheet-list">
          <view
            v-for="person in sheetPersons"
            :key="person.id"
            class="sheet-option"
            :class="{ 'is-current': person.id === designatedId }"
            @click="handleDesignate(person)"
          >
            <view class="sheet-avatar">
              <image
                v-if="person.avatar && !avatarErrors[person.id]"
                class="sheet-avatar-img"
                :src="person.avatar"
                mode="aspectFill"
                @error="markAvatarError(person.id)"
              />
              <text v-else class="sheet-avatar-text">{{ initialOf(person.name) }}</text>
            </view>
            <view class="sheet-option-main">
              <text class="sheet-option-name">{{ person.name }}</text>
              <text class="sheet-option-meta">{{ relationLabel(person.relation) }} · {{ person.phone || "未留手机号" }}</text>
            </view>
            <text v-if="person.id === designatedId" class="sheet-current">今日</text>
            <text v-else-if="actingId === person.id" class="sheet-current">处理中…</text>
          </view>
        </scroll-view>

        <button class="sheet-close" :disabled="Boolean(actingId)" @click="closeSheet">取消</button>
      </view>
    </view>
  </PageShell>
</template>

<style scoped lang="scss">
// ============================================================
// 接送记录 · Kinderly DNA 迁移验证
// 暖纸底 + 深松绿；白面靠 1rpx 发丝线分层，不用阴影。
// 数值按 750rpx 设计基准（1px = 2rpx），字体只用系统可用族。
// ============================================================

// DNA 调色板由 $color-identity-dna-* 提供（shared-design-tokens/tokens.json）。
$dna-hair: rgba(23, 50, 32, 0.1);
$dna-hair-strong: rgba(23, 50, 32, 0.22);
// 拉丁/数字走 Instrument Serif，中文自动回落 Noto Serif SC；两者都在 App.vue 里自托管加载。
$dna-serif: "Instrument Serif", "Noto Serif SC", "Songti SC", "STSong", serif;
$dna-sans: -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif;

// ---- 页头 ----------------------------------------------------
.pickup-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: $spacing-lg;
  margin: $spacing-xs 0 28rpx;
}

.pickup-head-copy {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.pickup-overline {
  color: $color-identity-dna-ink-soft;
  font-family: $dna-sans;
  font-size: $typography-font-size-xs2;
  font-weight: 600;
  letter-spacing: 0.14em;
  line-height: 1.4;
}

.pickup-title {
  margin-top: 8rpx;
  color: $color-identity-dna-pine;
  font-family: $dna-serif;
  font-size: 60rpx;
  font-weight: 400;
  letter-spacing: 0;
  line-height: 1.35;
}

.head-cta {
  flex: none;
  height: 64rpx;
  padding: 0 24rpx;
  margin: 0;
  border: 1rpx solid $dna-hair-strong;
  border-radius: 999rpx;
  background: $color-identity-dna-card;
  color: $color-identity-dna-pine;
  font-family: $dna-sans;
  font-size: $typography-font-size-sm;
  font-weight: 500;
  line-height: 62rpx;
}

.head-cta::after {
  border: none;
}

// ---- 凭证卡 --------------------------------------------------
.pass {
  margin-bottom: 24rpx;
  overflow: hidden;
  border: 1rpx solid $dna-hair;
  border-radius: 40rpx;
  background: $color-identity-dna-card;
}

.pass-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: $spacing-lg;
  padding: $spacing-xl $spacing-xl 0;
}

.pass-copy {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.pass-eyebrow {
  color: $color-identity-dna-ink-soft;
  font-family: $dna-sans;
  font-size: $typography-font-size-xs2;
  font-weight: 600;
  letter-spacing: 0.12em;
  line-height: 1.4;
}

.pass-state-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: $spacing-sm;
  margin-top: 10rpx;
}

.pass-state {
  color: $color-identity-dna-pine;
  font-family: $dna-serif;
  font-size: 60rpx;
  font-weight: 400;
  letter-spacing: 0;
  line-height: 1.35;
}

.pass-sub {
  margin-top: 8rpx;
  color: $color-identity-dna-ink-soft;
  font-family: $dna-sans;
  font-size: $typography-font-size-sm;
  line-height: 1.5;
}

.pass-sub--error {
  color: $color-identity-dna-terracotta;
}

.seal {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 96rpx;
  height: 96rpx;
  border-radius: 999rpx;
  background: $color-identity-dna-sage-soft;
  color: $color-identity-dna-sage-deep;
}

.seal--pre {
  background: $color-identity-dna-bone;
  color: $color-identity-dna-ink-soft;
}

.seal--picked {
  background: $color-identity-dna-marigold-soft;
  color: $color-identity-dna-pine;
}

.seal-glyph {
  width: 40rpx;
  height: 40rpx;
}

// ---- 进度轨 --------------------------------------------------
.pass-rail {
  display: flex;
  align-items: flex-start;
  gap: $spacing-sm;
  padding: $spacing-xl $spacing-xl $spacing-xs;
}

.rail-step {
  display: flex;
  align-items: flex-start;
  flex: 1 1 0;
  gap: 14rpx;
  min-width: 0;
}

.rail-dot {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 44rpx;
  height: 44rpx;
  margin-top: 0;
  border-radius: 999rpx;
  border: 2rpx solid $dna-hair-strong;
  background: $color-identity-dna-card;
  color: $color-identity-dna-card;
}

.rail-step.is-done .rail-dot {
  border-color: $color-identity-dna-sage-deep;
  background: $color-identity-dna-sage-deep;
}

.rail-glyph {
  width: 28rpx;
  height: 28rpx;
}

.rail-line {
  flex: 0 0 48rpx;
  height: 0;
  margin-top: 21rpx;
  border-top: 2rpx dashed $dna-hair-strong;
}

.rail-line.is-done {
  border-top-style: solid;
  border-top-color: $color-identity-dna-sage-deep;
}

.rail-copy {
  display: flex;
  flex-direction: column;
  gap: 4rpx;
  min-width: 0;
}

.rail-label {
  color: $color-identity-dna-pine;
  font-family: $dna-sans;
  font-size: $typography-font-size-xs;
  font-weight: 600;
  line-height: 1.4;
}

.rail-meta {
  color: $color-identity-dna-ink-soft;
  font-family: $dna-sans;
  font-size: $typography-font-size-xs;
  line-height: 1.4;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

// ---- 卡底操作 ------------------------------------------------
.pass-foot {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: $spacing-sm;
  margin-top: 24rpx;
  padding: $spacing-lg $spacing-xl $spacing-xl;
  border-top: 1rpx solid $dna-hair;
}

.qr-cta {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: $spacing-sm;
  width: 100%;
  height: 96rpx;
  padding: 0 28rpx;
  margin: 0;
  border: none;
  border-radius: 999rpx;
  background: $color-identity-dna-pine;
  color: $color-identity-dna-bone;
  font-family: $dna-sans;
  font-size: 29rpx;
  font-weight: 500;
  line-height: 1.3;
}

.qr-cta::after {
  border: none;
}

.qr-cta[disabled] {
  opacity: 0.45;
}

.qr-cta-icon {
  width: 34rpx;
  height: 34rpx;
}

.pass-note {
  display: flex;
  justify-content: center;
  gap: $spacing-sm;
  color: $color-identity-dna-ink-soft;
  font-family: $dna-sans;
  font-size: $typography-font-size-xs2;
  line-height: 1.5;
}

.done-note {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: $spacing-sm;
  min-height: 96rpx;
  border-radius: 999rpx;
  background: rgba(141, 163, 134, 0.18);
  color: $color-identity-dna-pine;
  font-family: $dna-sans;
  font-size: $typography-font-size-sm;
  font-weight: 500;
  line-height: 1.4;
  text-align: center;
}

.done-icon {
  width: 30rpx;
  height: 30rpx;
}

.growth-link {
  height: 72rpx;
  padding: 0 24rpx;
  margin: 0;
  border: none;
  background: transparent;
  color: $color-identity-dna-ink-soft;
  font-family: $dna-sans;
  font-size: $typography-font-size-sm;
  line-height: 72rpx;
  text-align: center;
  text-decoration: underline;
  text-underline-offset: 6rpx;
}

.growth-link::after {
  border: none;
}

.code-empty {
  display: flex;
  flex-direction: column;
  gap: 6rpx;
  padding: 20rpx 24rpx;
  border-radius: $border-radius-xl;
  background: $color-identity-dna-card-soft;
}

.code-empty-title {
  color: $color-identity-dna-pine;
  font-family: $dna-sans;
  font-size: $typography-font-size-sm2;
  font-weight: 600;
  line-height: 1.4;
}

.code-empty-desc {
  color: $color-identity-dna-ink-soft;
  font-family: $dna-sans;
  font-size: $typography-font-size-xs;
  line-height: 1.5;
}

// ---- 今天谁来接 ----------------------------------------------
.designate {
  margin-bottom: 24rpx;
  padding: $spacing-lg $spacing-xl;
  border: 1rpx solid $dna-hair;
  border-radius: 32rpx;
  background: $color-identity-dna-card;
}

.designate-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: $spacing-lg;
}

.designate-copy {
  display: flex;
  flex-direction: column;
  gap: 6rpx;
  min-width: 0;
}

.designate-kicker {
  color: $color-identity-dna-ink-soft;
  font-family: $dna-sans;
  font-size: $typography-font-size-xs2;
  font-weight: 600;
  letter-spacing: 0.1em;
  line-height: 1.4;
}

.designate-name {
  color: $color-identity-dna-pine;
  font-family: $dna-serif;
  font-size: $typography-font-size-xl;
  font-weight: 400;
  line-height: 1.35;
}

.designate-name--muted {
  color: $color-identity-dna-ink-mid;
  font-size: $typography-font-size-md;
}

.designate-name--error {
  color: $color-identity-dna-terracotta;
  font-size: $typography-font-size-md;
}

.designate-rel {
  margin-left: 8rpx;
  color: $color-identity-dna-ink-soft;
  font-family: $dna-sans;
  font-size: $typography-font-size-xs;
}

.designate-desc {
  color: $color-identity-dna-terracotta;
  font-family: $dna-sans;
  font-size: $typography-font-size-xs;
  line-height: 1.5;
}

.designate-side {
  display: flex;
  align-items: center;
  flex: none;
  gap: $spacing-sm;
}

.designate-avatar {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 72rpx;
  height: 72rpx;
  overflow: hidden;
  border-radius: 999rpx;
  background: $color-identity-dna-sage-soft;
}

.designate-avatar-img {
  width: 100%;
  height: 100%;
}

.designate-avatar-text {
  color: $color-identity-dna-pine;
  font-family: $dna-serif;
  font-size: $typography-font-size-md;
}

.designate-btn {
  height: 60rpx;
  padding: 0 20rpx;
  margin: 0;
  border: 1rpx solid $dna-hair-strong;
  border-radius: 999rpx;
  background: transparent;
  color: $color-identity-dna-pine;
  font-family: $dna-sans;
  font-size: $typography-font-size-xs;
  line-height: 58rpx;
}

.designate-btn::after {
  border: none;
}

.designate-btn[disabled] {
  opacity: 0.45;
}

// ---- 接送管理 ------------------------------------------------
.manage {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: $spacing-lg;
  margin-bottom: 24rpx;
  padding: $spacing-lg $spacing-xl;
  border: 1rpx solid $dna-hair;
  border-radius: 32rpx;
  background: $color-identity-dna-card;
}

.manage-main {
  display: flex;
  flex-direction: column;
  gap: 10rpx;
  min-width: 0;
}

.manage-title {
  color: $color-identity-dna-pine;
  font-family: $dna-serif;
  font-size: $typography-font-size-xl;
  font-weight: 400;
  line-height: 1.35;
}

.manage-sub {
  display: flex;
  align-items: center;
  gap: 14rpx;
  min-width: 0;
}

.avatar-stack {
  display: flex;
  align-items: center;
}

.mini-avatar {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 40rpx;
  height: 40rpx;
  overflow: hidden;
  border: 2rpx solid $color-identity-dna-card;
  border-radius: 999rpx;
  background: $color-identity-dna-sage-soft;
}

.mini-avatar + .mini-avatar {
  margin-left: -12rpx;
}

.mini-avatar-img {
  width: 100%;
  height: 100%;
}

.mini-avatar-text {
  color: $color-identity-dna-pine;
  font-family: $dna-sans;
  font-size: $typography-font-size-xs2;
}

.manage-meta {
  color: $color-identity-dna-ink-soft;
  font-family: $dna-sans;
  font-size: $typography-font-size-xs;
  line-height: 1.5;
}

.manage-arrow {
  color: $color-identity-dna-ink-soft;
  font-family: $dna-serif;
  font-size: $typography-font-size-3xl;
  line-height: 1;
}

// ---- 历史 ----------------------------------------------------
.history {
  margin-top: 8rpx;
}

.history-head {
  padding: 0 4rpx 16rpx;
}

.history-title {
  color: $color-identity-dna-pine;
  font-family: $dna-serif;
  font-size: $typography-font-size-2xl;
  font-weight: 400;
  letter-spacing: 0;
  line-height: 1.35;
}

.ledger {
  overflow: hidden;
  border: 1rpx solid $dna-hair;
  border-radius: 40rpx;
  background: $color-identity-dna-card;
}

.day + .day {
  border-top: 1rpx solid $dna-hair;
}

.day-head {
  display: flex;
  align-items: center;
  gap: 14rpx;
  min-height: 88rpx;
  padding: $spacing-xs $spacing-xl;
}

.day-title {
  color: $color-identity-dna-pine;
  font-family: $dna-serif;
  font-size: $typography-font-size-md;
  font-weight: 400;
  line-height: 1.35;
}

.day-week {
  padding: 4rpx 14rpx;
  border-radius: 999rpx;
  background: $color-identity-dna-card-soft;
  color: $color-identity-dna-ink-soft;
  font-family: $dna-sans;
  font-size: $typography-font-size-xs2;
  line-height: 1.5;
}

.rec-row {
  display: flex;
  align-items: center;
  gap: 20rpx;
  min-height: 116rpx;
  padding: 18rpx 32rpx;
  border-top: 1rpx solid $dna-hair;
}

.rec-type {
  display: inline-flex;
  align-items: center;
  flex: none;
  gap: 6rpx;
  padding: 6rpx 16rpx;
  border-radius: 999rpx;
  background: $color-identity-dna-sage-soft;
  color: $color-identity-dna-pine;
  font-family: $dna-sans;
  font-size: $typography-font-size-xs2;
  font-weight: 500;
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
  font-family: $dna-sans;
  font-size: $typography-font-size-sm2;
  font-weight: 500;
  line-height: 1.35;
  overflow-wrap: anywhere;
}

.rec-name.is-missing {
  color: $color-identity-dna-terracotta;
  font-weight: 600;
}

.rec-rel {
  color: $color-identity-dna-ink-soft;
  font-family: $dna-sans;
  font-size: $typography-font-size-xs2;
  line-height: 1.5;
}

.abnormal-tag {
  flex: none;
  padding: 2rpx 12rpx;
  border-radius: 999rpx;
  background: $color-identity-dna-terracotta-soft;
  color: $color-identity-dna-pine;
  font-family: $dna-sans;
  font-size: $typography-font-size-xs2;
  font-weight: 500;
  line-height: 1.5;
}

.rec-end {
  display: flex;
  align-items: center;
  flex: none;
}

.rec-time {
  color: $color-identity-dna-ink-mid;
  font-family: $dna-sans;
  font-size: $typography-font-size-sm;
  font-weight: 500;
  line-height: 1.35;
}

.section-error {
  margin-bottom: 20rpx;
  padding: 20rpx 24rpx;
  border: 1rpx solid $dna-hair;
  border-radius: $border-radius-xl;
  color: $color-identity-dna-terracotta;
  font-family: $dna-sans;
  font-size: $typography-font-size-xs;
  line-height: 1.5;
  text-align: center;
}

// ---- 指定面板 ------------------------------------------------
// 遮罩是页面级临时层，颜色不入 token（仅此一处使用）。
.sheet-mask {
  position: fixed;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  z-index: 100;
  display: flex;
  align-items: flex-end;
  justify-content: center;
  background: rgba(23, 50, 32, 0.38);
}

.sheet {
  box-sizing: border-box;
  width: 100%;
  max-width: 430px;
  padding: $spacing-md $spacing-xl;
  padding-bottom: calc(#{$spacing-xl} + env(safe-area-inset-bottom));
  border-radius: 40rpx 40rpx 0 0;
  background: $color-identity-dna-card;
}

.sheet-grip {
  width: 64rpx;
  height: 8rpx;
  margin: 0 auto 24rpx;
  border-radius: 999rpx;
  background: $dna-hair-strong;
}

.sheet-head {
  display: flex;
  flex-direction: column;
  gap: 6rpx;
  padding-bottom: $spacing-lg;
}

.sheet-title {
  color: $color-identity-dna-pine;
  font-family: $dna-serif;
  font-size: $typography-font-size-2xl;
  font-weight: 400;
  line-height: 1.35;
}

.sheet-sub {
  color: $color-identity-dna-ink-soft;
  font-family: $dna-sans;
  font-size: $typography-font-size-xs;
  line-height: 1.5;
}

.sheet-list {
  height: 520rpx;
}

.sheet-option {
  display: flex;
  align-items: center;
  gap: $spacing-md;
  min-height: 112rpx;
  padding: $spacing-sm $spacing-xs;
  border-top: 1rpx solid $dna-hair;
}

.sheet-option.is-current {
  background: $color-identity-dna-card-soft;
}

.sheet-avatar {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 72rpx;
  height: 72rpx;
  overflow: hidden;
  border-radius: 999rpx;
  background: $color-identity-dna-sage-soft;
}

.sheet-avatar-img {
  width: 100%;
  height: 100%;
}

.sheet-avatar-text {
  color: $color-identity-dna-pine;
  font-family: $dna-serif;
  font-size: $typography-font-size-md;
}

.sheet-option-main {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 2rpx;
  min-width: 0;
}

.sheet-option-name {
  color: $color-identity-dna-pine;
  font-family: $dna-sans;
  font-size: $typography-font-size-sm2;
  font-weight: 600;
  line-height: 1.35;
}

.sheet-option-meta {
  color: $color-identity-dna-ink-soft;
  font-family: $dna-sans;
  font-size: $typography-font-size-xs;
  line-height: 1.5;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.sheet-current {
  flex: none;
  padding: 4rpx 14rpx;
  border-radius: 999rpx;
  background: $color-identity-dna-sage-soft;
  color: $color-identity-dna-pine;
  font-family: $dna-sans;
  font-size: $typography-font-size-xs2;
  line-height: 1.5;
}

.sheet-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: $spacing-md;
  padding: 72rpx 0;
}

.sheet-state-text {
  color: $color-identity-dna-ink-soft;
  font-family: $dna-sans;
  font-size: $typography-font-size-sm;
  line-height: 1.5;
}

.sheet-action {
  height: 64rpx;
  padding: 0 32rpx;
  margin: 0;
  border: 1rpx solid $dna-hair-strong;
  border-radius: 999rpx;
  background: transparent;
  color: $color-identity-dna-pine;
  font-family: $dna-sans;
  font-size: $typography-font-size-xs;
  line-height: 62rpx;
}

.sheet-action::after {
  border: none;
}

.sheet-close {
  height: 88rpx;
  margin: $spacing-lg 0 0;
  border: none;
  border-radius: 999rpx;
  background: $color-identity-dna-card-soft;
  color: $color-identity-dna-ink-mid;
  font-family: $dna-sans;
  font-size: $typography-font-size-sm;
  line-height: 88rpx;
}

.sheet-close::after {
  border: none;
}

.sheet-close[disabled] {
  opacity: 0.5;
}

// ---- 错误态 --------------------------------------------------
.error-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 168rpx 32rpx 80rpx;
  text-align: center;
}

.error-art {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 176rpx;
  height: 176rpx;
  margin-bottom: 36rpx;
  border-radius: 999rpx;
  background: $color-identity-dna-card-soft;
}

.error-illustration {
  width: 148rpx;
  height: 148rpx;
}

.error-title {
  color: $color-identity-dna-pine;
  font-family: $dna-serif;
  font-size: $typography-font-size-2xl;
  font-weight: 400;
  letter-spacing: 0;
  line-height: 1.35;
}

.error-desc {
  margin-top: 10rpx;
  color: $color-identity-dna-ink-soft;
  font-family: $dna-sans;
  font-size: $typography-font-size-sm;
  line-height: 1.5;
}

.retry-btn {
  height: 88rpx;
  margin-top: 32rpx;
  padding: 0 56rpx;
  border: none;
  border-radius: 999rpx;
  background: $color-identity-dna-pine;
  color: $color-identity-dna-bone;
  font-family: $dna-sans;
  font-size: $typography-font-size-sm2;
  line-height: 88rpx;
}

.retry-btn::after {
  border: none;
}

.retry-btn[disabled] {
  opacity: 0.5;
}

// ---- 骨架 ----------------------------------------------------
.loading-state {
  padding-top: 8rpx;
}

.sk {
  border-radius: 999rpx;
  background: rgba(23, 50, 32, 0.07);
}

.sk-pass {
  padding: $spacing-xl;
  border: 1rpx solid $dna-hair;
  border-radius: 40rpx;
  background: $color-identity-dna-card;
}

.sk-top {
  display: flex;
  justify-content: space-between;
  margin-bottom: 24rpx;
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
  height: 56rpx;
  margin-bottom: 28rpx;
}

.sk-status {
  display: flex;
  align-items: center;
  gap: $spacing-lg;
  margin-bottom: 32rpx;
}

.sk-seal {
  width: 96rpx;
  height: 96rpx;
  border-radius: 999rpx;
}

.sk-lines {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: $spacing-sm;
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
  margin-bottom: 16rpx;
}

.sk-track {
  display: flex;
  align-items: center;
  gap: $spacing-md;
  margin-bottom: 28rpx;
}

.sk-dot {
  width: 24rpx;
  height: 24rpx;
  border-radius: 999rpx;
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
  margin-top: 40rpx;
  padding: 0 32rpx;
  border: 1rpx solid $dna-hair;
  border-radius: 40rpx;
  background: $color-identity-dna-card;
}

.sk-item {
  display: flex;
  align-items: center;
  gap: 20rpx;
  min-height: 112rpx;
}

.sk-item + .sk-item {
  border-top: 1rpx solid $dna-hair;
}

.sk-pill {
  width: 88rpx;
  height: 34rpx;
}

.sk-line--name {
  width: 40%;
  height: 20rpx;
}

.sk-time {
  width: 60rpx;
  height: 20rpx;
  margin-left: auto;
}
</style>
