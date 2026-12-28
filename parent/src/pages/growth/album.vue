<script setup>
import { computed, ref } from "vue"
import { onLoad, onPullDownRefresh, onUnload } from "@dcloudio/uni-app"
import { ensureLogin } from "@/utils/login"
import { hasModule, loadEntitlements } from "@/utils/entitlements"
import { fetchGrowthAlbum } from "@/api/parent-growth"
import { fetchStudents } from "@/api/parent-student"
import { getCurrentStudentId } from "@/utils/currentStudent"
import { parseRequestedStudentId, resolveMediaStudentId } from "@/utils/mediaStudent.mjs"
import { createMediaErrorHandler } from "@/utils/mediaRefresh"
import { parentSession } from "@/utils/dedicatedSession.mjs"
import DnaPage from "@/dna/DnaPage.vue"
import DnaButton from "@/dna/DnaButton.vue"
import DnaStateBlock from "@/dna/DnaStateBlock.vue"

const ICON = {
  left: "",
  right: "",
  play: ""
}

const FILTERS = [
  { key: "all", label: "全部" },
  { key: "photo", label: "照片" },
  { key: "video", label: "视频" }
]

const students = ref([])
const requestedStudentId = ref(null)
const currentStudentId = ref(null)
const studentName = ref("孩子")
const groups = ref([])
const summary = ref({ photos: 0, videos: 0 })
const activeFilter = ref("all")
const loading = ref(true)
const hasLoaded = ref(false)
const loadError = ref("")
const childError = ref("")
const retrying = ref(false)
const albumEnabled = ref(true)
const preview = ref({ open: false, items: [], index: 0, label: "", monthKey: "" })
const previewError = ref(false)
const refreshingMedia = ref(false)
let loadSeq = 0
let touchStartX = null
let lastPreviewRefreshAt = 0

const onMediaError = createMediaErrorHandler(() => loadData({ keepView: true }))
const previewCurrent = computed(() => preview.value.items[preview.value.index] || null)
const summaryText = computed(() => `${studentName.value} · 共 ${summary.value.photos} 张照片 · ${summary.value.videos} 段视频`)
const albumNote = computed(() => albumEnabled.value
  ? `含成长记录照片，以及班级相册中包含${studentName.value}的照片`
  : "仅显示成长记录中的照片和视频")
const showError = computed(() => Boolean(childError.value || loadError.value) && !loading.value)

const monthGroups = computed(() => {
  const byMonth = new Map()
  for (const group of groups.value) {
    for (const media of Array.isArray(group.media) ? group.media : []) {
      if (activeFilter.value === "photo" && media.file_type === "video") continue
      if (activeFilter.value === "video" && media.file_type !== "video") continue
      const date = String(group.date || "")
      const key = date.slice(0, 7)
      if (!key) continue
      if (!byMonth.has(key)) byMonth.set(key, { key, label: `${Number(key.slice(5, 7))} 月`, media: [] })
      byMonth.get(key).media.push({ ...media, date })
    }
  }
  return [...byMonth.values()].sort((a, b) => b.key.localeCompare(a.key)).map((group) => {
    const videos = group.media.filter((item) => item.file_type === "video").length
    return { ...group, photos: group.media.length - videos, videos }
  })
})

function summarizeGroups() {
  let photos = 0
  let videos = 0
  for (const group of groups.value) {
    for (const media of Array.isArray(group.media) ? group.media : []) {
      if (media.file_type === "video") videos += 1
      else photos += 1
    }
  }
  summary.value = { photos, videos }
}

