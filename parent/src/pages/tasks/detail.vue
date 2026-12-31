<script setup>
import { computed, nextTick, ref } from "vue"
import { onLoad, onShow, onHide, onUnload } from "@dcloudio/uni-app"
import { getCurrentStudentId, setCurrentStudentId } from "@/utils/currentStudent"
import { getToken } from "@/utils/auth"
import { parentSession } from "@/utils/dedicatedSession.mjs"
import { parseSceneTaskId } from "@/utils/taskScene"
import { fetchParentHomeOverview, switchStudent } from "@/api/parent-home"
import { ensureLogin } from "@/utils/login"
import { uploadFile } from "@/api/http"
import config from "@/config/env"
import {
  formatCommentTime,
  formatDateLabel,
  formatRecordTime
} from "@/utils/time"
import { frequencyLabel } from "@/utils/tasks"
import {
  buildNewCheckinPayload,
  buildVersionedPayload,
  businessDateFromTask,
  childLabelFromOverview,
  createTaskBindReturnRefresh,
  createTaskRequestGuard,
  currentTaskResponses,
  emptyTaskForm,
  historyResponse,
  historySupplements,
  isRecordTask,
  isTaskImageMedia,
  resolveTaskForm,
  responseTeacherName,
  submissionError,
  submissionMode,
  submissionTimestamp,
  taskSticker,
  shouldShowHistory,
  taskDetailDisplayState,
  taskDetailLoadErrorDecision,
  taskStatus,
  taskWaitingHelper
} from "@/utils/taskRecord.mjs"
import {
  checkinTask,
  fetchCheckinRevisions,
  fetchTaskDetail,
  markTaskRead,
  resubmitCheckin,
  taskSelectionKey,
  updateCheckin,
  withdrawCheckin,
  withStudentScope
} from "@/api/parent-task"
import DnaPage from "@/dna/DnaPage.vue"
import DnaCard from "@/dna/DnaCard.vue"
import DnaButton from "@/dna/DnaButton.vue"
import DnaStateBlock from "@/dna/DnaStateBlock.vue"
import { createMediaErrorHandler } from "@/utils/mediaRefresh"

const detail = ref({})
const taskId = ref(0)
const currentSid = ref(0)
const linkedStudentId = ref(0)
const childLabel = ref("当前孩子")
const businessDate = ref("")
const loading = ref(true)
const retrying = ref(false)
const loadError = ref("")
const unbound = ref(false)
const missing = ref(false)
const wrongChildLink = ref(false)
const hadUnreadResponse = ref(false)
const hadUnreadSupplement = ref(false)

const history = ref([])
const historyTotal = ref(0)
const historyPage = ref(0)
const historyExpanded = ref(false)
const historyLoading = ref(false)
const historyError = ref("")

const formContent = ref("")
const formMediaId = ref(0)
const formMediaPreview = ref("")
const originalMediaId = ref(0)
const mediaChanged = ref(false)
const uploading = ref(false)
const submitting = ref(false)
const withdrawing = ref(false)
const switchingChild = ref(false)
const withdrawConfirm = ref(false)
const editing = ref(false)
const formError = ref("")
const requestGuard = createTaskRequestGuard()
const bindReturnRefresh = createTaskBindReturnRefresh()
let loadSeq = 0
let hidden = false
let pendingLoad = null
let resumeMedia = null
let displayedKey = taskSelectionKey()
let sessionInvalidated = false
let stopSessionInvalidation

function clearPendingMedia() {
  resumeMedia = null
  if (uploading.value) {
    uploading.value = false
    uni.hideLoading()
  }
}

function invalidateChildRequests() {
  requestGuard.invalidate()
  submitting.value = false
  withdrawing.value = false
  historyLoading.value = false
  withdrawConfirm.value = false
  clearPendingMedia()
}

function invalidateReadRequests() {
  // 保留表单的同孩刷新不取消正在选取的照片，选择器自身还核对提交编号。
  requestGuard.invalidateKinds(["history"])
  historyLoading.value = false
}

function childRequestContext(extra = {}) {
  return {
    studentId: currentSid.value,
    taskId: taskId.value,
    checkinId: currentCheckin.value?.id || 0,
    ...extra
  }
}

const onMediaError = createMediaErrorHandler(() => {
  if (!hidden && !switchingChild.value && taskId.value) loadData(taskId.value, { keepView: true, preserveForm: true })
})

const currentCheckin = computed(() => detail.value.current_checkin || null)
const submissionEventLabel = computed(() => {
  const checkin = currentCheckin.value
  if (!checkin?.id || !checkin.version || checkin.withdrawn || !detail.value.submitted_current_period) return ""
  const revision = detail.value.history_summary?.find(row =>
    row.check_in_id === checkin.id && row.version === checkin.version
  )
  if (revision?.event_type === "modified") return "已修改"
  return revision?.event_type === "resubmitted" ? "已重新提交" : ""
})
const requirements = computed(() => Array.isArray(detail.value.requirements) ? detail.value.requirements : [])
const responses = computed(() => currentTaskResponses(detail.value, detail.value.responses))
const status = computed(() => taskStatus(detail.value, businessDate.value))
const mode = computed(() => submissionMode(detail.value, businessDate.value))
const isEnded = computed(() => Number(detail.value.status) === 0)
const isRecord = computed(() => isRecordTask(detail.value))
const showCompose = computed(() => Boolean(mode.value) && (mode.value !== "modify" || editing.value))
const showSubmission = computed(() => Boolean(currentCheckin.value) && !showCompose.value &&
  Boolean(detail.value.submitted_current_period) && !currentCheckin.value.withdrawn)
const showClosedMissing = computed(() => isEnded.value &&
  (!detail.value.submitted_current_period || Boolean(currentCheckin.value?.withdrawn)))
