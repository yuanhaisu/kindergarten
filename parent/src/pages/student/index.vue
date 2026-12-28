<script setup>
/**
 * 幼儿信息 · 家长端 DNA B
 *
 * 当前孩子只来自路由 student_id 或已校验的本地选择；档案、健康备注保存与
 * 紧急联系人共用同一个孩子上下文。联系人只读，缺失时显示中性不可用。
 */
import { computed, ref } from "vue"
import { onLoad, onShow, onHide, onUnload } from "@dcloudio/uni-app"
import { ensureLogin } from "@/utils/login"
import { getCurrentStudentId, getSelectionRevision, setCurrentStudentId } from "@/utils/currentStudent"
import { getSessionVersion, getToken } from "@/utils/auth"
import { fetchStudentProfile, fetchStudents, updateStudentProfile } from "@/api/parent-student"
import { formatDateOnly } from "@/utils/time"
import { createMediaErrorHandler } from "@/utils/mediaRefresh"
import DnaPage from "@/dna/DnaPage.vue"
import DnaCard from "@/dna/DnaCard.vue"
import DnaButton from "@/dna/DnaButton.vue"
import DnaStateBlock from "@/dna/DnaStateBlock.vue"

const profile = ref({})
const students = ref([])
const requestedStudentId = ref(null)
const currentStudentId = ref(null)
const unbound = ref(false)
const loading = ref(false)
const retrying = ref(false)
const hasLoaded = ref(false)
const loadError = ref("")

const healthEditing = ref(false)
const healthDraft = ref("")
const healthSaving = ref(false)
const healthSaveError = ref("")

const onMediaError = createMediaErrorHandler(() => loadData({ keepView: true }))

const showSkeleton = computed(() => !hasLoaded.value && !loadError.value)
const showError = computed(() => Boolean(loadError.value) && !loading.value)
const childName = computed(() => profile.value.name || "孩子")
const avatarInitial = computed(() => {
  const chars = Array.from(String(profile.value.name || "").trim())
  return chars.length ? chars[0] : "孩"
})
const classPill = computed(() => profile.value.class_name || "")
const ageText = computed(() => profile.value.age || "")
const enrollText = computed(() => {
  const iso = formatDateOnly(profile.value.enroll_date)
  if (!iso) return ""
  const [year, month] = iso.split("-")
  return `${year} 年 ${Number(month)} 月`
})
const healthNote = computed(() => String(profile.value.health_note || "").trim())
const genderText = computed(() => {
  const gender = Number(profile.value.gender)
  return gender === 1 ? "男" : gender === 2 ? "女" : ""
})
const birthdayText = computed(() => {
  const iso = formatDateOnly(profile.value.birthday)
  if (!iso) return ""
  const [year, month, day] = iso.split("-")
  return `${year} 年 ${Number(month)} 月 ${Number(day)} 日`
})
const contacts = computed(() => {
  const rows = Array.isArray(profile.value.parents) ? profile.value.parents : []
  return rows.map((contact, index) => {
    const name = String(contact.name || contact.nickname || "").trim()
    const relation = String(contact.relation_label || "").trim()
    const displayName = name || relation || "家长"
    const label = relation && name && !name.includes(relation) ? `${relation} · ${name}` : displayName
    return {
      key: contact.id || `${index}-${displayName}`,
      label,
      phone: String(contact.phone || "").trim() || "暂无电话信息",
      initial: Array.from(displayName)[0] || "家",
      tone: index % 2 === 0 ? "sage" : "terra"
    }
  })
})
const contactsUnavailable = computed(() => profile.value.contacts_status === "unavailable")

function resolveCurrentStudentId() {
  if (requestedStudentId.value && requestedStudentId.value !== -1) {
    const requested = requestedStudentId.value
    if (!students.value.some(item => Number(item.id) === requested)) {
      loadError.value = "无权查看该孩子的档案"
      return null
    }
    return requested
  }
  const localId = Number(getCurrentStudentId())
  if (localId > 0 && students.value.some(item => Number(item.id) === localId)) return localId
  if (students.value.length === 1) return Number(students.value[0].id)
  loadError.value = "请选择孩子后查看档案"
  return null
}

