<script setup>
import { computed, ref } from "vue"
import { onLoad, onShow, onUnload } from "@dcloudio/uni-app"
import {
  fetchTeacherGrowthLog,
  fetchTeacherGrowthComments,
  createTeacherGrowthComment,
  fetchGrowthTaggingStatus,
  reviewMediaSuggestion,
  confirmHighSuggestions,
  fetchPresentStudents,
  applyClassRoster,
  likeTeacherGrowthComment,
  unlikeTeacherGrowthComment
} from "@/api/teacher-growth"
import { fetchTeacherClassStudents } from "@/api/teacher-class"
import { fetchTeacherAchievements, grantAchievement } from "@/api/teacher-achievements"
import { ensureLogin } from "@/utils/login"
import { teacherSession } from "@/utils/dedicatedSession.mjs"
import { canWriteModule, getModuleAccess, loadEntitlements, watchModuleBoundary } from "@/utils/entitlements"
import { formatCommentTime, formatRecordTime } from "@/utils/time"
import { relationLabel } from "@/utils/relation"
import PageShell from "@/components/PageShell.vue"
import { createMediaErrorHandler } from "@/utils/mediaRefresh"
const recordId = ref(0)
const onMediaError = createMediaErrorHandler(() => (recordId.value ? loadDetail(recordId.value) : undefined))

const record = ref({})
const comments = ref([])
const commentTotal = ref(0)
const commentsLoading = ref(false)
const commentsLoaded = ref(false)
const commentsError = ref("")
const publishedCommentPending = ref(false)
const commentText = ref("")
const replyTo = ref(null)
const inputFocused = ref(false)
const loading = ref(true)
const hasLoaded = ref(false)
const loadError = ref("")
const submitting = ref(false)
const entitlementReady = ref(false)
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
// 徽章列表在 active/grace 可读；只有 active 能实际授予永久见证关联。
const canGrant = computed(() => !accessEnded.value && moduleState.value === "active")
const achievementsAvailable = computed(() => moduleState.value === "active" || moduleState.value === "grace")
let loadSeq = 0
let commentSeq = 0
let pendingCommentRefresh = null

function clearRestrictedContent() {
  loadSeq += 1
  commentSeq += 1
  pendingCommentRefresh = null
  record.value = {}
  comments.value = []
  commentTotal.value = 0
  commentsLoading.value = false
  commentsLoaded.value = false
  commentsError.value = ""
  publishedCommentPending.value = false
  commentText.value = ""
  replyTo.value = null
  inputFocused.value = false
  loading.value = false
  hasLoaded.value = false
  loadError.value = ""
  submitting.value = false
  loadingMore.value = false
  commentPage.value = 1
  hasMoreComments.value = false
  rootCommentTotal.value = 0
  previewOpen.value = false
  previewIndex.value = 0
  grantOpen.value = false
  grant.value = { achievement_id: null, student_ids: [], as_witness: true, granting: false }
  likePending.clear()
  presentIds.value = []
  presentLoaded.value = false
  achievements.value = []
  failedMedia.value = new Set()
  aiTouched.value = false
  confirmingHigh.value = false
  rosterBusyId.value = 0
  taggingInFlight = false
  stopTaggingPoll()
}

function syncEntitlementView() {
  if (accessEnded.value) return
  entVersion.value += 1
  if (unavailable.value) clearRestrictedContent()
  boundaryWatch.restart()
  loadAchievementsIfReady()
}

const boundaryWatch = watchModuleBoundary("growth", syncEntitlementView)

const isInitialLoading = computed(() => !unavailable.value && loading.value && !hasLoaded.value)
const showError = computed(() => !unavailable.value && Boolean(loadError.value) && !hasLoaded.value)
const showCommentsLoading = computed(() =>
  !unavailable.value && commentsLoading.value && !commentsLoaded.value
)
const showCommentsError = computed(
  () => !unavailable.value && Boolean(commentsError.value) && !commentsLoaded.value
)
const showCommentsRefreshError = computed(
  () => !unavailable.value && Boolean(commentsError.value) && commentsLoaded.value
)
const showCommentsPendingRefresh = computed(
  () => !unavailable.value && publishedCommentPending.value && commentsLoading.value && !comments.value.length
)
const locked = computed(() => accessEnded.value || unavailable.value || isInitialLoading.value || showError.value)

const creatorName = computed(() => record.value.creator?.nickname || "老师")
const creatorInitial = computed(() => String(creatorName.value).slice(0, 1) || "师")
const recordTime = computed(() => formatRecordTime(record.value.date, record.value.created_at))

const tags = computed(() =>
  Array.isArray(record.value.performance_tags)
    ? record.value.performance_tags.filter(Boolean)
    : []
)

const paragraphs = computed(() =>
  String(record.value.content || "")
    .split(/\n+/)
    .map(text => text.trim())
    .filter(Boolean)
)

const media = computed(() => (Array.isArray(record.value.media) ? record.value.media : []))
const isClassRecord = computed(() => record.value.target_type !== 2)

const relatedStudents = computed(() =>
  Array.isArray(record.value.related_students) ? record.value.related_students : []
)
const relatedCount = computed(() => record.value.related_students_count || relatedStudents.value.length)
const relatedShown = computed(() => relatedStudents.value.slice(0, 6))
const relatedMore = computed(() => Math.max(0, relatedCount.value - relatedShown.value.length))

// 专属版会因授权范围变化隐去作者资料。不能从评论层级推断身份。
function commentName(user, sharedFallback = "家长") {
  const name = String(user?.nickname || "")
  return teacherSession ? name.trim() || "评论者" : name || sharedFallback
}

function initialOf(user) {
  return commentName(user).slice(0, 1)
}

function relationText(user) {
  // 9 码由共享枚举映射；未知值原样展示（与接送页同一口径，不猜测、不吞成「其他」）。
  return relationLabel(user?.relation)
}

// ---- 照片点名 / AI 建议 ----
const students = ref([])
const studentNameById = computed(() => {
  const map = {}
  students.value.forEach(student => {
    map[student.student_id] = student.name
  })
  return map
})

function namedNames(mediaItem) {
  return (mediaItem.student_ids || []).map(id => studentNameById.value[id] || `#${id}`)
}

function suggestionsOf(mediaItem) {
  return Array.isArray(mediaItem.student_suggestions) ? mediaItem.student_suggestions : []
}

const highSuggestionCount = computed(() =>
  media.value.reduce(
    (total, mediaItem) => total + suggestionsOf(mediaItem).filter(s => s.tier === "high").length,
    0
  )
)

const aiTouched = ref(false)
const aiGroups = computed(() =>
  media.value
    .map((mediaItem, index) => ({ media: mediaItem, index, items: suggestionsOf(mediaItem) }))
    .filter(group => group.items.length > 0)
)
const aiDoneVisible = computed(() => aiTouched.value && aiGroups.value.length === 0)

const groupPhotos = computed(() =>
  isClassRecord.value
    ? media.value
        .map((mediaItem, index) => ({ media: mediaItem, index }))
        .filter(group => group.media.is_group_photo)
    : []
)

const failedMedia = ref(new Set())

function markMediaFailed(index) {
  const next = new Set(failedMedia.value)
  next.add(index)
  failedMedia.value = next
}

function retryMedia(index) {
  const next = new Set(failedMedia.value)
  next.delete(index)
  failedMedia.value = next
}

// ---- 照片预览 ----
const previewOpen = ref(false)
const previewIndex = ref(0)
const previewMeta = computed(() => {
  const total = media.value.length
  if (!total) return ""
  return `第 ${previewIndex.value + 1} 张 / 共 ${total} 张`
})

function openPreview(index) {
  if (locked.value || !media.value.length) return
  previewIndex.value = index
  previewOpen.value = true
}

function closePreview() {
  previewOpen.value = false
}

function onPreviewChange(event) {
  const current = Number(event?.detail?.current)
  if (Number.isInteger(current)) previewIndex.value = current
}

function stepPreview(delta) {
  const total = media.value.length
  if (total < 2) return
  previewIndex.value = (previewIndex.value + delta + total) % total
}

// ---- AI 建议处理 ----
const confirmingHigh = ref(false)

async function confirmAllHigh() {
  if (accessEnded.value || !canWriteModule("growth") || confirmingHigh.value) return
  confirmingHigh.value = true
  try {
    const res = await confirmHighSuggestions(record.value.id)
    const count = res.data?.confirmed ?? 0
    media.value.forEach(mediaItem => {
      const highs = suggestionsOf(mediaItem).filter(s => s.tier === "high")
      if (!highs.length) return
      mediaItem.student_suggestions = suggestionsOf(mediaItem).filter(s => s.tier !== "high")
      mediaItem.student_ids = [...(mediaItem.student_ids || []), ...highs.map(s => s.student_id)]
    })
    aiTouched.value = true
    uni.showToast({ title: `已确认 ${count} 条高置信建议`, icon: "none" })
  } catch (err) {
    uni.showToast({ title: err?.message || "批量确认失败", icon: "none" })
    refreshTaggingStatus()
  } finally {
    confirmingHigh.value = false
  }
}

