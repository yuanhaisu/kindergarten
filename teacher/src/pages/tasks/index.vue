<script setup>
import { computed, ref } from "vue"
import { onLoad, onShow, onPullDownRefresh } from "@dcloudio/uni-app"
import { fetchTeacherTasks } from "@/api/teacher-tasks"
import { fetchTeacherClassInfo } from "@/api/teacher-class"
import { formatDateLabel, shanghaiTodayKey } from "@/utils/time"
import { freqLabel } from "@/utils/tasks"
import { isRecordTask, isTaskActive } from "@/utils/task-record.mjs"
import PageShell from "@/components/PageShell.vue"

const FILTERS = [
  { key: "all", label: "全部" },
  { key: "active", label: "进行中" },
  { key: "pending", label: "待回应" },
  { key: "todo", label: "待提交" },
  { key: "ended", label: "已结束" }
]

const taskList = ref([])
const stats = ref({})
const loading = ref(false)
const hasLoaded = ref(false)
const loadError = ref("")
const filter = ref("all")
const today = ref(shanghaiTodayKey())
const classInfo = ref({})
let loadSeq = 0

const counts = computed(() => ({
  all: Number(stats.value?.all || 0),
  active: Number(stats.value?.active || 0),
  pending: Number(stats.value?.pending || 0),
  todo: Number(stats.value?.todo || 0),
  ended: Number(stats.value?.ended || 0)
}))
const hardError = computed(() => Boolean(loadError.value) && !hasLoaded.value)
const isInitialLoading = computed(() => !hasLoaded.value && !hardError.value)
const isAllEmpty = computed(
  () => hasLoaded.value && !loadError.value && taskList.value.length === 0 && counts.value.all === 0
)
const isFilteredEmpty = computed(
  () => hasLoaded.value && !loadError.value && !isAllEmpty.value && taskList.value.length === 0
)
const viewState = computed(() => {
  if (isInitialLoading.value) return "loading"
  if (hardError.value) return "error"
  if (isAllEmpty.value) return "empty"
  return "normal"
})
const showSummary = computed(() => hasLoaded.value && !hardError.value && !isAllEmpty.value)
const className = computed(() => classInfo.value?.name || "本班")

async function loadClassInfo() {
  try {
    const res = await fetchTeacherClassInfo({ silent: true })
    classInfo.value = res.data || {}
  } catch (e) {
    console.warn("[tasks-index] load class failed:", e?.message || e)
  }
}

async function loadTasks() {
  const seq = ++loadSeq
  loading.value = true
  try {
    const res = await fetchTeacherTasks(
      { page: 1, page_size: 100, filter: filter.value, record_only: true },
      { silent: true }
    )
    if (seq !== loadSeq) return
    const list = Array.isArray(res.data?.list) ? res.data.list : []
    taskList.value = list.filter(isRecordTask)
    stats.value = res.data?.stats || {}
    today.value = res.data?.business_date || shanghaiTodayKey()
    hasLoaded.value = true
    loadError.value = ""
  } catch (e) {
    if (seq !== loadSeq) return
    console.error("[tasks-index] load tasks failed:", e?.message || e)
    loadError.value = "任务加载失败"
  } finally {
    if (seq === loadSeq) {
      loading.value = false
      uni.stopPullDownRefresh()
    }
  }
}

async function handleRetry() {
  await loadTasks()
  if (!loadError.value) uni.showToast({ title: "已重新加载", icon: "none" })
}

function selectFilter(key) {
  if (filter.value === key || isInitialLoading.value) return
  filter.value = key
  loadTasks()
}

function resetToAll() {
  if (filter.value === "all") return
  filter.value = "all"
  loadTasks()
}

function formatRange(task) {
  const start = formatDateLabel(task.start_date)
  const end = formatDateLabel(task.end_date)
  if (!start && !end) return "—"
  return `${start || "—"}–${end || "—"}`
}

function statusText(task) {
  if (isTaskActive(task, today.value)) return "进行中"
  if (Number(task.participant_count) > 0 && Number(task.pending_responses) === 0) return "已完成"
  return "已结束"
}

function participantCount(task) {
  return Number(task.current_participant_count ?? task.participant_count ?? 0)
}

function participantPercent(task) {
  const total = Number(task.student_count || 0)
  if (total <= 0) return null
  return Math.min(100, Math.round((participantCount(task) / total) * 100))
}

