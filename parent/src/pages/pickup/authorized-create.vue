<script setup>
/**
 * 添加 / 编辑授权接送人（家长端子页）
 *
 * 「核验登记表」：先回答「这个人是谁」，再回答「他能做什么」。
 * 必填项在提交前阻断并就地标出；关系走 9 值枚举的底部面板，提交 code 而非中文；
 * 审核规则提前说明 —— 提交 ≠ 生效，审核通过前不能接走孩子。
 *
 * 编辑模式复用本页（?mode=edit&id=）：预填来自 19 页写入的列表快照，
 * 拿不到时回退到拉当前孩子列表按 id 查找，不新增详情接口。
 */
import { computed, readonly, ref } from "vue"
import { onLoad, onUnload } from "@dcloudio/uni-app"
import { ensureLogin } from "@/utils/login"
import { fetchParentHomeOverview } from "@/api/parent-home"
import { getCurrentStudentId } from "@/utils/currentStudent"
import { resolvePickupStudentId } from "@/utils/pickupStudent"
import { parentSession } from "@/utils/dedicatedSession.mjs"
import { bindParentDraft } from "@/utils/dedicatedDraft.mjs"
import {
  createAuthorizedPerson,
  updateAuthorizedPerson,
  fetchAllAuthorizedPersons
} from "@/api/parent-pickup"
import { uploadFile } from "@/api/http"
import config from "@/config/env"
import { RELATION_OPTIONS, relationCode, relationLabel } from "@/utils/relation"
import {
  buildAuthorizedPersonPayload,
  expiryDateKey,
  isPhoneNumber
} from "@/utils/pickup.mjs"
import {
  readAuthorizedPersonSnapshot,
  clearAuthorizedPersonSnapshot
} from "@/utils/pickup-cache"
import { todayKey } from "@/utils/time"
import DnaPage from "@/dna/DnaPage.vue"
import { readWechatNavigationMetrics, navigationBarStyle } from "@/dna/navigationLayout"
import DnaCard from "@/dna/DnaCard.vue"
import DnaButton from "@/dna/DnaButton.vue"
import DnaStateBlock from "@/dna/DnaStateBlock.vue"

const navigation = readWechatNavigationMetrics()
const barStyle = navigationBarStyle(navigation)
const ICON = {
  chevron: "/static/icons/dna/icon-chevron-right.svg",
  check: "/static/icons/dna/pine/icon-check.svg",
  clock: "/static/icons/dna/pine/icon-clock.svg",
  error: "/static/icons/dna/muted/icon-error.svg"
}

// 字段严格对齐后端的 Create/UpdateAuthorizedPersonInput；开关在视图层用短 key，
// 提交时映射回 allow_* 字段。默认值与后端 CreateAuthorizedPerson 及 DNA 设计稿一致：
// 允许接走 + 接走通知开，其余三项关（默认不授予查看权限）。
const PERM_ROWS = [
  { key: "allowPickup", label: "可接送孩子", sub: "允许门卫核验身份后接走孩子" },
  { key: "allowViewRecord", label: "可查看接送记录", sub: "查看孩子每次被接走的时间" },
  { key: "allowViewStatus", label: "可查看在园状态", sub: "查看孩子此刻是否在园" },
  { key: "allowGrowthView", label: "可查看成长记录", sub: "查看老师发布的成长记录" },
  { key: "notifyOnPickup", label: "接送时通知我", sub: "孩子被接走时通知本账号" }
]

const DEFAULT_RELATION = "maternal_grandmother"

function emptyForm() {
  return {
    name: "",
    phone: "",
    relation: DEFAULT_RELATION,
    idCard: "",
    allowPickup: true,
    allowViewRecord: false,
    allowViewStatus: false,
    allowGrowthView: false,
    notifyOnPickup: true,
    authType: "permanent",
    expireDate: "",
    avatar: ""
  }
}

const form = ref(emptyForm())
const mode = ref("create")
const editId = ref("")
const isEdit = computed(() => mode.value === "edit")
const editing = ref(null)
const studentId = ref(null)
const studentName = ref("")
const originalAvatar = ref("")
const avatarDirty = ref(false)
const pendingAvatarPath = ref("")
const uploadingAvatar = ref(false)
const avatarError = ref("")
let avatarPicker = null
const minExpireDate = todayKey()

const contextLoading = ref(true)
// 编辑模式缺 id 时无法自愈，单独标记以免「重试」给出永远失败的按钮
const editIdMissing = ref(false)
const loadError = ref("")
const submitting = ref(false)
// 成功后到 navigateBack 之间仍有 900ms，锁住表单避免重复提交出两条授权
const submitted = ref(false)
// 提交结果提示：创建读 review_status，编辑区分「重新审核 / 仅改开关不重审」，
// 与 toast 同源，避免底栏固定文案和同屏 toast 互相矛盾。
const submitResultNote = ref("")
const submitError = ref("")
const submitAttempted = ref(false)
const touched = ref({ name: false, phone: false, expire: false })
const focusedField = ref("")
const sheetOpen = ref(false)
const draftExpired = ref(false)
const draftActive = bindParentDraft(parentSession, onUnload, clearDraft)

function clearDraft() {
  draftExpired.value = true
  // 旧原生输入可能在页面撤下后才更新 v-model，空表单不再接收更新。
  form.value = readonly(emptyForm())
  editing.value = null
  studentId.value = null
  studentName.value = ""
  originalAvatar.value = ""
  avatarDirty.value = false
  avatarPicker = null
  pendingAvatarPath.value = ""
  uploadingAvatar.value = false
  avatarError.value = ""
  submitting.value = false
  submitted.value = false
  submitResultNote.value = ""
  submitError.value = ""
  submitAttempted.value = false
  touched.value = { name: false, phone: false, expire: false }
  focusedField.value = ""
  sheetOpen.value = false
  contextLoading.value = false
  loadError.value = "当前接送授权页面已失效，请返回后重新打开"
}