// 本地即时反馈 + 后台落库：确认 → 移入点名；拒绝 → 移除建议。失败则重取。
async function reviewSuggestion(mediaItem, suggestion, action) {
  if (accessEnded.value || !canWriteModule("growth")) return
  try {
    await reviewMediaSuggestion(mediaItem.id, suggestion.student_id, action)
    const target = media.value.find(item => item.id === mediaItem.id)
    if (target) {
      target.student_suggestions = suggestionsOf(target).filter(s => s.student_id !== suggestion.student_id)
      if (action === "confirm") {
        target.student_ids = [...(target.student_ids || []), suggestion.student_id]
      }
    }
    aiTouched.value = true
    uni.showToast({ title: action === "confirm" ? "已确认点名" : "已忽略", icon: "none" })
  } catch (err) {
    uni.showToast({ title: err?.message || "操作失败", icon: "none" })
    refreshTaggingStatus()
  }
}

// 大合影「一键全班」：名单口径由服务端定（记录当日到场），客户端只消费回读结果。
const presentIds = ref([])
const presentLoaded = ref(false)
const rosterBusyId = ref(0)

async function ensurePresent() {
  if (presentLoaded.value) return
  presentLoaded.value = true
  try {
    const date = String(record.value.date || "").slice(0, 10)
    const res = await fetchPresentStudents(date)
    if (accessEnded.value) return
    presentIds.value = res.data?.list || []
  } catch (err) {
    // 名单失败不阻断浏览；点击「全班」仍由服务端兜底
    presentLoaded.value = false
  }
}

async function applyRoster(mediaItem) {
  if (accessEnded.value || !canWriteModule("growth") || rosterBusyId.value) return
  rosterBusyId.value = mediaItem.id
  try {
    const res = await applyClassRoster(mediaItem.id)
    const count = res.data?.present ?? 0
    // 以服务端回读的最终名单为准（含「已拒绝不复活」）
    if (Array.isArray(res.data?.named)) mediaItem.student_ids = res.data.named
    uni.showToast({ title: `已点名 ${count} 人（当日到场）`, icon: "none" })
  } catch (err) {
    uni.showToast({ title: err?.message || "全班点名失败", icon: "none" })
  } finally {
    rosterBusyId.value = 0
  }
}

// ---- 识别状态轮询：4s 间隔；失败退避（4s→8s…→30s 封顶）；onUnload 停止 ----
const TAGGING_POLL_MS = 4000
const TAGGING_RETRY_MAX_MS = 30000
let taggingTimer = null
let taggingInFlight = false
let taggingFailures = 0

function applyTaggingStatus(data) {
  const byId = {}
  ;(data.media || []).forEach(item => {
    byId[item.id] = item
  })
  let hasGroupPhoto = false
  media.value.forEach(mediaItem => {
    const status = byId[mediaItem.id]
    if (!status) return
    mediaItem.student_suggestions = status.suggestions || []
    mediaItem.is_group_photo = !!status.is_group_photo
    if (mediaItem.is_group_photo) hasGroupPhoto = true
    if ((status.suggestions || []).length) aiTouched.value = true
  })
  if (hasGroupPhoto && isClassRecord.value) ensurePresent()
}

function scheduleTaggingPoll(delayMs) {
  stopTaggingPoll()
  taggingTimer = setTimeout(refreshTaggingStatus, delayMs)
}

async function refreshTaggingStatus() {
  const seq = loadSeq
  if (unavailable.value || !recordId.value || taggingInFlight) return
  stopTaggingPoll()
  taggingInFlight = true
  try {
    const res = await fetchGrowthTaggingStatus(recordId.value)
    if (seq !== loadSeq || unavailable.value) return
    const data = res.data || {}
    taggingFailures = 0
    applyTaggingStatus(data)
    if (data.pending) scheduleTaggingPoll(TAGGING_POLL_MS)
  } catch (err) {
    if (seq !== loadSeq || unavailable.value) return
    taggingFailures += 1
    const backoff = Math.min(TAGGING_POLL_MS * 2 ** (taggingFailures - 1), TAGGING_RETRY_MAX_MS)
    scheduleTaggingPoll(backoff)
  } finally {
    taggingInFlight = false
  }
}

function stopTaggingPoll() {
  if (taggingTimer) {
    clearTimeout(taggingTimer)
    taggingTimer = null
  }
}

onUnload(() => {
  stopPage?.()
  stopTaggingPoll()
  boundaryWatch.stop()
})

// ---- 授徽章 ----
const achievements = ref([])
const grant = ref({ achievement_id: null, student_ids: [], as_witness: true, granting: false })
const grantOpen = ref(false)

const awardHint = computed(() => {
  if (grant.value.student_ids.length) {
    const names = grant.value.student_ids
      .map(id => students.value.find(s => s.student_id === id)?.name)
      .filter(Boolean)
    return `将授予 ${grant.value.student_ids.length} 位小朋友${names.length ? `：${names.join("、")}` : ""}`
  }
  return `未选择孩子，将默认授予本班全部 ${students.value.length} 人`
})

function selectAchievement(id) {
  if (accessEnded.value) return
  grant.value.achievement_id = grant.value.achievement_id === id ? null : id
}

function toggleGrantStudent(id) {
  if (accessEnded.value) return
  const list = grant.value.student_ids
  const index = list.indexOf(id)
  if (index >= 0) list.splice(index, 1)
  else list.push(id)
}

async function doGrant() {
  if (!canGrant.value) return
  const current = grant.value
  if (!current.achievement_id) {
    uni.showToast({ title: "请先选一枚徽章", icon: "none" })
    return
  }
  const target = current.student_ids.length
    ? current.student_ids
    : students.value.map(student => student.student_id)
  if (!target.length) {
    uni.showToast({ title: "无可授予的学生", icon: "none" })
    return
  }
  current.granting = true
  try {
    await grantAchievement(current.achievement_id, {
      student_ids: target,
      log_id: current.as_witness ? record.value.id : undefined
    })
    uni.showToast({ title: "已授予徽章", icon: "success" })
    grantOpen.value = false
  } catch (err) {
    uni.showToast({ title: err?.message || "授予失败", icon: "none" })
  } finally {
    current.granting = false
  }
}

// ---- 评论 ----
// 服务端分页只切顶层（回复随所属顶层返回）：首屏 20 条，加载更多只追加下一页顶层。
const COMMENT_PAGE_SIZE = 20
const commentPage = ref(1)
const hasMoreComments = ref(false)
const rootCommentTotal = ref(0)
const loadingMore = ref(false)

const sendDisabled = computed(
  () => locked.value || !canWrite.value || submitting.value || commentsLoading.value || commentsError.value || !commentText.value.trim()
)

// 回复条出现时底栏会变高，页面预留高度同步增加，避免遮住最后一条评论
const bottomSpace = computed(() => (replyTo.value ? "240rpx" : "180rpx"))

// 列表为空且没有已成功发布的待刷新评论时显示 0；POST 成功后的刷新失败必须保留已知计数。
const displayCommentTotal = computed(() =>
  comments.value.length || commentsError.value || publishedCommentPending.value ? commentTotal.value : 0
)

const likePending = new Set()

function findComment(id) {
  for (const comment of comments.value) {
    if (comment.id === id) return comment
    const reply = (comment.replies || []).find(item => item.id === id)
    if (reply) return reply
  }
  return null
}

// 评论赞：不做乐观翻转，以服务端返回的 liked / likes_count 为准。
// 同一条评论在途时忽略后续点击（快速双击会并发两个请求，先返回的提示会误导）。
async function toggleCommentLike(comment) {
  if (accessEnded.value || !canWriteModule("growth") || likePending.has(comment.id)) return
  const seq = loadSeq
  likePending.add(comment.id)
  try {
    const res = comment.liked
      ? await unlikeTeacherGrowthComment(comment.id)
      : await likeTeacherGrowthComment(comment.id)
    if (seq !== loadSeq || unavailable.value) return
    const next = res?.data?.liked
    if (typeof next !== "boolean") throw new Error("点赞状态未更新")
    const target = findComment(comment.id)
    if (target) {
      target.liked = next
      if (typeof res.data.likes_count === "number") target.likes_count = res.data.likes_count
    }
  } catch (err) {
    uni.showToast({ title: err?.message || "操作失败", icon: "none" })
  } finally {
    likePending.delete(comment.id)
  }
}