async function loadData(options = {}) {
  const keepView = Boolean(options.keepView)
  const preservePreview = Boolean(options.preservePreview)
  const seq = ++loadSeq
  if (!keepView) {
    loading.value = true
    closePreview()
    groups.value = []
    summary.value = { photos: 0, videos: 0 }
  }
  loadError.value = ""
  childError.value = ""
  try {
    await ensureLogin()
    await loadEntitlements()
    if (seq !== loadSeq) return false
    albumEnabled.value = hasModule("album")
    const studentsRes = await fetchStudents()
    if (seq !== loadSeq) return false
    students.value = Array.isArray(studentsRes.data?.list) ? studentsRes.data.list : []
    const resolved = resolveMediaStudentId(requestedStudentId.value, students.value, getCurrentStudentId())
    if (resolved.error) childError.value = resolved.error
    const activeId = resolved.id
    if (!activeId) {
      groups.value = []
      summary.value = { photos: 0, videos: 0 }
      closePreview()
      hasLoaded.value = true
      return false
    }
    if (currentStudentId.value !== activeId) closePreview()
    // 相册链接只指定本页的查看对象，不能替代主动切换。
    currentStudentId.value = activeId
    const selected = students.value.find((item) => Number(item.id) === activeId)
    studentName.value = selected?.name || "孩子"

    const res = await fetchGrowthAlbum({ student_id: activeId })
    if (seq !== loadSeq) return false
    const data = res.data || {}
    const rawGroups = Array.isArray(data.groups) ? data.groups : []
    groups.value = albumEnabled.value ? rawGroups : rawGroups.map((group) => ({
      ...group,
      media: (Array.isArray(group.media) ? group.media : []).filter((media) => media?.source !== "class_album")
    }))
    if (albumEnabled.value && data.album_summary && typeof data.album_summary === "object") {
      summary.value = {
        photos: Number(data.album_summary.photos) || 0,
        videos: Number(data.album_summary.videos) || 0
      }
    } else {
      summarizeGroups()
    }
    syncPreviewFromGroups()
    hasLoaded.value = true
    return true
  } catch (err) {
    if (seq !== loadSeq) return false
    console.warn("[growth-album] load failed:", err?.message || err)
    if (!preservePreview) {
      groups.value = []
      summary.value = { photos: 0, videos: 0 }
      closePreview()
      loadError.value = "加载相册失败，请稍后再试"
    }
    hasLoaded.value = true
    return false
  } finally {
    if (seq === loadSeq) {
      loading.value = false
      uni.stopPullDownRefresh()
    }
  }
}

async function handleRetry() {
  if (retrying.value || loading.value) return
  retrying.value = true
  await loadData()
  retrying.value = false
}

function chooseChild() {
  uni.switchTab({ url: "/pages/profile/index" })
}

function setFilter(filter) {
  if (!FILTERS.some((item) => item.key === filter)) return
  activeFilter.value = filter
  closePreview()
  uni.pageScrollTo?.({ scrollTop: 0, duration: 0 })
}

function isVideo(media) {
  return media?.file_type === "video"
}

function durationText(media) {
  const seconds = Math.max(0, Number(media?.duration) || 0)
  const mm = String(Math.floor(seconds / 60)).padStart(2, "0")
  const ss = String(seconds % 60).padStart(2, "0")
  return `${mm}:${ss}`
}

function toneClass(index) {
  return ["is-sage", "is-gold", "is-clay", "is-blue"][index % 4]
}

function mediaIdentity(media) {
  return media ? `${media.source || "growth"}:${media.id}` : ""
}

function openPreview(group, index) {
  if (!group?.media?.length) return
  preview.value = {
    open: true,
    items: group.media,
    index: Math.min(Math.max(index, 0), group.media.length - 1),
    label: group.label,
    monthKey: group.key
  }
  previewError.value = false
}

function closePreview() {
  preview.value = { open: false, items: [], index: 0, label: "", monthKey: "" }
  previewError.value = false
}

function syncPreviewFromGroups() {
  if (!preview.value.open) return
  const current = previewCurrent.value
  const group = monthGroups.value.find((item) => item.key === preview.value.monthKey)
  const identity = mediaIdentity(current)
  const nextIndex = group?.media.findIndex((item) => mediaIdentity(item) === identity) ?? -1
  // 刷新后原照片或整个月份都可能不再可见，清空旧列表以免翻页重新展示。
  if (nextIndex < 0) return closePreview()
  preview.value = { ...preview.value, items: group.media, index: nextIndex }
  previewError.value = false
}

async function refreshPreviewMedia(force = false) {
  if (!preview.value.open || refreshingMedia.value) return
  const now = Date.now()
  if (!force && now - lastPreviewRefreshAt < 3000) return
  lastPreviewRefreshAt = now
  refreshingMedia.value = true
  previewError.value = true
  try {
    await loadData({ keepView: true, preservePreview: true })
  } finally {
    refreshingMedia.value = false
  }
}

