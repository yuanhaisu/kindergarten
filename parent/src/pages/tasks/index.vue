<script setup>
import { computed, ref } from "vue"
import { onLoad, onShow, onPullDownRefresh, onReachBottom } from "@dcloudio/uni-app"
import { ensureLogin } from "@/utils/login"
import { fetchParentHomeOverview } from "@/api/parent-home"
import { fetchTasks, withStudentScope } from "@/api/parent-task"
import { getCurrentStudentId } from "@/utils/currentStudent"
import { formatClock, formatDateLabel, shiftDateKey } from "@/utils/time"
import { frequencyLabel } from "@/utils/tasks"
import { businessDateFromTask, childLabelFromOverview, isRecordTask, submissionTimestamp, taskListDisplayState, taskStatus } from "@/utils/taskRecord.mjs"
import PageShell from "@/components/PageShell.vue"

const ICON = {
  task: "",
  chat: "",
  clock: "",
  refresh: "",
  alert: "",
  chevron: ""
}

const PAGE_SIZE = 50
const tasks = ref([])
const studentId = ref(getCurrentStudentId())
const childLabel = ref("当前孩子")
const businessDate = ref("")
const loading = ref(false)
const retrying = ref(false)
const hasLoaded = ref(false)
const loadError = ref("")
const loadMoreError = ref("")
const page = ref(1)
const hasMore = ref(false)
const unbound = ref(false)
let loadSeq = 0

const recordTasks = computed(() => tasks.value.filter(isRecordTask))
const activeTasks = computed(() => recordTasks.value.filter((item) => Number(item.status) !== 0))
const endedTasks = computed(() => recordTasks.value.filter((item) => Number(item.status) === 0))
const viewState = computed(() => taskListDisplayState({
  loading: loading.value && recordTasks.value.length === 0,
  retrying: retrying.value,
  hasLoaded: hasLoaded.value,
  loadError: loadError.value,
  taskCount: recordTasks.value.length
}))

function submissionDateLabel(date) {
  const key = String(date || "").slice(0, 10)
  if (!key) return ""
  if (!businessDate.value) return formatDateLabel(key)
  if (key === businessDate.value) return "今天"
  if (key === shiftDateKey(businessDate.value, -1)) return "昨天"
  return formatDateLabel(key)
}

const viewTasks = computed(() => recordTasks.value.map((item) => {
  const checkin = item.current_checkin
  const due = formatDateLabel(item.end_date)
  const submittedAt = checkin
    ? [submissionDateLabel(checkin.date), formatClock(submissionTimestamp(checkin))].filter(Boolean).join(" ")
    : ""
  return {
    id: item.id,
    title: item.title,
    ended: Number(item.status) === 0,
    status: taskStatus(item, businessDate.value),
    frequency: frequencyLabel(item.frequency),
    due: due ? `截止 ${due}` : "",
    submittedAt,
    modified: Number(checkin?.version) > 1,
    withdrawn: Boolean(checkin?.withdrawn),
    teacher: item.creator?.nickname || "任务老师",
    unreadResponse: Boolean(item.has_unread_response),
    unreadSupplement: Boolean(item.has_unread_supplement)
  }
}))

const activeRows = computed(() => viewTasks.value.filter((item) => !item.ended))
const endedRows = computed(() => viewTasks.value.filter((item) => item.ended))
const taskSections = computed(() => [
  { key: "active", title: "进行中", rows: activeRows.value },
  { key: "ended", title: "已结束", rows: endedRows.value }
].filter((group) => group.rows.length > 0))

function taskUrl(id) {
  const sid = studentId.value
  return `/pages/tasks/detail?id=${id}${sid ? `&student_id=${sid}` : ""}`
}

function goDetail(id) {
  uni.navigateTo({ url: taskUrl(id) })
}

function goBind() {
  uni.navigateTo({ url: "/pages/auth/bind" })
}

function hasNextPage(data, requestedPage, listLength) {
  const rawTotal = data?.total
  const total = Number(rawTotal)
  if (rawTotal !== undefined && rawTotal !== null && rawTotal !== "" && Number.isFinite(total)) {
    return requestedPage * PAGE_SIZE < total
  }
  return listLength === PAGE_SIZE
}

