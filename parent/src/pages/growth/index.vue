<script setup>
import { computed, ref, watch } from "vue"
import { onShow, onHide, onPullDownRefresh, onReachBottom, onUnload } from "@dcloudio/uni-app"
import { ensureLogin } from "@/utils/login"
import { getSessionVersion, getToken } from "@/utils/auth"
import { canWriteModule, getModuleAccess, hasModule, loadEntitlements, watchModuleBoundary } from "@/utils/entitlements"
import { fetchGrowthFeed, likeGrowth, unlikeGrowth } from "@/api/parent-growth"
import { fetchParentHomeOverview } from "@/api/parent-home"
import { getCurrentStudentId, getSelectionRevision, syncCurrentStudentFromOverview } from "@/utils/currentStudent"
import { syncTabBar } from "@/utils/tabbar"
import {
  formatDateLabel,
  formatDayGroupLabel,
  formatClock,
  formatYmd,
  monthKeyOf
} from "@/utils/time"
import DnaPage from "@/dna/DnaPage.vue"
import DnaCard from "@/dna/DnaCard.vue"
import DnaButton from "@/dna/DnaButton.vue"
import DnaStateBlock from "@/dna/DnaStateBlock.vue"
import { createMediaErrorHandler } from "@/utils/mediaRefresh"
import { parentSession } from "@/utils/dedicatedSession.mjs"

const PAGE_SIZE = 20
const FILTERS = [
  { key: "all", label: "全部" },
  { key: "month", label: "本月" },
  { key: "photo", label: "有照片" },
  { key: "individual", label: "只看孩子" }
]

const feeds = ref([])
const loading = ref(false)
const retrying = ref(false)
const hasLoaded = ref(false)
const loadError = ref("")
const refreshError = ref("")
const loadMoreError = ref("")
const loadingMore = ref(false)
const locked = ref(false)
const currentStudentId = ref(getCurrentStudentId())
const childInfo = ref({ name: "", class: "" })
const page = ref(0)
const total = ref(0)
const activeFilter = ref("all")
const photoGrid = ref({ open: false, recordId: null })
const preview = ref({ open: false, index: 0, recordId: null })
const entVersion = ref(0)
const moduleState = computed(() => {
  entVersion.value
  return getModuleAccess("growth").state
})
const canWrite = computed(() => {
  entVersion.value
  return canWriteModule("growth")
})
const readOnly = computed(() => moduleState.value === "expired")
const boundaryWatch = watchModuleBoundary("growth", () => {
  entVersion.value += 1
})

// 完整刷新与分页共用序号：切孩子或 onShow 重载后，旧分页响应不得回填。
let loadSeq = 0
let hidden = false
let displayedScope = ""
const likePending = ref(new Set())
const likeVersions = new Map()
const onMediaError = createMediaErrorHandler(() => loadData())

const isFirstLoading = computed(() => loading.value && !hasLoaded.value && feeds.value.length === 0)
const showError = computed(() => Boolean(loadError.value) && feeds.value.length === 0)
const showEmpty = computed(
  () => hasLoaded.value && !showError.value && !locked.value && feeds.value.length === 0
)
const pageLocked = computed(() => locked.value || isFirstLoading.value || showError.value)
const hasMore = computed(() => feeds.value.length < total.value)
const childLabel = computed(
  () => [childInfo.value.name, childInfo.value.class].filter(Boolean).join(" · ") || "孩子"
)
const photoGridRecord = computed(
  () => feeds.value.find(item => item.id === photoGrid.value.recordId) || null
)
const photoGridItems = computed(() => photoGridRecord.value ? photoList(photoGridRecord.value) : [])
const previewRecord = computed(
  () => feeds.value.find(item => item.id === preview.value.recordId) || null
)
const previewItems = computed(() => previewRecord.value ? photoList(previewRecord.value) : [])
const previewCurrent = computed(() => previewItems.value[preview.value.index] || null)
const previewCaption = computed(() => {
  const record = previewRecord.value
  if (!record) return "成长记录"
  return [record.creator?.nickname, recordDateLabel(record)].filter(Boolean).join(" · ")
})

watch(previewItems, items => {
  if (preview.value.open && items.length === 0) closePreview()
})
watch(photoGridItems, items => {
  if (photoGrid.value.open && items.length === 0) closePhotoGrid()
})

function isVideo(media) {
  return media?.file_type === "video"
}

// 个体记录的照片本就属于当前孩子；全班记录只展示已确认点到当前孩子的媒体。
function mediaBelongsToChild(media) {
  const sid = currentStudentId.value
  return Boolean(sid && media && Array.isArray(media.student_ids) && media.student_ids.includes(sid))
}

function mediaFor(item) {
  const media = Array.isArray(item?.media) ? item.media : []
  if (item?.scope === "individual") return media
  if (!currentStudentId.value) return []
  return media.filter(mediaBelongsToChild)
}

