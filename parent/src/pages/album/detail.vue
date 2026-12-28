<script setup>
import { computed, ref } from "vue"
import { onLoad, onShow, onUnload } from "@dcloudio/uni-app"
import { ensureLogin } from "@/utils/login"
import { fetchParentClassAlbum } from "@/api/parent-class-album"
import { fetchStudents } from "@/api/parent-student"
import { getCurrentStudentId } from "@/utils/currentStudent"
import { parseRequestedStudentId, resolveMediaStudentId } from "@/utils/mediaStudent.mjs"
import { formatDateLabel } from "@/utils/time"
import { createMediaErrorHandler } from "@/utils/mediaRefresh"
import { parentSession } from "@/utils/dedicatedSession.mjs"
import DnaPage from "@/dna/DnaPage.vue"
import DnaButton from "@/dna/DnaButton.vue"
import DnaStateBlock from "@/dna/DnaStateBlock.vue"

const ICON = {
  left: "\u{ea64}",
  right: "\u{ea6e}",
  close: "\u{eb99}"
}

const albumId = ref(0)
const albumOnly = !!parentSession?.albumReadOnly
const pageVersion = parentSession?.version
const requestedStudentId = ref(null)
const currentStudentId = ref(null)
const scope = ref("mine")
const album = ref(null)
const students = ref([])
const loading = ref(true)
const hasLoaded = ref(false)
const loadError = ref("")
const childError = ref("")
const mediaError = ref("")
const refreshing = ref(false)
const retrying = ref(false)
const saving = ref(false)
const preview = ref({ open: false, index: 0 })
let loadSeq = 0
let touchStartX = null

const photos = computed(() => {
  const list = Array.isArray(album.value?.photos) ? album.value.photos : []
  return list.filter((photo) => photo && (photo.file_url || photo.thumb_url))
})
const currentPhoto = computed(() => photos.value[preview.value.index] || null)
const canPrev = computed(() => preview.value.index > 0)
const canNext = computed(() => preview.value.index < photos.value.length - 1)
const isEmptyAlbum = computed(() => hasLoaded.value && !loadError.value && photos.value.length === 0)
const showError = computed(() => Boolean(childError.value || loadError.value) && !loading.value)
const onMediaError = createMediaErrorHandler(async (photo) => {
  if (!photo?.id) return
  await refreshPhotoSignature(photo)
})

async function loadData() {
  if (pageVersion !== parentSession?.version) return
  const seq = ++loadSeq
  loading.value = true
  loadError.value = ""
  childError.value = ""
  mediaError.value = ""
  if (!albumId.value) {
    loading.value = false
    hasLoaded.value = true
    loadError.value = "相册不存在"
    return
  }
  try {
    await ensureLogin()
    if (seq !== loadSeq) return
    const studentsRes = await fetchStudents()
    if (seq !== loadSeq) return
    students.value = Array.isArray(studentsRes.data?.list) ? studentsRes.data.list : []
    const resolved = resolveMediaStudentId(requestedStudentId.value, students.value, getCurrentStudentId(), parentSession)
    if (resolved.error) childError.value = resolved.error
    const activeId = resolved.id
    if (!activeId) {
      album.value = null
      hasLoaded.value = true
      return
    }
    // 相册链接只指定本页的查看对象，不能替代主动切换。
    currentStudentId.value = activeId
    const res = await fetchParentClassAlbum(albumId.value, {
      student_id: activeId,
      scope: scope.value
    })
    if (seq !== loadSeq) return
    const data = res.data || {}
    if (Number(data.id) !== albumId.value) throw new Error("ALBUM_CONTEXT_MISMATCH")
    album.value = data
    hasLoaded.value = true
  } catch (err) {
    if (seq !== loadSeq) return
    console.warn("[class-album-detail] load failed:", err?.message || err)
    album.value = null
    loadError.value = err?.message || "相册加载失败"
    hasLoaded.value = true
  } finally {
    if (seq === loadSeq) loading.value = false
  }
}

async function handleRetry() {
  if (retrying.value || loading.value) return
  retrying.value = true
  await loadData()
  retrying.value = false
}

function chooseChild() {
  if (albumOnly) {
    if (pageVersion !== parentSession.version) return
    parentSession.forgetStudent()
    parentSession.beginEntry({})
    uni.reLaunch({ url: "/pages/auth/login" })
    return
  }
  uni.switchTab({ url: "/pages/profile/index" })
}

