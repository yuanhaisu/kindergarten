<script setup>
/**
 * 班级信息 · 家长端 DNA B
 *
 * 只消费班级信息契约已有字段；教室、时间、园所名与学科没有契约来源，
 * 固定显示中性不可用。电话只展示服务端脱敏值，不提供伪拨号能力。
 */
import { computed, ref } from "vue"
import { onLoad } from "@dcloudio/uni-app"
import { ensureLogin } from "@/utils/login"
import { getCurrentStudentId } from "@/utils/currentStudent"
import { fetchClassInfo } from "@/api/parent-class"
import { createMediaErrorHandler } from "@/utils/mediaRefresh"
import DnaPage from "@/dna/DnaPage.vue"
import DnaCard from "@/dna/DnaCard.vue"
import DnaButton from "@/dna/DnaButton.vue"
import DnaStateBlock from "@/dna/DnaStateBlock.vue"
import { navigationBarStyle, readWechatNavigationMetrics } from "@/dna/navigationLayout"

const pageBarStyle = navigationBarStyle(readWechatNavigationMetrics())

const info = ref({})
const loading = ref(false)
const retrying = ref(false)
const hasLoaded = ref(false)
const loadError = ref("")

const teachers = computed(() => Array.isArray(info.value.teachers) ? info.value.teachers : [])
const className = computed(() => info.value.name || "班级名称暂未提供")
const countText = computed(() => {
  const raw = info.value.student_count
  if (raw === undefined || raw === null || raw === "") return "幼儿人数暂未提供"
  const count = Number(raw)
  return Number.isInteger(count) && count >= 0 ? `${count} 名幼儿` : "幼儿人数暂未提供"
})
const headerMeta = computed(() => `园所暂未提供 · ${countText.value}`)
const metaLine = computed(() => {
  const parts = []
  if (info.value.grade) parts.push(info.value.grade)
  if (info.value.academic_year) parts.push(`${info.value.academic_year} 学年`)
  return parts.join(" · ")
})

const showSkeleton = computed(() => !hasLoaded.value && !loadError.value)
const showError = computed(() => Boolean(loadError.value) && !loading.value)
const onMediaError = createMediaErrorHandler(() => loadData({ keepView: true }))

function initialOf(name) {
  const chars = Array.from(String(name || "").trim())
  return chars.length ? chars[0] : "师"
}

function teacherRole(teacher) {
  return [teacher?.title_label, "学科暂未提供"].filter(Boolean).join(" · ")
}

function teacherPhone(teacher) {
  return teacher?.phone || "暂无电话信息"
}

async function loadData(options = {}) {
  const keepView = Boolean(options.keepView)
  if (!keepView) {
    loading.value = true
    loadError.value = ""
  }
  try {
    await ensureLogin()
    const studentId = getCurrentStudentId()
    if (!studentId) {
      info.value = {}
      hasLoaded.value = false
      loadError.value = "未选择孩子信息"
      return
    }
    const res = await fetchClassInfo(studentId)
    info.value = res?.data || {}
    hasLoaded.value = true
    loadError.value = ""
  } catch (err) {
    console.warn("[class-index] load failed:", err?.message || err)
    info.value = {}
    hasLoaded.value = false
    loadError.value = "班级信息加载失败"
  } finally {
    loading.value = false
  }
}

async function handleRetry() {
  if (retrying.value || loading.value) return
  retrying.value = true
  await loadData({ keepView: true })
  retrying.value = false
  uni.showToast({
    title: loadError.value ? "仍无法加载，请稍后再试" : "已重新加载",
    icon: "none"
  })
}

function goBack() {
  uni.navigateBack({
    fail: () => uni.switchTab({ url: "/pages/profile/index" })
  })
}

onLoad(() => {
  loadData()
})
</script>