function startReply(comment) {
  if (locked.value || !canWriteModule("growth")) return
  replyTo.value = { id: comment.id, name: comment.user?.nickname || "这条评论" }
}

function onCommentInput(event) {
  if (locked.value || !canWriteModule("growth")) return
  commentText.value = event.detail.value
}

function cancelReply() {
  replyTo.value = null
}

function focusComment() {
  if (locked.value || !canWriteModule("growth")) return
  inputFocused.value = true
}

// list 只含当前页顶层；total 含回复（互动条计数口径），root_total 是顶层数（分页口径）。
function applyCommentPage(data) {
  const list = Array.isArray(data?.list) ? data.list : []
  const total = data?.total
  commentTotal.value = typeof total === "number" ? total : list.length
  const rootTotal = data?.root_total
  rootCommentTotal.value = typeof rootTotal === "number" ? rootTotal : list.length
  hasMoreComments.value = data?.has_more === true
  return list
}

function applyComments(res) {
  comments.value = applyCommentPage(res.data)
  commentPage.value = 1
  commentsLoaded.value = true
  commentsError.value = ""
  publishedCommentPending.value = false
  if (aiGroups.value.length) aiTouched.value = true
}

async function loadMoreComments(requestedPage) {
  if (locked.value || loadingMore.value || !hasMoreComments.value) return
  if (commentsError.value && pendingCommentRefresh?.type !== "more") return
  const seq = loadSeq
  const requestSeq = ++commentSeq
  const nextPage = Number.isInteger(requestedPage) ? requestedPage : commentPage.value + 1
  commentsLoading.value = true
  loadingMore.value = true
  try {
    const res = await fetchTeacherGrowthComments(recordId.value, {
      page: nextPage,
      page_size: COMMENT_PAGE_SIZE
    })
    if (requestSeq !== commentSeq || seq !== loadSeq || unavailable.value) return
    // 追加而非替换：已加载的顶层评论不能因为翻页被丢弃。
    comments.value = comments.value.concat(applyCommentPage(res.data))
    commentPage.value = nextPage
    commentsError.value = ""
    pendingCommentRefresh = null
  } catch (err) {
    if (requestSeq !== commentSeq || seq !== loadSeq || unavailable.value) return
    console.warn("[growth-detail] load more comments failed:", err?.message || err)
    commentsError.value = "更多评论加载失败，请重试"
    pendingCommentRefresh = { type: "more", page: nextPage }
  } finally {
    if (requestSeq === commentSeq) {
      commentsLoading.value = false
      loadingMore.value = false
    }
  }
}

// 发评论/回复后重取已加载的每一页再拼接，不能只重置到第 1 页丢掉后续页。
// 新顶层评论按 created_at ASC 排在末尾：先补到它应落的页，再兜底轮询直到看见。
async function refreshComments(focusId, focusIsRoot = false) {
  const seq = loadSeq
  const requestSeq = ++commentSeq
  const context = { type: "refresh", focusId, focusIsRoot }
  pendingCommentRefresh = context
  commentsLoading.value = true
  loadingMore.value = false
  commentsError.value = ""
  try {
    const pageCount = Math.max(
      1,
      commentPage.value,
      focusIsRoot && focusId ? Math.ceil((rootCommentTotal.value + 1) / COMMENT_PAGE_SIZE) : 1
    )
    const responses = await Promise.all(
      Array.from({ length: pageCount }, (_, index) =>
        fetchTeacherGrowthComments(recordId.value, { page: index + 1, page_size: COMMENT_PAGE_SIZE })
      )
    )
    if (requestSeq !== commentSeq || seq !== loadSeq || unavailable.value) {
      if (pendingCommentRefresh === context) pendingCommentRefresh = null
      return
    }
    let list = []
    responses.forEach(res => {
      list = list.concat(applyCommentPage(res.data))
    })
    comments.value = list
    // 本轮实际取了 1..pageCount（可能为了新评论多取一页），游标必须跟上，否则下次加载会重取该页。
    commentPage.value = pageCount

    let page = pageCount
    while (focusId && !findComment(focusId) && hasMoreComments.value) {
      page += 1
      const res = await fetchTeacherGrowthComments(recordId.value, {
        page,
        page_size: COMMENT_PAGE_SIZE
      })
      if (requestSeq !== commentSeq || seq !== loadSeq || unavailable.value) {
        if (pendingCommentRefresh === context) pendingCommentRefresh = null
        return
      }
      const next = applyCommentPage(res.data)
      if (!next.length) break
      comments.value = comments.value.concat(next)
      commentPage.value = page
    }
    if (pendingCommentRefresh === context) pendingCommentRefresh = null
    publishedCommentPending.value = false
    if (aiGroups.value.length) aiTouched.value = true
  } catch (err) {
    if (requestSeq !== commentSeq || seq !== loadSeq || unavailable.value) return
    console.warn("[growth-detail] refresh comments failed:", err?.message || err)
    commentsError.value = "评论已发布，但列表刷新失败，请重试"
  } finally {
    if (requestSeq === commentSeq) {
      commentsLoading.value = false
      loadingMore.value = false
    }
  }
}

async function submitComment() {
  if (accessEnded.value || !canWriteModule("growth") || sendDisabled.value) return
  const text = commentText.value.trim()
  if (!text) return
  const isRootComment = !replyTo.value
  const parentId = replyTo.value?.id || null
  const knownCommentTotal = commentTotal.value
  submitting.value = true
  try {
    const created = await createTeacherGrowthComment(recordId.value, text, parentId)
    if (accessEnded.value) return
    // POST 已落库：即使随后刷新失败或页面代际变化，也必须先收敛输入，避免重复评论。
    commentText.value = ""
    replyTo.value = null
    inputFocused.value = false
    uni.showToast({ title: "评论成功", icon: "success" })
    if (!unavailable.value && recordId.value) {
      // 并发 GET 可能已经返回这条新评论；取安全上界，避免 POST 响应再次累加。
      commentTotal.value = Math.max(commentTotal.value, knownCommentTotal + 1)
      publishedCommentPending.value = true
    }
    if (unavailable.value || !recordId.value) return
    await refreshComments(created?.data?.id, isRootComment)
  } catch (err) {
    // 失败保留输入内容；http.js 已提示错误
    console.warn("[growth-detail] post comment failed:", err?.message || err)
  } finally {
    submitting.value = false
  }
}

// ---- 加载 ----
async function loadStudents() {
  try {
    await ensureLogin()
    if (accessEnded.value) return
    const res = await fetchTeacherClassStudents()
    if (accessEnded.value) return
    students.value = res.data?.list || []
  } catch (err) {
    console.warn("[growth-detail] load students failed:", err?.message || err)
  }
}

async function loadAchievementsIfReady() {
  if (!entitlementReady.value || !achievementsAvailable.value) return
  await loadAchievements()
}

async function loadAchievements() {
  const version = entVersion.value
  try {
    const res = await fetchTeacherAchievements({ silent: true })
    if (accessEnded.value || version !== entVersion.value || !achievementsAvailable.value) return
    achievements.value = res.data?.list || []
  } catch (err) {
    if (accessEnded.value || version !== entVersion.value || !achievementsAvailable.value) return
    // 徽章是可选动作；列表失败不阻断成长详情，也不重复弹全局 toast。
    console.warn("[growth-detail] load achievements failed:", err?.message || err)
  }
}

async function loadComments(seq = loadSeq) {
  if (!recordId.value || unavailable.value) return
  const requestSeq = ++commentSeq
  pendingCommentRefresh = null
  commentsLoading.value = true
  loadingMore.value = false
  commentsError.value = ""
  try {
    const res = await fetchTeacherGrowthComments(recordId.value, {
      page: 1,
      page_size: COMMENT_PAGE_SIZE
    })
    if (requestSeq !== commentSeq || seq !== loadSeq || unavailable.value) return
    applyComments(res)
  } catch (err) {
    if (requestSeq !== commentSeq || seq !== loadSeq || unavailable.value) return
    console.warn("[growth-detail] load comments failed:", err?.message || err)
    commentsError.value = "评论加载失败，请重试"
  } finally {
    if (requestSeq === commentSeq) {
      commentsLoading.value = false
      loadingMore.value = false
    }
  }
}

async function retryComments() {
  if (commentsLoading.value) return
  const pending = pendingCommentRefresh
  if (pending?.type === "more") {
    await loadMoreComments(pending.page)
    return
  }
  if (pending?.type === "refresh") {
    await refreshComments(pending.focusId, pending.focusIsRoot)
    return
  }
  await loadComments(loadSeq)
}

