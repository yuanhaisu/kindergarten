<script setup>
/**
 * 新建请假 · DNA v1
 *
 * 提交按钮固定在底栏：未填齐时按钮呈禁用外观，但点击只做就地校验
 * （三处红字 + 底栏「还需填写」），不发请求也不弹 toast。
 * 请假类型不作为阻断项：后端 leave_type 缺省落 other。
 */
import { computed, readonly, ref } from "vue"
import { onLoad, onUnload } from "@dcloudio/uni-app"
import { parentSession } from "@/utils/dedicatedSession.mjs"
import { bindParentDraft } from "@/utils/dedicatedDraft.mjs"
import { ensureLogin } from "@/utils/login"
import { fetchParentHomeOverview } from "@/api/parent-home"
import { getCurrentStudentId, syncCurrentStudentFromOverview } from "@/utils/currentStudent"
import { createLeave } from "@/api/parent-leave"
import { uploadFile } from "@/api/http"
import config from "@/config/env"
import {
  formatDateLabel,
  formatMonthTitle,
  formatWeekday,
  formatYmd,
  inclusiveDays,
  parseDateOnly,
  todayKey
} from "@/utils/time"
import { LEAVE_TYPES } from "@/utils/leave"
import DnaPage from "@/dna/DnaPage.vue"
import DnaCard from "@/dna/DnaCard.vue"
import DnaButton from "@/dna/DnaButton.vue"
import DnaStateBlock from "@/dna/DnaStateBlock.vue"
import { createMediaErrorHandler } from "@/utils/mediaRefresh"

const onMediaError = createMediaErrorHandler(() => loadChild())

const WEEKDAYS = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"]
const MAX_PHOTOS = 3
const MAX_PHOTO_BYTES = 20 * 1024 * 1024
const MAX_REASON_LENGTH = 500

const todayStr = todayKey()

const loading = ref(true)
const loadError = ref("")
const child = ref({ id: 0, name: "", class_name: "" })
const emptyForm = () => ({
  student_id: 0,
  leave_type: "",
  reason: "",
  start_date: "",
  end_date: "",
  emergency_contact: { name: "", phone: "" }
})
const form = ref(emptyForm())
const optionalOpen = ref(false)
const photos = ref([])
const attempted = ref(false)
const submitting = ref(false)
const submitted = ref(false)
const submitFailed = ref(false)

let photoSeq = 0
let uploadKey = null
let pendingPicker = null
function finishUpload(key) {
  if (!key || (parentSession && uploadKey !== key)) return
  uploadKey = null
  uni.hideLoading()
}

// 专属页自行承接错误，避免旧请求在下一页弹出全局提示。
const draftFeedback = parentSession ? { silent: true } : undefined
const draftClosed = ref(false)
const draftActive = bindParentDraft(parentSession, onUnload, () => {
  draftClosed.value = true
  pendingPicker = null
  sheetOpen.value = false
  sheetPending.value = ""
  submitFailed.value = false
  submitting.value = false
  photos.value = []
  child.value = { id: 0, name: "", class_name: "" }
  // 旧原生输入可能在页面撤下后才更新 v-model，空表单不再接收更新。
  form.value = readonly(emptyForm())
  loading.value = false
  loadError.value = "当前身份或孩子已变更"
  finishUpload(uploadKey)
})

const missing = computed(() => {
  const list = []
  if (!form.value.start_date) list.push("开始日期")
  if (!form.value.end_date) list.push("结束日期")
  if (!form.value.reason.trim()) list.push("请假原因")
  return list
})
const fieldErrors = computed(() => ({
  start: !form.value.start_date ? "请选择开始日期" : "",
  end: !form.value.end_date ? "请选择结束日期" : "",
  reason: !form.value.reason.trim() ? "请填写请假原因" : ""
}))
const showFieldErrors = computed(() => attempted.value && !loading.value && !loadError.value)
const showBlockingHint = computed(
  () => showFieldErrors.value && missing.value.length > 0
)
const days = computed(() => inclusiveDays(form.value.start_date, form.value.end_date))
const reasonLength = computed(() => Array.from(form.value.reason || "").length)
const childLabel = computed(() =>
  [child.value.name, child.value.class_name].filter(Boolean).join(" · ")
)
const startDateLabel = computed(() => formatDateLabel(form.value.start_date) || "请选择")
const endDateLabel = computed(() => formatDateLabel(form.value.end_date) || "请选择")
const canAddPhoto = computed(
  () => !submitting.value && !loading.value && photos.value.length < MAX_PHOTOS
)
const canSubmit = computed(
  () =>
    !loading.value &&
    !loadError.value &&
    !submitting.value &&
    !submitted.value &&
    missing.value.length === 0
)
// DnaPage 在 JS 边界接收完整 CSS 长度；失败条额外预留 100rpx。
const dockSpace = computed(() => (submitFailed.value ? "340rpx" : "240rpx"))

const dockHint = computed(() => {
  if (loading.value) return "正在加载…"
  if (loadError.value) return "加载失败，请重试"
  if (submitting.value) return "正在提交，请稍候"
  if (showBlockingHint.value) return `还需填写：${missing.value.join("、")}`
  if (!form.value.start_date || !form.value.end_date) return "请选择请假时间 · 提交后进入待审批"
  return `共 ${days.value} 天 · 提交后进入待审批`
})

const daysTotalText = computed(() => (days.value > 0 ? `共 ${days.value} 天` : "共 — 天"))
const daysNote = computed(() => (days.value > 0 ? "含首尾两天" : "选择日期后自动计算"))
const startWeekday = computed(() => formatWeekday(form.value.start_date))
const endWeekday = computed(() => formatWeekday(form.value.end_date))

// ---- 日期弹层 -------------------------------------------------
const sheetOpen = ref(false)
const sheetField = ref("start")
const sheetYear = ref(0)
const sheetMonth = ref(0)
const sheetPending = ref("")

