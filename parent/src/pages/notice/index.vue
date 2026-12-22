<script setup>
/**
 * 通知列表 · DNA B
 *
 * 三个筛选回答「全部 / 几条没看 / 几条需要我确认」，过滤全部走服务端。
 * 列表不抢写已读：详情加载成功后由详情页恰好写一次，返回时再静默刷新。
 */
import { computed, ref } from "vue"
import { onPullDownRefresh, onShow } from "@dcloudio/uni-app"
import { ensureLogin } from "@/utils/login"
import { fetchNotices } from "@/api/parent-notice"
import { fetchParentHomeOverview } from "@/api/parent-home"
import { getCurrentStudentId, syncCurrentStudentFromOverview } from "@/utils/currentStudent"
import { formatClock, formatDateLabel, localDateKey } from "@/utils/time"
import DnaPage from "@/dna/DnaPage.vue"
import DnaCard from "@/dna/DnaCard.vue"
import DnaStateBlock from "@/dna/DnaStateBlock.vue"
import { navigationBarStyle, readWechatNavigationMetrics } from "@/dna/navigationLayout"

const pageBarStyle = navigationBarStyle(readWechatNavigationMetrics(), { reserveCapsule: true })
const TAB_ALL = "all"
const TABS = [
  { key: TAB_ALL, label: "全部" },
  { key: "unread", label: "未读", countKey: "unread" },
  { key: "pending", label: "待我确认", countKey: "pending" }
]

const overview = ref({})
const notices = ref([])
const activeTab = ref(TAB_ALL)
const loading = ref(false)
const retrying = ref(false)
const hasLoaded = ref(false)
const loadError = ref("")
const counts = ref({ unread: 0, pending: 0 })

// 只允许最后一次请求写数据：切筛选与下拉刷新可能并发。
let loadSeq = 0

const currentStudent = computed(() => overview.value.current_student || {})
const childLabel = computed(() =>
  [currentStudent.value.name, currentStudent.value.class_name].filter(Boolean).join(" · ") || "我的孩子"
)
const pageLocked = computed(() => loading.value || Boolean(loadError.value))
const showSkeleton = computed(() => loading.value || (!hasLoaded.value && !loadError.value))
const showError = computed(() => Boolean(loadError.value) && !loading.value)
const isEmptyList = computed(
  () => hasLoaded.value && !showSkeleton.value && !showError.value && notices.value.length === 0
)
const showEmpty = computed(() => isEmptyList.value && activeTab.value === TAB_ALL)
const showFilterEmpty = computed(() => isEmptyList.value && activeTab.value !== TAB_ALL)
const showList = computed(
  () => hasLoaded.value && !showSkeleton.value && !showError.value && notices.value.length > 0
)
const emptyTitle = computed(() => {
  if (activeTab.value === "pending") return "没有待我确认的通知"
  if (activeTab.value === "unread") return "没有未读通知"
  return "还没有通知"
})
const emptyDescription = computed(() => {
  if (activeTab.value === "pending") return "老师要求确认的通知会出现在这里"
  if (activeTab.value === "unread") return "看过的通知会从未读里移除"
  return "园所有新通知时会出现在这里"
})
const emptyAction = computed(() => (activeTab.value === TAB_ALL ? "回到首页" : "查看全部"))
const filtersLocked = computed(() => pageLocked.value)

function noticeTime(ts) {
  const d = new Date(ts)
  if (Number.isNaN(d.getTime())) return ""
  const now = new Date()
  const key = localDateKey(d)
  if (key === localDateKey(now)) return `今天 ${formatClock(ts)}`
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1)
  if (key === localDateKey(yesterday)) return `昨天 ${formatClock(ts)}`
  return formatDateLabel(key) || formatClock(ts)
}

function categoryLabel(item) {
  return item.category_label || "通知"
}

function creatorName(item) {
  return item.creator?.nickname || "园所通知"
}