async function loadData(options = {}) {
  const keepView = Boolean(options.keepView)
  const seq = ++loadSeq
  const requestedSid = getCurrentStudentId()
  if (requestedSid && Number(requestedSid) !== Number(studentId.value)) {
    studentId.value = requestedSid
    tasks.value = []
    childLabel.value = "当前孩子"
    businessDate.value = ""
    page.value = 1
    hasMore.value = false
  }
  if (!keepView) loading.value = true
  loadError.value = ""
  loadMoreError.value = ""
  try {
    await ensureLogin()
    const scoped = await withStudentScope(async (sid) => {
      const [list, overview] = await Promise.all([
        fetchTasks({ student_id: sid, page: 1, page_size: PAGE_SIZE, scope: "all", record_only: true }),
        fetchParentHomeOverview(sid).catch((err) => {
          console.warn("[tasks-index] 获取当前孩子失败:", err?.message || err)
          return null
        })
      ])
      return { list, overview }
    })
    if (seq !== loadSeq) return
    if (!scoped) {
      tasks.value = []
      page.value = 1
      hasMore.value = false
      unbound.value = true
      loadError.value = "未绑定孩子信息"
      return
    }
    unbound.value = false
    studentId.value = scoped.sid
    const list = scoped.result.list?.data?.list || []
    tasks.value = list
    page.value = 1
    hasMore.value = hasNextPage(scoped.result.list?.data, 1, list.length)
    const overview = scoped.result.overview?.data
    childLabel.value = childLabelFromOverview(overview, scoped.sid)
    businessDate.value = businessDateFromTask(overview, scoped.result.list?.data)
    hasLoaded.value = true
  } catch (err) {
    if (seq !== loadSeq) return
    console.warn("[tasks-index] 加载失败:", err?.message || err)
    loadError.value = "任务加载失败"
    if (!keepView) {
      tasks.value = []
      page.value = 1
      hasMore.value = false
      unbound.value = false
    }
  } finally {
    if (seq === loadSeq) {
      loading.value = false
      uni.stopPullDownRefresh()
    }
  }
}

async function loadMore() {
  if (!hasLoaded.value || loading.value || retrying.value || loadError.value || !hasMore.value) return
  const seq = ++loadSeq
  const next = page.value + 1
  loading.value = true
  loadMoreError.value = ""
  try {
    await ensureLogin()
    const scoped = await withStudentScope(async (sid) => {
      const list = await fetchTasks({
        student_id: sid,
        page: next,
        page_size: PAGE_SIZE,
        scope: "all",
        record_only: true
      })
      return { list }
    })
    if (seq !== loadSeq) return
    if (!scoped) {
      tasks.value = []
      page.value = 1
      hasMore.value = false
      unbound.value = true
      loadError.value = "未绑定孩子信息"
      return
    }
    // 孩子在中途被切换时不能把两个孩子的页拼在一起，回到第一页重新取。
    if (Number(scoped.sid) !== Number(studentId.value)) {
      await loadData({ keepView: true })
      return
    }
    const data = scoped.result.list?.data
    const pageBusinessDate = businessDateFromTask(null, data)
    // 跨午夜后旧页与新页的任务状态来自不同业务日期，重取第一页保持单一快照。
    if (pageBusinessDate && pageBusinessDate !== businessDate.value) {
      await loadData({ keepView: true })
      return
    }
    const list = Array.isArray(data?.list) ? data.list : []
    const seen = new Set(tasks.value.map((item) => item.id))
    tasks.value = tasks.value.concat(list.filter((item) => !seen.has(item.id)))
    page.value = next
    hasMore.value = list.length > 0 && hasNextPage(data, next, list.length)
  } catch (err) {
    if (seq !== loadSeq) return
    console.warn("[tasks-index] 加载更多失败:", err?.message || err)
    loadMoreError.value = "加载更多失败"
  } finally {
    if (seq === loadSeq) {
      loading.value = false
    }
  }
}

async function handleRetry() {
  if (retrying.value || loading.value) return
  retrying.value = true
  await loadData({ keepView: true })
  retrying.value = false
  uni.showToast({ title: loadError.value ? "仍无法加载，请稍后重试" : "已重新加载", icon: "none" })
}

function handleRefresh() {
  if (loading.value || retrying.value) {
    uni.stopPullDownRefresh()
    return
  }
  loadData({ keepView: true })
}

onLoad(() => loadData())
onShow(() => {
  if (hasLoaded.value && !loading.value && !retrying.value) loadData({ keepView: true })
})
onPullDownRefresh(handleRefresh)
onReachBottom(loadMore)
</script>