const showHistory = computed(() => shouldShowHistory(historyTotal.value, detail.value))
const historyRows = computed(() => historyExpanded.value ? history.value : (detail.value.history_summary || []))
const historyHasMore = computed(() => historyExpanded.value && history.value.length < historyTotal.value)
const showHistoryButton = computed(() => showHistory.value && (!historyExpanded.value || historyHasMore.value))
const childMismatch = computed(() => Boolean(linkedStudentId.value) && Boolean(currentSid.value) && linkedStudentId.value !== currentSid.value)
const teacherName = computed(() => detail.value.creator?.nickname || "任务老师")
const feedbackTitle = computed(() => {
  const name = String(responses.value[0]?.teacher?.nickname || "").trim()
  return name ? `${name}的回应` : "老师的回应"
})
const canModify = computed(() => Boolean(detail.value.can_modify) && mode.value === "modify")
const canWithdraw = computed(() => Boolean(detail.value.can_withdraw) && Boolean(currentCheckin.value) && !currentCheckin.value.withdrawn)
const needsMediaChoice = computed(() => !mediaChanged.value && !formMediaPreview.value && originalMediaId.value > 0)
const canSubmit = computed(() => !submitting.value && !uploading.value && !needsMediaChoice.value && !submissionError({
  content: formContent.value,
  mediaFileId: formMediaId.value
}))
const contentCount = computed(() => Array.from(formContent.value || "").length)
const formTitle = computed(() => {
  if (editing.value || mode.value === "modify") return "修改提交"
  if (mode.value === "resubmit") return "重新提交"
  if (mode.value === "late") return "补交记录"
  return "提交记录"
})
const formStatus = computed(() => {
  if (editing.value) return "修改中"
  if (mode.value === "late") return "可补交"
  if (mode.value === "resubmit") return "重新提交"
  return "待提交"
})
const submitLabel = computed(() => {
  if (submitting.value) return "提交中…"
  if (editing.value) return "保存修改"
  if (mode.value === "resubmit") return "重新提交"
  if (mode.value === "late") return "提交补交"
  return "提交"
})
const formNote = computed(() => {
  if (mode.value === "late") return "任务已结束，老师允许补交；提交后老师会看到。"
  if (mode.value === "resubmit") return "重新提交后，老师会看到最新内容；旧回应保留在历史中。"
  if (mode.value === "modify") return "保存后回到等老师看到，旧回应保留在历史中。"
  return "提交后老师会看到；截止前可以修改或撤回。"
})
const waitingHelper = computed(() => taskWaitingHelper(detail.value, businessDate.value))
const submissionEmptyText = computed(() => isTaskImageMedia(currentCheckin.value) ? "这次只添加了照片。" : "这次提交未填写文字。")
const viewState = computed(() => taskDetailDisplayState({
  loading: loading.value,
  retrying: retrying.value,
  hasDetail: Boolean(detail.value.id),
  loadError: loadError.value
}))
const errorTitle = computed(() => {
  if (unbound.value) return "未绑定孩子信息"
  if (wrongChildLink.value) return "请先确认要查看的孩子"
  if (missing.value) return "任务不存在或已撤回"
  return "任务加载失败"
})
const errorDesc = computed(() => {
  if (unbound.value) return "绑定孩子后即可查看和提交任务。"
  if (wrongChildLink.value) return "请在首页选择孩子，再从任务列表打开。"
  if (missing.value) return "这个任务可能已被老师撤回，或链接已失效。"
  return "网络开了小差，请稍后再试。"
})

function eventLabel(eventType) {
  const labels = {
    submitted: "提交",
    modified: "修改",
    withdrawn: "撤回",
    resubmitted: "重新提交"
  }
  return labels[eventType] || "更新"
}

function readForm() {
  return {
    formContent: formContent.value,
    formMediaId: formMediaId.value,
    formMediaPreview: formMediaPreview.value,
    originalMediaId: originalMediaId.value,
    mediaChanged: mediaChanged.value,
    formError: formError.value
  }
}

function applyTaskForm(next) {
  formContent.value = next.formContent
  formMediaId.value = next.formMediaId
  formMediaPreview.value = next.formMediaPreview
  originalMediaId.value = next.originalMediaId
  mediaChanged.value = next.mediaChanged
  formError.value = next.formError
}

function clearForm() {
  applyTaskForm(emptyTaskForm())
  editing.value = false
}

function resetForm() {
  applyTaskForm(resolveTaskForm({
    dedicated: Boolean(config.dedicated),
    form: emptyTaskForm(),
    task: detail.value,
    mode: mode.value,
    previousSid: currentSid.value,
    nextSid: currentSid.value,
    preserveForm: false
  }))
}

async function loadData(id, options = {}) {
  pendingLoad = options
  if (hidden) return
  const keepView = Boolean(options.keepView)
  const preserveForm = Boolean(options.preserveForm)
  const seq = ++loadSeq
  const active = () => !hidden && seq === loadSeq
  const previousSid = currentSid.value
  if (!keepView) loading.value = true
  loadError.value = ""
  missing.value = false
  try {
    // 微信二次转译前让登录态快照与详情数据处于同一作用域。读取失败也要走 finally。
    taskId.value = Number(id) || 0
    const key = getToken() && taskSelectionKey()
    await ensureLogin()
    if (!active()) return
    if (key && key !== taskSelectionKey()) throw new Error("任务查看范围已变化")
    const scoped = await withStudentScope(async (sid) => {
      const [task, overview] = await Promise.all([
        fetchTaskDetail(id, { student_id: sid }),
        fetchParentHomeOverview(sid).catch((err) => {
          console.warn("[tasks/detail] 获取当前孩子失败:", err?.message || err)
          return null
        })
      ])
      return { task, overview }
    }, active)
    if (!active()) return
    if (scoped && scoped.key !== taskSelectionKey()) throw new Error("任务查看范围已变化")
    const childChanged = displayedKey !== taskSelectionKey() || Number(previousSid) !== Number(scoped?.sid || 0)
    displayedKey = taskSelectionKey()
    const taskData = scoped?.result?.task?.data
    const preserveCurrentForm = preserveForm && !childChanged
    if (childChanged || !scoped || !taskData?.id || !preserveCurrentForm) invalidateChildRequests()
    else invalidateReadRequests()
    childLabel.value = "当前孩子"
    businessDate.value = ""
    if (!scoped) {
      currentSid.value = 0
      detail.value = {}
      unbound.value = true
      clearForm()
      loadError.value = "未绑定孩子信息"
      return
    }
    unbound.value = false
    currentSid.value = scoped.sid
    if (!taskData?.id) {
      detail.value = {}
      missing.value = true
      clearForm()
      loadError.value = "任务不存在或已撤回"
      return
    }
    detail.value = taskData
    const overview = scoped.result.overview?.data
    childLabel.value = childLabelFromOverview(overview, scoped.sid)
    businessDate.value = businessDateFromTask(overview, taskData)
    history.value = Array.isArray(detail.value.history_summary) ? detail.value.history_summary : []
    historyTotal.value = Number(detail.value.history_total) || history.value.length
    historyPage.value = 0
    historyExpanded.value = false
    historyError.value = ""
    hadUnreadResponse.value = Boolean(detail.value.has_unread_response)
    hadUnreadSupplement.value = Boolean(detail.value.has_unread_supplement)
    if (!preserveCurrentForm) {
      editing.value = false
      withdrawConfirm.value = false
    }
    applyTaskForm(resolveTaskForm({
      dedicated: Boolean(config.dedicated),
      form: readForm(),
      task: taskData,
      mode: submissionMode(taskData, businessDate.value),
      previousSid,
      nextSid: scoped.sid,
      preserveForm: preserveCurrentForm
    }))
    if (isRecord.value) {
      // 先退出加载态，等本次详情更新视图，再确认页面、会话和孩子仍有效。
      loading.value = false
      await nextTick()
      if (!active() || !viewState.value.showContent) return
      if (scoped.key !== taskSelectionKey()) throw new Error("任务查看范围已变化")
      markTaskRead(id, scoped.sid, active).catch((err) => {
        console.warn("[tasks/detail] 清除未读标记失败", err?.message || err)
      })
    }
  } catch (err) {
    if (seq !== loadSeq) return
    missing.value = err?.code === 40400
    const formDecision = taskDetailLoadErrorDecision({
      keepView,
      preserveForm,
      hasDetail: Boolean(detail.value.id),
      hasChild: Boolean(currentSid.value),
      sameChild: displayedKey === taskSelectionKey() && Number(previousSid) === Number(currentSid.value),
      missing: missing.value,
      unbound: unbound.value
    })
    if (!formDecision.preserveForm) invalidateChildRequests()
    if (!formDecision.preserveForm) clearForm()
    if (formDecision.clearDetail) {
      childLabel.value = "当前孩子"
      businessDate.value = ""
      detail.value = {}
    }
    console.warn("[tasks/detail] 加载失败:", err?.message || err)
    loadError.value = missing.value ? "任务不存在或已撤回" : "任务加载失败"
  } finally {
    if (active()) {
      pendingLoad = null
      loading.value = false
      retrying.value = false
    }
  }
}

