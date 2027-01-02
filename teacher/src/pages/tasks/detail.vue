<script setup>
import { computed, ref } from "vue"
import { onLoad, onShow, onUnload, onPullDownRefresh, onShareAppMessage } from "@dcloudio/uni-app"
import {
  fetchTeacherTaskDetail,
  fetchTeacherTaskCheckinHistory,
  respondTeacherTask,
  supplementTeacherResponse,
  fetchTaskShareCard
} from "@/api/teacher-tasks"
import { fetchTeacherClassInfo, fetchTeacherClassList } from "@/api/teacher-class"
import {
  formatClock,
  formatCommentTime,
  formatDateLabel,
  formatRecordTime,
  shanghaiTodayKey
} from "@/utils/time"
import { freqLabel, stickerGlyph as legacyStickerGlyph } from "@/utils/tasks"
import {
  SUPPLEMENT_STICKERS,
  checkinTrace,
  hasPreviousResponse,
  historyEventLabel,
  isRecordImageMedia,
  isRecordTask,
  watchTaskAccess,
  isTaskActive,
  recordResponsePayload,
  reportTaskRequestFailure,
  visibleRecordResponse
} from "@/utils/task-record.mjs"
import {
  buildParentTaskNavigation,
  buildTaskSharePayload,
  prepareTaskSharePoster,
  saveTaskSharePoster,
  taskSharePalette
} from "@/utils/task-share.mjs"
import designTokens from "../../../../shared-design-tokens/tokens.json"
import PageShell from "@/components/PageShell.vue"
import { teacherSession } from "@/utils/dedicatedSession.mjs"
import { closeTeacherPreview, resolveTeacherPreview } from "@/utils/dedicatedPreview.mjs"

const SHARE_PALETTE = taskSharePalette(designTokens)

const HISTORY_PAGE_SIZE = 5
const RECORD_STICKER_KEYS = new Set(["flower", "heart", "thumb", "smile", "clap"])
function stickerGlyph(key) {
  return RECORD_STICKER_KEYS.has(key) ? legacyStickerGlyph(key) : "•"
}
const taskId = ref(0)
const fromPage = ref("09")
const task = ref({})
const taskError = ref("")
const legacyBlocked = ref(false)
const className = ref("")
const classParentCount = ref(null)
const shareLanding = ref(false)
const shareLandingTargetId = ref(0)
const today = ref(shanghaiTodayKey())
const stats = ref({})
const allRows = ref([])
const rowsAvailable = ref(false)
const hasLoaded = ref(false)
const loading = ref(false)
const loadError = ref("")
const tab = ref("pending")
let taskSeq = 0

const pendingRows = computed(() => allRows.value.filter((row) => !row.withdrawn_at && Number(row.response_id || 0) === 0))
const respondedRows = computed(() => allRows.value.filter((row) => !row.withdrawn_at && Number(row.response_id || 0) > 0))
const withdrawnRows = computed(() => allRows.value.filter((row) => Boolean(row.withdrawn_at)))
const rows = computed(() => {
  if (tab.value === "responded") return respondedRows.value
  if (tab.value === "withdrawn") return withdrawnRows.value
  return pendingRows.value
})
const tabCounts = computed(() => ({
  pending: pendingRows.value.length,
  responded: respondedRows.value.length,
  withdrawn: withdrawnRows.value.length
}))
const pendingGroups = computed(() => {
  const current = []
  const old = []
  for (const row of pendingRows.value) {
    if (isCurrentPeriod(row)) current.push(row)
    else old.push(row)
  }
  return [
    { key: "current", label: "本周期", rows: current },
    { key: "old", label: "旧周期", rows: old }
  ].filter((group) => group.rows.length > 0)
})

const hardError = computed(() => Boolean(loadError.value) && !hasLoaded.value)
const denied = ref(false)
const access = watchTaskAccess(teacherSession, () => taskId.value, clearDeniedTask)
const canUseTask = access.current
onUnload(access.dispose)
const isInitialLoading = computed(() => !hasLoaded.value && !hardError.value)
const isEmpty = computed(() => hasLoaded.value && !loadError.value && allRows.value.length === 0)
const taskActive = computed(() => isTaskActive(task.value, today.value))
const taskRange = computed(() => {
  const start = formatDateLabel(task.value.start_date)
  const end = formatDateLabel(task.value.end_date)
  return start || end ? `${start || "—"}–${end || "—"}` : "—"
})
const scopeLabel = computed(() => Number(task.value.target_student_id) > 0 ? "个别幼儿" : "全班")
const targetStudentName = computed(() => task.value.target_student?.name || "")
const shareSignature = computed(() => JSON.stringify([
  task.value.id,
  task.value.title,
  task.value.requirements,
  task.value.start_date,
  task.value.end_date,
  task.value.frequency,
  task.value.target_student_id,
  targetStudentName.value,
  className.value,
  classParentCount.value
]))
const requirementsText = computed(() => {
  const list = Array.isArray(task.value.requirements) ? task.value.requirements : []
  return list.filter(Boolean).join(" · ")
})
const structureLocked = computed(() => Number(stats.value?.submission_history_count || 0) > 0)

function validCount(value) {
  if (value === null || value === undefined || value === "") return null
  const count = Number(value)
  return Number.isFinite(count) && count >= 0 ? count : null
}

function statCount(key, fallback = null) {
  return validCount(stats.value?.[key]) ?? fallback
}
const participantCount = computed(() => {
  const current = validCount(stats.value?.current_participant_count)
  if (current !== null) return current
  const historical = validCount(stats.value?.participant_count)
  if (historical !== null && validCount(stats.value?.transferred_count) === 0) return historical
  if (rowsAvailable.value) {
    return new Set(allRows.value.filter((row) => !row.withdrawn_at).map((row) => row.student_id)).size
  }
  return null
})
const transferredCount = computed(() => statCount("transferred_count"))
const totalStudents = computed(() => statCount("total_students"))
const pendingCount = computed(() => statCount("pending_count", rowsAvailable.value ? pendingRows.value.length : null))
const respondedCount = computed(() => statCount("responded_count", rowsAvailable.value ? respondedRows.value.length : null))
const unsubmittedCount = computed(() => statCount("unsubmitted_count"))
const unsubmittedDisplay = computed(() => unsubmittedCount.value === null ? "暂不可用" : `${unsubmittedCount.value} 人`)

async function loadTask() {
  if (!canUseTask()) return false
  const seq = ++taskSeq
  loading.value = true
  try {
    const res = await fetchTeacherTaskDetail(taskId.value, {}, { silent: true })
    if (seq !== taskSeq || !canUseTask()) return false
    const nextTask = res.data?.task || {}
    if (!isRecordTask(nextTask)) {
      legacyBlocked.value = true
      task.value = {}
      stats.value = {}
      allRows.value = []
      rowsAvailable.value = false
      hasLoaded.value = true
      loadError.value = ""
      taskError.value = "历史任务暂不在此展示"
      return true
    }
    legacyBlocked.value = false
    today.value = nextTask.business_date || shanghaiTodayKey()
    task.value = nextTask
    stats.value = res.data?.stats || {}
    rowsAvailable.value = Array.isArray(res.data?.checkins?.list)
    allRows.value = rowsAvailable.value ? res.data.checkins.list : []
    hasLoaded.value = true
    taskError.value = ""
    loadError.value = ""
    const nextShareSignature = shareSignature.value
    const posterChanged = sharePoster.value && sharePosterSignature.value !== nextShareSignature
    const pendingChanged = sharePosterPromise && sharePosterPendingSignature !== nextShareSignature
    if (posterChanged || pendingChanged) resetShareState()
    return true
  } catch (e) {
    // 同一页面并发的读取只取最新数据，但同一会话的明确拒绝须立即撤下内容。
    if (access.denied(e) || seq !== taskSeq || !canUseTask()) return false
    reportTaskRequestFailure("detail", e)
    taskError.value = "任务详情加载失败"
    loadError.value = "任务详情加载失败"
    return false
  } finally {
    if (seq === taskSeq) {
      loading.value = false
      uni.stopPullDownRefresh()
    }
  }
}