// 只更新当前照片的签名 URL，不重建列表、不重置 preview.index。
async function refreshPhotoSignature(photo) {
  if (!photo?.id || !albumId.value || !currentStudentId.value || refreshing.value) return
  const seq = loadSeq
  refreshing.value = true
  mediaError.value = ""
  try {
    const res = await fetchParentClassAlbum(albumId.value, {
      student_id: currentStudentId.value,
      scope: scope.value
    })
    if (seq !== loadSeq) return
    if (Number(res.data?.id) !== albumId.value) throw new Error("ALBUM_CONTEXT_MISMATCH")
    // 刷新整份权限结果，不能把已撤回照片留在旧的缩略图列表。
    album.value = res.data
    const index = photos.value.findIndex(item => Number(item.id) === Number(photo.id))
    if (index < 0) {
      closePreview()
      uni.showToast({ title: "该照片已不可见", icon: "none" })
      return
    }
    if (preview.value.open) preview.value.index = index
    return photos.value[index]
  } catch (err) {
    if (seq !== loadSeq) return
    if (parentSession) {
      // 无法重新确认访问权（含整册撤回）时，不能继续展示上次签发的缩略图。
      closePreview()
      album.value = null
      loadError.value = "暂时无法确认照片查看权限，请重试"
      return
    }
    console.warn("[class-album-detail] signature refresh failed:", err?.message || err)
    mediaError.value = "图片暂时无法加载，请重试"
  } finally {
    refreshing.value = false
  }
}

function goBack() {
  const pages = getCurrentPages()
  if (pages.length > 1) {
    uni.navigateBack()
    return
  }
  uni.reLaunch({ url: parentSession?.albumEntry || "/pages/album/index" })
}

function openPreview(index) {
  if (!photos.value.length) return
  preview.value = {
    open: true,
    index: Math.min(Math.max(index, 0), photos.value.length - 1)
  }
  mediaError.value = ""
}

function closePreview() {
  preview.value = { open: false, index: 0 }
  mediaError.value = ""
}

