<script setup>
/**
 * 请假记录 · DNA B
 *
 * 统计取接口全量口径，状态分段只过滤已加载的 50 条；切换筛选不重新请求。
 */
import { computed, ref } from "vue"
import { onLoad, onShow, onPullDownRefresh } from "@dcloudio/uni-app"
import { ensureLogin } from "@/utils/login"
import { fetchLeaves } from "@/api/parent-leave"
import { formatCommentTime, formatDateLabel } from "@/utils/time"
import { LEAVE_STATUS, leaveStatusLabel, leaveStatusTone, leaveTypeLabel } from "@/utils/leave"
import DnaPage from "@/dna/DnaPage.vue"
import DnaCard from "@/dna/DnaCard.vue"
import DnaButton from "@/dna/DnaButton.vue"
import DnaStateBlock from "@/dna/DnaStateBlock.vue"

const FILTERS = [
  { key: "all", label: "全部" },
  { key: "pending", label: "待审批", status: LEAVE_STATUS.PENDING },
  { key: "approved", label: "已同意", status: LEAVE_STATUS.APPROVED },
  { key: "rejected", label: "已拒绝", status: LEAVE_STATUS.REJECTED }
]

// 后端分页上限 50；请假单量远小于这个数，一次拉全量后前端筛选。
const PAGE_SIZE = 50

const leaves = ref([])
const stats = ref({ all: 0, approved: 0 })
const activeFilter = ref("all")
const loading = ref(false)
const retrying = ref(false)
const refreshing = ref(false)
const hasLoaded = ref(false)
const loadError = ref("")

// 只允许最后一次请求写数据：下拉刷新与 onShow 回刷可能并发。
let loadSeq = 0

const isFirstLoading = computed(() => loading.value && !hasLoaded.value)
const showError = computed(() => Boolean(loadError.value) && !loading.value)
const pageLocked = computed(() => isFirstLoading.value || showError.value)
const hasList = computed(() => hasLoaded.value && !loadError.value && leaves.value.length > 0)
const showEmpty = computed(() => hasLoaded.value && !loadError.value && leaves.value.length === 0)
const studentLabel = computed(() => {
  const student = leaves.value[0]?.student
  return [student?.name, student?.class_name].filter(Boolean).join(" · ") || "当前孩子"
})
const activeFilterLabel = computed(
  () => FILTERS.find(item => item.key === activeFilter.value)?.label || "全部"
)

const filteredLeaves = computed(() => {
  const hit = FILTERS.find(item => item.key === activeFilter.value)
  if (!hit || hit.key === "all") return leaves.value
  return leaves.value.filter(item => Number(item.status) === hit.status)
})

// 筛选结果为空是页内分支，不能误判成「一条请假都没有」的整页空态。
const showFilterEmpty = computed(
  () => hasList.value && activeFilter.value !== "all" && filteredLeaves.value.length === 0
)

function dateRangeText(item) {
  const start = formatDateLabel(item.start_date)
  const end = formatDateLabel(item.end_date)
  const days = Number(item.days) || 0
  const span = !end || start === end ? start : `${start} ~ ${end}`
  return [span, days > 0 ? `${days} 天` : ""].filter(Boolean).join(" · ")
}

function recordTitle(item) {
  return String(item.reason || "").trim() || "请假申请"
}