async function loadClassInfo() {
  try {
    const [infoRes, listRes] = await Promise.all([
      fetchTeacherClassInfo({ silent: true }),
      fetchTeacherClassList({ silent: true })
    ])
    if (!canUseTask()) return
    const info = infoRes.data || {}
    const data = listRes.data || listRes
    const list = Array.isArray(data) ? data : (Array.isArray(data?.list) ? data.list : [])
    className.value = info.name || "本班"
    const current = list.find((item) =>
      Number(item.class_id) === Number(info.id || 0) ||
      String(item.class_name || "") === className.value
    )
    const count = current?.parent_count
    classParentCount.value = count === null || count === undefined || count === "" ? null : Number(count)
    if (classParentCount.value !== null && (!Number.isFinite(classParentCount.value) || classParentCount.value < 0)) {
      classParentCount.value = null
    }
  } catch (e) {
    console.warn("[tasks-detail] load class failed:", e?.message || e)
  }
}

async function refreshAll() {
  if (!canUseTask()) return false
  if (teacherSession) resetShareState()
  const loaded = await loadTask()
  if (teacherSession && !loaded) return false
  void loadClassInfo().then(() => {
    if (canUseTask() && !shareLanding.value && task.value.id) return ensureSharePoster()
    return null
  }).catch((e) => {
    console.warn("[tasks-detail] prepare share poster failed:", e?.message || e)
  })
  return loaded
}

async function retryAll() {
  today.value = shanghaiTodayKey()
  await refreshAll()
  if (closedRow.value) {
    closedRow.value = allRows.value.find((item) => Number(item.id) === Number(closedRow.value.id)) || closedRow.value
  }
  if (!loadError.value) uni.showToast({ title: "已重新加载", icon: "none" })
}

function initialOf(name) {
  return String(name || "").slice(0, 1) || "生"
}

function submitTime(row) {
  const clock = formatClock(row.created_at)
  if (row.date && row.date === today.value) return clock ? `今天 ${clock}` : "今天"
  return formatRecordTime(row.date, row.created_at)
}

function isCurrentPeriod(row) {
  if (!task.value.period_start || !task.value.period_end || !row.date) return true
  return row.date >= task.value.period_start && row.date <= task.value.period_end
}

function traceFor(row) {
  return checkinTrace(row)
}

function traceClass(key) {
  if (key === "withdrawn") return "is-withdrawn"
  if (key === "modified" || key === "resubmitted") return "is-modified"
  return ""
}

function stickerLabel(key) {
  return SUPPLEMENT_STICKERS.find((item) => item.key === key)?.label || "贴纸"
}

function responseOf(item) {
  return visibleRecordResponse(item?.response_snapshot)
}

function supplementsOf(item) {
  const list = Array.isArray(item?.supplements_snapshot) ? item.supplements_snapshot : []
  return list.map(visibleRecordResponse).filter(Boolean)
}

function currentResponseOf(row) {
  return visibleRecordResponse(row?.response)
}

function currentSupplementsOf(row) {
  const list = Array.isArray(row?.supplements) ? row.supplements : []
  return list.map(visibleRecordResponse).filter(Boolean)
}

async function previewMedia(row) {
  if (!canUseTask() || !row.media_url) return
  if (!teacherSession) return uni.previewImage({ urls: [row.media_url] })
  const objectId = taskId.value
  const history = historyOpen.value && historyItems.value.includes(row)
  const checkinId = historyRow.value?.id
  const seq = history ? historySeq : taskSeq
  try {
    const url = await resolveTeacherPreview(teacherSession, {
      kind:history ? "history" : "task", objectId, row, checkinId
    }, () => history
      ? fetchTeacherTaskCheckinHistory(objectId, checkinId, { page:historyPage.value, page_size:HISTORY_PAGE_SIZE }, { silent:true })
      : fetchTeacherTaskDetail(objectId, {}, { silent:true }))
    if (!canUseTask() || seq !== (history ? historySeq : taskSeq) ||
        history && !historyOpen.value || taskId.value !== objectId) return
    uni.previewImage({ urls:[url] })
  } catch (e) {
    if (!canUseTask()) return
    if (access.denied(e)) return
    if (seq === (history ? historySeq : taskSeq)) uni.showToast({ title:"图片暂不可用，请重新打开", icon:"none" })
  }
}

function switchTab(next) {
  tab.value = next
}

function showWithdrawn() {
  tab.value = "withdrawn"
}

const composerOpen = ref(false)
const composerMode = ref("respond")
const composerRow = ref(null)
const selectedSticker = ref("")
const responseContent = ref("")
const responseError = ref("")
const responding = ref(false)
const closedRow = ref(null)
const closedMode = ref("respond")
const closedSupplement = ref(null)
const closedSuccess = ref("")
const canGoNextPending = computed(() => closedMode.value === "respond" && !loadError.value && pendingRows.value.length > 0)

function openComposer(row, mode = "respond") {
  if (!canUseTask() || responding.value) return
  composerRow.value = row
  composerMode.value = mode
  selectedSticker.value = ""
  responseContent.value = ""
  responseError.value = ""
  composerOpen.value = true
}

function closeComposer() {
  if (responding.value) return
  composerOpen.value = false
  composerRow.value = null
}

function backToPending() {
  closedRow.value = null
  closedMode.value = "respond"
  closedSupplement.value = null
  closedSuccess.value = ""
  tab.value = "pending"
}

function goNextPending() {
  const next = pendingRows.value[0]
  if (!next) return
  backToPending()
  openComposer(next)
}

function selectSticker(key) {
  selectedSticker.value = key
  responseError.value = ""
}

function onResponseInput(e) {
  if (!canUseTask() || !composerOpen.value || !composerRow.value) return
  responseContent.value = e.detail.value
  responseError.value = ""
}

async function submitResponse() {
  if (!canUseTask() || responding.value || !composerRow.value) return
  let payload
  try {
    payload = recordResponsePayload(selectedSticker.value, responseContent.value)
  } catch (e) {
    responseError.value = e.message
    return
  }
  responding.value = true
  try {
    const row = composerRow.value
    const mode = composerMode.value
    const res = mode === "supplement"
      ? await supplementTeacherResponse(taskId.value, row.id, payload, { silent: true })
      : await respondTeacherTask(taskId.value, row.id, payload, { silent: true })
    if (!canUseTask()) return
    const responseSnapshot = {
      id: Number(res.data?.id || 0),
      ritual: payload.ritual,
      sticker_key: payload.sticker_key,
      content: payload.content,
      created_at: res.data?.created_at || new Date().toISOString()
    }
    const failed = Number(res.data?.notify_failed_count || 0)
    const successTitle = mode === "supplement" ? "补充回应已发送" : "回应已提交"
    uni.showToast({
      title: failed ? `${successTitle}，${failed} 位家长未收到通知` : successTitle,
      icon: failed ? "none" : "success"
    })
    composerOpen.value = false
    composerRow.value = null
    closedRow.value = row
    closedMode.value = mode
    closedSuccess.value = successTitle
    closedSupplement.value = mode === "supplement" ? responseSnapshot : null
    if (mode === "supplement") {
      row.supplements = [...(Array.isArray(row.supplements) ? row.supplements : []), responseSnapshot]
      tab.value = "responded"
    } else {
      row.response_id = responseSnapshot.id || 1
      row.response = responseSnapshot
    }
    await refreshAll()
    if (!canUseTask()) return
    const updated = allRows.value.find((item) => Number(item.id) === Number(row.id))
    if (updated) closedRow.value = updated
  } catch (e) {
    if (!canUseTask()) return
    if (access.denied(e)) return
    reportTaskRequestFailure("response", e)
    responseError.value = e?.message || "回应失败，请重试"
  } finally {
    responding.value = false
  }
}

const historyOpen = ref(false)
const historyRow = ref(null)
const historyItems = ref([])
const historyTotal = ref(0)
const historyPage = ref(1)
const historyLoading = ref(false)
const historyError = ref("")
let historySeq = 0