async function handleRetry() {
  if (hidden || retrying.value || loading.value) return
  retrying.value = true
  await loadData(taskId.value, {
    keepView: true,
    preserveForm: Boolean(detail.value.id) && Boolean(currentSid.value)
  })
}

function goList() {
  const pages = getCurrentPages()
  const previous = pages[pages.length - 2]
  if (previous?.route === "pages/tasks/index") uni.navigateBack()
  else uni.reLaunch({ url: "/pages/tasks/index" })
}

function goBind() {
  bindReturnRefresh.mark()
  uni.navigateTo({ url: "/pages/auth/bind" })
}

let switchSeq = 0

function leaveDetail() {
  hidden = true
  loadSeq += 1
  switchSeq += 1
  if (switchingChild.value) pendingLoad = {}
  switchingChild.value = false
  retrying.value = false
}

function clearTaskDetail(sid) {
  currentSid.value = sid
  detail.value = {}
  clearForm()
}

function invalidateDetailSession() {
  sessionInvalidated = true
  leaveDetail()
  pendingLoad = null
  clearTaskDetail(0)
  childLabel.value = "当前孩子"
  businessDate.value = ""
  history.value = []
  historyTotal.value = 0
  historyPage.value = 0
  historyExpanded.value = false
  historyError.value = ""
  hadUnreadResponse.value = false
  hadUnreadSupplement.value = false
  invalidateChildRequests()
}

onHide(leaveDetail)
onUnload(() => {
  stopSessionInvalidation?.()
  leaveDetail()
  invalidateChildRequests()
})

async function switchToMessageChild() {
  const target = linkedStudentId.value
  if (hidden || !Number.isSafeInteger(target) || target <= 0 || switchingChild.value) return
  const key = taskSelectionKey()
  if (displayedKey !== key) return loadData(taskId.value)
  const ticket = ++switchSeq
  const active = () => !hidden && ticket === switchSeq && target === linkedStudentId.value &&
    key === taskSelectionKey()
  // 消息入口可在原详情完成前切换，旧详情随即失去更新和已读资格。
  loadSeq += 1
  pendingLoad = null
  retrying.value = false
  switchingChild.value = true
  loading.value = true
  invalidateChildRequests()
  clearForm()
  childLabel.value = "当前孩子"
  businessDate.value = ""
  try {
    const result = await switchStudent(target)
    if (!active()) return
    if (Number(result?.data?.current_student?.id) !== target) throw new Error("切换结果不匹配，请重试")
    setCurrentStudentId(target)
    displayedKey = taskSelectionKey()
    currentSid.value = target
    detail.value = {}
    await loadData(taskId.value)
  } catch (err) {
    if (!active() || err?.code === "SESSION_CHANGED" || err?.code === "STUDENT_SELECTION_REQUIRED") return
    uni.showToast({ title: err?.message || "切换孩子失败", icon: "none" })
    if (currentSid.value) await loadData(taskId.value)
  } finally {
    if (ticket === switchSeq) {
      switchingChild.value = false
      if (loading.value || displayedKey !== taskSelectionKey()) {
        detail.value = {}
        loading.value = false
        loadError.value = "任务加载失败"
      }
    }
  }
}

function startEdit() {
  if (!canModify.value) return
  editing.value = true
  resetForm()
  formError.value = ""
  uni.pageScrollTo({ selector: "#composeCard", duration: 200 })
}

function cancelEdit() {
  editing.value = false
  resetForm()
  if (!config.dedicated) return
  requestGuard.invalidateKinds(["media-picker", "upload"])
  clearPendingMedia()
}

async function uploadMedia(path) {
  // 同孩子保留表单刷新可能重建 current_checkin；上传只归属当前孩子与任务。
  const context = { studentId: currentSid.value, taskId: taskId.value }
  const token = requestGuard.start("upload", context)
  const isCurrent = () => requestGuard.isCurrent(token, {
    studentId: currentSid.value,
    taskId: taskId.value
  })
  const mediaSnapshot = {
    formMediaId: formMediaId.value,
    formMediaPreview: formMediaPreview.value,
    mediaChanged: mediaChanged.value
  }
  const restoreMediaSnapshot = () => {
    formMediaId.value = mediaSnapshot.formMediaId
    formMediaPreview.value = mediaSnapshot.formMediaPreview
    mediaChanged.value = mediaSnapshot.mediaChanged
  }
  uploading.value = true
  formMediaPreview.value = path
  try {
    const res = await uploadFile({
      url: config.uploadURL,
      filePath: path,
      formData: { biz_type: "task" },
      silent: true
    })
    if (!isCurrent()) return
    if (res.data?.id) {
      formMediaId.value = res.data.id
      formMediaPreview.value = path
      mediaChanged.value = formMediaId.value !== originalMediaId.value
      formError.value = ""
    } else {
      restoreMediaSnapshot()
      uni.showToast({ title: "上传失败", icon: "none" })
    }
  } catch (err) {
    if (!isCurrent()) return
    restoreMediaSnapshot()
    const message = typeof err?.code === "number" && err.code !== 0 && err.message ? err.message : "上传失败"
    uni.showToast({ title: message, icon: "none" })
  } finally {
    if (isCurrent()) {
      uploading.value = false
      uni.hideLoading()
    }
  }
}

function chooseMedia() {
  if (hidden || switchingChild.value || uploading.value || submitting.value) return
  const context = childRequestContext()
  const token = requestGuard.start("media-picker", context)
  const isCurrent = () => displayedKey === taskSelectionKey() && requestGuard.isCurrent(token, {
    studentId: currentSid.value,
    taskId: taskId.value,
    checkinId: currentCheckin.value?.id || 0
  })
  ensureLogin().then(() => {
    if (hidden || !isCurrent()) return
    uni.chooseImage({
      count: 1,
      success: (res) => {
        if (!isCurrent()) return
        const path = res.tempFilePaths?.[0]
        if (!path) return
        // 原生相册可能先返回结果再触发 onShow。只在原页面恢复后上传。
        const upload = () => {
          if (!isCurrent()) return
          uni.showLoading({ title: "上传中" })
          uploadMedia(path)
        }
        if (hidden) resumeMedia = upload
        else upload()
      }
    })
  }).catch((err) => {
    if (isCurrent()) console.warn("[tasks/detail] 登录失败:", err?.message || err)
  })
}