function photoList(item) {
  return mediaFor(item).filter(media => !isVideo(media))
}

function videoList(item) {
  return mediaFor(item).filter(isVideo)
}

function visiblePhotos(item) {
  return photoList(item).slice(0, 3)
}

function isVisibleInChildView(item) {
  if (item.scope === "individual") return true
  if (!currentStudentId.value) return false
  const media = Array.isArray(item.media) ? item.media : []
  return media.some(mediaBelongsToChild)
}

const filteredFeeds = computed(() => {
  let list = feeds.value
  if (activeFilter.value === "month") {
    const currentMonth = monthKeyOf(formatYmd(new Date()))
    list = list.filter(item => monthKeyOf(item.date) === currentMonth)
  } else if (activeFilter.value === "photo") {
    list = list.filter(item => mediaFor(item).length > 0)
  } else if (activeFilter.value === "individual") {
    list = list.filter(isVisibleInChildView)
  }
  return list
})

// 小程序的 v-if 分支退出时，未提交的顶层绑定会留在 Page.data。
// 每个区域最多一份，关闭时由 v-for 明确提交空数组，连同旧记录和媒体一起移除。
const growthViews = computed(() => locked.value ? [] : [{
  label: isFirstLoading.value ? "" : childLabel.value,
  timelines: pageLocked.value || showEmpty.value ? [] : [filteredFeeds.value]
}])
const photoGrids = computed(() => photoGrid.value.open && photoGridItems.value.length
  ? [{ id: photoGrid.value.recordId, items: photoGridItems.value }] : [])
const previews = computed(() => preview.value.open && previewCurrent.value ? [{
  id: preview.value.recordId,
  src: previewCurrent.value.file_url || previewCurrent.value.thumb_url,
  caption: previewCaption.value
}] : [])

function setFilter(filter) {
  if (pageLocked.value || !FILTERS.some(item => item.key === filter)) return
  activeFilter.value = filter
}

function recordDateLabel(item) {
  const day = formatDayGroupLabel(item?.date)
  const date = formatDateLabel(item?.date)
  if (!day) return date || "成长记录"
  return day === date ? date : `${day} · ${date}`
}

function creatorName(item) {
  return item?.creator?.nickname || "老师"
}

function creatorInitial(item) {
  return creatorName(item).slice(0, 1)
}

function recordByline(item) {
  return [creatorName(item), formatClock(item?.created_at)].filter(Boolean).join(" · ")
}

function commentLabel(item) {
  const count = Number(item?.comments_count) || 0
  return count > 0 ? `${count}条评论` : "评论"
}

function badgeKind(badge) {
  return badge?.color_kind === "warning" ? "warning" : "info"
}

function goDetail(id) {
  if (pageLocked.value || !id || !stillDisplayed() || !feeds.value.some(item => item.id === id)) return
  uni.navigateTo({ url: `/pages/growth/detail?id=${id}` })
}

function goGrowthAlbum() {
  if (pageLocked.value || !stillDisplayed()) return
  uni.navigateTo({ url: "/pages/growth/album" })
}

function goClassAlbum() {
  if (pageLocked.value || !stillDisplayed()) return
  uni.navigateTo({ url: "/pages/album/index" })
}

function clampPhotoIndex(index, total) {
  return Math.min(Math.max(Number(index) || 0, 0), Math.max(total - 1, 0))
}

function openPhotoGrid(item) {
  if (pageLocked.value || !stillDisplayed()) return
  const items = photoList(item)
  if (!items.length) return
  photoGrid.value = { open: true, recordId: item.id }
}

function closePhotoGrid() {
  photoGrid.value = { open: false, recordId: null }
}

function openPreview(item, index) {
  if (pageLocked.value || !stillDisplayed()) return
  const items = photoList(item)
  if (!items.length) return
  closePhotoGrid()
  preview.value = {
    open: true,
    index: clampPhotoIndex(index, items.length),
    recordId: item.id
  }
}

function openPreviewFromGrid(index) {
  if (!stillDisplayed()) return
  const items = photoGridItems.value
  if (!items.length) return
  preview.value = {
    open: true,
    index: clampPhotoIndex(index, items.length),
    recordId: photoGrid.value.recordId
  }
  closePhotoGrid()
}

function closePreview() {
  preview.value = { open: false, index: 0, recordId: null }
}

function stepPreview(delta) {
  if (!stillDisplayed()) return
  const totalItems = previewItems.value.length
  if (totalItems < 2) return
  preview.value = {
    ...preview.value,
    index: (preview.value.index + delta + totalItems) % totalItems
  }
}

// 同一孩子刷新时保留在途点赞。切孩或离页时换一组，旧请求不能解锁新请求。
function resetLikes() {
  likePending.value = new Set()
  likeVersions.clear()
}