// 微信侧条件分支消失时会保留上一次提交的字段。三个区域都让渲染器
// 收到空列表，连同旧任务、提交媒体和输入内容一起移除。
const detailViews = computed(() => {
  if (shareLanding.value || isInitialLoading.value || denied.value || hardError.value || legacyBlocked.value) return []
  return [{
    task: task.value,
    className: className.value,
    range: taskRange.value,
    requirements: requirementsText.value,
    closedRow: closedRow.value,
    supplement: closedSupplement.value,
    pendingGroups: tab.value === "pending" ? pendingGroups.value : [],
    rows: rows.value
  }]
})
const composerSheets = computed(() => !denied.value && composerOpen.value && composerRow.value ? [{
  name: composerRow.value.student?.name || "幼儿",
  content: responseContent.value,
  error: responseError.value
}] : [])
const historySheets = computed(() => !denied.value && historyOpen.value && historyRow.value ? [{
  name: historyRow.value.student?.name || "幼儿",
  total: historyTotal.value,
  items: historyLoading.value || historyError.value ? [] : historyItems.value,
  error: historyError.value
}] : [])

function clearDeniedTask(id) {
  denied.value = true
  hasLoaded.value = false
  loadError.value = "任务已删除或无权查看"
  taskError.value = ""
  legacyBlocked.value = false
  className.value = ""
  classParentCount.value = null
  task.value = {}
  stats.value = {}
  rowsAvailable.value = false
  allRows.value = []
  historySeq++
  historyOpen.value = false
  historyLoading.value = false
  historyError.value = ""
  historyRow.value = null
  historyItems.value = []
  historyTotal.value = 0
  historyPage.value = 1
  responding.value = false
  closeComposer()
  responseContent.value = ""
  responseError.value = ""
  selectedSticker.value = ""
  backToPending()
  resetShareState()
  if (id) closeTeacherPreview()
}

async function loadHistory(page) {
  if (!historyRow.value || page < 1 || page > historyPageCount.value) return
  const seq = ++historySeq
  historyPage.value = page
  historyLoading.value = true
  historyError.value = ""
  try {
    const res = await fetchTeacherTaskCheckinHistory(
      taskId.value,
      historyRow.value.id,
      { page, page_size: HISTORY_PAGE_SIZE },
      { silent: true }
    )
    if (seq !== historySeq || !canUseTask()) return
    historyItems.value = Array.isArray(res.data?.items) ? res.data.items : []
    historyTotal.value = Number(res.data?.total || 0)
  } catch (e) {
    if (access.denied(e) || seq !== historySeq || !canUseTask()) return
    reportTaskRequestFailure("history", e)
    historyError.value = e?.message || "历史加载失败"
  } finally {
    if (seq === historySeq) historyLoading.value = false
  }
}

function openHistory(row) {
  if (!canUseTask()) return
  historyRow.value = row
  historyItems.value = []
  historyTotal.value = Number(row.history_total || 0)
  historyOpen.value = true
  loadHistory(1)
}

function closeHistory() {
  if (historyLoading.value) return
  historyOpen.value = false
  historyRow.value = null
  historySeq++
}

const historyPageCount = computed(() => Math.max(1, Math.ceil(historyTotal.value / HISTORY_PAGE_SIZE)))

function goEdit() {
  if (!canUseTask() || !taskId.value) return
  uni.navigateTo({ url: `/pages/tasks/create?id=${taskId.value}&from=10` })
}

function goBack() {
  const pages = getCurrentPages()
  if (pages.length > 1) uni.navigateBack()
  else uni.reLaunch({ url: "/pages/tasks/index" })
}

function openParentTask() {
  if (teacherSession) return
  if (shareBusy.value || !taskId.value) return
  let navigation
  try {
    navigation = buildParentTaskNavigation({ taskId: taskId.value, targetStudentId: shareLandingTargetId.value })
  } catch (e) {
    console.error("[tasks-detail] build parent navigation failed:", e?.message || e)
    uni.showToast({ title: "任务链接无效，请返回重试", icon: "none" })
    return
  }
  shareBusy.value = true
  wx.navigateToMiniProgram({
    ...navigation,
    success() {
      shareBusy.value = false
    },
    fail(e) {
      shareBusy.value = false
      console.warn("[tasks-detail] open parent task failed:", e?.errMsg || e)
      uni.showToast({ title: e?.errMsg === "cancel" ? "已取消打开家长端" : "打开家长端失败，请重试", icon: "none" })
    }
  })
}

const sharePoster = ref(null)
const sharePosterSignature = ref("")
const shareBusy = ref(false)
let sharePosterPromise = null
let sharePosterPendingSignature = ""
let shareGeneration = 0

function resetShareState() {
  shareGeneration += 1
  sharePoster.value = null
  sharePosterSignature.value = ""
  sharePosterPromise = null
  sharePosterPendingSignature = ""
  uni.hideShareMenu?.({ menus: ["shareAppMessage"] })
}

async function ensureSharePoster() {
  if (!canUseTask() || !taskId.value || shareLanding.value) throw new Error("当前页面没有可分享的任务")
  const signature = shareSignature.value
  if (sharePoster.value && sharePosterSignature.value === signature) return sharePoster.value
  resetShareState()
  const generation = shareGeneration
  sharePosterPendingSignature = signature
  const requestedId = taskId.value
  const current = () => canUseTask() && generation === shareGeneration &&
    (!teacherSession || (signature === shareSignature.value && taskId.value === requestedId))
  const promise = prepareTaskSharePoster({
    current,
    taskId: taskId.value,
    task: task.value,
    className: className.value,
    parentCount: classParentCount.value,
    targetStudentName: targetStudentName.value,
    canvasId: "task-share-canvas",
    palette: SHARE_PALETTE,
    fetchShareCard: fetchTaskShareCard
  }).then((poster) => {
    if (!current()) throw new Error("分享状态已重置")
    sharePoster.value = poster
    sharePosterSignature.value = signature
    uni.showShareMenu?.({ menus: ["shareAppMessage"] })
    return poster
  }).finally(() => {
    if (sharePosterPromise === promise) {
      sharePosterPromise = null
      sharePosterPendingSignature = ""
    }
  })
  sharePosterPromise = promise
  return promise
}

onShareAppMessage(() => {
  if (teacherSession) return buildTaskSharePayload({
    taskId:taskId.value,
    poster:sharePosterSignature.value === shareSignature.value ? sharePoster.value : null
  })
  const payload = taskId.value > 0
    ? buildTaskSharePayload({
        taskId: taskId.value,
        title: task.value.title,
        requirements: requirementsText.value,
        targetStudentId: Number(task.value.target_student_id || 0)
      })
    : { title: "亲子任务", path: "/pages/tasks/index", imagePath: "" }
  return {
    ...payload,
    imagePath: sharePoster.value && sharePosterSignature.value === shareSignature.value ? sharePoster.value.filePath : ""
  }
})
async function shareTaskCard() {
  if (!canUseTask() || !taskId.value || shareBusy.value) return
  shareBusy.value = true
  uni.showLoading({ title: "生成海报", mask: true })
  try {
    await saveTaskSharePoster({
      current: canUseTask,
      taskId: taskId.value,
      task: task.value,
      className: className.value,
      parentCount: classParentCount.value,
      targetStudentName: targetStudentName.value,
      canvasId: "task-share-canvas",
      palette: SHARE_PALETTE,
      fetchShareCard: fetchTaskShareCard
    })
    if (!canUseTask()) return
    uni.showToast({ title: "海报已保存，家长扫码打开家长端", icon: "none" })
  } catch (e) {
    if (!canUseTask()) return
    console.error("[tasks-detail] share failed:", e?.message || e)
    const message = e?.message || ""
    uni.showToast({
      title: e?.stage === "generate" ? message || "生成小程序码失败" : /auth|deny/i.test(message) ? "请允许保存到相册后重试" : "保存海报失败，请重试",
      icon: "none"
    })
  } finally {
    uni.hideLoading()
    shareBusy.value = false
  }
}