function removeMedia() {
  if (uploading.value) return
  formMediaId.value = 0
  formMediaPreview.value = ""
  mediaChanged.value = true
}

function previewImage(url) {
  if (config.dedicated) {
    if (hidden || !currentSid.value || !detail.value.id || !getToken() || displayedKey !== taskSelectionKey()) return
    // 重新显示时会更新查看范围，旧点击还必须属于本次加载的图片。
    if (url !== currentCheckin.value?.media_url && url !== formMediaPreview.value &&
        !historyRows.value.some(row => row.media_url === url)) return
  }
  if (url) uni.previewImage({ urls: [url], current: url })
}

async function handleSubmit() {
  const activeMode = editing.value ? "modify" : mode.value
  if (!activeMode || !canSubmit.value) return
  const validationMessage = submissionError({ content: formContent.value, mediaFileId: formMediaId.value })
  if (validationMessage) {
    formError.value = validationMessage
    return
  }
  const sid = currentSid.value
  const activeTaskId = taskId.value
  const checkin = currentCheckin.value
  const checkinId = checkin?.id || 0
  const content = formContent.value
  const mediaFileId = formMediaId.value
  const mediaChangedSnapshot = mediaChanged.value
  const kind = activeMode === "modify" ? "modify" : activeMode === "resubmit" ? "resubmit" : "submit"
  const token = requestGuard.start(kind, { studentId: sid, taskId: activeTaskId, checkinId })
  const isCurrent = () => requestGuard.isCurrent(token, {
    studentId: currentSid.value,
    taskId: taskId.value
  })
  submitting.value = true
  formError.value = ""
  try {
    if (activeMode === "modify") {
      await updateCheckin(checkinId, buildVersionedPayload({
        content,
        mediaFileId,
        mediaChanged: mediaChangedSnapshot,
        version: checkin?.version
      }), sid)
    } else if (activeMode === "resubmit") {
      await resubmitCheckin(checkinId, buildVersionedPayload({
        content,
        mediaFileId,
        mediaChanged: mediaChangedSnapshot,
        version: checkin?.version
      }), sid)
    } else {
      await checkinTask(activeTaskId, buildNewCheckinPayload({
        content,
        mediaFileId
      }), sid)
    }
    if (!isCurrent()) return
    editing.value = false
    await loadData(activeTaskId)
    if (hidden || currentSid.value !== sid || taskId.value !== activeTaskId) return
    uni.showToast({
      title: activeMode === "modify" ? "已修改，等老师看到" : activeMode === "resubmit" ? "已重新提交" : activeMode === "late" ? "已补交，等老师看到" : "已提交，等老师看到",
      icon: "none"
    })
  } catch (err) {
    if (!isCurrent()) return
    formError.value = err?.message || "提交失败，请稍后重试"
    if (err?.code === 40900 || err?.code === 40400) {
      await loadData(activeTaskId, { keepView: true, preserveForm: true })
    }
  } finally {
    if (isCurrent()) submitting.value = false
  }
}

async function handleWithdraw() {
  if (!canWithdraw.value || withdrawing.value) return
  if (!withdrawConfirm.value) {
    withdrawConfirm.value = true
    uni.showToast({ title: "再点一次确认撤回", icon: "none" })
    return
  }
  const sid = currentSid.value
  const activeTaskId = taskId.value
  const checkin = currentCheckin.value
  const token = requestGuard.start("withdraw", {
    studentId: sid,
    taskId: activeTaskId,
    checkinId: checkin?.id || 0
  })
  const isCurrent = () => requestGuard.isCurrent(token, {
    studentId: currentSid.value,
    taskId: taskId.value
  })
  withdrawing.value = true
  try {
    await withdrawCheckin(checkin.id, checkin.version, sid)
    if (!isCurrent()) return
    await loadData(activeTaskId)
    if (hidden || currentSid.value !== sid || taskId.value !== activeTaskId) return
    uni.showToast({ title: "已撤回", icon: "none" })
  } catch (err) {
    if (!isCurrent()) return
    uni.showToast({ title: err?.message || "撤回失败，请稍后重试", icon: "none" })
    if (err?.code === 40900 || err?.code === 40400) {
      await loadData(activeTaskId, { keepView: true, preserveForm: true })
    }
  } finally {
    if (isCurrent()) {
      withdrawing.value = false
      withdrawConfirm.value = false
    }
  }
}

async function loadHistory(page) {
  if (historyLoading.value || !currentCheckin.value?.id) return
  const context = childRequestContext()
  const token = requestGuard.start("history", context)
  const isCurrent = () => requestGuard.isCurrent(token, {
    studentId: currentSid.value,
    taskId: taskId.value,
    checkinId: currentCheckin.value?.id || 0
  })
  historyLoading.value = true
  historyError.value = ""
  try {
    const res = await fetchCheckinRevisions(context.checkinId, context.studentId, { page, page_size: 20 })
    if (!isCurrent()) return
    const items = Array.isArray(res.data?.items) ? res.data.items : []
    history.value = page === 1 ? items : history.value.concat(items)
    historyTotal.value = Number(res.data?.total) || history.value.length
    historyPage.value = page
    historyExpanded.value = true
  } catch (err) {
    if (!isCurrent()) return
    historyError.value = err?.message || "历史加载失败"
    console.warn("[tasks/detail] 历史加载失败:", err?.message || err)
  } finally {
    if (isCurrent()) historyLoading.value = false
  }
}

function toggleHistory() {
  if (!historyExpanded.value) loadHistory(1)
  else if (historyHasMore.value) loadHistory(historyPage.value + 1)
}

onLoad((options) => {
  if (config.dedicated) stopSessionInvalidation = parentSession?.onSessionInvalidated(invalidateDetailSession)
  currentSid.value = getCurrentStudentId() || 0
  // 专属列表附带的孩子编号只用于核对。过期链接不能代选，也不能把当前孩子的另一份任务标为已读。
  if (config.dedicated && options?.student_id !== undefined &&
      (!currentSid.value || options.student_id !== String(currentSid.value))) {
    wrongChildLink.value = true
    loading.value = false
    missing.value = true
    loadError.value = "请先确认要查看的孩子"
    return
  }
  linkedStudentId.value = config.dedicated ? 0 : Number(options?.student_id || 0)
  const id = Number(options?.id || 0) || parseSceneTaskId(options?.scene)
  if (!id) {
    loading.value = false
    missing.value = true
    loadError.value = "任务不存在或已撤回"
    return
  }
  loadData(id)
})