// 与详情页同口径：不做乐观翻转，只接受服务端返回的布尔状态；同一记录在途时忽略连点。
async function toggleLike(item) {
  const pending = likePending.value
  if (pageLocked.value || !stillDisplayed() || !canWriteModule("growth") || pending.has(item.id)) return
  pending.add(item.id)
  try {
    const response = item.is_liked ? await unlikeGrowth(item.id) : await likeGrowth(item.id)
    if (pending !== likePending.value || !stillDisplayed()) return
    const next = response?.data?.is_liked
    if (typeof next !== "boolean") throw new Error("点赞状态未更新")
    // 整体替换数组，避免小程序渲染层对深层属性原地赋值的 diff 不稳定。
    feeds.value = feeds.value.map(record =>
      record.id === item.id ? { ...record, is_liked: next } : record
    )
    likeVersions.set(item.id, (likeVersions.get(item.id) || 0) + 1)
  } catch (err) {
    if (pending !== likePending.value || !stillDisplayed(err)) return
    console.warn("[growth-index] like failed:", err?.message || err)
    uni.showToast({ title: err?.message || "操作失败", icon: "none" })
  } finally {
    pending.delete(item.id)
  }
}

function appendUnique(current, incoming) {
  const ids = new Set(current.map(item => item.id))
  return current.concat(incoming.filter(item => !ids.has(item.id)))
}

function growthScope() {
  return [getSessionVersion(), getSelectionRevision(), getCurrentStudentId()].join("/")
}

function clearGrowth() {
  if (displayedScope && !hidden) uni.setNavigationBarTitle({ title: "成长时光" })
  displayedScope = ""
  resetLikes()
  currentStudentId.value = null
  feeds.value = []
  total.value = 0
  page.value = 0
  hasLoaded.value = false
  childInfo.value = { name: "", class: "" }
  closePreview()
  closePhotoGrid()
}

function accessDenied(err) {
  return err?.code === "STUDENT_SELECTION_REQUIRED" || Number(err?.statusCode) === 403 ||
    [40300, 40301, 40302].includes(Number(err?.code))
}

function invalidateLoads() {
  loadSeq++
  loading.value = false
  retrying.value = false
  loadingMore.value = false
}

function stillDisplayed(err) {
  if (hidden || !displayedScope) return false
  if (displayedScope === growthScope() && !accessDenied(err)) return true
  // 点赞先收到撤权时，不能再让同时进行的刷新恢复已撤下的记录。
  if (loading.value) uni.stopPullDownRefresh()
  invalidateLoads()
  clearGrowth()
  loadError.value = "加载成长时光失败"
  return false
}

async function loadData() {
  if (hidden) return
  const seq = ++loadSeq
  let scope = getToken() ? growthScope() : null
  function checkScope() {
    if (scope !== growthScope()) throw new Error("成长记录查看范围已变化")
  }
  if (displayedScope && displayedScope !== scope) clearGrowth()
  function checkedStudent(overviewRes, sid) {
    const resolvedId = overviewRes.data?.current_student?.id
    const students = overviewRes.data?.students
    if (!Number.isSafeInteger(resolvedId) || resolvedId <= 0 || (sid && sid !== resolvedId) ||
        (Array.isArray(students) && !students.some(student => student?.id === resolvedId))) {
      clearGrowth()
      throw new Error("成长记录没有有效的孩子选择")
    }
    return resolvedId
  }
  function applyFirstPage(overviewRes, feedRes, resolvedId) {
    if (seq !== loadSeq) return
    checkScope()
    syncCurrentStudentFromOverview(overviewRes.data)
    if (getCurrentStudentId() !== resolvedId) throw new Error("未能确认当前孩子")
    currentStudentId.value = resolvedId
    displayedScope = growthScope()
    const student = overviewRes.data?.current_student
    childInfo.value = {
      name: student?.name || "",
      class: student?.class_name || ""
    }
    const list = Array.isArray(feedRes.data?.list) ? feedRes.data.list : []
    const currentById = new Map(feeds.value.map(item => [item.id, item]))
    feeds.value = list.map(record => {
      const current = currentById.get(record.id)
      const likedSinceRequest = likeVersions.has(record.id) &&
        likeVersions.get(record.id) !== likeVersionSnapshot.get(record.id)
      if (current && (likedSinceRequest || likePending.value.has(record.id))) {
        return { ...record, is_liked: current.is_liked }
      }
      return record
    })
    total.value = Number(feedRes.data?.total) || list.length
    page.value = 1
    hasLoaded.value = true
    uni.setNavigationBarTitle({
      title: childInfo.value.name ? `${childInfo.value.name}的成长时光` : "成长时光"
    })
  }
  const likeVersionSnapshot = new Map(likeVersions)
  loading.value = true
  loadingMore.value = false
  loadError.value = ""
  refreshError.value = ""
  loadMoreError.value = ""
  try {
    await ensureLogin()
    if (seq !== loadSeq) return
    if (!scope) scope = growthScope()
    checkScope()
    await loadEntitlements(true).finally(() => {
      if (seq !== loadSeq) return
      entVersion.value += 1
      boundaryWatch.restart()
    })
    if (seq !== loadSeq) return
    checkScope()
    if (!hasModule("growth")) {
      clearGrowth()
      locked.value = true
      hasLoaded.value = true
      return
    }
    locked.value = false
    const sid = getCurrentStudentId()
    // 首次不能把家庭列表当作某个孩子的成长记录。先核实编号，两路响应都有效才落盘。
    if (sid === null) {
      const overview = await fetchParentHomeOverview(sid)
      if (seq !== loadSeq) return
      checkScope()
      const resolvedId = checkedStudent(overview, sid)
      const feed = await fetchGrowthFeed({ page: 1, page_size: PAGE_SIZE, student_id: resolvedId })
      return applyFirstPage(overview, feed, resolvedId)
    }
    // 已有合法编号时保留原来的并行取数。概览与请求目标不一致时整组丢弃。
    if (!Number.isSafeInteger(sid) || sid <= 0) throw new Error("无效的孩子编号")
    const [overviewRes, feedRes] = await Promise.all([
      fetchParentHomeOverview(sid),
      fetchGrowthFeed({ page: 1, page_size: PAGE_SIZE, student_id: sid || undefined })
    ])
    if (seq !== loadSeq) return
    checkScope()
    applyFirstPage(overviewRes, feedRes, checkedStudent(overviewRes, sid))
  } catch (err) {
    if (seq !== loadSeq) return
    if (scope !== growthScope() || accessDenied(err)) clearGrowth()
    console.warn("[growth-index] load failed:", err?.message || err)
    if (feeds.value.length === 0) {
      loadError.value = "加载成长时光失败"
      uni.setNavigationBarTitle({ title: "成长时光" })
    } else {
      refreshError.value = "刷新失败，已保留上次内容"
    }
  } finally {
    if (seq === loadSeq) {
      loading.value = false
      retrying.value = false
      uni.stopPullDownRefresh()
    }
  }
}