async function loadDetail(id, { refreshEntitlements = true } = {}) {
  const seq = ++loadSeq
  loading.value = true
  loadError.value = ""
  try {
    await ensureLogin()
    if (seq !== loadSeq || accessEnded.value) return
    if (refreshEntitlements) {
      await loadEntitlements(true).finally(() => {
        entitlementReady.value = true
        syncEntitlementView()
      })
    }
    if (seq !== loadSeq || unavailable.value) return
    loadComments(seq)
    const logRes = await fetchTeacherGrowthLog(id)
    if (seq !== loadSeq || unavailable.value) return
    record.value = logRes.data || {}
    hasLoaded.value = true
    failedMedia.value = new Set()
    refreshTaggingStatus()
  } catch (err) {
    if (seq !== loadSeq) return
    console.warn("[growth-detail] load failed:", err?.message || err)
    loadError.value = "加载失败，请重试"
  } finally {
    entitlementReady.value = true
    if (seq === loadSeq) loading.value = false
  }
}

async function handleRetry() {
  if (loading.value || !recordId.value) return
  await loadDetail(recordId.value)
  if (!loadError.value) uni.showToast({ title: "已重新加载", icon: "none" })
}

function goEdit() {
  if (accessEnded.value || !canWriteModule("growth")) return
  uni.navigateTo({ url: `/pages/growth/create?id=${record.value.id}` })
}

function handleShare() {
  uni.showToast({ title: "点击右上角分享", icon: "none" })
}

const stopPage = teacherSession?.onSessionInvalidated(() => {
  accessEnded.value = true
  recordId.value = 0
  students.value = []
  clearRestrictedContent()
  boundaryWatch.stop()
})

function returnToLogin() {
  if (accessEnded.value) teacherSession?.redirectToAuth(uni)
}

onLoad(options => {
  if (accessEnded.value) return
  const id = Number(options?.id)
  if (!id) {
    loading.value = false
    loadError.value = "加载失败，请重试"
    return
  }
  recordId.value = id
  record.value = { id }
  loadDetail(id)
  loadStudents()
})

// 首次 onShow 可能早于 onLoad 的授权校验完成；后续每次前台切换都强制刷新，
// 未开通或首次加载失败后恢复 active 时，即使 hasLoaded=false 也必须重新取详情与评论。
onShow(async () => {
  if (accessEnded.value || !entitlementReady.value || !recordId.value) return
  await loadEntitlements(true).finally(syncEntitlementView)
  if (accessEnded.value || unavailable.value || loading.value) return
  await loadDetail(recordId.value, { refreshEntitlements: false })
})

// 微信只合并本次渲染提交的数据。离开授权范围时必须交付空数组，连同隐藏的旧字段一起撤下。
const recordViews = computed(() => accessEnded.value || isInitialLoading.value || unavailable.value ? [] : [{
  record: record.value,
  creatorInitial: creatorInitial.value,
  creatorName: creatorName.value,
  recordTime: recordTime.value,
  tags: tags.value,
  paragraphs: paragraphs.value,
  media: media.value,
  highSuggestionCount: highSuggestionCount.value,
  groupPhotos: groupPhotos.value,
  aiGroups: aiGroups.value,
  relatedStudents: relatedStudents.value,
  relatedCount: relatedCount.value,
  relatedShown: relatedShown.value,
  relatedMore: relatedMore.value,
  displayCommentTotal: displayCommentTotal.value,
  achievements: achievements.value,
  students: students.value,
  awardHint: awardHint.value,
  comments: comments.value,
  commentsError: commentsError.value
}])
const composerViews = computed(() => !canWrite.value ? [] : [{
  replyTo: replyTo.value,
  commentText: commentText.value
}])
const previewViews = computed(() => !previewOpen.value || accessEnded.value ? [] : [{
  media: media.value,
  previewMeta: previewMeta.value
}])
</script>