onLoad((opts) => {
  if (teacherSession && (opts?.from === "share" || opts?.target_student_id != null || opts?.student_id != null)) {
    loadError.value = "请重新打开本园的任务分享"
    return
  }
  taskId.value = Number(opts?.id || 0)
  fromPage.value = opts?.from || "09"
  shareLandingTargetId.value = Number(opts?.target_student_id || 0)
  today.value = shanghaiTodayKey()
  if (!taskId.value) {
    loadError.value = "提交记录加载失败"
    return
  }
  if (fromPage.value === "share") {
    shareLanding.value = true
    hasLoaded.value = true
    return
  }
  uni.hideShareMenu?.({ menus: ["shareAppMessage"] })
  refreshAll()
})
onShow(() => {
  if (!canUseTask() || shareLanding.value) return
  if (!taskId.value || (!hasLoaded.value && !loadError.value && !legacyBlocked.value)) return
  today.value = shanghaiTodayKey()
  closedRow.value = null
  closedMode.value = "respond"
  closedSupplement.value = null
  closedSuccess.value = ""
  refreshAll()
})
onPullDownRefresh(refreshAll)
</script>

<template>
  <PageShell background="var(--color-identity-canvas-light)">
    <view class="page">
      <view class="page-head">
        <view class="back" role="button" aria-label="返回任务" @click="goBack">‹</view>
        <view class="head-copy">
          <text class="head-sub">{{ className || "本班" }}</text>
        </view>
      </view>

      <view v-if="shareLanding" class="state-panel share-landing">
        <text class="state-title">打开家长端任务</text>
        <text class="state-desc">微信转发卡片只能在老师端小程序打开。点击下方按钮，微信会确认后打开家长端的同一条任务。</text>
        <text v-if="!taskId" class="state-desc">任务链接无效，请返回任务列表。</text>
        <view v-else id="share-open-parent" class="state-action" @click="openParentTask">打开家长端任务</view>
        <view class="state-action is-secondary" @click="goBack">返回</view>
      </view>

      <view v-else-if="isInitialLoading" class="skeleton-view">
        <view class="skeleton-card">
          <view class="sk sk-title" />
          <view class="sk sk-line" />
          <view class="sk sk-short" />
        </view>
        <view class="skeleton-stats">
          <view v-for="i in 3" :key="i" class="sk sk-stat" />
        </view>
        <view v-for="i in 2" :key="i" class="skeleton-card">
          <view class="sk sk-line" />
          <view class="sk sk-short" />
        </view>
      </view>

      <view v-else-if="denied" class="state-panel">
        <text class="state-title">{{ loadError }}</text>
        <view class="state-action" @click="goBack">返回任务列表</view>
      </view>

      <view v-else-if="hardError" class="state-panel">
        <text class="state-title">提交记录加载失败</text>
        <text class="state-desc">网络异常，未获取到提交列表</text>
        <view class="state-action" @click="retryAll">重试</view>
      </view>

      <view v-else-if="legacyBlocked" class="state-panel">
        <text class="state-title">历史任务暂不在此展示</text>
        <text class="state-desc">记录型任务列表仍可正常使用。</text>
        <view class="state-action" @click="goBack">返回任务列表</view>
      </view>

      <template v-for="(detail, detailIndex) in detailViews" :key="detailIndex">
        <view v-if="detail.task.id" class="hero">
          <view class="hero-chips">
            <text class="chip" :class="taskActive ? 'chip-live' : 'chip-ended'">{{ taskActive ? "进行中" : "已结束" }}</text>
            <text class="chip chip-frequency">{{ freqLabel(detail.task.frequency) }}</text>
            <text class="chip">{{ scopeLabel }}</text>
          </view>
          <text class="hero-title">{{ detail.task.title }}</text>
          <view class="hero-meta">
            <text>{{ detail.className || "本班" }}</text>
            <text class="meta-dot">·</text>
            <text>{{ detail.range }}</text>
          </view>
          <text v-if="detail.task.description" class="hero-desc">{{ detail.task.description }}</text>
          <view v-if="detail.task.learning_link" class="hero-learning">
            <text class="hero-learning-label">学习关联</text>
            <text class="hero-learning-text">{{ detail.task.learning_link }}</text>
          </view>
          <view v-if="detail.requirements" class="hero-requirements">
            <text class="hero-learning-label">提交要求</text>
            <text class="hero-learning-text">{{ detail.requirements }}</text>
          </view>
        </view>
        <view v-else-if="taskError" class="error-strip" @click="loadTask">任务详情加载失败，点击重试</view>

        <view class="stats-card">
          <view class="stat">
            <text class="stat-num">{{ participantCount ?? "暂不可用" }}/{{ totalStudents ?? "暂不可用" }}</text>
            <text class="stat-label">参与</text>
          </view>
          <view class="stat">
            <text class="stat-num">{{ pendingCount ?? "暂不可用" }}</text>
            <text class="stat-label">待回应</text>
          </view>
          <view class="stat">
            <text class="stat-num">{{ respondedCount ?? "暂不可用" }}</text>
            <text class="stat-label">已回应</text>
          </view>
          <view class="stats-foot">
            <text>未提交 {{ unsubmittedDisplay }}<text v-if="Number(transferredCount) > 0"> · 另 {{ Number(transferredCount) }} 位已转班</text></text>
            <text>撤回不计入当前统计</text>
          </view>
        </view>

        <view v-if="detail.closedRow" class="closed-card" id="closed-card">
          <text class="closed-success">{{ closedSuccess }}</text>
          <template v-if="closedMode === 'supplement'">
            <text class="closed-copy">家长会在同一条回应下看到这条补充，不会单独收到消息。</text>
            <text class="supplement-badge">补充 +1</text>
            <view class="response-main">
              <text class="response-sticker">{{ stickerGlyph(detail.supplement?.sticker_key) }}</text>
              <text class="response-text">{{ stickerLabel(detail.supplement?.sticker_key) }}</text>
            </view>
            <text v-if="detail.supplement?.content" class="response-content">{{ detail.supplement.content }}</text>
          </template>
          <template v-else>
            <text class="closed-copy">本条提交已关闭，家长会在家长端看到你的回应。</text>
            <view class="response-main">
              <text class="response-sticker">{{ stickerGlyph(currentResponseOf(detail.closedRow)?.sticker_key) }}</text>
              <text class="response-text">{{ stickerLabel(currentResponseOf(detail.closedRow)?.sticker_key) }}</text>
            </view>
            <text v-if="currentResponseOf(detail.closedRow)?.content" class="response-content">{{ currentResponseOf(detail.closedRow).content }}</text>
          </template>
          <view v-if="loadError" class="error-strip" @click="retryAll">{{ loadError }} · 回应已保存，点击重试刷新</view>
          <view class="closed-actions">
            <view v-if="canGoNextPending" class="primary-action" id="closed-next" @click="goNextPending">回应下一条</view>
            <view class="state-action is-secondary" id="closed-back" @click="backToPending">返回待回应</view>
          </view>
        </view>

        <template v-else>
        <view class="tabs">
          <view
            v-for="item in [
              { key: 'pending', label: '待回应' },
              { key: 'responded', label: '已回应' },
              { key: 'withdrawn', label: '撤回痕迹' }
            ]"
            :key="item.key"
            class="tab"
            :class="{ 'is-active': tab === item.key }"
            @click="switchTab(item.key)"
          >
            <text>{{ item.label }}</text>
            <text class="tab-count">{{ tabCounts[item.key] }}</text>
          </view>
        </view>

        <view v-if="loadError" class="error-strip" @click="retryAll">{{ loadError }} · 显示上次结果，点击重试</view>

        <view v-if="isEmpty" class="state-panel">
          <text class="state-title">{{ taskActive ? "还没有家长提交" : "任务已结束" }}</text>
          <text class="state-desc">{{ taskActive ? "把任务发给家长，提交后会出现在这里。" : "本次任务没有提交记录。" }}</text>
          <view v-if="taskActive" class="state-actions">
            <button class="state-action" open-type="share" :disabled="!sharePoster">转发给家长</button>
            <view class="state-action is-secondary" @click="shareTaskCard">保存海报</view>
          </view>
        </view>

        <template v-else>
          <view v-if="tab === 'pending' && pendingRows.length === 0" class="state-panel">
            <text class="state-title">本周期没有待回应提交</text>
            <text class="state-desc">新的家长提交或修改后会重新出现在这里。</text>
            <view v-if="withdrawnRows.length" class="text-link" @click="showWithdrawn">查看撤回痕迹</view>
          </view>

          <view v-else-if="detail.rows.length === 0" class="state-panel">
            <text class="state-title">当前分组暂无记录</text>
          </view>

          <template v-else>
            <view v-if="tab === 'pending'" class="queue-groups">
              <view v-for="group in detail.pendingGroups" :key="group.key" class="queue-group">
                <view class="group-head">
                  <text class="group-title">{{ group.label }}</text>
                  <text class="group-count">{{ group.rows.length }} 条</text>
                </view>
                <view class="checkin-list">
                  <view v-for="row in group.rows" :key="row.id" class="checkin">
                    <view class="checkin-head">
                      <view class="avatar"><text>{{ initialOf(row.student?.name) }}</text></view>
                      <view class="who">
                        <view class="who-line">
                          <text class="who-name">{{ row.student?.name || `幼儿 ${row.student_id}` }}</text>
                          <text class="trace-tag" :class="traceClass(traceFor(row).key)">{{ traceFor(row).label }}</text>
                          <text class="trace-tag is-pending">等待回应</text>
                        </view>
                        <text class="when">{{ submitTime(row) }} · 版本 {{ traceFor(row).version }}</text>
                      </view>
                    </view>
                    <text v-if="group.key === 'old'" class="period-warning">旧周期 · 请逐条回应</text>
                    <text class="checkin-text" :class="{ 'is-empty': !row.content }">{{ row.content || "（未填写文字）" }}</text>
                    <image v-if="isRecordImageMedia(row)" class="media-tile" :src="row.media_url" mode="aspectFill" @click="previewMedia(row)" />
                    <text v-else-if="row.media_url || row.media_file_id" class="neutral-note">历史附件暂不展示</text>
                    <view v-if="traceFor(row).key !== 'submitted' && hasPreviousResponse(row)" class="trace-box" :class="traceClass(traceFor(row).key)">
                      <text class="trace-title">{{ traceFor(row).label }} · 旧回应已移入历史</text>
                      <view v-for="item in (row.history_summary || []).slice(0, 3)" :key="item.id" class="trace-event">
                        <text>版本 {{ item.version }} · {{ historyEventLabel(item.event_type) }}</text>
                        <text>{{ item.actor || "家长" }} · {{ formatCommentTime(item.event_at) }}</text>
                      </view>
                    </view>
                    <view class="row-actions">
                      <view class="primary-action" @click="openComposer(row)">回应{{ row.student?.name || "幼儿" }}</view>
                      <view v-if="Number(row.history_total || 0) > 1" class="text-action" @click="openHistory(row)">查看历史</view>
                    </view>
                  </view>
                </view>
              </view>
            </view>

            <view v-else class="checkin-list">
              <view v-for="row in detail.rows" :key="row.id" class="checkin">
                <view class="checkin-head">
                  <view class="avatar"><text>{{ initialOf(row.student?.name) }}</text></view>
                  <view class="who">
                    <view class="who-line">
                      <text class="who-name">{{ row.student?.name || `幼儿 ${row.student_id}` }}</text>
                      <text class="trace-tag" :class="traceClass(traceFor(row).key)">{{ traceFor(row).label }}</text>
                    </view>
                    <text class="when">{{ submitTime(row) }} · 版本 {{ traceFor(row).version }}</text>
                  </view>
                </view>

                <view v-if="row.withdrawn_at" class="trace-box is-withdrawn">
                  <text class="trace-title">家长已撤回 · 不计入当前统计</text>
                  <text class="trace-time">{{ formatCommentTime(row.withdrawn_at) }}</text>
                </view>

                <text class="checkin-text" :class="{ 'is-empty': !row.content }">{{ row.content || "（未填写文字）" }}</text>
                <image v-if="isRecordImageMedia(row)" class="media-tile" :src="row.media_url" mode="aspectFill" @click="previewMedia(row)" />
                <text v-else-if="row.media_url || row.media_file_id" class="neutral-note">历史附件暂不展示</text>

                <view v-if="traceFor(row).key !== 'submitted' && !row.withdrawn_at && hasPreviousResponse(row)" class="trace-box is-modified">
                  <text class="trace-title">{{ traceFor(row).label }} · 旧回应已移入历史</text>
                  <view v-for="item in (row.history_summary || []).slice(0, 3)" :key="item.id" class="trace-event">
                    <text>版本 {{ item.version }} · {{ historyEventLabel(item.event_type) }}</text>
                    <text>{{ item.actor || "家长" }} · {{ formatCommentTime(item.event_at) }}</text>
                  </view>
                </view>

                <view v-if="tab === 'responded' && currentResponseOf(row)" class="response-block">
                  <view class="response-head">
                    <text class="response-label">你的回应</text>
                    <text class="response-time">{{ formatCommentTime(currentResponseOf(row).created_at) }}</text>
                  </view>
                  <view class="response-main">
                    <text class="response-sticker">{{ stickerGlyph(currentResponseOf(row).sticker_key) }}</text>
                    <text class="response-text">{{ stickerLabel(currentResponseOf(row).sticker_key) }}</text>
                  </view>
                  <text v-if="currentResponseOf(row).content" class="response-content">{{ currentResponseOf(row).content }}</text>
                  <view v-if="currentSupplementsOf(row).length" class="supplement-list">
                    <text class="supplement-title">补充回应 {{ currentSupplementsOf(row).length }} 条</text>
                    <view v-for="item in currentSupplementsOf(row)" :key="item.id" class="supplement-item">
                      <text class="supplement-sticker">{{ stickerGlyph(item.sticker_key) }}</text>
                      <text class="supplement-content">{{ item.content || stickerLabel(item.sticker_key) }}</text>
                    </view>
                  </view>
                  <view class="text-action" @click="openComposer(row, 'supplement')">补充回应</view>
                </view>
                <view v-else-if="tab === 'responded'" class="neutral-note">该回应为历史格式，暂不展示</view>

                <view class="row-actions">
                  <view v-if="Number(row.history_total || 0) > 1 || traceFor(row).key !== 'submitted'" class="text-action" @click="openHistory(row)">
                    查看全部历史（{{ Number(row.history_total || 0) }}）
                  </view>
                </view>
              </view>
            </view>
          </template>
        </template>
        </template>

        <view v-if="detail.task.id" class="settings">
          <view class="settings-cell" @click="goEdit">
            <text class="settings-label">编辑任务</text>
            <text class="settings-value">{{ structureLocked ? "有提交，结构已锁定" : "查看任务设置" }}</text>
            <text class="chev">›</text>
          </view>
          <button v-if="!isEmpty" class="settings-cell" open-type="share" :disabled="!sharePoster">
            <text class="settings-label">分享任务</text>
            <text class="settings-value">{{ sharePoster ? "扫码打开家长端" : "海报生成中…" }}</text>
            <text class="chev">›</text>
          </button>
          <view v-if="!isEmpty" class="settings-cell" @click="shareTaskCard">
            <text class="settings-label">保存海报</text>
            <text class="settings-value">{{ shareBusy ? "生成中…" : "转发兜底" }}</text>
            <text class="chev">›</text>
          </view>
        </view>
      </template>
    </view>

    <view v-for="(composer, composerIndex) in composerSheets" :key="composerIndex" class="sheet-layer">
      <view class="sheet-mask" @click="closeComposer" @touchmove.stop.prevent />
      <view class="sheet">
        <view class="sheet-grab" />
        <view class="sheet-head">
          <view>
            <text class="sheet-title">{{ composerMode === "supplement" ? "补充回应" : `回应${composer.name}` }}</text>
            <text class="sheet-sub">贴纸 + 文字 · 文字最多 100 字</text>
          </view>
          <view class="sheet-close" @click="closeComposer">×</view>
        </view>
        <view class="sheet-body">
          <view class="sticker-grid">
            <view
              v-for="item in SUPPLEMENT_STICKERS"
              :key="item.key"
              class="sticker-option"
              :class="{ 'is-selected': selectedSticker === item.key }"
              @click="selectSticker(item.key)"
            >
              <text class="sticker-glyph">{{ stickerGlyph(item.key) }}</text>
              <text class="sticker-label">{{ item.label }}</text>
            </view>
          </view>
          <textarea
            class="response-input"
            :value="composer.content"
            maxlength="100"
            placeholder="写一句具体的话（选填）"
            @input="onResponseInput"
          />
          <view class="input-meta">
            <text v-if="composer.error" class="form-error">{{ composer.error }}</text>
            <text v-else class="form-hint">{{ composerMode === "supplement" ? "补充回应不发通知" : "回应后会通知家长" }}</text>
            <text class="counter">{{ composer.content.length }}/100</text>
          </view>
        </view>
        <view class="sheet-footer">
          <view class="footer-btn secondary" @click="closeComposer">取消</view>
          <view
            class="footer-btn primary"
            :class="{ 'is-busy': responding, 'is-disabled': !selectedSticker }"
            :aria-disabled="!selectedSticker || responding"
            @click="submitResponse"
          >
            {{ responding ? "发送中…" : "发送回应" }}
          </view>
        </view>
      </view>
    </view>

    <view v-for="(sheet, sheetIndex) in historySheets" :key="sheetIndex" class="sheet-layer">
      <view class="sheet-mask" @click="closeHistory" @touchmove.stop.prevent />
      <view class="sheet is-history">
        <view class="sheet-grab" />
        <view class="sheet-head">
          <view>
            <text class="sheet-title">版本历史</text>
            <text class="sheet-sub">{{ sheet.name }} · 共 {{ sheet.total }} 条</text>
          </view>
          <view class="sheet-close" @click="closeHistory">×</view>
        </view>
        <scroll-view scroll-y class="history-body">
          <view v-if="historyLoading" class="history-state">历史加载中…</view>
          <view v-else-if="sheet.error" class="history-state is-error" @click="loadHistory(historyPage)">{{ sheet.error }}，点击重试</view>
          <view v-else-if="historyItems.length === 0" class="history-state">暂无历史</view>
          <template v-else>
            <view v-for="item in sheet.items" :key="item.id" class="history-item">
            <view class="history-head">
              <text class="history-version">版本 {{ item.version }}</text>
              <text class="history-event">{{ historyEventLabel(item.event_type) }}</text>
            </view>
            <text class="history-meta">{{ item.actor || "家长" }} · {{ formatCommentTime(item.event_at) }}</text>
            <text v-if="item.content" class="history-content">{{ item.content }}</text>
            <image v-if="isRecordImageMedia(item)" class="history-media" :src="item.media_url" mode="aspectFill" @click="previewMedia(item)" />
            <text v-else-if="item.media_url || item.media_file_id" class="neutral-note">历史附件暂不展示</text>
            <view v-if="responseOf(item)" class="history-response">
              <text class="history-response-label">当时回应</text>
              <view class="response-main">
                <text class="response-sticker">{{ stickerGlyph(responseOf(item).sticker_key) }}</text>
                <text class="response-text">{{ stickerLabel(responseOf(item).sticker_key) }}</text>
              </view>
              <text v-if="responseOf(item).content" class="response-content">{{ responseOf(item).content }}</text>
            </view>
            <view v-if="supplementsOf(item).length" class="supplement-list">
              <text class="supplement-title">当时补充 {{ supplementsOf(item).length }} 条</text>
              <view v-for="sp in supplementsOf(item)" :key="sp.id" class="supplement-item">
                <text class="supplement-sticker">{{ stickerGlyph(sp.sticker_key) }}</text>
                <text class="supplement-content">{{ sp.content || stickerLabel(sp.sticker_key) }}</text>
              </view>
            </view>
          </view>
          </template>
        </scroll-view>
        <view class="history-pager">
          <view class="pager-btn" :class="{ 'is-disabled': historyPage <= 1 || historyLoading }" @click="loadHistory(historyPage - 1)">上一页</view>
          <text>{{ historyPage }} / {{ historyPageCount }}</text>
          <view class="pager-btn" :class="{ 'is-disabled': historyPage >= historyPageCount || historyLoading }" @click="loadHistory(historyPage + 1)">下一页</view>
        </view>
      </view>
    </view>

    <!-- 分享海报使用离屏 Canvas；尺寸与 task-share.mjs 的 750px 设计稿一致。 -->
    <canvas
      canvas-id="task-share-canvas"
      id="task-share-canvas"
      style="position: fixed; left: -2000px; top: 0; width: 750px; height: 1320px;"
    />
    <template #bottom>
      <view class="gesture-inset" aria-hidden="true" />
    </template>
  </PageShell>