function onPreviewMediaError() {
  previewError.value = true
  return refreshPreviewMedia()
}

function stepPreview(delta) {
  if (refreshingMedia.value) return
  const total = preview.value.items.length
  if (total < 2) return
  preview.value = {
    ...preview.value,
    index: (preview.value.index + delta + total) % total
  }
  previewError.value = false
}

function onStageTouchStart(event) {
  touchStartX = event?.touches?.[0]?.clientX ?? null
}

function onStageTouchEnd(event) {
  if (touchStartX === null) return
  const currentX = event?.changedTouches?.[0]?.clientX ?? touchStartX
  const dx = currentX - touchStartX
  touchStartX = null
  if (Math.abs(dx) >= 36) stepPreview(dx < 0 ? 1 : -1)
}

onLoad((query) => {
  requestedStudentId.value = parseRequestedStudentId(query?.student_id)
  if (requestedStudentId.value === -1) {
    hasLoaded.value = true
    loading.value = false
    childError.value = "无效的孩子信息"
    return
  }
  loadData()
})
onPullDownRefresh(() => loadData())
const stopMedia = parentSession?.onMediaInvalidated(() => {
  loadSeq++
  closePreview()
  groups.value = []
  students.value = []
  summary.value = { photos: 0, videos: 0 }
  studentName.value = "孩子"
  currentStudentId.value = null
})
onUnload(() => stopMedia?.())
</script>

<template>
  <DnaPage max-width="430px" bottom-space="0rpx" flush-top>
    <view v-if="loading && !hasLoaded" class="page-skeleton" aria-label="正在加载成长相册">
      <view class="sk sk-title" />
      <view class="sk sk-meta" />
      <view class="sk sk-filters" />
      <view class="sk sk-month" />
      <view class="sk-grid">
        <view v-for="i in 9" :key="i" class="sk sk-photo" />
      </view>
    </view>

    <DnaStateBlock
      v-else-if="showError"
      state="error"
      :title="childError ? '无法确认当前孩子' : '成长相册加载失败'"
      :description="childError || loadError"
      :action-text="childError ? '选择孩子' : '重试'"
      @action="childError ? chooseChild() : handleRetry()"
    />

    <DnaStateBlock
      v-else-if="hasLoaded && monthGroups.length === 0"
      state="empty"
      title="还没有照片"
      description="老师发布照片或视频后会显示在这里"
      action-text="重新加载"
      @action="handleRetry"
    />

    <view v-else class="album-body">
      <view class="album-head">
        <text class="album-title">成长相册 · 全部照片</text>
        <text class="album-summary">{{ summaryText }}</text>
        <text class="album-note">{{ albumNote }}</text>
      </view>

      <view class="filter-row" role="group" aria-label="筛选相册内容">
        <button
          v-for="filter in FILTERS"
          :key="filter.key"
          class="filter-chip"
          :class="{ 'is-active': activeFilter === filter.key }"
          :aria-pressed="activeFilter === filter.key ? 'true' : 'false'"
          @click="setFilter(filter.key)"
        >
          {{ filter.label }}
        </button>
      </view>

      <view v-for="group in monthGroups" :key="group.key" class="album-month">
        <view class="month-head">
          <text class="month-title">{{ group.label }}</text>
          <text class="month-meta">{{ group.photos }} 张照片 · {{ group.videos }} 段视频</text>
        </view>
        <view class="album-grid">
          <button
            v-for="(media, index) in group.media"
            :key="`${media.source || 'growth'}-${media.id}`"
            class="album-tile"
            :class="[toneClass(index), { 'is-video': isVideo(media) }]"
            :aria-label="isVideo(media) ? `打开视频，时长 ${durationText(media)}` : '查看照片'"
            @click="openPreview(group, index)"
          >
            <image class="album-image" :src="media.thumb_url || media.file_url" mode="aspectFill" @error="onMediaError" />
            <view v-if="isVideo(media)" class="video-mark">
              <text class="video-play">{{ ICON.play }}</text>
              <text class="video-duration">{{ durationText(media) }}</text>
            </view>
          </button>
        </view>
      </view>
    </view>

    <view v-if="preview.open" class="preview-layer" @touchmove.stop.prevent>
      <view class="preview-scrim" @click="closePreview" />
      <view class="preview-sheet" role="dialog" aria-modal="true" :aria-label="preview.label">
        <view class="preview-grab" />
        <text class="preview-title">{{ preview.label }} · 第 {{ preview.index + 1 }} / {{ preview.items.length }} 项</text>
        <view class="preview-stage" @touchstart="onStageTouchStart" @touchend="onStageTouchEnd">
          <view class="preview-nav" :class="{ 'is-disabled': preview.items.length < 2 || refreshingMedia }" @click="stepPreview(-1)">
            <text>{{ ICON.left }}</text>
          </view>
          <view class="preview-art">
            <video
              v-if="previewCurrent && isVideo(previewCurrent) && !previewError"
              class="preview-video"
              :src="previewCurrent.file_url"
              :poster="previewCurrent.thumb_url || ''"
              controls
              autoplay
              object-fit="contain"
              @error="onPreviewMediaError"
            />
            <image
              v-else-if="previewCurrent && !previewError"
              class="preview-image"
              :src="previewCurrent.file_url || previewCurrent.thumb_url"
              mode="aspectFit"
              @error="onPreviewMediaError"
            />
            <view v-else class="preview-error" role="status">
              <text class="preview-error-title">媒体暂时无法加载</text>
              <DnaButton
                type="secondary"
                size="sm"
                :block="false"
                pill
                :disabled="refreshingMedia"
                @click="refreshPreviewMedia(true)"
              >
                {{ refreshingMedia ? "刷新中…" : "重新加载媒体" }}
              </DnaButton>
            </view>
          </view>
          <view class="preview-nav" :class="{ 'is-disabled': preview.items.length < 2 || refreshingMedia }" @click="stepPreview(1)">
            <text>{{ ICON.right }}</text>
          </view>
        </view>
        <view class="preview-foot">
          <text class="preview-hint">左右切换查看</text>
          <DnaButton type="secondary" size="sm" :block="false" pill @click="closePreview">关闭</DnaButton>
        </view>
      </view>
    </view>
  </DnaPage>