let loadSeq = 0
let hidden = false
let resumeLoad = false
let pausedScope = ""
let displayedScope = ""

function selectionKey() {
  return [getSessionVersion(), getSelectionRevision(), getCurrentStudentId()].join("/")
}

function currentProfile() {
  return !hidden && displayedScope === selectionKey() &&
    currentStudentId.value && Number(profile.value.id) === currentStudentId.value
}

async function loadData(options = {}) {
  if (hidden) return
  const seq = ++loadSeq
  const loggedIn = Boolean(getToken())
  let key = selectionKey()
  const active = () => !hidden && seq === loadSeq && key === selectionKey()
  const keepView = Boolean(options.keepView)
  if (!keepView) {
    loading.value = true
    loadError.value = ""
  }
  try {
    if (requestedStudentId.value === -1) {
      loadError.value = "无效的孩子信息"
      hasLoaded.value = true
      return
    }
    await ensureLogin()
    if (!loggedIn) key = selectionKey()
    if (!active()) return
    const studentsRes = await fetchStudents()
    if (!active()) return
    students.value = Array.isArray(studentsRes.data?.list) ? studentsRes.data.list : []
    unbound.value = students.value.length === 0
    if (unbound.value) {
      profile.value = {}
      currentStudentId.value = null
      setCurrentStudentId(null)
      displayedScope = ""
      hasLoaded.value = true
      loadError.value = ""
      return
    }

    const activeId = resolveCurrentStudentId()
    if (!activeId) {
      hasLoaded.value = true
      return
    }
    const profileRes = await fetchStudentProfile(activeId)
    if (!active()) return
    const nextProfile = profileRes.data || {}
    if (Number(nextProfile.id) !== activeId) {
      throw new Error("PROFILE_CONTEXT_MISMATCH")
    }
    currentStudentId.value = activeId
    setCurrentStudentId(activeId)
    displayedScope = selectionKey()
    profile.value = nextProfile
    hasLoaded.value = true
    loadError.value = ""
  } catch (err) {
    if (!active()) return
    console.warn("[student-index] load failed:", err?.message || err)
    profile.value = {}
    unbound.value = false
    loadError.value = err?.code === 40300 || err?.message === "PROFILE_CONTEXT_MISMATCH"
      ? "无权查看该孩子的档案"
      : "档案加载失败"
    hasLoaded.value = true
  } finally {
    if (seq === loadSeq) loading.value = false
  }
}

async function handleRetry() {
  if (retrying.value || loading.value) return
  retrying.value = true
  const request = loadData({ keepView: true })
  const seq = loadSeq
  await request
  if (hidden || seq !== loadSeq) return
  retrying.value = false
  uni.showToast({
    title: loadError.value ? "仍无法加载，请稍后再试" : unbound.value ? "还没有绑定孩子" : "已重新加载",
    icon: "none"
  })
}

function openHealthEdit() {
  if (!currentProfile() || healthSaving.value) return
  healthDraft.value = healthNote.value
  healthSaveError.value = ""
  healthEditing.value = true
}

function closeHealthEdit() {
  if (healthSaving.value) return
  healthEditing.value = false
  healthSaveError.value = ""
}

async function saveHealthNote() {
  if (healthSaving.value || !currentProfile()) return
  const seq = loadSeq
  const scope = displayedScope
  const active = () => seq === loadSeq && scope === displayedScope && currentProfile()
  const note = healthDraft.value.trim()
  if (Array.from(note).length > 120) {
    healthSaveError.value = "备注最多 120 字"
    return
  }
  healthSaving.value = true
  healthSaveError.value = ""
  try {
    await updateStudentProfile(currentStudentId.value, { health_note: note })
    if (!active()) return
    profile.value = { ...profile.value, health_note: note }
    healthEditing.value = false
    uni.showToast({ title: "健康备注已保存", icon: "none" })
  } catch (err) {
    if (!active()) return
    console.warn("[student-index] health note save failed:", err?.message || err)
    healthSaveError.value = "保存失败，请重试"
  } finally {
    if (scope === displayedScope) healthSaving.value = false
  }
}

