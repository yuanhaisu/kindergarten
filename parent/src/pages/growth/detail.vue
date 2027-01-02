<script setup>
import { computed, ref } from "vue"
import { onLoad, onShow, onUnload } from "@dcloudio/uni-app"
import {
  fetchGrowthDetail,
  likeGrowth,
  unlikeGrowth,
  fetchGrowthComments,
  postGrowthComment
} from "@/api/parent-growth"
import { fetchParentHomeOverview } from "@/api/parent-home"
import { canWriteModule, getModuleAccess, loadEntitlements, watchModuleBoundary } from "@/utils/entitlements"
import { getCurrentStudentId, syncCurrentStudentFromOverview } from "@/utils/currentStudent"
import { formatCommentTime, formatClock, formatDateLabel, formatDayGroupLabel } from "@/utils/time"
import { relationLabel } from "@/utils/relation"
import DnaPage from "@/dna/DnaPage.vue"
import DnaCard from "@/dna/DnaCard.vue"
import DnaButton from "@/dna/DnaButton.vue"
import DnaStateBlock from "@/dna/DnaStateBlock.vue"
import { createMediaErrorHandler } from "@/utils/mediaRefresh"
import { parentSession } from "@/utils/dedicatedSession.mjs"
const onMediaError = createMediaErrorHandler(() => (logId.value ? refreshDetailMedia() : undefined))

const logId = ref(0)
const detail = ref({})
const comments = ref([])
const loading = ref(false)
const hasLoaded = ref(false)
const loadError = ref("")
const retrying = ref(false)
const posting = ref(false)
const commentText = ref("")
const replyTo = ref(null)
const inputFocused = ref(false)
const composerOpen = ref(false)
const entVersion = ref(0)
const moduleState = computed(() => {
  entVersion.value
  return getModuleAccess("growth").state
})
const accessEnded = ref(false)
const canWrite = computed(() => {
  entVersion.value
  return !accessEnded.value && canWriteModule("growth")
})
const readOnly = computed(() => moduleState.value === "expired")
const unavailable = computed(() => moduleState.value === "unpurchased")
let loadSeq = 0

function clearRestrictedContent() {
  loadSeq += 1
  detail.value = {}
  comments.value = []
  hasLoaded.value = false
  loading.value = false
  loadError.value = ""
  retrying.value = false
  posting.value = false
  commentText.value = ""
  replyTo.value = null
  composerOpen.value = false
  inputFocused.value = false
  previewOpen.value = false
  previewIndex.value = 0
  likePending.value = false
  commentPage.value = 1
  hasMoreComments.value = false
  rootCommentTotal.value = 0
  loadingMore.value = false
}

function syncEntitlementView() {
  if (accessEnded.value) return
  entVersion.value += 1
  if (unavailable.value) clearRestrictedContent()
  boundaryWatch.restart()
}

const boundaryWatch = watchModuleBoundary("growth", syncEntitlementView)

// 服务端分页只切顶层（回复随所属顶层返回）：首屏 20 条，加载更多只追加下一页顶层。
const COMMENT_PAGE_SIZE = 20
const commentPage = ref(1)
const hasMoreComments = ref(false)
const rootCommentTotal = ref(0)
const loadingMore = ref(false)

// ---- 照片点名筛选（design D7）：默认「只看我的孩子」 ----
const myStudentId = ref(getCurrentStudentId())
const onlyMine = ref(true)
// 个体记录（发给指定学生）不做筛选——照片本就属于这些孩子，仅呈现标识
const isClassRecord = computed(() => detail.value.target_type !== 2)
// 无当前孩子 id 时无法筛选：退化为「看全部」，不展示切换
const canFilter = computed(() => isClassRecord.value && !!myStudentId.value)

const isInitialLoading = computed(() => loading.value && !hasLoaded.value)
const showError = computed(() => Boolean(loadError.value) && !hasLoaded.value)
function isValidGrowthId(id) {
  return Number.isSafeInteger(id) && id > 0
}
function returnToGrowth() {
  uni.switchTab({ url: "/pages/growth/index" })
}

const canRetry = computed(() => isValidGrowthId(logId.value))
const locked = computed(() => accessEnded.value || unavailable.value || isInitialLoading.value || showError.value)

const creatorName = computed(() => detail.value.creator?.nickname || "老师")
const recordClock = computed(() => formatClock(detail.value.created_at))
const recordOverline = computed(() => {
  const day = formatDayGroupLabel(detail.value.date)
  const date = formatDateLabel(detail.value.date)
  return [day, day !== date ? date : "", creatorName.value].filter(Boolean).join(" · ")
})

// 当日状态：任一字段有值才渲染整行，缺项显示「—」而不是 0
const RATING = ["", "差", "中", "好"]

function ratingLabel(v) {
  return RATING[v] || "—"
}

const dayStatus = computed(() => {
  const d = detail.value
  const hasAny =
    Boolean(d.breakfast_rating) || Boolean(d.lunch_rating) || Boolean(d.nap_duration) || Boolean(d.morning_mood)
  if (!hasAny) return []
  return [
    { key: "breakfast", label: "早餐", value: ratingLabel(d.breakfast_rating) },
    { key: "lunch", label: "午餐", value: ratingLabel(d.lunch_rating) },
    { key: "nap", label: "午睡", value: d.nap_duration ? `${d.nap_duration}分钟` : "—" },
    { key: "mood", label: "情绪", value: ratingLabel(d.morning_mood) }
  ]
})

const tags = computed(() =>
  Array.isArray(detail.value.performance_tags) ? detail.value.performance_tags.filter(Boolean) : []
)

function isVideo(m) {
  return m && m.file_type === "video"
}

function isMyPhoto(m) {
  return (m.student_ids || []).includes(myStudentId.value)
}

const allMedia = computed(() => (Array.isArray(detail.value.media) ? detail.value.media : []))

// 筛选只作用于展示，不改变服务端数据；个体记录直接全量展示
function inFilter(media) {
  if (!canFilter.value || !onlyMine.value) return true
  return isMyPhoto(media)
}

const photos = computed(() => allMedia.value.filter(m => !isVideo(m) && inFilter(m)))
const videos = computed(() => allMedia.value.filter(m => isVideo(m) && inFilter(m)))
const heroPhoto = computed(() => photos.value[0] || null)
const galleryPhotos = computed(() => photos.value.slice(1))
const mediaEmpty = computed(
  () => allMedia.value.length > 0 && photos.value.length === 0 && videos.value.length === 0
)

// 标题与互动栏统一用服务端顶层评论数（root_total），不再数已加载数组；
// 否则分页后「评论 (20)」会把「其实有 36 条」说成 20 条。
const commentCount = computed(() => rootCommentTotal.value)