const hadExpiry = computed(() => Boolean(editing.value?.expire_at))
// 后端 Update 接口用空字符串跳过字段，无法把 expire_at 清空；
// 因此已有到期日的人不能在前端切回「长期」。
const permanentLocked = computed(() => isEdit.value && hadExpiry.value)
const relationLabelText = computed(() => relationLabel(form.value.relation))
const studentInitial = computed(() => (studentName.value || "孩").slice(0, 1))
const nameMissing = computed(() => !form.value.name.trim())
const phoneMissing = computed(() => {
  const phone = form.value.phone.trim()
  // 编辑时留空 = 不修改；掩码手机号不是合法输入，必须重新输入完整号码
  if (isEdit.value && !phone) return false
  return !isPhoneNumber(phone)
})
const expireMissing = computed(() => form.value.authType === "temporary" && !form.value.expireDate)
// 选了新照片但没传成功时不能提交：否则界面显示新照片、服务端仍是旧图/空图
const avatarBlocked = computed(() => Boolean(avatarError.value || pendingAvatarPath.value))
const missingLabels = computed(() => {
  const labels = []
  if (nameMissing.value) labels.push("姓名")
  if (phoneMissing.value) labels.push("手机号")
  if (expireMissing.value) labels.push("到期日")
  return labels
})
const submitBlocked = computed(
  () => missingLabels.value.length > 0 || !relationCode(form.value.relation) || avatarBlocked.value
)
const formLocked = computed(() => draftExpired.value || contextLoading.value || submitting.value || submitted.value)
const nameError = computed(() => (touched.value.name || submitAttempted.value) && nameMissing.value)
const phoneError = computed(() => (touched.value.phone || submitAttempted.value) && phoneMissing.value)
const expireError = computed(() => (touched.value.expire || submitAttempted.value) && expireMissing.value)
const phonePlaceholder = computed(() => {
  if (!isEdit.value) return "请输入 11 位手机号"
  const masked = String(editing.value?.phone || "")
  return masked && /\*/.test(masked) ? `原手机号 ${masked}，留空不修改` : "留空不修改"
})
const phoneErrorText = computed(() => {
  if (/\*/.test(form.value.phone)) return "请重新输入完整手机号"
  if (!form.value.phone.trim()) return "请填写 11 位手机号"
  return "手机号格式不正确"
})
const avatarPreview = computed(() => pendingAvatarPath.value || form.value.avatar)
const canRemoveAvatar = computed(() => Boolean(pendingAvatarPath.value || avatarDirty.value))
const sectionMeta = computed(() => (isEdit.value ? "手机号可留空" : "3 项必填"))
const submitLabel = computed(() => {
  if (submitError.value) return "重试提交"
  return isEdit.value ? "保存修改" : "提交审核"
})

const submitNote = computed(() => {
  if (contextLoading.value) return "正在加载…"
  if (submitting.value) return "正在提交，请稍候"
  if (submitted.value) return submitResultNote.value || (isEdit.value ? "已保存" : "已提交")
  if (missingLabels.value.length > 0) return `还需填写：${missingLabels.value.join("、")}`
  if (avatarBlocked.value) return "照片上传失败，请重试或移除"
  return isEdit.value ? "修改姓名/手机号等实质信息需园所重新审核" : "提交后需园所审核，通过后才可接送"
})

// 失败条展开时底栏更高，页面预留同步加高，避免最后一张卡被盖住
const bottomSpace = computed(() => (submitError.value ? "344rpx" : "240rpx"))

function onNameBlur() {
  touched.value.name = true
  focusedField.value = ""
}

function onPhoneInput(e) {
  if (draftExpired.value) return ""
  const digits = String(e.detail?.value || "").replace(/\D/g, "").slice(0, 11)
  form.value.phone = digits
  return digits
}

function onPhoneBlur() {
  touched.value.phone = true
  focusedField.value = ""
}

function onIdInput(e) {
  if (draftExpired.value) return ""
  const value = String(e.detail?.value || "")
    .replace(/[^0-9xX]/g, "")
    .slice(0, 18)
    .replace(/x/g, "X")
  form.value.idCard = value
  return value
}

function togglePerm(key) {
  if (formLocked.value) return
  form.value[key] = !form.value[key]
  if (key === "allowPickup" && !form.value.allowPickup) {
    uni.showToast({ title: "暂时不能接走", icon: "none" })
  }
}

function openRelation() {
  if (formLocked.value) return
  // 输入框聚焦时先收键盘，否则原生键盘会盖住底部面板
  uni.hideKeyboard()
  sheetOpen.value = true
}

function closeRelation() {
  sheetOpen.value = false
}

function selectRelation(code) {
  if (draftExpired.value) return
  form.value.relation = code
  sheetOpen.value = false
}

function setAuthType(type) {
  if (formLocked.value) return
  if (type === "permanent" && permanentLocked.value) {
    uni.showToast({ title: "已设置到期日，如需改为长期，请删除后重新添加", icon: "none" })
    return
  }
  form.value.authType = type
}

function onExpireChange(e) {
  if (draftExpired.value) return
  form.value.expireDate = e.detail?.value || ""
  touched.value.expire = true
}

function pickAvatar() {
  const sid = studentId.value
  if (formLocked.value || uploadingAvatar.value || !draftActive(sid) || (parentSession && avatarPicker)) return
  const selectionToken = {}
  avatarPicker = selectionToken
  const options = {
    count: 1,
    sizeType: ["compressed"],
    sourceType: ["album", "camera"],
    success: res => {
      if (!draftActive(sid)) return
      if (parentSession && (avatarPicker !== selectionToken || formLocked.value || uploadingAvatar.value)) return
      avatarPicker = null
      const path = res.tempFilePaths?.[0] || res.tempFiles?.[0]?.path || ""
      if (!path) return
      pendingAvatarPath.value = path
      avatarError.value = ""
      uploadAvatar(path, sid)
    },
    fail: err => {
      if (avatarPicker !== selectionToken) return
      avatarPicker = null
      if (!parentSession || !draftActive(sid)) return
      const message = String(err?.errMsg || err?.message || "")
      if (/^(?:chooseImage:fail\s+)?cancel(?:led|ed)?(?:\s|$)/i.test(message)) return
      console.warn("[pickup-authorized-create] avatar selection failed")
      uni.showToast({ title: "选择照片失败，请重试", icon: "none" })
    }
  }
  try {
    uni.chooseImage(options)
  } catch (err) {
    if (!parentSession) throw err
    options.fail(err)
  }
}