onShow(() => {
  if (sessionInvalidated) return
  const resume = hidden && pendingLoad
  const changed = hidden && taskId.value && displayedKey !== taskSelectionKey()
  hidden = false
  if (!bindReturnRefresh.consume(taskId.value) && !changed) {
    // 选照片也会暂时离开。已加载的同一孩子保留表单和选择器，仅恢复中断的读取。
    if (resume) loadData(taskId.value, resume)
    const upload = resumeMedia
    resumeMedia = null
    upload?.()
    return
  }
  invalidateChildRequests()
  displayedKey = taskSelectionKey()
  clearTaskDetail(getCurrentStudentId() || 0)
  loadData(taskId.value)
})
</script>

<template>
  <DnaPage :bottom-space="showCompose ? '176rpx' : '48rpx'" max-width="430px" class="tasks-detail-page">
    <view v-if="childMismatch" class="mismatch" role="status" aria-live="polite">
      <text class="mismatch-text">这条消息是另一个孩子的任务，当前看到的是「{{ childLabel }}」</text>
      <DnaButton class="mismatch-button" type="secondary" size="md" :block="false" :disabled="switchingChild" @click="switchToMessageChild">
        {{ switchingChild ? "切换中…" : "切换查看" }}
      </DnaButton>
    </view>

    <DnaStateBlock v-if="viewState.showLoading" state="loading" title="正在加载任务" />

    <DnaStateBlock
      v-else-if="viewState.showError"
      :state="missing ? 'error' : unbound ? 'empty' : 'error'"
      :title="errorTitle"
      :description="errorDesc"
      :action-text="unbound ? '绑定孩子' : missing ? '返回任务列表' : retrying ? '重试中…' : '重新加载'"
      action-size="md"
      @action="unbound ? goBind() : missing ? goList() : handleRetry()"
    />

    <DnaStateBlock
      v-else-if="detail.id && !isRecord"
      state="empty"
      title="该任务暂不支持在此查看"
      description="可以返回任务列表查看其他任务。"
      action-text="返回任务列表"
      action-size="md"
      @action="goList"
    />

    <view v-else class="content">
      <view v-if="detail.id" class="detail-head">
        <text class="detail-child">{{ childLabel }}</text>
      </view>

      <DnaCard custom-class="task-card" aria-labelledby="task-title">
        <view class="task-topline">
          <text class="pill">{{ frequencyLabel(detail.frequency) }}</text>
          <text class="status-pill" :class="'status--' + status.tone">{{ status.label }}</text>
        </view>
        <text id="task-title" class="task-title">{{ detail.title }}</text>
        <text v-if="detail.description" class="task-desc">{{ detail.description }}</text>
        <text v-if="detail.intro" class="task-intro">{{ detail.intro }}</text>

        <view v-if="requirements.length" class="requirements">
          <view v-for="(requirement, index) in requirements" :key="index" class="requirement">
            <text class="requirement-number">{{ index + 1 }}</text>
            <text class="requirement-text">{{ requirement }}</text>
          </view>
        </view>

        <view class="meta-grid">
          <view class="meta-item">
            <text class="meta-label">截止时间</text>
            <text class="meta-value">{{ formatDateLabel(detail.end_date) || "—" }}</text>
          </view>
          <view class="meta-item">
            <text class="meta-label">任务老师</text>
            <text class="meta-value">{{ teacherName }}</text>
          </view>
        </view>
        <view v-if="detail.learning_link" class="link-box">
          <text class="link-label">学习关联</text>
          <text class="link-text">{{ detail.learning_link }}</text>
        </view>
      </DnaCard>

      <DnaCard v-if="responses.length" custom-class="response-card" aria-labelledby="response-title">
        <view class="section-head">
          <view class="response-heading">
            <view class="response-icon" role="img" :aria-label="taskSticker(responses[0].sticker_key).label">
              <text v-if="taskSticker(responses[0].sticker_key).fallback" class="response-icon-fallback">贴纸</text>
              <text v-else class="response-icon-glyph" aria-hidden="true">{{ taskSticker(responses[0].sticker_key).glyph }}</text>
            </view>
            <view class="response-heading-copy">
              <text id="response-title" class="section-title">{{ feedbackTitle }}</text>
              <text v-if="hadUnreadResponse" class="unread-tag">新回应</text>
            </view>
          </view>
        </view>
        <view v-for="response in responses" :key="response.id" class="response">
          <view class="response-head">
            <view class="response-meta">
              <text class="response-name">{{ responseTeacherName(response) }}</text>
              <text class="response-time">{{ formatCommentTime(response.created_at) }}</text>
            </view>
          </view>
          <text v-if="response.content" class="response-text">{{ response.content }}</text>
          <view v-for="supplement in response.supplements" :key="supplement.id" class="supplement">
            <view class="supplement-head">
              <text class="supplement-label">老师的补充</text>
              <text v-if="hadUnreadSupplement" class="unread-tag">未读</text>
              <text class="supplement-time">{{ formatCommentTime(supplement.created_at) }}</text>
            </view>
            <view class="supplement-body">
              <view class="supplement-sticker" role="img" :aria-label="taskSticker(supplement.sticker_key).label">
                <text v-if="taskSticker(supplement.sticker_key).fallback" class="supplement-sticker-fallback">贴纸</text>
                <text v-else class="supplement-sticker-glyph" aria-hidden="true">{{ taskSticker(supplement.sticker_key).glyph }}</text>
              </view>
              <text v-if="supplement.content" class="supplement-text">{{ supplement.content }}</text>
            </view>
          </view>
        </view>
      </DnaCard>

      <DnaCard v-if="showSubmission" custom-class="submission-card" aria-labelledby="submission-title">
        <view class="section-head">
          <text id="submission-title" class="section-title">我的提交</text>
          <view class="submission-tags">
            <text v-if="submissionEventLabel" class="subtle-tag">{{ submissionEventLabel }}</text>
            <text class="subtle-tag">v{{ currentCheckin.version }}</text>
          </view>
        </view>
        <text class="privacy-copy">仅本班老师可见，不会公开</text>
        <text class="submission-time">{{ formatRecordTime(currentCheckin.date, submissionTimestamp(currentCheckin)) }}</text>
        <text v-if="currentCheckin.content" class="submission-text">{{ currentCheckin.content }}</text>
        <text v-else class="submission-text submission-text--muted">{{ submissionEmptyText }}</text>
        <image
          v-if="isTaskImageMedia(currentCheckin)"
          class="submission-image"
          :src="currentCheckin.media_url"
          mode="aspectFill"
          @error="onMediaError"
          @click="previewImage(currentCheckin.media_url)"
        />
        <text class="helper-text">{{ waitingHelper }}</text>
        <view v-if="canModify || canWithdraw" class="action-row">
          <DnaButton v-if="canModify" type="secondary" size="md" :block="false" @click="startEdit">修改</DnaButton>
          <DnaButton
            v-if="canWithdraw"
            :type="withdrawConfirm ? 'danger' : 'ghost'"
            size="md"
            :block="false"
            :disabled="withdrawing"
            @click="handleWithdraw"
          >
            {{ withdrawing ? "撤回中…" : withdrawConfirm ? "确认撤回" : "撤回" }}
          </DnaButton>
        </view>
      </DnaCard>

      <DnaCard v-if="showClosedMissing" custom-class="closed-card" aria-labelledby="closed-title">
        <view class="section-head">
          <text id="closed-title" class="section-title">这次任务已结束</text>
          <text class="subtle-tag">未提交</text>
          <text v-if="currentCheckin?.withdrawn" class="subtle-tag">历史提交已撤回</text>
        </view>
        <text class="helper-text">截止 {{ formatDateLabel(detail.end_date) || "—" }}，未提交。已结束的任务不能再提交。</text>
        <DnaButton class="closed-button" type="secondary" size="md" pill @click="goList">返回任务列表</DnaButton>
      </DnaCard>

      <DnaCard v-if="showCompose" id="composeCard" custom-class="compose-card" aria-labelledby="compose-title">
        <view class="section-head">
          <text id="compose-title" class="section-title">{{ formTitle }}</text>
          <text class="status-pill status--todo">{{ formStatus }}</text>
        </view>
        <text v-if="mode === 'resubmit'" class="withdrawn-note">原提交已撤回，可以提交当前周期的记录。</text>
        <textarea
          v-model="formContent"
          class="compose-input"
          maxlength="200"
          placeholder="写一句这次的过程，老师会看到"
          aria-label="这次任务的记录"
          :disabled="submitting || uploading"
        />
        <view class="compose-meta">
          <text class="compose-rule">文字和照片至少一项</text>
          <text class="compose-count">{{ contentCount }} / 200</text>
        </view>
        <text class="privacy-copy">仅本班老师可见，不会公开</text>
        <view class="media-row">
          <button
            v-if="!formMediaPreview"
            type="button"
            class="media-add"
            aria-label="添加照片"
            :disabled="uploading || submitting"
            hover-class="none"
            @click="chooseMedia"
          >
            <text class="media-add-glyph" aria-hidden="true">+</text>
            <text class="media-add-label">添加照片</text>
          </button>
          <view v-else class="media-preview">
            <image class="media-image" :src="formMediaPreview" mode="aspectFill" @error="onMediaError" @click="previewImage(formMediaPreview)" />
            <DnaButton
              v-if="!uploading"
              class="media-remove"
              type="ghost"
              size="md"
              :block="false"
              aria-label="删除照片"
              @click="removeMedia"
            >
              <image class="media-remove-icon" src="/static/icons/dna/icon-close.svg" mode="aspectFit" aria-hidden="true" />
            </DnaButton>
            <view v-else class="media-loading">
              <text class="media-loading-text">上传中…</text>
            </view>
          </view>
          <view v-if="needsMediaChoice" class="media-copy">
            <text class="media-title" role="alert">原照片暂时无法显示</text>
            <text class="media-note">请添加新照片，或移除原照片后再提交</text>
            <DnaButton type="ghost" size="md" :block="false" :disabled="uploading || submitting" @click="removeMedia">移除原照片</DnaButton>
          </view>
          <view v-else class="media-copy">
            <text class="media-title">照片（可选）</text>
            <text class="media-note">最多 1 张</text>
          </view>
        </view>
        <text v-if="formError" class="form-error" role="alert">{{ formError }}</text>
        <text class="form-note">{{ formNote }}</text>
      </DnaCard>

      <view v-if="showHistory" class="history-section">
        <view class="section-head">
          <text class="section-title">提交历史</text>
          <text class="section-count">共 {{ historyTotal }} 个版本</text>
        </view>
        <DnaCard v-for="row in historyRows" :key="row.id" custom-class="history-item">
          <view class="history-head">
            <text class="history-version">v{{ row.version }} · {{ eventLabel(row.event_type) }}</text>
            <text class="history-time">{{ formatCommentTime(row.event_at) }}</text>
          </view>
          <text class="history-actor">{{ row.actor || "我" }}</text>
          <text v-if="row.content" class="history-text">{{ row.content }}</text>
          <text v-else class="history-text history-text--muted">未填写文字</text>
          <image
            v-if="isTaskImageMedia(row)"
            class="history-image"
            :src="row.media_url"
            mode="aspectFill"
            @error="onMediaError"
            @click="previewImage(row.media_url)"
          />
          <view v-if="historyResponse(row)" class="history-response">
            <text class="history-response-label">老师的历史回应</text>
            <view class="history-response-sticker" role="img" :aria-label="taskSticker(historyResponse(row).sticker_key).label">
              <text v-if="taskSticker(historyResponse(row).sticker_key).fallback" class="history-response-sticker-fallback">贴纸</text>
              <text v-else class="history-response-sticker-glyph" aria-hidden="true">{{ taskSticker(historyResponse(row).sticker_key).glyph }}</text>
            </view>
            <text v-if="historyResponse(row).content" class="history-response-text">{{ historyResponse(row).content }}</text>
          </view>
          <view v-for="supplement in historySupplements(row)" :key="supplement.id" class="history-response">
            <text class="history-response-label">老师的历史补充</text>
            <view class="history-response-sticker" role="img" :aria-label="taskSticker(supplement.sticker_key).label">
              <text v-if="taskSticker(supplement.sticker_key).fallback" class="history-response-sticker-fallback">贴纸</text>
              <text v-else class="history-response-sticker-glyph" aria-hidden="true">{{ taskSticker(supplement.sticker_key).glyph }}</text>
            </view>
            <text v-if="supplement.content" class="history-response-text">{{ supplement.content }}</text>
          </view>
        </DnaCard>
        <text v-if="historyError" class="history-error" role="alert">{{ historyError }}</text>
        <DnaButton
          v-if="showHistoryButton"
          class="history-button"
          type="secondary"
          size="md"
          :disabled="historyLoading"
          @click="toggleHistory"
        >
          {{ historyLoading ? "加载中…" : historyExpanded ? "加载更多" : "查看全部历史" }}
        </DnaButton>
      </view>
    </view>

    <template #bottom v-if="showCompose">
      <view class="compose-dock">
        <DnaButton v-if="editing" class="dock-cancel" type="ghost" size="md" :block="false" :disabled="submitting" @click="cancelEdit">取消</DnaButton>
        <DnaButton
          class="dock-submit"
          type="primary"
          size="lg"
          pill
          :disabled="!canSubmit"
          muted-disabled
          :aria-busy="submitting"
          @click="handleSubmit"
        >
          {{ submitLabel }}
        </DnaButton>
      </view>
    </template>
  </DnaPage>
