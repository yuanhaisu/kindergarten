<script setup>
/**
 * 班级日历 · 家长端 DNA B
 *
 * 月历回答「哪几天有事」，当日清单回答「这天要做什么」。事件只展示服务端
 * 真实字段；只有存在 notice_id 才提供通知深链，否则不编造可点入口。
 */
import { computed, nextTick, ref } from "vue"
import { onLoad, onShow, onUnload } from "@dcloudio/uni-app"
import { ensureLogin } from "@/utils/login"
import { fetchClassCalendar } from "@/api/parent-class"
import { getCurrentStudentId } from "@/utils/currentStudent"
import {
  formatDateLabel,
  formatMonthDayWeekday,
  formatMonthTitle,
  formatWeekday,
  formatYmd,
  localDateKey,
  monthKeyOf,
  parseDateOnly,
  shiftDateKey
} from "@/utils/time"
import DnaPage from "@/dna/DnaPage.vue"
import DnaCard from "@/dna/DnaCard.vue"
import DnaButton from "@/dna/DnaButton.vue"
import DnaStateBlock from "@/dna/DnaStateBlock.vue"
import { navigationBarStyle, readWechatNavigationMetrics } from "@/dna/navigationLayout"

const pageBarStyle = navigationBarStyle(readWechatNavigationMetrics(), { reserveCapsule: true })

const WEEK_DAYS = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"]
const HIGHLIGHT_MS = 2400
const CHANGE_PREVIEW = 3

const daysInMonth = (y, m) => new Date(y, m + 1, 0).getDate()
const dateKeyOf = (event) => String(event?.event_date || "").slice(0, 10)

const now = ref(new Date())
const todayKey = computed(() => localDateKey(now.value))
const todayView = computed(() => ({ y: now.value.getFullYear(), m: now.value.getMonth() }))

const view = ref({ ...todayView.value })
const selected = ref(todayKey.value)
const events = ref([])
const loading = ref(false)
const hasLoaded = ref(false)
const loadError = ref("")
const changesExpanded = ref(false)
const expandedMap = ref({})
const highlightId = ref("")
const selectionAnnouncement = ref("")

let loadSeq = 0
let highlightTimer = null

function compareEvents(a, b) {
  const da = dateKeyOf(a)
  const db = dateKeyOf(b)
  if (da !== db) return da < db ? -1 : 1
  if (Boolean(a.is_all_day) !== Boolean(b.is_all_day)) return a.is_all_day ? -1 : 1
  const ta = a.start_time || "00:00"
  const tb = b.start_time || "00:00"
  if (ta !== tb) return ta < tb ? -1 : 1
  return String(a.title || "").localeCompare(String(b.title || ""), "zh-CN")
}

const sortedEvents = computed(() => [...events.value].sort(compareEvents))
const monthPrefix = computed(() => monthKeyOf(formatYmd(new Date(view.value.y, view.value.m, 1))))
const monthEvents = computed(() =>
  sortedEvents.value.filter((event) => dateKeyOf(event).slice(0, 7) === monthPrefix.value)
)
const dayEvents = computed(() =>
  sortedEvents.value.filter((event) => dateKeyOf(event) === selected.value)
)
const changes = computed(() => sortedEvents.value.filter((event) => event.change_summary))
const visibleChanges = computed(() =>
  changesExpanded.value ? changes.value : changes.value.slice(0, CHANGE_PREVIEW)
)
const hiddenChangeCount = computed(() => Math.max(0, changes.value.length - CHANGE_PREVIEW))

const showSkeleton = computed(() => loading.value || (!hasLoaded.value && !loadError.value))
const showError = computed(() => Boolean(loadError.value) && !loading.value)
const showChanges = computed(
  () => !showSkeleton.value && !showError.value && changes.value.length > 0
)

const isCurrentMonth = computed(
  () => view.value.y === todayView.value.y && view.value.m === todayView.value.m
)
const monthTitle = computed(() => formatMonthTitle(view.value.y, view.value.m))
const todayDisabled = computed(() => isCurrentMonth.value && selected.value === todayKey.value)
const selectedDateLabel = computed(
  () => formatMonthDayWeekday(selected.value) || formatDateLabel(selected.value)
)
const agendaTitle = computed(() => {
  if (selected.value === todayKey.value) return "今天"
  return formatWeekday(selected.value) || formatDateLabel(selected.value)
})
const dayCountText = computed(() => {
  if (showSkeleton.value) return "加载中"
  return dayEvents.value.length ? `${dayEvents.value.length} 个安排` : "暂无安排"
})