async function uploadAvatar(path, sid) {
  if (!draftActive(sid)) return
  avatarPicker = null
  uploadingAvatar.value = true
  avatarError.value = ""
  try {
    // 上传走 http.js：401 会静默续期并重放一次；biz_type 与其它业务照片区分
    const res = await uploadFile({
      url: config.uploadURL,
      filePath: path,
      formData: { biz_type: "pickup" },
      silent: true
    })
    if (!draftActive(sid)) return
    const fileUrl = res?.data?.file_url
    if (!fileUrl) throw new Error("未返回图片地址")
    form.value.avatar = fileUrl
    avatarDirty.value = true
    pendingAvatarPath.value = ""
    uni.showToast({ title: "照片已上传", icon: "success" })
  } catch (err) {
    if (!draftActive(sid)) return
    console.warn("[pickup-authorized-create] avatar upload failed:", err?.message || err)
    avatarError.value = err?.message || "照片上传失败"
    uni.showToast({ title: "照片上传失败，可重试", icon: "none" })
  } finally {
    if (draftActive(sid)) uploadingAvatar.value = false
  }
}

function retryAvatar() {
  if (parentSession && (formLocked.value || uploadingAvatar.value || avatarPicker)) return
  if (pendingAvatarPath.value) uploadAvatar(pendingAvatarPath.value, studentId.value)
}

function removeAvatar() {
  if (uploadingAvatar.value || !draftActive(studentId.value)) return
  if (parentSession && formLocked.value) return
  // 已保存到服务端的旧头像无法通过空字符串清除：移除只撤回本次新上传
  avatarPicker = null
  pendingAvatarPath.value = ""
  avatarError.value = ""
  form.value.avatar = originalAvatar.value
  avatarDirty.value = false
}

// 缺省回落到与后端新建默认值相同的口径：允许接走/接走通知为开，查看类为关。
function boolValue(value, fallback) {
  if (value === undefined || value === null) return fallback
  return Boolean(Number(value))
}

async function prefillEdit() {
  const sid = studentId.value
  let person = readAuthorizedPersonSnapshot(sid, editId.value)
  if (!person) {
    const all = await fetchAllAuthorizedPersons(sid, {}, { silent: true })
    if (!draftActive(sid)) return
    person = all.list.find(p => String(p.id) === String(editId.value)) || null
  }
  if (!person) throw new Error("未找到该接送人，请返回刷新后重试")

  editing.value = person
  originalAvatar.value = person.avatar || ""
  const phone = String(person.phone || "")
  const hasExpiry = Boolean(person.expire_at)
  form.value = {
    name: person.name || "",
    // 列表返回的是掩码手机号，不能回填成可编辑值，否则会把掩码提交回去
    phone: isPhoneNumber(phone) ? phone : "",
    relation: relationCode(person.relation) || DEFAULT_RELATION,
    idCard: "",
    allowPickup: boolValue(person.allow_pickup, true),
    allowViewRecord: boolValue(person.allow_view_record, false),
    allowViewStatus: boolValue(person.allow_view_status, false),
    allowGrowthView: boolValue(person.allow_growth_view, false),
    notifyOnPickup: boolValue(person.notify_on_pickup, true),
    authType: hasExpiry ? "temporary" : person.auth_type === "temporary" ? "temporary" : "permanent",
    expireDate: expiryDateKey(person.expire_at),
    avatar: originalAvatar.value
  }
}

async function loadContext() {
  contextLoading.value = true
  loadError.value = ""
  try {
    await ensureLogin()
    if (!draftActive()) {
      if (!draftExpired.value) clearDraft()
      return
    }
    const sid = await resolvePickupStudentId({ validateCurrent: true })
    if (!draftActive()) return
    if (!sid) throw new Error("请先在首页选择孩子")
    if (!draftActive(sid)) throw new Error("当前孩子已失效，请重新选择")
    const res = await fetchParentHomeOverview(sid, { silent: true })
    if (!draftActive(sid)) return
    const overview = res?.data || {}
    const stu = overview.current_student
    if (stu && Number(stu.id) === Number(sid) && stu.name) studentName.value = stu.name
    studentId.value = sid
    if (isEdit.value) await prefillEdit()
  } catch (err) {
    if (draftExpired.value) return
    console.warn("[pickup-authorized-create] context failed:", err?.message || err)
    loadError.value = err?.message || "页面加载失败，请重试"
  } finally {
    if (!draftExpired.value) contextLoading.value = false
  }
}

async function handleRetryLoad() {
  if (contextLoading.value || draftExpired.value) return
  await loadContext()
}

function goBack() {
  const pages = getCurrentPages()
  if (pages.length > 1) {
    uni.navigateBack()
    return
  }
  uni.redirectTo({ url: "/pages/pickup/authorized" })
}