</template>

<style scoped lang="scss">
.gesture-inset {
  height: env(safe-area-inset-bottom);
  background: $color-identity-canvas-light;
  pointer-events: none;
}

.page {
  display: flex;
  flex-direction: column;
  gap: $spacing-md;
  padding-bottom: $spacing-xl;
}

.page-head {
  display: flex;
  align-items: center;
  gap: $spacing-md;
}

.back {
  width: $component-input-height;
  height: $component-input-height;
  flex: none;
  display: flex;
  align-items: center;
  justify-content: center;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-3xl;
  line-height: 1;
}

.head-copy {
  min-width: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: $spacing-xs;
}

.head-sub {
  color: $color-identity-dna-ink-mid;
  font-size: $typography-font-size-sm;
  line-height: 1.4;
}

.hero,
.stats-card,
.checkin,
.settings,
.state-panel,
.skeleton-card {
  padding: $spacing-md $component-page-padding-x;
  border: 1rpx solid $color-identity-dna-hair-soft;
  border-radius: $border-radius-dna-card;
  background: $color-identity-dna-card;
  box-shadow: none;
}

.hero-chips,
.hero-meta,
.hero-learning,
.hero-requirements {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: $spacing-sm;
}

.chip {
  min-height: calc(#{$component-input-height} / 2);
  padding: 0 $spacing-sm;
  display: inline-flex;
  align-items: center;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  background: $color-identity-dna-card-soft;
  color: $color-identity-dna-ink-mid;
  font-size: $typography-font-size-xs;
  font-weight: $typography-font-weight-semibold;
}

.chip-live {
  background: $color-identity-dna-sage-soft;
  color: $color-identity-dna-pine;
}

.chip-ended {
  background: $color-identity-dna-card-soft;
  color: $color-identity-dna-ink-mid;
}

.chip-frequency {
  background: $color-identity-dna-sage-soft;
  color: $color-identity-dna-pine;
}

.hero-title {
  display: block;
  margin-top: $spacing-md;
  color: $color-identity-dna-pine;
  font-family: $typography-font-family-serif;
  font-size: calc($typography-font-size-h1 / 2rpx * 1px);
  font-weight: $typography-font-weight-normal;
  line-height: 1.35;
  overflow-wrap: anywhere;
}

.hero-meta {
  margin-top: $spacing-sm;
  color: $color-identity-dna-ink-mid;
  font-size: $typography-font-size-xs;
  line-height: 1.5;
}

.meta-dot {
  color: $color-identity-dna-ink-bone;
}

.hero-desc {
  display: block;
  margin-top: $spacing-md;
  color: $color-identity-dna-pine-soft;
  font-size: $typography-font-size-base;
  line-height: 1.6;
  overflow-wrap: anywhere;
}

.hero-learning,
.hero-requirements {
  align-items: flex-start;
  margin-top: $spacing-md;
  color: $color-identity-dna-pine-soft;
  font-size: $typography-font-size-sm;
  line-height: 1.55;
}

.hero-learning-label {
  flex: none;
  padding: 0 $spacing-xs;
  border-radius: $border-radius-sm;
  background: $color-identity-dna-sage-soft;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-xs;
  font-weight: $typography-font-weight-semibold;
}

.hero-learning-text {
  min-width: 0;
  overflow-wrap: anywhere;
}

.stats-card {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: $spacing-md;
}

.stat {
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: $spacing-xs;
}

.stat-num {
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-2xl;
  font-weight: $typography-font-weight-bold;
  line-height: 1.2;
}

.stat-label {
  color: $color-identity-dna-ink-mid;
  font-size: $typography-font-size-xs;
}

.stats-foot {
  grid-column: 1 / -1;
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: $spacing-sm;
  padding-top: $spacing-md;
  border-top: 1rpx solid $color-identity-dna-hair-soft;
  color: $color-identity-dna-ink-mid;
  font-size: $typography-font-size-xs;
  line-height: 1.5;
}

.tabs {
  display: flex;
  gap: $spacing-xs;
  padding: $spacing-xs;
  border: 1rpx solid $color-identity-dna-hair-soft;
  border-radius: $border-radius-dna-card;
  background: $color-identity-dna-card;
}

.tab {
  flex: 1;
  min-width: 0;
  min-height: $component-input-height;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: $spacing-xs;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  color: $color-identity-dna-ink-mid;
  font-size: $typography-font-size-sm;
  font-weight: $typography-font-weight-medium;
}

.tab.is-active {
  background: $color-identity-dna-sage-soft;
  color: $color-identity-dna-pine;
  font-weight: $typography-font-weight-semibold;
}

.tab-count {
  // 数字胶囊为局部尺寸，tokens 暂无对应项。
  min-width: 32rpx;
  padding: 0 $spacing-xs;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  background: $color-identity-dna-card-soft;
  font-size: $typography-font-size-xs;
  line-height: 1.5;
  text-align: center;
}

.queue-groups,
.checkin-list,
.skeleton-view {
  display: flex;
  flex-direction: column;
  gap: $spacing-lg;
}

.group-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: $spacing-sm;
  color: $color-identity-dna-ink-mid;
  font-size: $typography-font-size-sm;
}