const monthEmpty = computed(
  () => !showSkeleton.value && !showError.value && monthEvents.value.length === 0
)
const dayEmpty = computed(
  () => !showSkeleton.value && !showError.value && !monthEmpty.value && dayEvents.value.length === 0
)
const monthEmptyDescription = computed(() => {
  if (isCurrentMonth.value) return "园所还没发布这个月的安排"
  return `切回 ${formatMonthTitle(todayView.value.y, todayView.value.m)} 查看班级日历。`
})
const remainingCount = computed(() => {
  if (!isCurrentMonth.value) return 0
  return monthEvents.value.filter((event) => dateKeyOf(event) > todayKey.value).length
})
const monthFooterText = computed(() =>
  remainingCount.value > 0 ? `本月还有 ${remainingCount.value} 场活动` : ""
)
const legendItems = computed(() => {
  const byType = new Map()
  for (const event of monthEvents.value) {
    const key = typeKeyOf(event)
    if (!byType.has(key)) {
      byType.set(key, { key, label: typeLabelOf(event), color: typeColorOf(event) })
    }
  }
  return Array.from(byType.values())
})

// 固定 6 行 × 7 列，周一为一周起点；翻月时整块高度稳定。
const gridCells = computed(() => {
  const { y, m } = view.value
  const firstWeekday = new Date(y, m, 1).getDay()
  const mondayOffset = (firstWeekday + 6) % 7
  const dotsByDate = {}
  for (const event of monthEvents.value) {
    const key = dateKeyOf(event)
    if (!dotsByDate[key]) dotsByDate[key] = []
    const type = typeKeyOf(event)
    if (dotsByDate[key].length < 3 && !dotsByDate[key].some((dot) => dot.key === type)) {
      dotsByDate[key].push({ key: type, color: typeColorOf(event) })
    }
  }
  const cells = []
  for (let i = 0; i < 42; i += 1) {
    const date = new Date(y, m, 1 - mondayOffset + i)
    const cy = date.getFullYear()
    const cm = date.getMonth()
    const cd = date.getDate()
    const iso = formatYmd(date)
    const inMonth = cy === y && cm === m
    cells.push({
      key: iso,
      iso,
      day: cd,
      inMonth,
      isToday: inMonth && iso === todayKey.value,
      isSelected: inMonth && iso === selected.value,
      dots: inMonth ? dotsByDate[iso] || [] : []
    })
  }
  return cells
})

function typeKeyOf(event) {
  return String(event?.event_type || "other")
}
function typeColorOf(event) {
  return typeof event?.color === "string" ? event.color.trim() : ""
}
function typeLabelOf(event) {
  const label = typeof event?.event_type_label === "string" ? event.event_type_label.trim() : ""
  return label && label !== typeKeyOf(event) ? label : "活动"
}
function typeDotStyle(color) {
  return color ? { backgroundColor: color } : {}
}
function typeTextStyle(event) {
  const color = typeColorOf(event)
  return color ? { color } : {}
}
function timeLabelOf(event) {
  if (event?.is_all_day === true) return "全天"
  const start = event?.start_time || ""
  const end = event?.end_time || ""
  if (start && end) return `${start}–${end}`
  return start || end || "时间未提供"
}
function hasNotice(event) {
  const id = Number(event?.notice_id)
  return Number.isSafeInteger(id) && id > 0
}
function isExpanded(id) {
  return expandedMap.value[String(id)] === true
}

function refreshToday() {
  now.value = new Date()
}

function requestRange() {
  const { y, m } = view.value
  const monthStart = formatYmd(new Date(y, m, 1))
  const monthEnd = formatYmd(new Date(y, m, daysInMonth(y, m)))
  const todayPlusWeek = shiftDateKey(todayKey.value, 7) || todayKey.value
  return {
    start: monthStart < todayKey.value ? monthStart : todayKey.value,
    end: monthEnd > todayPlusWeek ? monthEnd : todayPlusWeek
  }
}

