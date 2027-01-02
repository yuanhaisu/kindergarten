<script setup>
import { computed, ref } from "vue"
import { onLoad, onShow, onUnload, onShareAppMessage } from "@dcloudio/uni-app"
import {
  createTeacherTask,
  updateTeacherTask,
  fetchTeacherTaskDetail,
  fetchTaskShareCard
} from "@/api/teacher-tasks"
import { fetchTeacherClassInfo, fetchTeacherClassList, fetchTeacherClassStudents } from "@/api/teacher-class"
import { addDays, formatDateLabel, shanghaiTodayKey } from "@/utils/time"
import { FREQ_OPTIONS, freqLabel } from "@/utils/tasks"
import {
  canSubmitTaskForm,
  watchTaskAccess,
  isRecordTask,
  lockedFieldsForTask,
  taskCreatePayload,
  reportTaskRequestFailure,
  taskEditPayload
} from "@/utils/task-record.mjs"
import {
  buildTaskSharePayload,
  prepareTaskSharePoster,
  saveTaskSharePoster,
  taskSharePalette
} from "@/utils/task-share.mjs"
import designTokens from "../../../../shared-design-tokens/tokens.json"
import PageShell from "@/components/PageShell.vue"
import { teacherSession } from "@/utils/dedicatedSession.mjs"

const SHARE_PALETTE = taskSharePalette(designTokens)

const editingId = ref(0)
const fromPage = ref("09")
const loading = ref(false)
const loadError = ref("")
const submitting = ref(false)
const submitError = ref("")
const succeeded = ref(false)
const createdId = ref(0)
const classInfo = ref({})
const classParentCount = ref(null)
const students = ref([])
const studentsError = ref("")
const studentsLoading = ref(false)
const studentsLoaded = ref(false)
const pickerOpen = ref(false)
const studentQuery = ref("")
const task = ref({})
const stats = ref({})

function defaultForm() {
  const start = shanghaiTodayKey()
  return {
    title: "",
    description: "",
    requirements: "记录一句话，或传一张照片",
    learning_link: "",
    target_student_id: 0,
    frequency: "once",
    start_date: start,
    end_date: addDays(start, 7),
    allow_late_submission: false
  }
}
const form = ref(defaultForm())
const denied = ref(false)
const access = watchTaskAccess(teacherSession, () => createdId.value || editingId.value, clearDeniedTask)
const canUseTask = access.current
onUnload(access.dispose)

function clearDeniedTask() {
  denied.value = true
  loading.value = false
  loadError.value = "任务已删除或无权查看"
  form.value = defaultForm()
  task.value = {}
  stats.value = {}
  classInfo.value = {}
  classParentCount.value = null
  students.value = []
  studentsLoaded.value = false
  studentsLoading.value = false
  studentsError.value = ""
  studentQuery.value = ""
  pickerOpen.value = false
  submitError.value = ""
  submitting.value = false
  succeeded.value = false
  createdId.value = 0
  resetShareState()
}