function leaveProfile() {
  if (!hidden) pausedScope = selectionKey()
  hidden = true
  loadSeq += 1
  resumeLoad = resumeLoad || loading.value || retrying.value || healthSaving.value
  loading.value = false
  retrying.value = false
  healthSaving.value = false
}

onHide(leaveProfile)
onUnload(leaveProfile)
onShow(() => {
  if (!hidden) return
  hidden = false
  if ((displayedScope || pausedScope) !== selectionKey()) {
    displayedScope = ""
    currentStudentId.value = null
    profile.value = {}
    healthEditing.value = false
    healthDraft.value = ""
    loadError.value = "孩子信息已变化，请重新进入档案"
    hasLoaded.value = true
    resumeLoad = false
    return
  }
  if (resumeLoad) {
    resumeLoad = false
    loadData()
  }
})

onLoad(query => {
  const raw = query?.student_id
  if (raw !== undefined && raw !== null && raw !== "") {
    const text = String(raw)
    const id = Number(text)
    if (!/^[1-9]\d*$/.test(text) || !Number.isSafeInteger(id)) {
      requestedStudentId.value = -1
      hasLoaded.value = true
      loadError.value = "无效的孩子信息"
      return
    }
    requestedStudentId.value = id
  }
  loadData()
})
</script>