</template>

<style scoped lang="scss">
.content {
  min-width: 0;
}

.detail-head {
  margin-bottom: $spacing-md;
}

.detail-child {
  display: block;
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-sm;
  line-height: 1.5;
  overflow-wrap: break-word;
}

.section-head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: $spacing-sm $spacing-md;
}

.section-title {
  min-width: 0;
  color: $color-identity-dna-pine;
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-h2;
  font-weight: $typography-font-weight-normal;
  line-height: 1.4;
  overflow-wrap: break-word;
}

.section-count,
.response-time,
.submission-time,
.history-time,
.supplement-time {
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-xs;
  line-height: 1.5;
}

.task-topline {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: $spacing-sm;
}

.pill,
.status-pill,
.subtle-tag,
.unread-tag {
  display: inline-flex;
  align-items: center;
  min-height: 40rpx;
  padding: 0 $component-badge-padding-x;
  border-radius: $border-radius-sm;
  font-size: $typography-font-size-xs;
  font-weight: $typography-font-weight-medium;
  line-height: 1.3;
}

.pill,
.subtle-tag {
  background: $color-identity-dna-card-soft;
  color: $color-identity-dna-ink-card;
}

.status--todo {
  background: $color-identity-dna-orange-soft;
  color: $color-identity-dna-pine;
}