const isEditing = computed(() => editingId.value > 0)
const className = computed(() => classInfo.value?.name || "本班")
const parentCount = computed(() => classParentCount.value)
const submissionHistoryCount = computed(() => Number(stats.value?.submission_history_count || 0))
const structureLocked = computed(() => submissionHistoryCount.value > 0)
const activityLocked = computed(() => Boolean(task.value?.activity_id))
const lockedFields = computed(() => lockedFieldsForTask(task.value, submissionHistoryCount.value))
const isFieldLocked = (field) => lockedFields.value.includes(field)
const lockMessage = computed(() => {
  if (activityLocked.value && structureLocked.value) {
    return "活动任务由管理端整组维护；已有提交，标题、学习关系、范围、频率与日期均已锁定。"
  }
  if (activityLocked.value) {
    return "活动任务由管理端整组维护；范围、频率与日期不可单独修改。"
  }
  if (structureLocked.value) {
    return `已有 ${submissionHistoryCount.value} 条提交记录（含已撤回），标题、学习关系、范围、频率与日期已锁定；说明、提交要求与补交规则仍可修改。`
  }
  return ""
})
const selectedStudent = computed(
  () => students.value.find((student) => Number(student.student_id) === Number(form.value.target_student_id)) || null
)
const isHistoricalTarget = computed(() => isEditing.value &&
  Number(form.value.target_student_id) > 0 &&
  Number(form.value.target_student_id) === Number(task.value?.target_student_id || 0)
)
const studentRosterState = computed(() => {
  if (studentsLoading.value) return "loading"
  if (studentsError.value) return "error"
  if (!studentsLoaded.value) return "loading"
  if (!students.value.length) return "empty"
  if (selectedStudent.value) return "present"
  return isHistoricalTarget.value ? "missing" : "unselected"
})
const preservesHistoricalTarget = computed(() => isHistoricalTarget.value &&
  ["empty", "missing"].includes(studentRosterState.value)
)
const studentNote = computed(() => {
  if (studentRosterState.value === "loading") return "学生名单加载中…"
  if (studentRosterState.value === "error") return "学生名单尚未加载，请重试"
  if (studentRosterState.value === "empty") {
    return isHistoricalTarget.value ? "本班暂无在读幼儿，保留原目标仍可保存" : "本班暂无在读幼儿"
  }
  if (studentRosterState.value === "missing") return "原目标已不在当前名单，保留时仍可保存"
  return "仅该家长可见"
})
const targetStudentName = computed(() => {
  if (Number(form.value.target_student_id) <= 0) return ""
  return selectedStudent.value?.name || task.value?.target_student?.name || "原目标幼儿"
})
const filteredStudents = computed(() => {
  const query = studentQuery.value.trim()
  if (!query) return students.value
  return students.value.filter((student) => String(student.name || "").includes(query))
})
const canSubmit = computed(
  () => canUseTask() && !loadError.value && !loading.value && !submitting.value && !succeeded.value && !submitError.value && canSubmitTaskForm(
    form.value,
    isFieldLocked("target_student_id") ? true : Boolean(selectedStudent.value),
    { existingTargetID: isEditing.value ? task.value?.target_student_id || 0 : 0 }
  )
)
const scopeSummary = computed(() => {
  const target = Number(form.value.target_student_id) > 0 ? targetStudentName.value : "全班"
  const count = Number(form.value.target_student_id) > 0 || parentCount.value === null
    ? ""
    : ` · ${parentCount.value} 位家长`
  return `${target}${count} · ${freqLabel(form.value.frequency)}`
})
const lateLocked = computed(() => activityLocked.value)
const headSub = computed(() => {
  if (isEditing.value && structureLocked.value) return `${className.value} · 已有 ${submissionHistoryCount.value} 条提交记录`
  return `${className.value} · 家长提交后，老师会看到`
})
const submitLabel = computed(() => {
  if (submitting.value) return isEditing.value ? "保存中…" : "创建中…"
  return isEditing.value ? "保存修改" : "创建任务"
})
const dockHint = computed(() => {
  if (loadError.value) return loadError.value
  if (studentRosterState.value === "loading" && Number(form.value.target_student_id) > 0) return "学生名单加载中…"
  if (studentsError.value && Number(form.value.target_student_id) > 0) return "学生名单未加载，请重试"
  if (!form.value.title.trim()) return "还差任务标题"
  if (!form.value.learning_link.trim()) return "还差学习关系"
  if (Number(form.value.target_student_id) > 0 && !isFieldLocked("target_student_id") && !selectedStudent.value && !preservesHistoricalTarget.value) return "请选择幼儿"
  return structureLocked.value ? "只保存说明、提交要求和补交规则" : "发布后分享给家长"
})
const successCopy = computed(() => {
  const target = Number(form.value.target_student_id) > 0 ? targetStudentName.value : ""
  if (isEditing.value) {
    return target ? `已更新到家长端，转发给${target}家长后家长会看到` : "已更新到家长端，转发后家长会看到"
  }
  return target ? `已发布到家长端，转发给${target}家长后家长会看到` : "已发布到家长端，转发到班级群后家长会看到"
})
// 表单、底栏与名单分别向微信提交空数组，避免隐藏后仍保留上次的输入和幼儿信息。
const editorViews = computed(() => {
  if (denied.value || loading.value || (loadError.value && !succeeded.value)) return []
  return [{
    form: form.value,
    targetName: targetStudentName.value,
    scope: scopeSummary.value,
    success: successCopy.value
  }]
})
const dockViews = computed(() => denied.value || loading.value || loadError.value ? [] : [{
  error: submitError.value,
  scope: scopeSummary.value
}])
const pickerSheets = computed(() => !denied.value && pickerOpen.value ? [{
  query: studentQuery.value,
  students: filteredStudents.value
}] : [])

const shareSignature = computed(() => JSON.stringify([
  createdId.value || editingId.value,
  form.value.title,
  form.value.description,
  form.value.requirements,
  form.value.start_date,
  form.value.end_date,
  form.value.frequency,
  form.value.target_student_id,
  targetStudentName.value,
  className.value,
  classParentCount.value
]))
const shareTask = computed(() => ({
  id: createdId.value || editingId.value,
  title: form.value.title,
  description: form.value.description,
  requirements: String(form.value.requirements || "").split(/\r?\n/).map((item) => item.trim()).filter(Boolean),
  start_date: form.value.start_date,
  end_date: form.value.end_date,
  frequency: form.value.frequency,
  recognition_ritual: "sticker",
  target_student_id: Number(form.value.target_student_id || 0),
  target_student: selectedStudent.value || task.value.target_student || null
}))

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
    classInfo.value = info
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
    console.warn("[tasks-create] load class failed:", e?.message || e)
  }
  if (succeeded.value) {
    void ensureSharePoster().catch((error) => {
      console.warn("[tasks-create] refresh share poster failed:", error?.message || error)
    })
  }
}

async function loadStudents() {
  if (!canUseTask() || studentsLoading.value) return
  studentsLoading.value = true
  studentsLoaded.value = false
  studentsError.value = ""
  try {
    const res = await fetchTeacherClassStudents({}, { silent: true })
    if (!canUseTask()) return
    const list = Array.isArray(res.data?.list) ? res.data.list : []
    students.value = list
    studentsError.value = ""
    studentsLoaded.value = true
  } catch (e) {
    if (!canUseTask()) return
    reportTaskRequestFailure("roster", e)
    students.value = []
    studentsError.value = "班级学生加载失败"
  } finally {
    studentsLoading.value = false
  }
}