<template>
  <DnaPage max-width="430px" bottom-space="0rpx" flush-top>
    <view v-if="showSkeleton" class="page-skeleton" aria-label="正在加载幼儿档案">
      <view class="profile-head">
        <view class="sk sk-avatar" />
        <view class="skeleton-copy">
          <view class="sk sk-name" />
          <view class="sk sk-meta" />
        </view>
      </view>
      <view class="section">
        <view class="sk sk-heading" />
        <DnaCard class="skeleton-card">
          <view class="fact-grid">
            <view v-for="i in 3" :key="i" class="fact">
              <view class="sk sk-label" />
              <view class="sk sk-value" />
            </view>
          </view>
        </DnaCard>
      </view>
      <view class="section">
        <view class="sk sk-heading" />
        <DnaCard class="skeleton-card">
          <view class="sk sk-label" />
          <view class="sk sk-health-value" />
        </DnaCard>
      </view>
      <view class="section">
        <view class="sk sk-heading" />
        <DnaCard :padded="false" custom-class="skeleton-card contact-skeleton">
          <view v-for="i in 2" :key="i" class="contact-skeleton-row">
            <view class="sk sk-contact-avatar" />
            <view class="skeleton-copy">
              <view class="sk sk-contact-name" />
              <view class="sk sk-contact-phone" />
            </view>
          </view>
        </DnaCard>
      </view>
    </view>
    <DnaStateBlock
      v-else-if="showError"
      state="error"
      title="档案加载失败"
      :description="loadError"
      action-text="重试"
      @action="handleRetry"
    />
    <DnaStateBlock
      v-else-if="unbound"
      state="empty"
      title="还没有绑定孩子"
      description="请先在首页绑定孩子，再查看档案信息"
      action-text="重新加载"
      @action="handleRetry"
    />

    <view v-else class="page-body">
      <view class="profile-head">
        <view class="child-avatar">
          <image v-if="profile.avatar" class="child-avatar-image" :src="profile.avatar" mode="aspectFill" @error="onMediaError" />
          <text v-else class="child-avatar-text">{{ avatarInitial }}</text>
        </view>
        <view class="profile-copy">
          <text class="child-name">{{ childName }}</text>
          <view class="child-line">
            <text v-if="classPill" class="child-class">{{ classPill }}</text>
            <text v-if="classPill && ageText" class="child-dot"> · </text>
            <text v-if="ageText" class="child-age">{{ ageText }}</text>
          </view>
          <text v-if="enrollText" class="child-meta">{{ enrollText }} 入园</text>
        </view>
      </view>

      <view class="section">
        <text class="section-title">基本信息</text>
        <DnaCard class="facts-card">
          <view class="fact-grid">
            <view class="fact">
              <text class="fact-label">姓名</text>
              <text class="fact-value">{{ childName }}</text>
            </view>
            <view class="fact">
              <text class="fact-label">性别</text>
              <text class="fact-value" :class="{ 'is-empty': !genderText }">{{ genderText || "—" }}</text>
            </view>
            <view class="fact fact--full">
              <text class="fact-label">生日</text>
              <text class="fact-value" :class="{ 'is-empty': !birthdayText }">{{ birthdayText || "—" }}</text>
            </view>
          </view>
        </DnaCard>
      </view>

      <view class="section">
        <text class="section-title">健康信息</text>
        <DnaCard>
          <view class="health-note">
            <view class="health-note-copy">
              <text class="fact-label">健康备注</text>
              <text class="health-note-value" :class="{ 'is-empty': !healthNote }">{{ healthNote || "暂无健康备注" }}</text>
            </view>
            <DnaButton type="secondary" size="md" :block="false" pill @click="openHealthEdit">修改</DnaButton>
          </view>
        </DnaCard>
      </view>

      <view class="section">
        <text class="section-title">紧急联系人</text>
        <DnaCard :padded="false" custom-class="contacts-card">
          <view v-if="contactsUnavailable" class="contact-unavailable">
            <text class="contact-unavailable-text">联系人信息暂不可用</text>
            <DnaButton type="secondary" size="md" :block="false" @click="handleRetry">重试</DnaButton>
          </view>
          <view v-else-if="contacts.length" class="contact-list">
            <view v-for="contact in contacts" :key="contact.key" class="contact">
              <view class="contact-avatar" :class="'is-' + contact.tone">{{ contact.initial }}</view>
              <view class="contact-copy">
                <text class="contact-name">{{ contact.label }}</text>
                <text class="contact-phone">{{ contact.phone }}</text>
              </view>
            </view>
          </view>
          <view v-else class="contact-empty">暂无紧急联系人信息</view>
        </DnaCard>
      </view>

      <view class="info-note">
        <text class="info-mark" aria-hidden="true">i</text>
        <text class="info-text">信息有误请联系班级老师修改</text>
      </view>
    </view>

    <view v-if="healthEditing" class="sheet-layer" @touchmove.stop.prevent>
      <view class="sheet-mask" @click="closeHealthEdit" />
      <view class="sheet-panel" role="dialog" aria-modal="true" aria-label="编辑健康备注" @click.stop>
        <view class="sheet-handle" />
        <text class="sheet-title">健康备注</text>
        <text class="sheet-desc">仅可修改健康备注，其他信息请联系班级老师</text>
        <text class="sheet-label">备注内容</text>
        <textarea
          v-model="healthDraft"
          class="sheet-input"
          :maxlength="120"
          :disabled="healthSaving"
          placeholder="请输入过敏史或特殊照护信息"
          placeholder-class="sheet-placeholder"
        />
        <text v-if="healthSaveError" class="sheet-error" role="alert">{{ healthSaveError }}</text>
        <view class="sheet-actions">
          <DnaButton type="primary" size="lg" :disabled="healthSaving" @click="saveHealthNote">
            {{ healthSaving ? "保存中…" : "保存" }}
          </DnaButton>
          <DnaButton type="ghost" size="md" :disabled="healthSaving" @click="closeHealthEdit">取消</DnaButton>
        </view>
      </view>
    </view>
  </DnaPage>