function announceSelection({ pending = false } = {}) {
  const count = dayEvents.value.length
  const countText = pending
    ? "正在加载安排"
    : count ? `${count} 个安排` : "无安排"
  selectionAnnouncement.value = `已选择 ${formatDateLabel(selected.value)}，${formatWeekday(selected.value)}，${countText}`
}

function updateSelection(iso, { pending = false } = {}) {
  selected.value = iso
  announceSelection({ pending })
}

async function loadEvents({ skeleton = true } = {}) {
  const seq = ++loadSeq
  refreshToday()
  if (skeleton) loading.value = true
  loadError.value = ""
  try {
    await ensureLogin()
    const studentId = getCurrentStudentId()
    if (!studentId) {
      events.value = []
      hasLoaded.value = false
      loadError.value = "未选择孩子信息"
      return
    }
    const { start, end } = requestRange()
    const result = await fetchClassCalendar({ student_id: studentId, start, end })
    if (seq !== loadSeq) return
    const list = result?.data?.list
    events.value = Array.isArray(list) ? list : []
    hasLoaded.value = true
    announceSelection()
  } catch (err) {
    if (seq !== loadSeq) return
    console.warn("[calendar-index] load failed:", err?.message || err)
    events.value = []
    hasLoaded.value = false
    loadError.value = err?.code === 40300
      ? "当前孩子信息已失效，请重新选择"
      : "网络异常，未获取到本月活动"
  } finally {
    if (seq === loadSeq) loading.value = false
  }
}

function resetTransient() {
  changesExpanded.value = false
  expandedMap.value = {}
  clearHighlight()
}

function selectDate(iso) {
  if (!iso || iso === selected.value) return
  expandedMap.value = {}
  clearHighlight()
  updateSelection(iso)
}

function onDayClick(cell) {
  if (!cell.inMonth) return
  selectDate(cell.iso)
}

function shiftMonth(delta) {
  if (loading.value) return
  refreshToday()
  const first = new Date(view.value.y, view.value.m + delta, 1)
  const y = first.getFullYear()
  const m = first.getMonth()
  const previousDay = parseDateOnly(selected.value)?.getDate() || 1
  view.value = { y, m }
  const current = y === todayView.value.y && m === todayView.value.m
  selected.value = current
    ? todayKey.value
    : formatYmd(new Date(y, m, Math.min(previousDay, daysInMonth(y, m))))
  resetTransient()
  updateSelection(selected.value, { pending: true })
  loadEvents()
}

function goToday() {
  refreshToday()
  const sameMonth = isCurrentMonth.value
  const alreadyHere = sameMonth && selected.value === todayKey.value
  if (alreadyHere && !loadError.value) return
  const shouldLoad = !sameMonth || !hasLoaded.value || Boolean(loadError.value)
  view.value = { ...todayView.value }
  selected.value = todayKey.value
  resetTransient()
  updateSelection(selected.value, { pending: shouldLoad })
  if (shouldLoad) loadEvents()
}

function onTodayClick() {
  if (todayDisabled.value) return
  goToday()
}

async function retry() {
  if (loading.value) return
  await loadEvents()
}

function toggleChanges() {
  changesExpanded.value = !changesExpanded.value
}

function toggleCard(id) {
  const key = String(id)
  expandedMap.value = { ...expandedMap.value, [key]: !expandedMap.value[key] }
}

function clearHighlight() {
  if (highlightTimer) {
    clearTimeout(highlightTimer)
    highlightTimer = null
  }
  highlightId.value = ""
}

function flashCard(id) {
  clearHighlight()
  highlightId.value = String(id)
  highlightTimer = setTimeout(() => {
    highlightId.value = ""
    highlightTimer = null
  }, HIGHLIGHT_MS)
}

function scrollToCard(id) {
  const query = uni.createSelectorQuery()
  query.select(`#evt-${id}`).boundingClientRect()
  query.selectViewport().scrollOffset()
  query.exec((result) => {
    const rect = result && result[0]
    const viewport = result && result[1]
    if (!rect || !viewport) return
    uni.pageScrollTo({
      scrollTop: Math.max(0, viewport.scrollTop + rect.top - 120),
      duration: 300
    })
  })
}