async function loadMore() {
  if (pageLocked.value || loading.value || loadingMore.value || !hasMore.value || !stillDisplayed()) return
  const seq = loadSeq
  const sid = currentStudentId.value
  const nextPage = page.value + 1
  loadingMore.value = true
  loadMoreError.value = ""
  try {
    const response = await fetchGrowthFeed({
      page: nextPage,
      page_size: PAGE_SIZE,
      student_id: sid
    })
    if (seq !== loadSeq || !stillDisplayed()) return
    const list = Array.isArray(response.data?.list) ? response.data.list : []
    feeds.value = appendUnique(feeds.value, list)
    total.value = Number(response.data?.total) || feeds.value.length
    page.value = nextPage
    if (list.length === 0) total.value = feeds.value.length
  } catch (err) {
    if (seq !== loadSeq || !stillDisplayed(err)) return
    console.warn("[growth-index] load more failed:", err?.message || err)
    loadMoreError.value = "加载更多失败，点击重试"
  } finally {
    if (seq === loadSeq) loadingMore.value = false
  }
}

async function handleRetry() {
  if (hidden || loading.value) return
  retrying.value = true
  const retry = loadData()
  const seq = loadSeq
  await retry
  if (seq !== loadSeq) return
  if (loadError.value) {
    uni.showToast({ title: "仍无法加载，请稍后再试", icon: "none" })
  } else if (refreshError.value) {
    uni.showToast({ title: "仍无法刷新，已保留上次内容", icon: "none" })
  } else {
    uni.showToast({ title: "已重新加载", icon: "none" })
  }
}

// tabBar 页必须用 onShow：switchTab 切回来不会重跑 onLoad，切完孩子要能看到新数据。
onShow(() => {
  // 隐藏期间撤权时不能修改其他页标题，回来后先撤掉旧姓名再等待登录。
  if (hidden && !displayedScope) uni.setNavigationBarTitle({ title: "成长时光" })
  hidden = false
  syncTabBar(1)
  loadData()
})
onPullDownRefresh(loadData)
onReachBottom(loadMore)
const stopMedia = parentSession?.onMediaInvalidated(() => {
  if (loading.value && !hidden) uni.stopPullDownRefresh()
  invalidateLoads()
  clearGrowth()
  // 登录跳转可能被延迟。撤销后保留可恢复的空白状态，不再允许进入旧会话的相册。
  activeFilter.value = "all"
  locked.value = false
  loadMoreError.value = ""
  refreshError.value = ""
  loadError.value = "请重新确认查看权限"
})
function leaveGrowth() {
  hidden = true
  invalidateLoads()
  resetLikes()
  boundaryWatch.stop()
}
onHide(leaveGrowth)
onUnload(() => {
  stopMedia?.()
  leaveGrowth()
})
</script>