async function loadEdit() {
  if (!canUseTask() || loading.value) return
  loading.value = true
  loadError.value = ""
  try {
    const res = await fetchTeacherTaskDetail(editingId.value, {}, { silent: true })
    if (!canUseTask()) return
    const nextTask = res.data?.task || {}
    if (!isRecordTask(nextTask)) {
      loadError.value = "历史任务暂不在此编辑"
      return
    }
    task.value = nextTask
    stats.value = res.data?.stats || {}
    uni.setNavigationBarTitle({ title: "编辑任务" })
    form.value = {
      title: nextTask.title || "",
      description: nextTask.description || "",
      requirements: Array.isArray(nextTask.requirements) ? nextTask.requirements.join("\n") : "",
      learning_link: nextTask.learning_link || "",
      target_student_id: Number(nextTask.target_student_id || 0),
      frequency: nextTask.frequency || "once",
      start_date: nextTask.start_date || shanghaiTodayKey(),
      end_date: nextTask.end_date || addDays(shanghaiTodayKey(), 7),
      allow_late_submission: nextTask.allow_late_submission === true
    }
  } catch (e) {
    if (!canUseTask()) return
    if (access.denied(e)) return
    reportTaskRequestFailure("edit", e)
    loadError.value = e?.message || "任务加载失败"
  } finally {
    loading.value = false
  }
}

function onFormInput(field, event) {
  if (!canUseTask() || isFieldLocked(field)) return
  form.value[field] = event.detail.value
}

function onStudentQuery(event) {
  if (!canUseTask() || !pickerOpen.value) return
  studentQuery.value = event.detail.value
}

function selectScope(target) {
  if (!canUseTask() || isFieldLocked("target_student_id")) return
  form.value.target_student_id = Number(target || 0)
  pickerOpen.value = false
}

function openPicker() {
  if (!canUseTask() || isFieldLocked("target_student_id")) return
  if (studentsLoading.value) {
    uni.showToast({ title: "学生名单加载中，请稍候", icon: "none" })
    return
  }
  if (studentsError.value) {
    uni.showToast({ title: "请先重试加载学生名单", icon: "none" })
    return
  }
  studentQuery.value = ""
  pickerOpen.value = true
}

function selectStudent(student) {
  selectScope(student.student_id)
}

function selectFrequency(value) {
  if (isFieldLocked("frequency")) return
  form.value.frequency = value
}

function toggleLateSubmission(value) {
  if (lateLocked.value) {
    uni.showToast({ title: "活动任务由管理端整组维护", icon: "none" })
    return
  }
  form.value.allow_late_submission = typeof value === "boolean" ? value : !form.value.allow_late_submission
}

function onStartDate(e) {
  if (isFieldLocked("start_date")) return
  const value = e.detail.value
  form.value.start_date = value
  if (form.value.end_date < value) form.value.end_date = value
}

function onEndDate(e) {
  if (isFieldLocked("end_date")) return
  const value = e.detail.value
  if (value < form.value.start_date) {
    uni.showToast({ title: "结束日期不能早于开始日期", icon: "none" })
    return
  }
  form.value.end_date = value
}

function dismissSubmitError() {
  submitError.value = ""
}

async function submitTask() {
  if (!canUseTask() || !canSubmit.value) return
  if (form.value.end_date < form.value.start_date) {
    submitError.value = "结束日期不能早于开始日期"
    return
  }
  submitting.value = true
  submitError.value = ""
  try {
    const payload = isEditing.value
      ? taskEditPayload(form.value, { lockedFields: lockedFields.value })
      : taskCreatePayload(form.value)
    if (isEditing.value && activityLocked.value) delete payload.allow_late_submission
    const res = isEditing.value
      ? await updateTeacherTask(editingId.value, payload, { silent: true })
      : await createTeacherTask(payload, { silent: true })
    if (!canUseTask()) return
    createdId.value = Number(res.data?.id || editingId.value || 0)
    succeeded.value = true
    void ensureSharePoster().catch((e) => {
      console.warn("[tasks-create] prepare share poster failed:", e?.message || e)
    })
    const failed = Number(res.data?.notify_failed_count || 0)
    uni.showToast({ title: failed ? `已保存，${failed} 位家长未收到通知` : isEditing.value ? "已保存" : "已创建", icon: failed ? "none" : "success" })
  } catch (e) {
    if (!canUseTask()) return
    if (isEditing.value && access.denied(e)) return
    reportTaskRequestFailure("save", e)
    submitError.value = /^request:fail\b/.test(e?.errMsg || "")
      ? "网络中断，请先检查任务列表，避免重复提交"
      : e?.message || "保存失败，请重试"
  } finally {
    submitting.value = false
  }
}