async function jumpToChange(item) {
  const date = parseDateOnly(item?.event_date)
  if (!date) return
  const y = date.getFullYear()
  const m = date.getMonth()
  const monthChanged = y !== view.value.y || m !== view.value.m
  const loaded = events.value.some((event) => String(event.id) === String(item.id))
  const shouldLoad = monthChanged || !loaded
  view.value = { y, m }
  selected.value = dateKeyOf(item)
  resetTransient()
  updateSelection(selected.value, { pending: shouldLoad })
  if (shouldLoad) {
    await loadEvents()
    if (loadError.value) return
  }
  await nextTick()
  flashCard(item.id)
  setTimeout(() => scrollToCard(item.id), 60)
}

function openNotice(item) {
  if (!hasNotice(item)) return
  const id = Number(item.notice_id)
  uni.navigateTo({
    url: `/pages/notice/detail?id=${id}&from=26`,
    fail: () => uni.showToast({ title: "通知暂时无法打开，请稍后重试", icon: "none" })
  })
}

function goBack() {
  uni.navigateBack({
    fail: () => uni.switchTab({ url: "/pages/index/index" })
  })
}

let skipNextShow = true
onLoad(() => {
  loadEvents()
})
onShow(() => {
  if (skipNextShow) {
    skipNextShow = false
    return
  }
  loadEvents({ skeleton: Boolean(loadError.value) || !hasLoaded.value })
})
onUnload(() => {
  clearHighlight()
})
</script>