// 只有时间行的正文在列表里读起来像残句；完整正文仍在详情页。
const TIME_ONLY_PREVIEW =
  /^时间\s*[:：]?\s*(?:\d{4}[-/.]\d{1,2}[-/.]\d{1,2}(?:\s+\d{1,2}:\d{2}(?:\s*[-–~至]\s*\d{1,2}:\d{2})?)?|\d{1,2}:\d{2}(?:\s*[-–~至]\s*\d{1,2}:\d{2})?)$/

function previewOf(item) {
  const text = String(item.content_preview || "").replace(/\s+/g, " ").trim()
  if (!text || TIME_ONLY_PREVIEW.test(text)) return ""
  return text
}

function metaLine(item) {
  return [creatorName(item), noticeTime(item.published_at)].filter(Boolean).join(" · ")
}

function noticeAriaLabel(item) {
  const state = item.need_confirm ? (item.is_confirmed ? "已确认" : "待我确认") : ""
  return [categoryLabel(item), item.title, state, !item.is_read ? "未读" : "", creatorName(item)]
    .filter(Boolean)
    .join("，")
}

// 列表徽标与未读点只由服务端字段驱动；模板与行为测试共用这三个判定。
function showConfirmBadge(item) {
  return Boolean(item?.need_confirm)
}

function confirmBadgeLabel(item) {
  return item?.is_confirmed ? "已确认" : "待我确认"
}

function confirmBadgeClass(item) {
  return item?.is_confirmed ? "is-confirmed" : "is-pending"
}

function showUnreadDot(item) {
  return Boolean(item) && !item.is_read
}

function requestParams() {
  const params = { page: 1, page_size: 50 }
  if (activeTab.value === "pending") {
    params.pending = true
  } else if (activeTab.value === "unread") {
    params.is_read = false
  }
  return params
}

async function loadData(options = {}) {
  const silent = Boolean(options.silent)
  const keepView = silent || Boolean(options.keepView)
  if (silent && loading.value) {
    uni.stopPullDownRefresh()
    return
  }
  const seq = ++loadSeq
  if (!keepView) {
    loading.value = true
    loadError.value = ""
  }
  try {
    await ensureLogin()
    const studentId = getCurrentStudentId()
    const [res, overviewRes] = await Promise.all([
      fetchNotices(requestParams()),
      // 页头孩子标识是增强信息：概览失败不应把通知列表一起判死。
      fetchParentHomeOverview(studentId, { silent: true }).catch((err) => {
        console.warn("[notice-index] overview failed:", err?.message || err)
        return null
      })
    ])
    if (seq !== loadSeq) return
    if (overviewRes?.data) {
      overview.value = overviewRes.data
      syncCurrentStudentFromOverview(overviewRes.data)
    }
    notices.value = Array.isArray(res?.data?.list) ? res.data.list : []
    counts.value = {
      unread: Number(res?.data?.unread_count) || 0,
      pending: Number(res?.data?.pending_count) || 0
    }
    hasLoaded.value = true
    loadError.value = ""
  } catch (err) {
    if (seq !== loadSeq) return
    console.warn("[notice-index] load failed:", err?.message || err)
    if (silent && notices.value.length > 0) return
    notices.value = []
    loadError.value = "通知加载失败"
  } finally {
    if (seq === loadSeq) {
      loading.value = false
      uni.stopPullDownRefresh()
    }
  }
}

function selectTab(key) {
  if (pageLocked.value || activeTab.value === key) return
  activeTab.value = key
  notices.value = []
  loadData()
}

function viewAll() {
  selectTab(TAB_ALL)
}

function goBack() {
  uni.navigateBack({
    fail: () => uni.switchTab({ url: "/pages/index/index" })
  })
}

function goHome() {
  uni.switchTab({ url: "/pages/index/index" })
}

function handleEmptyAction() {
  if (activeTab.value === TAB_ALL) goHome()
  else viewAll()
}

async function handleRetry() {
  if (loading.value || retrying.value) return
  retrying.value = true
  await loadData({ keepView: true })
  retrying.value = false
  uni.showToast({
    title: loadError.value ? "仍无法加载，请稍后再试" : "已重新加载",
    icon: "none"
  })
}