async function handleSubmit() {
  if (formLocked.value || !draftActive(studentId.value) || (parentSession && avatarPicker)) return
  // 设计稿口径：必填未完成时点击不提交、不弹 toast，只把缺项标在原地
  if (submitBlocked.value) {
    submitAttempted.value = true
    if (avatarBlocked.value && missingLabels.value.length === 0) {
      uni.showToast({ title: "照片上传失败，请重试或移除", icon: "none" })
    }
    return
  }

  let payload
  try {
    payload = buildAuthorizedPersonPayload({
      mode: mode.value,
      name: form.value.name,
      relation: form.value.relation,
      phone: form.value.phone,
      idCard: form.value.idCard,
      avatar: form.value.avatar,
      authType: form.value.authType,
      expireDate: form.value.expireDate,
      hadExpiry: permanentLocked.value,
      allowPickup: form.value.allowPickup,
      allowViewRecord: form.value.allowViewRecord,
      allowViewStatus: form.value.allowViewStatus,
      allowGrowthView: form.value.allowGrowthView,
      notifyOnPickup: form.value.notifyOnPickup
    })
  } catch (err) {
    submitAttempted.value = true
    uni.showToast({ title: err?.message || "请检查填写内容", icon: "none" })
    return
  }

  // 失败态下再次提交先收起失败条，避免「提交失败」与成功 toast 同屏
  avatarPicker = null
  submitError.value = ""
  submitting.value = true
  try {
    await ensureLogin()
    if (!draftActive()) return
    const sid = studentId.value || (await resolvePickupStudentId())
    // 没选孩子时没有可提交的归属，直接说明原因，不要落成一个无法解释的失败条
    if (!sid) {
      uni.showToast({ title: "请先在首页选择孩子", icon: "none" })
      return
    }
    if (!draftActive(sid)) return
    const requestOptions = parentSession ? [{ silent: true }] : []
    const res = isEdit.value
      ? await updateAuthorizedPerson(editId.value, payload, sid, ...requestOptions)
      : await createAuthorizedPerson(payload, sid, ...requestOptions)
    if (!draftActive(sid)) return
    const data = res?.data || {}
    const reviewStatus = Number(data.review_status)
    const reviewLabel = String(
      data.review_status_label || (reviewStatus === 1 ? "已通过" : reviewStatus === 2 ? "已拒绝" : "")
    )
    // 创建固定待审核（review_status=0）；编辑仅实质字段变更才会重置审核状态，
    // 只改开关时后端保持已通过，提示不能说「需重新审核」。
    let toastTitle
    if (isEdit.value) {
      toastTitle =
        reviewStatus === 0
          ? "已保存，修改需重新审核"
          : `已保存${reviewLabel ? `（${reviewLabel}）` : ""}`
    } else {
      toastTitle =
        !Number.isFinite(reviewStatus) || reviewStatus === 0
          ? "已提交，待园所审核"
          : `已提交${reviewLabel ? `（${reviewLabel}）` : ""}`
    }
    submitResultNote.value = toastTitle
    uni.showToast({ title: toastTitle, icon: "none", duration: 1200 })
    submitted.value = true
    if (isEdit.value) clearAuthorizedPersonSnapshot(sid, editId.value)
    // 直接以本页为唯一栈时 navigateBack 会失败，goBack 内部有重定向兜底
    setTimeout(() => {
      if (draftActive(sid)) goBack()
    }, 900)
  } catch (err) {
    if (!draftActive()) return
    // 仅当前草稿展示提交失败，保留填写内容并允许重试。
    console.warn("[pickup-authorized-create] submit failed:", err?.message || err)
    submitError.value = err?.message || "提交失败，请重试"
  } finally {
    if (draftActive()) submitting.value = false
  }
}

onLoad(options => {
  mode.value = options?.mode === "edit" ? "edit" : "create"
  editId.value = options?.id ? String(options.id) : ""
  uni.setNavigationBarTitle({ title: isEdit.value ? "编辑授权人" : "添加授权人" })
  // 编辑必须带 id；缺失时直接停在这里，不回退成新建，也不给无意义的重试
  if (isEdit.value && !editId.value) {
    editIdMissing.value = true
    contextLoading.value = false
    loadError.value = "缺少接送人信息，请返回后重试"
    return
  }
  loadContext()
})
</script>

