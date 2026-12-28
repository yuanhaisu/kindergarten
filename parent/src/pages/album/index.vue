<script setup>
import { computed, ref } from "vue"
import { onLoad, onShow, onPullDownRefresh, onReachBottom, onUnload } from "@dcloudio/uni-app"
import { ensureLogin } from "@/utils/login"
import { getModuleAccess, hasModule, loadEntitlements, watchModuleBoundary } from "@/utils/entitlements"
import { fetchParentClassAlbums } from "@/api/parent-class-album"
import { fetchStudents } from "@/api/parent-student"
import { logout } from "@/api/parent-user"
import { getCurrentStudentId } from "@/utils/currentStudent"
import { parseRequestedStudentId, resolveMediaStudentId } from "@/utils/mediaStudent.mjs"
import { formatDateLabel } from "@/utils/time"
import { createMediaErrorHandler } from "@/utils/mediaRefresh"
import { parentSession } from "@/utils/dedicatedSession.mjs"
import DnaPage from "@/dna/DnaPage.vue"
import DnaButton from "@/dna/DnaButton.vue"
import DnaStateBlock from "@/dna/DnaStateBlock.vue"

const PAGE_SIZE = 20
const albumOnly = !!parentSession?.albumReadOnly
const pageVersion = parentSession?.version
const signingOut = ref(false)
const albums = ref([])
const scope = ref("mine")
function selectScope(value) {
  if (albumOnly || scope.value === value || loading.value) return
  scope.value = value
  albums.value = []
  hasLoaded.value = false
  loadAlbums()
}
const total = ref(0)
const className = ref("班级")
const loading = ref(true)
const loadingMore = ref(false)
const locked = ref(false)
const hasLoaded = ref(false)
const loadError = ref("")
const childError = ref("")
const exhausted = ref(false)
const retrying = ref(false)
const requestedStudentId = ref(null)
const currentStudentId = ref(null)
const students = ref([])
const nextPage = ref(2)
const entVersion = ref(0)
let loadSeq = 0
let boundaryWatch = null
let hasShown = false

const moduleState = computed(() => {
  entVersion.value
  return getModuleAccess("album").state
})
const readOnly = computed(() => !albumOnly && moduleState.value === "expired")
const featured = computed(() => albums.value[0] || null)
const restAlbums = computed(() => albums.value.slice(1))
const hasMore = computed(() => hasLoaded.value && !exhausted.value && albums.value.length < total.value)
const showError = computed(() => Boolean(childError.value || loadError.value) && !loading.value)
const onMediaError = createMediaErrorHandler(() => loadAlbums({ skeleton: false }))

function normalizeCount(value) {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : 0
}

function normalizeAlbum(album) {
  const covers = Array.isArray(album?.cover_urls)
    ? album.cover_urls.map((url) => String(url || "").trim()).filter(Boolean).slice(0, 3)
    : []
  return {
    ...album,
    visible_photo_count: normalizeCount(album?.visible_photo_count),
    coverTiles: covers
  }
}

function fetchPage(page) {
  return fetchParentClassAlbums({
    page,
    page_size: PAGE_SIZE,
    student_id: currentStudentId.value,
    scope: scope.value
  })
}