function goBack() {
  const pages = getCurrentPages()
  if (pages.length > 1) {
    uni.navigateBack()
    return
  }
  if (fromPage.value === "10" && (createdId.value || editingId.value)) {
    goDetail()
    return
  }
  if (fromPage.value === "09") {
    uni.reLaunch({ url: "/pages/tasks/index" })
    return
  }
  uni.showToast({ title: "没有上一页", icon: "none" })
}

function goList() {
  const pages = getCurrentPages()
  if (fromPage.value === "09" && pages.length > 1) uni.navigateBack()
  else uni.reLaunch({ url: "/pages/tasks/index" })
}

function goDetail() {
  const id = createdId.value || editingId.value
  if (!id) return
  uni.redirectTo({ url: `/pages/tasks/detail?from=${fromPage.value === "10" ? "10" : "09"}&id=${id}` })
}

function continueEditing() {
  resetShareState()
  succeeded.value = false
}

function createAnother() {
  resetShareState()
  if (isEditing.value) {
    continueEditing()
    return
  }
  form.value = defaultForm()
  createdId.value = 0
  succeeded.value = false
  submitError.value = ""
}

const shareBusy = ref(false)
const sharePoster = ref(null)
const sharePosterSignature = ref("")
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
  const id = createdId.value || editingId.value
  if (!canUseTask() || !id) throw new Error("请先保存任务")
  const signature = shareSignature.value
  if (sharePoster.value && sharePosterSignature.value === signature) return sharePoster.value
  resetShareState()
  const generation = shareGeneration
  sharePosterPendingSignature = signature
  const current = () => canUseTask() && generation === shareGeneration &&
    (!teacherSession || signature === shareSignature.value)
  const promise = prepareTaskSharePoster({
    current,
    taskId: id,
    task: shareTask.value,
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
  const id = createdId.value || editingId.value
  if (teacherSession) return buildTaskSharePayload({
    taskId:id,
    poster:sharePosterSignature.value === shareSignature.value ? sharePoster.value : null
  })
  const payload = id > 0
    ? buildTaskSharePayload({
        taskId: id,
        title: form.value.title,
        requirements: form.value.requirements,
        targetStudentId: Number(form.value.target_student_id || 0)
      })
    : { title: "亲子任务", path: "/pages/tasks/index", imagePath: "" }
  return {
    ...payload,
    imagePath: sharePoster.value && sharePosterSignature.value === shareSignature.value ? sharePoster.value.filePath : ""
  }
})
async function shareCreated() {
  const id = createdId.value || editingId.value
  if (!canUseTask() || !id || shareBusy.value) return
  const current = () => canUseTask() && succeeded.value && id === createdId.value
  shareBusy.value = true
  uni.showLoading({ title: "生成海报", mask: true })
  try {
    await saveTaskSharePoster({
      current,
      taskId: id,
      task: shareTask.value,
      className: className.value,
      parentCount: classParentCount.value,
      targetStudentName: targetStudentName.value,
      canvasId: "task-share-canvas",
      palette: SHARE_PALETTE,
      fetchShareCard: fetchTaskShareCard
    })
    if (!current()) return
    uni.showToast({ title: "海报已保存，家长扫码打开家长端", icon: "none" })
  } catch (e) {
    if (!current()) return
    console.error("[tasks-create] share failed:", e?.message || e)
    uni.showToast({
      title: e?.stage === "generate" ? e?.message || "生成小程序码失败" : /auth|deny/i.test(e?.message || "") ? "请允许保存到相册后重试" : "保存海报失败，请重试",
      icon: "none"
    })
  } finally {
    uni.hideLoading()
    shareBusy.value = false
  }
}

onLoad((opts) => {
  editingId.value = Number(opts?.id || 0)
  fromPage.value = opts?.from || "09"
  resetShareState()
  loadClassInfo()
  loadStudents()
  if (editingId.value) loadEdit()
})

onShow(async () => {
  if (!canUseTask()) return
  const id = createdId.value || editingId.value
  if (teacherSession && id && (succeeded.value || task.value.id)) {
    resetShareState()
    // 回到前台只核对可见性，避免用服务端的旧值覆盖未保存的修改。
    try {
      await fetchTeacherTaskDetail(id, {}, { silent: true })
    } catch (e) {
      if (id === (createdId.value || editingId.value)) access.denied(e)
      return
    }
    if (canUseTask() && succeeded.value && id === createdId.value) void ensureSharePoster().catch(() => {})
    return
  }
  const pendingChanged = sharePosterPromise && sharePosterPendingSignature !== shareSignature.value
  if (!succeeded.value || pendingChanged || (sharePoster.value && sharePosterSignature.value !== shareSignature.value)) {
    resetShareState()
  }
})
</script>