<template>
  <DnaPage :bottom-space="bottomSpace" max-width="430px" custom-header>
    <view class="page-head" :style="{ paddingTop: navigation.contentHeight + 'px' }">
      <view class="page-bar" :style="barStyle">
        <view class="back-button" aria-label="返回授权人列表" @click="goBack">
          <image class="back-icon" src="/static/icons/dna/icon-chevron-left.svg" mode="aspectFit" />
        </view>
        <text class="page-bar-title">接送</text>
        <view class="page-bar-side" />
      </view>
      <text class="page-title">{{ isEdit ? "编辑授权人" : "添加授权人" }}</text>
    </view>

    <!-- ===== 首屏加载：上下文 + 表单骨架 ===== -->
    <view v-if="contextLoading" class="skeleton-area">
      <view class="sk-context">
        <view class="sk sk-avatar" />
        <view class="sk sk-context-line" />
      </view>
      <view class="sk-card">
        <view v-for="i in 3" :key="i" class="sk sk-input" />
      </view>
      <view class="sk-card">
        <view v-for="i in 3" :key="i" class="sk sk-row" />
      </view>
    </view>

    <!-- ===== 预填失败：给出可恢复出口 ===== -->
    <DnaStateBlock
      v-else-if="loadError"
      state="error"
      title="页面加载失败"
      :description="loadError"
      :action-text="editIdMissing || draftExpired ? '' : '重试'"
      @action="handleRetryLoad"
    />
    <view v-if="loadError" class="load-error-back" @click="goBack">返回授权人列表</view>

    <!-- ===== 表单 ===== -->
    <view v-else class="form-area" :class="{ 'is-busy': submitting }">
      <!-- 孩子上下文：只读，无切换入口 -->
      <view class="child-context">
        <view class="child-avatar"><text>{{ studentInitial }}</text></view>
        <text class="child-text">
          {{ isEdit ? "编辑" : "为" }}
          <text class="child-name">{{ studentName || "当前孩子" }}</text>
          {{ isEdit ? "的接送人" : "添加接送人" }}
        </text>
      </view>

      <view class="section-head">
        <text class="section-title">基本信息</text>
        <view class="section-rule" />
        <text class="section-meta">{{ sectionMeta }}</text>
      </view>

      <DnaCard :padded="false">
        <view class="form-card">
          <view class="field" :class="{ 'is-error': nameError }">
            <text class="field-label">姓名<text class="req">*</text></text>
            <input
              v-model="form.name"
              class="field-input"
              :class="{ 'is-focus': focusedField === 'name' }"
              placeholder="请输入姓名"
              :maxlength="20"
              :disabled="formLocked"
              @focus="focusedField = 'name'"
              @blur="onNameBlur"
            />
            <text v-if="nameError" class="field-error">请填写姓名</text>
          </view>

          <view class="field" data-field="phone" :class="{ 'is-error': phoneError }">
            <text class="field-label">手机号<text v-if="!isEdit" class="req">*</text></text>
            <input
              :value="form.phone"
              class="field-input"
              :class="{ 'is-focus': focusedField === 'phone' }"
              type="number"
              :maxlength="11"
              :placeholder="phonePlaceholder"
              :disabled="formLocked"
              @input="onPhoneInput"
              @focus="focusedField = 'phone'"
              @blur="onPhoneBlur"
            />
            <text v-if="phoneError" class="field-error">{{ phoneErrorText }}</text>
            <text v-else-if="isEdit && editing?.phone && /\*/.test(String(editing.phone))" class="field-hint">
              原手机号 {{ editing.phone }}；留空表示不修改
            </text>
          </view>

          <!-- 短信 GAP #162：入口保留但不发请求、不声称已验证 -->
          <view class="field">
            <view class="field-label-row">
              <text class="field-label">短信验证码</text>
              <text class="field-optional">即将开放</text>
            </view>
            <view class="sms-row">
              <view class="sms-input"><text>短信验证即将开放</text></view>
              <view class="sms-button"><text>获取验证码</text></view>
            </view>
            <text class="field-hint">短信通道暂未开放，验证码不参与本次提交。</text>
          </view>

          <view class="field">
            <text class="field-label">与孩子关系<text class="req">*</text></text>
            <view class="relation-row" :class="{ 'is-locked': formLocked }" @click="openRelation">
              <text class="relation-value">{{ relationLabelText }}</text>
              <image class="relation-chevron" :src="ICON.chevron" mode="aspectFit" />
            </view>
          </view>
        </view>
      </DnaCard>

      <view class="section-head">
        <text class="section-title">授权资料</text>
        <view class="section-rule" />
        <text class="section-meta">按需设置</text>
      </view>

      <DnaCard :padded="false">
        <view class="extra-card">
          <view v-if="!isEdit" class="field">
            <view class="field-label-row">
              <text class="field-label">身份证号</text>
              <text class="field-optional">选填</text>
            </view>
            <input
              :value="form.idCard"
              class="field-input"
              :class="{ 'is-focus': focusedField === 'idCard' }"
              :maxlength="18"
              placeholder="便于门卫核验"
              :disabled="formLocked"
              @input="onIdInput"
              @focus="focusedField = 'idCard'"
              @blur="focusedField = ''"
            />
          </view>

          <view class="field">
            <text class="field-label">有效期<text class="req">*</text></text>
            <view class="validity-seg">
              <view
                class="validity-option"
                :class="{ 'is-active': form.authType === 'permanent', 'is-disabled': permanentLocked }"
                @click="setAuthType('permanent')"
              >
                <text>长期授权</text>
              </view>
              <view
                class="validity-option"
                :class="{ 'is-active': form.authType === 'temporary' }"
                @click="setAuthType('temporary')"
              >
                <text>指定日期</text>
              </view>
            </view>
            <text v-if="permanentLocked" class="field-hint">
              该接送人已设置到期日，如需改为长期，请删除后重新添加。
            </text>

            <picker
              v-if="form.authType === 'temporary'"
              mode="date"
              :value="form.expireDate || minExpireDate"
              :start="minExpireDate"
              :disabled="formLocked"
              @change="onExpireChange"
            >
              <view class="date-row" :class="{ 'is-error': expireError }">
                <text class="date-value" :class="{ 'is-placeholder': !form.expireDate }">
                  {{ form.expireDate || "请选择到期日" }}
                </text>
                <image class="date-chevron" :src="ICON.chevron" mode="aspectFit" />
              </view>
            </picker>
            <text v-if="expireError" class="field-error">请选择到期日</text>
            <text v-else-if="form.authType === 'temporary'" class="field-hint">到期日当天仍可使用，次日自动失效。</text>
          </view>

          <view class="field">
            <text class="field-label">接送人照片</text>
            <view class="avatar-field">
              <view v-if="avatarPreview" class="avatar-preview">
                <image class="avatar-img" :src="avatarPreview" mode="aspectFill" />
                <view v-if="canRemoveAvatar" class="avatar-remove" @click="removeAvatar">
                  <image class="avatar-remove-icon" src="/static/icons/dna/icon-close.svg" mode="aspectFit" />
                </view>
              </view>
              <view v-else class="avatar-add" @click="pickAvatar">
                <text class="avatar-plus">+</text>
                <text class="avatar-add-text">上传照片</text>
              </view>
              <view class="avatar-copy">
                <text class="avatar-title">{{ avatarPreview ? "已上传 1 张" : "上传接送人照片" }}</text>
                <text class="avatar-sub" :class="{ 'is-error': avatarError }">
                  {{ uploadingAvatar ? "上传中…" : avatarError || "便于门卫核对身份，选填" }}
                </text>
                <view v-if="avatarPreview && !uploadingAvatar" class="avatar-actions">
                  <text class="avatar-action" @click="pickAvatar">更换</text>
                  <text v-if="avatarError" class="avatar-action" @click="retryAvatar">重试</text>
                  <text v-if="canRemoveAvatar" class="avatar-action avatar-action--danger" @click="removeAvatar">移除</text>
                </view>
              </view>
            </view>
          </view>
        </view>
      </DnaCard>

      <view class="section-head">
        <text class="section-title">权限设置</text>
        <view class="section-rule" />
        <text class="section-meta">按需开启</text>
      </view>

      <DnaCard :padded="false">
        <view class="perm-card">
          <view
            v-for="row in PERM_ROWS"
            :key="row.key"
            class="perm-row"
            :class="{ 'is-on': form[row.key], 'is-locked': formLocked }"
            @click="togglePerm(row.key)"
          >
            <view class="perm-copy">
              <text class="perm-label">{{ row.label }}</text>
              <text class="perm-sub">{{ row.sub }}</text>
            </view>
            <view class="switch"><view class="switch-knob" /></view>
          </view>
        </view>
      </DnaCard>

      <view class="notice">
        <image class="notice-icon" :src="ICON.check" mode="aspectFit" />
        <text class="notice-text">接走时由家长出示接送码，老师扫码核验。</text>
      </view>

      <view class="notice">
        <image class="notice-icon" :src="ICON.clock" mode="aspectFit" />
        <text class="notice-text">
          {{ isEdit
            ? "修改姓名、手机号、关系、照片或有效期后，需园所重新审核；仅调整权限开关不重新审核。"
            : "提交后需园所审核通过，授权才会生效。审核通过前，该接送人不能接走孩子。" }}
        </text>
      </view>

      <text class="privacy-note">隐私说明：授权信息仅用于接送核验，园所不会对外提供。</text>
    </view>

    <!-- ===== 固定提交栏 ===== -->
    <template #bottom>
      <view v-if="!loadError" class="submit-bar">
        <view v-if="submitError" class="fail-bar">
          <text class="fail-text">{{ submitError }}</text>
        </view>
        <text class="submit-note" :class="{ 'is-blocked': submitBlocked }">{{ submitNote }}</text>
        <DnaButton
          type="primary"
          size="lg"
          pill
          class="submit-btn"
          :disabled="contextLoading || submitting || submitted"
          :class="{ 'is-disabled': (submitBlocked || contextLoading || submitted) && !submitting, 'is-busy': submitting }"
          :aria-disabled="submitBlocked || contextLoading || submitted"
          @click="handleSubmit"
        >
          <template v-if="submitting">
            <view class="btn-spinner" />
            <text>提交中…</text>
          </template>
          <text v-else>{{ submitLabel }}</text>
        </DnaButton>
      </view>
    </template>

    <!-- ===== 关系选择面板：9 个选项一屏可读 ===== -->
    <view v-if="sheetOpen" class="sheet-layer">
      <view class="sheet-scrim" @click="closeRelation" @touchmove.stop.prevent />
      <view class="sheet-panel">
        <view class="sheet-handle" />
        <text class="sheet-title">与孩子关系</text>
        <scroll-view scroll-y class="sheet-options">
          <view
            v-for="opt in RELATION_OPTIONS"
            :key="opt.code"
            class="sheet-option"
            :class="{ 'is-selected': form.relation === opt.code }"
            @click="selectRelation(opt.code)"
          >
            <text class="sheet-option-label">{{ opt.label }}</text>
            <image v-if="form.relation === opt.code" class="sheet-check" :src="ICON.check" mode="aspectFit" />
          </view>
        </scroll-view>
        <view class="sheet-cancel" @click="closeRelation"><text>取消</text></view>
      </view>
    </view>
  </DnaPage>