async function loadData(options = {}) {
  const keepView = Boolean(options.keepView)
  const seq = ++loadSeq
  if (!keepView) {
    loading.value = true
    loadError.value = ""
  }
  try {
    await ensureLogin()
    const res = await fetchLeaves({ page: 1, page_size: PAGE_SIZE })
    if (seq !== loadSeq) return
    const list = Array.isArray(res?.data?.list) ? res.data.list : []
    const rawStats = res?.data?.stats || {}
    leaves.value = list
    stats.value = {
      all: Number(rawStats.all) || 0,
      approved: Number(rawStats.approved) || 0
    }
    hasLoaded.value = true
    loadError.value = ""
  } catch (err) {
    if (seq !== loadSeq) return
    console.warn("[leave-index] load failed:", err?.message || err)
    // 刷新失败时保留已加载内容；只有「一句都还没拿到」才切整页错误态。
    if (keepView && leaves.value.length > 0) return
    leaves.value = []
    stats.value = { all: 0, approved: 0 }
    loadError.value = "请假记录加载失败"
  } finally {
    if (seq === loadSeq) {
      loading.value = false
      refreshing.value = false
      uni.stopPullDownRefresh()
    }
  }
}

function switchFilter(key) {
  if (pageLocked.value || activeFilter.value === key) return
  // 筛选只改视图，不重新请求，统计口径保持全量。
  activeFilter.value = key
}

function viewAll() {
  switchFilter("all")
}

async function handleRetry() {
  if (retrying.value || isFirstLoading.value) return
  retrying.value = true
  await loadData({ keepView: true })
  retrying.value = false
  uni.showToast({
    title: loadError.value ? "仍无法加载，请稍后再试" : "已重新加载",
    icon: "none"
  })
}

async function handleRefresh() {
  if (refreshing.value || isFirstLoading.value) {
    uni.stopPullDownRefresh()
    return
  }
  refreshing.value = true
  await loadData({ keepView: true })
}

function goCreate() {
  if (showError.value) return
  uni.navigateTo({ url: "/pages/leave/create" })
}

function goDetail(id) {
  if (pageLocked.value) return
  uni.navigateTo({ url: `/pages/leave/detail?id=${id}` })
}

function goBack() {
  uni.navigateBack({
    fail: () => uni.switchTab({ url: "/pages/index/index" })
  })
}

onLoad(() => {
  loadData()
})
// 从创建 / 详情返回时刷新：撤销或新提交后列表必须立刻反映最新状态。
onShow(() => {
  if (hasLoaded.value && !loading.value && !retrying.value) loadData({ keepView: true })
})
onPullDownRefresh(handleRefresh)
</script>

