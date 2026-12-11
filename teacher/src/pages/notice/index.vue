<script setup>
import { computed, ref } from "vue"
import { onLoad, onShow, onPullDownRefresh, onReachBottom } from "@dcloudio/uni-app"
import StateBlock from "@/components/StateBlock.vue"
import {
  fetchTeacherNotices,
  fetchTeacherNotice,
  fetchTeacherNoticeReadStatus,
  remindTeacherNotice
} from "@/api/teacher-notices"
import { relationLabel as baseRelationLabel } from "@/utils/relation"
import { NOTICE_CATEGORIES, noticeCategoryLabel } from "@/utils/notice"
import {
  RECEIPT_PAGE_SIZE,
  lastLoadedReceiptPage,
  receiptRowState as receiptRowStateOf
} from "@/utils/notice-receipts.mjs"

const statusTabs = [
  { key: "all", label: "全部" },
  { key: "2", label: "已发布" },
  { key: "1", label: "定时" },
  { key: "unconfirmed", label: "待确认" },
  { key: "0", label: "草稿" },
  { key: "3", label: "已撤回" }
]

const categories = [{ key: "all", label: "全部" }, ...NOTICE_CATEGORIES]

const STATUS_META = {
  0: { label: "草稿", tone: "draft" },
  1: { label: "定时待发", tone: "scheduled" },
  2: { label: "已发布", tone: "published" },
  3: { label: "已撤回", tone: "revoked" }
}

const activeStatus = ref("all")
const activeCategory = ref("all")
const notices = ref([])
const total = ref(0)
const overviewStats = ref({ total_count: 0, published_count: 0, avg_read_rate: null })
const page = ref(1)
const pageSize = 20
const loading = ref(false)
const loadError = ref("")

const hasMore = computed(() => notices.value.length < total.value)
const overviewTotal = computed(() => Number(overviewStats.value.total_count || 0))
const overviewPublished = computed(() => Number(overviewStats.value.published_count || 0))
const hasListFilter = computed(() => activeStatus.value !== "all" || activeCategory.value !== "all")
const showListOverview = computed(() => !loadError.value)
const showListFilters = computed(() => !loadError.value)
const listCountText = computed(() => (
  hasListFilter.value
    ? `${total.value} 条 / 共 ${overviewTotal.value} 条`
    : `共 ${total.value} 条`
))
const listEmptyCopy = computed(() => hasListFilter.value
  ? {
      title: "没有符合条件的通知",
      description: "换个状态或类型，或者清除筛选看全部。",
      actionText: "清除筛选"
    }
  : {
      title: "还没有通知",
      description: "发一条通知，家长在小程序里就能查看。",
      actionText: "发通知"
    })
const avgReadRate = computed(() => {
  const raw = String(overviewStats.value.avg_read_rate ?? "").replace("%", "").trim()
  if (!raw) return null
  const value = Number(raw)
  return Number.isNaN(value) ? null : Math.max(0, Math.min(100, value))
})

function pad(value) {
  return String(value).padStart(2, "0")
}