function openNotice(item) {
  if (pageLocked.value) return
  uni.navigateTo({ url: `/pages/notice/detail?id=${item.id}` })
}

let firstShow = true
onShow(() => {
  loadData({ silent: !firstShow })
  firstShow = false
})
onPullDownRefresh(() => {
  loadData({ silent: true })
})
</script>

<template>
  <DnaPage max-width="430px" bottom-space="48rpx" flush-top>
    <view class="page-bar" :style="pageBarStyle">
      <view class="back-button" aria-label="返回" @click="goBack">
        <text class="back-glyph">‹</text>
      </view>
      <text class="page-bar-title">{{ childLabel }}</text>
      <view class="page-bar-side" />
    </view>

    <view class="page-head">
      <text class="page-title">通知</text>
    </view>

    <view class="filter-row">
      <view
        v-for="tab in TABS"
        :key="tab.key"
        class="filter-pill"
        :class="{ 'is-active': activeTab === tab.key, 'is-locked': filtersLocked }"
        :aria-label="tab.label"
        @click="selectTab(tab.key)"
      >
        <text class="filter-text">{{ tab.label }}</text>
        <text v-if="tab.countKey && counts[tab.countKey] > 0" class="filter-count">
          {{ counts[tab.countKey] > 99 ? "99+" : counts[tab.countKey] }}
        </text>
      </view>
    </view>

    <view v-if="showList" class="notice-list">
      <view
        v-for="item in notices"
        :key="item.id"
        role="button"
        :aria-label="noticeAriaLabel(item)"
        @click="openNotice(item)"
      >
        <DnaCard custom-class="notice-card">
          <view class="notice-overline">
            <text class="notice-category">{{ categoryLabel(item) }}</text>
            <view v-if="showUnreadDot(item)" class="unread-dot" />
          </view>
          <view class="notice-heading">
            <text class="notice-title">{{ item.title }}</text>
            <text
              v-if="showConfirmBadge(item)"
              class="confirm-badge"
              :class="confirmBadgeClass(item)"
            >{{ confirmBadgeLabel(item) }}</text>
          </view>
          <text class="notice-preview" :class="{ 'is-placeholder': !previewOf(item) }">
            {{ previewOf(item) || "暂无正文预览" }}
          </text>
          <text class="notice-meta">{{ metaLine(item) }}</text>
        </DnaCard>
      </view>
    </view>

    <DnaStateBlock
      v-else-if="showEmpty || showFilterEmpty"
      state="empty"
      :title="emptyTitle"
      :description="emptyDescription"
      :action-text="emptyAction"
      action-size="md"
      @action="handleEmptyAction"
    />

    <view v-else-if="showSkeleton" class="skeleton-list" aria-label="正在加载通知">
      <DnaCard v-for="i in 3" :key="i" custom-class="skeleton-card">
        <view class="sk sk-overline" />
        <view class="sk sk-title" />
        <view class="sk sk-line" />
        <view class="sk sk-meta" />
      </DnaCard>
    </view>

    <DnaStateBlock
      v-else-if="showError"
      state="error"
      title="通知加载失败"
      description="下拉刷新或点击重试"
      :action-text="retrying ? '重试中…' : '重试'"
      action-size="md"
      @action="handleRetry"
    />
  </DnaPage>
</template>

<style scoped lang="scss">
.page-bar {
  position: sticky;
  top: 0;
  z-index: 10;
  background: $color-identity-dna-bone;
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
  font-family: $typography-font-family-serif;
  font-size: calc($typography-font-size-display3 / 2rpx * 1px);
  line-height: 1;
}

.page-bar-title {
  min-width: 0;
  overflow: hidden;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-base;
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
  padding: $spacing-md 0 $spacing-xl;
}

.page-title {
  color: $color-identity-dna-pine;
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-h1;
  font-weight: $typography-font-weight-normal;
  line-height: 1.35;
}