<template>
  <DnaPage bottom-space="48rpx" max-width="430px" custom-header>
    <view class="leave-head">
      <view class="page-bar">
        <view class="back-button" aria-label="返回" @click="goBack">
          <text class="back-glyph">‹</text>
        </view>
        <text class="page-bar-title">{{ studentLabel }}</text>
        <view class="page-bar-side" />
      </view>
      <view class="page-head">
        <text class="page-title">请假</text>
        <DnaButton
          v-if="!showEmpty"
          type="secondary"
          size="sm"
          :block="false"
          pill
          class="new-button"
          @click="goCreate"
        >
          新建
        </DnaButton>
      </view>
    </view>

    <!-- 静态骨架：未知状态不画成确定内容，也不使用闪烁动画。 -->
    <DnaCard v-if="isFirstLoading" :padded="false" custom-class="skeleton-card">
      <view class="sk sk-summary" />
      <view class="sk-filter-row">
        <view v-for="i in 4" :key="i" class="sk sk-filter" />
      </view>
      <view v-for="i in 3" :key="i" class="sk-record">
        <view class="sk sk-meta" />
        <view class="sk sk-title" />
        <view class="sk sk-foot" />
      </view>
    </DnaCard>

    <DnaStateBlock
      v-else-if="showError"
      state="error"
      title="请假记录加载失败"
      description="网络不太稳定，请稍后再试"
      :action-text="retrying ? '重试中…' : '重试'"
      @action="handleRetry"
    />

    <DnaStateBlock
      v-else-if="showEmpty"
      state="empty"
      title="还没有请假记录"
      action-size="md"
      description="需要请假时，提前在这里提交申请"
      action-text="新建请假"
      @action="goCreate"
    />

    <template v-else>
      <DnaCard :padded="false" variant="soft">
        <view class="summary-card">
          <view class="summary-metric">
            <text class="summary-value">{{ stats.all }}</text>
            <text class="summary-label">次 · 请假记录</text>
          </view>
          <view class="summary-metric">
            <text class="summary-value">{{ stats.approved }}</text>
            <text class="summary-label">次 · 已同意</text>
          </view>
        </view>
      </DnaCard>

      <view class="filter-row" :class="{ 'is-locked': pageLocked }">
        <view
          v-for="item in FILTERS"
          :key="item.key"
          class="filter-chip"
          :class="{ 'is-active': activeFilter === item.key }"
          :aria-pressed="activeFilter === item.key"
          @click="switchFilter(item.key)"
        >
          <text class="filter-label">{{ item.label }}</text>
        </view>
      </view>

      <view v-if="hasList && !showFilterEmpty" class="record-list">
        <view
          v-for="item in filteredLeaves"
          :key="item.id"
          class="record-card"
          :aria-label="`查看请假详情：${recordTitle(item)}`"
          @click="goDetail(item.id)"
        >
          <view class="record-meta">
            <text class="record-type">{{ leaveTypeLabel(item) }}</text>
            <text class="record-date">{{ dateRangeText(item) }}</text>
          </view>
          <text class="record-title">{{ recordTitle(item) }}</text>
          <view class="record-foot">
            <text class="record-submitted">提交于 {{ formatCommentTime(item.created_at) }}</text>
            <text class="record-tag" :class="'tag--' + leaveStatusTone(item.status)">
              {{ leaveStatusLabel(item.status, item.status_label) }}
            </text>
          </view>
        </view>
        <text class="list-footer">共 {{ filteredLeaves.length }} 条请假记录</text>
      </view>

      <view v-else-if="showFilterEmpty" class="filter-empty">
        <text class="filter-empty-copy">没有{{ activeFilterLabel }}的请假记录</text>
        <DnaButton type="ghost" size="sm" :block="false" class="filter-reset" @click="viewAll">
          查看全部
        </DnaButton>
      </view>
    </template>
  </DnaPage>
</template>

<style scoped lang="scss">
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
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: $spacing-xl;
  margin-top: $spacing-xs;
}

.page-title {
  color: $color-identity-dna-pine;
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-h1;
  font-weight: $typography-font-weight-normal;
  line-height: 1.35;
}

.new-button {
  flex: none;
  min-width: 128rpx;
  border-radius: $border-radius-full;
}

.summary-card {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  padding: $spacing-lg 0;
}

.summary-metric {
  display: flex;
  flex-direction: column;
  justify-content: center;
  min-width: 0;
  padding: 0 $spacing-xl;

  & + & {
    border-left: 1rpx solid $color-identity-dna-hair;
  }
}

.summary-value {
  color: $color-identity-dna-pine;
  font-family: $typography-font-family-serif;
  font-size: calc($typography-font-size-display3 / 2rpx * 1px);
  font-weight: $typography-font-weight-normal;
  line-height: 1;
  font-variant-numeric: tabular-nums;
}

.summary-label {
  margin-top: $spacing-sm;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-sm;
  line-height: 1.4;
}

.filter-row {
  display: flex;
  align-items: center;
  gap: $spacing-sm;
  margin: $spacing-2xl 0 $spacing-lg;
  overflow-x: auto;
}

.filter-row.is-locked {
  opacity: 0.5;
  pointer-events: none;
}

.filter-chip {
  position: relative;
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 68rpx;
  padding: 0 $spacing-xl;
  border: 1rpx solid $color-identity-dna-hair;
  border-radius: $border-radius-full;
  background: $color-identity-dna-card;
  color: $color-identity-dna-pine-soft;
  transition:
    background-color $animation-duration-fast $animation-easing-default,
    border-color $animation-duration-fast $animation-easing-default,
    color $animation-duration-fast $animation-easing-default;

  &:active {
    background: $color-identity-dna-bone-cool;
  }
}

