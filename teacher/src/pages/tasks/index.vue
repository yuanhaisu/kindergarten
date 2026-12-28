<script setup>
import { computed, ref } from "vue"
import { onLoad, onShow, onUnload } from "@dcloudio/uni-app"
import { fetchTeacherTasks } from "@/api/teacher-tasks"
import { fetchTeacherClassInfo, fetchTeacherClassList } from "@/api/teacher-class"
import { formatDateLabel, shanghaiTodayKey } from "@/utils/time"
import { freqLabel } from "@/utils/tasks"
import { isRecordTask, isTaskAccessDenied, isTaskActive, reportTaskRequestFailure } from "@/utils/task-record.mjs"
import { teacherSession } from "@/utils/dedicatedSession.mjs"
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
const loadedFilter = ref("")
const today = ref(shanghaiTodayKey())
const classInfo = ref({})
const classList = ref([])
const sessionExpired = ref(false)
let loadSeq = 0
let classSeq = 0
let refreshClass = false

// 栈内详情或编辑页已获知撤权，返回列表时须重新读取统计和任务，不能闪回上次结果。
function clearList() {
  loadSeq++
  classSeq++
  classInfo.value = {}
  classList.value = []
  refreshClass = true
  taskList.value = []
  stats.value = {}
  hasLoaded.value = false
  loading.value = false
  loadError.value = ""
}
if (teacherSession) onUnload(teacherSession.onTaskInvalidated(id => {
  if (!id) sessionExpired.value = true
  clearList()
}))

const counts = computed(() => ({
  all: validCount(stats.value?.all),
  active: validCount(stats.value?.active),
  pending: validCount(stats.value?.pending),
  todo: validCount(stats.value?.todo),
  ended: validCount(stats.value?.ended)
}))
const summaryPending = computed(() => validCount(stats.value?.pending_responses))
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
  if (loadedFilter.value !== filter.value) return loading.value ? "loading" : "error"
  if (isAllEmpty.value) return "empty"
  return "normal"
})
const showSummary = computed(() => hasLoaded.value && !hardError.value && !isAllEmpty.value)
// 微信的条件分支消失时不清除旧字段。撤权时显式提交空数组，覆盖统计与任务卡。
const summaryViews = computed(() => showSummary.value ? [{ counts: counts.value, pending: summaryPending.value }] : [])
const listViews = computed(() => viewState.value === "normal" ? [taskList.value] : [])
const className = computed(() => classInfo.value?.name || "本班")
const currentClass = computed(() => classList.value.find((item) =>
  Number(item.class_id) === Number(classInfo.value?.id || 0) ||
  String(item.class_name || "") === className.value
) || null)
const parentCount = computed(() => validCount(currentClass.value?.parent_count))
const classSubtitle = computed(() => parentCount.value === null
  ? className.value
  : `${className.value} · ${parentCount.value} 位家长`)

async function loadClassInfo() {
  if (sessionExpired.value) return
  refreshClass = false
  const seq = ++classSeq
  const infoRequest = fetchTeacherClassInfo({ silent: true })
    .then((res) => {
      if (seq === classSeq) classInfo.value = res.data || {}
    })
    .catch((e) => {
      console.warn("[tasks-index] load class failed:", e?.message || e)
    })
  const listRequest = fetchTeacherClassList({ silent: true })
    .then((res) => {
      if (seq !== classSeq) return
      const data = res.data || res
      classList.value = Array.isArray(data) ? data : (Array.isArray(data?.list) ? data.list : [])
    })
    .catch((e) => {
      console.warn("[tasks-index] load class list failed:", e?.message || e)
    })
  await Promise.all([infoRequest, listRequest])
}

async function loadTasks() {
  if (sessionExpired.value) return
  const seq = ++loadSeq
  const requestedFilter = filter.value
  loading.value = true
  try {
    const res = await fetchTeacherTasks(
      { page: 1, page_size: 100, filter: requestedFilter, record_only: true },
      { silent: true }
    )
    if (seq !== loadSeq) return
    const list = Array.isArray(res.data?.list) ? res.data.list : []
    taskList.value = list.filter(isRecordTask)
    loadedFilter.value = requestedFilter
    stats.value = res.data?.stats || {}
    today.value = res.data?.business_date || shanghaiTodayKey()
    hasLoaded.value = true
    loadError.value = ""
    if (refreshClass) void loadClassInfo()
    return true
  } catch (e) {
    if (seq !== loadSeq) return
    if (teacherSession && isTaskAccessDenied(e)) clearList()
    else reportTaskRequestFailure("list", e)
    loadError.value = "任务加载失败"
  } finally {
    if (seq === loadSeq) loading.value = false
  }
}

