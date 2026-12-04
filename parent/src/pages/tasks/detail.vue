<script setup>
import { computed, ref } from "vue"
import { onLoad, onShow } from "@dcloudio/uni-app"
import { getCurrentStudentId, setCurrentStudentId } from "@/utils/currentStudent"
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
import { frequencyLabel, stickerGlyph } from "@/utils/tasks"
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
  updateCheckin,
  withdrawCheckin,
  withStudentScope
} from "@/api/parent-task"
import PageShell from "@/components/PageShell.vue"
import { createMediaErrorHandler } from "@/utils/mediaRefresh"

const ICON = {
  add: "",
  alert: "",
  chat: "",
  check: "",
  close: "",
  image: "",
  refresh: "",
  task: ""
}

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

function invalidateChildRequests() {
  requestGuard.invalidate()
  if (uploading.value) uni.hideLoading()
  uploading.value = false
  submitting.value = false
  withdrawing.value = false
  historyLoading.value = false
  withdrawConfirm.value = false
}

function invalidateReadRequests() {
  requestGuard.invalidateKinds(["history", "media-picker"])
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
  if (taskId.value) loadData(taskId.value, { keepView: true, preserveForm: true })
})

const currentCheckin = computed(() => detail.value.current_checkin || null)
const requirements = computed(() => Array.isArray(detail.value.requirements) ? detail.value.requirements : [])
const responses = computed(() => currentTaskResponses(detail.value, detail.value.responses))
const status = computed(() => taskStatus(detail.value, businessDate.value))
const mode = computed(() => submissionMode(detail.value, businessDate.value))
const isEnded = computed(() => Number(detail.value.status) === 0)
const isRecord = computed(() => isRecordTask(detail.value))
const showCompose = computed(() => Boolean(mode.value) && (mode.value !== "modify" || editing.value))
const showSubmission = computed(() => Boolean(currentCheckin.value) && !showCompose.value &&
  (Boolean(detail.value.submitted_current_period) || isEnded.value))
const showClosedMissing = computed(() => isEnded.value && !currentCheckin.value)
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
const canSubmit = computed(() => !submitting.value && !uploading.value && !submissionError({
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
  if (missing.value) return "任务不存在或已撤回"
  return "任务加载失败"
})
const errorDesc = computed(() => {
  if (unbound.value) return "绑定孩子后即可查看和提交任务。"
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
    form: emptyTaskForm(),
    task: detail.value,
    mode: mode.value,
    previousSid: currentSid.value,
    nextSid: currentSid.value,
    preserveForm: false
  }))
}