async function loadAlbums(options = {}) {
  if (pageVersion !== parentSession?.version) return
  const skeleton = options.skeleton !== false
  const seq = ++loadSeq
  if (skeleton) {
    loading.value = true
    albums.value = []
    total.value = 0
    hasLoaded.value = false
  }
  loadError.value = ""
  childError.value = ""
  try {
    await ensureLogin()
    if (seq !== loadSeq) return
    if (!albumOnly) await loadEntitlements(Boolean(options.forceEntitlements))
    entVersion.value += 1
    if (seq !== loadSeq) return
    if (!albumOnly && !hasModule("album")) {
      locked.value = true
      albums.value = []
      total.value = 0
      hasLoaded.value = true
      return
    }
    locked.value = false

    const studentsRes = await fetchStudents()
    if (seq !== loadSeq) return
    students.value = Array.isArray(studentsRes.data?.list) ? studentsRes.data.list : []
    const resolved = resolveMediaStudentId(requestedStudentId.value, students.value, getCurrentStudentId(), parentSession)
    if (resolved.error) childError.value = resolved.error
    const activeId = resolved.id
    if (!activeId) {
      albums.value = []
      total.value = 0
      hasLoaded.value = true
      return
    }
    // 相册链接只指定本页的查看对象，不能替代主动切换。
    currentStudentId.value = activeId
    const selected = students.value.find((item) => Number(item.id) === activeId)
    className.value = albumOnly ? selected?.name || "班级相册" : selected?.class_name || "班级"

    const res = await fetchPage(1)
    if (seq !== loadSeq) return
    const data = res.data || {}
    albums.value = (Array.isArray(data.list) ? data.list : []).map(normalizeAlbum)
    total.value = normalizeCount(data.total)
    exhausted.value = false
    nextPage.value = 2
    hasLoaded.value = true
    return true
  } catch (err) {
    if (seq !== loadSeq) return
    console.warn("[class-album] load failed:", err?.message || err)
    albums.value = []
    total.value = 0
    hasLoaded.value = false
    loadError.value = "班级相册加载失败，请稍后再试"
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
  await loadAlbums({ forceEntitlements: true })
  retrying.value = false
}

function chooseChild() {
  if (albumOnly) {
    if (signingOut.value || pageVersion !== parentSession.version) return
    parentSession.forgetStudent()
    parentSession.beginEntry({})
    uni.reLaunch({ url: "/pages/auth/login" })
    return
  }
  uni.switchTab({ url: "/pages/profile/index" })
}

async function signOut() {
  if (!albumOnly || signingOut.value || pageVersion !== parentSession.version) return
  signingOut.value = true
  const confirmed = await new Promise(resolve => uni.showModal({
    title: "退出登录", content: "退出后需重新微信授权登录。",
    success: res => resolve(!!res.confirm), fail: () => resolve(false)
  }))
  if (confirmed && pageVersion === parentSession.version) {
    try { await logout() } catch {
      if (pageVersion === parentSession.version) uni.showToast({ title: "未能同步退出，已清除本地登录", icon: "none" })
    }
    if (pageVersion === parentSession.version) {
      parentSession.clear()
      uni.reLaunch({ url: "/pages/auth/login" })
    }
  }
  signingOut.value = false
}

function goHome() {
  if (albumOnly) return handleRetry()
  uni.switchTab({ url: "/pages/index/index" })
}

function contactKindergarten() {
  uni.navigateTo({ url: "/pages/class/index" })
}

async function loadMore() {
  if (loadingMore.value || loading.value || !hasMore.value) return
  loadingMore.value = true
  const seq = loadSeq
  try {
    const page = nextPage.value
    const res = await fetchPage(page)
    if (seq !== loadSeq) return
    const list = Array.isArray(res.data?.list) ? res.data.list : []
    const seen = new Set(albums.value.map((item) => item.id))
    const fresh = list.filter((item) => !seen.has(item.id)).map(normalizeAlbum)
    if (!fresh.length) exhausted.value = true
    albums.value = albums.value.concat(fresh)
    total.value = normalizeCount(res.data?.total) || total.value
    nextPage.value = page + 1
  } catch (err) {
    console.warn("[class-album] load more failed:", err?.message || err)
    uni.showToast({ title: "加载更多失败，请重试", icon: "none" })
  } finally {
    loadingMore.value = false
  }
}

function openAlbum(album) {
  if (!album?.id || !currentStudentId.value) return
  uni.navigateTo({
    url: `/pages/album/detail?id=${album.id}&student_id=${currentStudentId.value}&scope=${scope.value}`
  })
}

function coverOf(album) {
  return album?.coverTiles?.[0] || ""
}

function toneClass(index) {
  return ["is-sage", "is-gold", "is-clay", "is-blue", "is-pine"][index % 5]
}

onLoad((query) => {
  requestedStudentId.value = parseRequestedStudentId(query?.student_id)
  if (requestedStudentId.value === -1) {
    hasLoaded.value = true
    loading.value = false
    childError.value = "无效的孩子信息"
    return
  }
  loadAlbums()
})

onShow(() => {
  if (!hasShown) {
    hasShown = true
    return
  }
  loadAlbums({ skeleton: false, forceEntitlements: true })
})

onPullDownRefresh(() => loadAlbums({ skeleton: false, forceEntitlements: true }))
onReachBottom(loadMore)
const stopMedia = parentSession?.onMediaInvalidated(() => {
  loadSeq++
  albums.value = []
  students.value = []
  total.value = 0
  className.value = "班级"
  currentStudentId.value = null
})
onUnload(() => {
  stopMedia?.()
  boundaryWatch?.stop()
})

if (!albumOnly) boundaryWatch = watchModuleBoundary("album", () => {
  entVersion.value += 1
  loadAlbums({ skeleton: false, forceEntitlements: true })
})
</script>

<template>
  <DnaPage max-width="430px" bottom-space="0rpx" flush-top>
    <view v-if="albumOnly" class="readonly-banner">
      <text class="readonly-title">班级相册 · 只读</text>
      <view class="account-actions">
        <DnaButton v-if="students.length > 1" size="sm" type="secondary" :block="false" :disabled="signingOut" pill @click="chooseChild">切换孩子</DnaButton>
        <DnaButton size="sm" type="ghost" :block="false" :disabled="signingOut" @click="signOut">退出登录</DnaButton>
      </view>
    </view>
    <view v-if="locked" class="locked-state">
      <DnaStateBlock
        state="empty"
        title="班级相册未开通"
        description="本园暂未开通班级相册功能，请联系园所老师。"
      />
    </view>

    <view v-else-if="loading && !hasLoaded" class="page-skeleton" aria-label="正在加载班级相册">
      <view class="sk sk-title" />
      <view class="sk sk-meta" />
      <view class="sk sk-feature" />
      <view class="sk sk-section" />
      <view class="album-grid">
        <view v-for="i in 4" :key="i" class="sk sk-card" />
      </view>
    </view>

    <DnaStateBlock
      v-else-if="showError"
      state="error"
      :title="childError ? '无法确认当前孩子' : '班级相册加载失败'"
      :description="childError || loadError"
      :action-text="childError ? '选择孩子' : '重试'"
      @action="childError ? chooseChild() : handleRetry()"
    />

    <DnaStateBlock
      v-else-if="hasLoaded && albums.length === 0"
      state="empty"
      title="还没有相册"
      action-size="md"
      :description="albumOnly ? className + '暂时没有可查看的班级相册' : '老师上传照片后会显示在这里'"
      :action-text="albumOnly ? '重新加载' : '回到首页'"
      @action="goHome"
    />

    <view v-else class="album-body">
      <view class="page-head" aria-label="班级相册">
        <text class="page-title">{{ className }}</text>
        <text class="page-sub">共 {{ total }} 个相册</text>
      </view>

      <view v-if="!albumOnly" class="photo-filter">
        <button :class="{ active: scope === 'mine' }" :aria-pressed="scope === 'mine'" @click="selectScope('mine')">我的孩子</button>
        <button :class="{ active: scope === 'all' }" :aria-pressed="scope === 'all'" @click="selectScope('all')">含班内共享</button>
      </view>
      <view v-if="readOnly" class="readonly-banner" role="status">
        <text class="readonly-title">到期只读</text>
        <text class="readonly-copy">仍可查看历史相册，续费后恢复完整功能</text>
        <DnaButton type="secondary" size="sm" :block="false" pill @click="contactKindergarten">联系园所管理员</DnaButton>
      </view>

      <button v-if="featured" class="feature-card" @click="openAlbum(featured)">
        <image v-if="coverOf(featured)" class="feature-cover" :src="coverOf(featured)" mode="aspectFill" @error="onMediaError" />
        <view v-else class="feature-cover is-gold" />
        <view class="feature-shade" />
        <text class="feature-tag">精选相册</text>
        <view class="feature-body">
          <text class="feature-title">{{ featured.title || "班级相册" }}</text>
          <text class="feature-meta">{{ featured.visible_photo_count }} 张照片 · {{ formatDateLabel(featured.album_date) }}</text>
        </view>
      </button>

      <text v-if="restAlbums.length" class="album-section-title">全部相册</text>
      <view v-if="restAlbums.length" class="album-grid">
        <button
          v-for="(album, index) in restAlbums"
          :key="album.id"
          class="album-card"
          @click="openAlbum(album)"
        >
          <view class="album-cover" :class="toneClass(index)">
            <image v-if="coverOf(album)" class="album-cover-image" :src="coverOf(album)" mode="aspectFill" @error="onMediaError" />
          </view>
          <view class="album-text">
            <text class="album-name">{{ album.title || "班级相册" }}</text>
            <text class="album-meta">{{ album.visible_photo_count }} 张照片 · {{ formatDateLabel(album.album_date) }}</text>
          </view>
        </button>
      </view>

      <view v-if="hasMore" class="load-more">
        <DnaButton type="secondary" size="md" :disabled="loadingMore" @click="loadMore">
          {{ loadingMore ? "加载中…" : "加载更多" }}
        </DnaButton>
      </view>
    </view>
  </DnaPage>
</template>

<style scoped lang="scss">
// 相册页发丝线是局部视觉常量，未达到跨页 token 粒度。
$album-hairline: 1rpx;

.photo-filter {
  display: flex;
  margin-bottom: $spacing-md;
  gap: $spacing-sm;
  button {
    flex: 1;
    margin: 0;
    background: transparent;
    color: $color-identity-dna-pine;
    border-radius: $border-radius-full;
    font-size: $typography-font-size-md;
    line-height: 88rpx;
    &::after { border: 0; }
    &.active { background: $color-identity-dna-pine; color: $color-identity-dna-bone; }
  }
}

.page-skeleton {
  padding-top: $spacing-md;
}

.sk {
  display: block;
  background: $color-identity-dna-skeleton;
  border-radius: $border-radius-full;
}

.sk-title {
  width: 56%;
  // 列表页骨架标题高度由该页文字行高固定。
  height: 72rpx;
}

.sk-meta {
  width: 64%;
  // 列表页骨架元信息高度由该页辅助文字行高固定。
  height: 28rpx;
  margin-top: $spacing-md;
}

.sk-feature {
  width: 100%;
  // 精选相册骨架高度由该页 2:1 卡片比例固定。
  height: 400rpx;
  margin-top: $spacing-xl;
  border-radius: $border-radius-dna-lg;
}

.sk-section {
  // 骨架分区标题宽度由该页标题长度固定。
  width: 180rpx;
  height: $spacing-xl;
  margin: $spacing-3xl 0 $spacing-lg;
}

.album-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: $spacing-lg;
}

