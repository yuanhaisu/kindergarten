<script setup>
import { computed, ref } from "vue"
import { onLoad, onShow, onHide, onUnload, onPullDownRefresh, onReachBottom } from "@dcloudio/uni-app"
import { ensureLogin } from "@/utils/login"
import { getToken } from "@/utils/auth"
import { fetchParentHomeOverview } from "@/api/parent-home"
import { fetchTasks, taskSelectionKey, withStudentScope } from "@/api/parent-task"
import { getCurrentStudentId } from "@/utils/currentStudent"
import { formatClock, formatDateLabel, shiftDateKey } from "@/utils/time"
import { frequencyLabel } from "@/utils/tasks"
import { businessDateFromTask, childLabelFromOverview, isRecordTask, submissionTimestamp, taskListDisplayState, taskStatus } from "@/utils/taskRecord.mjs"
import DnaPage from "@/dna/DnaPage.vue"
import DnaCard from "@/dna/DnaCard.vue"
import DnaButton from "@/dna/DnaButton.vue"
import DnaStateBlock from "@/dna/DnaStateBlock.vue"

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
let hidden = false
let displayedKey = taskSelectionKey()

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
  const submittedAt = item.submitted_current_period && checkin && !checkin.withdrawn
    ? [submissionDateLabel(checkin.date), formatClock(submissionTimestamp(checkin))].filter(Boolean).join(" ")
    : ""
  const status = taskStatus(item, businessDate.value)
  return {
    id: item.id,
    title: item.title,
    ariaLabel: `${item.title}，${status.label}`,
    ended: Number(item.status) === 0,
    status,
    frequency: frequencyLabel(item.frequency),
    due: due ? `截止 ${due}` : "",
    submittedAt,
    eventLabel: item.submitted_current_period && !checkin?.withdrawn
      ? ({ modified: "已修改", resubmitted: "已重新提交" }[item.current_period_event] || "")
      : "",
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
  if (hidden) return
  if (displayedKey !== taskSelectionKey()) return loadData()
  if (!recordTasks.value.some(task => task.id === id)) return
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

function clearList() {
  tasks.value = []
  childLabel.value = "当前孩子"
  businessDate.value = ""
  page.value = 1
  hasMore.value = false
  unbound.value = false
  hasLoaded.value = false
}

async function loadData(options = {}) {
  if (hidden) return
  const key = taskSelectionKey()
  const loggedIn = Boolean(getToken())
  const keepView = Boolean(options.keepView) && displayedKey === key
  const seq = ++loadSeq
  const active = () => !hidden && seq === loadSeq
  if (displayedKey !== key) {
    studentId.value = getCurrentStudentId()
    clearList()
  }
  loading.value = true
  loadError.value = ""
  loadMoreError.value = ""
  try {
    await ensureLogin()
    if (!active()) return
    if (loggedIn && key !== taskSelectionKey()) throw new Error("任务查看范围已变化")
    const scoped = await withStudentScope(async (sid) => {
      const [list, overview] = await Promise.all([
        fetchTasks({ student_id: sid, page: 1, page_size: PAGE_SIZE, scope: "all", record_only: true }),
        fetchParentHomeOverview(sid).catch((err) => {
          console.warn("[tasks-index] 获取当前孩子失败:", err?.message || err)
          return null
        })
      ])
      return { list, overview }
    }, active)
    if (!active()) return
    if (scoped && scoped.key !== taskSelectionKey()) throw new Error("任务查看范围已变化")
    displayedKey = taskSelectionKey()
    if (!scoped) {
      tasks.value = []
      childLabel.value = "未绑定孩子"
      businessDate.value = ""
      page.value = 1
      hasMore.value = false
      unbound.value = true
      hasLoaded.value = true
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
    if (!keepView || displayedKey !== taskSelectionKey()) clearList()
  } finally {
    if (seq === loadSeq) {
      loading.value = false
      uni.stopPullDownRefresh()
    }
  }
}

async function loadMore() {
  if (hidden || !hasLoaded.value || loading.value || retrying.value || loadError.value || !hasMore.value) return
  if (displayedKey !== taskSelectionKey()) return loadData()
  const seq = ++loadSeq
  const active = () => !hidden && seq === loadSeq
  const next = page.value + 1
  loading.value = true
  loadMoreError.value = ""
  try {
    await ensureLogin()
    if (!active()) return
    if (displayedKey !== taskSelectionKey()) throw new Error("任务查看范围已变化")
    const scoped = await withStudentScope(async (sid) => {
      const list = await fetchTasks({
        student_id: sid,
        page: next,
        page_size: PAGE_SIZE,
        scope: "all",
        record_only: true
      })
      return { list }
    }, active)
    if (!active()) return
    if (displayedKey !== taskSelectionKey()) throw new Error("任务查看范围已变化")
    if (!scoped) {
      tasks.value = []
      childLabel.value = "未绑定孩子"
      businessDate.value = ""
      page.value = 1
      hasMore.value = false
      unbound.value = true
      hasLoaded.value = true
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
    if (displayedKey !== taskSelectionKey()) {
      clearList()
      loadError.value = "任务加载失败"
      return
    }
    console.warn("[tasks-index] 加载更多失败:", err?.message || err)
    loadMoreError.value = "加载更多失败"
  } finally {
    if (seq === loadSeq) {
      loading.value = false
    }
  }
}

async function handleRetry() {
  if (hidden || retrying.value || loading.value) return
  retrying.value = true
  const retry = loadData({ keepView: true })
  const seq = loadSeq
  await retry
  if (seq !== loadSeq) return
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

function leaveList() {
  hidden = true
  loadSeq += 1
  loading.value = false
  retrying.value = false
}

onHide(leaveList)
onUnload(leaveList)
onLoad(() => loadData())
onShow(() => {
  const resume = hidden
  hidden = false
  if (resume || (hasLoaded.value && !loading.value && !retrying.value)) loadData({ keepView: hasLoaded.value })
})
onPullDownRefresh(handleRefresh)
onReachBottom(loadMore)
</script>

<template>
  <DnaPage bottom-space="48rpx" max-width="430px" class="tasks-page">
    <view class="page-head">
      <text class="child-label">{{ childLabel }}</text>
      <text class="page-sub">{{ unbound ? "记录型任务 · 绑定孩子后可提交" : "记录型任务 · 提交后等老师看到" }}</text>
    </view>

    <view v-if="viewState.showLoading" class="skeleton-list" role="status" aria-label="正在加载任务">
      <DnaCard v-for="item in 3" :key="item" custom-class="skeleton-card">
        <view class="sk sk-title" />
        <view class="sk sk-line" />
        <view class="sk sk-short" />
      </DnaCard>
    </view>

    <DnaStateBlock
      v-else-if="viewState.showFullError && !unbound"
      state="error"
      title="任务加载失败"
      description="网络开了小差，请稍后再试。"
      :action-text="retrying ? '重试中…' : '重新加载'"
      action-size="md"
      @action="handleRetry()"
    />

    <DnaCard v-else-if="unbound" custom-class="unbound-card" aria-labelledby="unbound-title">
      <view class="section-head">
        <text id="unbound-title" class="section-title">还未绑定孩子</text>
        <text class="task-status status--todo">未绑定</text>
      </view>
      <text class="unbound-copy">绑定孩子后即可查看本班任务、老师和截止时间，并提交记录。</text>
      <DnaButton class="unbound-button" type="secondary" size="md" :block="false" @click="goBind">绑定孩子</DnaButton>
    </DnaCard>

    <view v-else>
      <view v-if="viewState.showInlineError" class="inline-error" role="status" aria-live="polite" @click="handleRetry">
        <image class="inline-error-icon" src="/static/icons/dna/icon-error.svg" mode="aspectFit" aria-hidden="true" />
        <text class="inline-error-text">{{ retrying ? "正在重试…" : "加载失败，点击重试" }}</text>
      </view>

      <DnaStateBlock
        v-if="viewState.showEmpty"
        state="empty"
        title="还没有亲子任务"
        description="老师发布后，会出现在这里。"
      />

      <template v-else>
        <view v-for="group in taskSections" :key="group.key" class="task-section">
          <view class="section-head">
            <text class="section-title">{{ group.title }}</text>
            <text class="section-count">{{ group.rows.length }} 项</text>
          </view>
          <DnaCard :padded="false" custom-class="task-card">
            <button
              v-for="task in group.rows"
              :key="task.id"
              type="button"
              class="task-row"
              :class="{ 'is-ended': task.ended }"
              :aria-label="task.ariaLabel"
              hover-class="none"
              @click="goDetail(task.id)"
            >
              <view class="task-icon" aria-hidden="true">
                <image
                  class="task-icon-image"
                  :src="task.ended ? '/static/icons/dna/muted/icon-clock.svg' : '/static/icons/dna/icon-sprout.svg'"
                  mode="aspectFit"
                />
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
                <view v-if="task.eventLabel" class="task-marks">
                  <text class="task-mark">{{ task.eventLabel }}</text>
                </view>
                <view class="task-foot">
                  <text class="task-teacher">{{ task.teacher }}</text>
                  <view v-if="task.unreadResponse || task.unreadSupplement" class="unread-list">
                    <text v-if="task.unreadResponse" class="unread-item">1 条新回应</text>
                    <text v-if="task.unreadSupplement" class="unread-item">补充 1 条未读</text>
                  </view>
                </view>
              </view>
              <image class="task-chevron" src="/static/icons/dna/icon-chevron-right.svg" mode="aspectFit" aria-hidden="true" />
            </button>
          </DnaCard>
        </view>
      </template>

      <view v-if="hasLoaded && recordTasks.length > 0" class="list-status">
        <text v-if="loading" class="list-status-text">加载中…</text>
        <view v-else-if="loadMoreError" class="list-status-action" role="button" aria-label="加载更多失败，点击重试" @click="loadMore">
          <text class="list-status-action-text">加载更多失败，点击重试</text>
        </view>
        <view v-else-if="hasMore && !loadError" class="list-status-action" role="button" aria-label="加载更多" @click="loadMore">
          <text class="list-status-action-text">加载更多</text>
        </view>
        <text v-else-if="!loadError" class="list-status-text">没有更多了</text>
      </view>
    </view>
  </DnaPage>
</template>

<style scoped lang="scss">
.page-head {
  margin-bottom: $spacing-xl;
}

.child-label {
  display: block;
  color: $color-identity-dna-pine;
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-h1;
  font-weight: $typography-font-weight-normal;
  line-height: 1.35;
  overflow-wrap: break-word;
}

.page-sub {
  display: block;
  margin-top: $spacing-sm;
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-sm;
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
  color: $color-identity-dna-pine;
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-h2;
  font-weight: $typography-font-weight-normal;
  line-height: 1.4;
}

.section-count {
  flex: none;
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-caption;
  line-height: 1.5;
}

.task-card {
  overflow: hidden;
}

.unbound-card {
  margin-top: $spacing-lg;
}

.unbound-copy {
  display: block;
  margin-top: $spacing-md;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-base;
  line-height: 1.65;
}

.unbound-button {
  margin-top: $spacing-lg;
}

.task-row {
  box-sizing: border-box;
  display: flex;
  align-items: flex-start;
  gap: $spacing-md;
  width: 100%;
  min-height: 176rpx;
  margin: 0;
  padding: $spacing-lg;
  border: 0;
  border-radius: 0;
  background: $color-identity-dna-card;
  color: $color-identity-dna-pine;
  text-align: left;

  &::after {
    border: 0;
  }

  &:active {
    background: $color-identity-dna-card-soft;
  }
}

.task-row + .task-row {
  border-top: 1rpx solid $color-identity-dna-hair-soft;
}

.task-row.is-ended {
  background: $color-identity-dna-card-soft;
}

.task-icon {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 72rpx;
  height: 72rpx;
  border-radius: $border-radius-full;
  background: $color-identity-dna-sage-pale;
}

.task-row.is-ended .task-icon {
  background: $color-identity-dna-bone-cool;
}

.task-icon-image {
  width: 36rpx;
  height: 36rpx;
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
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-semibold;
  line-height: 1.45;
  overflow-wrap: break-word;
}

.task-row.is-ended .task-title {
  color: $color-identity-dna-pine-soft;
}

.task-status {
  display: inline-flex;
  align-items: center;
  flex: none;
  min-height: 40rpx;
  padding: 0 $component-badge-padding-x;
  border-radius: $border-radius-md;
  font-size: $typography-font-size-caption;
  font-weight: $typography-font-weight-medium;
  line-height: 1.3;
}

.status--todo {
  background: $color-identity-dna-orange-soft;
  color: $color-identity-dna-pine;
}

.status--wait {
  background: $color-identity-dna-orange-soft;
  color: $color-identity-dna-pine;
}

.status--reply {
  background: $color-identity-dna-sage-pale;
  color: $color-identity-dna-pine;
}

.status--late {
  background: $color-identity-dna-orange-soft;
  color: $color-identity-dna-orange-text;
}

.status--withdrawn {
  background: $color-identity-dna-bone-cool;
  color: $color-identity-dna-ink-card;
}

.status--ended,
.status--muted {
  background: $color-identity-dna-bone-cool;
  color: $color-identity-dna-ink-card;
}

.task-meta-line {
  display: flex;
  flex-wrap: wrap;
  gap: $spacing-xs $spacing-md;
  margin-top: $spacing-sm;
}

.task-meta {
  min-width: 0;
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-caption;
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
  color: $color-identity-dna-pine-soft;
  font-size: $typography-font-size-caption;
  font-weight: $typography-font-weight-medium;
  line-height: 1.5;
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
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-caption;
  line-height: 1.5;
  overflow-wrap: break-word;
}

.unread-list {
  display: flex;
  flex-wrap: wrap;
  gap: $spacing-sm;
}

.unread-item {
  display: inline-flex;
  align-items: center;
  color: $color-identity-dna-orange-text;
  font-size: $typography-font-size-caption;
  font-weight: $typography-font-weight-medium;
  line-height: 1.5;
}

.unread-item::before {
  content: "";
  width: 10rpx;
  height: 10rpx;
  margin-right: 6rpx;
  border-radius: $border-radius-full;
  background: $color-identity-dna-orange;
}

.task-chevron {
  flex: none;
  align-self: center;
  width: 28rpx;
  height: 28rpx;
}

.inline-error {
  display: flex;
  align-items: center;
  gap: $spacing-sm;
  margin-bottom: $spacing-lg;
  padding: $spacing-md $spacing-lg;
  border: 1rpx solid $color-identity-dna-hair;
  border-radius: $border-radius-lg;
  background: $color-identity-dna-danger-soft;
}

.inline-error-icon {
  flex: none;
  width: 32rpx;
  height: 32rpx;
}

.inline-error-text {
  color: $color-identity-dna-danger;
  font-size: $typography-font-size-sm;
  line-height: 1.5;
}

.list-status {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 88rpx;
  padding: $spacing-lg $spacing-md;
}

.list-status-action {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  min-height: 88rpx;
}

.list-status-action:active {
  opacity: 0.7;
}

.list-status-text,
.list-status-action-text {
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-sm;
  line-height: 1.5;
  text-align: center;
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
}

.sk {
  display: block;
  height: 24rpx;
  border-radius: $border-radius-full;
  background: $color-identity-dna-skeleton;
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