function stepPreview(delta) {
  if (!preview.value.open || refreshing.value) return
  const next = preview.value.index + delta
  if (next < 0 || next > photos.value.length - 1) return
  preview.value = { ...preview.value, index: next }
  mediaError.value = ""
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

function getAlbumAuth() {
  return new Promise((resolve) => {
    uni.getSetting({
      success(res) {
        resolve(res?.authSetting?.["scope.writePhotosAlbum"] !== false)
      },
      fail() {
        resolve(true)
      }
    })
  })
}

function promptOpenSetting() {
  uni.showModal({
    title: "需要相册权限",
    content: "保存照片需要允许写入相册，请在设置中开启后重试。",
    confirmText: "去设置",
    success(res) {
      if (res.confirm) uni.openSetting({})
    }
  })
}

function downloadImage(url) {
  return new Promise((resolve, reject) => {
    uni.downloadFile({
      url,
      success(res) {
        if (res.statusCode === 200 && res.tempFilePath) resolve(res.tempFilePath)
        else reject({ code: "download" })
      },
      fail() {
        reject({ code: "download" })
      }
    })
  })
}

function saveToAlbum(filePath) {
  return new Promise((resolve, reject) => {
    uni.saveImageToPhotosAlbum({
      filePath,
      success: resolve,
      fail(err) {
        const msg = String(err?.errMsg || "")
        if (msg.includes("cancel")) reject({ code: "cancel" })
        else if (/auth|deny|denied|permission/i.test(msg)) reject({ code: "auth" })
        else reject({ code: "save" })
      }
    })
  })
}

function reportPhotoSave(photo) {
  if (parentSession) return
  if (typeof uni.reportAnalytics !== "function") return
  try {
    uni.reportAnalytics("album_photo_save", {
      album_id: albumId.value,
      photo_id: photo?.id || 0,
      student_id: currentStudentId.value || 0
    })
  } catch (err) {
    console.warn("[class-album-detail] analytics failed:", err?.message || err)
  }
}

async function saveCurrent() {
  const version = parentSession?.version
  const photo = currentPhoto.value
  if (!photo || refreshing.value || saving.value || mediaError.value) return
  saving.value = true
  uni.showLoading({ title: "保存中…", mask: true })
  try {
    if (!(await getAlbumAuth())) {
      uni.hideLoading()
      promptOpenSetting()
      return
    }
    parentSession?.checkMedia(version)
    const fresh = await refreshPhotoSignature(photo)
    if (!fresh || !preview.value.open) {
      uni.hideLoading()
      return
    }
    parentSession?.checkMedia(version)
    const filePath = await downloadImage(fresh.file_url || fresh.thumb_url)
    parentSession?.checkMedia(version)
    await saveToAlbum(filePath)
    uni.hideLoading()
    uni.showToast({ title: "已保存到相册", icon: "success" })
    reportPhotoSave(photo)
  } catch (err) {
    uni.hideLoading()
    if (err?.code === "SESSION_CHANGED") return
    if (err?.code === "auth") promptOpenSetting()
    else if (err?.code === "cancel") uni.showToast({ title: "已取消保存", icon: "none" })
    else if (err?.code === "download") uni.showToast({ title: "下载失败，请检查网络", icon: "none" })
    else uni.showToast({ title: "保存失败，请稍后再试", icon: "none" })
  } finally {
    saving.value = false
  }
}

let shown = false
onShow(() => {
  if (!shown) { shown = true; return }
  closePreview()
  album.value = null
  hasLoaded.value = false
  loadData()
})
const stopMedia = parentSession?.onMediaInvalidated(() => {
  loadSeq++
  closePreview()
  album.value = null
  students.value = []
  currentStudentId.value = null
  albumId.value = 0
})
onUnload(() => stopMedia?.())

onLoad((query) => {
  albumId.value = Number(query?.id) || 0
  requestedStudentId.value = parseRequestedStudentId(query?.student_id)
  scope.value = !albumOnly && query?.scope === "all" ? "all" : "mine"
  if (requestedStudentId.value === -1) {
    hasLoaded.value = true
    loading.value = false
    childError.value = "无效的孩子信息"
    return
  }
  loadData()
})
</script>

<template>
  <DnaPage max-width="430px" bottom-space="0rpx" flush-top>
    <text v-if="albumOnly" class="page-note">班级相册 · 只读</text>
    <view v-if="loading && !hasLoaded" class="page-skeleton" aria-label="正在加载相册详情">
      <view class="sk sk-title" />
      <view class="sk sk-meta" />
      <view class="photo-grid">
        <view v-for="i in 9" :key="i" class="sk sk-photo" />
      </view>
    </view>

    <DnaStateBlock
      v-else-if="showError"
      state="error"
      :title="childError ? '无法确认当前孩子' : '相册无法查看'"
      :description="childError || loadError"
      :action-text="childError ? '选择孩子' : '重试'"
      @action="childError ? chooseChild() : handleRetry()"
    />

    <DnaStateBlock
      v-else-if="isEmptyAlbum"
      state="empty"
      title="暂时没有可见照片"
      description="老师发布新照片后会出现在这里"
      action-text="返回相册列表"
      @action="goBack"
    />

    <view v-else class="album-body">
      <view class="album-head">
        <text class="album-title">{{ album?.title || "班级相册" }}</text>
        <text class="album-meta">{{ photos.length }} 张照片 · {{ formatDateLabel(album?.album_date) }}</text>
      </view>

      <view class="photo-grid">
        <button
          v-for="(photo, index) in photos"
          :key="photo.id"
          class="photo-tile"
          :class="['is-sage', 'is-gold', 'is-clay', 'is-blue'][index % 4]"
          :aria-label="`查看第 ${index + 1} 张照片`"
          @click="openPreview(index)"
        >
          <image class="photo-image" :src="photo.thumb_url || photo.file_url" mode="aspectFill" @error="onMediaError(photo)" />
        </button>
      </view>
      <text class="page-note">{{ albumOnly ? "可逐张保存原图，已保存的副本无法远程收回" : "点开照片可保存原图" }}</text>
    </view>

    <view v-if="preview.open" class="viewer" @touchmove.stop.prevent>
      <view class="viewer-scrim" @click="closePreview" />
      <view class="viewer-top">
        <text class="viewer-title">{{ album?.title || "班级相册" }}</text>
        <view class="viewer-close" aria-label="关闭大图" @click="closePreview">
          <text>{{ ICON.close }}</text>
        </view>
      </view>

      <view class="viewer-stage" @touchstart="onStageTouchStart" @touchend="onStageTouchEnd">
        <view v-if="refreshing" class="viewer-error" role="status">
          <view class="viewer-spinner" aria-hidden="true" />
          <text class="viewer-error-title">正在刷新图片…</text>
        </view>
        <image
          v-else-if="currentPhoto && !mediaError"
          class="viewer-image"
          :src="currentPhoto.file_url || currentPhoto.thumb_url"
          mode="aspectFit"
          @error="onMediaError(currentPhoto)"
        />
        <view v-else class="viewer-error">
          <text class="viewer-error-title">图片暂时无法加载</text>
          <DnaButton type="secondary" size="sm" :block="false" pill :disabled="refreshing" @click="refreshPhotoSignature(currentPhoto)">
            {{ refreshing ? "刷新中…" : "刷新图片" }}
          </DnaButton>
        </view>
      </view>

      <view class="viewer-nav-row">
        <view v-if="photos.length > 1" class="viewer-nav" :class="{ 'is-disabled': !canPrev || refreshing }" aria-label="上一张" @click="stepPreview(-1)">
          <text>{{ ICON.left }}</text>
        </view>
        <text class="viewer-count">第 {{ preview.index + 1 }} / {{ photos.length }} 张</text>
        <view v-if="photos.length > 1" class="viewer-nav" :class="{ 'is-disabled': !canNext || refreshing }" aria-label="下一张" @click="stepPreview(1)">
          <text>{{ ICON.right }}</text>
        </view>
      </view>

      <view v-if="currentPhoto && !refreshing && !mediaError" class="viewer-actions">
        <DnaButton type="primary" size="lg" :disabled="saving" pill @click="saveCurrent">
          {{ saving ? "保存中…" : "保存原图" }}
        </DnaButton>
      </view>
    </view>
  </DnaPage>
</template>

<style scoped lang="scss">
.page-skeleton {
  padding-top: $spacing-md;
}

.sk {
  display: block;
  background: $color-identity-dna-skeleton;
  border-radius: $border-radius-full;
}

.sk-title {
  width: 52%;
  // 详情页骨架标题高度由该页文字行高固定。
  height: 72rpx;
}

.sk-meta {
  width: 46%;
  // 详情页骨架元信息高度由该页辅助文字行高固定。
  height: 28rpx;
  margin-top: $spacing-md;
}

.photo-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: $spacing-sm;
  margin-top: $spacing-2xl;
}