<template>
  <DnaPage max-width="430px">
    <view v-if="locked" class="state-wrap">
      <DnaStateBlock
        state="empty"
        title="成长时光未开通"
        description="本园暂未开通成长记录功能，请联系园所老师。"
      />
    </view>

    <template v-for="(growth, viewIndex) in growthViews" :key="viewIndex">
      <header class="page-head">
        <view class="head-text">
          <text v-if="!growth.label" class="sk sk-overline" />
          <text v-else class="head-over">{{ growth.label }}</text>
          <text class="page-title">成长时光</text>
        </view>
        <view class="head-actions">
          <button class="album-link" :disabled="pageLocked" @click="goGrowthAlbum">成长相册</button>
          <button
            class="album-link"
            aria-label="打开班级相册"
            :disabled="pageLocked"
            @click="goClassAlbum"
          >
            班级相册
          </button>
        </view>
      </header>

      <view v-if="readOnly" class="entitlement-notice">
        <text class="entitlement-notice-title">成长记录已到期</text>
        <text class="entitlement-notice-copy">历史内容仍可查看，暂不可点赞或评论，请联系园所管理员续费。</text>
      </view>

      <view v-if="isFirstLoading" class="skeleton-list">
        <DnaCard v-for="item in 3" :key="item" custom-class="skel-card">
          <view class="skel-head">
            <view class="sk skel-avatar" />
            <view class="skel-lines">
              <view class="sk skel-line" />
              <view class="sk skel-line skel-line--short" />
            </view>
          </view>
          <view class="sk skel-photo" />
          <view class="sk skel-action" />
        </DnaCard>
      </view>

      <DnaStateBlock
        v-else-if="showError"
        state="error"
        title="成长时光加载失败"
        :description="loadError"
        :action-text="retrying ? '重试中…' : '重试'"
        @action="handleRetry"
      />

      <DnaStateBlock
        v-else-if="showEmpty"
        state="empty"
        title="还没有成长记录"
        action-size="md"
        description="老师记录下孩子在园的瞬间后，会出现在这里。"
        action-text="看看班级相册"
        @action="goClassAlbum"
      />

      <template v-for="(records, timelineIndex) in growth.timelines" :key="timelineIndex">
        <view v-if="refreshError" class="refresh-error">
          <text class="refresh-error-text">{{ refreshError }}</text>
          <DnaButton type="ghost" size="sm" :block="false" :disabled="retrying" @click="handleRetry">
            重试
          </DnaButton>
        </view>

        <scroll-view scroll-x class="filters-scroll" :show-scrollbar="false">
          <view class="filters">
            <button
              v-for="filter in FILTERS"
              :key="filter.key"
              class="filter-chip"
              :class="{ 'is-active': activeFilter === filter.key }"
              :aria-pressed="activeFilter === filter.key"
              @click="setFilter(filter.key)"
            >
              {{ filter.label }}
            </button>
          </view>
        </scroll-view>

        <view class="feed">
          <DnaCard v-for="item in records" :key="item.id" custom-class="record-card">
            <view class="record-inner" @click="goDetail(item.id)">
              <view class="record-top">
                <text class="record-date">{{ recordDateLabel(item) }}</text>
              </view>

              <view v-if="item.badge" class="award" :class="'award--' + badgeKind(item.badge)">
                <text class="award-tag">获奖见证</text>
                <text class="award-name">{{ item.badge.name }}</text>
              </view>

              <text v-if="item.content" class="record-body">{{ item.content }}</text>

              <view v-if="visiblePhotos(item).length" class="photo-grid">
                <button
                  v-for="(media, index) in visiblePhotos(item)"
                  :key="media.id"
                  class="photo-tile"
                  :aria-label="`查看第 ${index + 1} 张照片，共 ${photoList(item).length} 张`"
                  @click.stop="index === 2 && photoList(item).length > 3 ? openPhotoGrid(item) : openPreview(item, index)"
                >
                  <image
                    class="photo-img"
                    :src="media.thumb_url || media.file_url"
                    mode="aspectFill"
                    @error="onMediaError"
                  />
                  <view v-if="index === 2 && photoList(item).length > 3" class="photo-more-mask">
                    <text class="photo-more-text">+{{ photoList(item).length - 3 }}</text>
                  </view>
                </button>
              </view>

              <video
                v-for="media in videoList(item)"
                :key="media.id"
                class="record-video"
                :src="media.file_url"
                :poster="media.thumb_url || ''"
                controls
                object-fit="contain"
                @click.stop
              />

              <view class="record-foot">
                <view class="author">
                  <view class="author-avatar">
                    <image
                      v-if="item.creator?.avatar"
                      class="author-avatar-img"
                      :src="item.creator.avatar"
                      mode="aspectFill"
                      @error="onMediaError"
                    />
                    <text v-else class="author-avatar-text">{{ creatorInitial(item) }}</text>
                  </view>
                  <text class="author-meta">{{ recordByline(item) }}</text>
                </view>
                <view class="actions">
                  <button class="comment-btn" @click.stop="goDetail(item.id)">{{ commentLabel(item) }}</button>
                  <button
                    class="like-btn"
                    :class="{ 'is-liked': item.is_liked, 'is-pending': likePending.has(item.id) }"
                    :aria-pressed="item.is_liked"
                    :aria-busy="likePending.has(item.id)"
                    :disabled="!canWrite || likePending.has(item.id)"
                    @click.stop="toggleLike(item)"
                  >
                    <text class="like-heart">{{ item.is_liked ? "♥" : "♡" }}</text>
                    <text class="like-label">{{ readOnly ? "仅可查看" : (item.is_liked ? "已点赞" : "点赞") }}</text>
                  </button>
                </view>
              </view>
            </view>
          </DnaCard>

          <view v-if="records.length === 0" class="filter-empty">
            <text class="filter-empty-title">这个筛选下还没有记录</text>
            <text class="filter-empty-text">{{ hasMore ? "换个筛选，或上拉加载更多" : "换个筛选试试" }}</text>
          </view>
        </view>

        <button
          v-if="hasMore || loadingMore || loadMoreError"
          class="feed-footer"
          :disabled="loadingMore"
          :aria-busy="loadingMore"
          @click="loadMore"
        >
          {{ loadingMore ? "加载中…" : loadMoreError || "上拉加载更多" }}
        </button>
        <text v-else-if="records.length" class="feed-end">已经到底了</text>
      </template>
    </template>

    <view v-for="grid in photoGrids" :key="grid.id" class="sheet-layer">
      <view class="sheet-scrim" @click="closePhotoGrid" />
      <view class="sheet photo-grid-sheet" role="dialog" aria-modal="true" aria-label="全部照片">
        <view class="sheet-handle" />
        <view class="sheet-heading">
          <text class="sheet-title">全部照片 · {{ grid.items.length }} 张</text>
          <button class="sheet-close" aria-label="关闭" @click="closePhotoGrid">×</button>
        </view>
        <view class="photo-grid sheet-photo-grid">
          <button
            v-for="(media, index) in grid.items"
            :key="media.id"
            class="photo-tile"
            :aria-label="`查看第 ${index + 1} 张照片，共 ${grid.items.length} 张`"
            @click="openPreviewFromGrid(index)"
          >
            <image
              class="photo-img"
              :src="media.thumb_url || media.file_url"
              mode="aspectFill"
              @error="onMediaError"
            />
          </button>
        </view>
      </view>
    </view>

    <view v-for="photo in previews" :key="photo.id" class="sheet-layer">
      <view class="sheet-scrim" @click="closePreview" />
      <view class="sheet photo-sheet" role="dialog" aria-modal="true" aria-label="照片查看">
        <view class="sheet-handle" />
        <view class="sheet-heading">
          <text class="sheet-title">照片</text>
          <button class="sheet-close" aria-label="关闭" @click="closePreview">×</button>
        </view>
        <view class="viewer-frame">
          <image
            class="viewer-image"
            :src="photo.src"
            mode="aspectFit"
            @error="onMediaError"
          />
        </view>
        <view class="viewer-nav">
          <button class="viewer-arrow" aria-label="上一张" @click="stepPreview(-1)">‹</button>
          <text class="viewer-count">照片 {{ preview.index + 1 }} / {{ previewItems.length }}</text>
          <button class="viewer-arrow" aria-label="下一张" @click="stepPreview(1)">›</button>
        </view>
        <text class="viewer-caption">{{ photo.caption }}</text>
      </view>
    </view>
  </DnaPage>