.filter-row {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: $spacing-md;
}

.filter-pill {
  display: flex;
  align-items: center;
  justify-content: center;
  min-width: 0;
  height: $component-input-height;
  padding: 0 $spacing-sm;
  border: 1rpx solid $color-identity-dna-hair;
  border-radius: $border-radius-full;
  background: $color-identity-dna-card;
  transition:
    background-color $animation-duration-fast $animation-easing-default,
    border-color $animation-duration-fast $animation-easing-default;
}

.filter-pill.is-active {
  border-color: $color-identity-dna-pine;
  background: $color-identity-dna-card-soft;
}

.filter-pill.is-locked {
  opacity: 0.5;
  pointer-events: none;
}

.filter-text {
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-medium;
  line-height: 1;
}

.filter-pill.is-active .filter-text {
  color: $color-identity-dna-pine;
}

.filter-count {
  margin-left: 6rpx;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-xs;
  font-weight: $typography-font-weight-medium;
  line-height: 1;
  font-variant-numeric: tabular-nums;
}

.notice-list {
  display: flex;
  flex-direction: column;
  gap: $spacing-md;
  margin-top: $spacing-xl;
}

.notice-card {
  transition: background-color $animation-duration-fast $animation-easing-default;

  &:active {
    background: $color-identity-dna-card-soft;
  }
}

.notice-overline {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: $spacing-md;
}

.notice-category {
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-caption;
  font-weight: $typography-font-weight-semibold;
  line-height: 1.4;
  letter-spacing: 0.08em;
}

.unread-dot {
  flex: none;
  width: 12rpx;
  height: 12rpx;
  border-radius: $border-radius-full;
  // 原 orange 在卡片上仅 2.80:1，不满足非文本对比度；换用更深的 orange-text（6.06:1）。
  background: $color-identity-dna-orange-text;
}

.notice-heading {
  display: flex;
  align-items: flex-start;
  gap: $spacing-sm;
  margin-top: $spacing-sm;
}

.notice-title {
  flex: 1 1 auto;
  min-width: 0;
  color: $color-identity-dna-pine;
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-2xl;
  font-weight: $typography-font-weight-normal;
  line-height: 1.4;
  overflow-wrap: break-word;
}

.confirm-badge {
  flex: none;
  // 徽标按文字收边，4/14rpx 不在 8rpx 间距梯度上。
  padding: 4rpx 14rpx;
  border-radius: $border-radius-full;
  font-size: $typography-font-size-caption;
  font-weight: $typography-font-weight-medium;
  line-height: 1.4;
}

.confirm-badge.is-pending {
  background: $color-identity-dna-orange-soft;
  color: $color-identity-dna-orange-text;
}

.confirm-badge.is-confirmed {
  background: $color-identity-dna-sage-pale;
  // sage-deep 在 sage-pale 上仅 4.41:1，改用更深的 pine-soft 达到正文对比度。
  color: $color-identity-dna-pine-soft;
}

.notice-preview {
  display: -webkit-box;
  margin-top: $spacing-sm;
  overflow: hidden;
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-base;
  line-height: 1.6;
  overflow-wrap: break-word;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

.notice-preview.is-placeholder {
  min-height: 3.2em;
}

.notice-meta {
  display: block;
  margin-top: $spacing-md;
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-caption;
  line-height: 1.5;
  overflow-wrap: break-word;
}

.skeleton-list {
  display: flex;
  flex-direction: column;
  gap: $spacing-md;
  margin-top: $spacing-xl;
}

.sk {
  background: $color-identity-dna-skeleton;
  border-radius: $border-radius-full;
}

.sk-overline {
  width: 28%;
  height: 20rpx;
}

.sk-title {
  width: 72%;
  height: 36rpx;
  margin-top: $spacing-md;
}

.sk-line {
  width: 96%;
  height: 24rpx;
  margin-top: $spacing-md;
}

.sk-meta {
  width: 42%;
  height: 20rpx;
  margin-top: $spacing-md;
}
</style>