.sk-card {
  width: 100%;
  // 普通相册骨架高度由该页双列卡片比例固定。
  height: 360rpx;
  border-radius: $border-radius-dna-lg;
}

.locked-state {
  padding-top: $spacing-6xl;
}

.page-head {
  padding-top: $spacing-md;
}

.page-title,
.album-section-title,
.feature-title {
  display: block;
  color: $color-identity-dna-pine;
  font-family: $typography-font-family-serif;
  font-weight: $typography-font-weight-normal;
}

.page-title {
  font-size: $typography-font-size-h1;
  line-height: 1.35;
}

.page-sub {
  display: block;
  margin-top: $spacing-sm;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-base;
  line-height: 1.6;
}

.readonly-banner {
  display: flex;
  flex-direction: column;
  gap: $spacing-xs;
  margin-top: $spacing-xl;
  padding: $spacing-lg $spacing-xl;
  border: $album-hairline solid $color-identity-dna-hair;
  border-radius: $border-radius-xl;
  background: $color-identity-dna-card-soft;
}

.readonly-title {
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-md;
  font-weight: $typography-font-weight-semibold;
}

.account-actions {
  display: flex;
  flex-wrap: wrap;
  gap: $spacing-md;
  align-items: center;
}

.readonly-copy {
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-base;
  line-height: 1.6;
}