const sendDisabled = computed(() => locked.value || !canWrite.value || posting.value || !commentText.value.trim())

// 存储无当前孩子时自愈一次（与首页/成长列表同入口），保证筛选与服务端视角一致
async function ensureCurrentStudent() {
  if (myStudentId.value) return
  try {
    const res = await fetchParentHomeOverview(null)
    if (accessEnded.value) return
    syncCurrentStudentFromOverview(res.data)
    if (accessEnded.value) return
    myStudentId.value = getCurrentStudentId()
  } catch (err) {
    // 自愈失败不阻断浏览：退化为看全部
    console.warn("[growth-detail] resolve student failed:", err?.message || err)
  }
}

async function loadData(id, { refreshEntitlements = true } = {}) {
  const seq = ++loadSeq
  loading.value = true
  loadError.value = ""
  try {
    if (refreshEntitlements) {
      await loadEntitlements(true).finally(syncEntitlementView)
    }
    if (seq !== loadSeq) return
    if (unavailable.value) {
      clearRestrictedContent()
      return
    }
    await ensureCurrentStudent()
    if (seq !== loadSeq || unavailable.value) return
    const [d, c] = await Promise.all([
      fetchGrowthDetail(id, myStudentId.value || undefined),
      fetchGrowthComments(id, { page: 1, page_size: COMMENT_PAGE_SIZE })
    ])
    if (seq !== loadSeq || unavailable.value) return
    detail.value = d.data || {}
    comments.value = applyCommentPage(c.data)
    commentPage.value = 1
    hasLoaded.value = true
  } catch (err) {
    if (seq !== loadSeq) return
    // http.js 已弹过全局 toast，这里只负责页面级错误态，不重复提示
    console.warn("[growth-detail] load failed:", err?.message || err)
    loadError.value = "这条记录加载失败"
  } finally {
    if (seq === loadSeq) loading.value = false
  }
}

// 签名 URL 过期只重取媒体与作者头像；评论分页和点赞状态保持当前快照。
async function refreshDetailMedia() {
  if (!logId.value || unavailable.value) return
  const seq = loadSeq
  try {
    const res = await fetchGrowthDetail(logId.value, myStudentId.value || undefined)
    if (seq !== loadSeq || unavailable.value) return
    const next = res.data || {}
    const photoId = previewImages.value[previewIndex.value]?.id
    detail.value = {
      ...detail.value,
      media: Array.isArray(next.media) ? next.media : [],
      ...(next.creator ? { creator: next.creator } : {})
    }
    if (previewOpen.value) {
      const index = previewImages.value.findIndex(item => item.id === photoId)
      if (photoId == null || index < 0) closePreview()
      else previewIndex.value = index
    }
  } catch (err) {
    console.warn("[growth-detail] media refresh failed:", err?.message || err)
  }
}

async function handleRetry() {
  if (loading.value || !canRetry.value) return
  retrying.value = true
  await loadData(logId.value)
  retrying.value = false
  if (loadError.value) {
    uni.showToast({ title: "仍无法加载，请稍后再试", icon: "none" })
  } else {
    uni.showToast({ title: "已重新加载", icon: "none" })
  }
}

// list 只含当前页顶层；total 含回复，root_total 是顶层数（标题计数口径）。
function applyCommentPage(data) {
  const list = Array.isArray(data?.list) ? data.list : []
  const rootTotal = data?.root_total
  rootCommentTotal.value = typeof rootTotal === "number" ? rootTotal : list.length
  hasMoreComments.value = data?.has_more === true
  return list
}

async function loadMoreComments() {
  if (locked.value || loadingMore.value || !hasMoreComments.value) return
  const seq = loadSeq
  loadingMore.value = true
  try {
    const nextPage = commentPage.value + 1
    const res = await fetchGrowthComments(logId.value, {
      page: nextPage,
      page_size: COMMENT_PAGE_SIZE
    })
    if (seq !== loadSeq || unavailable.value) return
    // 追加而非替换：已加载的顶层评论不能因为翻页被丢弃。
    comments.value = comments.value.concat(applyCommentPage(res.data))
    commentPage.value = nextPage
  } catch (err) {
    // http.js 已提示；保留已加载内容与游标，用户可再次点击重试。
    console.warn("[growth-detail] load more comments failed:", err?.message || err)
  } finally {
    loadingMore.value = false
  }
}

function hasComment(id) {
  return comments.value.some(
    comment => comment.id === id || (comment.replies || []).some(reply => reply.id === id)
  )
}

// 发评论/回复后重取已加载的每一页再拼接，不能只重置到第 1 页丢掉后续页。
// 新顶层评论按 created_at ASC 排在末尾：先补到它应落的页，再兜底轮询直到看见。
async function refreshComments(focusId, focusIsRoot = false) {
  const seq = loadSeq
  try {
    const pageCount = Math.max(
      1,
      commentPage.value,
      focusIsRoot && focusId ? Math.ceil((rootCommentTotal.value + 1) / COMMENT_PAGE_SIZE) : 1
    )
    const responses = await Promise.all(
      Array.from({ length: pageCount }, (_, index) =>
        fetchGrowthComments(logId.value, { page: index + 1, page_size: COMMENT_PAGE_SIZE })
      )
    )
    if (seq !== loadSeq || unavailable.value) return
    let list = []
    responses.forEach(res => {
      list = list.concat(applyCommentPage(res.data))
    })
    comments.value = list
    // 本轮实际取了 1..pageCount（可能为了新评论多取一页），游标必须跟上，否则下次加载会重取该页。
    commentPage.value = pageCount

    let page = pageCount
    while (focusId && !hasComment(focusId) && hasMoreComments.value) {
      page += 1
      const res = await fetchGrowthComments(logId.value, {
        page,
        page_size: COMMENT_PAGE_SIZE
      })
      if (seq !== loadSeq || unavailable.value) return
      const next = applyCommentPage(res.data)
      if (!next.length) break
      comments.value = comments.value.concat(next)
      commentPage.value = page
    }
  } catch (err) {
    console.warn("[growth-detail] refresh comments failed:", err?.message || err)
  }
}

// 同一记录在途时忽略后续点击：双击会并发发两个点赞/取消请求，
// 先返回的 500 会弹「操作失败」，与最终状态矛盾。
const likePending = ref(false)