<template>
  <DnaPage max-width="430px" bottom-space="0rpx" flush-top>
    <view class="page-bar" :style="pageBarStyle">
      <view class="back-button" aria-label="返回" @click="goBack">
        <text class="back-glyph">‹</text>
      </view>
      <text class="page-bar-title">班级日历</text>
      <DnaButton
        type="ghost"
        size="md"
        :block="false"
        :disabled="todayDisabled"
        class="today-button"
        @click="onTodayClick"
      >
        今天
      </DnaButton>
    </view>

    <DnaCard v-if="showChanges" variant="soft" custom-class="changes-card">
      <view class="changes-head">
        <text class="changes-title">安排有变更</text>
        <text class="changes-count">{{ changes.length }} 条</text>
      </view>
      <view class="change-list">
        <view
          v-for="item in visibleChanges"
          :key="item.id"
          class="change-item"
          @click="jumpToChange(item)"
        >
          <view class="change-copy">
            <text class="change-title">{{ item.title }}</text>
            <text class="change-diff">{{ formatDateLabel(item.event_date) }} · {{ item.change_summary }}</text>
          </view>
        </view>
      </view>
      <view
        v-if="changesExpanded || hiddenChangeCount > 0"
        class="changes-toggle"
        @click="toggleChanges"
      >
        <text class="changes-toggle-text">{{ changesExpanded ? "收起" : `另有 ${hiddenChangeCount} 条` }}</text>
      </view>
    </DnaCard>

    <view class="month-switch">
      <view
        class="month-nav"
        :class="{ 'is-disabled': loading }"
        aria-label="上一个月"
        :aria-disabled="loading ? 'true' : 'false'"
        @click="shiftMonth(-1)"
      >
        <text class="month-nav-glyph">‹</text>
      </view>
      <text class="month-title">{{ monthTitle }}</text>
      <view
        class="month-nav"
        :class="{ 'is-disabled': loading }"
        aria-label="下一个月"
        :aria-disabled="loading ? 'true' : 'false'"
        @click="shiftMonth(1)"
      >
        <text class="month-nav-glyph">›</text>
      </view>
    </view>

    <DnaStateBlock
      v-if="showError"
      state="error"
      title="日历加载失败"
      :description="loadError"
      action-text="重新加载"
      action-size="md"
      @action="retry"
    />

    <template v-else-if="showSkeleton">
      <DnaCard :padded="false" custom-class="calendar-skeleton">
        <view class="week-head">
          <text v-for="day in WEEK_DAYS" :key="day" class="week-day">{{ day }}</text>
        </view>
        <view class="skeleton-grid">
          <view v-for="i in 42" :key="i" class="sk-day"><view class="sk-orb" /></view>
        </view>
      </DnaCard>
      <view class="agenda">
        <view class="section-head">
          <text class="section-title">当日安排</text>
          <text class="section-meta">{{ selectedDateLabel }}</text>
        </view>
        <DnaCard :padded="false" custom-class="agenda-skeleton">
          <view v-for="i in 2" :key="i" class="agenda-skeleton-row">
            <view class="sk sk-time" />
            <view class="skeleton-copy">
              <view class="sk sk-event" />
              <view class="sk sk-detail" />
            </view>
          </view>
        </DnaCard>
      </view>
    </template>

    <template v-else>
      <DnaCard v-if="!monthEmpty" :padded="false" custom-class="calendar-card">
        <view class="week-head">
          <text
            v-for="(day, index) in WEEK_DAYS"
            :key="day"
            class="week-day"
            :class="{ 'is-weekend': index >= 5 }"
          >{{ day }}</text>
        </view>
        <view class="day-grid">
          <view
            v-for="cell in gridCells"
            :key="cell.key"
            class="day"
            :class="{
              'is-outside': !cell.inMonth,
              'is-today': cell.isToday,
              'is-selected': cell.isSelected
            }"
            :aria-label="`${formatDateLabel(cell.iso)}${cell.isToday ? '，今天' : ''}`"
            :aria-pressed="cell.isSelected ? 'true' : 'false'"
            @click="onDayClick(cell)"
          >
            <text class="day-num">{{ cell.day }}</text>
            <view class="day-dots">
              <view
                v-for="(dot, index) in cell.dots"
                :key="`${dot.key}-${index}`"
                class="type-dot"
                :style="typeDotStyle(dot.color)"
              />
            </view>
          </view>
        </view>
      </DnaCard>

      <view v-else class="month-empty">
        <text class="month-empty-title">本月暂无安排</text>
        <text class="month-empty-desc">{{ monthEmptyDescription }}</text>
        <DnaButton v-if="!isCurrentMonth" type="secondary" size="md" :block="false" @click="goToday">
          回到今天
        </DnaButton>
      </view>

      <view v-if="!monthEmpty" class="agenda">
        <view class="section-head">
          <text class="section-title">{{ agendaTitle }}</text>
          <text class="section-meta">{{ selectedDateLabel }} · {{ dayCountText }}</text>
        </view>

        <DnaCard v-if="!monthEmpty && !dayEmpty" :padded="false" custom-class="agenda-card">
          <view
            v-for="item in dayEvents"
            :id="`evt-${item.id}`"
            :key="item.id"
            class="agenda-row"
            :class="{ 'is-expanded': isExpanded(item.id), 'is-flash': highlightId === String(item.id) }"
          >
            <text class="agenda-time">{{ timeLabelOf(item) }}</text>
            <view class="agenda-body">
              <text class="agenda-event">{{ item.title }}</text>
              <view class="agenda-detail">
                <text v-if="item.location" class="agenda-location">{{ item.location }} · </text>
                <text class="type-highlight" :style="typeTextStyle(item)">{{ typeLabelOf(item) }}</text>
              </view>
              <text
                v-if="item.description"
                class="agenda-desc"
                @click="toggleCard(item.id)"
              >{{ item.description }}</text>
              <text v-if="item.change_summary" class="agenda-change">安排调整：{{ item.change_summary }}</text>
              <button
                v-if="hasNotice(item)"
                class="agenda-link"
                @click.stop="openNotice(item)"
              >查看通知</button>
            </view>
          </view>
        </DnaCard>

        <DnaCard v-else-if="dayEmpty" custom-class="day-empty">
          <text class="day-empty-title">这一天没有安排。</text>
          <text class="day-empty-desc">可以点选其他日期看看</text>
        </DnaCard>
      </view>

      <view v-if="!monthEmpty && legendItems.length" class="legend" aria-label="日历图例">
        <view v-for="item in legendItems" :key="item.key" class="legend-item">
          <view class="type-dot" :style="typeDotStyle(item.color)" />
          <text class="legend-label">{{ item.label }}</text>
        </view>
      </view>

      <text v-if="monthFooterText" class="month-footer">{{ monthFooterText }}</text>
    </template>

    <text class="sr-only" aria-live="polite">{{ selectionAnnouncement }}</text>
  </DnaPage>
</template>

<style scoped lang="scss">
// DNA B 的 2/4/10rpx 微对齐值没有对应 token；仅用于基线、细节与图例间距。
$dna-baseline-nudge: 2rpx;
$dna-micro-inset: 4rpx;
$dna-legend-gap: 10rpx;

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