function formatTime(value) {
  if (!value) return ""
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return String(value).slice(0, 16).replace("T", " ")
  return `${date.getMonth() + 1}月${date.getDate()}日 ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function statusMeta(item) {
  return STATUS_META[Number(item?.status)] || { label: item?.status_label || "未知", tone: "draft" }
}

function statusTone(item) {
  return statusMeta(item).tone
}

function categoryLabel(item) {
  return item?.category_label || noticeCategoryLabel(item?.category) || "通知"
}

function classNameList(item) {
  return Array.isArray(item?.class_names) ? item.class_names : []
}

function readRate(item) {
  const raw = Number(String(item?.read_rate || "").replace("%", ""))
  if (!Number.isNaN(raw) && item?.read_rate) return Math.max(0, Math.min(100, raw))
  const totalCount = Number(item?.total_count) || 0
  if (!totalCount) return 0
  return Math.max(0, Math.min(100, Math.round((Number(item?.read_count) || 0) / totalCount * 100)))
}

function showRead(item) {
  const status = Number(item?.status)
  return (status === 2 || status === 3) && Number(item?.total_count) > 0
}

// 待确认 = 已读未确认；服务端在 need_confirm=false 时已归零，这里仍显式判断，
// 避免把「不需要确认」误读成「0 位待确认」。
function pendingCount(item) {
  if (!item?.need_confirm || Number(item?.status) !== 2) return 0
  return Number(item?.unconfirmed_count) || 0
}

function statusNote(item) {
  const status = Number(item?.status)
  if (status === 0) return "仅自己可见 · 发布后开始统计已读"
  if (status === 1) return "定时发送 · 到点后开始统计已读"
  if (status === 3) return "已撤回 · 家长端仅可只读查看"
  return ""
}

async function loadNotices(reset = true) {
  if (loading.value && !reset) return
  loading.value = true
  if (reset) {
    page.value = 1
    loadError.value = ""
  }

  try {
    const params = { page: page.value, page_size: pageSize }
    if (activeStatus.value !== "all") {
      // "unconfirmed" 是服务端派生筛选，不能转数字（会变 NaN）。
      params.status =
        activeStatus.value === "unconfirmed"
          ? "unconfirmed"
          : Number(activeStatus.value)
    }
    if (activeCategory.value !== "all") params.category = activeCategory.value

    const res = await fetchTeacherNotices(params)
    const data = res.data || res || {}
    const list = Array.isArray(data.list) ? data.list : []

    notices.value = reset ? list : notices.value.concat(list)
    total.value = Number(data.total ?? notices.value.length)
    overviewStats.value = data.stats || { total_count: 0, published_count: 0, avg_read_rate: null }
  } catch (err) {
    if (reset) {
      notices.value = []
      total.value = 0
      overviewStats.value = { total_count: 0, published_count: 0, avg_read_rate: null }
      loadError.value = err?.message || "通知加载失败"
    } else {
      page.value = Math.max(1, page.value - 1)
      uni.showToast({ title: err?.message || "加载更多失败", icon: "none" })
    }
  } finally {
    loading.value = false
    uni.stopPullDownRefresh()
  }
}

function changeStatus(key) {
  if (activeStatus.value === key) return
  activeStatus.value = key
  loadNotices(true)
}

function changeCategory(key) {
  if (activeCategory.value === key) return
  activeCategory.value = key
  loadNotices(true)
}

function loadMore() {
  // 回执 overlay 打开时页面级触底不应再给列表翻页。
  if (receiptVisible.value || loading.value || !hasMore.value) return
  page.value += 1
  loadNotices(false)
}

function goCreate() {
  uni.navigateTo({ url: "/pages/notice/create" })
}

function handleListEmptyAction() {
  if (!hasListFilter.value) {
    goCreate()
    return
  }
  activeStatus.value = "all"
  activeCategory.value = "all"
  loadNotices(true)
}

// ---- 详情弹层 ----

const detailVisible = ref(false)
const detailLoading = ref(false)
const detailError = ref("")
const detail = ref(null)

const detailStats = computed(() => {
  const source = detail.value || {}
  const stats = source.read_stats || {}
  return {
    read: Number(stats.read_count ?? source.read_count ?? 0),
    unread: Number(stats.unread_count ?? source.unread_count ?? 0),
    confirmed: Number(stats.confirmed_count ?? source.confirmed_count ?? 0),
    unconfirmed: Number(stats.unconfirmed_count ?? source.unconfirmed_count ?? 0),
    total: Number(stats.total_count ?? source.total_count ?? 0),
    rate: stats.read_rate || source.read_rate || ""
  }
})

const detailRate = computed(() => {
  if (detailStats.value.rate) {
    const raw = Number(String(detailStats.value.rate).replace("%", ""))
    if (!Number.isNaN(raw)) return Math.max(0, Math.min(100, raw))
  }
  const totalCount = detailStats.value.total
  return totalCount ? Math.round(detailStats.value.read / totalCount * 100) : 0
})

const detailStatus = computed(() => statusMeta(detail.value))
const detailClasses = computed(() => classNameList(detail.value).join("、") || "未指定班级")
const detailCreator = computed(() => detail.value?.creator || {})
const detailCreatorName = computed(() => String(detailCreator.value.nickname || "老师"))
const detailCreatorAvatar = computed(() => String(detailCreator.value.avatar || ""))
const detailTime = computed(() => formatTime(detail.value?.published_at || detail.value?.created_at))
const detailAttachments = computed(() => Array.isArray(detail.value?.attachments) ? detail.value.attachments : [])
const detailNote = computed(() => {
  const status = Number(detail.value?.status)
  if (status === 0) return "草稿仅自己可见，发布后开始统计已读。"
  if (status === 1) return `定时发送：${formatTime(detail.value?.scheduled_at)} 自动发送，发送后开始统计已读。`
  if (status === 3) return "已撤回 · 以下为撤回前数据；家长端仅可只读查看。"
  return ""
})
const showDetailStats = computed(() => {
  const status = Number(detail.value?.status)
  return (status === 2 || status === 3) && detailStats.value.total > 0
})
const canReadStatus = computed(() => {
  const status = Number(detail.value?.status)
  return (status === 2 || status === 3) && detailStats.value.total > 0
})
const isDraft = computed(() => Number(detail.value?.status) === 0)
const isScheduled = computed(() => Number(detail.value?.status) === 1)

// ---- 08b 回执 overlay ----

const receiptVisible = ref(false)
const receiptFrom = ref("")
const receiptActiveTab = ref("unread")
const receiptLoadedTab = ref("")
const receiptList = ref([])
const receiptTotal = ref(0)
const receiptPage = ref(1)
const receiptLoading = ref(false)
const receiptLoaded = ref(false)
const receiptError = ref("")
const receiptCounts = ref({ read: 0, unread: 0, confirmed: 0, unconfirmed: 0 })
const receiptKeyword = ref("")
const receiptLoadedKeyword = ref("")
let receiptSearchTimer = null
const remindLoading = ref(false)
const remindResult = ref(null)
const remindError = ref("")
const shareVisible = ref(false)
let receiptSeq = 0
let remindSeq = 0

const receiptHasMore = computed(() => receiptList.value.length < receiptTotal.value)
const receiptUnavailable = computed(() => [0, 1].includes(Number(detail.value?.status)))
// 已撤回通知的回执是冻结数据，overlay 覆盖详情 sheet 后仍需保留该提示（PR 272 P2）。
const receiptRevoked = computed(() => Number(detail.value?.status) === 3)
const showReceiptRemind = computed(() => (
  Number(detail.value?.status) === 2 &&
  receiptActiveTab.value === "unread" &&
  receiptCounts.value.unread > 0 &&
  !remindLoading.value &&
  !remindResult.value
))
const showReceiptRemindButton = computed(() => (
  receiptActiveTab.value === "unread" &&
  (showReceiptRemind.value || remindLoading.value || Boolean(remindResult.value))
))
const receiptRemindLabel = computed(() => {
  if (remindLoading.value) return "提醒中..."
  if (remindResult.value) return "已提醒"
  return "站内提醒未读"
})
const showReceiptActions = computed(() => (
  showReceiptShare.value ||
  showReceiptRemindButton.value ||
  Boolean(remindResult.value) ||
  Boolean(remindError.value)
))
const showReceiptShare = computed(() => (
  Number(detail.value?.status) === 2 &&
  (receiptActiveTab.value === "unread" || receiptActiveTab.value === "unconfirmed")
))
const shareClasses = computed(() => classNameList(detail.value).join("、") || "本班")
const shareExcerpt = computed(() => {
  const content = String(detail.value?.content || "").replace(/\s+/g, " ").trim()
  return content.length > 42 ? `${content.slice(0, 42)}…` : content
})
const shareCover = computed(() => (
  detailAttachments.value.find((file) => file?.file_type === "image" && file?.file_url)?.file_url || ""
))
const sharePublishedAt = computed(() => (
  detail.value?.published_at ? `${formatTime(detail.value.published_at)} 发布` : ""
))
const shareBlockedCopy = computed(() => {
  const classCount = classNameList(detail.value).length
  const scope = classCount > 1 ? `本通知覆盖 ${classCount} 个班级。` : ""
  return `${scope}跨小程序分享尚未接入，暂不能分享到家长端。`
})
const receiptUnconfirmedNote = computed(() => (
  `已读未确认的家长没有站内提醒；${shareBlockedCopy.value}`
))

const receiptTabs = computed(() => {
  const counts = receiptCounts.value
  const tabs = [{ key: "unread", label: "未读", count: counts.unread }]
  // need_confirm=false 时不显示已确认/待确认两个 tab（服务端两计数恒为 0）。
  if (detail.value?.need_confirm) {
    tabs.push({ key: "unconfirmed", label: "待确认", count: counts.unconfirmed })
    tabs.push({ key: "confirmed", label: "已确认", count: counts.confirmed })
  }
  tabs.push({ key: "read", label: "已读", count: counts.read })
  return tabs
})

const receiptHint = computed(() => {
  if (!detail.value?.need_confirm) return ""
  if (receiptActiveTab.value === "unconfirmed") {
    return "已读但还没有点确认的家长。"
  }
  if (receiptActiveTab.value === "read") {
    return `已读 ${receiptCounts.value.read} = 待确认 ${receiptCounts.value.unconfirmed} + 已确认 ${receiptCounts.value.confirmed}`
  }
  return ""
})

const receiptEmpty = computed(() => {
  if (receiptLoading.value || receiptList.value.length) return null
  if (receiptKeyword.value.trim()) {
    return {
      title: "没有找到匹配的家长",
      copy: "换个家长名或幼儿名试试，或清除搜索查看全部。",
      search: true
    }
  }
  if (receiptActiveTab.value === "unread") {
    return {
      title: "全部已读",
      copy: "家长打开小程序后会出现在这里，不需要手动刷新。"
    }
  }
  if (receiptActiveTab.value === "unconfirmed") {
    if (receiptCounts.value.unread === 0) {
      return { title: "全部已确认", copy: "家长都点了确认，不需要再提醒。" }
    }
    return {
      title: "没有待确认家长",
      copy: "已读的家长都点了确认，未读家长还在前面的名单里。"
    }
  }
  if (receiptActiveTab.value === "confirmed") {
    return {
      title: "还没有家长确认",
      copy: "已读的家长点了确认后会出现在这里。"
    }
  }
  return {
    title: "还没有家长已读",
    copy: "通知发出后，家长打开就会出现在这里。"
  }
})

function resetReceiptState() {
  receiptSeq += 1
  remindSeq += 1
  if (receiptSearchTimer) clearTimeout(receiptSearchTimer)
  receiptSearchTimer = null
  receiptVisible.value = false
  receiptActiveTab.value = "unread"
  receiptLoadedTab.value = ""
  receiptList.value = []
  receiptTotal.value = 0
  receiptPage.value = 1
  receiptLoading.value = false
  receiptLoaded.value = false
  receiptError.value = ""
  receiptKeyword.value = ""
  receiptLoadedKeyword.value = ""
  remindLoading.value = false
  remindResult.value = null
  remindError.value = ""
  shareVisible.value = false
}

function openReceipts(tab = "unread") {
  if (!detail.value?.id) return
  remindSeq += 1
  receiptVisible.value = true
  receiptActiveTab.value = detail.value.need_confirm ? tab : "unread"
  receiptLoadedTab.value = ""
  receiptList.value = []
  receiptTotal.value = 0
  receiptPage.value = 1
  receiptLoaded.value = false
  receiptError.value = ""
  receiptKeyword.value = ""
  receiptLoadedKeyword.value = ""
  remindResult.value = null
  remindError.value = ""
  shareVisible.value = false
  if (receiptUnavailable.value) {
    receiptSeq += 1
    receiptCounts.value = { read: 0, unread: 0, confirmed: 0, unconfirmed: 0 }
    return
  }
  receiptCounts.value = {
    read: detailStats.value.read,
    unread: detailStats.value.unread,
    confirmed: detailStats.value.confirmed,
    unconfirmed: detailStats.value.unconfirmed
  }
  loadReceipts(true)
}

function closeReceipts() {
  receiptSeq += 1
  remindSeq += 1
  if (receiptSearchTimer) clearTimeout(receiptSearchTimer)
  receiptSearchTimer = null
  receiptVisible.value = false
  receiptList.value = []
  receiptTotal.value = 0
  receiptError.value = ""
  receiptLoading.value = false
  remindLoading.value = false
  remindResult.value = null
  remindError.value = ""
  shareVisible.value = false
}

function handleReceiptBack() {
  const returnToHome = receiptFrom.value === "02"
  closeReceipts()
  if (returnToHome) uni.navigateBack()
}

function changeReceiptTab(key) {
  if (receiptActiveTab.value === key) return
  if (!detail.value?.need_confirm && (key === "unconfirmed" || key === "confirmed")) return
  remindSeq += 1
  receiptActiveTab.value = key
  remindLoading.value = false
  remindResult.value = null
  remindError.value = ""
  loadReceipts(true)
}

async function loadReceipts(reset = true) {
  const id = detail.value?.id
  if (!id) return
  if (receiptLoading.value && !reset) return
  if (reset) {
    receiptPage.value = 1
    receiptError.value = ""
  }
  const tab = receiptActiveTab.value
  const seq = ++receiptSeq
  receiptLoading.value = true

  try {
    const params = {
      status: tab,
      page: receiptPage.value,
      page_size: RECEIPT_PAGE_SIZE
    }
    const keyword = receiptKeyword.value.trim()
    if (keyword) params.q = keyword
    const res = await fetchTeacherNoticeReadStatus(id, params)
    // 快速切 tab 时只应用最后一次响应。
    if (seq !== receiptSeq || !receiptVisible.value) return
    const data = res.data || res || {}
    const list = Array.isArray(data.list) ? data.list : []

    receiptList.value = reset ? list : receiptList.value.concat(list)
    receiptTotal.value = Number(data.total ?? receiptList.value.length)
    // 四个计数是全量口径，切 tab / 翻页都取服务端同一组值。
    receiptCounts.value = {
      read: Number(data.read_count ?? receiptCounts.value.read),
      unread: Number(data.unread_count ?? receiptCounts.value.unread),
      confirmed: Number(data.confirmed_count ?? receiptCounts.value.confirmed),
      unconfirmed: Number(data.unconfirmed_count ?? receiptCounts.value.unconfirmed)
    }
    receiptLoaded.value = true
    receiptLoadedTab.value = tab
    receiptLoadedKeyword.value = keyword
  } catch (err) {
    if (seq !== receiptSeq || !receiptVisible.value) return
    if (reset && receiptLoaded.value && receiptLoadedTab.value) {
      // 切 tab 失败：回到上一份可用名单，避免 tab 与列表错位。
      receiptActiveTab.value = receiptLoadedTab.value
      receiptKeyword.value = receiptLoadedKeyword.value
      // reset 在发请求前已把 page 置 1，这里按保留下来的名单还原页码；
      // 否则「加载更多」会重拉已加载页并 append 出重复行。
      receiptPage.value = lastLoadedReceiptPage(receiptList.value.length)
      uni.showToast({ title: err?.message || "回执加载失败", icon: "none" })
    } else if (!receiptLoaded.value) {
      console.warn("[notice] 回执首次加载失败", err)
      receiptError.value = err?.message || "请检查网络后重试"
    } else {
      receiptPage.value = Math.max(1, receiptPage.value - 1)
      uni.showToast({ title: err?.message || "加载更多失败", icon: "none" })
    }
  } finally {
    if (seq === receiptSeq) receiptLoading.value = false
  }
}

function reloadReceipts() {
  loadReceipts(true)
}

function searchReceipts() {
  if (receiptSearchTimer) clearTimeout(receiptSearchTimer)
  receiptSearchTimer = null
  loadReceipts(true)
}

function onReceiptSearchInput() {
  if (receiptSearchTimer) clearTimeout(receiptSearchTimer)
  receiptSearchTimer = setTimeout(() => {
    receiptSearchTimer = null
    searchReceipts()
  }, 250)
}

function clearReceiptSearch() {
  receiptKeyword.value = ""
  searchReceipts()
}

async function remindUnread() {
  if (remindLoading.value || !showReceiptRemind.value || !detail.value?.id) return
  const seq = remindSeq
  remindLoading.value = true
  remindError.value = ""
  try {
    const res = await remindTeacherNotice(detail.value.id)
    if (seq !== remindSeq || !receiptVisible.value || receiptActiveTab.value !== "unread") return
    remindResult.value = res.data || res || {}
  } catch (err) {
    if (seq !== remindSeq || !receiptVisible.value || receiptActiveTab.value !== "unread") return
    remindError.value = err?.message || "提醒未完成，请检查网络后再试"
  } finally {
    if (seq === remindSeq) remindLoading.value = false
  }
}

function openShare() {
  if (Number(detail.value?.status) !== 2) return
  shareVisible.value = true
}

function closeShare() {
  shareVisible.value = false
}

function loadMoreReceipts() {
  if (receiptLoading.value || !receiptHasMore.value) return
  receiptPage.value += 1
  loadReceipts(false)
}

function receiptRowState(row) {
  // 行状态跟随「名单所属 tab」：切 tab 请求返回前 receiptLoadedTab 仍是旧 tab，
  // 旧名单不会被贴上新 tab 的状态（PR 272 P2）。
  return receiptRowStateOf(
    receiptLoadedTab.value || receiptActiveTab.value,
    Boolean(detail.value?.need_confirm),
    row,
    formatTime
  )
}

async function openDetail(item) {
  if (!item?.id) return
  resetReceiptState()
  detailVisible.value = true
  detailLoading.value = true
  detailError.value = ""
  detail.value = item

  try {
    const res = await fetchTeacherNotice(item.id)
    detail.value = res.data || res || item
  } catch (err) {
    detailError.value = err?.message || "通知详情加载失败"
  } finally {
    detailLoading.value = false
  }
}

function closeDetail() {
  resetReceiptState()
  detailVisible.value = false
  detailLoading.value = false
  detailError.value = ""
  detail.value = null
}

function editNotice() {
  const id = detail.value?.id
  if (!id) return
  closeDetail()
  uni.navigateTo({ url: `/pages/notice/create?id=${id}` })
}

async function reloadDetail() {
  if (!detail.value?.id) return
  const id = detail.value.id
  detailLoading.value = true
  detailError.value = ""
  try {
    const res = await fetchTeacherNotice(id)
    detail.value = res.data || res
  } catch (err) {
    detailError.value = err?.message || "通知详情加载失败"
  } finally {
    detailLoading.value = false
  }
}

// 回执名单的家长关系：guardian 是旧版遗留码（共享枚举没有它），映射为「监护人」；
// 其余未知码若仍是英文 code 就不上屏，避免把内部值直接展示给老师。
function relationLabel(value) {
  const raw = String(value ?? "").trim()
  if (!raw) return ""
  if (raw === "guardian") return "监护人"
  const label = baseRelationLabel(raw)
  return /^[A-Za-z_]+$/.test(label) ? "" : label
}

function formatFileSize(value) {
  const bytes = Number(value || 0)
  if (bytes <= 0) return ""
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function previewAttachment(file) {
  const url = file?.file_url
  if (!url) return
  uni.previewImage({ urls: [url], current: url })
}

let firstShow = true

async function openNoticeDeepLink(options) {
  const id = Number(options?.id)
  if (!Number.isSafeInteger(id) || id <= 0) return
  receiptFrom.value = options?.from === "02" ? "02" : ""
  await openDetail({ id })
  if (detailError.value || Number(detail.value?.id) !== id) return
  const tab = options?.tab === "unconfirmed" && detail.value.need_confirm ? "unconfirmed" : "unread"
  openReceipts(tab)
}

onLoad(async (options) => {
  await loadNotices(true)
  await openNoticeDeepLink(options)
})
onShow(() => {
  // 从「发布通知」返回时刷新列表；首次 onShow 与 onLoad 同时触发，跳过避免重复请求。
  if (firstShow) {
    firstShow = false
    return
  }
  loadNotices(true)
})
onPullDownRefresh(() => loadNotices(true))
onReachBottom(loadMore)
</script>

<template>
  <view class="page">
    <!-- 概要 -->
    <view class="hero">
      <view class="hero-top">
        <view class="hero-copy">
          <text class="hero-title">通知管理</text>
          <text class="hero-sub">发布通知，跟进家长已读与确认</text>
        </view>
        <view class="publish-btn" @click="goCreate">
          <text>发布通知</text>
        </view>
      </view>
      <view v-if="showListOverview" class="hero-stats">
        <view class="hero-stat">
          <text class="hero-num">{{ overviewTotal }}</text>
          <text class="hero-label">通知数</text>
        </view>
        <view class="hero-stat">
          <text class="hero-num">{{ overviewPublished }}</text>
          <text class="hero-label">已发布</text>
        </view>
        <view class="hero-stat">
          <text class="hero-num">{{ avgReadRate === null ? "—" : avgReadRate + "%" }}</text>
          <text class="hero-label">平均已读</text>
        </view>
      </view>
    </view>

    <!-- 筛选 -->
    <view v-if="showListFilters" class="filters">
      <view class="status-row">
        <view
          v-for="tab in statusTabs"
          :key="tab.key"
          class="filter-pill"
          :class="{ active: activeStatus === tab.key }"
          @click="changeStatus(tab.key)"
        >
          <text>{{ tab.label }}</text>
        </view>
      </view>
      <view class="category-row">
        <view
          v-for="item in categories"
          :key="item.key"
          class="category-pill"
          :class="{ active: activeCategory === item.key }"
          @click="changeCategory(item.key)"
        >
          <text>{{ item.label }}</text>
        </view>
      </view>
    </view>

    <view v-if="!loadError" class="list-head">
      <text class="list-count">{{ listCountText }}</text>
      <text v-if="loading && notices.length" class="list-loading">加载中...</text>
    </view>

    <!-- 首屏状态 -->
    <StateBlock
      v-if="loading && notices.length === 0"
      loading
      loading-text="通知加载中..."
    />
    <StateBlock
      v-else-if="loadError && notices.length === 0"
      :error="loadError"
      @retry="loadNotices(true)"
    />
    <view v-else-if="!loading && notices.length === 0" class="list-empty-state">
      <view class="list-empty-mark" aria-hidden="true">·</view>
      <text class="list-empty-title">{{ listEmptyCopy.title }}</text>
      <text class="list-empty-copy">{{ listEmptyCopy.description }}</text>
      <view class="list-empty-action" @click="handleListEmptyAction">{{ listEmptyCopy.actionText }}</view>
    </view>

    <!-- 列表 -->
    <view v-else class="notice-list">
      <view
        v-for="item in notices"
        :key="item.id"
        class="notice-card"
        @click="openDetail(item)"
      >
        <view class="card-top">
          <view class="category-tag" :class="'cat-' + (item.category || 'other')">
            <text>{{ categoryLabel(item) }}</text>
          </view>
          <view class="status-tag" :class="'status-' + statusTone(item)">
            <text>{{ statusMeta(item).label }}</text>
          </view>
          <text class="card-time">{{ formatTime(item.published_at || item.created_at) }}</text>
        </view>

        <text class="card-title">{{ item.title || "未命名通知" }}</text>
        <text class="card-preview">{{ item.content || "" }}</text>

        <view class="card-meta">
          <text
            v-for="name in classNameList(item).slice(0, 2)"
            :key="name"
            class="meta-chip"
          >{{ name }}</text>
          <text v-if="classNameList(item).length > 2" class="meta-chip">
            +{{ classNameList(item).length - 2 }}
          </text>
          <text v-if="item.attachments_count" class="meta-chip">
            {{ item.attachments_count }} 个附件
          </text>
        </view>

        <view v-if="showRead(item)" class="read-row">
          <view class="read-bar">
            <view class="read-fill" :style="{ width: readRate(item) + '%' }" />
          </view>
          <text class="read-text">
            已读 {{ item.read_count || 0 }}/{{ item.total_count || 0 }} · {{ readRate(item) }}%
          </text>
        </view>
        <text v-else class="draft-note">{{ statusNote(item) }}</text>

        <view class="card-foot">
          <text v-if="item.need_confirm" class="confirm-chip">需家长确认</text>
          <text v-else class="confirm-chip is-muted">无需确认</text>
          <text v-if="pendingCount(item)" class="pending-chip">
            {{ pendingCount(item) }} 位待确认
          </text>
          <text class="open-link">查看详情 ›</text>
        </view>
      </view>

      <view v-if="loading && notices.length" class="load-more">
        <text>加载中...</text>
      </view>
      <view v-else-if="!hasMore && notices.length" class="load-more">
        <text>没有更多了</text>
      </view>
    </view>

    <!-- 详情 -->
    <view v-if="detailVisible" class="sheet-mask" @click="closeDetail">
      <view class="sheet" @click.stop>
        <view class="sheet-grab" />
        <scroll-view scroll-y class="sheet-body">
          <view class="sheet-head">
            <view class="sheet-tags">
              <view class="category-tag" :class="'cat-' + (detail?.category || 'other')">
                <text>{{ categoryLabel(detail) }}</text>
              </view>
              <view class="status-tag" :class="'status-' + detailStatus.tone">
                <text>{{ detailStatus.label }}</text>
              </view>
            </view>
            <text class="sheet-title">{{ detail?.title || "通知详情" }}</text>
            <view class="sheet-byline">
              <image
                v-if="detailCreatorAvatar"
                class="sheet-creator-avatar"
                :src="detailCreatorAvatar"
                mode="aspectFill"
              />
              <view v-else class="sheet-creator-avatar sheet-creator-fallback">
                <text>{{ detailCreatorName[0] }}</text>
              </view>
              <text class="sheet-meta">{{ detailClasses }} · {{ detailCreatorName }} · {{ detailTime }}</text>
            </view>
          </view>

          <view v-if="detailLoading" class="sheet-state">
            <text>加载中...</text>
          </view>
          <view v-else-if="detailError" class="sheet-state">
            <text class="sheet-error">{{ detailError }}</text>
            <view class="sheet-retry" @click="reloadDetail">
              <text>重试</text>
            </view>
          </view>
          <template v-else>
            <text class="sheet-content">{{ detail?.content || "" }}</text>

            <view v-if="showDetailStats" class="sheet-stats">
              <view class="sheet-stat">
                <text class="sheet-stat-num">{{ detailStats.read }}</text>
                <text class="sheet-stat-label">已读</text>
              </view>
              <view class="sheet-stat">
                <text class="sheet-stat-num">{{ detailStats.unread }}</text>
                <text class="sheet-stat-label">未读</text>
              </view>
              <view v-if="detail?.need_confirm" class="sheet-stat">
                <text class="sheet-stat-num">{{ detailStats.confirmed }}</text>
                <text class="sheet-stat-label">已确认</text>
              </view>
            </view>
            <view v-if="showDetailStats" class="sheet-progress">
              <view class="sheet-progress-fill" :style="{ width: detailRate + '%' }" />
            </view>
            <view
              v-if="detail?.need_confirm && detailStats.unconfirmed > 0"
              class="sheet-pending"
              @click="openReceipts('unconfirmed')"
            >
              <text class="sheet-pending-text">{{ detailStats.unconfirmed }} 位待确认</text>
              <text class="sheet-pending-arrow">›</text>
            </view>

            <view v-if="detailAttachments.length" class="attachment-list">
              <text class="attachment-title">附件（{{ detailAttachments.length }}）</text>
              <view
                v-for="file in detailAttachments"
                :key="file.id || file.file_url"
                class="attachment-item"
                @click="previewAttachment(file)"
              >
                <text class="attachment-icon">附</text>
                <text class="attachment-name">{{ file.file_name || "附件" }}</text>
                <text v-if="formatFileSize(file.file_size)" class="attachment-size">{{ formatFileSize(file.file_size) }}</text>
                <text class="attachment-open">查看</text>
              </view>
            </view>

            <view v-if="isDraft || isScheduled || canReadStatus" class="sheet-actions">
              <view v-if="isDraft" class="sheet-btn is-primary" @click="editNotice">
                <text>继续编辑</text>
              </view>
              <view v-if="isScheduled" class="sheet-btn is-primary" @click="editNotice">
                <text>编辑定时</text>
              </view>
              <view v-if="Number(detail?.status) === 2" class="sheet-btn is-primary" @click="openShare">
                <text>分享到班级群</text>
              </view>
              <view v-if="canReadStatus" class="sheet-btn is-soft" @click="openReceipts('unread')">
                <text>查看全部回执</text>
              </view>
            </view>

            <text v-if="detailNote" class="sheet-note">{{ detailNote }}</text>
          </template>
        </scroll-view>
        <view class="sheet-close" @click="closeDetail">
          <text>关闭</text>
        </view>
      </view>
    </view>

    <!-- 回执（08b）：同页全屏 overlay，不新增路由 -->
    <view v-if="receiptVisible" class="receipt-page">
      <view class="receipt-head">
        <view class="receipt-back" @click="handleReceiptBack">
          <text>‹</text>
        </view>
        <view class="receipt-head-body">
          <text class="receipt-title">查看回执</text>
          <text class="receipt-sub">{{ detail?.title || "通知" }} · {{ detailClasses }}</text>
        </view>
      </view>

      <view v-if="receiptUnavailable" class="receipt-state">
        <text class="receipt-state-title">还没有回执</text>
        <text class="receipt-state-copy">通知尚未发出，暂无回执。</text>
        <view class="receipt-retry" @click="closeReceipts">
          <text>返回通知详情</text>
        </view>
      </view>
      <template v-else>
      <text v-if="receiptRevoked && !receiptError" class="receipt-revoked">
        已撤回 · 以下为撤回前数据
      </text>

      <view v-if="!receiptError" class="receipt-overview">
        <view class="receipt-stat">
          <text class="receipt-stat-num">{{ receiptCounts.read }}</text>
          <text class="receipt-stat-label">已读</text>
        </view>
        <view class="receipt-stat">
          <text class="receipt-stat-num">{{ receiptCounts.unread }}</text>
          <text class="receipt-stat-label">未读</text>
        </view>
        <view v-if="detail?.need_confirm" class="receipt-stat">
          <text class="receipt-stat-num">{{ receiptCounts.confirmed }}</text>
          <text class="receipt-stat-label">已确认</text>
        </view>
        <text class="receipt-denom">{{ receiptCounts.read + receiptCounts.unread }} 位家长账号</text>
      </view>
      <text v-if="!receiptError" class="receipt-truth">
        仅统计小程序内已读/已确认；班级群转发不计数。
      </text>

      <view v-if="!receiptError" class="receipt-tabs">
        <view
          v-for="tab in receiptTabs"
          :key="tab.key"
          class="receipt-tab"
          :class="{ 'is-active': receiptActiveTab === tab.key }"
          @click="changeReceiptTab(tab.key)"
        >
          <text>{{ tab.label }} {{ tab.count }}</text>
        </view>
      </view>
      <text v-if="receiptHint && !receiptError" class="receipt-hint">{{ receiptHint }}</text>

      <view v-if="!receiptError" class="receipt-search">
        <text class="receipt-search-icon">⌕</text>
        <input
          v-model="receiptKeyword"
          class="receipt-search-input"
          placeholder="搜索家长或幼儿姓名"
          placeholder-class="receipt-search-placeholder"
          confirm-type="search"
          @input="onReceiptSearchInput"
          @confirm="searchReceipts"
        />
        <text v-if="receiptKeyword" class="receipt-search-clear" @click="clearReceiptSearch">清除</text>
      </view>

      <view
        v-if="!receiptError && showReceiptActions"
        class="receipt-actions"
      >
        <view class="receipt-action-buttons">
          <view v-if="showReceiptShare" class="receipt-action is-primary" @click="openShare">
            <text>分享到班级群</text>
          </view>
          <view
            v-if="showReceiptRemindButton"
            class="receipt-action"
            :class="{ 'is-disabled': remindLoading || remindResult }"
            @click="remindUnread"
          >
            <text>{{ receiptRemindLabel }}</text>
          </view>
        </view>
        <text v-if="remindResult" class="receipt-action-note">{{ remindResult.message }}</text>
        <text v-if="remindError" class="receipt-action-error">{{ remindError }}</text>
        <text v-if="receiptActiveTab === 'unconfirmed'" class="receipt-action-note">
          {{ receiptUnconfirmedNote }}
        </text>
      </view>

      <view v-if="receiptError" class="receipt-state">
        <text class="receipt-state-title">回执没有加载出来</text>
        <text class="receipt-state-copy">{{ receiptError }}</text>
        <view class="receipt-retry" @click="reloadReceipts">
          <text>重试</text>
        </view>
      </view>
      <view v-else-if="receiptLoading && !receiptList.length" class="receipt-state">
        <text class="receipt-state-copy">加载中...</text>
      </view>
      <view v-else-if="receiptEmpty" class="receipt-state">
        <text class="receipt-state-title">{{ receiptEmpty.title }}</text>
        <text class="receipt-state-copy">{{ receiptEmpty.copy }}</text>
        <view v-if="receiptEmpty.search" class="receipt-retry" @click="clearReceiptSearch">
          <text>清除搜索</text>
        </view>
      </view>
      <scroll-view
        v-else
        scroll-y
        class="receipt-scroll"
        @scrolltolower="loadMoreReceipts"
      >
        <view
          v-for="row in receiptList"
          :key="row.user_id || row.parent_name"
          class="receipt-row"
        >
          <view class="receipt-avatar">
            <text>{{ (row.parent_name || "家")[0] }}</text>
          </view>
          <view class="receipt-row-body">
            <view class="receipt-row-top">
              <text class="receipt-name">{{ row.parent_name || "家长" }}</text>
              <text v-if="relationLabel(row.relation)" class="receipt-relation">
                {{ relationLabel(row.relation) }}
              </text>
            </view>
            <text class="receipt-student">{{ row.student_name || "幼儿" }}</text>
          </view>
          <view class="receipt-row-state">
            <text class="receipt-row-status" :class="'tone-' + receiptRowState(row).tone">
              {{ receiptRowState(row).label }}
            </text>
            <text class="receipt-row-time">{{ receiptRowState(row).time }}</text>
          </view>
        </view>

        <view v-if="receiptLoading" class="receipt-more">
          <text>加载中...</text>
        </view>
        <view v-else-if="receiptHasMore" class="receipt-more" @click="loadMoreReceipts">
          <text>加载更多</text>
        </view>
        <view v-else class="receipt-more">
          <text>没有更多了</text>
        </view>
      </scroll-view>
      </template>
    </view>

    <!-- 分享预览：跨小程序分享 BLOCKED，只展示卡片与阻塞说明。 -->
    <view v-if="shareVisible" class="share-mask" @click="closeShare">
      <view class="share-sheet" @click.stop>
        <view class="share-handle" />
        <text class="share-title">分享暂不可用</text>
        <view class="share-card">
          <view class="share-cover">
            <image v-if="shareCover" class="share-cover-image" :src="shareCover" mode="aspectFill" />
            <view v-else class="share-cover-fallback">
              <text>{{ categoryLabel(detail) }}</text>
            </view>
          </view>
          <text class="share-card-tag">{{ categoryLabel(detail) }} · {{ shareClasses }}</text>
          <text class="share-card-title">{{ detail?.title || "通知" }}</text>
          <text class="share-card-excerpt">{{ shareExcerpt }}</text>
          <text class="share-card-time">{{ sharePublishedAt }}</text>
          <text class="share-card-foot">养成星球 · {{ detail?.need_confirm ? "需确认收到" : "无需确认" }}</text>
        </view>
        <text class="share-truth">{{ shareBlockedCopy }}</text>
        <view class="share-cancel" @click="closeShare"><text>知道了</text></view>
      </view>
    </view>
  </view>
</template>

<style scoped lang="scss">
.page {
  min-height: 100vh;
  padding: $spacing-lg 28rpx calc(48rpx + env(safe-area-inset-bottom));
  background: $color-bg-page;
  box-sizing: border-box;
}

/* ===== 概要 ===== */
.hero {
  padding: 28rpx;
  border-radius: $border-radius-xl;
  background: $gradient-brand;
  box-shadow: $shadow-md;
}

.hero-top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: $spacing-lg;
}

.hero-copy {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.hero-title {
  font-size: $typography-font-size-3xl;
  font-weight: 700;
  line-height: 1.25;
  color: $color-text-on-brand;
}

.hero-sub {
  margin-top: 4rpx;
  font-size: $typography-font-size-sm;
  line-height: 1.4;
  color: rgba($color-text-on-brand, 0.82);
}

.publish-btn {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 72rpx;
  padding: 0 24rpx;
  border-radius: $border-radius-full;
  background: $color-bg-card;
  box-shadow: $shadow-sm;

  text {
    font-size: $typography-font-size-md;
    font-weight: 600;
    color: $color-brand-primary-dark;
  }
}

.hero-stats {
  display: flex;
  margin-top: 24rpx;
  padding-top: 20rpx;
  border-top: 1rpx solid rgba($color-text-on-brand, 0.24);
}

.hero-stat {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  min-width: 0;
}

.hero-num {
  font-size: $typography-font-size-3xl;
  font-weight: 700;
  line-height: 1.2;
  color: $color-text-on-brand;
}

.hero-label {
  margin-top: 2rpx;
  font-size: $typography-font-size-xs;
  color: rgba($color-text-on-brand, 0.78);
}

/* ===== 筛选 ===== */
.filters {
  margin-top: 22rpx;
}

.status-row {
  display: flex;
  flex-wrap: wrap;
  gap: $spacing-sm;
}

.filter-pill {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 64rpx;
  padding: 0 8rpx;
  border: 1rpx solid $color-border-hairline;
  border-radius: $border-radius-full;
  background: $color-bg-card;

  text {
    font-size: $typography-font-size-sm;
    color: $color-text-muted;
  }

  &.active {
    border-color: $color-brand-primary;
    background: $color-brand-primary-bg;

    text {
      color: $color-brand-primary-dark;
      font-weight: 600;
    }
  }
}

.category-row {
  display: flex;
  flex-wrap: wrap;
  gap: $spacing-sm;
  margin-top: $spacing-sm;
}

.category-pill {
  display: flex;
  align-items: center;
  min-height: 56rpx;
  padding: 0 22rpx;
  border: 1rpx solid $color-border-hairline;
  border-radius: $border-radius-full;
  background: $color-bg-card;

  text {
    font-size: $typography-font-size-sm;
    color: $color-text-body;
  }

  &.active {
    border-color: $color-brand-primary;
    background: $color-brand-primary-bg;

    text {
      color: $color-brand-primary-dark;
      font-weight: 600;
    }
  }
}

.list-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-height: 72rpx;
  margin-top: 4rpx;
}

.list-count {
  font-size: $typography-font-size-sm;
  color: $color-text-muted;
}

.list-loading {
  font-size: $typography-font-size-xs;
  color: $color-text-hint;
}

.list-empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: $spacing-md;
  padding: $spacing-xl;
  text-align: center;
}

.list-empty-mark {
  display: flex;
  align-items: center;
  justify-content: center;
  width: $component-avatar-sm;
  height: $component-avatar-sm;
  border-radius: $border-radius-full;
  background: $color-bg-card;
  color: $color-text-hint;
  font-size: $typography-font-size-3xl;
  font-weight: 700;
}

.list-empty-title {
  font-size: $typography-font-size-md;
  color: $color-text-hint;
}

.list-empty-copy {
  max-width: 100%;
  font-size: $typography-font-size-sm;
  color: $color-text-muted;
  line-height: 1.5;
}

.list-empty-action {
  padding: $spacing-sm $spacing-xl;
  border-radius: $border-radius-full;
  background: $color-brand-primary;
  color: $color-text-on-accent;
  font-size: $typography-font-size-base;
}

/* ===== 列表 ===== */
.notice-list {
  display: flex;
  flex-direction: column;
  gap: $spacing-lg;
}

.notice-card {
  padding: $spacing-lg;
  border: 1rpx solid $color-border-hairline;
  border-radius: $border-radius-xl;
  background: $color-bg-card;
  box-shadow: $shadow-sm;
}

.card-top {
  display: flex;
  align-items: center;
  gap: $spacing-sm;
  flex-wrap: wrap;
}

.category-tag,
.status-tag {
  display: flex;
  align-items: center;
  min-height: 40rpx;
  padding: 0 14rpx;
  border-radius: $border-radius-full;

  text {
    font-size: $typography-font-size-xs;
    font-weight: 600;
    line-height: 1;
  }
}

.cat-homework {
  background: $color-brand-primary-bg;
  text { color: $color-brand-primary-dark; }
}
.cat-bring {
  background: $color-semantic-info-bg;
  text { color: $color-semantic-info; }
}
.cat-activity {
  background: $color-semantic-success-bg;
  text { color: $color-semantic-success; }
}
.cat-health {
  background: $color-semantic-warning-bg;
  text { color: $color-semantic-warning; }
}
.cat-other {
  background: $color-bg-page;
  text { color: $color-text-muted; }
}

.status-published {
  background: $color-semantic-success-bg;
  text { color: $color-semantic-success; }
}
.status-scheduled {
  background: $color-semantic-info-bg;
  text { color: $color-semantic-info; }
}
.status-draft {
  background: $color-bg-page;
  text { color: $color-text-muted; }
}
.status-revoked {
  background: $color-semantic-danger-bg;
  text { color: $color-semantic-danger; }
}

.card-time {
  margin-left: auto;
  font-size: $typography-font-size-xs;
  color: $color-text-hint;
}

.card-title {
  display: block;
  margin-top: 14rpx;
  font-size: $typography-font-size-lg;
  font-weight: 600;
  line-height: 1.4;
  color: $color-text-primary;
}

.card-preview {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  margin-top: 6rpx;
  font-size: $typography-font-size-sm;
  line-height: 1.5;
  color: $color-text-muted;
}

.card-meta {
  display: flex;
  flex-wrap: wrap;
  gap: $spacing-sm;
  margin-top: 12rpx;
}

.meta-chip {
  display: flex;
  align-items: center;
  min-height: 38rpx;
  padding: 0 14rpx;
  border-radius: $border-radius-full;
  background: $color-bg-page;
  font-size: $typography-font-size-xs;
  color: $color-text-body;
}

.read-row {
  display: flex;
  align-items: center;
  gap: $spacing-sm;
  margin-top: 14rpx;
}

.read-bar {
  flex: 1;
  height: 10rpx;
  border-radius: $border-radius-full;
  background: $color-brand-primary-bg;
  overflow: hidden;
}

.read-fill {
  height: 100%;
  border-radius: $border-radius-full;
  background: $color-semantic-success;
}

.read-text {
  flex-shrink: 0;
  font-size: $typography-font-size-xs;
  color: $color-text-muted;
}

.draft-note {
  display: block;
  margin-top: 12rpx;
  font-size: $typography-font-size-xs;
  color: $color-text-hint;
}

.card-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: $spacing-sm;
  margin-top: 14rpx;
  padding-top: 12rpx;
  border-top: 1rpx solid $color-border-hairline;
}

.confirm-chip {
  display: flex;
  align-items: center;
  min-height: 38rpx;
  padding: 0 14rpx;
  border-radius: $border-radius-full;
  background: $color-brand-primary-bg;
  font-size: $typography-font-size-xs;
  color: $color-brand-primary-dark;

  &.is-muted {
    background: $color-bg-page;
    color: $color-text-hint;
  }
}

.pending-chip {
  display: flex;
  align-items: center;
  min-height: 38rpx;
  padding: 0 14rpx;
  border-radius: $border-radius-full;
  background: $color-semantic-warning-bg;
  font-size: $typography-font-size-xs;
  font-weight: 600;
  color: $color-semantic-warning-strong;
}

.open-link {
  font-size: $typography-font-size-xs;
  color: $color-text-muted;
}

.load-more {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 72rpx;
  font-size: $typography-font-size-xs;
  color: $color-text-hint;
}

/* ===== 详情弹层 ===== */
.sheet-mask {
  position: fixed;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  z-index: 100;
  display: flex;
  align-items: flex-end;
  background: rgba(15, 23, 42, 0.42);
}

.sheet {
  width: 100%;
  max-height: 86vh;
  padding: $spacing-sm $spacing-xl calc(24rpx + env(safe-area-inset-bottom));
  border-radius: 32rpx 32rpx 0 0;
  background: $color-bg-card;
  box-sizing: border-box;
}

.sheet-grab {
  width: 72rpx;
  height: 8rpx;
  margin: 0 auto 18rpx;
  border-radius: $border-radius-full;
  background: $color-border-hairline;
}

.sheet-body {
  max-height: 62vh;
}

.sheet-head {
  display: flex;
  flex-direction: column;
  gap: 6rpx;
}

.sheet-tags {
  display: flex;
  flex-wrap: wrap;
  gap: $spacing-sm;
}

.sheet-title {
  margin-top: 8rpx;
  font-size: $typography-font-size-2xl;
  font-weight: 700;
  line-height: 1.4;
  color: $color-text-primary;
}

.sheet-byline {
  display: flex;
  align-items: center;
  gap: $spacing-sm;
  margin-top: $spacing-xs;
}

.sheet-creator-avatar {
  flex: none;
  width: $component-avatar-sm;
  height: $component-avatar-sm;
  border-radius: $border-radius-full;
  background: $color-brand-primary-bg;
}

.sheet-creator-fallback {
  display: flex;
  align-items: center;
  justify-content: center;

  text {
    font-size: $typography-font-size-sm;
    font-weight: 600;
    color: $color-brand-primary-dark;
  }
}

.sheet-meta {
  font-size: $typography-font-size-sm;
  color: $color-text-muted;
}

.sheet-content {
  display: block;
  margin-top: 18rpx;
  font-size: $typography-font-size-md;
  line-height: 1.65;
  color: $color-text-body;
  white-space: pre-wrap;
}

.sheet-stats {
  display: flex;
  margin-top: 18rpx;
  padding: 18rpx 8rpx;
  border-radius: $border-radius-xl;
  background: $color-brand-primary-bg;
}

.sheet-stat {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
}

.sheet-stat-num {
  font-size: $typography-font-size-xl;
  font-weight: 700;
  color: $color-text-primary;
}

.sheet-stat-label {
  margin-top: 2rpx;
  font-size: $typography-font-size-xs;
  color: $color-text-muted;
}

.sheet-progress {
  height: 10rpx;
  margin-top: 10rpx;
  border-radius: $border-radius-full;
  background: $color-brand-primary-bg;
  overflow: hidden;
}

.sheet-progress-fill {
  height: 100%;
  border-radius: $border-radius-full;
  background: $color-semantic-success;
}

.sheet-pending {
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-height: 64rpx;
  padding: 0 $spacing-md;
  margin-top: 12rpx;
  border-radius: $border-radius-lg;
  background: $color-semantic-warning-bg;
}

.sheet-pending-text {
  font-size: $typography-font-size-sm;
  font-weight: 600;
  color: $color-semantic-warning-strong;
}

.sheet-pending-arrow {
  font-size: $typography-font-size-lg;
  color: $color-semantic-warning-strong;
}

.attachment-list {
  margin-top: 18rpx;
}

.attachment-title {
  display: block;
  margin-bottom: $spacing-sm;
  font-size: $typography-font-size-sm;
  font-weight: 600;
  color: $color-text-primary;
}

.attachment-item {
  display: flex;
  align-items: center;
  gap: $spacing-sm;
  min-height: 64rpx;
  padding: 0 $spacing-md;
  margin-bottom: $spacing-sm;
  border-radius: $border-radius-lg;
  background: $color-bg-page;
}

.attachment-icon {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 36rpx;
  height: 36rpx;
  border-radius: $border-radius-sm;
  background: $color-brand-primary-bg;
  font-size: $typography-font-size-xs;
  color: $color-brand-primary-dark;
}

.attachment-name {
  flex: 1;
  min-width: 0;
  font-size: $typography-font-size-sm;
  color: $color-text-body;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sheet-actions {
  display: flex;
  gap: $spacing-sm;
  margin-top: 18rpx;
}

.sheet-btn {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 80rpx;
  padding: 0 8rpx;
  border-radius: $border-radius-full;

  text {
    font-size: $typography-font-size-md;
    font-weight: 600;
    line-height: 1.2;
    text-align: center;
  }

  &.is-soft {
    background: $color-brand-primary-bg;
    text { color: $color-brand-primary-dark; }
  }

  &.is-primary {
    background: $color-brand-primary-dark;
    text { color: $color-text-on-brand; }
  }
}

/* ===== 回执 overlay ===== */
.receipt-page {
  position: fixed;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  z-index: 200;
  display: flex;
  flex-direction: column;
  padding: $spacing-lg $component-page-padding-x calc(16rpx + env(safe-area-inset-bottom));
  background: $color-bg-page;
  box-sizing: border-box;
}

.receipt-head {
  display: flex;
  align-items: center;
  gap: $spacing-md;
}

.receipt-back {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 64rpx;
  height: 64rpx;
  border-radius: $border-radius-full;
  background: $color-bg-card;
  box-shadow: $shadow-sm;

  text {
    margin-top: -6rpx;
    font-size: 48rpx;
    line-height: 1;
    color: $color-text-primary;
  }
}

.receipt-head-body {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.receipt-title {
  font-size: $typography-font-size-xl;
  font-weight: 700;
  color: $color-text-primary;
}

.receipt-sub {
  margin-top: 2rpx;
  font-size: $typography-font-size-xs;
  color: $color-text-muted;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 对齐 08b 设计稿的 sage-soft 撤回横幅；无专用 token，取语义成功浅底作中性档。 */
.receipt-revoked {
  display: block;
  margin-top: $spacing-md;
  padding: $spacing-md $spacing-lg;
  border-radius: $border-radius-sm;
  background: $color-semantic-success-bg-subtle;
  font-size: $typography-font-size-xs;
  line-height: 1.5;
  color: $color-text-body;
}

.receipt-overview {
  display: flex;
  align-items: center;
  gap: $spacing-md;
  margin-top: $spacing-lg;
  padding: 22rpx 8rpx;
  border-radius: $border-radius-xl;
  background: $color-bg-card;
  box-shadow: $shadow-sm;
}

.receipt-stat {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
}

.receipt-stat-num {
  font-size: $typography-font-size-2xl;
  font-weight: 700;
  color: $color-text-primary;
}

.receipt-stat-label {
  margin-top: 2rpx;
  font-size: $typography-font-size-xs;
  color: $color-text-muted;
}

.receipt-denom {
  padding-right: $spacing-md;
  font-size: $typography-font-size-xs;
  color: $color-text-hint;
  text-align: right;
}

.receipt-truth {
  margin-top: 10rpx;
  font-size: $typography-font-size-xs;
  line-height: 1.5;
  color: $color-text-hint;
}

.receipt-tabs {
  display: flex;
  gap: $spacing-xs;
  margin-top: $spacing-lg;
  padding: 6rpx;
  border-radius: $border-radius-full;
  background: $color-bg-card;
}

.receipt-tab {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 64rpx;
  border-radius: $border-radius-full;

  text {
    font-size: $typography-font-size-sm;
    color: $color-text-muted;
  }

  &.is-active {
    background: $color-brand-primary-dark;
    text { color: $color-text-on-brand; font-weight: 600; }
  }
}

.receipt-hint {
  margin-top: $spacing-sm;
  font-size: $typography-font-size-xs;
  line-height: 1.5;
  color: $color-semantic-warning-strong;
}

.receipt-scroll {
  flex: 1;
  height: 0;
  margin-top: $spacing-sm;
}

.receipt-row {
  display: flex;
  align-items: center;
  gap: $spacing-md;
  min-height: 120rpx;
  padding: 14rpx $spacing-md;
  margin-bottom: $spacing-sm;
  border-radius: $border-radius-lg;
  background: $color-bg-card;
  box-shadow: $shadow-sm;
}

.receipt-avatar {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 64rpx;
  height: 64rpx;
  border-radius: $border-radius-full;
  background: $color-brand-primary-bg;
  font-size: $typography-font-size-sm;
  color: $color-brand-primary-dark;
}

.receipt-row-body {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.receipt-row-top {
  display: flex;
  align-items: center;
  gap: $spacing-xs;
}

.receipt-name {
  font-size: $typography-font-size-md;
  font-weight: 600;
  color: $color-text-primary;
}

.receipt-relation {
  padding: 0 10rpx;
  border-radius: $border-radius-full;
  background: $color-bg-page;
  font-size: $typography-font-size-xs;
  color: $color-text-muted;
}

.receipt-student {
  margin-top: 4rpx;
  font-size: $typography-font-size-xs;
  color: $color-text-muted;
}

.receipt-row-state {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  flex-shrink: 0;
}

.receipt-row-status {
  font-size: $typography-font-size-xs;
  font-weight: 600;

  &.tone-unread { color: $color-text-hint; }
  &.tone-pending { color: $color-semantic-warning-strong; }
  &.tone-confirmed { color: $color-semantic-success; }
  &.tone-read { color: $color-text-muted; }
}

.receipt-row-time {
  margin-top: 4rpx;
  font-size: $typography-font-size-xs;
  color: $color-text-hint;
}

.receipt-more {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 80rpx;
  font-size: $typography-font-size-xs;
  color: $color-text-hint;
}

.receipt-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: $spacing-sm;
  padding: 120rpx 0;
  text-align: center;
}

.receipt-state-title {
  font-size: $typography-font-size-lg;
  font-weight: 600;
  color: $color-text-primary;
}

.receipt-state-copy {
  font-size: $typography-font-size-sm;
  line-height: 1.5;
  color: $color-text-muted;
}

.receipt-retry {
  margin-top: $spacing-sm;
  padding: $spacing-sm 28rpx;
  border-radius: $border-radius-full;
  background: $color-brand-primary-bg;

  text {
    font-size: $typography-font-size-sm;
    color: $color-brand-primary-dark;
  }
}

.attachment-size {
  flex: none;
  font-size: $typography-font-size-xs;
  color: $color-text-hint;
}

.attachment-open {
  flex: none;
  font-size: $typography-font-size-xs;
  font-weight: 600;
  color: $color-brand-primary-dark;
}

.receipt-search {
  display: flex;
  align-items: center;
  gap: $spacing-sm;
  margin-top: $spacing-md;
  padding: 0 $spacing-md;
  min-height: $component-input-height;
  border-radius: $component-input-radius;
  background: $color-bg-card;
  box-shadow: $shadow-sm;
}

.receipt-search-icon {
  font-size: $typography-font-size-xl;
  line-height: 1;
  color: $color-text-hint;
}

.receipt-search-input {
  flex: 1;
  min-width: 0;
  height: $component-input-height;
  font-size: $typography-font-size-base;
  color: $color-text-primary;
}

.receipt-search-placeholder {
  color: $color-text-hint;
}

.receipt-search-clear {
  flex: none;
  padding: $spacing-xs $spacing-sm;
  font-size: $typography-font-size-xs;
  color: $color-brand-primary-dark;
}

.receipt-actions {
  margin-top: $spacing-md;
  padding: $spacing-md;
  border-radius: $border-radius-lg;
  background: $color-bg-card;
  box-shadow: $shadow-sm;
}

.receipt-action-buttons {
  display: flex;
  gap: $spacing-sm;
}

.receipt-action {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 80rpx;
  padding: 0 $spacing-sm;
  border-radius: $border-radius-full;
  background: $color-brand-primary-bg;

  text {
    font-size: $typography-font-size-sm;
    font-weight: 600;
    color: $color-brand-primary-dark;
  }

  &.is-primary {
    background: $color-brand-primary-dark;
    text { color: $color-text-on-brand; }
  }

  &.is-disabled {
    opacity: 0.55;
  }
}

.receipt-action-note,
.receipt-action-error {
  display: block;
  margin-top: $spacing-sm;
  font-size: $typography-font-size-xs;
  line-height: 1.5;
  color: $color-text-muted;
}

.receipt-action-error {
  color: $color-semantic-danger;
}

.share-mask {
  position: fixed;
  inset: 0;
  z-index: 300;
  display: flex;
  align-items: flex-end;
  background: rgba($color-text-primary, 0.45);
}

.share-sheet {
  width: 100%;
  padding: $spacing-lg $component-page-padding-x calc($spacing-lg + env(safe-area-inset-bottom));
  border-radius: $border-radius-2xl $border-radius-2xl 0 0;
  background: $color-bg-card;
  box-shadow: $shadow-lg;
  box-sizing: border-box;
}

.share-handle {
  width: 72rpx;
  height: 8rpx;
  margin: 0 auto $spacing-md;
  border-radius: $border-radius-full;
  background: $color-border-hairline;
}

.share-title {
  display: block;
  margin-bottom: $spacing-md;
  font-size: $typography-font-size-xl;
  font-weight: 600;
  color: $color-text-primary;
  text-align: center;
}

.share-card {
  padding: $component-card-padding;
  border-radius: $component-card-radius;
  background: $color-bg-page;
  box-shadow: $shadow-sm;
}

.share-cover {
  height: 240rpx;
  margin: -$component-card-padding -$component-card-padding $spacing-md;
  border-radius: $component-card-radius $component-card-radius 0 0;
  overflow: hidden;
  background: $gradient-brand-soft;
}

.share-cover-image {
  width: 100%;
  height: 100%;
}

.share-cover-fallback {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 100%;

  text {
    font-size: $typography-font-size-2xl;
    font-weight: 700;
    color: $color-brand-primary-dark;
  }
}

.share-card-tag,
.share-card-foot {
  display: block;
  font-size: $typography-font-size-xs;
  line-height: 1.5;
  color: $color-text-muted;
}

.share-card-title {
  display: block;
  margin-top: $spacing-sm;
  font-size: $typography-font-size-xl;
  font-weight: 600;
  line-height: 1.5;
  color: $color-text-primary;
}

.share-card-excerpt {
  display: block;
  margin-top: $spacing-sm;
  font-size: $typography-font-size-base;
  line-height: 1.7;
  color: $color-text-body;
}

.share-card-time {
  display: block;
  margin-top: $spacing-sm;
  font-size: $typography-font-size-xs;
  line-height: 1.5;
  color: $color-text-hint;
}

.share-card-foot {
  margin-top: $spacing-lg;
}

.share-truth {
  display: block;
  margin-top: $spacing-md;
  font-size: $typography-font-size-xs;
  line-height: 1.5;
  color: $color-semantic-warning-strong;
  text-align: center;
}

.share-cancel {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  min-height: 88rpx;
  margin-top: $spacing-md;
  border-radius: $border-radius-full;
  background: $color-bg-page;
  color: $color-text-body;
  font-size: $typography-font-size-base;
  font-weight: 600;
}

.share-cancel::after {
  border: none;
}

.sheet-note {
  display: block;
  margin-top: 14rpx;
  font-size: $typography-font-size-xs;
  line-height: 1.5;
  color: $color-text-hint;
}

.sheet-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: $spacing-sm;
  padding: 48rpx 0;
  font-size: $typography-font-size-sm;
  color: $color-text-muted;
}

.sheet-error {
  color: $color-semantic-danger;
}

.sheet-retry {
  padding: $spacing-sm 28rpx;
  border-radius: $border-radius-full;
  background: $color-brand-primary-bg;

  text {
    font-size: $typography-font-size-sm;
    color: $color-brand-primary-dark;
  }
}

.sheet-close {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 80rpx;
  margin-top: 12rpx;
  border: 1rpx solid $color-border-hairline;
  border-radius: $border-radius-full;

  text {
    font-size: $typography-font-size-md;
    color: $color-text-body;
  }
}
</style>