async function handleRetry() {
  if (loading.value) return
  if (await loadTasks()) uni.showToast({ title: "已重新加载", icon: "none" })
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

function validCount(value) {
  if (value === null || value === undefined || value === "") return null
  const count = Number(value)
  return Number.isFinite(count) && count >= 0 ? count : null
}

function responseMetrics(task) {
  const pending = validCount(task?.pending_responses)
  const missing = validCount(task?.unsubmitted_count)
  const only = validCount(task?.unsubmitted_only)
  const unbound = validCount(task?.unbound_count)
  if (pending === null || missing === null || only === null || unbound === null) return null
  if (only + unbound !== missing) return null
  return { pending, missing, only, unbound }
}

function statusText(task) {
  if (isTaskActive(task, today.value)) return "进行中"
  const participants = validCount(task?.participant_count)
  const metrics = responseMetrics(task)
  if (participants === null || !metrics) return "暂不可用"
  if (participants > 0 && metrics.pending === 0) return "已完成"
  return "已结束"
}

function participantCount(task) {
  const current = validCount(task?.current_participant_count)
  if (current !== null) return current
  const historical = validCount(task?.participant_count)
  return historical !== null && validCount(task?.transferred_count) === 0 ? historical : null
}

function participantDisplay(task) {
  const count = participantCount(task)
  return count === null ? "—" : count
}

function participantPercent(task) {
  const count = participantCount(task)
  const total = validCount(task?.student_count)
  if (count === null || total === null || total <= 0) return null
  return Math.min(100, Math.round((count / total) * 100))
}

function responseStateText(task) {
  const active = isTaskActive(task, today.value)
  const participants = validCount(task?.participant_count)
  const metrics = responseMetrics(task)
  if (participants === null || !metrics) return "暂不可用"
  const period = validCount(task?.pending_period)
  if (metrics.pending > 0) {
    return period !== null && period > 0 && period < metrics.pending
      ? `待回应 ${metrics.pending} · 本周期 ${period}`
      : `待回应 ${metrics.pending}`
  }
  if (!active && participants === 0) return "无人参与"
  if (!active && participants > 0) {
    return metrics.only > 0 ? `已完成 · 未提交 ${metrics.only}` : "已完成"
  }
  if (metrics.only > 0) return `未提交 ${metrics.only}`
  return active ? "已收齐" : "已结束"
}

function unsubmittedLabel(task) {
  const metrics = responseMetrics(task)
  if (!metrics) return "统计暂不可用"
  if (metrics.missing === 0) return ""
  if (metrics.only === 0) return `未绑定 ${metrics.unbound}`
  return metrics.unbound > 0
    ? `未提交 ${metrics.only} · 未绑定 ${metrics.unbound}`
    : `未提交 ${metrics.only}`
}

function missingLabel(task) {
  const metrics = responseMetrics(task)
  if (!metrics) return "统计暂不可用"
  if (metrics.missing === 0) return ""
  return unsubmittedLabel(task)
}

function transferLabel(task) {
  const count = validCount(task?.transferred_count)
  return count !== null && count > 0 ? `另 ${count} 位已转班` : ""
}

function goDetail(id) {
  if (sessionExpired.value) return
  uni.navigateTo({ url: `/pages/tasks/detail?from=09&id=${id}` })
}

function goCreate() {
  if (sessionExpired.value) return
  uni.navigateTo({ url: "/pages/tasks/create?from=09" })
}

onLoad(loadClassInfo)
onShow(loadTasks)
</script>

<template>
  <PageShell background="var(--color-identity-canvas-light)">
    <view class="page">
      <view class="page-head">
        <view class="head-copy">
          <text class="page-title">{{ classSubtitle }}</text>
        </view>
        <button v-if="!sessionExpired" class="create-btn" aria-label="新建任务" @click="goCreate">
          <image class="plus" src="/static/icons/dna/task-add.svg" mode="aspectFit" aria-hidden="true" />
        </button>
      </view>

      <template v-for="(summary, summaryIndex) in summaryViews" :key="summaryIndex">
        <view class="summary">
          <text>共 {{ summary.counts.all ?? "暂不可用" }} 个任务</text>
          <text class="summary-dot">·</text>
          <text class="summary-pending">{{ summary.pending ?? "暂不可用" }} 条待回应</text>
        </view>

        <view class="filters">
          <view
            v-for="item in FILTERS"
            :key="item.key"
            class="filter"
            :class="{ 'is-active': filter === item.key }"
            @click="selectFilter(item.key)"
          >
            <text class="filter-label">{{ item.label }}</text>
            <text class="filter-count">{{ summary.counts[item.key] ?? "暂不可用" }}</text>
          </view>
        </view>
      </template>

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

      <view v-for="(items, listIndex) in listViews" :key="listIndex" class="task-list">
        <view v-if="loadError" class="error-strip" @click="handleRetry">
          {{ loadError }} · 显示上次结果，点击重试
        </view>
        <button
          v-for="task in items"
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
              <text>已参与 <text class="strong">{{ participantDisplay(task) }}</text>/{{ validCount(task.student_count) ?? "—" }}</text>
              <text class="progress-pending" :class="{ 'is-zero': responseStateText(task) !== '暂不可用' && !Number(task.pending_responses) }">{{ responseStateText(task) }}</text>
            </view>
            <view v-if="participantPercent(task) !== null" class="progress-track">
              <view
                class="progress-fill"
                :class="{ 'is-ended': !isTaskActive(task, today) }"
                :style="{ width: participantPercent(task) + '%' }"
              />
            </view>
            <text v-if="transferLabel(task)" class="transfer-note">
              {{ transferLabel(task) }}
            </text>
          </view>
          <view class="task-foot">
            <text v-if="missingLabel(task)" class="foot-copy">{{ missingLabel(task) }}</text>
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
  gap: $spacing-md;
  padding-bottom: $spacing-2xl;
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

.page-title {
  color: $color-identity-dna-pine;
  font-family: $typography-font-family-serif;
  font-size: calc($typography-font-size-h1 / 2rpx * 1px);
  font-weight: $typography-font-weight-normal;
  line-height: 1.25;
}

.create-btn {
  font-size: calc($typography-font-size-2xl / 2rpx * 1px);
  flex: none;
  width: $component-input-height;
  height: $component-input-height;
  padding: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  background: $color-identity-dna-pine;
  color: $color-identity-dna-bone;
  box-shadow: none;
}

.plus {
  display: block;
  width: 42rpx;
  height: 42rpx;
}

.summary {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: $spacing-xs;
  color: $color-identity-dna-ink-mid;
  font-size: $typography-font-size-base;
  line-height: 1.5;
}

.summary-dot {
  color: $color-identity-dna-ink-bone;
}

.summary-pending {
  color: $color-identity-dna-terracotta-text;
  font-weight: $typography-font-weight-semibold;
}

.filters {
  display: grid;
  grid-template-columns: repeat(6, minmax(0, 1fr));
  gap: $spacing-sm $spacing-xs;
}

.filter {
  background: $color-identity-dna-card;
  border: 1rpx solid $color-identity-dna-hair;
  grid-column: span 2;
  min-width: 0;
  min-height: $component-input-height;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: $spacing-xs;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  color: $color-identity-dna-ink-mid;
  font-size: $typography-font-size-xs;
  font-weight: $typography-font-weight-medium;
  line-height: 1.2;
}

.filter:nth-child(4) {
  grid-column: 2 / span 2;
}

.filter:nth-child(5) {
  grid-column: 4 / span 2;
}

.filter.is-active {
  background: $color-identity-dna-sage-soft;
  color: $color-identity-dna-pine;
  font-weight: $typography-font-weight-semibold;
}

.filter-count {
  // 计数胶囊是局部尺寸，tokens 暂无对应项。
  min-width: 32rpx;
  padding: 0 $spacing-xs;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  background: $color-identity-dna-bone-cool;
  font-size: $typography-font-size-xs;
  line-height: 1.5;
  text-align: center;
}

.filter.is-active .filter-count {
  background: $color-identity-dna-sage-deep;
  color: $color-identity-dna-card;
}

.task-list,
.skeleton-list {
  display: flex;
  flex-direction: column;
  gap: $spacing-md;
}

.task-card,
.skeleton-card {
  font-size: calc($typography-font-size-2xl / 2rpx * 1px);
  width: 100%;
  box-sizing: border-box;
  margin: 0;
  padding: $spacing-sm $component-page-padding-x;
  display: flex;
  flex-direction: column;
  gap: $spacing-sm;
  border: 1rpx solid $color-identity-dna-hair-soft;
  border-radius: $border-radius-dna-card;
  background: $color-identity-dna-card;
  box-shadow: none;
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
  color: $color-identity-dna-pine;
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
  border-radius: calc($border-radius-full / 2rpx * 1px);
  font-size: $typography-font-size-xs;
  font-weight: $typography-font-weight-semibold;
}

.status-pill.is-live {
  background: $color-identity-dna-sage-soft;
  color: $color-identity-dna-pine;
}

.status-pill.is-ended {
  background: $color-identity-dna-bone-cool;
  color: $color-identity-dna-ink-mid;
}

.task-meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: $spacing-xs;
  color: $color-identity-dna-ink-mid;
  font-size: $typography-font-size-sm;
  line-height: 1.5;
}