const sheetTitle = computed(() => (sheetField.value === "start" ? "开始日期" : "结束日期"))
const sheetMonthLabel = computed(() => formatMonthTitle(sheetYear.value, sheetMonth.value))
// 结束日期下限：开始日期（若已选且晚于今天）；开始日期下限：今天。
const sheetMinDate = computed(() =>
  sheetField.value === "end" ? form.value.start_date || todayStr : todayStr
)
const sheetConfirmDisabled = computed(
  () => !sheetPending.value || sheetPending.value < sheetMinDate.value
)

const prevMonthDisabled = computed(() => {
  const now = new Date()
  return (
    sheetYear.value < now.getFullYear() ||
    (sheetYear.value === now.getFullYear() && sheetMonth.value <= now.getMonth())
  )
})

const calendarCells = computed(() => {
  const year = sheetYear.value
  const month = sheetMonth.value
  const leading = (new Date(year, month, 1).getDay() + 6) % 7
  const total = new Date(year, month + 1, 0).getDate()
  const cells = []
  for (let i = 0; i < leading; i += 1) cells.push({ key: `blank-${i}`, blank: true })
  const minDate = sheetMinDate.value
  for (let day = 1; day <= total; day += 1) {
    const dateStr = formatYmd(new Date(year, month, day))
    cells.push({
      key: dateStr,
      blank: false,
      day,
      dateStr,
      disabled: dateStr < minDate,
      selected: dateStr === sheetPending.value,
      today: dateStr === todayStr
    })
  }
  return cells
})

function selectType(key) {
  if (draftClosed.value || submitting.value || loading.value) return
  form.value.leave_type = key
}

function openSheet(field) {
  if (submitting.value || loading.value || loadError.value) return
  const base =
    field === "start"
      ? form.value.start_date
      : form.value.end_date || form.value.start_date
  const anchor = (base && parseDateOnly(base)) || new Date()
  sheetField.value = field
  sheetYear.value = anchor.getFullYear()
  sheetMonth.value = anchor.getMonth()
  sheetPending.value = base || ""
  sheetOpen.value = true
}

function closeSheet() {
  sheetOpen.value = false
}

function moveMonth(delta) {
  if (draftClosed.value) return
  if (delta < 0 && prevMonthDisabled.value) return
  const next = new Date(sheetYear.value, sheetMonth.value + delta, 1)
  sheetYear.value = next.getFullYear()
  sheetMonth.value = next.getMonth()
  // 翻月不清空待选日期：翻走再翻回时选中态与「确定」都要保留（审查 P2-1）。
}

function pickDate(cell) {
  if (draftClosed.value || !cell || cell.blank || cell.disabled) return
  sheetPending.value = cell.dateStr
}

function confirmSheet() {
  if (draftClosed.value || sheetConfirmDisabled.value) return
  const picked = sheetPending.value
  if (sheetField.value === "start") {
    form.value.start_date = picked
    // 结束日期不得早于开始日期：开始后移时结束自动跟随。
    if (form.value.end_date && form.value.end_date < picked) {
      form.value.end_date = picked
    }
  } else {
    form.value.end_date = picked
  }
  sheetOpen.value = false
}

// ---- 孩子信息 -------------------------------------------------
async function loadChild() {
  if (draftClosed.value) return
  loading.value = true
  loadError.value = ""
  try {
    await ensureLogin()
    if (!draftActive()) throw new Error("当前身份或孩子已变更")
    const res = await fetchParentHomeOverview(getCurrentStudentId() || undefined, draftFeedback)
    const stu = res.data?.current_student
    if (!stu?.id || !draftActive(stu.id)) throw new Error("未获取到孩子信息")
    syncCurrentStudentFromOverview(res.data)
    child.value = {
      id: stu.id,
      name: stu.name || "",
      class_name: stu.class_name || ""
    }
    form.value.student_id = stu.id
  } catch (err) {
    if (draftClosed.value) return
    console.warn("[leave-create] load child failed:", err?.message || err)
    loadError.value = "孩子信息加载失败"
  } finally {
    loading.value = false
  }
}

// ---- 取消后重提 -------------------------------------------------
function validDateKey(value) {
  const raw = String(value || "")
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return ""
  const parsed = parseDateOnly(raw)
  return parsed && !Number.isNaN(parsed.getTime()) && formatYmd(parsed) === raw ? raw : ""
}

function applyResubmitPrefill(options) {
  if (String(options?.from || "") !== "10") return
  if (LEAVE_TYPES.some(item => item.key === options.type)) {
    form.value.leave_type = options.type
  }
  const start = validDateKey(options.start)
  const end = validDateKey(options.end)
  if (start && start >= todayStr) {
    form.value.start_date = start
    if (end && end >= start) form.value.end_date = end
  } else if (end && end >= todayStr) {
    form.value.end_date = end
  }
  const rawReason = String(options.reason || "")
  let reason = rawReason
  try {
    reason = decodeURIComponent(rawReason)
  } catch (err) {
    console.warn("[leave-create] decode resubmit reason failed:", err?.message || err)
  }
  if (reason) form.value.reason = Array.from(reason).slice(0, MAX_REASON_LENGTH).join("")
}

// ---- 附件上传 -------------------------------------------------
function photoName(file, index) {
  const raw = String(file?.name || "").trim()
  if (raw) return raw
  return `照片 ${index + 1}`
}