function pendingLabel(task) {
  const total = Number(task.pending_responses || 0)
  const period = Number(task.pending_period || 0)
  return period > 0 && period < total ? `待回应 ${total} · 本周期 ${period}` : `待回应 ${total}`
}

function unsubmittedLabel(task) {
  const unbound = Number(task.unbound_count || 0)
  const only = Number(task.unsubmitted_only ?? task.unsubmitted_count ?? 0)
  return unbound > 0 ? `未提交 ${only} · 未绑定 ${unbound}` : `未提交 ${Number(task.unsubmitted_count || 0)}`
}

function goDetail(id) {
  uni.navigateTo({ url: `/pages/tasks/detail?from=09&id=${id}` })
}

function goCreate() {
  uni.navigateTo({ url: "/pages/tasks/create?from=09" })
}

onLoad(loadClassInfo)
onShow(loadTasks)
onPullDownRefresh(loadTasks)
</script>

<template>
  <PageShell>
    <view class="page">
      <view class="page-head">
        <view class="head-copy">
          <text class="class-name">{{ className }}</text>
          <text class="head-sub">记录型亲子任务</text>
        </view>
        <view class="create-btn" @click="goCreate">
          <text class="plus">＋</text>
          <text>新建任务</text>
        </view>
      </view>

      <view v-if="showSummary" class="summary">
        <text>共 {{ counts.all }} 个任务</text>
        <text class="summary-dot">·</text>
        <text class="summary-pending">{{ Number(stats.pending_responses || 0) }} 条待回应</text>
      </view>

      <view v-if="viewState !== 'loading' && viewState !== 'error' && !isAllEmpty" class="filters">
        <view
          v-for="item in FILTERS"
          :key="item.key"
          class="filter"
          :class="{ 'is-active': filter === item.key }"
          @click="selectFilter(item.key)"
        >
          <text class="filter-label">{{ item.label }}</text>
          <text class="filter-count">{{ counts[item.key] }}</text>
        </view>
      </view>

      <view v-if="viewState === 'loading'" class="skeleton-list">
        <view v-for="i in 3" :key="i" class="skeleton-card">
          <view class="sk sk-title" />
          <view class="sk sk-meta" />
          <view class="sk sk-line" />
          <view class="sk sk-short" />
        </view>
      </view>

      <view v-else-if="viewState === 'error'" class="state-panel">
        <text class="state-title">任务加载失败</text>
        <text class="state-desc">网络异常，未获取到任务列表</text>
        <view class="state-action" @click="handleRetry">重试</view>
      </view>

      <view v-else-if="viewState === 'empty'" class="state-panel">
        <text class="state-title">还没有亲子任务</text>
        <text class="state-desc">创建一个任务，家长就能和孩子一起完成。</text>
        <view class="state-action" @click="goCreate">新建任务</view>
      </view>

      <view v-else class="task-list">
        <view v-if="loadError" class="error-strip" @click="handleRetry">
          {{ loadError }} · 显示上次结果，点击重试
        </view>
        <button
          v-for="task in taskList"
          :key="task.id"
          class="task-card"
          @click="goDetail(task.id)"
        >
          <view class="task-head">
            <text class="task-title">{{ task.title }}</text>
            <text class="status-pill" :class="isTaskActive(task, today) ? 'is-live' : 'is-ended'">
              {{ statusText(task) }}
            </text>
          </view>
          <view class="task-meta">
            <text>{{ freqLabel(task.frequency) }}</text>
            <text class="meta-dot">·</text>
            <text>{{ formatRange(task) }}</text>
            <text class="meta-dot">·</text>
            <text>{{ Number(task.target_student_id) > 0 ? "个别幼儿" : "全班" }}</text>
          </view>
          <text v-if="task.description" class="task-desc">{{ task.description }}</text>
          <view class="task-progress">
            <view class="progress-head">
              <text>已参与 <text class="strong">{{ participantCount(task) }}</text>/{{ Number(task.student_count || 0) }}</text>
              <text v-if="participantPercent(task) !== null" class="progress-pct">{{ participantPercent(task) }}%</text>
            </view>
            <view v-if="participantPercent(task) !== null" class="progress-track">
              <view
                class="progress-fill"
                :class="{ 'is-ended': !isTaskActive(task, today) }"
                :style="{ width: participantPercent(task) + '%' }"
              />
            </view>
            <text v-if="Number(task.transferred_count) > 0" class="transfer-note">
              另 {{ Number(task.transferred_count) }} 位已转班
            </text>
          </view>
          <view class="task-foot">
            <text class="pending-badge" :class="{ 'is-zero': !Number(task.pending_responses) }">
              {{ pendingLabel(task) }}
            </text>
            <text class="foot-copy">{{ unsubmittedLabel(task) }}</text>
            <text class="task-link">查看回应 <text class="chev">›</text></text>
          </view>
        </button>

        <view v-if="isFilteredEmpty" class="filter-empty">
          <text>当前筛选下没有任务</text>
          <view class="text-link" @click="resetToAll">切到「全部」</view>
        </view>
      </view>
    </view>
  </PageShell>