.meta-dot {
  color: $color-identity-dna-ink-bone;
}

.task-desc {
  overflow: hidden;
  color: $color-identity-dna-pine-soft;
  font-size: $typography-font-size-base;
  line-height: 1.45;
  text-overflow: ellipsis;
  white-space: nowrap;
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
  color: $color-identity-dna-ink-mid;
  font-size: $typography-font-size-sm;
  line-height: 1.5;
}

.strong {
  color: $color-identity-dna-pine;
  font-weight: $typography-font-weight-semibold;
}

.progress-pending {
  flex: none;
  color: $color-identity-dna-ink-mid;
  font-weight: $typography-font-weight-medium;
}

.progress-pending.is-zero {
  color: $color-identity-dna-ink-bone;
}

.progress-track {
  // 6px 进度条是局部视觉值，tokens 暂无对应项。
  height: 12rpx;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  background: $color-identity-dna-hair-soft;
  overflow: hidden;
}

.progress-fill {
  height: 100%;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  background: $color-identity-dna-sage-deep;
}

.progress-fill.is-ended {
  background: $color-identity-dna-ink-mid;
}

.transfer-note {
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-xs;
  line-height: 1.5;
}

.task-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: $spacing-sm;
  padding-top: $spacing-sm;
  border-top: 1rpx solid $color-identity-dna-hair-soft;
}