</template>

<style scoped lang="scss">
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

.page-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: $spacing-md;
  padding: $spacing-xs 0 $spacing-2xl;
}

.head-text {
  flex: 1 1 auto;
  min-width: 0;
}

.head-over {
  display: block;
  margin-bottom: $spacing-xs;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-xs;
  font-weight: $typography-font-weight-semibold;
  line-height: 1.4;
}

.page-title {
  display: block;
  color: $color-identity-dna-pine;
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-h1;
  font-weight: $typography-font-weight-normal;
  line-height: 1.35;
}

.head-actions {
  display: flex;
  align-items: center;
  gap: $spacing-sm;
  flex: none;
}

.album-link {
  display: flex;
  align-items: center;
  justify-content: center;
  white-space: nowrap;
  height: $component-input-height;
  margin: 0;
  padding: 0 $spacing-sm;
  border: 1rpx solid $color-identity-dna-hair;
  border-radius: $border-radius-full;
  background: $color-identity-dna-card-soft;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-sm;
  font-weight: $typography-font-weight-medium;
  line-height: 1;
}

.album-link::after,
.filter-chip::after,
.photo-tile::after,
.comment-btn::after,
.like-btn::after,
.feed-footer::after,
.sheet-close::after,
.viewer-arrow::after {
  border: 0;
}