async function loadData(id, options = {}) {
  const keepView = Boolean(options.keepView)
  const preserveForm = Boolean(options.preserveForm)
  const seq = ++loadSeq
  const previousSid = currentSid.value
  taskId.value = Number(id) || 0
  if (!keepView) loading.value = true
  loadError.value = ""
  missing.value = false
  try {
    await ensureLogin()
    const scoped = await withStudentScope(async (sid) => {
      const [task, overview] = await Promise.all([
        fetchTaskDetail(id, { student_id: sid }),
        fetchParentHomeOverview(sid).catch((err) => {
          console.warn("[tasks/detail] 获取当前孩子失败:", err?.message || err)
          return null
        })
      ])
      return { task, overview }
    })
    if (seq !== loadSeq) return
    const childChanged = Number(previousSid) !== Number(scoped?.sid || 0)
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
      form: readForm(),
      task: taskData,
      mode: submissionMode(taskData, businessDate.value),
      previousSid,
      nextSid: scoped.sid,
      preserveForm: preserveCurrentForm
    }))
    if (isRecord.value) {
      markTaskRead(id, scoped.sid).catch((err) => {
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
      sameChild: Number(previousSid) === Number(currentSid.value),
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
    if (seq === loadSeq) loading.value = false
  }
}

async function handleRetry() {
  if (retrying.value || loading.value) return
  retrying.value = true
  await loadData(taskId.value, {
    keepView: true,
    preserveForm: Boolean(detail.value.id) && Boolean(currentSid.value)
  })
  retrying.value = false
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

async function switchToMessageChild() {
  if (!linkedStudentId.value || switchingChild.value) return
  switchingChild.value = true
  invalidateChildRequests()
  clearForm()
  childLabel.value = "当前孩子"
  businessDate.value = ""
  try {
    await switchStudent(linkedStudentId.value)
    setCurrentStudentId(linkedStudentId.value)
    await loadData(taskId.value)
  } catch (err) {
    uni.showToast({ title: err?.message || "切换孩子失败", icon: "none" })
    if (currentSid.value) await loadData(taskId.value)
  } finally {
    switchingChild.value = false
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
}

async function uploadMedia(path) {
  // 同孩子保留表单刷新可能重建 current_checkin；上传只归属当前孩子与任务。
  const context = { studentId: currentSid.value, taskId: taskId.value }
  const token = requestGuard.start("upload", context)
  const isCurrent = () => requestGuard.isCurrent(token, {
    studentId: currentSid.value,
    taskId: taskId.value
  })
  uploading.value = true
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
      formMediaPreview.value = originalMediaId.value ? String(currentCheckin.value?.media_url || "") : ""
      uni.showToast({ title: "上传失败", icon: "none" })
    }
  } catch (err) {
    if (!isCurrent()) return
    formMediaPreview.value = originalMediaId.value ? String(currentCheckin.value?.media_url || "") : ""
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
  if (uploading.value || submitting.value) return
  const context = childRequestContext()
  const token = requestGuard.start("media-picker", context)
  const isCurrent = () => requestGuard.isCurrent(token, {
    studentId: currentSid.value,
    taskId: taskId.value,
    checkinId: currentCheckin.value?.id || 0
  })
  ensureLogin().then(() => {
    if (!isCurrent()) return
    uni.chooseImage({
      count: 1,
      success: (res) => {
        if (!isCurrent()) return
        const path = res.tempFilePaths?.[0]
        if (!path) return
        formMediaPreview.value = path
        uni.showLoading({ title: "上传中" })
        uploadMedia(path)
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
    if (currentSid.value !== sid || taskId.value !== activeTaskId) return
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
    if (currentSid.value !== sid || taskId.value !== activeTaskId) return
    uni.showToast({ title: "已撤回，可以重新提交", icon: "none" })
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
  linkedStudentId.value = Number(options?.student_id || 0)
  currentSid.value = getCurrentStudentId() || 0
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
  if (!bindReturnRefresh.consume(taskId.value)) return
  currentSid.value = getCurrentStudentId() || 0
  clearForm()
  loadData(taskId.value)
})
</script>

<template>
  <PageShell :bottom-space="showCompose ? '176rpx' : '48rpx'" max-width="430px">
    <view v-if="childMismatch" class="mismatch">
      <text class="mismatch-text">这条消息是另一个孩子的任务，当前看到的是「{{ childLabel }}」</text>
      <button class="mismatch-button" :disabled="switchingChild" @click="switchToMessageChild">{{ switchingChild ? "切换中…" : "切换查看" }}</button>
    </view>

    <view v-if="viewState.showLoading" class="skeleton-list">
      <view v-for="item in 3" :key="item" class="skeleton-card">
        <view class="sk sk-pill" />
        <view class="sk sk-title" />
        <view class="sk sk-line" />
        <view class="sk sk-short" />
      </view>
    </view>

    <view v-else-if="viewState.showError" class="state-card">
      <view class="state-orb">
        <text class="state-glyph">{{ ICON.alert }}</text>
      </view>
      <text class="state-title">{{ errorTitle }}</text>
      <text class="state-desc">{{ errorDesc }}</text>
      <button v-if="unbound" class="state-button" @click="goBind">绑定孩子</button>
      <button v-else-if="missing" class="state-button" @click="goList">返回任务列表</button>
      <button v-else class="state-button" :class="{ 'is-busy': retrying }" @click="handleRetry">
        {{ retrying ? "重试中…" : "重新加载" }}
      </button>
    </view>

    <view v-else-if="detail.id && !isRecord" class="state-card">
      <view class="state-orb">
        <text class="state-glyph">{{ ICON.task }}</text>
      </view>
      <text class="state-title">该任务暂不支持在此查看</text>
      <text class="state-desc">可以返回任务列表查看其他任务。</text>
      <button class="state-button" @click="goList">返回任务列表</button>
    </view>

    <view v-else class="content">
      <view v-if="detail.id" class="detail-head">
        <text class="detail-child">{{ childLabel }}</text>
      </view>
      <view class="card task-card">
        <view class="task-topline">
          <text class="pill">{{ frequencyLabel(detail.frequency) }}</text>
          <text class="status-pill" :class="'status--' + status.tone">{{ status.label }}</text>
        </view>
        <text class="task-title">{{ detail.title }}</text>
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
      </view>

      <view v-if="responses.length" class="card response-card">
        <view class="section-head">
          <text class="section-title">{{ feedbackTitle }}</text>
          <text v-if="hadUnreadResponse" class="unread-tag">新回应</text>
        </view>
        <view v-for="response in responses" :key="response.id" class="response">
          <view class="response-head">
            <view class="response-sticker">
              <text class="response-sticker-glyph">{{ stickerGlyph(response.sticker_key) }}</text>
            </view>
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
              <text class="supplement-glyph">{{ stickerGlyph(supplement.sticker_key) }}</text>
              <text v-if="supplement.content" class="supplement-text">{{ supplement.content }}</text>
            </view>
          </view>
        </view>
      </view>

      <view v-if="showSubmission" class="card submission-card">
        <view class="section-head">
          <text class="section-title">我的提交</text>
          <view class="submission-tags">
            <text v-if="Number(currentCheckin.version) > 1" class="subtle-tag">已修改</text>
            <text v-if="currentCheckin.withdrawn" class="subtle-tag">已撤回</text>
            <text class="subtle-tag">v{{ currentCheckin.version }}</text>
          </view>
        </view>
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
          <button v-if="canModify" class="secondary-button" @click="startEdit">修改</button>
          <button
            v-if="canWithdraw"
            class="quiet-button"
            :class="{ 'is-danger': withdrawConfirm }"
            @click="handleWithdraw"
          >
            {{ withdrawing ? "撤回中…" : withdrawConfirm ? "确认撤回" : "撤回" }}
          </button>
        </view>
      </view>

      <view v-if="showClosedMissing" class="card closed-card">
        <view class="section-head">
          <text class="section-title">这次任务已结束</text>
          <text class="subtle-tag">未提交</text>
        </view>
        <text class="helper-text">截止 {{ formatDateLabel(detail.end_date) || "—" }}，未提交。已结束的任务不能再提交。</text>
        <button class="secondary-button closed-button" @click="goList">返回任务列表</button>
      </view>

      <view v-if="showCompose" id="composeCard" class="card compose-card">
        <view class="section-head">
          <text class="section-title">{{ formTitle }}</text>
          <text class="status-pill status--todo">{{ formStatus }}</text>
        </view>
        <text v-if="currentCheckin?.withdrawn" class="withdrawn-note">原提交已撤回，可以提交当前周期的记录。</text>
        <textarea
          v-model="formContent"
          class="compose-input"
          maxlength="200"
          placeholder="写一句这次的过程，老师会看到"
          :disabled="submitting || uploading"
        />
        <view class="compose-meta">
          <text class="compose-rule">文字和照片至少一项</text>
          <text class="compose-count">{{ contentCount }} / 200</text>
        </view>
        <view class="media-row">
          <view v-if="!formMediaPreview" class="media-add" @click="chooseMedia">
            <text class="media-add-glyph">{{ ICON.add }}</text>
            <text class="media-add-label">添加照片</text>
          </view>
          <view v-else class="media-preview">
            <image class="media-image" :src="formMediaPreview" mode="aspectFill" @error="onMediaError" @click="previewImage(formMediaPreview)" />
            <button v-if="!uploading" class="media-remove" @click="removeMedia">
              <text class="media-remove-glyph">{{ ICON.close }}</text>
            </button>
            <view v-else class="media-loading">
              <text class="media-loading-text">上传中…</text>
            </view>
          </view>
          <view class="media-copy">
            <text class="media-title">照片（可选）</text>
            <text class="media-note">最多 1 张</text>
          </view>
        </view>
        <text v-if="formError" class="form-error">{{ formError }}</text>
        <text class="form-note">{{ formNote }}</text>
      </view>

      <view v-if="showHistory" class="history-section">
        <view class="section-head">
          <text class="section-title">提交历史</text>
          <text class="section-count">共 {{ historyTotal }} 个版本</text>
        </view>
        <view v-for="row in historyRows" :key="row.id" class="history-item">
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
            <text class="history-response-glyph">{{ stickerGlyph(historyResponse(row).sticker_key) }}</text>
            <text v-if="historyResponse(row).content" class="history-response-text">{{ historyResponse(row).content }}</text>
          </view>
          <view v-for="supplement in historySupplements(row)" :key="supplement.id" class="history-response">
            <text class="history-response-label">老师的历史补充</text>
            <text class="history-response-glyph">{{ stickerGlyph(supplement.sticker_key) }}</text>
            <text v-if="supplement.content" class="history-response-text">{{ supplement.content }}</text>
          </view>
        </view>
        <text v-if="historyError" class="history-error">{{ historyError }}</text>
        <button v-if="showHistoryButton" class="history-button" :class="{ 'is-busy': historyLoading }" @click="toggleHistory">
          {{ historyLoading ? "加载中…" : historyExpanded ? "加载更多" : "查看全部历史" }}
        </button>
      </view>
    </view>

    <template #bottom v-if="showCompose">
      <view class="compose-dock">
        <button v-if="editing" class="dock-cancel" :disabled="submitting" @click="cancelEdit">取消</button>
        <button class="dock-submit" :class="{ 'is-disabled': !canSubmit }" :disabled="!canSubmit" @click="handleSubmit">
          {{ submitLabel }}
        </button>
      </view>
    </template>
  </PageShell>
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
  color: $color-text-muted;
  font-size: $typography-font-size-sm;
  line-height: 1.5;
  overflow-wrap: break-word;
}

.card {
  margin-bottom: $spacing-lg;
  padding: $spacing-xl;
  border-radius: $component-card-radius;
  background: $color-bg-card;
  box-shadow: $shadow-sm;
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
  color: $color-text-primary;
  font-size: $typography-font-size-md;
  font-weight: $typography-font-weight-semibold;
  line-height: 1.4;
  overflow-wrap: break-word;
}

.section-count,
.response-time,
.submission-time,
.history-time,
.supplement-time {
  color: $color-text-muted;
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
  border-radius: $component-badge-radius;
  font-size: $typography-font-size-xs;
  font-weight: $typography-font-weight-medium;
  line-height: 1.3;
}

.pill,
.subtle-tag {
  background: $color-bg-page;
  color: $color-text-muted;
}

.status--todo,
.status--wait {
  background: $color-brand-primary-bg;
  color: $color-text-primary;
}

.status--reply {
  background: $color-semantic-info-bg;
  color: $color-text-primary;
}

.status--late,
.status--withdrawn {
  background: $color-semantic-warning-bg;
  color: $color-semantic-warning-strong;
}

.status--ended,
.status--muted {
  background: $color-border-subtle;
  color: $color-text-body;
}

.unread-tag {
  background: $color-brand-primary-bg;
  color: $color-brand-primary-dark;
}

.task-title {
  display: block;
  margin-top: $spacing-md;
  color: $color-text-primary;
  font-size: $typography-font-size-2xl;
  font-weight: $typography-font-weight-semibold;
  line-height: 1.4;
  overflow-wrap: break-word;
}

.task-desc,
.task-intro,
.helper-text,
.form-note {
  display: block;
  color: $color-text-body;
  font-size: $typography-font-size-base;
  line-height: 1.65;
  overflow-wrap: break-word;
}

.task-desc { margin-top: $spacing-sm; }
.task-intro { margin-top: $spacing-md; color: $color-text-muted; }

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
  background: $color-brand-primary-bg;
  color: $color-brand-primary-dark;
  font-size: $typography-font-size-xs;
  font-weight: $typography-font-weight-semibold;
  line-height: 36rpx;
}

.requirement-text {
  flex: 1;
  min-width: 0;
  color: $color-text-body;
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
  background: $color-bg-page;
}

.meta-label {
  display: block;
  color: $color-text-muted;
  font-size: $typography-font-size-xs;
  line-height: 1.5;
}

.meta-value {
  display: block;
  margin-top: $spacing-xs;
  color: $color-text-primary;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-semibold;
  line-height: 1.5;
  overflow-wrap: break-word;
}

.link-box {
  margin-top: $spacing-md;
  padding: $spacing-md $spacing-lg;
  border-radius: $border-radius-lg;
  background: $color-brand-primary-bg;
}

.link-label {
  display: block;
  color: $color-brand-primary-dark;
  font-size: $typography-font-size-xs;
  font-weight: $typography-font-weight-semibold;
  line-height: 1.5;
}

.link-text {
  display: block;
  margin-top: $spacing-xs;
  color: $color-text-body;
  font-size: $typography-font-size-base;
  line-height: 1.6;
  overflow-wrap: break-word;
}

.response-card {
  background: $color-bg-card;
}

.response {
  margin-top: $spacing-lg;
  padding: $spacing-lg;
  border-radius: $border-radius-xl;
  background: $color-bg-page;
}

.response-head {
  display: flex;
  align-items: center;
  gap: $spacing-md;
}

.response-sticker {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: $component-avatar-lg;
  height: $component-avatar-lg;
  border-radius: $border-radius-full;
  background: $color-brand-primary-bg;
}

.response-sticker-glyph {
  font-size: $typography-font-size-3xl;
  line-height: 1;
}

.response-meta {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: $spacing-xs;
  min-width: 0;
}

.response-name {
  color: $color-text-primary;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-semibold;
  line-height: 1.4;
  overflow-wrap: break-word;
}

.response-text {
  display: block;
  margin-top: $spacing-md;
  color: $color-text-primary;
  font-size: $typography-font-size-md;
  line-height: 1.7;
  overflow-wrap: break-word;
}

.supplement {
  margin-top: $spacing-md;
  padding: $spacing-md;
  border-radius: $border-radius-lg;
  background: $color-bg-card;
}

.supplement-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: $spacing-sm;
}

.supplement-label {
  color: $color-text-body;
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

.supplement-glyph {
  flex: none;
  font-size: $typography-font-size-base;
  line-height: 1.6;
}

.supplement-text {
  flex: 1;
  min-width: 0;
  color: $color-text-primary;
  font-size: $typography-font-size-base;
  line-height: 1.65;
  overflow-wrap: break-word;
}

.submission-tags {
  display: flex;
  flex-wrap: wrap;
  gap: $spacing-xs;
}

.submission-time {
  display: block;
  margin-top: $spacing-sm;
}

.submission-text {
  display: block;
  margin-top: $spacing-md;
  color: $color-text-primary;
  font-size: $typography-font-size-md;
  line-height: 1.7;
  overflow-wrap: break-word;
}

.submission-text--muted,
.history-text--muted {
  color: $color-text-muted;
}

.submission-image,
.history-image {
  display: block;
  width: 100%;
  height: 320rpx;
  margin-top: $spacing-md;
  border-radius: $border-radius-xl;
  background: $color-brand-primary-bg;
}

.helper-text {
  margin-top: $spacing-md;
  color: $color-text-muted;
  font-size: $typography-font-size-sm;
}

.action-row {
  display: flex;
  flex-wrap: wrap;
  gap: $spacing-md;
  margin-top: $spacing-lg;
}

.secondary-button,
.quiet-button,
.state-button,
.history-button,
.dock-cancel {
  min-height: 88rpx;
  padding: 0 $spacing-xl;
  border-radius: $border-radius-full;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-medium;
  line-height: 88rpx;
}

.secondary-button,
.state-button,
.history-button {
  background: $color-brand-primary-bg;
  color: $color-text-primary;
}

.quiet-button,
.dock-cancel {
  background: $color-bg-page;
  color: $color-text-body;
}

.quiet-button.is-danger {
  background: $color-semantic-danger-bg;
  color: $color-semantic-danger-strong;
}

.closed-button {
  margin-top: $spacing-lg;
}

.withdrawn-note {
  display: block;
  margin-top: $spacing-md;
  padding: $spacing-md;
  border-radius: $border-radius-lg;
  background: $color-semantic-warning-bg;
  color: $color-semantic-warning-strong;
  font-size: $typography-font-size-sm;
  line-height: 1.6;
}

.compose-input {
  width: 100%;
  min-height: 240rpx;
  margin-top: $spacing-md;
  padding: $spacing-md $spacing-lg;
  border: 1rpx solid $color-border-subtle;
  border-radius: $border-radius-lg;
  background: $color-bg-card;
  color: $color-text-primary;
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
  color: $color-text-muted;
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
  background: $color-brand-primary-bg;
}

.media-add {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: $spacing-xs;
  border: 2rpx dashed $color-brand-primary-light;
}

.media-add-glyph {
  color: $color-brand-primary-dark;
  font-family: remixicon;
  font-size: $typography-font-size-xl;
  line-height: 1;
}

.media-add-label {
  color: $color-brand-primary-dark;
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
  padding: $spacing-xs;
}

.media-remove-glyph {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 56rpx;
  height: 56rpx;
  border-radius: $border-radius-full;
  background: $color-bg-card;
  color: $color-text-body;
  font-family: remixicon;
  font-size: $typography-font-size-sm;
  line-height: 1;
}

.media-loading {
  position: absolute;
  right: 0;
  bottom: 0;
  left: 0;
  padding: $spacing-xs 0;
  background: $color-text-primary;
  text-align: center;
}

.media-loading-text {
  color: $color-text-on-brand;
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
  color: $color-text-primary;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-semibold;
}

.media-note {
  margin-top: $spacing-xs;
  color: $color-text-muted;
  font-size: $typography-font-size-xs;
}

.form-error {
  display: block;
  margin-top: $spacing-md;
  padding: $spacing-md;
  border-radius: $border-radius-lg;
  background: $color-semantic-danger-bg;
  color: $color-semantic-danger-strong;
  font-size: $typography-font-size-sm;
  line-height: 1.6;
}

.form-note {
  margin-top: $spacing-md;
  color: $color-text-muted;
  font-size: $typography-font-size-xs;
}

.history-section {
  margin-top: $spacing-xl;
}

.history-item {
  margin-top: $spacing-md;
  padding: $spacing-lg;
  border-radius: $border-radius-xl;
  background: $color-bg-card;
  box-shadow: $shadow-sm;
}

.history-head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: $spacing-sm $spacing-md;
}

.history-version {
  color: $color-text-primary;
  font-size: $typography-font-size-sm;
  font-weight: $typography-font-weight-semibold;
  line-height: 1.5;
}

.history-actor {
  display: block;
  margin-top: $spacing-xs;
  color: $color-text-muted;
  font-size: $typography-font-size-xs;
  line-height: 1.5;
}

.history-text {
  display: block;
  margin-top: $spacing-sm;
  color: $color-text-primary;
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
  background: $color-bg-page;
}

.history-response-label {
  display: block;
  color: $color-text-muted;
  font-size: $typography-font-size-xs;
  font-weight: $typography-font-weight-semibold;
  line-height: 1.5;
}

.history-response-glyph {
  display: block;
  margin-top: $spacing-xs;
  font-size: $typography-font-size-lg;
  line-height: 1.4;
}

.history-response-text {
  display: block;
  margin-top: $spacing-xs;
  color: $color-text-body;
  font-size: $typography-font-size-sm;
  line-height: 1.65;
  overflow-wrap: break-word;
}

.history-error {
  display: block;
  margin-top: $spacing-md;
  color: $color-semantic-danger-strong;
  font-size: $typography-font-size-sm;
  line-height: 1.5;
}

.history-button {
  margin-top: $spacing-md;
}

.history-button.is-busy {
  opacity: 0.65;
}

.compose-dock {
  display: flex;
  align-items: center;
  gap: $spacing-md;
  padding: $spacing-md $component-page-padding-x calc($spacing-md + env(safe-area-inset-bottom));
  border-top: 1rpx solid $color-border-subtle;
  background: $color-bg-card;
}

.dock-cancel {
  flex: none;
  min-width: 144rpx;
}

.dock-submit {
  flex: 1;
  min-height: 88rpx;
  border-radius: $border-radius-full;
  background: $gradient-brand;
  color: $color-text-primary;
  font-size: $typography-font-size-md;
  font-weight: $typography-font-weight-semibold;
  line-height: 88rpx;
}

.dock-submit.is-disabled {
  background: $color-border-subtle;
  color: $color-text-hint;
}

.mismatch {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: $spacing-md;
  margin-bottom: $spacing-lg;
  padding: $spacing-md $spacing-lg;
  border-radius: $border-radius-xl;
  background: $color-semantic-warning-bg;
}

.mismatch-text {
  flex: 1;
  min-width: 160rpx;
  color: $color-semantic-warning-strong;
  font-size: $typography-font-size-sm;
  line-height: 1.6;
  overflow-wrap: break-word;
}

.mismatch-button {
  flex: none;
  min-height: 88rpx;
  padding: 0 $spacing-lg;
  border-radius: $border-radius-full;
  background: $color-semantic-warning-strong;
  color: $color-text-on-brand;
  font-size: $typography-font-size-xs;
  font-weight: $typography-font-weight-medium;
  line-height: 88rpx;
}

.state-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  min-height: 56vh;
  padding: $spacing-2xl;
  text-align: center;
}

.state-orb {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 112rpx;
  height: 112rpx;
  margin-bottom: $spacing-lg;
  border-radius: $border-radius-full;
  background: $color-brand-primary-bg;
}

.state-glyph {
  color: $color-brand-primary-dark;
  font-family: remixicon;
  font-size: $typography-font-size-3xl;
  line-height: 1;
}

.state-title {
  color: $color-text-primary;
  font-size: $typography-font-size-lg;
  font-weight: $typography-font-weight-semibold;
  line-height: 1.45;
}

.state-desc {
  max-width: 520rpx;
  margin-top: $spacing-sm;
  color: $color-text-muted;
  font-size: $typography-font-size-base;
  line-height: 1.65;
  overflow-wrap: break-word;
}

.state-button {
  margin-top: $spacing-xl;
}

.state-button.is-busy {
  opacity: 0.65;
}

.skeleton-list {
  display: flex;
  flex-direction: column;
  gap: $spacing-lg;
}

.skeleton-card {
  display: flex;
  flex-direction: column;
  gap: $spacing-md;
  padding: $spacing-xl;
  border-radius: $component-card-radius;
  background: $color-bg-card;
  box-shadow: $shadow-sm;
}

.sk {
  display: block;
  height: 24rpx;
  border-radius: $border-radius-full;
  background: $color-bg-page;
  animation: sk-breathe 1.3s $animation-easing-default infinite alternate;
}

.sk-pill { width: 128rpx; height: 40rpx; }
.sk-title { width: 62%; height: 36rpx; }
.sk-line { width: 90%; }
.sk-short { width: 70%; }

@keyframes sk-breathe {
  0%, 100% { opacity: 0.55; }
  50% { opacity: 1; }
}

@media (prefers-reduced-motion: reduce) {
  .sk { animation: none; }
}
</style>