async function handleLike() {
  if (locked.value || !canWriteModule("growth") || likePending.value) return
  const seq = loadSeq
  likePending.value = true
  try {
    const r = detail.value.is_liked
      ? await unlikeGrowth(detail.value.id)
      : await likeGrowth(detail.value.id)
    if (seq !== loadSeq || unavailable.value) return
    const next = r?.data?.is_liked
    // 缺少布尔值时不静默翻转 —— 宁可报错也不把未知状态当取消点赞。
    if (typeof next !== "boolean") throw new Error("点赞状态未更新")
    detail.value = { ...detail.value, is_liked: next }
    if (typeof r?.data?.likes_count === "number") {
      detail.value = { ...detail.value, likes_count: r.data.likes_count }
    }
  } catch (err) {
    // 不做乐观翻转：失败时本地仍是服务端已确认的状态，无需回滚。
    console.warn("[growth-detail] like failed:", err?.message || err)
    uni.showToast({ title: err?.message || "操作失败", icon: "none" })
  } finally {
    likePending.value = false
  }
}

function focusInput() {
  if (locked.value || !canWriteModule("growth")) return
  composerOpen.value = true
  inputFocused.value = true
}

function closeComposer() {
  if (posting.value) return
  composerOpen.value = false
  inputFocused.value = false
}

function startReply(comment) {
  if (locked.value || !canWriteModule("growth")) return
  replyTo.value = { id: comment.id, name: comment.user?.nickname || "这条评论" }
  composerOpen.value = true
  inputFocused.value = true
}

function onCommentInput(event) {
  if (locked.value || !canWriteModule("growth")) return
  commentText.value = event.detail.value
}

function cancelReply() {
  replyTo.value = null
}

async function submitComment() {
  if (!canWriteModule("growth") || sendDisabled.value) return
  const text = commentText.value.trim()
  if (!text) return
  const seq = loadSeq
  posting.value = true
  try {
    const isRootComment = !replyTo.value
    const created = await postGrowthComment(logId.value, {
      content: text,
      parent_id: replyTo.value ? replyTo.value.id : null
    })
    if (seq !== loadSeq || unavailable.value) return
    commentText.value = ""
    replyTo.value = null
    composerOpen.value = false
    inputFocused.value = false
    uni.showToast({ title: "评论成功", icon: "success" })
    // 与服务端同口径：重取已加载页（created_at ASC），新评论落在末尾
    await refreshComments(created?.data?.id, isRootComment)
  } catch (err) {
    // 失败保留输入内容，http.js 已提示错误
    console.warn("[growth-detail] post comment failed:", err?.message || err)
  } finally {
    posting.value = false
  }
}

// 关系标签：nickname 里已含孩子名（如「乐乐妈妈」）时不再重复拼 student_name。
// 共享枚举覆盖 9 码（含外公/外婆/叔叔/阿姨）；未知码 fallback 为空串，保持不渲染。
function relationText(user) {
  const label = relationLabel(user?.relation, "")
  if (!label) return ""
  const nickname = String(user?.nickname || "")
  const studentName = String(user?.student_name || "")
  return studentName && !nickname.includes(studentName) ? `${studentName}的${label}` : label
}

// 专属版隐去作者资料后，评论和回复都不推断身份。
function commentName(user) {
  const name = String(user?.nickname || "")
  return parentSession ? name.trim() || "评论者" : name || "家长"
}

function commentAvatarText(user) {
  return commentName(user).slice(0, 1)
}

function commentAvatarTone(user) {
  return user?.id === detail.value.creator?.id || !user?.relation ? "sage" : "clay"
}

// 徽章配色按 color_kind 映射到 design token 语义色（design D3）
function badgeKind(badge) {
  return badge && badge.color_kind === "warning" ? "warning" : "info"
}

// ---- 照片弹层：在当前筛选结果内翻页 ----
const previewOpen = ref(false)
const previewIndex = ref(0)
const previewImages = computed(() => photos.value)

function openPreview(idx) {
  if (locked.value || !photos.value.length) return
  previewIndex.value = idx
  previewOpen.value = true
}

function closePreview() {
  previewOpen.value = false
}

function stepPreview(delta) {
  const total = previewImages.value.length
  if (total < 2) return
  const next = previewIndex.value + delta
  if (next < 0 || next >= total) return
  previewIndex.value = next
}

function onPreviewChange(e) {
  const current = Number(e?.detail?.current)
  if (Number.isInteger(current)) previewIndex.value = current
}

onLoad((opts) => {
  if (accessEnded.value) return
  uni.setNavigationBarTitle({ title: "成长时光" })
  const id = Number(opts?.id)
  if (!isValidGrowthId(id)) {
    logId.value = 0
    loadError.value = "这条记录加载失败"
    return
  }
  logId.value = id
  loadData(id)
})

onShow(() => {
  if (accessEnded.value) return
  const wasUnavailable = unavailable.value
  loadEntitlements(true).finally(() => {
    syncEntitlementView()
    // 首次 onLoad 和 onShow 都会核验授权。已有读取在途或已经恢复时，不再重复读取详情和评论。
    if (wasUnavailable && !unavailable.value && logId.value && !loading.value && !hasLoaded.value) {
      loadData(logId.value, { refreshEntitlements: false })
    }
  })
})

const stopMedia = parentSession?.onMediaInvalidated(() => {
  accessEnded.value = true
  boundaryWatch.stop()
  clearRestrictedContent()
  logId.value = 0
  myStudentId.value = null
})
onUnload(() => {
  stopMedia?.()
  boundaryWatch.stop()
})

// 微信只合并本次渲染提交的数据。离开授权范围时必须交付空数组，连同隐藏的旧字段一起撤下。
const recordViews = computed(() => accessEnded.value || !hasLoaded.value || unavailable.value || showError.value ? [] : [{
  heroPhoto: heroPhoto.value,
  recordClock: recordClock.value,
  myStudentId: myStudentId.value,
  detail: detail.value,
  creatorName: creatorName.value,
  recordOverline: recordOverline.value,
  dayStatus: dayStatus.value,
  tags: tags.value,
  allMedia: allMedia.value,
  galleryPhotos: galleryPhotos.value,
  videos: videos.value,
  commentCount: commentCount.value,
  comments: comments.value
}])
const composerViews = computed(() => !composerOpen.value || !canWrite.value ? [] : [{
  replyTo: replyTo.value,
  commentText: commentText.value
}])
const previewViews = computed(() => !previewOpen.value || accessEnded.value ? [] : [{
  previewImages: previewImages.value
}])
const actionViews = computed(() => !hasLoaded.value || showError.value || unavailable.value || accessEnded.value ? [] : [{
  detail: detail.value,
  commentCount: commentCount.value
}])
</script>