</template>

<style scoped lang="scss">
.page {
  display: flex;
  flex-direction: column;
  gap: $spacing-lg;
  padding-bottom: $spacing-xl;
}

.page-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: $spacing-md;
}

.head-copy {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: $spacing-xs;
}

.class-name {
  color: $color-text-primary;
  font-size: $typography-font-size-xl;
  font-weight: $typography-font-weight-semibold;
  line-height: 1.3;
}

.head-sub {
  color: $color-text-muted;
  font-size: $typography-font-size-sm;
  line-height: 1.4;
}

.create-btn {
  flex: none;
  min-height: $component-input-height;
  padding: 0 $spacing-lg;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: $spacing-xs;
  border-radius: $border-radius-full;
  background: $gradient-brand;
  color: $color-text-primary;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-semibold;
  box-shadow: $shadow-sm;
}

.plus {
  font-size: $typography-font-size-lg;
  line-height: 1;
}

.summary {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: $spacing-xs;
  color: $color-text-muted;
  font-size: $typography-font-size-base;
  line-height: 1.5;
}

.summary-dot {
  color: $color-text-hint;
}

.summary-pending {
  color: $color-semantic-warning-strong;
  font-weight: $typography-font-weight-semibold;
}

.filters {
  display: flex;
  gap: $spacing-xs;
  padding: $spacing-xs;
  border: 1rpx solid $color-border-subtle;
  border-radius: $border-radius-full;
  background: $color-bg-card;
}

.filter {
  flex: 1;
  min-width: 0;
  min-height: $component-input-height;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: $spacing-xs;
  border-radius: $border-radius-full;
  color: $color-text-muted;
  font-size: $typography-font-size-xs;
  font-weight: $typography-font-weight-medium;
  line-height: 1.2;
}

.filter.is-active {
  background: $color-brand-primary-bg;
  color: $color-brand-primary-dark;
  font-weight: $typography-font-weight-semibold;
}

.filter-count {
  // 计数胶囊是局部尺寸，tokens 暂无对应项。
  min-width: 32rpx;
  padding: 0 $spacing-xs;
  border-radius: $border-radius-full;
  background: $color-bg-page;
  font-size: $typography-font-size-xs;
  line-height: 1.5;
  text-align: center;
}

.filter.is-active .filter-count {
  background: $color-brand-primary;
  color: $color-text-on-brand;
}

.task-list,
.skeleton-list {
  display: flex;
  flex-direction: column;
  gap: $spacing-lg;
}

.task-card,
.skeleton-card {
  width: 100%;
  box-sizing: border-box;
  margin: 0;
  padding: $spacing-lg;
  display: flex;
  flex-direction: column;
  gap: $spacing-md;
  border: 1rpx solid $color-border-subtle;
  border-radius: $component-card-radius;
  background: $color-bg-card;
  box-shadow: $shadow-sm;
  text-align: left;
  line-height: 1.5;
}

.task-card::after,
.state-action::after,
.create-btn::after {
  border: none;
}

.task-card:active {
  transform: scale(0.99);
}

.task-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: $spacing-md;
}

.task-title {
  min-width: 0;
  color: $color-text-primary;
  font-size: $typography-font-size-lg;
  font-weight: $typography-font-weight-semibold;
  line-height: 1.35;
  overflow-wrap: anywhere;
}