<template>
  <PageShell background="var(--color-identity-canvas-light)" :bottom-space="bottomSpace">
    <view class="detail-page">
      <!-- 加载：整页骨架 -->
      <view v-if="isInitialLoading" class="skeleton">
        <view class="sk-card">
          <view class="sk-author">
            <view class="sk sk-avatar" />
            <view class="sk-lines">
              <view class="sk sk-line sk-line-short" />
              <view class="sk sk-line sk-line-mid" />
            </view>
          </view>
          <view class="sk sk-title" />
          <view class="sk sk-line" />
          <view class="sk sk-line" />
          <view class="sk-grid">
            <view v-for="i in 9" :key="i" class="sk sk-tile" />
          </view>
        </view>
        <view class="sk-card">
          <view class="sk sk-line sk-line-short" />
          <view v-for="i in 2" :key="i" class="sk-comment">
            <view class="sk sk-avatar" />
            <view class="sk-lines">
              <view class="sk sk-line sk-line-mid" />
              <view class="sk sk-line" />
            </view>
          </view>
        </view>
      </view>

      <!-- 未开通：不保留已加载的受限正文、媒体或评论 -->
      <view v-else-if="unavailable && !accessEnded" class="unavailable-view">
        <view class="unavailable-icon"><text class="icon">&#xEE4B;</text></view>
        <text class="unavailable-title">成长记录未开通</text>
        <text class="unavailable-text">本园暂未开通成长记录功能，请联系园所管理员。</text>
      </view>

      <view v-if="accessEnded" class="error-view">
        <text class="error-text">当前身份已失效，请重新登录</text>
        <view class="retry-load-btn" @click="returnToLogin">重新登录</view>
      </view>
      <template v-for="(card, cardIndex) in recordViews" :key="cardIndex">
        <view v-if="showError" class="error-view">
          <view class="error-icon"><text>!</text></view>
          <text class="error-text">加载失败，请重试</text>
          <view class="retry-load-btn" @click="handleRetry">重试</view>
        </view>
        <view v-else class="record-card">
          <!-- 作者行 -->
          <view class="record-author">
            <view class="avatar">
              <image @error="onMediaError"
                v-if="card.record.creator?.avatar"
                class="avatar-img"
                :src="card.record.creator.avatar"
                mode="aspectFill"
              />
              <text v-else>{{ card.creatorInitial }}</text>
            </view>
            <view class="author-info">
              <text class="author-name">{{ card.creatorName }}</text>
              <text class="author-time">发布于 {{ card.recordTime }}</text>
            </view>
          </view>

          <view v-if="readOnly" class="readonly-notice">
            <text>成长记录已到期，历史内容仍可查看，暂不可新增、编辑或互动。</text>
          </view>

          <!-- 表现标签标题 -->
          <text v-if="card.tags.length" class="record-title">{{ card.tags.join(" · ") }}</text>

          <!-- 正文多段 -->
          <view v-if="card.paragraphs.length" class="record-body">
            <text v-for="(paragraph, index) in card.paragraphs" :key="index" class="record-paragraph">{{ paragraph }}</text>
          </view>

          <!-- 照片 -->
          <view v-if="card.media.length" class="media-section">
            <view class="media-head">
              <text class="section-title">照片</text>
              <text class="section-count">{{ card.media.length }} 张</text>
            </view>

            <view v-if="canWrite && card.highSuggestionCount" class="ai-banner">
              <text class="ai-banner-text"><text class="ai-banner-strong">{{ card.highSuggestionCount }}</text> 条高置信建议</text>
              <view class="ai-banner-btn" @click="confirmAllHigh">{{ confirmingHigh ? "确认中…" : "全部确认" }}</view>
            </view>

            <view class="media-grid">
              <view v-for="(mediaItem, index) in card.media" :key="mediaItem.id || index" class="photo-cell">
                <view v-if="!failedMedia.has(index)" class="photo-open" role="button" :aria-label="'预览第' + (index + 1) + '张照片'" @click="openPreview(index)">
                  <image
                    class="photo-img"
                    :src="mediaItem.thumb_url || mediaItem.file_url"
                    mode="aspectFill"
                    @error="markMediaFailed(index)"
                  />
                  <text v-if="mediaItem.is_group_photo" class="photo-flag">大合影</text>
                  <text v-else-if="suggestionsOf(mediaItem).length" class="photo-flag is-ai">AI 建议</text>
                  <view v-if="namedNames(mediaItem).length" class="photo-caption">
                    <text class="photo-caption-label">点名</text>
                    <text
                      v-for="name in namedNames(mediaItem)"
                      :key="name"
                      class="photo-kid"
                    >{{ name }}</text>
                  </view>
                </view>
                <view v-else class="photo-fail" @click="retryMedia(index)">
                  <text class="photo-fail-text">加载失败</text>
                  <text class="photo-fail-retry">重试</text>
                </view>
              </view>
            </view>

            <!-- 大合影 · 一键全班（仅全班记录；名单口径由服务端定） -->
            <view
              v-for="group in canWrite ? card.groupPhotos : []"
              :key="'group-' + group.media.id"
              class="group-photo-btn"
              :class="{ 'is-busy': rosterBusyId === group.media.id }"
              @click="applyRoster(group.media)"
            >
              <view class="group-photo-copy">
                <text class="group-photo-title">大合影 · 一键全班</text>
                <text class="group-photo-sub">
                  {{ presentLoaded ? `当日到场 ${presentIds.length} 人` : "当日到场名单待取" }}
                </text>
              </view>
            </view>

            <!-- AI 识别建议：按张分组 -->
            <view v-for="group in canWrite ? card.aiGroups : []" :key="'ai-' + group.media.id" class="ai-card">
              <view class="ai-card-head">
                <text class="ai-card-title">AI 识别建议</text>
                <text class="ai-card-ref">第 {{ group.index + 1 }} 张</text>
              </view>
              <view v-for="suggestion in group.items" :key="suggestion.student_id" class="ai-row">
                <view class="ai-avatar">{{ String(suggestion.name || "?").slice(0, 1) }}</view>
                <view class="ai-person">
                  <text class="ai-name">{{ suggestion.name }}</text>
                  <text
                    class="status"
                    :class="suggestion.tier === 'high' ? 'status-ok' : 'status-pending'"
                  >{{ suggestion.tier === "high" ? "高置信" : "待确认" }}</text>
                </view>
                <view class="ai-actions">
                  <view class="mini-btn yes" @click="reviewSuggestion(group.media, suggestion, 'confirm')">确认</view>
                  <view class="mini-btn" @click="reviewSuggestion(group.media, suggestion, 'reject')">拒绝</view>
                </view>
              </view>
            </view>
            <text v-if="aiDoneVisible" class="ai-done">识别建议已处理完</text>
          </view>

          <!-- 相关孩子（仅个体记录有值） -->
          <view v-if="card.relatedStudents.length" class="related-section">
            <text class="section-title">相关孩子<span class="section-count">（{{ card.relatedCount }}人）</span></text>
            <view class="kid-list">
              <view v-for="student in card.relatedShown" :key="student.id" class="kid-pill">
                <image @error="onMediaError"
                  v-if="student.avatar"
                  class="kid-avatar-img"
                  :src="student.avatar"
                  mode="aspectFill"
                />
                <view v-else class="kid-avatar">{{ String(student.name || "?").slice(0, 1) }}</view>
                <text class="kid-name">{{ student.name }}</text>
              </view>
              <view v-if="card.relatedMore" class="kid-pill kid-more">+{{ card.relatedMore }}</view>
            </view>
          </view>

          <!-- 互动条 -->
          <view class="record-bar">
            <view class="record-stats">
              <text class="stat">{{ card.record.likes_count || 0 }} 个点赞</text>
              <text v-if="commentsLoaded" class="stat">{{ card.displayCommentTotal }} 条评论</text>
            </view>
            <view class="record-actions">
              <view v-if="canWrite" class="action-btn" @click="goEdit">编辑</view>
              <view class="action-btn" @click="handleShare">分享</view>
              <view
                v-if="canGrant && card.achievements.length"
                class="action-btn award-trigger"
                @click="grantOpen = !grantOpen"
              >{{ grantOpen ? "收起" : "授徽章" }}</view>
            </view>
          </view>
        </view>

        <!-- 授徽章面板 -->
        <view v-if="grantOpen && canGrant" class="award-panel">
          <view class="award-head">
            <view class="award-head-copy">
              <text class="award-title">授徽章</text>
              <text class="award-sub">选一枚徽章，授予参与活动的小朋友</text>
            </view>
            <view class="panel-close" @click="grantOpen = false">
              <text class="icon">&#xeb99;</text>
            </view>
          </view>

          <view class="badge-row">
            <view
              v-for="achievement in card.achievements"
              :key="achievement.id"
              class="badge-choice"
              :class="{ 'is-selected': grant.achievement_id === achievement.id }"
              @click="selectAchievement(achievement.id)"
            >
              <image @error="onMediaError" v-if="achievement.icon" class="badge-choice-icon" :src="achievement.icon" mode="aspectFit" />
              <text class="badge-choice-label">{{ achievement.name }}</text>
            </view>
          </view>

          <template v-if="grant.achievement_id">
            <text class="field-label">授予给</text>
            <view v-if="card.students.length" class="kid-choices">
              <view
                v-for="student in card.students"
                :key="student.student_id"
                class="kid-choice"
                :class="{ 'is-on': grant.student_ids.includes(student.student_id) }"
                @click="toggleGrantStudent(student.student_id)"
              >{{ student.name }}</view>
            </view>
            <text class="award-hint">{{ card.awardHint }}</text>

            <view class="witness-row" @click="grant.as_witness = !grant.as_witness">
              <view class="witness-box" :class="{ 'is-on': grant.as_witness }">
                <text class="icon">&#xeb7b;</text>
              </view>
              <text>本记录作为获奖见证</text>
            </view>

            <view class="award-submit" @click="doGrant">{{ grant.granting ? "授予中..." : "确认授予" }}</view>
          </template>
        </view>

        <!-- 家长评论 -->
        <view class="comments-card">
          <view class="comments-head">
            <text class="section-title">家长评论<text v-if="commentsLoaded" class="section-count">（{{ card.displayCommentTotal }}条）</text></text>
          </view>

          <view v-if="showCommentsRefreshError" class="comment-state is-error">
            <text class="comment-state-title">{{ card.commentsError }}</text>
            <text class="comment-state-copy">已保留已加载的评论，请重试刷新。</text>
            <view class="comment-state-retry" @click="retryComments">重试</view>
          </view>
          <view v-if="showCommentsLoading" class="comment-state">
            <view class="comment-state-spinner" />
            <text>评论加载中…</text>
          </view>
          <view v-else-if="showCommentsError" class="comment-state is-error">
            <text class="comment-state-title">{{ card.commentsError }}</text>
            <text class="comment-state-copy">评论暂不可用，请重试加载。</text>
            <view class="comment-state-retry" @click="retryComments">重试</view>
          </view>
          <view v-else-if="card.comments.length" class="comment-list">
            <view v-for="comment in card.comments" :key="comment.id" class="comment">
              <image @error="onMediaError"
                v-if="comment.user?.avatar"
                class="comment-avatar-img"
                :src="comment.user.avatar"
                mode="aspectFill"
              />
              <view v-else class="comment-avatar">{{ initialOf(comment.user) }}</view>
              <view class="comment-main">
                <view class="comment-top">
                  <text class="comment-name">{{ commentName(comment.user) }}</text>
                  <text v-if="relationText(comment.user)" class="role-tag">{{ relationText(comment.user) }}</text>
                  <text class="comment-time">{{ formatCommentTime(comment.created_at) }}</text>
                </view>
                <text class="comment-text">{{ comment.content }}</text>
                <view v-if="canWrite" class="comment-actions">
                  <view
                    class="link-btn"
                    :class="{ 'is-on': comment.liked }"
                    @click="toggleCommentLike(comment)"
                  >赞 {{ comment.likes_count || 0 }}</view>
                  <view class="link-btn" @click="startReply(comment)">回复</view>
                </view>

                <view v-if="comment.replies?.length" class="reply-thread">
                  <view v-for="reply in comment.replies" :key="reply.id" class="reply-card">
                    <view class="reply-head">
                      <text class="reply-name">{{ commentName(reply.user, '老师') }}</text>
                      <text v-if="relationText(reply.user)" class="role-tag">{{ relationText(reply.user) }}</text>
                      <text class="comment-time">{{ formatCommentTime(reply.created_at) }}</text>
                    </view>
                    <text class="reply-text">{{ reply.content }}</text>
                    <view v-if="canWrite" class="comment-actions">
                      <view
                        class="link-btn"
                        :class="{ 'is-on': reply.liked }"
                        @click="toggleCommentLike(reply)"
                      >赞 {{ reply.likes_count || 0 }}</view>
                    </view>
                  </view>
                </view>
              </view>
            </view>
            <view
              v-if="hasMoreComments"
              class="comment-more"
              :class="{ 'is-busy': loadingMore }"
              @click="loadMoreComments()"
            >{{ loadingMore ? "加载中…" : "加载更多评论" }}</view>
          </view>
          <view v-else-if="showCommentsPendingRefresh" class="comment-state">
            <view class="comment-state-spinner" />
            <text>评论已发布，正在刷新…</text>
          </view>
          <view v-else-if="!card.commentsError" class="comment-empty">
            <view class="comment-empty-icon">
              <text class="icon">&#xeb51;</text>
            </view>
            <text class="comment-empty-text">还没有家长评论</text>
            <view v-if="canWrite" class="empty-cta" @click="focusComment">写第一条评论</view>
          </view>
        </view>
      </template>
    </view>

    <!-- 固定评论栏 -->
    <template #bottom>
      <view v-for="(composer, composerIndex) in composerViews" :key="composerIndex" class="comment-bar" :class="{ 'is-locked': locked }">
        <view v-if="composer.replyTo" class="reply-strip">
          <text class="reply-context">回复 {{ composer.replyTo.name }}</text>
          <view class="cancel-reply" @click="cancelReply">取消</view>
        </view>
        <view v-if="commentsError" class="composer-error" role="status">
          <text>{{ composer.commentText.trim() ? "草稿已保留，重试成功后可发送" : "重试成功后可发表评论" }}</text>
          <button class="comment-state-retry" :disabled="commentsLoading" @click="retryComments">
            {{ commentsLoading ? "重试中…" : "重新加载" }}
          </button>
        </view>
        <view v-else-if="commentsLoading" class="composer-pending" role="status">
          {{ composer.commentText.trim() ? "草稿已保留，加载完成后可发送" : "加载完成后可发表评论" }}
        </view>
        <view v-else class="composer">
          <input
            :value="composer.commentText"
            @input="onCommentInput"
            class="comment-input"
            type="text"
            :disabled="locked || commentsLoading"
            :focus="inputFocused"
            :maxlength="200"
            placeholder="请输入评论..."
            placeholder-style="color: #94A3B8"
            confirm-type="send"
            @blur="inputFocused = false"
            @confirm="submitComment"
          />
          <view
            class="send-btn"
            role="button"
            aria-label="发送评论"
            :aria-disabled="Boolean(sendDisabled)"
            :class="{ 'is-disabled': sendDisabled }"
            @click="submitComment"
          >
            <text class="icon">&#xf0d9;</text>
          </view>
        </view>
      </view>
    </template>

    <!-- 照片预览（底部弹层） -->
    <view v-for="(preview, sheetIndex) in previewViews" :key="sheetIndex" class="preview-layer">
      <view class="preview-backdrop" @click="closePreview" />
      <view class="preview-sheet">
        <view class="preview-head">
          <text class="preview-title">照片预览</text>
          <view class="preview-close" role="button" aria-label="关闭照片预览" @click="closePreview">
            <text class="icon">&#xeb99;</text>
          </view>
        </view>
        <swiper class="preview-swiper" :current="previewIndex" @change="onPreviewChange">
          <swiper-item v-for="(mediaItem, index) in preview.media" :key="mediaItem.id || index">
            <image @error="onMediaError" class="preview-img" :src="mediaItem.file_url || mediaItem.thumb_url" mode="aspectFit" />
          </swiper-item>
        </swiper>
        <text class="preview-meta">{{ preview.previewMeta }}</text>
        <view v-if="preview.media.length > 1" class="preview-nav">
          <view class="preview-nav-btn" :class="{ 'is-disabled': previewIndex === 0 }" @click="stepPreview(-1)">上一张</view>
          <view class="preview-nav-btn" :class="{ 'is-disabled': previewIndex === preview.media.length - 1 }" @click="stepPreview(1)">下一张</view>
        </view>
      </view>
    </view>
  </PageShell>