async function runUpload(key) {
  if (!draftActive(form.value.student_id)) return
  const photo = photos.value.find(p => p.key === key)
  if (!photo || !photo.localPath) return
  photos.value = photos.value.map(p => (p.key === key ? { ...p, status: "uploading" } : p))
  uploadKey = key
  uni.showLoading({ title: "上传中", mask: true })
  try {
    // 上传走 http.js：401 会静默续期并重放一次，不再手工拼 Authorization / 解包络。
    const res = await uploadFile({
      url: config.uploadURL,
      filePath: photo.localPath,
      formData: { biz_type: "leave" },
      silent: true
    })
    if (!draftActive(form.value.student_id)) return
    const data = res.data || {}
    if (!data.file_url) {
      photos.value = photos.value.map(p => (p.key === key ? { ...p, status: "failed" } : p))
      uni.showToast({ title: "照片上传失败", icon: "none" })
      return
    }
    photos.value = photos.value.map(p =>
      p.key === key
        ? {
            ...p,
            status: "done",
            file_url: data.file_url,
            file_name: data.file_name || p.file_name,
            file_size: Number(data.file_size) || p.file_size
          }
        : p
    )
    uni.showToast({ title: "照片已上传", icon: "success" })
  } catch (err) {
    if (!draftActive(form.value.student_id)) return
    photos.value = photos.value.map(p => (p.key === key ? { ...p, status: "failed" } : p))
    // 服务端包络的 message 更具体；网络/本地失败沿用页面原文案。
    const message = typeof err?.code === "number" && err.code !== 0 && err.message ? err.message : "照片上传失败"
    uni.showToast({ title: message, icon: "none" })
  } finally {
    finishUpload(key)
  }
}

function addPhotos() {
  if (!draftActive(form.value.student_id)) return
  if (submitting.value || loading.value || photos.value.length >= MAX_PHOTOS) return
  if (parentSession && (pendingPicker || submitted.value || uploadKey)) return
  // 原生选择器可能先触发 onShow 再返回选图结果。仅允许本次选择结束等待。
  const finishPicker = () => {
    if (!parentSession) return true
    if (pendingPicker !== finishPicker || !draftActive(form.value.student_id)) return false
    pendingPicker = null
    return true
  }
  if (parentSession) pendingPicker = finishPicker
  const options = {
    count: MAX_PHOTOS - photos.value.length,
    sizeType: ["compressed"],
    sourceType: ["album", "camera"],
    success: async res => {
      if (!finishPicker()) return
      const files = res.tempFiles || []
      for (let i = 0; i < files.length; i += 1) {
        if (!draftActive(form.value.student_id) || photos.value.length >= MAX_PHOTOS) break
        const file = files[i]
        const path = file?.path || res.tempFilePaths?.[i] || ""
        if (!path) continue
        if (Number(file?.size) > MAX_PHOTO_BYTES) {
          uni.showToast({ title: "单张图片不能超过 20MB", icon: "none" })
          continue
        }
        photoSeq += 1
        const name = photoName(file, photos.value.length)
        const entry = {
          key: `photo-${photoSeq}`,
          localPath: path,
          status: "uploading",
          file_url: "",
          file_name: name,
          file_size: Number(file?.size) || 0
        }
        photos.value = [...photos.value, entry]
        await runUpload(entry.key)
      }
    },
    fail: err => {
      if (!finishPicker()) return
      // 用户主动取消不提示。
      if (String(err?.errMsg || "").includes("cancel")) return
      if (parentSession) console.warn("[leave-create] chooseImage failed")
      uni.showToast({ title: "选择照片失败", icon: "none" })
    }
  }
  try {
    uni.chooseImage(options)
  } catch (err) {
    if (!parentSession) throw err
    options.fail(err)
  }
}

function removePhoto(key) {
  if (submitting.value) return
  photos.value = photos.value.filter(p => p.key !== key)
}

function retryPhoto(key) {
  if (submitting.value || pendingPicker || (parentSession && (uploadKey || submitted.value))) return
  const photo = photos.value.find(p => p.key === key)
  // 上传中的照片不重复发起；只有失败的才允许重试。
  if (!photo || photo.status !== "failed") return
  runUpload(key)
}

function photoPayload() {
  return photos.value
    .filter(p => p.status === "done" && p.file_url)
    .map(p => ({
      file_url: p.file_url,
      file_type: "image",
      file_name: p.file_name,
      file_size: p.file_size
    }))
}

// ---- 提交 -----------------------------------------------------
function goBack() {
  uni.navigateBack({
    // 无历史时留在本页，符合 B/PRD 的返回语义。
    fail: () => {}
  })
}

function backToList() {
  uni.redirectTo({ url: "/pages/leave/index" })
}

async function handleSubmit(isRetry = false) {
  if (!draftActive(form.value.student_id) || pendingPicker || (parentSession && uploadKey)) return
  attempted.value = true
  if (loading.value || loadError.value || submitting.value || submitted.value) return
  // 校验失败只留在页面上：不发请求、不弹 toast（设计稿「点击不提交」）。
  if (missing.value.length > 0) return
  if (form.value.start_date < todayStr) {
    uni.showToast({ title: "开始日期不能早于今天", icon: "none" })
    return
  }
  if (form.value.end_date < form.value.start_date) {
    uni.showToast({ title: "结束日期不能早于开始日期", icon: "none" })
    return
  }
  if (!form.value.student_id) {
    uni.showToast({ title: "未获取到孩子信息", icon: "none" })
    return
  }
  if (photos.value.some(p => p.status === "uploading")) {
    uni.showToast({ title: "照片上传中，请稍候", icon: "none" })
    return
  }
  submitting.value = true
  submitFailed.value = false
  try {
    const payload = {
      student_id: form.value.student_id,
      reason: form.value.reason.trim(),
      start_date: form.value.start_date,
      end_date: form.value.end_date,
      days: days.value,
      attachments: photoPayload()
    }
    if (form.value.leave_type) payload.leave_type = form.value.leave_type
    const contact = {
      name: form.value.emergency_contact.name.trim(),
      phone: form.value.emergency_contact.phone.trim()
    }
    if (contact.name || contact.phone) payload.emergency_contact = contact
    await createLeave(payload, draftFeedback)
    if (!draftActive(payload.student_id)) return
    // 成功后到自动返回之间仍有 800ms，锁住按钮避免重复提交。
    submitted.value = true
    uni.showToast({ title: isRetry ? "已重新提交" : "提交成功", icon: "success" })
    setTimeout(() => {
      // 成功后用列表替换创建页：无论从列表还是已取消详情进入，都回到请假记录。
      if (draftActive(payload.student_id)) backToList()
    }, 800)
  } catch (err) {
    if (!draftActive(form.value.student_id)) return
    console.warn("[leave-create] submit failed:", err?.message || err)
    // 表单内容不丢，底栏上方挂常驻失败条 + 重试。
    submitFailed.value = true
  } finally {
    submitting.value = false
  }
}