.sk-photo {
  width: 100%;
  padding-top: 100%;
  border-radius: $border-radius-xl;
}

.album-head {
  padding-top: $spacing-md;
}

.album-title {
  display: block;
  color: $color-identity-dna-pine;
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-h1;
  font-weight: $typography-font-weight-normal;
  line-height: 1.35;
}

.album-meta {
  display: block;
  margin-top: $spacing-sm;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-base;
  line-height: 1.6;
  font-variant-numeric: tabular-nums;
}

.photo-tile {
  position: relative;
  width: 100%;
  padding: 0 0 100%;
  overflow: hidden;
  border: 0;
  border-radius: $border-radius-xl;
  background: $color-identity-dna-sage;
}

.photo-tile.is-gold { background: $color-identity-dna-marigold; }
.photo-tile.is-clay { background: $color-identity-dna-terracotta; }
.photo-tile.is-blue { background: $color-identity-dna-ink-blue; }

.photo-image {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  width: 100%;
  height: 100%;
}

.page-note {
  display: block;
  margin-top: $spacing-xl;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-base;
  line-height: 1.6;
  text-align: center;
}

.viewer {
  position: fixed;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  z-index: 60;
  display: flex;
  flex-direction: column;
  padding: $spacing-xl $spacing-xl calc(#{$spacing-xl} + env(safe-area-inset-bottom));
  background: $color-identity-dna-pine;
}

.viewer-scrim {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
}

.viewer-top {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: $spacing-xl;
}

.viewer-title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  color: $color-identity-dna-bone;
  font-size: $typography-font-size-lg;
  line-height: 1.4;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.viewer-close {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: $component-input-height;
  height: $component-input-height;
  border-radius: $border-radius-full;
  background: rgba(236, 230, 215, 0.14);
  color: $color-identity-dna-bone;
  font-family: remixicon;
  font-size: $typography-font-size-3xl;
}

.viewer-stage {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  flex: 1;
  min-height: 0;
  padding: $spacing-xl 0;
}

.viewer-image {
  width: 100%;
  height: 100%;
}

.viewer-error {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: $spacing-xl;
}

.viewer-spinner {
  width: $spacing-xl;
  height: $spacing-xl;
  border: 4rpx solid $color-identity-dna-sage-soft;
  border-top-color: $color-identity-dna-bone;
  border-radius: 50%;
  animation: album-spin 0.8s linear infinite;
}
@keyframes album-spin {
  to { transform: rotate(360deg); }
}

.viewer-error-title {
  color: $color-identity-dna-bone;
  font-size: $typography-font-size-lg;
}

.viewer-nav-row {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: $spacing-xl;
}

.viewer-nav {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: $component-input-height;
  height: $component-input-height;
  border-radius: $border-radius-full;
  background: rgba(236, 230, 215, 0.14);
  color: $color-identity-dna-bone;
  font-family: remixicon;
  font-size: $typography-font-size-3xl;
}

.viewer-nav.is-disabled {
  opacity: 0.3;
  pointer-events: none;
}

.viewer-count {
  margin: 0 auto;
  color: $color-identity-dna-bone;
  font-size: $typography-font-size-base;
  line-height: 1.4;
  font-variant-numeric: tabular-nums;
}

.viewer-actions {
  position: relative;
  z-index: 1;
  display: flex;
  justify-content: center;
  padding-top: $spacing-xl;
}

.viewer-actions .dna-button {
  width: 100%;
}
</style>