</template>

<style scoped lang="scss">
.icon {
  font-family: remixicon;
  font-style: normal;
  line-height: 1;
}

.detail-page {
  display: flex;
  flex-direction: column;
  gap: $spacing-lg;
  padding-bottom: $spacing-xl;
}

.readonly-notice {
  margin-top: $spacing-lg;
  padding: $spacing-sm $spacing-md;
  border-radius: $border-radius-lg;
  background: $color-semantic-warning-bg;
  color: $color-semantic-warning-strong;
  font-size: $typography-font-size-sm;
  line-height: 1.6;
}

/* ---------- 记录主卡 ---------- */
.record-card {
  padding: $spacing-lg;
  border-radius: $border-radius-dna-card;
  background: $color-identity-dna-card;
  border: 1rpx solid $color-identity-dna-hair;
}

.record-author {
  display: flex;
  align-items: center;
  gap: $spacing-lg;
}

.avatar {
  flex: none;
  width: $component-avatar-md;
  height: $component-avatar-md;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  background: $color-identity-dna-sage-pale;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-xl;
  font-weight: $typography-font-weight-semibold;
  line-height: 1;
}

.avatar-img {
  width: 100%;
  height: 100%;
}

.author-info {
  min-width: 0;
}

.author-name {
  display: block;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-lg;
  font-weight: $typography-font-weight-semibold;
  line-height: 1.4;
}

.author-time {
  display: block;
  margin-top: 4rpx;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-sm;
  line-height: 1.4;
}

.record-title {
  display: block;
  margin-top: $spacing-lg;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-2xl;
  font-weight: $typography-font-weight-semibold;
  line-height: 1.4;
}

.record-body {
  margin-top: $spacing-md;
}

.record-paragraph {
  display: block;
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-md;
  line-height: 1.75;
  overflow-wrap: anywhere;

  & + .record-paragraph {
    margin-top: $spacing-xs;
  }
}

/* ---------- 区块标题 ---------- */
.section-title {
  color: $color-identity-dna-pine;
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-lg;
  font-weight: $typography-font-weight-normal;
  line-height: 1.4;
}

.section-count {
  color: $color-identity-dna-ink-mid;
  font-size: $typography-font-size-sm;
  font-weight: $typography-font-weight-normal;
}

/* ---------- 照片 ---------- */
.media-section {
  margin-top: $spacing-xl;
}

.media-head {
  display: flex;
  align-items: baseline;
  gap: $spacing-md;
  margin-bottom: $spacing-md;
}

.ai-banner {
  display: flex;
  align-items: center;
  gap: $spacing-md;
  margin-bottom: $spacing-lg;
  padding: $spacing-md $spacing-lg;
  border-radius: $border-radius-lg;
  background: $color-semantic-info-bg;
}

.ai-banner-text {
  flex: 1;
  min-width: 0;
  color: $color-semantic-info;
  font-size: $typography-font-size-base;
  line-height: 1.4;
}

.ai-banner-strong {
  color: $color-semantic-info;
  font-weight: $typography-font-weight-semibold;
}

.ai-banner-btn {
  flex: none;
  min-height: 72rpx;
  padding: 0 $spacing-lg;
  display: flex;
  align-items: center;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  background: $color-identity-dna-card;
  color: $color-semantic-info;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-medium;
}

.media-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: $spacing-sm;
}

.photo-cell {
  min-width: 0;
}

.photo-open {
  position: relative;
  width: 100%;
  height: 202rpx;
  overflow: hidden;
  border-radius: $border-radius-xl;
  background: $color-identity-dna-bone-cool;
}

.photo-img {
  width: 100%;
  height: 100%;
  display: block;
}

.photo-flag {
  position: absolute;
  top: $spacing-xs;
  left: $spacing-xs;
  z-index: 2;
  padding: 2rpx $spacing-xs;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  background: $color-identity-dna-card;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-xs;
  font-weight: $typography-font-weight-medium;
  line-height: 1.6;
}

.photo-flag.is-ai {
  color: $color-semantic-info;
}

.photo-caption {
  position: absolute;
  right: 0;
  bottom: 0;
  left: 0;
  z-index: 2;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 2rpx;
  padding: $spacing-xs;
  background: $color-identity-dna-card;
}

.photo-caption-label {
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-xs;
}

.photo-kid {
  max-width: 100%;
  padding: 0 $spacing-xs;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  background: $color-identity-dna-sage-pale;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-xs;
  line-height: 1.6;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.photo-fail {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2rpx;
  width: 100%;
  height: 202rpx;
  padding: $spacing-xs;
  border: 2rpx dashed $color-identity-dna-hair;
  border-radius: $border-radius-xl;
  background: $color-identity-dna-card;
  color: $color-identity-dna-ink-mid;
}

.photo-fail-text {
  font-size: $typography-font-size-xs;
}

.photo-fail-retry {
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-xs;
  font-weight: $typography-font-weight-medium;
}

.group-photo-btn {
  display: flex;
  align-items: center;
  width: 100%;
  min-height: 112rpx;
  margin-top: $spacing-md;
  padding: $spacing-md $spacing-lg;
  border-radius: $border-radius-xl;
  background: $color-identity-dna-sage-pale;
  color: $color-identity-dna-sage-deep;
}

.group-photo-btn.is-busy {
  opacity: 0.6;
}

.group-photo-copy {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2rpx;
}

.group-photo-title {
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-medium;
}

.group-photo-sub {
  color: $color-semantic-success;
  font-size: $typography-font-size-xs;
}

/* AI 识别建议 */
.ai-card {
  margin-top: $spacing-md;
  padding: $spacing-lg;
  border: 1rpx solid $color-identity-dna-hair;
  border-radius: $border-radius-xl;
  background: $color-identity-dna-card;
}

.ai-card-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: $spacing-md;
  margin-bottom: $spacing-xs;
}