function retrySubmit() {
  if (submitting.value) return
  submitFailed.value = false
  handleSubmit(true)
}

onLoad(options => {
  applyResubmitPrefill(options)
  loadChild()
})
</script>

<template>
  <DnaPage :bottom-space="dockSpace" max-width="430px" custom-header>
    <view class="leave-head">
      <view class="page-bar">
        <view class="back-button" aria-label="返回" @click="goBack">
          <text class="back-glyph">‹</text>
        </view>
        <text class="page-bar-title">{{ childLabel || "当前孩子" }}</text>
        <view class="page-bar-side" />
      </view>
      <text class="page-title">新建请假</text>
    </view>

    <!-- 静态骨架：DNA v1 不使用闪烁动画，也不把未知状态画成确定内容。 -->
    <DnaCard v-if="loading" :padded="false" custom-class="leave-card sk-card">
      <view class="sk-field">
        <view class="sk sk-label" />
        <view class="sk sk-segment" />
      </view>
      <view class="sk-field">
        <view class="sk sk-label" />
        <view class="sk-date-grid">
          <view class="sk sk-date" />
          <view class="sk sk-date" />
        </view>
      </view>
      <view class="sk-field">
        <view class="sk sk-label" />
        <view class="sk sk-reason" />
      </view>
      <view class="sk-field">
        <view class="sk sk-label" />
        <view class="sk sk-contact" />
      </view>
      <view class="sk-field">
        <view class="sk sk-label" />
        <view class="sk sk-upload" />
      </view>
    </DnaCard>

    <DnaStateBlock
      v-else-if="loadError"
      state="error"
      :title="loadError"
      :description="draftClosed ? '请返回列表重新填写' : '请检查网络后重试，或返回重新进入'"
      :action-text="draftClosed ? '返回列表' : '重试'"
      @action="draftClosed ? backToList() : loadChild()"
    />

    <template v-else>
      <DnaCard
        :padded="false"
        custom-class="leave-card"
        :class="{ 'is-submitting': submitting }"
      >
        <view class="leave-field type-field">
          <view class="field-head">
            <text class="field-label">请假类型</text>
            <text class="field-meta">选填，未选按“其他”处理</text>
          </view>
          <view class="segmented" role="radiogroup" aria-label="请假类型">
            <view
              v-for="item in LEAVE_TYPES"
              :key="item.key"
              class="segment"
              :class="{ 'is-selected': form.leave_type === item.key }"
              @click="selectType(item.key)"
            >
              <image
                v-if="form.leave_type === item.key"
                class="segment-check"
                src="/static/icons/dna/bone/icon-check.svg"
                mode="aspectFit"
              />
              <text class="segment-label">{{ item.label }}</text>
            </view>
          </view>
        </view>

        <view class="leave-field date-field">
          <view class="field-head">
            <text class="field-label">请假日期</text>
            <text class="field-meta">必填</text>
          </view>
          <view class="date-grid">
            <view
              class="date-box"
              :class="{ 'is-invalid': showFieldErrors && fieldErrors.start }"
              @click="openSheet('start')"
            >
              <view class="date-copy">
                <text class="date-kicker">开始{{ startWeekday ? ` · ${startWeekday}` : "" }}</text>
                <text class="date-value">{{ startDateLabel }}</text>
              </view>
              <view class="calendar-icon" />
            </view>
            <view
              class="date-box"
              :class="{ 'is-invalid': showFieldErrors && fieldErrors.end }"
              @click="openSheet('end')"
            >
              <view class="date-copy">
                <text class="date-kicker">结束{{ endWeekday ? ` · ${endWeekday}` : "" }}</text>
                <text class="date-value">{{ endDateLabel }}</text>
              </view>
              <view class="calendar-icon" />
            </view>
          </view>
          <text v-if="showFieldErrors && fieldErrors.start" class="field-error">{{ fieldErrors.start }}</text>
          <text v-if="showFieldErrors && fieldErrors.end" class="field-error">{{ fieldErrors.end }}</text>
          <view v-if="days > 0" class="days-summary">
            <text class="days-total">{{ daysTotalText }}</text>
            <text class="days-note">{{ daysNote }}</text>
          </view>
        </view>

        <view class="leave-field reason-field">
          <view class="field-head">
            <text class="field-label">请假事由</text>
            <text class="field-meta">必填</text>
          </view>
          <view
            class="reason-shell"
            :class="{ 'is-invalid': showFieldErrors && fieldErrors.reason }"
          >
            <textarea
              v-model="form.reason"
              class="reason-input"
              placeholder="请简单说明原因，老师会据此照顾孩子"
              placeholder-class="reason-placeholder"
              :maxlength="500"
              :disabled="submitting"
              :adjust-position="true"
            />
            <text class="char-count">{{ reasonLength }} / 500</text>
          </view>
          <text v-if="showFieldErrors && fieldErrors.reason" class="field-error">{{ fieldErrors.reason }}</text>
        </view>

      </DnaCard>

      <view class="optional-section">
        <DnaButton
          v-if="!optionalOpen"
          type="secondary"
          size="md"
          block
          :disabled="submitting"
          @click="optionalOpen = true"
        >填写接送人信息或添加附件（选填）</DnaButton>
        <DnaCard
          v-else
          :padded="false"
          custom-class="leave-card"
          :class="{ 'is-submitting': submitting }"
        >
          <view class="leave-field contact-field">
            <view class="field-head">
              <text class="field-label">接送人信息</text>
              <text class="field-meta">选填</text>
            </view>
            <view class="contact-grid">
              <view class="stack-field">
                <text class="stack-label">姓名</text>
                <input
                  v-model="form.emergency_contact.name"
                  class="text-input"
                  placeholder="接送人姓名"
                  :disabled="submitting"
                />
              </view>
              <view class="stack-field">
                <text class="stack-label">手机号</text>
                <input
                  v-model="form.emergency_contact.phone"
                  class="text-input"
                  type="number"
                  placeholder="接送人手机号"
                  :maxlength="11"
                  :disabled="submitting"
                />
              </view>
            </view>
          </view>

          <view class="leave-field upload-field">
            <view class="field-head">
              <text class="field-label">附件</text>
              <text class="field-meta">选填</text>
            </view>
            <view v-if="photos.length === 0" class="upload-row" @click="addPhotos">
              <view class="upload-glyph">
                <view class="camera-icon" />
              </view>
              <view class="upload-copy">
                <text class="upload-title">上传就医凭证</text>
                <text class="upload-help">最多 3 张图片 · 单张 20MB</text>
              </view>
              <text class="upload-plus">+</text>
            </view>
            <view v-else class="upload-grid">
              <view v-for="photo in photos" :key="photo.key" class="photo-cell">
                <view class="photo-frame">
                  <image
                    @error="onMediaError"
                    class="photo-img"
                    :src="photo.localPath"
                    mode="aspectFill"
                  />
                  <view
                    v-if="photo.status !== 'done'"
                    class="photo-mask"
                    :class="{ 'is-failed': photo.status === 'failed' }"
                    @click="retryPhoto(photo.key)"
                  >
                    <text class="photo-mask-text">
                      {{ photo.status === "uploading" ? "上传中…" : "上传失败 · 重试" }}
                    </text>
                  </view>
                </view>
                <view class="remove-photo" @click.stop="removePhoto(photo.key)">
                  <view class="remove-dot">×</view>
                </view>
              </view>
              <view v-if="canAddPhoto" class="add-cell" @click="addPhotos">
                <view class="add-inner">
                  <text class="add-icon">+</text>
                  <text class="add-label">添加照片</text>
                </view>
              </view>
            </view>
            <text v-if="photos.length > 0" class="upload-meta">
              已选 {{ photos.length }}/3 张 · 单张不超过 20MB
            </text>
          </view>
        </DnaCard>
      </view>

      <view class="info-strip">
        <image class="info-icon" src="/static/icons/dna/pine/icon-clock.svg" mode="aspectFit" />
        <text class="info-text">提交后由班级老师审批，通常 4 小时内回复</text>
      </view>
    </template>

    <template #bottom>
      <view v-if="!draftClosed" class="submit-dock">
        <view v-if="submitFailed" class="failure-bar" @click="retrySubmit">
          <image class="failure-icon" src="/static/icons/dna/icon-error.svg" mode="aspectFit" />
          <text class="failure-text">提交失败，请重试</text>
          <text class="failure-retry">重试</text>
        </view>
        <text class="submit-hint" :class="{ 'is-blocking': showBlockingHint }">{{ dockHint }}</text>
        <DnaButton
          :type="canSubmit || submitting ? 'primary' : 'secondary'"
          size="lg"
          pill
          class="submit-button"
          :class="{
            'is-visually-disabled': !canSubmit && !submitting,
            'is-loading': submitting
          }"
          :aria-disabled="!canSubmit"
          @click="handleSubmit(false)"
        >
          <view v-if="submitting" class="spinner" />
          <text>{{ submitting ? "提交中…" : "提交申请" }}</text>
        </DnaButton>
      </view>
    </template>

    <view v-if="sheetOpen" class="sheet-layer">
      <view class="sheet-scrim" @click="closeSheet" />
      <view class="date-sheet" role="dialog" aria-modal="true" :aria-label="sheetTitle">
        <view class="sheet-grabber" />
        <view class="sheet-head">
          <text class="sheet-title">{{ sheetTitle }}</text>
        </view>
        <view class="calendar-head">
          <view
            class="month-btn"
            :class="{ 'is-disabled': prevMonthDisabled }"
            @click="moveMonth(-1)"
          >
            <text>‹</text>
          </view>
          <text class="calendar-month">{{ sheetMonthLabel }}</text>
          <view class="month-btn" @click="moveMonth(1)">
            <text>›</text>
          </view>
        </view>
        <view class="weekday-grid">
          <text v-for="weekday in WEEKDAYS" :key="weekday" class="weekday-cell">{{ weekday }}</text>
        </view>
        <view class="calendar-grid">
          <view v-for="cell in calendarCells" :key="cell.key" class="calendar-cell">
            <view v-if="cell.blank" class="calendar-blank" />
            <view
              v-else
              class="calendar-day"
              :class="{
                'is-selected': cell.selected,
                'is-disabled': cell.disabled,
                'is-today': cell.today
              }"
              @click="pickDate(cell)"
            >
              <text>{{ cell.day }}</text>
            </view>
          </view>
        </view>
        <view class="sheet-actions">
          <DnaButton type="secondary" size="md" @click="closeSheet">取消</DnaButton>
          <DnaButton
            type="primary"
            size="md"
            :disabled="sheetConfirmDisabled"
            @click="confirmSheet"
          >
            确定
          </DnaButton>
        </view>
      </view>
    </view>
  </DnaPage>