<template>
  <!-- 底部双行操作区为局部布局值，tokens 暂无对应项。 -->
  <PageShell background="var(--color-identity-canvas-light)" bottom-space="190rpx">
    <view class="page">
      <view class="page-head">
        <view class="back" role="button" aria-label="返回任务" @click="goBack">‹</view>
        <view class="head-main">
          <text class="head-sub">{{ headSub }}</text>
        </view>
        <view class="head-spacer" />
      </view>

      <view v-if="loading" class="state-panel">
        <text class="state-title">任务加载中…</text>
      </view>

      <view v-else-if="loadError && !succeeded" class="state-panel">
        <text class="state-title">暂时无法编辑</text>
        <text class="state-desc">{{ loadError }}</text>
        <view v-if="denied" class="state-action" @click="goList">返回任务列表</view>
        <view v-else class="state-action" @click="loadEdit">重试</view>
      </view>

      <template v-for="(editor, editorIndex) in editorViews" :key="editorIndex">
        <view v-if="lockMessage" class="lock-banner">
          <text class="lock-title">结构已锁定</text>
          <text class="lock-copy">{{ lockMessage }}</text>
        </view>

        <view class="form-card">
          <text class="card-title">任务内容</text>

          <view class="field" :class="{ 'is-locked': isFieldLocked('title') }">
            <view class="field-head">
              <text class="field-label">任务标题 <text class="required">必填</text></text>
              <text v-if="isFieldLocked('title')" class="lock-tag">已锁定</text>
              <text v-else class="counter">{{ editor.form.title.length }}/40</text>
            </view>
            <input
              :value="editor.form.title"
              @input="onFormInput('title', $event)"
              class="text-input"
              :disabled="isFieldLocked('title')"
              maxlength="40"
              placeholder="如：每日阅读 10 分钟"
            />
          </view>

          <view class="field">
            <view class="field-head">
              <text class="field-label">任务说明</text>
              <text class="counter">{{ editor.form.description.length }}/200</text>
            </view>
            <textarea
              :value="editor.form.description"
              @input="onFormInput('description', $event)"
              class="text-area"
              maxlength="200"
              placeholder="如：每天陪孩子读 10 分钟绘本"
            />
          </view>

          <view class="field">
            <view class="field-head">
              <text class="field-label">提交要求</text>
              <text class="counter">{{ editor.form.requirements.length }}/60</text>
            </view>
            <textarea
              :value="editor.form.requirements"
              @input="onFormInput('requirements', $event)"
              class="text-area is-compact"
              maxlength="60"
              placeholder="每行一条，如：记录一句话或传一张照片"
            />
          </view>

          <view class="field" :class="{ 'is-locked': isFieldLocked('learning_link') }">
            <view class="field-head">
              <text class="field-label">和幼儿园学习的关系 <text class="required">必填</text></text>
              <text v-if="isFieldLocked('learning_link')" class="lock-tag">已锁定</text>
              <text v-else class="counter">{{ editor.form.learning_link.length }}/80</text>
            </view>
            <input
              :value="editor.form.learning_link"
              @input="onFormInput('learning_link', $event)"
              class="text-input"
              :disabled="isFieldLocked('learning_link')"
              maxlength="80"
              placeholder="如：延续本周的春天主题"
            />
          </view>
        </view>

        <view class="form-card">
          <text class="card-title">安排与回应</text>

          <view class="field" :class="{ 'is-locked': isFieldLocked('target_student_id') }">
            <view class="field-head">
              <text class="field-label">范围</text>
              <text v-if="isFieldLocked('target_student_id')" class="lock-tag">已锁定</text>
            </view>
            <view class="segment">
              <view
                class="seg"
                :class="{ 'is-on': Number(editor.form.target_student_id) === 0 }"
                @click="selectScope(0)"
              >全班</view>
              <view
                class="seg"
                :class="{ 'is-on': Number(editor.form.target_student_id) > 0 }"
                @click="openPicker"
              >个别幼儿</view>
            </view>
            <view v-if="Number(editor.form.target_student_id) > 0" class="student-trigger" @click="openPicker">
              <view class="student-copy">
                <text class="student-name">{{ editor.targetName || "请选择幼儿" }}</text>
                <text class="student-note">{{ studentNote }}</text>
              </view>
              <text class="chev">›</text>
            </view>
            <text v-if="studentsError" class="inline-error" @click="loadStudents">学生名单加载失败，点击重试</text>
          </view>

          <view class="field" :class="{ 'is-locked': isFieldLocked('frequency') }">
            <view class="field-head">
              <text class="field-label">频率</text>
              <text v-if="isFieldLocked('frequency')" class="lock-tag">已锁定</text>
            </view>
            <view class="segment">
              <view
                v-for="item in FREQ_OPTIONS"
                :key="item.value"
                class="seg"
                :class="{ 'is-on': editor.form.frequency === item.value }"
                @click="selectFrequency(item.value)"
              >{{ item.label }}</view>
            </view>
          </view>

          <view class="field" :class="{ 'is-locked': isFieldLocked('start_date') || isFieldLocked('end_date') }">
            <view class="field-head">
              <text class="field-label">起止日期</text>
              <text v-if="isFieldLocked('start_date') || isFieldLocked('end_date')" class="lock-tag">已锁定</text>
            </view>
            <view class="date-row">
              <picker mode="date" :value="editor.form.start_date" :disabled="isFieldLocked('start_date')" @change="onStartDate">
                <view class="date-cell">
                  <text class="date-cap">开始</text>
                  <text class="date-value">{{ formatDateLabel(editor.form.start_date) || "选择日期" }}</text>
                </view>
              </picker>
              <picker mode="date" :value="editor.form.end_date" :disabled="isFieldLocked('end_date')" @change="onEndDate">
                <view class="date-cell">
                  <text class="date-cap">结束</text>
                  <text class="date-value">{{ formatDateLabel(editor.form.end_date) || "选择日期" }}</text>
                </view>
              </picker>
            </view>
          </view>

          <view class="late-row">
            <view class="late-copy">
              <text class="field-label">截止后允许补交</text>
              <text class="fixed-note">{{ editor.form.allow_late_submission ? "截止后家长仍可补交，直到管理端结束任务" : "截止后不可补交，任务到期自动结束" }}</text>
            </view>
            <view class="segment late-segment" :class="{ 'is-disabled': lateLocked }">
              <view
                class="seg"
                :class="{ 'is-on': !editor.form.allow_late_submission }"
                @click="toggleLateSubmission(false)"
              >不允许</view>
              <view
                class="seg"
                :class="{ 'is-on': editor.form.allow_late_submission }"
                @click="toggleLateSubmission(true)"
              >允许</view>
            </view>
          </view>

          <view class="field">
            <text class="field-label">回应方式</text>
            <view class="fixed-row">
              <view class="fixed-copy">
                <text class="fixed-value">贴纸 + 文字</text>
                <text class="fixed-note">记录型任务固定 · 家长提交后，老师会看到</text>
              </view>
            </view>
          </view>
        </view>


        <view v-if="succeeded" class="success-card">
          <text class="success-title">{{ isEditing ? "任务已更新" : "任务已创建" }}</text>
          <text class="success-copy">{{ editor.success }}</text>
          <view class="success-summary">
            <text class="success-task-title">{{ editor.form.title }}</text>
            <text class="success-meta">{{ editor.scope }} · {{ formatDateLabel(editor.form.start_date) }}–{{ formatDateLabel(editor.form.end_date) }}</text>
            <text v-if="editor.form.description" class="success-desc">{{ editor.form.description }}</text>
            <text class="success-type">记录型</text>
          </view>
          <view class="success-actions">
            <button class="state-action" open-type="share" :disabled="!sharePoster">分享给家长</button>
            <view class="state-action is-secondary" @click="shareCreated">保存海报</view>
            <view v-if="isEditing" class="state-action is-secondary" @click="goDetail">查看任务</view>
          </view>
        </view>
      </template>
    </view>

    <template #bottom>
      <view v-for="(dock, dockIndex) in dockViews" :key="dockIndex" class="dock">
        <template v-if="dock.error">
          <view class="dock-copy" role="alert">
            <text class="error-strip">{{ dock.error }}</text>
            <text class="dock-hint">填写内容已保留，检查后可重新提交</text>
          </view>
          <button class="dismiss-error" @click="dismissSubmitError">返回检查</button>
        </template>
        <template v-else>
          <view class="dock-copy">
            <text class="dock-summary">{{ succeeded ? (isEditing ? "修改已保存" : "任务已创建") : dock.scope }}</text>
            <text class="dock-hint">{{ succeeded ? "转发给家长，或保存海报" : dockHint }}</text>
          </view>
          <view v-if="!succeeded" class="dock-btn" :class="{ 'is-disabled': !canSubmit }" @click="submitTask">
            {{ submitLabel }}
          </view>
          <view v-else class="dock-btn" @click="createAnother">{{ isEditing ? "继续编辑" : "再建一个" }}</view>
        </template>
      </view>
    </template>

    <view v-for="(sheet, sheetIndex) in pickerSheets" :key="sheetIndex" class="sheet-layer">
      <view class="sheet-mask" @click="pickerOpen = false" @touchmove.stop.prevent />
      <view class="sheet">
        <view class="sheet-grab" />
        <view class="sheet-head">
          <view>
            <text class="sheet-title">选择幼儿</text>
            <text class="sheet-sub">选择后只通知这位家长</text>
          </view>
          <view class="sheet-close" @click="pickerOpen = false">×</view>
        </view>
        <view class="picker-search">
          <input :value="sheet.query" class="text-input" placeholder="搜索幼儿姓名" @input="onStudentQuery" />
        </view>
        <scroll-view scroll-y class="picker-list">
          <view
            v-for="student in sheet.students"
            :key="student.student_id"
            class="picker-option"
            :class="{ 'is-selected': Number(form.target_student_id) === Number(student.student_id) }"
            @click="selectStudent(student)"
          >
            <view class="picker-avatar">{{ String(student.name || "生").slice(0, 1) }}</view>
            <text class="picker-name">{{ student.name }}</text>
            <text v-if="Number(form.target_student_id) === Number(student.student_id)" class="picker-check">✓</text>
          </view>
          <view v-if="sheet.students.length === 0" class="picker-empty">没有匹配的幼儿</view>
        </scroll-view>
      </view>
    </view>

    <!-- 分享海报使用离屏 Canvas；尺寸与 task-share.mjs 的 750px 设计稿一致。 -->
    <canvas
      canvas-id="task-share-canvas"
      id="task-share-canvas"
      style="position: fixed; left: -2000px; top: 0; width: 750px; height: 1320px;"
    />
  </PageShell>