<template>
  <DnaPage bottom-space="120rpx">
    <!-- ===== 加载：整页骨架 ===== -->
    <view v-if="isInitialLoading" class="skeleton dna-skeleton">
      <view class="sk-card">
        <view class="sk-author">
          <view class="sk sk-avatar" />
          <view class="sk-lines">
            <view class="sk sk-line sk-line--two" />
            <view class="sk sk-line sk-line--one" />
          </view>
        </view>
        <view class="sk-status">
          <view v-for="i in 4" :key="i" class="sk-stat">
            <view class="sk sk-mini" />
          </view>
        </view>
      </view>
      <view class="sk-card">
        <view class="sk-body">
          <view class="sk sk-line" />
          <view class="sk sk-line sk-line--nine" />
          <view class="sk sk-line sk-line--three" />
        </view>
        <view class="sk-photo-grid">
          <view v-for="i in 6" :key="i" class="sk sk-photo" />
        </view>
        <view class="sk-actions">
          <view class="sk sk-line sk-line--two" />
          <view class="sk sk-line sk-line--two" />
        </view>
      </view>
      <view class="sk-card sk-comment-card">
        <view class="sk sk-line sk-line--three" />
        <view class="sk-comment">
          <view class="sk sk-line sk-line--four" />
          <view class="sk sk-line sk-line--nine" />
        </view>
      </view>
    </view>

    <!-- ===== 未开通：不保留已加载的受限正文、媒体或评论 ===== -->
    <DnaStateBlock
      v-else-if="unavailable && !accessEnded"
      class="detail-state"
      state="empty"
      title="成长记录未开通"
      description="本园暂未开通成长记录功能，请联系园所管理员。"
    />

    <!-- ===== 失败：DNA 错误态 + 重试 ===== -->
    <DnaStateBlock
      v-else-if="showError"
      class="detail-state"
      state="error"
      title="这条记录加载失败"
      description="网络异常，或老师已删除这条记录"
      :action-text="canRetry ? (retrying ? '重试中…' : '重试') : '返回成长时光'"
      @action="canRetry ? handleRetry() : returnToGrowth()"
    />

    <!-- ===== 正常 ===== -->
    <DnaStateBlock
      v-if="accessEnded"
      class="detail-state"
      state="empty"
      title="当前记录已关闭"
      description="请重新确认孩子和查看权限"
      action-text="返回成长时光"
      @action="returnToGrowth"
    />
    <template v-for="(card, cardIndex) in recordViews" :key="cardIndex">
      <view v-if="readOnly" class="entitlement-notice">
        <text class="entitlement-notice-title">成长记录已到期</text>
        <text class="entitlement-notice-copy">历史内容仍可查看，暂不可点赞或评论，请联系园所管理员续费。</text>
      </view>
      <view v-if="card.heroPhoto" class="hero-photo" @click="openPreview(0)">
        <image @error="onMediaError" class="hero-photo-img" :src="card.heroPhoto.thumb_url || card.heroPhoto.file_url" mode="aspectFill" />
        <view v-if="card.recordClock" class="hero-meta">
          <text>{{ card.recordClock }}</text>
        </view>
        <view v-if="card.myStudentId && isMyPhoto(card.heroPhoto)" class="photo-mine">
          <view class="photo-mine-dot" />
          <text>我的孩子</text>
        </view>
      </view>

      <!-- 作者卡 + 当日状态 -->
      <view class="record-meta" aria-label="记录概况">
        <view class="author-row">
          <view class="author-avatar">
            <image @error="onMediaError"
              v-if="card.detail.creator?.avatar"
              class="author-avatar-img"
              :src="card.detail.creator.avatar"
              mode="aspectFill"
            />
            <text v-else class="author-avatar-initial">{{ card.creatorName.slice(0, 1) }}</text>
          </view>
          <view class="author-copy">
            <text class="record-overline">{{ card.recordOverline }}</text>
            <text v-if="!card.heroPhoto && card.recordClock" class="record-clock">{{ card.recordClock }}</text>
          </view>
          <view v-if="card.detail.badge" class="award" :class="'award--' + badgeKind(card.detail.badge)">
            <image class="award-icon" src="/static/icons/dna/icon-medal.svg" mode="aspectFit" />
            <text class="award-name">{{ card.detail.badge.name }}</text>
          </view>
        </view>

        <view v-if="card.dayStatus.length" class="day-status">
          <view v-for="st in card.dayStatus" :key="st.key" class="day-cell">
            <text class="day-label">{{ st.label }}</text>
            <text class="day-value">{{ st.value }}</text>
          </view>
        </view>
      </view>

      <!-- 正文 + 标签 + 照片 -->
      <view class="record-card">
        <text v-if="card.detail.content" class="record-copy">{{ card.detail.content }}</text>

        <view v-if="card.tags.length" class="tag-list">
          <view v-for="tag in card.tags" :key="tag" class="tag">
            <text>{{ tag }}</text>
          </view>
        </view>

        <view v-if="card.allMedia.length" class="media-block">
          <view v-if="canFilter" class="filter-group">
            <view
              class="filter-chip"
              :class="{ 'is-active': onlyMine }"
              @click="onlyMine = true"
            >
              只看我的孩子
            </view>
            <view
              class="filter-chip"
              :class="{ 'is-active': !onlyMine }"
              @click="onlyMine = false"
            >
              看全部（{{ card.allMedia.length }}）
            </view>
          </view>

          <view v-if="card.galleryPhotos.length" class="photo-grid gallery-grid">
            <view
              v-for="(m, idx) in card.galleryPhotos"
              :key="m.id"
              class="photo-cell gallery-cell"
              @click="openPreview(idx + 1)"
            >
              <image @error="onMediaError" class="photo-img" :src="m.thumb_url || m.file_url" mode="aspectFill" />
              <view v-if="card.myStudentId && isMyPhoto(m)" class="photo-mine">
                <view class="photo-mine-dot" />
                <text>我的孩子</text>
              </view>
            </view>
          </view>

          <view v-for="m in card.videos" :key="'v' + m.id" class="video-block">
            <video
              class="video-item"
              :src="m.file_url"
              :poster="m.thumb_url || ''"
              controls
              object-fit="contain"
            />
            <view v-if="card.myStudentId && isMyPhoto(m)" class="video-mine">
              <view class="photo-mine-dot" />
              <text>我的孩子</text>
            </view>
          </view>

          <!-- 默认视图里没拍到自家孩子：引导切到全部 -->
          <view v-if="mediaEmpty" class="media-empty">
            <text class="media-empty-text">这些照片里暂时没有拍到您的孩子</text>
            <view class="media-empty-btn" @click="onlyMine = false">
              查看全部照片（{{ card.allMedia.length }}）
            </view>
          </view>
        </view>

        <!-- 相关孩子：仅发给指定学生的记录有值 -->
        <view v-if="card.detail.related_students?.length" class="related-row">
          <text class="related-label">相关孩子（{{ card.detail.related_students.length }}人）</text>
          <text v-for="s in card.detail.related_students" :key="s.id" class="related-name">{{ s.name }}</text>
        </view>
      </view>

      <!-- 评论 -->
      <DnaCard class="comments-card">
        <view class="comments-heading">
          <text class="comments-title">家人的回应</text>
          <text class="comments-count">{{ card.commentCount }} 条</text>
        </view>

        <DnaStateBlock
          v-if="card.comments.length === 0"
          class="detail-state"
          state="empty"
          title="还没有评论"
          description="来说说这条记录里你看到的小细节"
          :action-text="canWrite ? '写第一条评论' : ''"
          @action="focusInput"
        />

        <view v-else class="comment-list">
          <view v-for="c in card.comments" :key="c.id" class="comment">
            <view class="comment-avatar" :class="'comment-avatar--' + commentAvatarTone(c.user)">
              <image v-if="c.user?.avatar" class="comment-avatar-img" :src="c.user.avatar" mode="aspectFill" />
              <text v-else>{{ commentAvatarText(c.user) }}</text>
            </view>
            <view class="comment-body">
              <view class="comment-head">
                <text class="comment-author">{{ commentName(c.user) }}</text>
                <text v-if="relationText(c.user)" class="relation-tag">{{ relationText(c.user) }}</text>
                <text class="comment-time">{{ formatCommentTime(c.created_at) }}</text>
              </view>
              <text class="comment-text">{{ c.content }}</text>
              <view v-if="canWrite" class="comment-foot">
                <view class="reply-btn" @click="startReply(c)">回复</view>
              </view>

              <!-- 子回复：只嵌一层，按缩进 + 竖线单独渲染 -->
              <view v-if="c.replies?.length" class="reply-thread">
                <view v-for="r in c.replies" :key="r.id" class="comment reply-comment">
                  <view class="comment-avatar" :class="'comment-avatar--' + commentAvatarTone(r.user)">
                    <image v-if="r.user?.avatar" class="comment-avatar-img" :src="r.user.avatar" mode="aspectFill" />
                    <text v-else>{{ commentAvatarText(r.user) }}</text>
                  </view>
                  <view class="comment-body">
                    <view class="comment-head">
                      <text class="comment-author">{{ commentName(r.user) }}</text>
                      <text v-if="relationText(r.user)" class="relation-tag">{{ relationText(r.user) }}</text>
                      <text class="comment-time">{{ formatCommentTime(r.created_at) }}</text>
                    </view>
                    <text class="comment-text">{{ r.content }}</text>
                  </view>
                </view>
              </view>
            </view>
          </view>
          <view
            v-if="hasMoreComments"
            class="comment-more"
            :class="{ 'is-busy': loadingMore }"
            @click="loadMoreComments"
          >
            <text>{{ loadingMore ? "加载中…" : "加载更多评论" }}</text>
          </view>
        </view>
      </DnaCard>
    </template>

    <!-- 评论底部 Sheet -->
    <view v-for="(composer, composerIndex) in composerViews" :key="composerIndex" class="comment-sheet">
      <view class="sheet-scrim" @click="closeComposer" />
      <view class="sheet-panel comment-sheet-panel" role="dialog" aria-modal="true" aria-labelledby="comment-sheet-title">
        <view class="sheet-handle" aria-hidden="true" />
        <view class="sheet-head">
          <text id="comment-sheet-title" class="sheet-title">写一句回应</text>
          <view class="sheet-close" @click="closeComposer">
            <image class="sheet-close-icon" src="/static/icons/dna/icon-close.svg" mode="aspectFit" />
          </view>
        </view>
        <view v-if="composer.replyTo" class="reply-strip">
          <text class="reply-context">回复中 · {{ composer.replyTo.name }}</text>
          <view class="cancel-reply" @click="cancelReply">取消</view>
        </view>
        <textarea
          :value="composer.commentText"
          @input="onCommentInput"
          class="composer-input"
          :focus="inputFocused"
          :disabled="locked"
          placeholder="写一句回应…"
          placeholder-class="composer-input-placeholder"
          :cursor-spacing="24"
          @blur="inputFocused = false"
          @confirm="submitComment"
        />
        <DnaButton class="comment-send" type="primary" size="md" pill :disabled="sendDisabled" @click="submitComment">
          {{ posting ? "发送中…" : "发送" }}
        </DnaButton>
      </view>
    </view>

    <!-- 照片弹层：当前筛选结果内翻页 -->
    <view v-for="(preview, sheetIndex) in previewViews" :key="sheetIndex" class="photo-sheet">
      <view class="sheet-scrim" @click="closePreview" />
      <view class="sheet-panel">
        <view class="sheet-head">
          <view class="sheet-heading">
            <text class="sheet-title">照片预览</text>
            <text class="preview-count">第 {{ previewIndex + 1 }} 张 / 共 {{ preview.previewImages.length }} 张</text>
          </view>
          <view class="sheet-close" @click="closePreview">
            <image class="sheet-close-icon" src="/static/icons/dna/icon-close.svg" mode="aspectFit" />
          </view>
        </view>

        <swiper class="preview-swiper" :current="previewIndex" @change="onPreviewChange">
          <swiper-item v-for="m in preview.previewImages" :key="m.id">
            <image @error="onMediaError" class="preview-img" :src="m.file_url || m.thumb_url" mode="aspectFit" />
          </swiper-item>
        </swiper>

        <view v-if="preview.previewImages.length > 1" class="preview-nav">
          <view
            class="preview-nav-btn"
            :class="{ 'is-disabled': previewIndex === 0 }"
            role="button"
            :aria-disabled="previewIndex === 0"
            @click="stepPreview(-1)"
          >
            <image class="nav-icon" src="/static/icons/dna/icon-chevron-left.svg" mode="aspectFit" />
            <text>上一张</text>
          </view>
          <view
            class="preview-nav-btn"
            :class="{ 'is-disabled': previewIndex === preview.previewImages.length - 1 }"
            role="button"
            :aria-disabled="previewIndex === preview.previewImages.length - 1"
            @click="stepPreview(1)"
          >
            <text>下一张</text>
            <image class="nav-icon" src="/static/icons/dna/icon-chevron-right.svg" mode="aspectFit" />
          </view>
        </view>
      </view>
    </view>

    <!-- 固定动作条：点赞与评论都沿用服务端权威状态 -->
    <template #bottom>
      <view v-for="(bar, barIndex) in actionViews" :key="barIndex" class="action-bar">
        <button
          class="action"
          :class="{ 'is-liked': bar.detail.is_liked, 'is-pending': likePending }"
          :disabled="locked || !canWrite || likePending"
          :aria-pressed="bar.detail.is_liked"
          @click="handleLike"
        >
          <image class="action-icon" :src="bar.detail.is_liked ? '/static/icons/dna/icon-heart-fill.svg' : '/static/icons/dna/icon-heart.svg'" mode="aspectFit" />
          <text class="action-label">{{ readOnly ? "仅可查看" : (bar.detail.is_liked ? "已赞" : "点赞") }}</text>
          <text class="action-count">{{ bar.detail.likes_count || 0 }}</text>
        </button>
        <view class="action-divider" aria-hidden="true" />
        <button class="action" :disabled="locked || !canWrite" @click="focusInput">
          <image class="action-icon" src="/static/icons/dna/icon-comment.svg" mode="aspectFit" />
          <text class="action-label">{{ readOnly ? "仅可查看" : "评论" }}</text>
          <text class="action-count">{{ bar.commentCount }}</text>
        </button>
      </view>
    </template>
  </DnaPage>