</template>

<style scoped lang="scss">
// 成长相册页发丝线是局部视觉常量，未达到跨页 token 粒度。
$growth-album-hairline: 1rpx;

.page-skeleton {
  padding-top: $spacing-md;
}

.sk {
  display: block;
  background: $color-identity-dna-skeleton;
  border-radius: $border-radius-full;
}

.sk-title {
  width: 62%;
  // 成长相册骨架标题高度由该页文字行高固定。
  height: 72rpx;
}

.sk-meta {
  width: 72%;
  // 成长相册骨架元信息高度由该页辅助文字行高固定。
  height: 28rpx;
  margin-top: $spacing-md;
}

.sk-filters {
  // 骨架筛选条是单页特殊比例，不对应通用间距 token。
  width: 320rpx;
  height: $component-input-height;
  margin-top: $spacing-2xl;
}

.sk-month {
  // 骨架月份标题宽度由该页标题长度固定。
  width: 180rpx;
  height: $spacing-xl;
  margin: $spacing-3xl 0 $spacing-lg;
}

.sk-grid,
.album-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: $spacing-sm;
}

.sk-photo {
  width: 100%;
  padding-top: 100%;
}

.album-head {
  padding-top: $spacing-md;
}

.album-title,
.month-title {
  display: block;
  color: $color-identity-dna-pine;
  font-family: $typography-font-family-serif;
  font-weight: $typography-font-weight-normal;
}

.album-title {
  font-size: $typography-font-size-h1;
  line-height: 1.35;
}

.album-summary,
.album-note {
  display: block;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-base;
  line-height: 1.6;
}

.album-summary {
  margin-top: $spacing-sm;
  font-variant-numeric: tabular-nums;
}

.album-note {
  margin-top: $spacing-xs;
}

.filter-row {
  display: flex;
  gap: $spacing-md;
  margin: $spacing-xl 0 $spacing-3xl;
}

.filter-chip {
  display: flex;
  align-items: center;
  justify-content: center;
  // 单页筛选 chip 的最窄宽度由 390px 设计稿固定。
  min-width: 124rpx;
  height: $component-input-height;
  padding: 0 $spacing-xl;
  border: $growth-album-hairline solid $color-identity-dna-hair-strong;
  border-radius: $border-radius-full;
  background: $color-identity-dna-card;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-medium;
  line-height: 1;
}