</template>

<style scoped lang="scss">
.page {
  display: flex;
  flex-direction: column;
  gap: $spacing-lg;
}

.page-head {
  display: flex;
  align-items: center;
  gap: $spacing-md;
}

.back,
.head-spacer {
  width: $component-input-height;
  height: $component-input-height;
  flex: none;
}

.back {
  display: flex;
  align-items: center;
  justify-content: center;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-3xl;
  line-height: 1;
}

.head-main {
  min-width: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: $spacing-xs;
}

.head-sub {
  color: $color-identity-dna-ink-mid;
  font-size: $typography-font-size-sm;
  line-height: 1.5;
}

.lock-banner {
  display: flex;
  flex-direction: column;
  gap: $spacing-sm;
  padding: $spacing-sm $spacing-md;
  border: 1rpx solid $color-identity-dna-hair-strong;
  border-radius: $border-radius-dna-card;
  background: $color-identity-dna-bone-cool;
}

.lock-title {
  color: $color-identity-dna-terracotta-text;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-semibold;
}

.lock-copy {
  color: $color-identity-dna-pine-soft;
  font-size: $typography-font-size-sm;
  line-height: 1.6;
}

.form-card,
.success-card,
.state-panel {
  display: flex;
  flex-direction: column;
  gap: $spacing-md;
  padding: $spacing-sm $component-page-padding-x;
  border: 1rpx solid $color-identity-dna-hair-soft;
  border-radius: $border-radius-dna-card;
  background: $color-identity-dna-card;
  box-shadow: none;
}