</template>

<style scoped lang="scss">
// ============================================================
// 成长详情 · 一条记录的家庭阅读页
// 照片优先，正文裸排在 bone 上；pine 只承担主要动作与文字层级。
// ============================================================

.entitlement-notice {
  margin-bottom: $spacing-lg;
  padding: $spacing-md $spacing-lg;
  border-radius: $border-radius-lg;
  background: $color-semantic-warning-bg;
  color: $color-semantic-warning-strong;
}

.entitlement-notice-title {
  display: block;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-semibold;
  line-height: 1.5;
}

.entitlement-notice-copy {
  display: block;
  margin-top: 2rpx;
  font-size: $typography-font-size-sm;
  line-height: 1.6;
}

.hero-photo {
  position: relative;
  width: 100%;
  height: 440rpx;
  overflow: hidden;
  border-radius: $border-radius-dna-card;
  background: $color-identity-dna-sage;
}

.hero-photo-img {
  width: 100%;
  height: 100%;
}

.hero-meta {
  position: absolute;
  top: $spacing-md;
  left: $spacing-md;
  display: inline-flex;
  align-items: center;
  min-height: 48rpx;
  padding: 0 $spacing-md;
  border-radius: $border-radius-sm;
  background: $color-identity-dna-card;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-caption;
  font-weight: $typography-font-weight-medium;
  line-height: 1;
}