.ai-card-title {
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-semibold;
}

.ai-card-ref {
  color: $color-identity-dna-ink-mid;
  font-size: $typography-font-size-xs;
}

.ai-row {
  display: flex;
  align-items: center;
  gap: $spacing-md;
  min-width: 0;
  padding: $spacing-xs 0;

  & + .ai-row {
    border-top: 1rpx solid $color-identity-dna-hair-soft;
  }
}

.ai-avatar {
  flex: none;
  width: 64rpx;
  height: 64rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  background: $color-identity-dna-bone-cool;
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-sm;
  font-weight: $typography-font-weight-medium;
}

.ai-person {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: $spacing-xs;
}

.ai-name {
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-base;
}

.status {
  padding: 0 $spacing-xs;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  font-size: $typography-font-size-xs;
  line-height: 1.6;
}

.status-ok {
  background: $color-identity-dna-sage-pale;
  color: $color-semantic-success;
}

.status-pending {
  background: $color-identity-dna-bone-cool;
  color: $color-identity-dna-ink-bone;
}

.ai-actions {
  flex: none;
  display: flex;
  gap: $spacing-xs;
}

.mini-btn {
  min-height: 72rpx;
  min-width: 96rpx;
  padding: 0 $spacing-sm;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 1rpx solid $color-identity-dna-hair;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  background: $color-identity-dna-card;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-base;
}

.mini-btn.yes {
  border-color: transparent;
  background: $color-identity-dna-pine;
  color: $color-text-on-brand;
}

.ai-done {
  display: block;
  margin-top: $spacing-xs;
  color: $color-identity-dna-ink-mid;
  font-size: $typography-font-size-sm;
}

/* ---------- 相关孩子 ---------- */
.related-section {
  margin-top: $spacing-xl;
}

.kid-list {
  display: flex;
  flex-wrap: wrap;
  gap: $spacing-xs;
  margin-top: $spacing-md;
}

.kid-pill {
  display: inline-flex;
  align-items: center;
  gap: $spacing-xs;
  max-width: 100%;
  min-height: 80rpx;
  padding: 0 $spacing-md 0 $spacing-xs;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  background: $color-identity-dna-bone-cool;
}

.kid-avatar {
  flex: none;
  width: 56rpx;
  height: 56rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  background: $color-identity-dna-sage-pale;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-xs;
  font-weight: $typography-font-weight-semibold;
}

.kid-avatar-img {
  flex: none;
  width: 56rpx;
  height: 56rpx;
  border-radius: calc($border-radius-full / 2rpx * 1px);
}

.kid-name {
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-base;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.kid-more {
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-base;
}

/* ---------- 互动条 ---------- */
.record-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: $spacing-md;
  margin-top: $spacing-xl;
  padding-top: $spacing-lg;
  border-top: 1rpx solid $color-identity-dna-hair;
}

.record-stats {
  display: flex;
  flex-wrap: wrap;
  gap: $spacing-lg;
  min-width: 0;
}

.stat {
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-sm;
}

.record-actions {
  display: flex;
  flex-wrap: wrap;
  gap: $spacing-xs;
}

.action-btn {
  min-height: 88rpx;
  padding: 0 $spacing-lg;
  display: flex;
  align-items: center;
  border: 1rpx solid $color-identity-dna-hair;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  background: $color-identity-dna-card;
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-base;
}

.award-trigger {
  border-color: transparent;
  background: $color-identity-dna-sage-pale;
  color: $color-identity-dna-pine;
}

/* ---------- 授徽章面板 ---------- */
.award-panel {
  padding: $spacing-xl;
  border-radius: $border-radius-dna-card;
  background: $color-identity-dna-card;
  box-shadow: $shadow-md;
}

.award-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: $spacing-md;
}

.award-head-copy {
  min-width: 0;
}

.award-title {
  display: block;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-lg;
  font-weight: $typography-font-weight-semibold;
}

.award-sub {
  display: block;
  margin-top: $spacing-xs;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-sm;
  line-height: 1.6;
}

.panel-close {
  flex: none;
  width: 88rpx;
  height: 88rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  background: $color-identity-dna-bone-cool;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-lg;
}

.badge-row {
  display: flex;
  flex-wrap: wrap;
  gap: $spacing-xs;
  margin-top: $spacing-lg;
}

.badge-choice {
  min-height: 88rpx;
  max-width: 100%;
  padding: 0 $spacing-lg;
  display: inline-flex;
  align-items: center;
  gap: $spacing-xs;
  border: 1rpx solid $color-identity-dna-hair;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  background: $color-identity-dna-card;
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-base;
}

.badge-choice.is-selected {
  border-color: $color-identity-dna-pine;
  background: $color-identity-dna-sage-pale;
  color: $color-identity-dna-pine;
}

.badge-choice-icon {
  width: 40rpx;
  height: 40rpx;
  border-radius: $border-radius-sm;
}

.badge-choice-label {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.field-label {
  display: block;
  margin: $spacing-xl 0 $spacing-xs;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-sm;
}

.kid-choices {
  display: flex;
  flex-wrap: wrap;
  gap: $spacing-xs;
}

.kid-choice {
  min-height: 88rpx;
  padding: 0 $spacing-xl;
  display: inline-flex;
  align-items: center;
  border: 1rpx solid $color-identity-dna-hair;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  background: $color-identity-dna-card;
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-base;
}

.kid-choice.is-on {
  border-color: $color-identity-dna-pine;
  background: $color-identity-dna-sage-pale;
  color: $color-identity-dna-pine;
  font-weight: $typography-font-weight-medium;
}

.award-hint {
  display: block;
  margin-top: $spacing-md;
  color: $color-identity-dna-ink-mid;
  font-size: $typography-font-size-sm;
}

.witness-row {
  display: flex;
  align-items: center;
  gap: $spacing-md;
  min-height: 88rpx;
  margin-top: $spacing-xs;
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-base;
}

.witness-box {
  flex: none;
  width: 44rpx;
  height: 44rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 2rpx solid $color-identity-dna-hair;
  border-radius: $border-radius-sm;
  background: $color-identity-dna-card;
  color: transparent;
  font-size: $typography-font-size-xs;
}

.witness-box.is-on {
  border-color: $color-identity-dna-pine;
  background: $color-identity-dna-pine;
  color: $color-text-on-brand;
}

.award-submit {
  width: 100%;
  min-height: 96rpx;
  margin-top: $spacing-lg;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  background: $color-identity-dna-pine;
  color: $color-identity-dna-card;
  font-size: $typography-font-size-lg;
  font-weight: $typography-font-weight-medium;
}

/* ---------- 评论 ---------- */
.comments-card {
  padding: $spacing-lg;
  border-radius: $border-radius-dna-card;
  background: $color-identity-dna-card;
  border: 1rpx solid $color-identity-dna-hair;
}

.comments-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: $spacing-md;
  margin-bottom: $spacing-md;
}

.comment-list {
  display: flex;
  flex-direction: column;
  gap: $spacing-xl;
}

// 文本按钮：沿用评论区字号与品牌色，不新增底色，避免把翻页做成第二个主操作。
.comment-more {
  min-height: $component-input-height;
  display: flex;
  align-items: center;
  justify-content: center;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-sm;
  font-weight: $typography-font-weight-medium;
}

.comment-more.is-busy {
  color: $color-identity-dna-ink-mid;
}

.comment {
  display: flex;
  gap: $spacing-lg;
  min-width: 0;
}

.comment-avatar {
  flex: none;
  width: $component-avatar-sm;
  height: $component-avatar-sm;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  background: $color-semantic-info-bg;
  color: $color-semantic-info;
  font-size: $typography-font-size-md;
  font-weight: $typography-font-weight-semibold;
}

.comment-avatar-img {
  flex: none;
  width: $component-avatar-sm;
  height: $component-avatar-sm;
  border-radius: calc($border-radius-full / 2rpx * 1px);
}

.comment-main {
  flex: 1;
  min-width: 0;
}

.comment-top {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: $spacing-xs;
  min-width: 0;
}

.comment-name {
  max-width: 100%;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-medium;
  overflow: hidden;
  text-overflow: ellipsis;
}

.role-tag {
  padding: 0 $spacing-xs;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  background: $color-semantic-info-bg;
  color: $color-semantic-info;
  font-size: $typography-font-size-xs;
  line-height: 1.6;
}

.comment-time {
  color: $color-identity-dna-ink-mid;
  font-size: $typography-font-size-xs;
}