.today-button {
  min-width: 112rpx;
  height: $component-input-height;
  padding: 0 $spacing-md;
}

.month-switch {
  display: grid;
  grid-template-columns: 88rpx minmax(0, 1fr) 88rpx;
  align-items: center;
  gap: $spacing-md;
  margin: $spacing-md 0 $spacing-xl;
}

.month-nav {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 88rpx;
  height: 88rpx;
  border: 1rpx solid $color-identity-dna-hair;
  border-radius: $border-radius-full;
  background: $color-identity-dna-card;
  color: $color-identity-dna-pine;

  &:active {
    background: $color-identity-dna-bone-cool;
  }
}

.month-nav.is-disabled {
  opacity: 0.45;

  &:active {
    background: $color-identity-dna-card;
  }
}

.month-nav-glyph {
  font-family: $typography-font-family-base;
  font-size: $typography-font-size-3xl;
  font-weight: $typography-font-weight-normal;
  line-height: 1;
}

.month-title {
  min-width: 0;
  color: $color-identity-dna-pine;
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-h1;
  font-weight: $typography-font-weight-normal;
  line-height: 1.35;
  text-align: center;
  overflow-wrap: break-word;
}

.calendar-card,
.calendar-skeleton {
  padding: $spacing-lg $spacing-md;
  overflow: hidden;
}

.week-head {
  display: flex;
  align-items: center;
  min-height: 56rpx;
  color: $color-identity-dna-ink-card;
}

.week-day {
  flex: 1;
  min-width: 0;
  font-size: $typography-font-size-caption;
  font-weight: $typography-font-weight-medium;
  line-height: 1.4;
  text-align: center;
}

.week-day.is-weekend {
  color: $color-identity-dna-terracotta-text;
}

.day-grid,
.skeleton-grid {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
}

.day,
.sk-day {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: $dna-micro-inset;
  min-width: 0;
  min-height: 88rpx;
  border-radius: $border-radius-sm;
}

.day:active {
  background: $color-identity-dna-bone-cool;
}

.day.is-outside:active {
  background: transparent;
}

.day-num {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 64rpx;
  height: 64rpx;
  border-radius: $border-radius-full;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-medium;
  line-height: 1;
  font-variant-numeric: tabular-nums;
}

.day.is-outside .day-num {
  color: $color-identity-dna-ink-card;
  font-weight: $typography-font-weight-normal;
  opacity: 0.55;
}

.day.is-today .day-num {
  background: $color-identity-dna-pine;
  color: $color-identity-dna-bone;
}

.day.is-selected:not(.is-today) .day-num {
  background: $color-identity-dna-sage-soft;
  color: $color-identity-dna-pine;
  font-weight: $typography-font-weight-semibold;
}

.day-dots {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: $component-calendar-detail-gap;
  width: 100%;
  height: 8rpx;
}

.type-dot {
  width: 8rpx;
  height: 8rpx;
  flex: none;
  border-radius: $border-radius-full;
  background: $color-identity-dna-ink-card;
}