.group-title {
  color: $color-identity-dna-pine-soft;
  font-weight: $typography-font-weight-semibold;
}

.checkin {
  display: flex;
  flex-direction: column;
  gap: $spacing-sm;
}

.checkin-head {
  display: flex;
  align-items: center;
  gap: $spacing-md;
}

.avatar {
  width: $component-avatar-sm;
  height: $component-avatar-sm;
  flex: none;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  background: $color-identity-dna-sage-soft;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-md;
  font-weight: $typography-font-weight-semibold;
}

.who {
  min-width: 0;
  flex: 1;
}

.who-line {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: $spacing-sm;
}

.who-name {
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-lg;
  font-weight: $typography-font-weight-semibold;
}

.trace-tag {
  padding: 0 $spacing-xs;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  background: $color-identity-dna-card-soft;
  color: $color-identity-dna-ink-mid;
  font-size: $typography-font-size-xs;
  line-height: 1.6;
}

.trace-tag.is-modified {
  background: $color-identity-dna-marigold-soft;
  color: $color-identity-dna-pine;
}

.trace-tag.is-pending {
  background: $color-identity-dna-sage-soft;
  color: $color-identity-dna-pine;
}

.trace-tag.is-withdrawn {
  background: $color-identity-dna-danger-soft;
  color: $color-identity-dna-danger;
}