<template>
  <PageShell bottom-space="48rpx" max-width="430px">
    <view class="page-head">
      <view class="title-row">
        <text class="page-title">亲子任务</text>
        <text class="child-label">{{ childLabel }}</text>
      </view>
      <text class="page-sub">记录型任务 · 提交后等老师看到</text>
    </view>

    <view v-if="viewState.showLoading" class="skeleton-list">
      <view v-for="item in 3" :key="item" class="skeleton-card">
        <view class="sk sk-title" />
        <view class="sk sk-line" />
        <view class="sk sk-short" />
      </view>
    </view>

    <view v-else-if="viewState.showFullError" class="state-card">
      <view class="state-orb">
        <text class="state-glyph">{{ ICON.alert }}</text>
      </view>
      <text class="state-title">{{ unbound ? "未绑定孩子信息" : "任务加载失败" }}</text>
      <text class="state-desc">{{ unbound ? "绑定孩子后即可查看和提交任务。" : "网络开了小差，请稍后再试。" }}</text>
      <button v-if="unbound" class="state-button" @click="goBind">绑定孩子</button>
      <button v-else class="state-button" :class="{ 'is-busy': retrying }" @click="handleRetry">
        {{ retrying ? "重试中…" : "重新加载" }}
      </button>
    </view>

    <view v-else>
      <view v-if="viewState.showInlineError" class="inline-error" @click="handleRetry">
        <text class="inline-error-glyph">{{ ICON.refresh }}</text>
        <text class="inline-error-text">{{ retrying ? "正在重试…" : "加载失败，点击重试" }}</text>
      </view>

      <view v-if="viewState.showEmpty" class="state-card">
        <view class="state-orb">
          <text class="state-glyph">{{ ICON.task }}</text>
        </view>
        <text class="state-title">还没有亲子任务</text>
        <text class="state-desc">老师发布后，会出现在这里。</text>
      </view>

      <template v-else>
        <view
          v-for="group in taskSections"
          :key="group.key"
          class="task-section"
        >
        <view class="section-head">
          <text class="section-title">{{ group.title }}</text>
          <text class="section-count">{{ group.rows.length }} 项</text>
        </view>
        <view class="task-card">
          <view
            v-for="task in group.rows"
            :key="task.id"
            class="task-row"
            :class="{ 'is-ended': task.ended }"
            @click="goDetail(task.id)"
          >
            <view class="task-icon">
              <text class="task-icon-glyph">{{ task.ended ? ICON.clock : ICON.task }}</text>
            </view>
            <view class="task-body">
              <view class="task-title-line">
                <text class="task-title">{{ task.title }}</text>
                <text class="task-status" :class="'status--' + task.status.tone">{{ task.status.label }}</text>
              </view>
              <view class="task-meta-line">
                <text class="task-meta">{{ task.frequency }}</text>
                <text v-if="task.due" class="task-meta">{{ task.due }}</text>
                <text v-if="task.submittedAt" class="task-meta">{{ task.submittedAt }} 已提交</text>
              </view>
              <view v-if="task.modified || task.withdrawn" class="task-marks">
                <text v-if="task.modified" class="task-mark">已修改</text>
                <text v-if="task.withdrawn" class="task-mark task-mark--muted">已撤回</text>
              </view>
              <view class="task-foot">
                <text class="task-teacher">{{ task.teacher }}</text>
                <view v-if="task.unreadResponse || task.unreadSupplement" class="unread-list">
                  <text v-if="task.unreadResponse" class="unread-item">1 条新回应</text>
                  <text v-if="task.unreadSupplement" class="unread-item">补充 1 条未读</text>
                </view>
              </view>
            </view>
            <text class="task-chevron">{{ ICON.chevron }}</text>
          </view>
        </view>
      </view>
      </template>

      <view v-if="hasLoaded && recordTasks.length > 0" class="list-status">
        <text v-if="loading" class="list-status-text">加载中…</text>
        <view v-else-if="loadMoreError" class="list-status-action" @click="loadMore">
          <text class="list-status-action-text">加载更多失败，点击重试</text>
        </view>
        <text v-else-if="hasMore && !loadError" class="list-status-action-text" @click="loadMore">加载更多</text>
        <text v-else-if="!loadError" class="list-status-text">没有更多了</text>
      </view>
    </view>
  </PageShell>
</template>

<style scoped lang="scss">
.page-head {
  margin-bottom: $spacing-xl;
}

.title-row {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: $spacing-sm $spacing-md;
}

.page-title {
  color: $color-text-primary;
  font-size: $typography-font-size-2xl;
  font-weight: $typography-font-weight-semibold;
  line-height: 1.35;
}

.child-label {
  min-width: 0;
  color: $color-text-muted;
  font-size: $typography-font-size-sm;
  line-height: 1.5;
  overflow-wrap: break-word;
}

.page-sub {
  display: block;
  margin-top: $spacing-sm;
  color: $color-text-body;
  font-size: $typography-font-size-base;
  line-height: 1.6;
}

.task-section + .task-section {
  margin-top: $spacing-2xl;
}

.section-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: $spacing-md;
  margin-bottom: $spacing-md;
}

.section-title {
  color: $color-text-primary;
  font-size: $typography-font-size-md;
  font-weight: $typography-font-weight-semibold;
  line-height: 1.4;
}

.section-count {
  flex: none;
  color: $color-text-muted;
  font-size: $typography-font-size-xs;
  line-height: 1.5;
}

.task-card {
  overflow: hidden;
  border-radius: $component-card-radius;
  background: $color-bg-card;
  box-shadow: $shadow-sm;
}