</template>

<style scoped lang="scss">
// ============================================================
// 添加 / 编辑授权接送人 · DNA B
// bone 画布、pine 主色、发丝线分层；卡片不用阴影或渐变。
// ============================================================

:deep(.dna-button)::after {
  border: none;
}

.page-head {
  margin-bottom: $spacing-xl;
}

.page-bar {
  position: fixed;
  z-index: 10;
  top: 0;
  left: 0;
  right: 0;
  box-sizing: border-box;
  padding-inline: 40rpx;
  background: $color-identity-dna-bone;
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

  &:active {
    background: $color-identity-dna-hair-soft;
  }
}

.back-icon {
  width: $typography-font-size-xl;
  height: $typography-font-size-xl;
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

.form-area {
  transition: opacity $animation-duration-base $animation-easing-default;
}

// 提交时锁住输入，保留表单内容的可读性
.form-area.is-busy {
  opacity: 0.9;
  pointer-events: none;
}

// ---- 孩子上下文 ----------------------------------------------
.child-context {
  display: flex;
  align-items: center;
  gap: $spacing-md;
  min-height: 80rpx;
  padding: 0 4rpx;
}

.child-avatar {
  flex: none;
  width: 56rpx;
  height: 56rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: $border-radius-full;
  background: $color-identity-dna-sage-pale;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-semibold;
  line-height: 1;
}

.child-text {
  min-width: 0;
  color: $color-identity-dna-pine-soft;
  font-size: $typography-font-size-base;
  line-height: 1.4;
}

.child-name {
  color: $color-identity-dna-pine;
  font-weight: $typography-font-weight-semibold;
}

// ---- 分组标题 ------------------------------------------------
.section-head {
  display: flex;
  align-items: center;
  gap: $spacing-lg;
  margin: $spacing-lg 0 $spacing-md;
  padding: 0 4rpx;
}

.section-title {
  flex: none;
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-medium;
  line-height: 1.35;
}

.section-rule {
  flex: 1;
  min-width: 32rpx;
  height: 1rpx;
  background: $color-identity-dna-hair-soft;
}

.section-meta {
  flex: none;
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-xs;
  line-height: 1.35;
}

// ---- 卡片与字段 ----------------------------------------------
.form-card,
.extra-card {
  padding: 28rpx 32rpx;
}

.perm-card {
  padding: $spacing-xs $component-card-padding;
}

.field + .field {
  margin-top: 0;
  padding-top: $spacing-lg;
  border-top: 1rpx solid $color-identity-dna-hair-soft;
}

.field-label {
  display: block;
  margin-bottom: $spacing-sm;
  color: $color-identity-dna-pine-soft;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-medium;
  line-height: 1.35;
}

.field-label-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: $spacing-md;
  margin-bottom: $spacing-sm;
}

.field-label-row .field-label {
  margin-bottom: 0;
}

.req {
  margin-left: 2rpx;
  color: $color-identity-dna-danger;
  font-weight: $typography-font-weight-semibold;
}

.field-optional {
  flex: none;
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-xs;
  line-height: 1.35;
}

.field-input {
  display: block;
  box-sizing: border-box;
  width: 100%;
  height: $component-input-height;
  padding: 0 $spacing-lg;
  border: 1rpx solid $color-identity-dna-hair-strong;
  border-radius: $border-radius-xl;
  background: $color-identity-dna-card;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-base;
  line-height: 1.25;
}