<template>
  <DnaPage max-width="430px" bottom-space="0rpx" flush-top>
    <view class="page-bar" :style="pageBarStyle">
      <view class="back-button" aria-label="返回" @click="goBack">
        <text class="back-glyph">‹</text>
      </view>
      <text class="page-bar-title">班级信息</text>
      <view class="page-bar-side" />
    </view>

    <template v-if="showSkeleton">
      <view class="page-skeleton" aria-label="正在加载班级信息">
        <view class="sk sk-title" />
        <view class="sk sk-meta" />
        <DnaCard custom-class="skeleton-card">
          <view v-for="i in 4" :key="i" class="skeleton-row">
            <view class="sk sk-label" />
            <view class="sk sk-value" />
          </view>
        </DnaCard>
        <view class="section">
          <view class="sk sk-heading" />
          <DnaCard :padded="false" custom-class="skeleton-card">
            <view v-for="i in 2" :key="i" class="teacher-skeleton">
              <view class="sk sk-avatar" />
              <view class="skeleton-copy">
                <view class="sk sk-name" />
                <view class="sk sk-phone" />
              </view>
            </view>
          </DnaCard>
        </view>
      </view>
    </template>

    <template v-else-if="showError">
      <DnaStateBlock
        state="error"
        title="班级信息加载失败"
        :description="loadError"
        :action-text="retrying ? '重试中…' : '重试'"
        action-size="md"
        @action="handleRetry"
      />
    </template>

    <template v-else>
      <view class="page-head">
        <text class="page-title">{{ className }}</text>
        <text class="page-meta">{{ headerMeta }}</text>
        <text v-if="metaLine" class="page-submeta">{{ metaLine }}</text>
      </view>

      <DnaCard :padded="false" custom-class="info-card">
        <view class="info-row">
          <text class="info-label">班级</text>
          <text class="info-value">{{ className }}</text>
        </view>
        <view class="info-row">
          <text class="info-label">教室</text>
          <text class="info-value is-unavailable">暂未提供</text>
        </view>
        <view class="info-row">
          <text class="info-label">在园时间</text>
          <text class="info-value is-unavailable">暂未提供</text>
        </view>
        <view class="info-row">
          <text class="info-label">园所</text>
          <text class="info-value is-unavailable">园所暂未提供</text>
        </view>
      </DnaCard>

      <view class="section">
        <view class="section-head">
          <text class="section-title">班级老师</text>
          <text v-if="teachers.length" class="section-count">{{ teachers.length }} 位</text>
        </view>
        <DnaCard :padded="false" custom-class="teacher-card">
          <view v-if="teachers.length" class="teacher-list">
            <view
              v-for="(teacher, index) in teachers"
              :key="teacher.id"
              class="teacher-row"
            >
              <view class="teacher-avatar" :class="{ 'is-terra': index % 2 === 1 }">
                <image
                  v-if="teacher.avatar"
                  class="teacher-avatar-image"
                  :src="teacher.avatar"
                  mode="aspectFill"
                  @error="onMediaError"
                />
                <text v-else class="teacher-avatar-text">{{ initialOf(teacher.nickname) }}</text>
              </view>
              <view class="teacher-copy">
                <text class="teacher-name">{{ teacher.nickname || "老师" }}</text>
                <text class="teacher-role">{{ teacherRole(teacher) }}</text>
                <text class="teacher-phone">{{ teacherPhone(teacher) }}</text>
              </view>
            </view>
          </view>
          <view v-else class="teacher-empty">
            <text class="teacher-empty-title">暂无老师信息</text>
            <text class="teacher-empty-desc">班级老师尚未配置，请稍后重新加载</text>
            <DnaButton
              type="secondary"
              size="md"
              :block="false"
              :disabled="retrying"
              @click="handleRetry"
            >
              {{ retrying ? "重试中…" : "重新加载" }}
            </DnaButton>
          </view>
        </DnaCard>
      </view>

      <text class="page-footer">电话已脱敏，暂不支持拨号；有疑问请联系班级老师</text>
    </template>
  </DnaPage>
</template>

<style scoped lang="scss">
// DNA B 的 4rpx 微对齐值没有对应 token；仅用于副文与标题的视觉对齐。
$dna-micro-inset: 4rpx;

.page-bar {
  box-sizing: border-box;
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

.page-head {
  padding: $spacing-xs 0 $spacing-2xl;
}

.page-title {
  display: block;
  color: $color-identity-dna-pine;
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-h1;
  font-weight: $typography-font-weight-normal;
  line-height: 1.35;
  overflow-wrap: break-word;
}

.page-meta,
.page-submeta {
  display: block;
  margin-top: $spacing-xs;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-sm;
  line-height: 1.6;
  overflow-wrap: break-word;
}

.page-submeta {
  margin-top: $dna-micro-inset;
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-caption;
}

.info-card {
  overflow: hidden;
}

.info-row {
  display: grid;
  grid-template-columns: 152rpx minmax(0, 1fr);
  align-items: center;
  gap: $spacing-md;
  min-height: 104rpx;
  padding: $spacing-md $spacing-xl;
}

.info-row + .info-row {
  border-top: 1rpx solid $color-identity-dna-hair-soft;
}

.info-label {
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-sm;
  line-height: 1.5;
}

.info-value {
  min-width: 0;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-medium;
  line-height: 1.6;
  overflow-wrap: break-word;
}

.info-value.is-unavailable {
  color: $color-identity-dna-ink-card;
  font-weight: $typography-font-weight-normal;
}

.section {
  margin-top: $spacing-2xl;
}

.section-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: $spacing-md;
  margin-bottom: $spacing-md;
  padding: 0 $dna-micro-inset;
}