.record-meta {
  margin-top: $spacing-xl;
}

.record-overline {
  display: block;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-caption;
  font-weight: $typography-font-weight-semibold;
  line-height: 1.4;
  letter-spacing: 3rpx;
}

.record-clock {
  display: block;
  margin-top: $spacing-xs;
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-sm;
  line-height: 1.4;
}

// ---- 作者卡 ----------------------------------------------------
.author-row {
  display: flex;
  align-items: center;
  gap: $spacing-lg;
}

.author-avatar {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: center;
  width: $component-avatar-md;
  height: $component-avatar-md;
  overflow: hidden;
  border-radius: $border-radius-full;
  background: $color-identity-dna-sage-pale;
}

.author-avatar-img {
  width: 100%;
  height: 100%;
}

.author-avatar-initial {
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-xl;
  font-weight: $typography-font-weight-semibold;
  line-height: 1;
}

.author-copy {
  flex: 1;
  min-width: 0;
}

.award {
  flex: none;
  max-width: 46%;
  display: inline-flex;
  align-items: center;
  gap: $spacing-xs;
  min-height: 48rpx;
  padding: 6rpx $spacing-md;
  border-radius: $border-radius-full;
  font-size: $typography-font-size-xs;
  font-weight: $typography-font-weight-medium;
  line-height: 1.35;

  &--warning {
    background: $color-identity-dna-marigold-soft;

    .award-icon {
      color: $color-identity-dna-pine;
    }
  }

  &--info {
    background: $color-identity-dna-blue-soft;

    .award-icon {
      color: $color-identity-dna-pine;
    }
  }
}

.award-icon {
  flex: none;
  width: $typography-font-size-md;
  height: $typography-font-size-md;
}

.award-name {
  min-width: 0;
  color: $color-identity-dna-pine;
  line-height: 1.35;
}

// 当日状态：四列等宽，竖线分隔
.day-status {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  margin-top: $spacing-xl;
  padding-top: $spacing-lg;
  border-top: 1rpx solid $color-identity-dna-hair-soft;
}

.day-cell {
  min-width: 0;
  padding: 0 $spacing-md;
  border-left: 1rpx solid $color-identity-dna-hair-soft;

  &:first-child {
    padding-left: 0;
    border-left: 0;
  }

  &:last-child {
    padding-right: 0;
  }
}

.day-label {
  display: block;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-xs;
  font-weight: $typography-font-weight-medium;
  line-height: 1.35;
}

// 比作者名低一档（14px/500），次要状态不抢主视觉
.day-value {
  display: block;
  margin-top: 2rpx;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-md;
  font-weight: $typography-font-weight-medium;
  line-height: 1.35;
}

// ---- 正文卡 ----------------------------------------------------
.record-card {
  margin-top: $spacing-lg;
}

.record-copy {
  display: block;
  color: $color-identity-dna-pine-soft;
  font-size: $typography-font-size-lg;
  line-height: 1.8;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.tag-list {
  display: flex;
  flex-wrap: wrap;
  gap: $spacing-sm;
  margin-top: $spacing-lg;
}

// 行内 sage 高亮：不把表现标签做成第二组胶囊按钮。
.tag {
  display: inline;
  max-width: 100%;
  padding: 2rpx 6rpx;
  background: $color-identity-dna-sage-soft;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-medium;
  line-height: 1.6;
  overflow-wrap: anywhere;
}

.media-block {
  margin-top: $spacing-xl;
}

.filter-group {
  display: flex;
  flex-wrap: wrap;
  gap: $spacing-sm;
}

.filter-chip {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: $component-input-height;
  padding: 0 $spacing-lg;
  border: 1rpx solid $color-identity-dna-hair;
  border-radius: $border-radius-full;
  background: $color-identity-dna-card;
  color: $color-identity-dna-pine-soft;
  font-size: $typography-font-size-sm;
  font-weight: $typography-font-weight-medium;
  line-height: 1.25;
}

// 选中态用深色而不是品牌橙：一屏只保留点赞与发送两处橙色
.filter-chip.is-active {
  border-color: $color-identity-dna-pine;
  background: $color-identity-dna-pine;
  color: $color-identity-dna-bone;
}

.photo-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: $spacing-sm;
  margin-top: $spacing-md;
}

.gallery-grid {
  grid-template-columns: repeat(2, minmax(0, 1fr));
  margin-top: $spacing-xl;
}

// aspect-ratio 小程序不支持：padding-top 撑正方形 + 图片绝对定位
.photo-cell {
  position: relative;
  width: 100%;
  padding-top: 100%;
  overflow: hidden;
  border-radius: $border-radius-lg;
  background: $color-identity-dna-bone-cool;
}

.photo-img {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  width: 100%;
  height: 100%;
}