.field-input.is-focus {
  border-color: $color-identity-dna-pine;
  outline: 3rpx solid $color-identity-dna-hair;
  outline-offset: 2rpx;
}

.field.is-error .field-input,
.field.is-error .field-input.is-focus {
  border-color: $color-identity-dna-danger;
}

.field-error {
  display: block;
  margin-top: $spacing-sm;
  color: $color-identity-dna-danger;
  font-size: $typography-font-size-sm;
  line-height: 1.35;
}

.field-hint {
  display: block;
  margin-top: $spacing-sm;
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-sm;
  line-height: 1.5;
}

// ---- 短信 GAP ------------------------------------------------
.sms-row {
  display: flex;
  gap: $spacing-sm;
}

.sms-input {
  flex: 1;
  min-width: 0;
  height: $component-input-height;
  display: flex;
  align-items: center;
  padding: 0 $spacing-lg;
  border-radius: $border-radius-xl;
  border: 1rpx solid $color-identity-dna-hair-soft;
  background: $color-identity-dna-card;
  color: $color-identity-dna-ink-soft;
  font-size: $typography-font-size-base;
}

.sms-button {
  flex: none;
  min-width: 184rpx;
  height: $component-input-height;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0 24rpx;
  border-radius: $border-radius-xl;
  border: 1rpx solid $color-identity-dna-hair-soft;
  background: $color-identity-dna-card;
  color: $color-identity-dna-ink-soft;
  font-size: $typography-font-size-sm;
  line-height: 1.2;
}

// ---- 关系行 --------------------------------------------------
.relation-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: $spacing-md;
  box-sizing: border-box;
  width: 100%;
  min-height: 104rpx;
  padding: 0 $spacing-lg;
  border: 1rpx solid $color-identity-dna-hair-strong;
  border-radius: $border-radius-xl;
  background: $color-identity-dna-card;
}

.relation-row.is-locked {
  opacity: 0.6;
}

.relation-value {
  min-width: 0;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-medium;
  line-height: 1.35;
}

.relation-chevron {
  flex: none;
  width: 32rpx;
  height: 32rpx;
}

// ---- 有效期 --------------------------------------------------
.validity-seg {
  display: flex;
  gap: $spacing-sm;
  padding: 6rpx;
  border-radius: $border-radius-xl;
  background: $color-identity-dna-bone-cool;
}

.validity-option {
  flex: 1;
  min-height: 80rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: $border-radius-lg;
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-medium;
  line-height: 1.35;
}

.validity-option.is-active {
  background: $color-identity-dna-card;
  color: $color-identity-dna-pine;
  font-weight: $typography-font-weight-semibold;
}

.validity-option.is-disabled {
  color: $color-identity-dna-ink-soft;
  opacity: 0.65;
}

.date-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: $spacing-md;
  box-sizing: border-box;
  width: 100%;
  min-height: 104rpx;
  margin-top: $spacing-md;
  padding: 0 $spacing-lg;
  border: 1rpx solid $color-identity-dna-hair-strong;
  border-radius: $border-radius-xl;
  background: $color-identity-dna-card;
}

.date-row.is-error {
  border-color: $color-identity-dna-danger;
}

.date-value {
  min-width: 0;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-medium;
  line-height: 1.35;
}

.date-value.is-placeholder {
  color: $color-identity-dna-ink-soft;
  font-weight: $typography-font-weight-normal;
}

.date-chevron {
  flex: none;
  width: 32rpx;
  height: 32rpx;
}

// ---- 照片 ----------------------------------------------------
.avatar-field {
  display: flex;
  align-items: center;
  gap: 20rpx;
}

.avatar-preview,
.avatar-add {
  position: relative;
  flex: none;
  width: 128rpx;
  height: 128rpx;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  border-radius: $border-radius-xl;
  overflow: hidden;
}

.avatar-preview {
  background: $color-identity-dna-bone-cool;
}

.avatar-img {
  width: 100%;
  height: 100%;
}

.avatar-add {
  gap: 4rpx;
  border: 1rpx dashed $color-identity-dna-hair;
  background: $color-identity-dna-bone-cool;
  color: $color-identity-dna-ink-card;
}

.avatar-plus {
  color: $color-identity-dna-pine;
  font-size: 44rpx;
  line-height: 1;
}

.avatar-add-text {
  font-size: $typography-font-size-xs;
  line-height: 1.3;
}

.avatar-remove {
  position: absolute;
  top: 4rpx;
  right: 4rpx;
  width: 40rpx;
  height: 40rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: $border-radius-full;
  background: $color-identity-dna-pine;
  color: $color-identity-dna-bone;
  font-size: $typography-font-size-md;
  line-height: 1;
}

.avatar-remove-icon {
  width: 24rpx;
  height: 24rpx;
}

.avatar-copy {
  flex: 1;
  min-width: 0;
}

.avatar-title {
  display: block;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-medium;
  line-height: 1.4;
}

.avatar-sub {
  display: block;
  margin-top: 4rpx;
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-sm;
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.avatar-sub.is-error {
  color: $color-identity-dna-danger;
}

.avatar-actions {
  display: flex;
  flex-wrap: wrap;
  gap: $spacing-lg;
  margin-top: $spacing-sm;
}

.avatar-action {
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-sm;
  font-weight: $typography-font-weight-medium;
  line-height: 1.4;
}

.avatar-action--danger {
  color: $color-identity-dna-danger;
}

// ---- 权限行与开关 --------------------------------------------
.perm-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: $spacing-lg;
  min-height: 112rpx;
  padding: 20rpx 0;
}

.perm-row + .perm-row {
  border-top: 1rpx solid $color-identity-dna-hair-soft;
}

.perm-row.is-locked {
  opacity: 0.6;
}

.perm-copy {
  display: flex;
  flex: 1;
  min-width: 0;
  flex-direction: column;
  gap: 2rpx;
}

.perm-label {
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-medium;
  line-height: 1.35;
}