.when {
  display: block;
  margin-top: $spacing-xs;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-xs;
  line-height: 1.5;
}

.period-warning {
  align-self: flex-start;
  padding: $spacing-xs $spacing-sm;
  border-radius: $border-radius-lg;
  background: $color-identity-dna-marigold-soft;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-xs;
  font-weight: $typography-font-weight-semibold;
}

.checkin-text {
  color: $color-identity-dna-pine-soft;
  font-size: $typography-font-size-md;
  line-height: 1.65;
  overflow-wrap: anywhere;
}

.checkin-text.is-empty {
  color: $color-identity-dna-ink-mid;
  font-size: $typography-font-size-base;
}

.media-tile,
.history-media {
  // 单张提交照片使用局部固定方形，tokens 暂无对应项。
  width: 240rpx;
  height: 240rpx;
  border-radius: $component-card-radius;
  background: $color-identity-dna-card-soft;
}

.trace-box {
  display: flex;
  flex-direction: column;
  gap: $spacing-sm;
  padding: $spacing-md;
  border-radius: $border-radius-lg;
  background: $color-identity-dna-card-soft;
}

.trace-box.is-modified {
  background: $color-identity-dna-marigold-soft;
}

.trace-box.is-withdrawn {
  background: $color-identity-dna-danger-soft;
}

.trace-title,
.trace-time,
.trace-event {
  color: $color-identity-dna-pine-soft;
  font-size: $typography-font-size-sm;
  line-height: 1.5;
}

.trace-title {
  font-weight: $typography-font-weight-semibold;
}

.trace-event {
  display: flex;
  flex-direction: column;
  gap: $spacing-xs;
  color: $color-identity-dna-ink-mid;
  font-size: $typography-font-size-xs;
}

.row-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: $spacing-md;
}

.primary-action,
.state-action {
  min-height: $component-input-height;
  padding: 0 $spacing-lg;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  background: $color-identity-dna-pine;
  color: $color-identity-dna-bone;
  font-family: inherit;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-semibold;
  line-height: 1.5;
}

.text-action {
  min-height: $component-input-height;
  display: flex;
  align-items: center;
  color: $color-identity-dna-sage-deep;
  font-size: $typography-font-size-sm;
  font-weight: $typography-font-weight-semibold;
}

.response-block {
  display: flex;
  flex-direction: column;
  gap: $spacing-md;
  padding: $spacing-md;
  border-radius: $border-radius-lg;
  background: $color-identity-dna-card-soft;
}

.closed-card {
  display: flex;
  flex-direction: column;
  gap: $spacing-md;
  padding: $spacing-lg $component-page-padding-x;
  border: 1rpx solid $color-identity-dna-sage-deep;
  border-radius: $border-radius-dna-card;
  background: $color-identity-dna-sage-pale;
}

.closed-success {
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-xl;
  font-weight: $typography-font-weight-semibold;
}

.supplement-badge {
  align-self: flex-start;
  padding: 0 $spacing-sm;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  background: $color-identity-dna-sage-deep;
  color: $color-identity-dna-card;
  font-size: $typography-font-size-xs;
  font-weight: $typography-font-weight-semibold;
  line-height: 1.8;
}

.closed-copy {
  color: $color-identity-dna-pine-soft;
  font-size: $typography-font-size-base;
  line-height: 1.6;
}

.closed-actions {
  display: flex;
  flex-direction: column;
  gap: $spacing-sm;
}

.share-landing {
  margin-top: $spacing-xl;
}

.response-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: $spacing-md;
  color: $color-identity-dna-ink-mid;
  font-size: $typography-font-size-xs;
}

.response-main {
  display: flex;
  align-items: center;
  gap: $spacing-sm;
}

.response-sticker,
.supplement-sticker {
  color: $color-identity-dna-sage-deep;
  font-family: remixicon;
  font-size: $typography-font-size-2xl;
}

.response-text,
.response-content,
.supplement-content {
  color: $color-identity-dna-pine-soft;
  font-size: $typography-font-size-base;
  line-height: 1.6;
  overflow-wrap: anywhere;
}

.response-text {
  font-weight: $typography-font-weight-semibold;
}

.supplement-list {
  display: flex;
  flex-direction: column;
  gap: $spacing-sm;
}

.supplement-title {
  color: $color-identity-dna-ink-mid;
  font-size: $typography-font-size-xs;
}

.supplement-item {
  display: flex;
  align-items: flex-start;
  gap: $spacing-sm;
}

.supplement-sticker {
  flex: none;
  font-size: $typography-font-size-lg;
}

.neutral-note {
  color: $color-identity-dna-ink-mid;
  font-size: $typography-font-size-sm;
}

.settings {
  padding: 0;
  overflow: hidden;
}

.settings-cell {
  font-size: calc($typography-font-size-2xl / 2rpx * 1px);
  // 设置行高度为局部排版值。
  width: 100%;
  min-height: 104rpx;
  padding: $spacing-md $spacing-lg;
  display: flex;
  align-items: center;
  gap: $spacing-md;
  border: 0;
  border-bottom: 1rpx solid $color-identity-dna-hair-soft;
  background: transparent;
  font-family: inherit;
  line-height: 1.5;
  text-align: left;
}

.settings-cell::after,
.state-action::after {
  border: none;
}

.settings-cell:last-child {
  border-bottom: none;
}

.settings-label {
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-md;
  font-weight: $typography-font-weight-medium;
}