.album-link[disabled] {
  opacity: 0.55;
}

.filters-scroll {
  width: 100%;
  margin-bottom: $spacing-lg;
  white-space: nowrap;
}

.filters {
  display: flex;
  gap: $spacing-sm;
  padding-bottom: $spacing-sm;
}

.filter-chip {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  height: calc(#{$spacing-2xl} + #{$spacing-lg});
  margin: 0;
  padding: 0 $spacing-lg;
  border: 1rpx solid $color-identity-dna-hair;
  border-radius: $border-radius-full;
  background: $color-identity-dna-card;
  color: $color-identity-dna-pine-soft;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-medium;
  line-height: 1;
}

.filter-chip.is-active {
  border-color: $color-identity-dna-pine;
  background: $color-identity-dna-pine;
  color: $color-identity-dna-bone;
}

.feed {
  display: flex;
  flex-direction: column;
  gap: $spacing-xl;
}

.record-card {
  overflow: hidden;
}

.record-inner {
  min-width: 0;
}

.record-date {
  display: block;
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-xs;
  font-weight: $typography-font-weight-semibold;
  line-height: 1.4;
}

.award {
  display: flex;
  align-items: center;
  gap: $spacing-sm;
  margin-top: $spacing-md;
  padding: $spacing-sm $spacing-lg;
  border-radius: $border-radius-xl;
  background: $color-identity-dna-marigold-soft;
}

.award--info {
  background: $color-identity-dna-blue-soft;
}

.award-tag {
  flex: none;
  padding: $spacing-xs $spacing-sm;
  border-radius: $border-radius-full;
  background: $color-identity-dna-card;
  color: $color-identity-dna-pine-soft;
  font-size: $typography-font-size-caption;
  line-height: 1;
}

.award-name {
  min-width: 0;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-semibold;
  line-height: 1.35;
  overflow-wrap: anywhere;
}

.record-body {
  display: block;
  margin-top: $spacing-md;
  color: $color-identity-dna-pine-soft;
  font-size: $typography-font-size-lg;
  line-height: 1.65;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.photo-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: $spacing-sm;
  margin-top: $spacing-lg;
}

.photo-tile {
  position: relative;
  width: 100%;
  margin: 0;
  padding: 0;
  padding-top: 100%;
  overflow: hidden;
  border: 1rpx solid $color-identity-dna-hair-soft;
  border-radius: $border-radius-xl;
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

.photo-more-mask {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background: $color-identity-dna-pine;
}

.photo-more-text {
  color: $color-identity-dna-bone;
  font-size: $typography-font-size-lg;
  font-weight: $typography-font-weight-semibold;
  line-height: 1;
}

.record-video {
  width: 100%;
  height: $spacing-7xl;
  margin-top: $spacing-lg;
  border-radius: $border-radius-xl;
  background: $color-identity-dna-pine;
}

.record-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: $spacing-md;
  min-height: $component-input-height;
  margin-top: $spacing-lg;
  padding-top: $spacing-md;
  border-top: 1rpx solid $color-identity-dna-hair-soft;
}

.author {
  display: flex;
  align-items: center;
  gap: $spacing-sm;
  min-width: 0;
}

.author-avatar {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: $spacing-2xl;
  height: $spacing-2xl;
  overflow: hidden;
  border-radius: $border-radius-full;
  background: $color-identity-dna-sage-pale;
}

.author-avatar-img {
  width: 100%;
  height: 100%;
}

.author-avatar-text {
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-caption;
  font-weight: $typography-font-weight-semibold;
  line-height: 1;
}

.author-meta {
  min-width: 0;
  overflow: hidden;
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-sm;
  line-height: 1.4;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.actions {
  display: flex;
  align-items: center;
  gap: $spacing-xs;
  flex: none;
}

.comment-btn,
.like-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: $spacing-xs;
  min-height: $component-input-height;
  margin: 0;
  padding: 0 $spacing-sm;
  border: 0;
  border-radius: $border-radius-full;
  background: transparent;
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-sm;
  font-weight: $typography-font-weight-medium;
  line-height: 1;
}

.like-btn.is-liked {
  color: $color-identity-dna-terracotta-text;
}

.like-btn.is-pending {
  opacity: 0.55;
}

.like-heart {
  font-size: $typography-font-size-2xl;
  line-height: 1;
}

.filter-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: $spacing-sm;
  padding: $spacing-2xl;
  border: 1rpx solid $color-identity-dna-hair;
  border-radius: $border-radius-dna-card;
  background: $color-identity-dna-card;
  text-align: center;
}