</template>

<style scoped lang="scss">
.profile-head {
  display: flex;
  align-items: center;
  gap: $spacing-xl;
  padding: $spacing-md 0 $spacing-2xl;
}

.child-avatar {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: none;
  // 设计稿头像为 76px；该尺寸仅此页使用，不提升为全局 token。
  width: 152rpx;
  height: 152rpx;
  overflow: hidden;
  border-radius: $border-radius-full;
  background: $color-identity-dna-sage-soft;
  color: $color-identity-dna-pine;
}

.child-avatar-image {
  width: 100%;
  height: 100%;
}

.child-avatar-text {
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-h1;
  font-weight: $typography-font-weight-normal;
  line-height: 1;
}

.profile-copy {
  min-width: 0;
}

.child-name {
  display: block;
  color: $color-identity-dna-pine;
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-h1;
  font-weight: $typography-font-weight-normal;
  line-height: 1.35;
  overflow-wrap: break-word;
}

.child-line {
  margin-top: $spacing-xs;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-base;
  line-height: 1.55;
}

.child-class,
.child-dot,
.child-age {
  display: inline;
}

.child-age {
  padding: 0 $spacing-xs;
  border-radius: $border-radius-sm;
  background: $color-identity-dna-sage-pale;
  color: $color-identity-dna-pine;
}

.child-meta {
  display: block;
  margin-top: $spacing-sm;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-sm;
  line-height: 1.5;
}

.section + .section {
  margin-top: $spacing-2xl;
}

.section-title {
  display: block;
  margin-bottom: $spacing-md;
  color: $color-identity-dna-pine;
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-lg;
  font-weight: $typography-font-weight-normal;
  line-height: 1.4;
}

.fact-grid {
  display: flex;
  flex-wrap: wrap;
  gap: $spacing-xl $spacing-lg;
}