.agenda {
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

.section-meta {
  flex: none;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-caption;
  line-height: 1.5;
  font-variant-numeric: tabular-nums;
}

.agenda-card,
.agenda-skeleton {
  overflow: hidden;
}

.agenda-row,
.agenda-skeleton-row {
  display: grid;
  grid-template-columns: 88rpx minmax(0, 1fr);
  column-gap: $spacing-md;
  align-items: start;
  padding: $component-page-padding-x $spacing-xl;
}

.agenda-row + .agenda-row,
.agenda-skeleton-row + .agenda-skeleton-row {
  border-top: 1rpx solid $color-identity-dna-hair-soft;
}

.agenda-time {
  padding-top: $dna-baseline-nudge;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-sm;
  font-weight: $typography-font-weight-semibold;
  line-height: 1.4;
  font-variant-numeric: tabular-nums;
}

.agenda-body {
  min-width: 0;
}

.agenda-event {
  display: block;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-medium;
  line-height: 1.4;
  overflow-wrap: break-word;
}

.agenda-detail {
  margin-top: $component-calendar-detail-gap;
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-sm;
  line-height: 1.6;
  overflow-wrap: break-word;
}

.type-highlight {
  padding: 0 $component-calendar-detail-gap;
  border-radius: $border-radius-sm;
  background: $color-identity-dna-bone-cool;
  color: $color-identity-dna-pine;
}

.agenda-desc {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  min-height: $component-input-height;
  overflow: hidden;
  margin-top: $spacing-md;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-sm;
  line-height: 1.65;
  overflow-wrap: break-word;
}

.agenda-row.is-expanded .agenda-desc {
  display: block;
  overflow: visible;
}

.agenda-change {
  display: block;
  margin-top: $spacing-md;
  padding: $spacing-sm $spacing-md;
  border-radius: $border-radius-sm;
  background: $color-identity-dna-orange-soft;
  color: $color-identity-dna-orange-text;
  font-size: $typography-font-size-caption;
  line-height: 1.6;
}

.agenda-link {
  display: inline-flex;
  align-items: center;
  min-height: $component-input-height;
  margin-top: $spacing-xs;
  padding: 0;
  border: 0;
  background: transparent;
  color: $color-identity-dna-sage-deep;
  font-size: $typography-font-size-sm;
  font-weight: $typography-font-weight-semibold;
  line-height: 1.4;
  text-decoration: underline;
  text-underline-offset: $component-calendar-detail-gap;
}

.agenda-row.is-flash {
  background: $color-identity-dna-marigold-soft;
}

.month-empty,
.day-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: $spacing-2xl $spacing-xl;
  text-align: center;
}

.month-empty-title,
.day-empty-title {
  color: $color-identity-dna-pine;
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-lg;
  font-weight: $typography-font-weight-normal;
  line-height: 1.4;
}

.month-empty-desc,
.day-empty-desc {
  margin-top: $spacing-sm;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-sm;
  line-height: 1.6;
}

.month-empty .dna-button {
  margin-top: $spacing-lg;
}

.legend {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: $dna-legend-gap $spacing-lg;
  margin-top: $spacing-xl;
  padding: 0 $dna-micro-inset;
}

.legend-item {
  display: inline-flex;
  align-items: center;
  gap: $spacing-xs;
}

.legend-label {
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-caption;
  line-height: 1.4;
}

.month-footer {
  display: block;
  margin-top: $spacing-xl;
  padding: $spacing-lg $dna-micro-inset 0;
  border-top: 1rpx solid $color-identity-dna-hair;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-caption;
  line-height: 1.5;
}

.changes-card {
  padding: $spacing-lg $spacing-xl;
}

.changes-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: $spacing-md;
}

.changes-title {
  color: $color-identity-dna-pine;
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-lg;
  font-weight: $typography-font-weight-normal;
  line-height: 1.4;
}

.changes-count {
  flex: none;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-caption;
}

.change-list {
  margin-top: $spacing-sm;
}

.change-item {
  padding: $spacing-sm 0;
  border-top: 1rpx solid $color-identity-dna-hair-soft;
}

.change-copy {
  display: flex;
  flex-direction: column;
  gap: $dna-baseline-nudge;
  min-width: 0;
}

.change-title {
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-sm;
  font-weight: $typography-font-weight-medium;
  line-height: 1.5;
}

.change-diff {
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-caption;
  line-height: 1.6;
}

.changes-toggle {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: $component-input-height;
  padding-top: $spacing-sm;
  border-top: 1rpx solid $color-identity-dna-hair-soft;
  color: $color-identity-dna-sage-deep;
  font-size: $typography-font-size-caption;
  line-height: 1.4;
  text-align: center;
}

.sk {
  display: block;
  border-radius: $border-radius-full;
  background: $color-identity-dna-skeleton;
}

.sk-orb {
  width: 56rpx;
  height: 56rpx;
  border-radius: $border-radius-sm;
}

.sk-time {
  width: 72rpx;
  height: 24rpx;
}

.skeleton-copy {
  display: flex;
  flex-direction: column;
  gap: $spacing-md;
}

.sk-event {
  width: 62%;
  height: 28rpx;
}

.sk-detail {
  width: 48%;
  height: 24rpx;
}

.sr-only {
  position: absolute;
  width: 1rpx;
  height: 1rpx;
  margin: -1rpx;
  padding: 0;
  overflow: hidden;
  clip: rect(0 0 0 0);
  clip-path: inset(50%);
  border: 0;
  white-space: nowrap;
}
</style>