.photo-mine {
  position: absolute;
  bottom: $spacing-xs;
  left: $spacing-xs;
  display: inline-flex;
  align-items: center;
  gap: 6rpx;
  max-width: calc(100% - 16rpx);
  padding: 2rpx $spacing-sm;
  border-radius: $border-radius-full;
  background: $color-identity-dna-card;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-xs;
  font-weight: $typography-font-weight-medium;
  line-height: 1.35;
}

.photo-mine-dot {
  flex: none;
  width: 8rpx;
  height: 8rpx;
  border-radius: $border-radius-full;
  background: $color-identity-dna-orange;
}

.video-block {
  position: relative;
  margin-top: $spacing-md;
}

.video-item {
  width: 100%;
  height: 420rpx;
  border-radius: $border-radius-lg;
  background: $color-identity-dna-pine;
}

.video-mine {
  position: absolute;
  bottom: $spacing-xs;
  left: $spacing-xs;
  display: inline-flex;
  align-items: center;
  gap: 6rpx;
  padding: 2rpx $spacing-sm;
  border-radius: $border-radius-full;
  background: $color-identity-dna-card;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-xs;
  font-weight: $typography-font-weight-medium;
  line-height: 1.35;
}

.media-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: $spacing-md;
  margin-top: $spacing-md;
  padding: $spacing-xl $spacing-lg;
  border: 1rpx solid $color-identity-dna-hair;
  border-radius: $border-radius-lg;
  background: $color-identity-dna-bone-cool;
  text-align: center;
}

.media-empty-text {
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-base;
  line-height: 1.6;
}

.media-empty-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: $component-input-height;
  padding: 0 $spacing-xl;
  border-radius: $border-radius-full;
  background: $color-identity-dna-pine;
  color: $color-identity-dna-bone;
  font-size: $typography-font-size-md;
  font-weight: $typography-font-weight-medium;
  line-height: 1.2;
}

.related-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: $spacing-sm;
  margin-top: $spacing-lg;
}

.related-label {
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-sm;
}

.related-name {
  padding: 4rpx $spacing-md;
  border-radius: $border-radius-full;
  background: $color-identity-dna-sage-pale;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-xs;
}

// ---- 评论 ------------------------------------------------------
.comments-card {
  margin-top: $spacing-lg;
}

.comments-heading {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: $spacing-md;
}

.comments-title {
  display: block;
  color: $color-identity-dna-pine;
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-xl;
  font-weight: $typography-font-weight-normal;
  line-height: 1.4;
}

.comments-count {
  flex: none;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-sm;
  line-height: 1.5;
}

.comment-list {
  margin-top: $spacing-md;
}

// 文本按钮：沿用评论区字号与品牌色，不新增底色，避免把翻页做成第二个主操作。
.comment-more {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: $component-input-height;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-sm;
  font-weight: $typography-font-weight-medium;
}

.comment-more.is-busy {
  color: $color-identity-dna-ink-soft;
}

.comment {
  display: flex;
  gap: $spacing-md;
  padding: $spacing-lg 0;
}

.comment-list > .comment + .comment {
  border-top: 1rpx solid $color-identity-dna-hair-soft;
}

.comment-avatar {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 64rpx;
  height: 64rpx;
  overflow: hidden;
  border-radius: $border-radius-full;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-sm;
  font-weight: $typography-font-weight-medium;
  line-height: 1;
}

.comment-avatar--clay {
  background: $color-identity-dna-terracotta-soft;
}

.comment-avatar--sage {
  background: $color-identity-dna-sage-pale;
}

.comment-avatar-img {
  width: 100%;
  height: 100%;
}

.comment-body {
  flex: 1;
  min-width: 0;
}

.comment-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: $spacing-sm;
  min-width: 0;
}

.comment-author {
  min-width: 0;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-semibold;
  line-height: 1.35;
  overflow-wrap: anywhere;
}

.relation-tag {
  flex: none;
  padding: 2rpx $spacing-sm;
  border-radius: $border-radius-full;
  background: $color-identity-dna-bone-cool;
  color: $color-identity-dna-pine-soft;
  font-size: $typography-font-size-xs;
  font-weight: $typography-font-weight-medium;
  line-height: 1.4;
}

.comment-time {
  margin-left: auto;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-xs;
  font-weight: $typography-font-weight-medium;
  line-height: 1.35;
}

.comment-text {
  display: block;
  margin-top: $spacing-sm;
  color: $color-identity-dna-pine-soft;
  font-size: $typography-font-size-md;
  line-height: 1.75;
  overflow-wrap: anywhere;
}

.comment-foot {
  display: flex;
  justify-content: flex-end;
  margin-top: $spacing-xs;
}

.reply-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 88rpx;
  min-height: 88rpx;
  padding: 0 $spacing-md;
  border-radius: $border-radius-full;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-sm;
  font-weight: $typography-font-weight-medium;
  line-height: 1;
}

// 子回复：左侧竖线 + 浅底，与顶层评论分开
.reply-thread {
  margin-top: $spacing-sm;
  margin-left: $spacing-xl;
  padding-left: $spacing-lg;
  border-left: 4rpx solid $color-identity-dna-hair;
}

.reply-comment {
  margin-top: $spacing-xs;
  padding: $spacing-md $spacing-lg $spacing-xs;
  border-radius: $border-radius-lg;
  background: $color-identity-dna-bone-cool;

  .comment-author {
    font-size: $typography-font-size-sm;
  }

  .comment-text {
    margin-top: 2rpx;
    font-size: $typography-font-size-base;
    line-height: 1.7;
  }
}

// 状态态的小 DNA 按钮沿用视觉层级，但命中区域至少 44px。
.detail-state :deep(.dna-button.is-sm) {
  height: 88rpx;
}

// ---- 骨架 ------------------------------------------------------
.sk {
  display: block;
  background: $color-identity-dna-skeleton;
}

.sk-card {
  margin-top: $spacing-lg;
  padding: $spacing-xl;
  border: 1rpx solid $color-identity-dna-hair;
  border-radius: $border-radius-dna-card;
  background: $color-identity-dna-card-soft;

  &:first-child {
    margin-top: 0;
  }
}

.sk-author {
  display: flex;
  align-items: center;
  gap: $spacing-lg;
}

.sk-avatar {
  flex: none;
  width: $component-avatar-md;
  height: $component-avatar-md;
  border-radius: $border-radius-full;
}

.sk-lines {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: $spacing-md;
}

.sk-line {
  width: 100%;
  height: 18rpx;
  border-radius: $border-radius-full;
}

.sk-line--one {
  width: 50%;
}

.sk-line--two {
  width: 40%;
}

.sk-line--three {
  width: 60%;
}

.sk-line--four {
  width: 80%;
}