.status-pill {
  flex: none;
  min-height: calc(#{$component-input-height} / 2);
  padding: 0 $spacing-sm;
  display: inline-flex;
  align-items: center;
  border-radius: $border-radius-full;
  font-size: $typography-font-size-xs;
  font-weight: $typography-font-weight-semibold;
}

.status-pill.is-live {
  background: $color-semantic-success-bg;
  color: $color-semantic-success-strong;
}

.status-pill.is-ended {
  background: $color-bg-page;
  color: $color-text-muted;
}

.task-meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: $spacing-xs;
  color: $color-text-muted;
  font-size: $typography-font-size-sm;
  line-height: 1.5;
}

.meta-dot {
  color: $color-text-hint;
}

.task-desc {
  color: $color-text-body;
  font-size: $typography-font-size-base;
  line-height: 1.6;
  overflow-wrap: anywhere;
}

.task-progress {
  display: flex;
  flex-direction: column;
  gap: $spacing-sm;
}

.progress-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: $spacing-md;
  color: $color-text-muted;
  font-size: $typography-font-size-sm;
  line-height: 1.5;
}

.strong {
  color: $color-text-primary;
  font-weight: $typography-font-weight-semibold;
}

.progress-pct {
  color: $color-text-body;
  font-weight: $typography-font-weight-semibold;
}

.progress-track {
  // 6px 进度条是局部视觉值，tokens 暂无对应项。
  height: 12rpx;
  border-radius: $border-radius-full;
  background: $color-brand-primary-bg;
  overflow: hidden;
}

.progress-fill {
  height: 100%;
  border-radius: $border-radius-full;
  background: $color-brand-primary;
}

.progress-fill.is-ended {
  background: $color-text-muted;
}

.transfer-note {
  color: $color-text-hint;
  font-size: $typography-font-size-xs;
  line-height: 1.5;
}

.task-foot {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: $spacing-sm $spacing-md;
  padding-top: $spacing-md;
  border-top: 1rpx dashed $color-border-subtle;
}

.pending-badge {
  // 徽标最小高度为局部排版值。
  min-height: 48rpx;
  padding: 0 $spacing-sm;
  display: inline-flex;
  align-items: center;
  border-radius: $border-radius-full;
  background: $color-semantic-warning-bg;
  color: $color-semantic-warning-strong;
  font-size: $typography-font-size-xs;
  font-weight: $typography-font-weight-semibold;
}

.pending-badge.is-zero {
  background: $color-bg-page;
  color: $color-text-muted;
}

.foot-copy {
  color: $color-text-muted;
  font-size: $typography-font-size-xs;
  line-height: 1.5;
}

.task-link {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  gap: $spacing-xs;
  color: $color-brand-primary-dark;
  font-size: $typography-font-size-sm;
  font-weight: $typography-font-weight-semibold;
}

.chev {
  font-size: $typography-font-size-lg;
  line-height: 1;
}

.state-panel,
.filter-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: $spacing-md;
  padding: $spacing-xl $spacing-lg;
  border-radius: $component-card-radius;
  background: $color-bg-card;
  box-shadow: $shadow-sm;
  text-align: center;
}

.state-title {
  color: $color-text-primary;
  font-size: $typography-font-size-xl;
  font-weight: $typography-font-weight-semibold;
}

.state-desc,
.filter-empty {
  color: $color-text-muted;
  font-size: $typography-font-size-base;
  line-height: 1.6;
}

.state-action {
  width: 100%;
  min-height: $component-input-height;
  padding: 0 $spacing-xl;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: $border-radius-full;
  background: $gradient-brand;
  color: $color-text-primary;
  font-size: $typography-font-size-md;
  font-weight: $typography-font-weight-semibold;
}

.text-link {
  min-height: $component-input-height;
  display: flex;
  align-items: center;
  color: $color-brand-primary-dark;
  font-size: $typography-font-size-sm;
  font-weight: $typography-font-weight-semibold;
}

.error-strip {
  padding: $spacing-md $spacing-lg;
  border-radius: $border-radius-lg;
  background: $color-semantic-danger-bg;
  color: $color-semantic-danger-strong;
  font-size: $typography-font-size-sm;
  line-height: 1.5;
}

.sk {
  display: block;
  height: $spacing-lg;
  border-radius: $border-radius-full;
  background: $color-border-subtle;
  animation: sk-pulse 1.3s $animation-easing-default infinite;
}

.sk-title {
  width: 52%;
  height: $spacing-xl;
}

.sk-meta {
  width: 72%;
}

.sk-short {
  width: 62%;
}

@keyframes sk-pulse {
  0%, 100% { opacity: 0.55; }
  50% { opacity: 1; }
}
</style>