.card-title {
  color: $color-identity-dna-pine;
  font-family: $typography-font-family-serif;
  font-size: calc($typography-font-size-h1 / 2rpx * 1px);
  font-weight: $typography-font-weight-normal;
}

.field {
  display: flex;
  flex-direction: column;
  gap: $spacing-sm;
}

.field.is-locked {
  // 锁定态透明度为局部视觉值。
  opacity: 0.72;
}

.field-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: $spacing-sm;
}

.field-label {
  color: $color-identity-dna-pine-soft;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-semibold;
  line-height: 1.4;
}

.required {
  margin-left: $spacing-xs;
  color: $color-identity-dna-danger;
  font-size: $typography-font-size-xs;
  font-weight: $typography-font-weight-medium;
}

.counter,
.lock-tag {
  flex: none;
  color: $color-identity-dna-ink-mid;
  font-size: $typography-font-size-xs;
  line-height: 1.5;
}

.lock-tag {
  padding: 0 $spacing-xs;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  background: $color-identity-dna-card-soft;
}

.text-input,
.text-area {
  width: 100%;
  box-sizing: border-box;
  border: 1rpx solid $color-identity-dna-hair;
  border-radius: $component-input-radius;
  background: $color-identity-dna-card-soft;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-md;
}

.text-input {
  height: $component-input-height;
  padding: 0 $spacing-md;
}

.text-area {
  // 文本域高度为局部排版值，tokens 暂无对应项。
  min-height: 168rpx;
  padding: $spacing-md;
  line-height: 1.6;
}

.text-area.is-compact {
  min-height: 120rpx;
}

.text-input[disabled],
.text-area[disabled] {
  background: $color-identity-dna-card;
  color: $color-identity-dna-ink-mid;
}

.segment {
  display: flex;
  gap: $spacing-xs;
  padding: $spacing-xs;
  border: 1rpx solid $color-identity-dna-hair;
  border-radius: $border-radius-lg;
  background: $color-identity-dna-card-soft;
}

.seg {
  flex: 1;
  min-width: 0;
  min-height: $component-input-height;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  color: $color-identity-dna-ink-mid;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-medium;
}

.seg.is-on {
  background: $color-identity-dna-sage-soft;
  color: $color-identity-dna-pine;
  font-weight: $typography-font-weight-semibold;
  box-shadow: none;
}

.student-trigger,
.fixed-row {
  min-height: $component-input-height;
  padding: $spacing-sm $spacing-md;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: $spacing-md;
  border: 1rpx solid $color-identity-dna-hair;
  border-radius: $component-input-radius;
  background: $color-identity-dna-card-soft;
}

.student-copy,
.fixed-copy,
.late-copy {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: $spacing-xs;
}

.student-name,
.fixed-value {
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-md;
  font-weight: $typography-font-weight-semibold;
}

.student-note,
.fixed-note {
  color: $color-identity-dna-ink-mid;
  font-size: $typography-font-size-xs;
  line-height: 1.5;
}

.late-row {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: $spacing-sm;
}

.late-segment.is-disabled {
  opacity: 0.6;
}

.chev {
  flex: none;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-xl;
}

.inline-error {
  color: $color-identity-dna-danger;
  font-size: $typography-font-size-xs;
  line-height: 1.5;
}

.date-row {
  display: flex;
  gap: $spacing-md;
}

.date-row picker {
  flex: 1;
  min-width: 0;
}