.filter-chip.is-active {
  border-color: $color-identity-dna-pine;
  background: $color-identity-dna-pine;
  color: $color-identity-dna-bone;
}

.filter-label {
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-medium;
  line-height: 1;
}

.record-list {
  display: flex;
  flex-direction: column;
  gap: $spacing-lg;
}

.record-card {
  width: 100%;
  padding: $spacing-xl $spacing-lg;
  border: 1rpx solid $color-identity-dna-hair;
  border-radius: $border-radius-dna-card;
  background: $color-identity-dna-card;
  color: $color-identity-dna-pine;
  transition:
    background-color $animation-duration-fast $animation-easing-default,
    border-color $animation-duration-fast $animation-easing-default;

  &:active {
    border-color: $color-identity-dna-hair-strong;
    background: $color-identity-dna-card-soft;
  }
}

.record-meta,
.record-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: $spacing-lg;
}

.record-type {
  flex: none;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-xs;
  font-weight: $typography-font-weight-semibold;
  line-height: 1.4;
  letter-spacing: 0.12em;
}

.record-date,
.record-submitted {
  min-width: 0;
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-caption;
  line-height: 1.5;
  font-variant-numeric: tabular-nums;
}

.record-date {
  text-align: right;
}

.record-title {
  display: -webkit-box;
  margin-top: $spacing-sm;
  overflow: hidden;
  color: $color-identity-dna-pine;
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-2xl;
  font-weight: $typography-font-weight-normal;
  line-height: 1.4;
  overflow-wrap: break-word;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

.record-foot {
  min-height: 44rpx;
  margin-top: $spacing-lg;
}

.record-tag {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 44rpx;
  padding: 0 $spacing-md;
  border-radius: $border-radius-md;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-xs;
  font-weight: $typography-font-weight-semibold;
  line-height: 1;
  white-space: nowrap;
}

.tag--pending {
  background: $color-identity-dna-orange-soft;
}

.tag--approved {
  background: $color-identity-dna-sage-pale;
}

.tag--rejected {
  background: $color-identity-dna-terracotta-soft;
}

.tag--cancelled {
  background: $color-identity-dna-bone-cool;
  color: $color-identity-dna-ink-bone;
}

.list-footer {
  padding-top: $spacing-xs;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-sm;
  line-height: 1.5;
  text-align: center;
}

.filter-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: $spacing-7xl $spacing-xl $spacing-6xl;
  text-align: center;
}

.filter-empty-copy {
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-base;
  line-height: 1.6;
}

.filter-reset {
  margin-top: $spacing-sm;
  text-decoration: underline;
  text-underline-offset: 8rpx;
}

.skeleton-card {
  padding: $spacing-xl $spacing-lg;
}

.sk {
  display: block;
  border-radius: $border-radius-xl;
  background: $color-identity-dna-skeleton;
}

.sk-summary {
  width: 100%;
  height: 168rpx;
}

.sk-filter-row {
  display: flex;
  gap: $spacing-sm;
  margin: $spacing-2xl 0 $spacing-lg;
}

.sk-filter {
  flex: 1 1 0;
  height: 68rpx;
  border-radius: $border-radius-full;
}

.sk-record {
  display: flex;
  flex-direction: column;
  gap: $spacing-lg;
  margin-top: $spacing-lg;
  padding: $spacing-xl $spacing-lg;
  border: 1rpx solid $color-identity-dna-hair;
  border-radius: $border-radius-dna-card;
}

.sk-meta {
  width: 58%;
  height: 24rpx;
}

.sk-title {
  width: 86%;
  height: 52rpx;
}

.sk-foot {
  width: 72%;
  height: 24rpx;
}

@media (prefers-reduced-motion: reduce) {
  .filter-chip,
  .record-card {
    transition: none;
  }
}
</style>