.filter-chip.is-active {
  border-color: $color-identity-dna-pine;
  background: $color-identity-dna-pine;
  color: $color-identity-dna-bone;
}

.album-month + .album-month {
  margin-top: $spacing-3xl;
}

.month-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: $spacing-lg;
  margin-bottom: $spacing-lg;
}

.month-title {
  font-size: $typography-font-size-2xl;
  line-height: 1.25;
  white-space: nowrap;
}

.month-meta {
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-caption;
  line-height: 1.5;
  text-align: right;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.album-tile {
  position: relative;
  width: 100%;
  padding: 0 0 100%;
  overflow: hidden;
  border: 0;
  border-radius: $border-radius-xl;
  background: $color-identity-dna-sage;
}

.album-tile.is-gold { background: $color-identity-dna-marigold; }
.album-tile.is-clay { background: $color-identity-dna-terracotta; }
.album-tile.is-blue { background: $color-identity-dna-ink-blue; }
.album-tile.is-video { background: $color-identity-dna-pine; }

.album-image {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  width: 100%;
  height: 100%;
}

.video-mark {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  // 设计稿的视频标记需要半透明白底和深绿底；token 无对应透明度，属本页局部例外。
  background: rgba(23, 50, 32, 0.2);
}

.video-play {
  display: flex;
  align-items: center;
  justify-content: center;
  width: $component-avatar-sm;
  height: $component-avatar-sm;
  border-radius: $border-radius-full;
  background: rgba(255, 255, 255, 0.88);
  color: $color-identity-dna-pine;
  font-family: remixicon;
  font-size: $typography-font-size-3xl;
  line-height: 1;
}

.video-duration {
  position: absolute;
  right: $spacing-sm;
  bottom: $spacing-sm;
  padding: 0 $spacing-sm;
  border-radius: $border-radius-full;
  background: rgba(13, 32, 20, 0.78);
  color: $color-identity-dna-bone;
  font-size: $typography-font-size-caption;
  line-height: 1.5;
  font-variant-numeric: tabular-nums;
}

.preview-layer {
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

.preview-scrim {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  background: rgba(13, 32, 20, 0.82);
}

.preview-sheet {
  position: relative;
  z-index: 1;
  width: 100%;
  // 750rpx 是设计稿的满屏 sheet 上限，属于局部布局常量。
  max-width: 750rpx;
  padding: $spacing-xl $spacing-xl calc(#{$spacing-xl} + env(safe-area-inset-bottom));
  border-radius: $border-radius-dna-lg $border-radius-dna-lg 0 0;
  background: $color-identity-dna-card;
}

.preview-grab {
  // 抓手宽度是 sheet 的局部视觉常量，高度走间距 token。
  width: 72rpx;
  height: $spacing-xs;
  margin: 0 auto $spacing-lg;
  border-radius: $border-radius-full;
  background: $color-identity-dna-hair-strong;
}

.preview-title {
  display: block;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-lg;
  line-height: 1.4;
  text-align: center;
}

.preview-stage {
  display: grid;
  grid-template-columns: $component-input-height minmax(0, 1fr) $component-input-height;
  align-items: center;
  gap: $spacing-md;
  margin-top: $spacing-xl;
}

.preview-nav {
  display: flex;
  align-items: center;
  justify-content: center;
  width: $component-input-height;
  height: $component-input-height;
  border-radius: $border-radius-full;
  background: $color-identity-dna-bone-cool;
  color: $color-identity-dna-pine;
  font-family: remixicon;
  font-size: $typography-font-size-3xl;
}

.preview-nav.is-disabled {
  opacity: 0.35;
  pointer-events: none;
}

.preview-art {
  position: relative;
  width: 100%;
  padding-top: 100%;
  overflow: hidden;
  border-radius: $border-radius-xl;
  background: $color-identity-dna-bone-cool;
}

.preview-image,
.preview-video {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  width: 100%;
  height: 100%;
}

.preview-error {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: $spacing-lg;
  padding: $spacing-xl;
  text-align: center;
}

.preview-error-title {
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-base;
  line-height: 1.6;
}

.preview-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: $spacing-lg;
  margin-top: $spacing-xl;
}

.preview-hint {
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-base;
}
</style>