.settings-value {
  margin-left: auto;
  color: $color-identity-dna-ink-mid;
  font-size: $typography-font-size-xs;
  text-align: right;
}

.chev {
  flex: none;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-lg;
}

.state-panel {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: $spacing-md;
  text-align: center;
}

.state-title {
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-xl;
  font-weight: $typography-font-weight-semibold;
}

.state-desc {
  color: $color-identity-dna-ink-mid;
  font-size: $typography-font-size-base;
  line-height: 1.6;
}

.state-actions {
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: $spacing-sm;
}

.state-action.is-secondary {
  border: 1rpx solid $color-identity-dna-hair;
  background: $color-identity-dna-card;
  color: $color-identity-dna-pine-soft;
}

.text-link {
  min-height: $component-input-height;
  display: flex;
  align-items: center;
  color: $color-identity-dna-sage-deep;
  font-size: $typography-font-size-sm;
  font-weight: $typography-font-weight-semibold;
}

.error-strip {
  padding: $spacing-md $spacing-lg;
  border-radius: $border-radius-lg;
  background: $color-identity-dna-danger-soft;
  color: $color-identity-dna-danger;
  font-size: $typography-font-size-sm;
  line-height: 1.5;
}

.skeleton-card {
  display: flex;
  flex-direction: column;
  gap: $spacing-md;
}

.skeleton-stats {
  display: flex;
  gap: $spacing-sm;
}

.sk {
  display: block;
  height: $spacing-lg;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  background: $color-identity-dna-card-soft;
  animation: sk-pulse 1.3s $animation-easing-default infinite;
}

.sk-stat {
  flex: 1;
  // 统计骨架高度为局部布局值。
  height: 120rpx;
  background: $color-identity-dna-card;
}

.sk-title {
  width: 62%;
  // 标题骨架高度为局部布局值。
  height: 40rpx;
}

.sk-short {
  width: 68%;
}

.sheet-layer {
  position: fixed;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  // 页面内弹层层级为局部值。
  z-index: 100;
  display: flex;
  align-items: flex-end;
}

.sheet-mask {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  background: $color-identity-dna-pine;
  // 遮罩透明度为局部视觉值。
  opacity: 0.44;
}

.sheet {
  position: relative;
  width: 100%;
  max-height: 86vh;
  display: flex;
  flex-direction: column;
  border-radius: $border-radius-2xl $border-radius-2xl 0 0;
  background: $color-identity-dna-card;
  box-shadow: none;
}

.sheet.is-history {
  max-height: 90vh;
}

.sheet-grab {
  // 弹层拉手为局部固定尺寸。
  width: 72rpx;
  height: 8rpx;
  margin: $spacing-md auto 0;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  background: $color-identity-dna-hair;
}

.sheet-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: $spacing-md;
  padding: $spacing-md $spacing-lg;
  border-bottom: 1rpx solid $color-identity-dna-hair-soft;
}

.sheet-title {
  display: block;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-xl;
  font-weight: $typography-font-weight-semibold;
}

.sheet-sub {
  display: block;
  margin-top: $spacing-xs;
  color: $color-identity-dna-ink-mid;
  font-size: $typography-font-size-sm;
  line-height: 1.5;
}

.sheet-close {
  width: $component-input-height;
  height: $component-input-height;
  flex: none;
  display: flex;
  align-items: center;
  justify-content: center;
  color: $color-identity-dna-pine-soft;
  font-size: $typography-font-size-2xl;
}

.sheet-body {
  padding: $spacing-lg;
}

.sticker-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: $spacing-sm;
}

.sticker-option {
  // 贴纸选项高度为局部触控尺寸。
  min-height: 120rpx;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: $spacing-xs;
  border: 1rpx solid $color-identity-dna-hair;
  border-radius: $border-radius-lg;
  background: $color-identity-dna-card-soft;
  color: $color-identity-dna-pine-soft;
}

.sticker-option.is-selected {
  border-color: $color-identity-dna-sage-deep;
  background: $color-identity-dna-sage-soft;
  color: $color-identity-dna-pine;
}

.sticker-glyph {
  font-family: remixicon;
  font-size: $typography-font-size-2xl;
}

.sticker-label {
  font-size: $typography-font-size-xs;
}

.response-input {
  // 回应输入区高度为局部排版值。
  width: 100%;
  box-sizing: border-box;
  min-height: 180rpx;
  margin-top: $spacing-lg;
  padding: $spacing-md;
  border: 1rpx solid $color-identity-dna-hair;
  border-radius: $border-radius-lg;
  background: $color-identity-dna-card-soft;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-md;
  line-height: 1.6;
}

.input-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: $spacing-md;
  margin-top: $spacing-sm;
  color: $color-identity-dna-ink-mid;
  font-size: $typography-font-size-xs;
}

.form-error {
  color: $color-identity-dna-danger;
}

.form-hint {
  color: $color-identity-dna-ink-mid;
}

.sheet-footer {
  display: flex;
  gap: $spacing-md;
  padding: $spacing-md $spacing-lg calc(#{$spacing-lg} + env(safe-area-inset-bottom));
  border-top: 1rpx solid $color-identity-dna-hair;
}

.footer-btn {
  flex: 1;
  min-height: $component-input-height;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  font-size: $typography-font-size-md;
  font-weight: $typography-font-weight-semibold;
}

.footer-btn.primary {
  background: $color-identity-dna-pine;
  color: $color-identity-dna-bone;
}

.footer-btn.secondary {
  border: 1rpx solid $color-identity-dna-hair;
  background: $color-identity-dna-card;
  color: $color-identity-dna-pine-soft;
}

.footer-btn.is-busy {
  // 忙碌态透明度为局部视觉值。
  opacity: 0.6;
}

.footer-btn.is-disabled {
  opacity: 0.45;
  pointer-events: none;
}

.history-body {
  box-sizing: border-box;
  width: 100%;
  flex: 1;
  min-height: 0;
  max-height: 62vh;
}

.history-item:first-child {
  margin-top: $spacing-lg;
}

.history-state {
  padding: $spacing-xl 0;
  color: $color-identity-dna-ink-mid;
  font-size: $typography-font-size-base;
  text-align: center;
}

.history-state.is-error {
  color: $color-identity-dna-danger;
}

.history-item {
  margin-left: $spacing-lg;
  margin-right: $spacing-lg;
  display: flex;
  flex-direction: column;
  gap: $spacing-sm;
  padding: $spacing-md;
  margin-bottom: $spacing-md;
  border-radius: $border-radius-lg;
  background: $color-identity-dna-card-soft;
}

.history-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: $spacing-md;
}

.history-version {
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-semibold;
}

.history-event {
  padding: 0 $spacing-xs;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  background: $color-identity-dna-card;
  color: $color-identity-dna-sage-deep;
  font-size: $typography-font-size-xs;
}

.history-meta {
  color: $color-identity-dna-ink-mid;
  font-size: $typography-font-size-xs;
  line-height: 1.5;
}

.history-content {
  color: $color-identity-dna-pine-soft;
  font-size: $typography-font-size-base;
  line-height: 1.6;
  overflow-wrap: anywhere;
}

.history-response {
  display: flex;
  flex-direction: column;
  gap: $spacing-sm;
  padding-top: $spacing-sm;
  border-top: 1rpx solid $color-identity-dna-hair;
}

.history-response-label {
  color: $color-identity-dna-ink-mid;
  font-size: $typography-font-size-xs;
}

.history-pager {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: $spacing-md;
  padding: $spacing-md $spacing-lg calc(#{$spacing-md} + env(safe-area-inset-bottom));
  border-top: 1rpx solid $color-identity-dna-hair;
  color: $color-identity-dna-ink-mid;
  font-size: $typography-font-size-sm;
}

.pager-btn {
  min-height: $component-input-height;
  padding: 0 $spacing-lg;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  background: $color-identity-dna-card-soft;
  color: $color-identity-dna-pine-soft;
}

.pager-btn.is-disabled {
  color: $color-identity-dna-ink-bone;
}

@keyframes sk-pulse {
  0%, 100% { opacity: 0.55; }
  50% { opacity: 1; }
}
</style>