.fact {
  display: flex;
  flex-direction: column;
  gap: $spacing-sm;
  width: calc(50% - #{$spacing-sm});
  min-width: 0;
}

.fact--full {
  width: 100%;
}

.fact-label {
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-caption;
  font-weight: $typography-font-weight-normal;
  line-height: 1.5;
}

.fact-value,
.health-note-value {
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-md;
  font-weight: $typography-font-weight-medium;
  line-height: 1.5;
  overflow-wrap: break-word;
}

.fact-value.is-empty,
.health-note-value.is-empty {
  color: $color-identity-dna-ink-card;
  font-weight: $typography-font-weight-normal;
}

.health-note {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: $spacing-lg;
}

.health-note-copy {
  display: flex;
  flex-direction: column;
  gap: $spacing-sm;
  min-width: 0;
}

.contacts-card {
  overflow: hidden;
}

.contact {
  display: flex;
  align-items: center;
  gap: $spacing-lg;
  min-height: 128rpx;
  padding: $spacing-lg $spacing-xl;
}

.contact + .contact {
  border-top: 1rpx solid $color-identity-dna-hair-soft;
}

.contact-avatar {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: $component-avatar-sm;
  height: $component-avatar-sm;
  border-radius: $border-radius-full;
  color: $color-identity-dna-pine;
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-lg;
  font-weight: $typography-font-weight-normal;
}

.contact-avatar.is-sage {
  background: $color-identity-dna-sage-pale;
}

.contact-avatar.is-terra {
  background: $color-identity-dna-terracotta-soft;
}

.contact-copy {
  display: flex;
  flex-direction: column;
  gap: $spacing-xs;
  min-width: 0;
}

.contact-name {
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-medium;
  line-height: 1.4;
  overflow-wrap: break-word;
}

.contact-phone {
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-sm;
  line-height: 1.5;
  font-variant-numeric: tabular-nums;
}

.contact-empty {
  padding: $spacing-2xl $spacing-xl;
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-base;
  line-height: 1.6;
  text-align: center;
}

.contact-unavailable {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: $spacing-lg;
  padding: $spacing-xl;
}

.contact-unavailable-text {
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-base;
  line-height: 1.6;
}

.info-note {
  display: flex;
  align-items: flex-start;
  gap: $spacing-sm;
  margin-top: $spacing-xl;
  padding: 0 $spacing-xs;
}

.info-mark {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 30rpx;
  height: 30rpx;
  margin-top: 2rpx;
  border: 1rpx solid $color-identity-dna-hair-strong;
  border-radius: $border-radius-full;
  color: $color-identity-dna-ink-bone;
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-caption;
  line-height: 1;
}

.info-text {
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-sm;
  line-height: 1.6;
}

.sk {
  display: block;
  font-size: $typography-font-size-md;
  background: $color-identity-dna-skeleton;
  border-radius: $border-radius-sm;
}

.sk-avatar {
  flex: none;
  width: 152rpx;
  height: 152rpx;
  border-radius: $border-radius-full;
}

.skeleton-copy {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: $spacing-md;
  min-width: 0;
}

.sk-name {
  width: 44%;
  height: 40rpx;
}

.sk-meta {
  width: 62%;
  height: 24rpx;
}

.sk-heading {
  width: 160rpx;
  height: 28rpx;
  margin-bottom: $spacing-md;
}

.skeleton-card {
  display: flex;
  flex-direction: column;
  gap: $spacing-lg;
}

.sk-label {
  width: 30%;
  height: 20rpx;
}

.sk-value {
  width: 68%;
  height: 28rpx;
}

.sk-health-value {
  width: 82%;
  height: 28rpx;
}

.contact-skeleton {
  gap: 0;
  padding: $spacing-lg $spacing-xl;
}

.contact-skeleton-row {
  display: flex;
  align-items: center;
  gap: $spacing-lg;
  min-height: 108rpx;
}

.sk-contact-avatar {
  flex: none;
  width: $component-avatar-sm;
  height: $component-avatar-sm;
  border-radius: $border-radius-full;
}

.sk-contact-name {
  width: 52%;
  height: 24rpx;
}

.sk-contact-phone {
  width: 40%;
  height: 20rpx;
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
}

.sheet-mask {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  background: $color-identity-dna-pine;
  opacity: 0.55;
}

.sheet-panel {
  position: relative;
  width: 100%;
  padding: $spacing-md $spacing-xl $spacing-2xl;
  border-radius: $border-radius-dna-lg $border-radius-dna-lg 0 0;
  background: $color-identity-dna-card;
}

.sheet-handle {
  width: 72rpx;
  height: 8rpx;
  margin: 0 auto $spacing-xl;
  border-radius: $border-radius-full;
  background: $color-identity-dna-hair-strong;
}

.sheet-title {
  display: block;
  color: $color-identity-dna-pine;
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-h2;
  font-weight: $typography-font-weight-normal;
  line-height: 1.4;
}

.sheet-desc {
  display: block;
  margin-top: $spacing-sm;
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-sm;
  line-height: 1.7;
}

.sheet-label {
  display: block;
  margin: $spacing-xl 0 $spacing-sm;
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-caption;
  line-height: 1.5;
}

.sheet-input {
  box-sizing: border-box;
  width: 100%;
  min-height: 192rpx;
  padding: $spacing-lg;
  border: 1rpx solid $color-identity-dna-hair-strong;
  border-radius: $border-radius-dna-card;
  background: $color-identity-dna-card-soft;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-base;
  line-height: 1.6;
}

.sheet-placeholder {
  color: $color-identity-dna-ink-card;
}

.sheet-error {
  display: block;
  margin-top: $spacing-sm;
  color: $color-identity-dna-danger;
  font-size: $typography-font-size-sm;
  line-height: 1.5;
}

.sheet-actions {
  display: flex;
  flex-direction: column;
  gap: $spacing-xs;
  margin-top: $spacing-xl;
}
</style>