.status--wait {
  background: $color-identity-dna-orange-soft;
  color: $color-identity-dna-pine;
}

.status--reply {
  background: $color-identity-dna-sage-pale;
  color: $color-identity-dna-pine;
}

.status--late {
  background: $color-identity-dna-orange-soft;
  color: $color-identity-dna-orange-text;
}

.status--withdrawn {
  background: $color-identity-dna-bone-cool;
  color: $color-identity-dna-ink-card;
}

.status--ended,
.status--muted {
  background: $color-identity-dna-bone-cool;
  color: $color-identity-dna-ink-card;
}

.unread-tag {
  background: $color-identity-dna-orange-soft;
  color: $color-identity-dna-orange-text;
}

.task-title {
  display: block;
  margin-top: $spacing-md;
  color: $color-identity-dna-pine;
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-h1;
  font-weight: $typography-font-weight-normal;
  line-height: 1.35;
  overflow-wrap: break-word;
  font-synthesis-weight: none;
}

.task-desc,
.task-intro,
.helper-text,
.form-note {
  display: block;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-base;
  line-height: 1.65;
  overflow-wrap: break-word;
}

.task-desc { margin-top: $spacing-sm; }
.task-intro { margin-top: $spacing-md; color: $color-identity-dna-ink-card; }

.requirements {
  margin-top: $spacing-lg;
}

.requirement {
  display: flex;
  align-items: flex-start;
  gap: $spacing-md;
}

.requirement + .requirement {
  margin-top: $spacing-sm;
}

.requirement-number {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 36rpx;
  height: 36rpx;
  border-radius: $border-radius-full;
  background: $color-identity-dna-sage-pale;
  color: $color-identity-dna-pine-soft;
  font-size: $typography-font-size-xs;
  font-weight: $typography-font-weight-semibold;
  line-height: 36rpx;
}

.requirement-text {
  flex: 1;
  min-width: 0;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-base;
  line-height: 1.6;
  overflow-wrap: break-word;
}

.meta-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: $spacing-sm;
  margin-top: $spacing-lg;
}

.meta-item {
  min-width: 0;
  padding: $spacing-md;
  border-radius: $border-radius-lg;
  background: $color-identity-dna-card-soft;
}

.meta-label {
  display: block;
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-xs;
  line-height: 1.5;
}

.meta-value {
  display: block;
  margin-top: $spacing-xs;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-semibold;
  line-height: 1.5;
  overflow-wrap: break-word;
}

.link-box {
  margin-top: $spacing-md;
  padding: $spacing-md $spacing-lg;
  border-radius: $border-radius-lg;
  background: $color-identity-dna-sage-pale;
}

.link-label {
  display: block;
  color: $color-identity-dna-pine-soft;
  font-size: $typography-font-size-xs;
  font-weight: $typography-font-weight-semibold;
  line-height: 1.5;
}

.link-text {
  display: block;
  margin-top: $spacing-xs;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-base;
  line-height: 1.6;
  overflow-wrap: break-word;
}

.response-card {
  margin-bottom: $spacing-lg;
  background: $color-identity-dna-card;
}

.task-card,
.submission-card,
.closed-card,
.compose-card {
  margin-bottom: $spacing-lg;
}

.response-heading {
  display: flex;
  align-items: center;
  gap: $spacing-md;
  min-width: 0;
}

.response-heading-copy {
  display: flex;
  flex: 1;
  flex-wrap: wrap;
  align-items: center;
  gap: $spacing-sm;
  min-width: 0;
}

.response-icon {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 64rpx;
  height: 64rpx;
  border-radius: $border-radius-full;
  background: $color-identity-dna-sage-pale;
}

.response-icon-glyph,
.response-icon-fallback,
.supplement-sticker-glyph,
.supplement-sticker-fallback,
.history-response-sticker-glyph,
.history-response-sticker-fallback {
  font-family: remixicon;
  line-height: 1;
}

.response-icon-glyph {
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-3xl;
}

.response-icon-fallback,
.supplement-sticker-fallback,
.history-response-sticker-fallback {
  color: $color-identity-dna-pine-soft;
  font-family: $typography-font-family-base;
  font-size: $typography-font-size-xs;
}

.response {
  margin-top: $spacing-lg;
  padding: $spacing-lg;
  border-radius: $border-radius-xl;
  background: $color-identity-dna-card-soft;
}

.response-head {
  display: flex;
  align-items: center;
  gap: $spacing-md;
}

.response-meta {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: $spacing-xs;
  min-width: 0;
}

.response-name {
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-semibold;
  line-height: 1.4;
  overflow-wrap: break-word;
}

.response-text {
  display: block;
  margin-top: $spacing-md;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-md;
  line-height: 1.7;
  overflow-wrap: break-word;
}

.supplement {
  margin-top: $spacing-md;
  padding: $spacing-md;
  border-radius: $border-radius-lg;
  background: $color-identity-dna-card;
}

.supplement-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: $spacing-sm;
}

.supplement-label {
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-xs;
  font-weight: $typography-font-weight-semibold;
  line-height: 1.5;
}

.supplement-time {
  margin-left: auto;
}

.supplement-body {
  display: flex;
  align-items: flex-start;
  gap: $spacing-sm;
  margin-top: $spacing-sm;
}

.supplement-sticker {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 40rpx;
  height: 40rpx;
  margin-top: 4rpx;
  border-radius: $border-radius-full;
  background: $color-identity-dna-sage-pale;
}

.supplement-sticker-glyph {
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-xl;
}

.supplement-text {
  flex: 1;
  min-width: 0;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-base;
  line-height: 1.65;
  overflow-wrap: break-word;
}

.submission-tags {
  display: flex;
  flex-wrap: wrap;
  gap: $spacing-xs;
}

.privacy-copy {
  display: block;
  margin-top: $spacing-md;
  color: $color-identity-dna-pine-soft;
  font-size: $typography-font-size-sm;
  font-weight: $typography-font-weight-medium;
  line-height: 1.55;
}

.submission-time {
  display: block;
  margin-top: $spacing-sm;
}

.submission-text {
  display: block;
  margin-top: $spacing-md;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-md;
  line-height: 1.7;
  overflow-wrap: break-word;
}