.feature-card {
  position: relative;
  display: block;
  width: 100%;
  // 精选相册高度由该页 2:1 卡片比例固定。
  height: 400rpx;
  margin-top: $spacing-xl;
  padding: 0;
  overflow: hidden;
  border: $album-hairline solid $color-identity-dna-hair;
  border-radius: $border-radius-dna-lg;
  background: $color-identity-dna-marigold;
  text-align: left;
}

.feature-cover {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  width: 100%;
  height: 100%;
}

.feature-cover.is-gold,
.album-cover.is-gold { background: $color-identity-dna-marigold; }
.album-cover.is-sage { background: $color-identity-dna-sage; }
.album-cover.is-clay { background: $color-identity-dna-terracotta; }
.album-cover.is-blue { background: $color-identity-dna-ink-blue; }
.album-cover.is-pine { background: $color-identity-dna-pine; }

.feature-shade {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  // 精选封面压暗渐变是设计稿唯一允许的局部渐变，用于保证白字可读。
  background: linear-gradient(180deg, transparent 25%, rgba($color-identity-dna-pine, 0.76) 68%, rgba($color-identity-dna-pine, 0.9) 100%);
}

.feature-tag {
  position: absolute;
  top: $spacing-xl;
  left: $spacing-xl;
  padding: $spacing-sm $spacing-md;
  border-radius: $border-radius-lg;
  background: $color-identity-dna-card-soft;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-caption;
  font-weight: $typography-font-weight-semibold;
  line-height: 1;
}