.filter-empty-title {
  color: $color-identity-dna-pine;
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-xl;
  font-weight: $typography-font-weight-normal;
  line-height: 1.4;
}

.filter-empty-text {
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-base;
  line-height: 1.6;
}

.feed-footer,
.feed-end {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  min-height: $component-input-height;
  margin-top: $spacing-md;
  padding: 0;
  border: 0;
  background: transparent;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-base;
  line-height: 1.4;
  text-align: center;
}

.feed-footer[disabled] {
  opacity: 0.55;
}

.refresh-error {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: $spacing-md;
  margin-bottom: $spacing-lg;
  padding: $spacing-sm $spacing-lg;
  border-radius: $border-radius-xl;
  background: $color-identity-dna-orange-soft;
}

.refresh-error-text {
  min-width: 0;
  color: $color-identity-dna-orange-text;
  font-size: $typography-font-size-base;
  line-height: 1.5;
}

.state-wrap {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 60vh;
}

.skeleton-list {
  display: flex;
  flex-direction: column;
  gap: $spacing-lg;
}

.sk {
  display: block;
  background: $color-identity-dna-skeleton;
}

.sk-overline {
  width: 40%;
  height: $spacing-lg;
  margin-bottom: $spacing-sm;
  border-radius: $border-radius-full;
}

.skel-head {
  display: flex;
  align-items: center;
  gap: $spacing-md;
}

.skel-avatar {
  flex: none;
  width: $spacing-2xl;
  height: $spacing-2xl;
  border-radius: $border-radius-full;
}

.skel-lines {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: $spacing-sm;
  min-width: 0;
}

.skel-line {
  width: 72%;
  height: $spacing-lg;
  border-radius: $border-radius-full;
}

.skel-line--short {
  width: 46%;
  height: $spacing-md;
}

.skel-photo {
  width: 100%;
  height: $spacing-7xl;
  margin-top: $spacing-lg;
  border-radius: $border-radius-xl;
}

.skel-action {
  width: 40%;
  height: $spacing-lg;
  margin-top: $spacing-lg;
  border-radius: $border-radius-full;
}

.sheet-layer {
  position: fixed;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  z-index: 100;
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
  background: $color-identity-dna-pine;
  opacity: 0.55;
}

.sheet {
  position: relative;
  box-sizing: border-box;
  width: 100%;
  max-width: 430px;
  max-height: 86vh;
  padding: $spacing-md $spacing-xl calc(#{$spacing-lg} + env(safe-area-inset-bottom));
  overflow-y: auto;
  border-radius: $border-radius-dna-lg $border-radius-dna-lg 0 0;
  background: $color-identity-dna-card;
  animation: sheet-in $animation-duration-base $animation-easing-default;
}

.sheet-handle {
  width: $spacing-2xl;
  height: $spacing-xs;
  margin: 0 auto $spacing-md;
  border-radius: $border-radius-full;
  background: $color-identity-dna-hair-strong;
}

.sheet-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: $spacing-md;
  margin-bottom: $spacing-md;
}

.sheet-title {
  color: $color-identity-dna-pine;
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-h2;
  font-weight: $typography-font-weight-normal;
  line-height: 1.4;
}

.sheet-close {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: $component-input-height;
  height: $component-input-height;
  margin: 0;
  padding: 0;
  border: 0;
  border-radius: $border-radius-full;
  background: transparent;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-2xl;
  font-weight: $typography-font-weight-normal;
  line-height: 1;
}

.sheet-photo-grid {
  margin-top: 0;
}

.viewer-frame {
  position: relative;
  width: 100%;
  padding-top: 75%;
  overflow: hidden;
  border: 1rpx solid $color-identity-dna-hair-soft;
  border-radius: $border-radius-xl;
  background: $color-identity-dna-bone-cool;
}

.viewer-image {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  width: 100%;
  height: 100%;
}

.viewer-nav {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: $spacing-md;
  margin-top: $spacing-md;
}

.viewer-arrow {
  display: flex;
  align-items: center;
  justify-content: center;
  width: $component-input-height;
  height: $component-input-height;
  margin: 0;
  padding: 0;
  border: 0;
  border-radius: $border-radius-full;
  background: $color-identity-dna-bone-cool;
  color: $color-identity-dna-pine;
  font-size: calc($typography-font-size-display2 / 2rpx * 1px);
  font-weight: $typography-font-weight-normal;
  line-height: 1;
}

.viewer-count {
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-sm;
  line-height: 1.5;
}

.viewer-caption {
  display: block;
  margin-top: $spacing-xs;
  color: $color-identity-dna-pine;
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-2xl;
  font-weight: $typography-font-weight-normal;
  line-height: 1.4;
}

@keyframes sheet-in {
  from {
    opacity: 0;
    transform: translateY($spacing-lg);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

@media (prefers-reduced-motion: reduce) {
  .sheet {
    animation: none;
  }
}
</style>