.task-row {
  display: flex;
  align-items: flex-start;
  gap: $spacing-md;
  width: 100%;
  padding: $spacing-lg;
  background: $color-bg-card;

  &:active {
    background: $color-bg-page;
  }
}

.task-row + .task-row {
  border-top: 1rpx solid $color-border-subtle;
}

.task-row.is-ended {
  background: $color-bg-page;
}

.task-icon {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 72rpx;
  height: 72rpx;
  border-radius: $border-radius-xl;
  background: $color-brand-primary-bg;
}

.task-row.is-ended .task-icon {
  background: $color-border-subtle;
}

.task-icon-glyph {
  color: $color-brand-primary-dark;
  font-family: remixicon;
  font-size: $typography-font-size-xl;
  line-height: 1;
}

.task-row.is-ended .task-icon-glyph {
  color: $color-text-muted;
}

.task-body {
  flex: 1;
  min-width: 0;
}

.task-title-line {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  gap: $spacing-sm;
  min-width: 0;
}

.task-title {
  min-width: 0;
  color: $color-text-primary;
  font-size: $typography-font-size-md;
  font-weight: $typography-font-weight-semibold;
  line-height: 1.45;
  overflow-wrap: break-word;
}

.task-status {
  display: inline-flex;
  align-items: center;
  flex: none;
  min-height: 40rpx;
  padding: 0 $component-badge-padding-x;
  border-radius: $component-badge-radius;
  font-size: $typography-font-size-xs;
  font-weight: $typography-font-weight-medium;
  line-height: 1.3;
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

.task-meta-line {
  display: flex;
  flex-wrap: wrap;
  gap: $spacing-xs $spacing-md;
  margin-top: $spacing-sm;
}

.task-meta {
  min-width: 0;
  color: $color-text-muted;
  font-size: $typography-font-size-xs;
  line-height: 1.5;
  overflow-wrap: break-word;
}

.task-marks {
  display: flex;
  flex-wrap: wrap;
  gap: $spacing-sm;
  margin-top: $spacing-sm;
}

.task-mark {
  color: $color-brand-primary-dark;
  font-size: $typography-font-size-xs;
  font-weight: $typography-font-weight-medium;
  line-height: 1.5;
}

.task-mark--muted {
  color: $color-text-muted;
}

.task-foot {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: $spacing-sm $spacing-md;
  margin-top: $spacing-md;
}

.task-teacher {
  min-width: 0;
  color: $color-text-body;
  font-size: $typography-font-size-xs;
  line-height: 1.5;
  overflow-wrap: break-word;
}

.unread-list {
  display: flex;
  flex-wrap: wrap;
  gap: $spacing-sm;
}

.unread-item {
  color: $color-brand-primary-dark;
  font-size: $typography-font-size-xs;
  font-weight: $typography-font-weight-medium;
  line-height: 1.5;
}

.unread-item::before {
  content: "·";
  margin-right: 6rpx;
}

.task-chevron {
  flex: none;
  align-self: center;
  color: $color-text-hint;
  font-family: remixicon;
  font-size: $typography-font-size-lg;
  line-height: 1;
}

.inline-error {
  display: flex;
  align-items: center;
  gap: $spacing-sm;
  margin-bottom: $spacing-lg;
  padding: $spacing-md $spacing-lg;
  border-radius: $border-radius-lg;
  background: $color-semantic-danger-bg;
}

.inline-error-glyph {
  flex: none;
  color: $color-semantic-danger-strong;
  font-family: remixicon;
  font-size: $typography-font-size-base;
}

.inline-error-text {
  color: $color-semantic-danger-strong;
  font-size: $typography-font-size-sm;
  line-height: 1.5;
}

.list-status {
  display: flex;
  align-items: center;
  justify-content: center;
  padding: $spacing-lg $spacing-md;
}

.list-status-text,
.list-status-action-text {
  color: $color-text-muted;
  font-size: $typography-font-size-sm;
  line-height: 1.5;
  text-align: center;
}

.list-status-action-text:active {
  opacity: 0.7;
}

.state-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  min-height: 52vh;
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
  line-height: 1.6;
  overflow-wrap: break-word;
}

.state-button {
  min-width: 208rpx;
  min-height: 88rpx;
  margin-top: $spacing-xl;
  padding: 0 $spacing-xl;
  border-radius: $border-radius-full;
  background: $gradient-brand;
  color: $color-text-primary;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-semibold;
  line-height: 88rpx;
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

.sk-title { width: 52%; height: 32rpx; }
.sk-line { width: 88%; }
.sk-short { width: 64%; }

@keyframes sk-breathe {
  0%, 100% { opacity: 0.55; }
  50% { opacity: 1; }
}

@media (prefers-reduced-motion: reduce) {
  .sk { animation: none; }
}
</style>