// 设计稿副文案 11px，低于批次正文 13px 下限；这里按可读性取 13px（审查 P2-4）
.perm-sub {
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-base;
  line-height: 1.35;
}

.switch {
  position: relative;
  flex: none;
  width: 102rpx;
  height: 62rpx;
  border-radius: $border-radius-full;
  background: $color-identity-dna-hair;
  transition: background $animation-duration-base $animation-easing-default;
}

.switch-knob {
  position: absolute;
  top: 4rpx;
  left: 4rpx;
  width: 54rpx;
  height: 54rpx;
  border-radius: $border-radius-full;
  background: $color-identity-dna-card;
  transition: transform $animation-duration-base $animation-easing-default;
}

.perm-row.is-on .switch {
  background: $color-identity-dna-pine;
}

.perm-row.is-on .switch-knob {
  transform: translateX(40rpx);
}

// ---- 审核说明 ------------------------------------------------
.notice {
  display: flex;
  align-items: flex-start;
  gap: 20rpx;
  margin-top: $spacing-lg;
  padding: 20rpx 28rpx;
  border: 1rpx solid $color-identity-dna-hair;
  border-radius: $component-card-radius;
  background: $color-identity-dna-orange-soft;
}

.notice-icon {
  flex: none;
  width: 40rpx;
  height: 40rpx;
  margin-top: 2rpx;
}

.notice-text {
  min-width: 0;
  color: $color-identity-dna-pine-soft;
  font-size: $typography-font-size-base;
  line-height: 1.55;
}

// ---- 隐私说明 ------------------------------------------------
.privacy-note {
  display: block;
  margin-top: $spacing-md;
  padding: 0 8rpx;
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-sm;
  line-height: 1.6;
}

// ---- 加载失败 ------------------------------------------------
.load-error-back {
  margin-top: 24rpx;
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-base;
}

// ---- 骨架 ----------------------------------------------------
.sk-context {
  display: flex;
  align-items: center;
  gap: $spacing-md;
  height: 80rpx;
}

.sk {
  display: block;
  background: $color-identity-dna-skeleton;
  border-radius: $border-radius-xl;
}

.sk-avatar {
  flex: none;
  width: 56rpx;
  height: 56rpx;
  border-radius: $border-radius-full;
}

.sk-context-line {
  width: 256rpx;
  height: 24rpx;
  border-radius: $border-radius-full;
}

.sk-card {
  display: flex;
  flex-direction: column;
  gap: $spacing-lg;
  margin-top: $spacing-lg;
  padding: 28rpx 32rpx;
  border-radius: $component-card-radius;
  background: $color-identity-dna-card;
}

.sk-input {
  height: $component-input-height;
}

.sk-row {
  height: 104rpx;
}

// ---- 固定提交栏 ----------------------------------------------
.submit-bar {
  padding: 20rpx 28rpx calc(24rpx + env(safe-area-inset-bottom));
  border-top: 1rpx solid $color-identity-dna-hair;
  background: $color-identity-dna-card;
}

.fail-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: $spacing-md;
  margin-bottom: $spacing-md;
  padding: $spacing-md $spacing-lg;
  border-radius: $border-radius-xl;
  background: $color-identity-dna-danger-soft;
}

.fail-text {
  min-width: 0;
  color: $color-identity-dna-danger;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-medium;
  line-height: 1.35;
  overflow-wrap: anywhere;
}


.submit-note {
  display: block;
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-medium;
  line-height: 1.35;
}

.submit-note.is-blocked {
  color: $color-identity-dna-danger;
}

.submit-btn {
  display: block;
  width: 100%;
  margin-top: $spacing-md;
}

.btn-spinner {
  margin-right: $spacing-sm;
  width: 32rpx;
  height: 32rpx;
  border: 4rpx solid $color-identity-dna-sage-soft;
  border-top-color: $color-identity-dna-bone;
  border-radius: $border-radius-full;
  animation: btn-spin 0.8s linear infinite;
}

@keyframes btn-spin {
  to {
    transform: rotate(360deg);
  }
}

// ---- 关系选择面板 --------------------------------------------
.sheet-layer {
  position: fixed;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  z-index: 50;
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
  opacity: 0.45;
}

.sheet-panel {
  position: relative;
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
  width: 100%;
  max-width: 430px;
  margin: 0 auto;
  padding: $spacing-sm 28rpx calc(20rpx + env(safe-area-inset-bottom));
  border-radius: $border-radius-2xl $border-radius-2xl $border-radius-sm $border-radius-sm;
  background: $color-identity-dna-card;
}

.sheet-handle {
  flex: none;
  width: 72rpx;
  height: 8rpx;
  margin: 4rpx auto 20rpx;
  border-radius: $border-radius-full;
  background: $color-identity-dna-hair;
}

.sheet-title {
  flex: none;
  display: block;
  margin-bottom: $spacing-md;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-lg;
  font-weight: $typography-font-weight-semibold;
  line-height: 1.35;
  text-align: center;
}

// scroll-view 必须拿到确定高度才能滚动（CSS-COMPAT §2）
.sheet-options {
  height: 56vh;
}

.sheet-option {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: $spacing-md;
  height: 96rpx;
  padding: 0 $spacing-lg;
  border-radius: $border-radius-xl;
}

.sheet-option.is-selected {
  background: $color-identity-dna-sage-pale;
}

.sheet-option-label {
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-lg;
  font-weight: $typography-font-weight-medium;
  line-height: 1;
}

.sheet-option.is-selected .sheet-option-label {
  font-weight: $typography-font-weight-semibold;
}

.sheet-check {
  flex: none;
  width: 36rpx;
  height: 36rpx;
}

.sheet-cancel {
  flex: none;
  height: 88rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  margin-top: $spacing-md;
  border-radius: $border-radius-xl;
  background: $color-identity-dna-bone-cool;
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-md;
  font-weight: $typography-font-weight-medium;
  line-height: 1;
}

@media (prefers-reduced-motion: reduce) {
  .sk,
  .btn-spinner {
    animation: none;
  }
}
</style>