.submission-text--muted,
.history-text--muted {
  color: $color-identity-dna-ink-card;
}

.submission-image,
.history-image {
  display: block;
  width: 100%;
  height: 320rpx;
  margin-top: $spacing-md;
  border-radius: $border-radius-xl;
  background: $color-identity-dna-sage-pale;
}

.helper-text {
  margin-top: $spacing-md;
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-sm;
}

.action-row {
  display: flex;
  flex-wrap: wrap;
  gap: $spacing-md;
  margin-top: $spacing-lg;
}

.closed-button {
  margin-top: $spacing-lg;
}

.withdrawn-note {
  display: block;
  margin-top: $spacing-md;
  padding: $spacing-md;
  border-radius: $border-radius-lg;
  background: $color-identity-dna-orange-soft;
  color: $color-identity-dna-orange-text;
  font-size: $typography-font-size-sm;
  line-height: 1.6;
}

.compose-input {
  width: 100%;
  min-height: 240rpx;
  margin-top: $spacing-md;
  padding: $spacing-md $spacing-lg;
  border: 1rpx solid $color-identity-dna-hair-strong;
  border-radius: $border-radius-lg;
  background: $color-identity-dna-card;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-base;
  line-height: 1.7;
}

.compose-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: $spacing-sm;
  margin-top: $spacing-sm;
}

.compose-rule,
.compose-count {
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-xs;
  line-height: 1.5;
}

.compose-count {
  flex: none;
  font-variant-numeric: tabular-nums;
}

.media-row {
  display: flex;
  align-items: center;
  gap: $spacing-lg;
  margin-top: $spacing-md;
}

.media-add,
.media-preview {
  position: relative;
  flex: none;
  width: 160rpx;
  height: 160rpx;
  border-radius: $border-radius-xl;
  background: $color-identity-dna-sage-pale;
}

.media-add {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: $spacing-xs;
  margin: 0;
  padding: 0;
  border: 2rpx dashed $color-identity-dna-hair-strong;
  color: $color-identity-dna-pine-soft;

  &::after {
    border: 0;
  }
}

.media-add-glyph {
  color: $color-identity-dna-pine-soft;
  font-family: $typography-font-family-base;
  font-size: $typography-font-size-3xl;
  line-height: 1;
}

.media-add-label {
  color: $color-identity-dna-pine-soft;
  font-size: $typography-font-size-xs;
  line-height: 1.3;
}

.media-preview {
  overflow: hidden;
}

.media-image {
  width: 100%;
  height: 100%;
}

.media-remove {
  position: absolute;
  top: 0;
  right: 0;
  display: flex;
  align-items: flex-start;
  justify-content: flex-end;
  width: 88rpx;
  height: 88rpx;
  margin: 0;
  padding: $spacing-xs;
  border: 0;
  border-radius: $border-radius-full;
  background: transparent;
}

.media-remove-icon {
  width: 56rpx;
  height: 56rpx;
  padding: $spacing-xs;
  border-radius: $border-radius-full;
  background: $color-identity-dna-card;
}

.media-loading {
  position: absolute;
  right: 0;
  bottom: 0;
  left: 0;
  padding: $spacing-xs 0;
  background: $color-identity-dna-pine;
  text-align: center;
}

.media-loading-text {
  color: $color-identity-dna-bone;
  font-size: $typography-font-size-xs;
  line-height: 1.4;
}

.media-copy {
  min-width: 0;
}

.media-title,
.media-note {
  display: block;
  line-height: 1.5;
  overflow-wrap: break-word;
}

.media-title {
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-semibold;
}

.media-note {
  margin-top: $spacing-xs;
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-xs;
}

.form-error {
  display: block;
  margin-top: $spacing-md;
  padding: $spacing-md;
  border-radius: $border-radius-lg;
  background: $color-identity-dna-danger-soft;
  color: $color-identity-dna-danger;
  font-size: $typography-font-size-sm;
  line-height: 1.6;
}

.form-note {
  margin-top: $spacing-md;
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-xs;
}

.history-section {
  margin-top: $spacing-xl;
}

.history-item {
  margin-top: $spacing-md;
  margin-bottom: $spacing-md;
  padding: $spacing-lg;
  border-radius: $border-radius-dna-card;
  background: $color-identity-dna-card;
}

.history-head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: $spacing-sm $spacing-md;
}

.history-version {
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-sm;
  font-weight: $typography-font-weight-semibold;
  line-height: 1.5;
}

.history-actor {
  display: block;
  margin-top: $spacing-xs;
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-xs;
  line-height: 1.5;
}

.history-text {
  display: block;
  margin-top: $spacing-sm;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-base;
  line-height: 1.65;
  overflow-wrap: break-word;
}

.history-image {
  height: 224rpx;
}

.history-response {
  margin-top: $spacing-md;
  padding: $spacing-md;
  border-radius: $border-radius-lg;
  background: $color-identity-dna-card-soft;
}

.history-response-label {
  display: block;
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-xs;
  font-weight: $typography-font-weight-semibold;
  line-height: 1.5;
}

.history-response-sticker {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 40rpx;
  height: 40rpx;
  margin-top: $spacing-xs;
  border-radius: $border-radius-full;
  background: $color-identity-dna-sage-pale;
}

.history-response-sticker-glyph {
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-xl;
}

.history-response-text {
  display: block;
  margin-top: $spacing-xs;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-sm;
  line-height: 1.65;
  overflow-wrap: break-word;
}

.history-error {
  display: block;
  margin-top: $spacing-md;
  color: $color-identity-dna-danger;
  font-size: $typography-font-size-sm;
  line-height: 1.5;
}

.history-button {
  margin-top: $spacing-md;
}

.compose-dock {
  display: flex;
  align-items: center;
  gap: $spacing-md;
  padding: $spacing-md $component-page-padding-x calc($spacing-md + env(safe-area-inset-bottom));
  border-top: 1rpx solid $color-identity-dna-hair-soft;
  background: $color-identity-dna-card;
}

.dock-cancel {
  flex: none;
  min-width: 144rpx;
}

.dock-submit {
  flex: 1;
  min-height: 88rpx;
}

.mismatch {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: $spacing-md;
  margin-bottom: $spacing-lg;
  padding: $spacing-md $spacing-lg;
  border-radius: $border-radius-xl;
  background: $color-identity-dna-orange-soft;
}

.mismatch-text {
  flex: 1;
  min-width: 160rpx;
  color: $color-identity-dna-orange-text;
  font-size: $typography-font-size-sm;
  line-height: 1.6;
  overflow-wrap: break-word;
}

.mismatch-button {
  flex: none;
  min-height: 88rpx;
  padding: 0 $spacing-lg;
  border-radius: $border-radius-full;
  background: $color-identity-dna-orange-text;
  color: $color-identity-dna-bone;
  font-size: $typography-font-size-xs;
  font-weight: $typography-font-weight-medium;
  line-height: 88rpx;
}

</style>