</template>

<style scoped lang="scss">
// B 09-leave-create：bone 画布、pine 主色、发丝线分层；卡片不用阴影。
// B 的 20px 页沟与控件高度由现有 token 组合，避免新增页面私有硬编码。
$leave-page-gutter: calc(#{$spacing-xl} + #{$spacing-sm});
$leave-date-height: calc(#{$component-input-height} + #{$spacing-md});
$leave-reason-height: calc(#{$component-input-height} + #{$component-input-height} + #{$spacing-2xl});
$leave-upload-height: calc(#{$component-input-height} + #{$spacing-lg} + #{$spacing-md});
$leave-icon-box: calc(#{$spacing-lg} + #{$spacing-2xl});

:deep(.dna-button)::after {
  border: none;
}

.leave-head {
  margin-bottom: $spacing-xl;
}

.page-bar {
  display: grid;
  grid-template-columns: $component-input-height minmax(0, 1fr) $component-input-height;
  align-items: center;
  min-height: $component-input-height;
}

.back-button {
  display: flex;
  align-items: center;
  justify-content: center;
  width: $component-input-height;
  height: $component-input-height;
  border-radius: $border-radius-full;
  color: $color-identity-dna-pine;

  &:active {
    background: $color-identity-dna-hair-soft;
  }
}

.back-glyph {
  font-family: $typography-font-family-base;
  font-size: $typography-font-size-3xl;
  font-weight: $typography-font-weight-normal;
  line-height: 1;
  transform: translateY(0);
}

.page-bar-title {
  min-width: 0;
  overflow: hidden;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-sm;
  font-weight: $typography-font-weight-medium;
  line-height: 1.4;
  text-align: center;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.page-bar-side {
  width: $component-input-height;
  height: $component-input-height;
}

.page-title {
  display: block;
  margin-top: $spacing-xs;
  color: $color-identity-dna-pine;
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-h1;
  font-weight: $typography-font-weight-normal;
  line-height: 1.35;
}

.optional-section {
  margin-top: $spacing-lg;
}

.leave-card {
  overflow: hidden;
  transition: opacity $animation-duration-fast $animation-easing-default;
}

.leave-card.is-submitting {
  opacity: 0.62;
  pointer-events: none;
}

.leave-field {
  min-width: 0;
  padding: $spacing-lg 0;
  // B card padding-x: 20px；共享 spacing 无这一档，按 390 宽设计稿换算。
  padding-right: $leave-page-gutter;
  padding-left: $leave-page-gutter;

  & + & {
    border-top: 1rpx solid $color-identity-dna-hair-soft;
  }
}

.type-field,
.upload-field {
  padding-top: $spacing-xl;
}

.upload-field {
  padding-bottom: $spacing-xl;
}

.field-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: $spacing-md;
  margin-bottom: $spacing-lg;
}

.field-label {
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-sm;
  font-weight: $typography-font-weight-medium;
  line-height: 1.4;
}

.field-meta {
  flex: none;
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-caption;
  line-height: 1.4;
}

.segmented {
  display: flex;
  width: 100%;
  height: $component-input-height;
  overflow: hidden;
  border: 1rpx solid $color-identity-dna-hair-strong;
  border-radius: $border-radius-xl;
  background: $color-identity-dna-card;
}

.segment {
  position: relative;
  display: flex;
  flex: 1 1 0;
  align-items: center;
  justify-content: center;
  gap: $spacing-xs;
  min-width: 0;
  color: $color-identity-dna-pine;

  & + & {
    border-left: 1rpx solid $color-identity-dna-hair;
  }

  &:active {
    background: $color-identity-dna-sage-pale;
  }
}

.segment.is-selected {
  background: $color-identity-dna-pine;
  color: $color-identity-dna-bone;
}

.segment-check {
  flex: none;
  width: $typography-font-size-sm2;
  height: $typography-font-size-sm2;
}

.segment-label {
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-medium;
  line-height: 1;
}

.date-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: $spacing-lg;
}

.date-box {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: $spacing-sm;
  min-width: 0;
  height: $leave-date-height;
  padding: 0 $spacing-lg;
  border: 1rpx solid $color-identity-dna-hair-strong;
  border-radius: $border-radius-xl;
  background: $color-identity-dna-card;
  color: $color-identity-dna-pine;

  &:active {
    background: $color-identity-dna-card-soft;
  }
}

.date-box.is-invalid {
  border-color: $color-identity-dna-danger;
  color: $color-identity-dna-danger;
}

.date-copy {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 0;
  min-width: 0;
}

.date-kicker {
  overflow: hidden;
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-caption;
  line-height: 1.3;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.date-value {
  overflow: hidden;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-medium;
  line-height: 1.35;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.date-box.is-invalid .date-value {
  color: $color-identity-dna-danger;
}

.calendar-icon {
  position: relative;
  flex: none;
  width: $spacing-xl;
  height: $spacing-xl;
  border: 3rpx solid currentColor;
  border-radius: $border-radius-sm;
  box-sizing: border-box;

  // CSS 绘制的单处日历图标，几何尺寸取现有 token。
  &::before {
    content: "";
    position: absolute;
    top: $spacing-xs;
    right: 0;
    left: 0;
    border-top: 3rpx solid currentColor;
  }

  &::after {
    content: "";
    position: absolute;
    top: -$spacing-xs;
    left: $spacing-xs;
    width: $spacing-md;
    height: $spacing-xs;
    border-right: 3rpx solid currentColor;
    border-left: 3rpx solid currentColor;
  }
}

.field-error {
  display: block;
  margin-top: $spacing-sm;
  color: $color-identity-dna-danger;
  font-size: $typography-font-size-caption;
  line-height: 1.5;
}

.days-summary {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: $spacing-lg;
  margin-top: $spacing-lg;
  padding-top: $spacing-md;
  border-top: 1rpx solid $color-identity-dna-hair-soft;
}

.days-total {
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-semibold;
  line-height: 1.4;
  font-variant-numeric: tabular-nums;
}

.days-note {
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-caption;
  line-height: 1.4;
  text-align: right;
}

.reason-shell {
  position: relative;
  overflow: hidden;
  border: 1rpx solid $color-identity-dna-hair-strong;
  border-radius: $border-radius-xl;
  background: $color-identity-dna-card;

  &.is-invalid {
    border-color: $color-identity-dna-danger;
  }
}

.reason-input {
  display: block;
  width: 100%;
  height: $leave-reason-height;
  padding: $spacing-lg $spacing-lg $spacing-2xl;
  border: 0;
  background: transparent;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-base;
  line-height: 1.65;
  box-sizing: border-box;
}

.reason-placeholder {
  color: $color-identity-dna-ink-card;
}

.char-count {
  position: absolute;
  right: $spacing-lg;
  bottom: $spacing-md;
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-caption;
  line-height: 1;
  font-variant-numeric: tabular-nums;
}

.contact-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: $spacing-lg;
}

.stack-field {
  display: flex;
  flex-direction: column;
  gap: $spacing-sm;
  min-width: 0;
}

.stack-label {
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-caption;
  line-height: 1.4;
}

.text-input {
  width: 100%;
  height: $component-input-height;
  padding: 0 $spacing-lg;
  border: 1rpx solid $color-identity-dna-hair-strong;
  border-radius: $border-radius-xl;
  background: $color-identity-dna-card;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-sm;
  line-height: 1.4;
  box-sizing: border-box;
}

.upload-row {
  display: flex;
  align-items: center;
  gap: $spacing-lg;
  min-height: $leave-upload-height;
  padding: $spacing-lg;
  border: 2rpx dashed $color-identity-dna-hair-strong;
  border-radius: $border-radius-xl;
  background: $color-identity-dna-card-soft;

  &:active {
    background: $color-identity-dna-bone-cool;
  }
}

.upload-glyph {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: $leave-icon-box;
  height: $leave-icon-box;
  border-radius: $border-radius-lg;
  background: $color-identity-dna-sage-pale;
  color: $color-identity-dna-sage-deep;
}

.camera-icon {
  position: relative;
  width: $leave-page-gutter;
  height: $spacing-xl;
  border: 3rpx solid currentColor;
  border-radius: $border-radius-sm;
  box-sizing: border-box;

  // CSS 绘制的单处相机图标，几何尺寸取现有 token。
  &::before {
    content: "";
    position: absolute;
    top: -$spacing-xs;
    left: $spacing-xs;
    width: $spacing-md;
    height: $spacing-xs;
    border: 3rpx solid currentColor;
    border-bottom: 0;
    border-radius: $border-radius-sm $border-radius-sm 0 0;
  }

  &::after {
    content: "";
    position: absolute;
    top: $spacing-xs;
    left: $spacing-sm;
    width: $spacing-sm;
    height: $spacing-sm;
    border: 3rpx solid currentColor;
    border-radius: $border-radius-full;
  }
}

.upload-copy {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 0;
  min-width: 0;
}

.upload-title {
  overflow: hidden;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-sm;
  font-weight: $typography-font-weight-medium;
  line-height: 1.35;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.upload-help {
  overflow: hidden;
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-caption;
  line-height: 1.4;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.upload-plus {
  flex: none;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-2xl;
  font-weight: $typography-font-weight-normal;
  line-height: 1;
}

.upload-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: $spacing-lg;
}

.photo-cell,
.add-cell {
  position: relative;
  width: 100%;
  padding-top: 100%;
}

.photo-frame {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  overflow: hidden;
  border: 1rpx solid $color-identity-dna-hair;
  border-radius: $border-radius-xl;
  background: $color-identity-dna-bone-cool;
}

.photo-img {
  width: 100%;
  height: 100%;
}

.photo-mask {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: $spacing-sm;
  background: $color-identity-dna-pine;

  &.is-failed {
    background: $color-identity-dna-danger-soft;
  }
}

.photo-mask-text {
  color: $color-identity-dna-bone;
  font-size: $typography-font-size-caption;
  font-weight: $typography-font-weight-medium;
  line-height: 1.4;
  text-align: center;
}

.photo-mask.is-failed .photo-mask-text {
  color: $color-identity-dna-danger;
}

.remove-photo {
  position: absolute;
  top: 0;
  right: 0;
  z-index: 2;
  display: flex;
  align-items: flex-start;
  justify-content: flex-end;
  width: $component-input-height;
  height: $component-input-height;
  padding: $spacing-xs;
}

.remove-dot {
  display: flex;
  align-items: center;
  justify-content: center;
  width: $leave-page-gutter;
  height: $leave-page-gutter;
  border: 1rpx solid $color-identity-dna-hair;
  border-radius: $border-radius-full;
  background: $color-identity-dna-card;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-sm;
  line-height: 1;
}

.add-inner {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: $spacing-xs;
  padding: $spacing-md;
  border: 2rpx dashed $color-identity-dna-hair-strong;
  border-radius: $border-radius-xl;
  background: $color-identity-dna-card-soft;
  color: $color-identity-dna-ink-card;

  &:active {
    background: $color-identity-dna-sage-pale;
  }
}

.add-icon {
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-3xl;
  line-height: 1;
}

.add-label {
  font-size: $typography-font-size-caption;
  font-weight: $typography-font-weight-medium;
  line-height: 1.35;
}

.upload-meta {
  display: block;
  margin-top: $spacing-md;
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-caption;
  line-height: 1.5;
}

.info-strip {
  display: flex;
  align-items: flex-start;
  gap: $spacing-md;
  margin-top: $spacing-md;
  padding: $spacing-sm $spacing-lg;
  border-radius: $border-radius-xl;
  background: $color-identity-dna-sage-pale;
}

.info-icon {
  flex: none;
  width: $spacing-xl;
  height: $spacing-xl;
  margin-top: 0;
}

.info-text {
  min-width: 0;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-sm;
  line-height: 1.55;
}

.submit-dock {
  padding: $spacing-md $leave-page-gutter calc(#{$spacing-lg} + env(safe-area-inset-bottom));
  border-top: 1rpx solid $color-identity-dna-hair;
  background: $color-identity-dna-bone;
}

.submit-hint {
  display: block;
  min-height: $leave-page-gutter;
  margin-bottom: $spacing-md;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-base;
  line-height: 1.5;
  overflow-wrap: break-word;
}

.submit-hint.is-blocking {
  color: $color-identity-dna-danger;
  font-weight: $typography-font-weight-medium;
}

.submit-button {
  border-radius: $border-radius-full;
}

.submit-button.is-visually-disabled {
  background: $color-identity-dna-bone-cool;
  color: $color-identity-dna-ink-bone;
  opacity: 1;
}

.spinner {
  width: $spacing-xl;
  height: $spacing-xl;
  border: 4rpx solid currentColor;
  border-right-color: transparent;
  border-radius: $border-radius-full;
  animation: spin 0.7s linear infinite;
}

.failure-bar {
  display: flex;
  align-items: center;
  gap: $spacing-md;
  margin-bottom: $spacing-md;
  padding: $spacing-sm $spacing-sm $spacing-sm $spacing-lg;
  border-radius: $border-radius-xl;
  background: $color-identity-dna-danger-soft;
}

.failure-icon {
  flex: none;
  width: $spacing-xl;
  height: $spacing-xl;
}

.failure-text {
  flex: 1;
  min-width: 0;
  color: $color-identity-dna-danger;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-medium;
  line-height: 1.5;
}

.failure-retry {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: center;
  min-width: $leave-upload-height;
  height: $component-input-height;
  padding: 0 $spacing-lg;
  border: 1rpx solid $color-identity-dna-danger;
  border-radius: $border-radius-full;
  color: $color-identity-dna-danger;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-semibold;
  line-height: 1;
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

.date-sheet {
  position: relative;
  box-sizing: border-box;
  width: 100%;
  max-width: 430px;
  max-height: 92vh;
  padding: $spacing-md $spacing-xl calc(#{$spacing-lg} + env(safe-area-inset-bottom));
  overflow-y: auto;
  border-radius: $border-radius-dna-lg $border-radius-dna-lg 0 0;
  background: $color-identity-dna-card;
  animation: sheet-in $animation-duration-sheet-out $animation-easing-default;
}

.sheet-grabber {
  width: $leave-icon-box;
  height: $spacing-xs;
  margin: 0 auto $spacing-md;
  border-radius: $border-radius-full;
  background: $color-identity-dna-hair-strong;
}

.sheet-head {
  padding: $spacing-xs 0 $spacing-lg;
  text-align: center;
}

.sheet-title {
  color: $color-identity-dna-pine;
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-h2;
  font-weight: $typography-font-weight-normal;
  line-height: 1.4;
}

.calendar-head {
  display: grid;
  grid-template-columns: $component-input-height minmax(0, 1fr) $component-input-height;
  align-items: center;
  gap: $spacing-xs;
}

.month-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: $component-input-height;
  height: $component-input-height;
  border-radius: $border-radius-full;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-3xl;
  line-height: 1;

  &:active {
    background: $color-identity-dna-hair-soft;
  }
}

.month-btn.is-disabled {
  opacity: 0.3;
  pointer-events: none;
}

.calendar-month {
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-semibold;
  line-height: 1.4;
  text-align: center;
}

.weekday-grid,
.calendar-grid {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  gap: 0;
}

.weekday-grid {
  padding: $spacing-xs 0 0;
}

.weekday-cell {
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-caption;
  font-weight: $typography-font-weight-medium;
  line-height: 1.6;
  text-align: center;
}

.calendar-cell {
  min-width: 0;
}

.calendar-blank {
  display: block;
  height: $component-input-height;
}

.calendar-day {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: $component-input-height;
  border: 2rpx solid transparent;
  border-radius: $border-radius-xl;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-medium;
  line-height: 1;
  font-variant-numeric: tabular-nums;

  &:active {
    background: $color-identity-dna-hair-soft;
  }
}

.calendar-day.is-today::after {
  content: "";
  position: absolute;
  bottom: $spacing-sm;
  left: 50%;
  width: $spacing-xs;
  height: $spacing-xs;
  border-radius: $border-radius-full;
  background: $color-identity-dna-pine;
  transform: translateX(-50%);
}

.calendar-day.is-selected {
  border-color: $color-identity-dna-pine;
  background: $color-identity-dna-pine;
  color: $color-identity-dna-bone;
  font-weight: $typography-font-weight-semibold;
}

.calendar-day.is-selected::after {
  display: none;
}

.calendar-day.is-disabled {
  color: $color-identity-dna-ink-soft;
  opacity: 0.5;
  pointer-events: none;
}

.sheet-actions {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: $spacing-lg;
  margin-top: $spacing-xl;
}

.sheet-actions :deep(.dna-button) {
  border-radius: $border-radius-full;
}

.sk-card {
  padding-bottom: $spacing-xs;
}

.sk-field {
  display: flex;
  flex-direction: column;
  gap: $spacing-lg;
  min-width: 0;
  padding: $spacing-xl $leave-page-gutter;

  & + & {
    border-top: 1rpx solid $color-identity-dna-hair-soft;
  }
}

.sk {
  display: block;
  border-radius: $border-radius-xl;
  background: $color-identity-dna-skeleton;
}

.sk-label {
  width: calc(#{$component-input-height} + #{$spacing-xl});
  height: $typography-font-size-xs2;
}

.sk-segment {
  width: 100%;
  height: $component-input-height;
}

.sk-date-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: $spacing-lg;
}

.sk-date {
  height: $leave-date-height;
}

.sk-reason {
  width: 100%;
  height: $leave-reason-height;
}

.sk-contact {
  width: 100%;
  height: $leave-upload-height;
}

.sk-upload {
  width: 100%;
  height: $leave-upload-height;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

@keyframes sheet-in {
  from {
    transform: translateY($spacing-lg);
    opacity: 0;
  }
  to {
    transform: translateY(0);
    opacity: 1;
  }
}

@media (prefers-reduced-motion: reduce) {
  .spinner {
    animation-duration: 1.4s;
  }

  .date-sheet {
    animation: none;
  }

  .leave-card {
    transition: none;
  }
}
</style>