.foot-copy {
  min-width: 0;
  overflow: hidden;
  color: $color-identity-dna-ink-mid;
  font-size: $typography-font-size-xs;
  line-height: 1.4;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.task-link {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: $spacing-xs;
  color: $color-identity-dna-sage-deep;
  font-size: $typography-font-size-xs;
  font-weight: $typography-font-weight-medium;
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
  border: 1rpx solid $color-identity-dna-hair-soft;
  border-radius: $border-radius-dna-card;
  background: $color-identity-dna-card;
  text-align: center;
}

.state-title {
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-xl;
  font-weight: $typography-font-weight-semibold;
}

.state-desc,
.filter-empty {
  color: $color-identity-dna-ink-mid;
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
  border-radius: calc($border-radius-full / 2rpx * 1px);
  background: $color-identity-dna-pine;
  color: $color-identity-dna-bone;
  font-size: $typography-font-size-md;
  font-weight: $typography-font-weight-semibold;
}

.text-link {
  min-height: $component-input-height;
  display: flex;
  align-items: center;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-sm;
  font-weight: $typography-font-weight-semibold;
}

.error-strip {
  padding: $spacing-md $spacing-lg;
  border-radius: $border-radius-lg;
  background: $color-identity-dna-danger-soft;
  color: $color-identity-dna-danger;
  font-size: $typography-font-size-sm;
  line-height: 1.5;
}

.sk {
  display: block;
  height: $spacing-lg;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  background: $color-identity-dna-hair;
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