.sk-line--nine {
  width: 90%;
}

.sk-status {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: $spacing-md;
  margin-top: $spacing-xl;
}

.sk-stat {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 108rpx;
  border-radius: $border-radius-lg;
  background: $color-identity-dna-bone-cool;
}

.sk-mini {
  width: 48rpx;
  height: 16rpx;
  border-radius: $border-radius-full;
}

.sk-body {
  display: flex;
  flex-direction: column;
  gap: 20rpx;
}

.sk-photo-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: $spacing-sm;
  margin-top: $spacing-xl;
}

.sk-photo {
  width: 100%;
  height: 200rpx;
  border-radius: $border-radius-lg;
}

.sk-actions {
  display: flex;
  justify-content: space-between;
  margin-top: $spacing-xl;
  padding-top: $spacing-lg;
  border-top: 1rpx solid $color-identity-dna-hair-soft;
}

.sk-comment-card {
  display: flex;
  flex-direction: column;
  gap: $spacing-lg;
}

.sk-comment {
  display: flex;
  flex-direction: column;
  gap: $spacing-sm;
  padding-top: $spacing-lg;
  border-top: 1rpx solid $color-identity-dna-hair-soft;
}

// ---- 固定动作条 -------------------------------------------------
.action-bar {
  display: grid;
  grid-template-columns: 1fr 1rpx 1fr;
  align-items: stretch;
  padding-bottom: env(safe-area-inset-bottom);
  border-top: 1rpx solid $color-identity-dna-hair;
  background: $color-identity-dna-card;
}

.action {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: $spacing-xs;
  min-height: 120rpx;
  margin: 0;
  padding: $spacing-md $spacing-xs;
  border: 0;
  border-radius: 0;
  background: transparent;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-medium;
  line-height: 1;
}

.action::after {
  border: 0;
}

.action.is-liked {
  background: $color-identity-dna-orange-soft;
  color: $color-identity-dna-terracotta-text;
}

.action.is-pending {
  opacity: 0.55;
}

.action-icon {
  flex: none;
  width: $typography-font-size-2xl;
  height: $typography-font-size-2xl;
}

.action-count {
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-sm;
  font-weight: $typography-font-weight-normal;
  font-variant-numeric: tabular-nums;
}

.action-divider {
  width: 1rpx;
  margin: $spacing-xl 0;
  background: $color-identity-dna-hair-soft;
}

// ---- 评论底部 Sheet --------------------------------------------
.comment-sheet {
  position: fixed;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  z-index: 60;
  display: flex;
  align-items: flex-end;
  justify-content: center;
}

.sheet-panel.comment-sheet-panel {
  width: 100%;
  max-height: 90vh;
  margin: 0;
  padding: $spacing-md 40rpx calc($spacing-xl + env(safe-area-inset-bottom));
  border-radius: $border-radius-2xl $border-radius-2xl 0 0;
  background: $color-identity-dna-card;
}

.sheet-handle {
  width: 72rpx;
  height: 8rpx;
  margin: 0 auto $spacing-md;
  border-radius: $border-radius-full;
  background: $color-identity-dna-hair-strong;
}

.reply-strip {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: $spacing-sm;
  margin-bottom: $spacing-md;
  padding-left: $spacing-lg;
  border-radius: $border-radius-full;
  background: $color-identity-dna-bone-cool;
}

.reply-context {
  min-width: 0;
  padding: $spacing-xs 0;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-sm;
  font-weight: $typography-font-weight-medium;
  line-height: 1.35;
  overflow-wrap: anywhere;
}

.cancel-reply {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 88rpx;
  min-height: 88rpx;
  padding: 0 $spacing-md;
  border-radius: $border-radius-full;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-sm;
}

.composer-input {
  display: block;
  width: 100%;
  min-height: 192rpx;
  padding: $spacing-md $spacing-lg;
  border: 1rpx solid $color-identity-dna-hair-strong;
  border-radius: $border-radius-md;
  background: $color-identity-dna-card;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-base;
  line-height: 1.6;
}

.comment-send {
  margin-top: $spacing-md;
}

// ---- 照片弹层 --------------------------------------------------
.photo-sheet {
  position: fixed;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  z-index: 60;
  display: flex;
  align-items: flex-end;
  justify-content: center;
}

.sheet-scrim {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  // 遮罩使用 pine 的透明度层，避免在页面样式中引入原始颜色值。
  background: $color-identity-dna-pine;
  opacity: 0.55;
}

.sheet-panel {
  position: relative;
  z-index: 1;
  width: calc(100% - 32rpx);
  max-height: 90vh;
  margin: 0 $spacing-md calc(16rpx + env(safe-area-inset-bottom));
  padding: $spacing-lg;
  border-radius: $border-radius-2xl;
  background: $color-identity-dna-card;
}

.sheet-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: $spacing-lg;
  padding: 0 $spacing-xs $spacing-lg;
}

.sheet-heading {
  min-width: 0;
}

.sheet-title {
  display: block;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-xl;
  font-weight: $typography-font-weight-semibold;
  line-height: 1.35;
}

.preview-count {
  display: block;
  margin-top: 4rpx;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-xs;
  font-weight: $typography-font-weight-medium;
  line-height: 1.35;
}

.sheet-close {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 88rpx;
  height: 88rpx;
  border-radius: $border-radius-full;
  background: $color-identity-dna-bone-cool;
  color: $color-identity-dna-pine-soft;
}

.sheet-close-icon {
  width: $typography-font-size-2xl;
  height: $typography-font-size-2xl;
}

.preview-swiper {
  width: 100%;
  height: 560rpx;
  border-radius: $border-radius-xl;
  background: $color-identity-dna-bone-cool;
}

.preview-img {
  width: 100%;
  height: 100%;
}

.preview-nav {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: $spacing-md;
  margin-top: $spacing-md;
}

.preview-nav-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: $spacing-xs;
  min-width: 200rpx;
  min-height: $component-input-height;
  padding: 0 $spacing-lg;
  border: 1rpx solid $color-identity-dna-hair;
  border-radius: $border-radius-full;
  background: $color-identity-dna-card;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-sm;
  font-weight: $typography-font-weight-medium;
}

.preview-nav-btn.is-disabled {
  border-color: $color-identity-dna-bone-cool;
  background: $color-identity-dna-bone-cool;
  color: $color-identity-dna-ink-soft;
  pointer-events: none;
}

.nav-icon {
  width: $typography-font-size-md;
  height: $typography-font-size-md;
}
</style>

<style lang="scss">
// 原生 input 的 placeholder 不继承 scoped 属性，颜色仍从 token 单一来源生成。
.composer-input-placeholder {
  color: $color-identity-dna-ink-soft;
}
</style>