.date-cell {
  // 日期格高度为局部排版值。
  min-height: 112rpx;
  padding: $spacing-sm $spacing-md;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: $spacing-xs;
  border: 1rpx solid $color-identity-dna-hair;
  border-radius: $component-input-radius;
  background: $color-identity-dna-card-soft;
}

.date-cap {
  color: $color-identity-dna-ink-mid;
  font-size: $typography-font-size-xs;
}

.date-value {
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-semibold;
}

.error-strip {
  min-width: 0;
  overflow-wrap: anywhere;
  color: $color-identity-dna-danger;
  font-size: $typography-font-size-md;
  font-weight: $typography-font-weight-semibold;
  line-height: 1.5;
}

.dismiss-error {
  flex: none;
  margin: 0;
  padding: 0 $spacing-lg;
  line-height: $component-input-height;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  background: $color-identity-dna-pine;
  color: $color-identity-dna-bone;
  font-weight: $typography-font-weight-semibold;
  font-size: $typography-font-size-md;
}

.dismiss-error::after {
  border: 0;
}

.success-title {
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-2xl;
  font-weight: $typography-font-weight-bold;
}

.success-copy {
  color: $color-identity-dna-pine-soft;
  font-size: $typography-font-size-base;
  line-height: 1.6;
}

.success-summary {
  display: flex;
  flex-direction: column;
  gap: $spacing-sm;
  padding: $spacing-md;
  border-radius: $border-radius-lg;
  background: $color-identity-dna-card-soft;
}

.success-task-title {
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-lg;
  font-weight: $typography-font-weight-semibold;
}

.success-meta,
.success-desc {
  color: $color-identity-dna-ink-mid;
  font-size: $typography-font-size-sm;
  line-height: 1.6;
}

.success-type {
  align-self: flex-start;
  padding: 0 $spacing-sm;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  background: $color-identity-dna-sage-soft;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-xs;
  line-height: 1.8;
}

.success-actions {
  display: flex;
  gap: $spacing-md;
}

.state-action {
  flex: 1;
  min-height: $component-input-height;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  background: $color-identity-dna-pine;
  color: $color-identity-dna-bone;
  font-family: inherit;
  font-size: $typography-font-size-md;
  font-weight: $typography-font-weight-semibold;
  line-height: 1.5;
}

.state-action::after {
  border: none;
}

.state-action.is-secondary {
  border: 1rpx solid $color-identity-dna-hair;
  background: $color-identity-dna-card;
  color: $color-identity-dna-pine-soft;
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

.dock {
  box-sizing: border-box;
  padding: $spacing-md $component-page-padding-x calc(#{$spacing-md} + env(safe-area-inset-bottom));
  display: flex;
  align-items: center;
  gap: $spacing-md;
  border-top: 1rpx solid $color-identity-dna-hair;
  background: $color-identity-dna-card;
}

.dock-copy {
  min-width: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: $spacing-xs;
}

.dock-summary {
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-semibold;
  line-height: 1.4;
}

.dock-hint {
  color: $color-identity-dna-ink-mid;
  font-size: $typography-font-size-xs;
  line-height: 1.4;
}

.dock-btn {
  flex: none;
  // 底栏按钮最小宽度为局部布局值。
  min-width: 220rpx;
  min-height: $component-input-height;
  padding: 0 $spacing-lg;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  background: $color-identity-dna-pine;
  color: $color-identity-dna-bone;
  font-size: $typography-font-size-md;
  font-weight: $typography-font-weight-semibold;
}

.dock-btn.is-disabled {
  background: $color-identity-dna-hair;
  color: $color-identity-dna-ink-bone;
  box-shadow: none;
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
  max-height: 82vh;
  display: flex;
  flex-direction: column;
  border-radius: $border-radius-2xl $border-radius-2xl 0 0;
  background: $color-identity-dna-card;
  box-shadow: none;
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
  border-bottom: 1rpx solid $color-identity-dna-card-soft;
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
}

.sheet-close {
  width: $component-input-height;
  height: $component-input-height;
  display: flex;
  align-items: center;
  justify-content: center;
  color: $color-identity-dna-pine-soft;
  font-size: $typography-font-size-2xl;
}

.picker-search {
  padding: $spacing-md $spacing-lg;
}

.picker-list {
  max-height: 52vh;
  padding: 0 $spacing-lg $spacing-lg;
}

.picker-option {
  // 幼儿行高度为局部排版值。
  min-height: 104rpx;
  display: flex;
  align-items: center;
  gap: $spacing-md;
  border-bottom: 1rpx solid $color-identity-dna-card-soft;
}

.picker-option.is-selected {
  color: $color-identity-dna-sage-deep;
}

.picker-avatar {
  width: $component-avatar-sm;
  height: $component-avatar-sm;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  background: $color-identity-dna-sage-soft;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-md;
  font-weight: $typography-font-weight-semibold;
}

.picker-name {
  flex: 1;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-md;
}

.picker-check {
  color: $color-identity-dna-sage-deep;
  font-size: $typography-font-size-lg;
}

.picker-empty {
  padding: $spacing-xl 0;
  color: $color-identity-dna-ink-mid;
  font-size: $typography-font-size-base;
  text-align: center;
}
</style>