.section-title {
  color: $color-identity-dna-pine;
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-lg;
  font-weight: $typography-font-weight-normal;
  line-height: 1.4;
}

.section-count {
  flex: none;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-caption;
  font-variant-numeric: tabular-nums;
}

.teacher-card {
  overflow: hidden;
}

.teacher-row {
  display: flex;
  align-items: center;
  gap: $spacing-lg;
  min-width: 0;
  padding: $spacing-xl $spacing-xl;
}

.teacher-row + .teacher-row {
  border-top: 1rpx solid $color-identity-dna-hair-soft;
}

.teacher-avatar {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: $component-avatar-md;
  height: $component-avatar-md;
  overflow: hidden;
  border-radius: $border-radius-full;
  background: $color-identity-dna-sage-pale;
  color: $color-identity-dna-pine;
}

.teacher-avatar.is-terra {
  background: $color-identity-dna-terracotta-soft;
}

.teacher-avatar-image {
  width: 100%;
  height: 100%;
}

.teacher-avatar-text {
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-xl;
  font-weight: $typography-font-weight-normal;
  line-height: 1;
}

.teacher-copy {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: $spacing-xs;
  min-width: 0;
}

.teacher-name {
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-semibold;
  line-height: 1.4;
  overflow-wrap: break-word;
}

.teacher-role,
.teacher-phone {
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-sm;
  line-height: 1.5;
  overflow-wrap: break-word;
}

.teacher-phone {
  font-variant-numeric: tabular-nums;
}

.teacher-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: $spacing-2xl $spacing-xl;
  text-align: center;
}

.teacher-empty-title {
  color: $color-identity-dna-pine;
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-lg;
  font-weight: $typography-font-weight-normal;
  line-height: 1.4;
}

.teacher-empty-desc {
  margin-top: $spacing-sm;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-sm;
  line-height: 1.6;
}

.teacher-empty .dna-button {
  margin-top: $spacing-lg;
}

.page-footer {
  display: block;
  margin-top: $spacing-2xl;
  padding: 0 $dna-micro-inset;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-caption;
  line-height: 1.6;
}

.page-skeleton {
  padding-top: $spacing-xs;
}

.sk {
  display: block;
  border-radius: $border-radius-full;
  background: $color-identity-dna-skeleton;
}

.sk-title {
  width: 58%;
  height: 72rpx;
}

.sk-meta {
  width: 72%;
  height: 28rpx;
  margin-top: $spacing-md;
}

.skeleton-card {
  margin-top: $spacing-xl;
}

.skeleton-row {
  display: grid;
  grid-template-columns: 152rpx minmax(0, 1fr);
  gap: $spacing-md;
  padding: $spacing-lg 0;
}

.skeleton-row + .skeleton-row {
  border-top: 1rpx solid $color-identity-dna-hair-soft;
}

.sk-label {
  width: 96rpx;
  height: 24rpx;
}

.sk-value {
  width: 62%;
  height: 28rpx;
}

.sk-heading {
  width: 224rpx;
  height: 36rpx;
  margin-bottom: $spacing-md;
}

.teacher-skeleton {
  display: flex;
  align-items: center;
  gap: $spacing-lg;
  padding: $spacing-xl;
}

.teacher-skeleton + .teacher-skeleton {
  border-top: 1rpx solid $color-identity-dna-hair-soft;
}

.sk-avatar {
  flex: none;
  width: $component-avatar-md;
  height: $component-avatar-md;
}

.skeleton-copy {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: $spacing-md;
}

.sk-name {
  width: 144rpx;
  height: 28rpx;
}

.sk-phone {
  width: 208rpx;
  height: 24rpx;
}
</style>