.comment-text {
  display: block;
  margin-top: $spacing-xs;
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-md;
  line-height: 1.6;
  overflow-wrap: anywhere;
}

.comment-actions {
  display: flex;
  gap: $spacing-lg;
  margin-top: $spacing-xs;
}

.link-btn {
  min-height: 72rpx;
  display: inline-flex;
  align-items: center;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-sm;
}

.link-btn.is-on {
  color: $color-identity-dna-pine;
}

.reply-thread {
  margin-top: $spacing-xs;
}

.reply-card {
  padding: $spacing-md $spacing-lg;
  border-radius: $border-radius-lg;
  background: $color-identity-dna-bone-cool;

  & + .reply-card {
    margin-top: $spacing-xs;
  }
}

.reply-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: $spacing-xs;
}

.reply-name {
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-sm;
  font-weight: $typography-font-weight-medium;
}

.reply-text {
  display: block;
  margin-top: $spacing-xs;
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-base;
  line-height: 1.6;
  overflow-wrap: anywhere;
}

.comment-state {
  min-height: 160rpx;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: $spacing-sm;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-base;
}

.comment-state-spinner {
  width: 40rpx;
  height: 40rpx;
  border: 6rpx solid $color-identity-dna-hair-soft;
  border-top-color: $color-identity-dna-pine;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  animation: comment-spin 900ms linear infinite;
}

.comment-state.is-error {
  color: $color-identity-dna-danger;
}

.comment-state-title {
  font-weight: $typography-font-weight-semibold;
}

.comment-state-copy {
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-sm;
}

.comment-state-retry {
  min-height: 72rpx;
  padding: 0 $spacing-xl;
  display: inline-flex;
  align-items: center;
  border: 1rpx solid $color-identity-dna-danger;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  color: $color-identity-dna-danger;
  font-size: $typography-font-size-base;
}

.comment-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: $spacing-xs;
  padding: $spacing-xl $spacing-md;
  text-align: center;
}

.comment-empty-icon {
  color: $color-identity-dna-hair;
  font-size: $typography-font-size-3xl;
}

.comment-empty-text {
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-base;
}

.empty-cta {
  min-height: 88rpx;
  margin-top: $spacing-xs;
  padding: 0 $spacing-xl;
  display: inline-flex;
  align-items: center;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  background: $color-identity-dna-sage-pale;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-medium;
}

/* ---------- 骨架 ---------- */
.skeleton {
  display: flex;
  flex-direction: column;
  gap: $spacing-lg;
}

.sk-card {
  padding: $spacing-xl;
  border-radius: $border-radius-dna-card;
  background: $color-identity-dna-card;
  box-shadow: $shadow-sm;
}

.sk {
  display: block;
  background: $color-identity-dna-bone-cool;
  border-radius: $border-radius-md;
  animation: sk-pulse 1500ms $animation-easing-default infinite;
}

.sk-author {
  display: flex;
  align-items: center;
  gap: $spacing-lg;
  margin-bottom: $spacing-lg;
}

.sk-avatar {
  flex: none;
  width: $component-avatar-md;
  height: $component-avatar-md;
  border-radius: calc($border-radius-full / 2rpx * 1px);
}

.sk-lines {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: $spacing-xs;
}

.sk-title {
  width: 62%;
  height: 36rpx;
  margin-bottom: $spacing-md;
}

.sk-line {
  width: 100%;
  height: 22rpx;
  margin-bottom: $spacing-xs;
}

.sk-line-short {
  width: 40%;
}

.sk-line-mid {
  width: 72%;
}

.sk-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: $spacing-sm;
  margin-top: $spacing-lg;
}

.sk-tile {
  width: 100%;
  height: 202rpx;
  border-radius: $border-radius-xl;
}

.sk-comment {
  display: flex;
  gap: $spacing-lg;
  margin-top: $spacing-lg;
}

/* ---------- 未开通态 ---------- */
.unavailable-view {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: $spacing-md;
  padding: 160rpx $spacing-xl;
  text-align: center;
}

.unavailable-icon {
  width: 128rpx;
  height: 128rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  background: $color-semantic-warning-bg;
  color: $color-semantic-warning-strong;
  font-size: $typography-font-size-3xl;
}

.unavailable-title {
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-lg;
  font-weight: $typography-font-weight-semibold;
}

.unavailable-text {
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-md;
  line-height: 1.6;
}

/* ---------- 失败态 ---------- */
.error-view {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: $spacing-md;
  padding: 160rpx $spacing-xl;
  text-align: center;
}

.error-icon {
  width: 128rpx;
  height: 128rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  background: $color-identity-dna-danger-soft;
  color: $color-identity-dna-danger;
  font-size: $typography-font-size-3xl;
  font-weight: $typography-font-weight-bold;
}

.error-text {
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-md;
}

.retry-load-btn {
  min-height: 88rpx;
  padding: 0 $spacing-xl;
  display: inline-flex;
  align-items: center;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  background: $color-identity-dna-pine;
  color: $color-identity-dna-card;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-medium;
}

/* ---------- 固定评论栏 ---------- */
.comment-bar {
  padding: $spacing-md $component-page-padding-x calc(#{$spacing-md} + env(safe-area-inset-bottom));
  background: $color-identity-dna-card;
  border-top: 1rpx solid $color-identity-dna-hair;
  box-shadow: $shadow-lg;
}

.comment-bar.is-locked {
  opacity: 0.5;
}

.composer-pending {
  padding: $spacing-sm 0;
  text-align: center;
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-sm;
}

.composer-error {
  display: flex;
  align-items: center;
  justify-content: space-between;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-sm;
}

.composer-error .comment-state-retry {
  flex: none;
  margin: 0;
}

.reply-strip {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: $spacing-md;
  margin-bottom: $spacing-xs;
  padding: $spacing-xs $spacing-sm;
  border-radius: $border-radius-lg;
  background: $color-identity-dna-bone-cool;
}

.reply-context {
  min-width: 0;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-sm;
}

.cancel-reply {
  flex: none;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-sm;
  font-weight: $typography-font-weight-medium;
}

.composer {
  display: flex;
  align-items: center;
  gap: $spacing-md;
}

.comment-input {
  flex: 1;
  min-width: 0;
  height: 88rpx;
  padding: 0 $spacing-lg;
  border: 1rpx solid $color-identity-dna-hair;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  background: $color-identity-dna-bone-cool;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-md;
}

.send-btn {
  flex: none;
  width: 88rpx;
  height: 88rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  background: $color-identity-dna-pine;
  color: $color-identity-dna-card;
  font-size: $typography-font-size-xl;
}

.send-btn.is-disabled {
  background: $color-identity-dna-bone-cool;
  color: $color-identity-dna-ink-mid;
}

/* ---------- 预览弹层 ---------- */
.preview-layer {
  position: fixed;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  z-index: 120;
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
  align-items: center;
}

.preview-backdrop {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  background: $color-identity-dna-pine;
  opacity: 0.45;
}

.preview-sheet {
  position: relative;
  z-index: 1;
  width: 100%;
  padding: $spacing-sm $spacing-xl calc(#{$spacing-xl} + env(safe-area-inset-bottom));
  background: $color-identity-dna-card;
  border-radius: $border-radius-2xl $border-radius-2xl 0 0;
  box-shadow: $shadow-lg;
}

.preview-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: $spacing-md;
}

.preview-title {
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-md;
  font-weight: $typography-font-weight-semibold;
}

.preview-close {
  width: 88rpx;
  height: 88rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  background: $color-identity-dna-bone-cool;
  color: $color-identity-dna-ink-bone;
}

.preview-swiper {
  width: 100%;
  height: 480rpx;
  margin-top: $spacing-sm;
}

.preview-img {
  width: 100%;
  height: 100%;
}

.preview-meta {
  display: block;
  margin-top: $spacing-sm;
  color: $color-identity-dna-ink-mid;
  font-size: $typography-font-size-sm;
  text-align: center;
}

.preview-nav {
  display: flex;
  justify-content: space-between;
  gap: $spacing-md;
  margin-top: $spacing-sm;
}

.preview-nav-btn {
  min-height: 88rpx;
  padding: 0 $spacing-lg;
  display: flex;
  align-items: center;
  border-radius: calc($border-radius-full / 2rpx * 1px);
  background: $color-identity-dna-bone-cool;
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-base;
}

.preview-nav-btn.is-disabled {
  color: $color-identity-dna-ink-mid;
}

@keyframes comment-spin {
  to {
    transform: rotate(360deg);
  }
}

@keyframes sk-pulse {
  0%,
  100% {
    opacity: 0.55;
  }
  50% {
    opacity: 1;
  }
}
</style>