.feature-body {
  position: absolute;
  right: $spacing-xl;
  bottom: $spacing-xl;
  left: $spacing-xl;
}

.feature-title {
  color: $color-identity-dna-bone;
  font-size: $typography-font-size-h2;
  line-height: 1.25;
}

.feature-meta {
  display: block;
  margin-top: $spacing-sm;
  color: $color-identity-dna-bone;
  font-size: $typography-font-size-base;
  line-height: 1.5;
}

.album-section-title {
  margin: $spacing-3xl 0 $spacing-lg;
  font-size: $typography-font-size-h2;
  line-height: 1.4;
}

.album-card {
  display: block;
  width: 100%;
  padding: $spacing-md $spacing-md $spacing-lg;
  border: $album-hairline solid $color-identity-dna-hair;
  border-radius: $border-radius-dna-lg;
  background: $color-identity-dna-bone-cool;
  text-align: left;
}

.album-cover {
  position: relative;
  width: 100%;
  padding-top: 75%;
  overflow: hidden;
  border-radius: $border-radius-xl;
}

.album-cover-image {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  width: 100%;
  height: 100%;
}

.album-text {
  display: block;
  padding: $spacing-lg $spacing-sm 0;
}

.album-name {
  display: block;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-md;
  font-weight: $typography-font-weight-semibold;
  line-height: 1.35;
}

.album-meta {
  display: block;
  margin-top: $spacing-xs;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-caption;
  line-height: 1.5;
}

.load-more {
  margin-top: $spacing-2xl;
}
</style>
