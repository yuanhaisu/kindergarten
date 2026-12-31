<script setup>
/**
 * 通知详情 · DNA B（07 只读 / 07a 确认收到）
 *
 * 正文、作者、附件与读态消费真实字段；附件失败只刷新当前签名，不重建页面。
 * 确认只执行一次，成功只采用服务端返回的 is_confirmed / confirmed_at。
 */
import { computed, ref } from "vue"
import { onLoad, onShow, onHide, onUnload } from "@dcloudio/uni-app"
import { redirectUnavailable } from "@/utils/unavailable.mjs"
import { fetchNoticeDetail, confirmNotice, markNoticeRead } from "@/api/parent-notice"
import { parentSession } from "@/utils/dedicatedSession.mjs"
import { formatCommentTime } from "@/utils/time"
import DnaPage from "@/dna/DnaPage.vue"
import DnaCard from "@/dna/DnaCard.vue"
import DnaButton from "@/dna/DnaButton.vue"
import DnaStateBlock from "@/dna/DnaStateBlock.vue"
import { navigationBarStyle, readWechatNavigationMetrics } from "@/dna/navigationLayout"

const ICON = {
  image: "", // image-line
  file: "", // file-line
  check: "", // check-line
  alert: "", // error-warning-line
  download: "", // download-line
  close: "" // close-line
}
const PUBLISHED = 2
const REVOKED = 3

const pageBarStyle = navigationBarStyle(readWechatNavigationMetrics())
const detail = ref(null)
const noticeId = ref(0)
const from = ref("")
const loading = ref(true)
const retrying = ref(false)
const hasLoaded = ref(false)
const loadError = ref("")
const confirming = ref(false)
const confirmError = ref("")
const revoked = ref(false)
const readError = ref("")
const previewOpen = ref(false)
const previewIndex = ref(0)
const previewError = ref(false)
const refreshingAttachment = ref(false)
const savingAttachment = ref(false)
const attachmentErrors = ref({})
const attachmentVersion = ref(0)
const previewVersion = ref(0)

let loadSeq = 0
let touchStartX = null
const pageVersion = parentSession?.version
let disposed = false
let hidden = false
let pendingRead = null
let pendingConfirm = null

function current(seq = loadSeq) {
  return !disposed && !hidden && seq === loadSeq && pageVersion === parentSession?.version
}

function currentMedia(seq, preview) {
  return current(seq) && (!parentSession || previewVersion.value === preview)
}

function finishSave() {
  if (!savingAttachment.value) return
  savingAttachment.value = false
  uni.hideLoading()
}

function clearDetail(withdrawn = false) {
  loadSeq++
  detail.value = null
  attachmentVersion.value++
  attachmentErrors.value = {}
  confirmError.value = ""
  readError.value = ""
  revoked.value = withdrawn
  loading.value = false
  loadError.value = withdrawn ? "" : "通知加载失败"
  retrying.value = false
  closePreview()
}

function markRevoked() {
  if (parentSession) return clearDetail(true)
  revoked.value = true
  readError.value = ""
  confirmError.value = ""
}

if (parentSession) {
  function dispose() {
    disposed = true
    noticeId.value = 0
    clearDetail()
  }
  const stopMedia = parentSession.onMediaInvalidated(dispose)
  onHide(() => {
    if (disposed || hidden) return
    hidden = true
    if (!noticeId.value) return
    // 同一身份回前台时也可能已撤回。隐藏时撤下整个媒体视图，等待新的详情。
    clearDetail()
    loading.value = true
  })
  onShow(async () => {
    if (!hidden) return // 首次显示由 onLoad 已经发起详情请求。
    hidden = false
    const id = noticeId.value
    if (!id || !current()) return
    const seq = loadSeq
    // 先等在途写入结束，再读取回执。旧写入的结果不直接交给新画面。
    if (pendingConfirm) await pendingConfirm.catch(() => {})
    if (current(seq)) loadData(id)
  })
  onUnload(() => {
    stopMedia()
    dispose()
  })
}

const showSkeleton = computed(
  () => loading.value || (!hasLoaded.value && !loadError.value && !revoked.value)
)
const showError = computed(() => Boolean(loadError.value) && !loading.value)
const showRevoked = computed(() => revoked.value && !loading.value && !detail.value)
const showSheet = computed(
  () => !loading.value && hasLoaded.value && !loadError.value && Boolean(detail.value)
)
const needConfirmBar = computed(
  () => Boolean(detail.value?.need_confirm) && !detail.value?.is_confirmed && !revoked.value
)
const showConfirmBanner = computed(
  () => Boolean(detail.value?.need_confirm) && Boolean(detail.value?.is_confirmed) && !revoked.value
)
const bottomSpace = computed(() => (showSheet.value && needConfirmBar.value ? "260rpx" : "72rpx"))

const paragraphs = computed(() =>
  String(detail.value?.content || "")
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean)
)
const attachments = computed(() =>
  (Array.isArray(detail.value?.attachments) ? detail.value.attachments : []).filter(
    (item) => item && String(item.file_url || "").trim()
  )
)
const currentAttachment = computed(() => attachments.value[previewIndex.value] || null)
const canPrev = computed(() => previewIndex.value > 0)
const canNext = computed(() => previewIndex.value < attachments.value.length - 1)

// 微信只合并本次提交的键。关闭时显式提交空数组，清掉隐藏分支中的正文及附件。
const noticeViews = computed(() => showSheet.value ? [detail.value] : [])
const previews = computed(() => previewOpen.value && currentAttachment.value ? [currentAttachment.value] : [])
const attachmentEventVersion = computed(() => parentSession ? String(attachmentVersion.value) : null)
const previewEventVersion = computed(() => parentSession ? `${attachmentVersion.value}-${previewVersion.value}` : null)

// 微信可能在新一帧使用同一个事件入口。检查触发事件的节点版本，不能只看当前图片的编号或地址。
function currentEvent(event, expected = attachmentEventVersion.value) {
  return !parentSession || (current() && event?.currentTarget?.dataset?.noticeVersion === expected)
}

const ATTACHMENT_TYPE_LABELS = {
  image: "图片",
  audio: "语音",
  video: "视频",
  pdf: "PDF",
  doc: "文档",
  docx: "文档",
  xls: "表格",
  xlsx: "表格",
  ppt: "演示文稿",
  pptx: "演示文稿"
}

function attachmentTypeLabel(att) {
  const type = String(att?.file_type || "").toLowerCase()
  if (ATTACHMENT_TYPE_LABELS[type]) return ATTACHMENT_TYPE_LABELS[type]
  const name = String(att?.file_name || "")
  const ext = name.includes(".") ? name.split(".").pop().toLowerCase() : ""
  return ATTACHMENT_TYPE_LABELS[ext] || "文件"
}

function formatFileSize(size) {
  const bytes = Number(size)
  if (!Number.isFinite(bytes) || bytes <= 0) return ""
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function attachmentMeta(att) {
  return [attachmentTypeLabel(att), formatFileSize(att?.file_size)].filter(Boolean).join(" · ")
}

function isImageAttachment(att) {
  if (String(att?.file_type || "").toLowerCase() === "image") return true
  return /\.(?:jpe?g|png|webp|gif)$/i.test(String(att?.file_name || ""))
}

function attachmentKey(att, index) {
  return att?.id ? String(att.id) : `attachment-${index}`
}

function attachmentAriaLabel(att, index) {
  return `查看附件 ${att?.file_name || index + 1}，${attachmentMeta(att)}`
}

const categoryText = computed(
  () => detail.value?.category_label || (detail.value?.category === "task" ? "任务" : "通知")
)
const ROLE_LABELS = {
  head: "班主任",
  assistant: "配班",
  nursery: "生活老师"
}
const authorName = computed(() => detail.value?.creator?.nickname || "园所通知")
const authorRole = computed(() => {
  const creator = detail.value?.creator || {}
  return ROLE_LABELS[creator.role] || creator.role_label || ""
})
const authorMeta = computed(() =>
  [detail.value?.creator?.class_name, authorRole.value].filter(Boolean).join(" · ")
)
const authorInitial = computed(() => {
  const name = String(detail.value?.creator?.nickname || "").trim()
  return name ? name.slice(0, 1) : "园"
})
const publishedLabel = computed(() => formatCommentTime(detail.value?.published_at))
const readLabel = computed(() => formatCommentTime(detail.value?.read_at))
const confirmedLabel = computed(() => formatCommentTime(detail.value?.confirmed_at))
const readLine = computed(() => {
  if (!detail.value?.is_read) return ""
  const parts = [readLabel.value ? `已读 ${readLabel.value}` : "已读"]
  if (detail.value.is_confirmed && !revoked.value) {
    parts.push(confirmedLabel.value ? `已确认 ${confirmedLabel.value}` : "已确认")
  }
  return parts.join(" · ")
})

async function writeReadReceipt(id) {
  const request = Promise.resolve(markNoticeRead(id, { silent: true }))
  if (parentSession) pendingRead = request
  try {
    await request
  } finally {
    if (pendingRead === request) pendingRead = null
  }
}

async function markRead(id, seq) {
  try {
    // 回前台的新详情仍未读时，等同一通知的旧写入结束。只有旧写入失败才补写。
    const written = pendingRead && await pendingRead.then(() => true, () => false)
    if (!current(seq)) return
    if (!written) await writeReadReceipt(id)
    if (!current(seq) || !detail.value) return
    readError.value = ""
    // 接口只返回 id；read_at 留给下次详情刷新，不在这里伪造时间。
    if (!detail.value.is_read) detail.value = { ...detail.value, is_read: true }
  } catch (err) {
    if (!current(seq)) return
    console.warn("[notice-detail] mark read failed:", err?.message || err)
    // 读取成功但标记已读时已撤回：按撤回只读处理，不留下悬空的确认栏。
    if (Number(err?.code) === 40400) return markRevoked()
    if (parentSession && Number(err?.code) === 40300) return clearDetail()
    readError.value = "已读状态未同步，可稍后重试"
  }
}

async function loadData(id) {
  if (!current()) return
  const seq = ++loadSeq
  loading.value = true
  loadError.value = ""
  revoked.value = false
  readError.value = ""
  confirmError.value = ""
  previewOpen.value = false
  previewError.value = false
  attachmentErrors.value = {}
  try {
    parentSession?.checkMedia(pageVersion)
    const res = await fetchNoticeDetail(id, { silent: Boolean(parentSession) })
    if (!current(seq)) return
    const data = res?.data || null
    if (!data) {
      detail.value = null
      loadError.value = "通知加载失败"
      return
    }
    const status = Number(data.status)
    if (parentSession && Number(data.id) !== id) return clearDetail()
    if (parentSession && status === REVOKED) return markRevoked()
    if (parentSession && status !== PUBLISHED) return clearDetail()
    detail.value = data
    if (parentSession) attachmentVersion.value++
    hasLoaded.value = true
    revoked.value = status === REVOKED
    if (!revoked.value && (!parentSession || !data.is_read)) markRead(id, seq)
  } catch (err) {
    if (!current(seq)) return
    console.warn("[notice-detail] load failed:", err?.message || err)
    detail.value = null
    if (Number(err?.code) === 40400) revoked.value = true
    else loadError.value = "通知加载失败"
  } finally {
    if (seq === loadSeq) loading.value = false
  }
}

async function handleRetry() {
  if ((parentSession && (!current() || !showError.value)) || loading.value || retrying.value || !noticeId.value) return
  retrying.value = true
  const pending = loadData(noticeId.value)
  const seq = loadSeq
  await pending
  if (parentSession && seq !== loadSeq) return
  retrying.value = false
  if (current() && showSheet.value) uni.showToast({ title: "已重新加载", icon: "none" })
}

async function handleConfirm() {
  const seq = loadSeq
  if (!current(seq) || confirming.value || !needConfirmBar.value) return
  confirming.value = true
  confirmError.value = ""
  try {
    const request = confirmNotice(detail.value.id, { silent: true })
    if (parentSession) pendingConfirm = request
    const res = await request
    if (!current(seq)) return
    const data = res?.data
    if (!data || data.is_confirmed !== true || !data.confirmed_at) {
      throw new Error("NOTICE_CONFIRM_RESPONSE_INVALID")
    }
    detail.value = {
      ...detail.value,
      is_confirmed: true,
      confirmed_at: data.confirmed_at,
      is_read: true
    }
    readError.value = ""
  } catch (err) {
    if (!current(seq)) return
    console.warn("[notice-detail] confirm failed:", err?.message || err)
    const code = Number(err?.code)
    if (code === 40400 || code === 40013) return markRevoked()
    if (parentSession && code === 40300) return clearDetail()
    if (code > 0 && code < 50000) {
      confirmError.value = String(err?.message || "").trim() || "确认失败，请重试"
      return
    }
    confirmError.value = "确认失败，请重试"
  } finally {
    pendingConfirm = null
    confirming.value = false
  }
}

function goBack() {
  uni.navigateBack({
    fail: () => {
      if (from.value === "01") uni.switchTab({ url: "/pages/index/index" })
      else if (from.value === "26") uni.redirectTo({ url: "/pages/calendar/index" })
      else if (from.value === "30") uni.redirectTo({ url: "/pages/messages/index" })
      else uni.redirectTo({ url: "/pages/notice/index" })
    }
  })
}

function openPreview(index) {
  if (parentSession && (!current() || !showSheet.value)) return
  if (!attachments.value.length) return
  const nextIndex = Math.min(Math.max(Number(index) || 0, 0), attachments.value.length - 1)
  const attachment = attachments.value[nextIndex]
  if (!isImageAttachment(attachment)) {
    uni.showToast({ title: "暂不支持预览该文件", icon: "none" })
    return
  }
  previewOpen.value = true
  selectPreview(nextIndex)
}

function invalidatePreview() {
  if (!parentSession) return
  previewVersion.value++
  touchStartX = null
  refreshingAttachment.value = false
}

function closePreview() {
  invalidatePreview()
  previewOpen.value = false
  previewIndex.value = 0
  previewError.value = false
  if (parentSession) finishSave()
}

function selectPreview(index) {
  invalidatePreview()
  previewIndex.value = index
  previewError.value = attachmentErrorReason(attachments.value[index], index) === "load"
  if (parentSession) finishSave()
}

function stepPreview(delta) {
  if (!previewOpen.value || refreshingAttachment.value) return
  const next = previewIndex.value + delta
  if (next < 0 || next >= attachments.value.length) return
  selectPreview(next)
}

function onPreviewTouchStart(event) {
  if (!currentEvent(event, previewEventVersion.value)) return
  touchStartX = event?.touches?.[0]?.clientX ?? null
}

function onPreviewTouchEnd(event) {
  if (!currentEvent(event, previewEventVersion.value) || touchStartX === null) return
  const currentX = event?.changedTouches?.[0]?.clientX ?? touchStartX
  const dx = currentX - touchStartX
  touchStartX = null
  if (Math.abs(dx) >= 36) stepPreview(dx < 0 ? 1 : -1)
}

function onAttachmentError(att, index) {
  if (!att || (parentSession && (!current() || !attachments.value.includes(att)))) return
  // 用列表渲染时的 index 计算 key：att.id 缺失或不在当前列表时会算出 attachment--1，刷新入口就永远对不上。
  const key = attachmentKey(att, index)
  attachmentErrors.value = { ...attachmentErrors.value, [key]: "load" }
  if (previewOpen.value && Number(currentAttachment.value?.id) === Number(att.id)) {
    previewError.value = true
  }
}

function attachmentErrorReason(att, index) {
  return attachmentErrors.value[attachmentKey(att, index)] || ""
}

function attachmentErrorText(att, index) {
  return attachmentErrorReason(att, index) === "save"
    ? "下载失败，请刷新后重试"
    : "图片加载失败"
}

function canSaveAttachment(att) {
  return Boolean(att) && isImageAttachment(att)
}

async function fetchFreshAttachment(att, active) {
  let res
  try {
    res = await fetchNoticeDetail(noticeId.value, { silent: Boolean(parentSession) })
  } catch (err) {
    if (!parentSession) throw err
    if (active()) clearDetail(Number(err?.code) === 40400)
    return
  }
  if (!active()) return
  if (parentSession && Number(res?.data?.id) !== noticeId.value) return clearDetail()
  if (parentSession && Number(res.data?.status) === REVOKED) return markRevoked()
  if (parentSession && Number(res.data?.status) !== PUBLISHED) return clearDetail()
  const fresh = (Array.isArray(res.data?.attachments) ? res.data.attachments : []).find(
    (item) => Number(item.id) === Number(att.id)
  )
  if (parentSession) {
    if (!fresh?.file_url || !isImageAttachment(fresh)) return clearDetail()
    const previous = currentAttachment.value?.id
    detail.value = { ...detail.value, attachments: res.data.attachments }
    attachmentVersion.value++
    attachmentErrors.value = {}
    touchStartX = null
    const index = attachments.value.findIndex(item => item.id === previous)
    if (previewOpen.value && index < 0) closePreview()
    else if (index >= 0) previewIndex.value = index
    previewError.value = false
    return fresh
  }
  if (!fresh?.file_url) throw new Error("ATTACHMENT_NO_LONGER_VISIBLE")
  const nextAttachments = attachments.value.map((item) =>
    Number(item.id) === Number(att.id) ? { ...item, ...fresh } : item
  )
  detail.value = { ...detail.value, attachments: nextAttachments }
  const index = attachments.value.findIndex((item) => Number(item.id) === Number(fresh.id))
  const key = attachmentKey(fresh, index)
  const nextErrors = { ...attachmentErrors.value }
  delete nextErrors[key]
  attachmentErrors.value = nextErrors
  if (Number(currentAttachment.value?.id) === Number(fresh.id)) previewError.value = false
  return fresh
}

async function refreshAttachmentSignature(att = currentAttachment.value) {
  const seq = loadSeq
  const preview = previewVersion.value
  const active = () => currentMedia(seq, preview)
  if (!att?.id || !noticeId.value || refreshingAttachment.value) return
  if (parentSession && (!current() || savingAttachment.value || !attachments.value.includes(att))) return
  refreshingAttachment.value = true
  try {
    await fetchFreshAttachment(att, active)
  } catch (err) {
    if (parentSession && !active()) return
    console.warn("[notice-detail] attachment refresh failed:", err?.message || err)
    const index = attachments.value.findIndex((item) => Number(item.id) === Number(att.id))
    if (!attachmentErrorReason(att, index)) {
      attachmentErrors.value = { ...attachmentErrors.value, [attachmentKey(att, index)]: "load" }
    }
    if (Number(currentAttachment.value?.id) === Number(att.id)) previewError.value = true
  } finally {
    if (!parentSession || active()) refreshingAttachment.value = false
  }
}

function getSaveAuth() {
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

function promptOpenSetting(active) {
  uni.showModal({
    title: "需要相册权限",
    content: "保存图片需要允许写入相册，请在设置中开启后重试。",
    confirmText: "去设置",
    success(res) {
      if (res.confirm && (!parentSession || active())) uni.openSetting({})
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
        const message = String(err?.errMsg || "")
        if (message.includes("cancel")) reject({ code: "cancel" })
        else if (/auth|deny|denied|permission/i.test(message)) reject({ code: "auth" })
        else reject({ code: "save" })
      }
    })
  })
}

async function downloadForSave(att, version, active) {
  if (parentSession) {
    const fresh = await fetchFreshAttachment(att, active)
    if (!active() || !fresh) throw { code: "SESSION_CHANGED" }
    parentSession.checkMedia(version)
    return downloadImage(fresh.file_url)
  }
  try {
    return await downloadImage(att.file_url)
  } catch (err) {
    // 签名 TTL 1 小时：保存时 URL 可能已过期，先刷新当前附件签名再重试一次。
    let fresh
    try {
      fresh = await fetchFreshAttachment(att, active)
    } catch (refreshErr) {
      console.warn("[notice-detail] save refresh failed:", refreshErr?.message || refreshErr)
      throw { code: "refresh" }
    }
    return downloadImage(fresh.file_url)
  }
}

async function saveAttachment(att) {
  const seq = loadSeq
  const preview = previewVersion.value
  const active = () => currentMedia(seq, preview)
  const version = parentSession?.version
  if (!att || savingAttachment.value) return
  if (parentSession && (!current(seq) || refreshingAttachment.value || !attachments.value.includes(att))) return
  if (!canSaveAttachment(att)) {
    uni.showToast({ title: "暂不支持保存该文件", icon: "none" })
    return
  }
  const url = String(att.file_url || "").trim()
  if (!url) {
    uni.showToast({ title: "图片地址无效", icon: "none" })
    return
  }
  savingAttachment.value = true
  uni.showLoading({ title: "保存中…", mask: true })
  try {
    const allowed = await getSaveAuth()
    if (!active()) return
    if (!allowed) {
      finishSave()
      promptOpenSetting(active)
      return
    }
    parentSession?.checkMedia(version)
    const filePath = await downloadForSave(att, version, active)
    if (!active()) return
    parentSession?.checkMedia(version)
    await saveToAlbum(filePath)
    if (!active()) return
    finishSave()
    uni.showToast({ title: "已保存到相册", icon: "success" })
  } catch (err) {
    if (!active() || err?.code === "SESSION_CHANGED") return
    finishSave()
    if (err?.code === "auth") promptOpenSetting(active)
    else if (err?.code === "cancel") uni.showToast({ title: "已取消保存", icon: "none" })
    else if (err?.code === "download" || err?.code === "refresh") {
      // 保留附件卡片并落到「刷新」入口：签名刷新后可再次点击保存。
      const index = attachments.value.findIndex((item) => Number(item.id) === Number(att.id))
      attachmentErrors.value = {
        ...attachmentErrors.value,
        [attachmentKey(att, index)]: "save"
      }
      uni.showToast({ title: "下载失败，请刷新后重试", icon: "none" })
    } else uni.showToast({ title: "保存失败，请稍后再试", icon: "none" })
  } finally {
    if (parentSession ? active() : seq === loadSeq) finishSave()
  }
}

onLoad((options) => {
  if (!current()) return
  if (options?.variant === "signup") return redirectUnavailable()
  const rawID = String(options?.id ?? "").trim()
  const id = Number(rawID)
  from.value = String(options?.from || "")
  if (!/^\d+$/.test(rawID) || !Number.isSafeInteger(id) || id <= 0) {
    loading.value = false
    loadError.value = "通知加载失败"
    return
  }
  noticeId.value = id
  loadData(id)
})
</script>

<template>
  <DnaPage :bottom-space="bottomSpace" max-width="430px" flush-top>
    <view class="page-bar" :style="pageBarStyle">
      <view class="back-button" aria-label="返回" @click="goBack">
        <text class="back-glyph">‹</text>
      </view>
      <text class="page-bar-title">通知</text>
      <view class="page-bar-side" />
    </view>

    <view v-for="notice in noticeViews" :key="notice.id" class="notice-sheet">
      <view
        v-if="showConfirmBanner"
        class="confirm-banner"
        role="status"
        aria-live="polite"
      >
        <text class="banner-icon">{{ ICON.check }}</text>
        <text class="banner-label">已确认收到</text>
        <text v-if="confirmedLabel" class="banner-time">{{ confirmedLabel }}</text>
      </view>

      <view class="notice-meta">
        <text class="notice-cat">{{ categoryText }}</text>
        <text v-if="publishedLabel" class="notice-published">{{ publishedLabel }}</text>
      </view>

      <text class="notice-title">{{ notice.title }}</text>

      <view class="notice-author">
        <view class="author-avatar">
          <text class="author-initial">{{ authorInitial }}</text>
        </view>
        <view class="author-text">
          <text class="author-name">{{ authorName }}</text>
          <text v-if="authorMeta" class="author-meta">{{ authorMeta }}</text>
        </view>
      </view>

      <view class="sheet-rule" />

      <view class="notice-body">
        <text v-for="(para, index) in paragraphs" :key="index" class="notice-para">{{ para }}</text>
      </view>

      <view v-if="attachments.length" class="attachments">
        <view class="attachments-head">
          <text class="attachments-label">附件</text>
          <text class="attachments-count">{{ attachments.length }} 个</text>
        </view>
        <view class="attachments-list">
          <DnaCard
            v-for="(att, index) in attachments"
            :key="attachmentKey(att, index)"
            :padded="false"
          >
            <view class="attachment-card">
              <view
                class="att-thumb"
                :class="{ 'is-error': attachmentErrorReason(att, index) === 'load' }"
                :aria-label="attachmentAriaLabel(att, index)"
                :data-notice-version="attachmentEventVersion"
                @click="currentEvent($event) && openPreview(index)"
              >
                <image
                  v-if="isImageAttachment(att) && attachmentErrorReason(att, index) !== 'load'"
                  class="att-image"
                  :src="att.file_url"
                  mode="aspectFill"
                  :data-notice-version="attachmentEventVersion"
                  @error="currentEvent($event) && onAttachmentError(att, index)"
                />
                <text v-else class="att-icon">{{ ICON.image }}</text>
              </view>
              <view class="att-copy" :data-notice-version="attachmentEventVersion" @click="currentEvent($event) && openPreview(index)">
                <text class="att-name">{{ att.file_name || `附件 ${index + 1}` }}</text>
                <text class="att-meta">{{ attachmentMeta(att) }}</text>
                <text v-if="attachmentErrorReason(att, index)" class="att-error">
                  {{ attachmentErrorText(att, index) }}
                </text>
              </view>
              <view
                v-if="attachmentErrorReason(att, index)"
                class="att-action"
                :class="{ 'is-busy': refreshingAttachment }"
                :data-notice-version="attachmentEventVersion"
                @click="currentEvent($event) && refreshAttachmentSignature(att)"
              >
                <text>{{ refreshingAttachment ? "刷新中…" : "刷新" }}</text>
              </view>
              <view
                v-else-if="canSaveAttachment(att)"
                class="att-action"
                :class="{ 'is-busy': savingAttachment }"
                :aria-label="`保存${att.file_name || '附件'}`"
                :data-notice-version="attachmentEventVersion"
                @click="currentEvent($event) && saveAttachment(att)"
              >
                <text>{{ savingAttachment ? "保存中…" : "保存" }}</text>
              </view>
            </view>
          </DnaCard>
        </view>
      </view>

      <view v-if="!notice.need_confirm" class="no-confirm-row">
        <text class="read-icon">{{ ICON.check }}</text>
        <text class="no-confirm-text">无需确认</text>
      </view>

      <view
        v-if="notice.is_read"
        class="read-block"
        :class="{ 'is-confirmed': notice.is_confirmed && !revoked }"
      >
        <text class="read-icon">{{ ICON.check }}</text>
        <text class="read-line">{{ readLine }}</text>
      </view>

      <text v-if="readError" class="read-error">{{ readError }}</text>

      <view v-if="revoked" class="revoked-note" role="status">
        <text class="revoked-note-icon">{{ ICON.alert }}</text>
        <text class="revoked-note-text">该通知已撤回，无需确认。</text>
      </view>
    </view>

    <view v-if="showSkeleton" class="skeleton-card" aria-label="正在加载通知">
      <view class="sk sk-pill" />
      <view class="sk sk-title" />
      <view class="sk sk-author" />
      <view class="sk sk-line" />
      <view class="sk sk-line is-short" />
      <view class="sk sk-attachment" />
    </view>

    <DnaStateBlock
      v-else-if="showError"
      state="error"
      title="通知加载失败"
      :description="noticeId ? '网络异常，请稍后重试' : '请返回后重新打开'"
      :action-text="noticeId ? (retrying ? '重试中…' : '重试') : '返回通知列表'"
      action-size="md"
      @action="noticeId ? handleRetry() : goBack()"
    />

    <DnaStateBlock
      v-else-if="showRevoked"
      state="empty"
      title="通知已撤回"
      description="该通知已撤回，无需确认。"
      action-text="返回通知列表"
      action-size="md"
      @action="goBack"
    />

    <view v-for="photo in previews" :key="photo.id" class="viewer" @touchmove.stop.prevent>
      <view class="viewer-top">
        <text class="viewer-title">{{ photo.file_name || "通知附件" }}</text>
        <view
          class="viewer-close"
          aria-label="关闭预览"
          :data-notice-version="previewEventVersion"
          @click="currentEvent($event, previewEventVersion) && closePreview()"
        >
          <text>{{ ICON.close }}</text>
        </view>
      </view>

      <view
        class="viewer-stage"
        :data-notice-version="previewEventVersion"
        @touchstart="onPreviewTouchStart"
        @touchend="onPreviewTouchEnd"
      >
        <image
          v-if="!previewError"
          class="viewer-image"
          :src="photo.file_url"
          mode="aspectFit"
          :data-notice-version="previewEventVersion"
          @error="currentEvent($event, previewEventVersion) && onAttachmentError(photo, previewIndex)"
        />
        <view v-else class="viewer-error">
          <text class="viewer-error-title">图片暂时无法加载</text>
          <view
            v-if="parentSession"
            class="viewer-refresh-action"
            :data-notice-version="previewEventVersion"
            @click="currentEvent($event, previewEventVersion) && refreshAttachmentSignature(photo)"
          >
            <DnaButton type="secondary" size="sm" :block="false" pill :disabled="refreshingAttachment">
              {{ refreshingAttachment ? "刷新中…" : "刷新图片" }}
            </DnaButton>
          </view>
          <DnaButton
            v-else
            type="secondary"
            size="sm"
            :block="false"
            pill
            :disabled="refreshingAttachment"
            @click="refreshAttachmentSignature()"
          >
            {{ refreshingAttachment ? "刷新中…" : "刷新图片" }}
          </DnaButton>
        </view>
      </view>

      <view class="viewer-nav-row">
        <view
          class="viewer-nav"
          :class="{ 'is-disabled': !canPrev || refreshingAttachment }"
          aria-label="上一张"
          :data-notice-version="previewEventVersion"
          @click="currentEvent($event, previewEventVersion) && stepPreview(-1)"
        >
          <text>‹</text>
        </view>
        <text class="viewer-count">{{ previewIndex + 1 }} / {{ attachments.length }}</text>
        <view
          class="viewer-nav"
          :class="{ 'is-disabled': !canNext || refreshingAttachment }"
          aria-label="下一张"
          :data-notice-version="previewEventVersion"
          @click="currentEvent($event, previewEventVersion) && stepPreview(1)"
        >
          <text>›</text>
        </view>
      </view>

      <view class="viewer-actions">
        <view
          v-if="parentSession"
          class="viewer-save-action"
          :data-notice-version="previewEventVersion"
          @click="!previewError && currentEvent($event, previewEventVersion) && saveAttachment(photo)"
        >
          <DnaButton type="secondary" size="lg" :disabled="savingAttachment || previewError" pill>
            {{ savingAttachment ? "保存中…" : "保存原图" }}
          </DnaButton>
        </view>
        <DnaButton
          v-else
          type="secondary"
          size="lg"
          :disabled="savingAttachment || previewError"
          pill
          @click="saveAttachment(photo)"
        >
          {{ savingAttachment ? "保存中…" : "保存原图" }}
        </DnaButton>
      </view>
    </view>

    <template #bottom>
      <view v-if="showSheet && needConfirmBar" class="confirm-bar">
        <view class="confirm-copy">
          <text v-if="!confirmError" class="confirm-hint">请确认收到，老师会看到</text>
          <text v-else class="confirm-error" role="alert">{{ confirmError }}</text>
        </view>
        <button
          class="confirm-btn"
          :class="{ 'is-busy': confirming }"
          :disabled="confirming"
          :data-notice-version="attachmentEventVersion"
          @click="currentEvent($event) && handleConfirm()"
        >
          <text class="confirm-icon">{{ ICON.check }}</text>
          <text class="confirm-label">{{ confirming ? "确认中…" : "确认收到" }}</text>
        </button>
      </view>
    </template>
  </DnaPage>
</template>

<style scoped lang="scss">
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
  font-family: $typography-font-family-serif;
  font-size: calc($typography-font-size-display3 / 2rpx * 1px);
  line-height: 1;
}

.page-bar-title {
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-medium;
  line-height: 1.4;
  text-align: center;
}

.page-bar-side {
  width: $component-input-height;
  height: $component-input-height;
}

.notice-sheet {
  padding-top: $spacing-md;
}

.confirm-banner {
  display: flex;
  align-items: center;
  gap: $spacing-sm;
  margin-bottom: $spacing-lg;
  // 设计稿的胶囊内边距，落在 8rpx 梯度之间，故保留裸值。
  padding: 22rpx 28rpx;
  border-radius: $border-radius-dna-card;
  background: $color-identity-dna-sage-pale;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-medium;
  line-height: 1.4;
}

.banner-icon {
  flex: none;
  color: $color-identity-dna-pine-soft;
  font-family: remixicon;
  font-size: $typography-font-size-xl;
}

.banner-time {
  margin-left: auto;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-sm;
  font-weight: $typography-font-weight-normal;
  font-variant-numeric: tabular-nums;
}

.notice-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: $spacing-lg;
}

.notice-cat {
  flex: none;
  // 分类胶囊按文字收边，6/18rpx 不在 8rpx 间距梯度上。
  padding: 6rpx 18rpx;
  border-radius: $border-radius-full;
  background: $color-identity-dna-terracotta-soft;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-caption;
  font-weight: $typography-font-weight-medium;
  line-height: 1.4;
}

.notice-published {
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-sm;
  line-height: 1.4;
  text-align: right;
  font-variant-numeric: tabular-nums;
}

.notice-title {
  display: block;
  margin-top: $spacing-lg;
  color: $color-identity-dna-pine;
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-h1;
  font-weight: $typography-font-weight-normal;
  line-height: 1.35;
  overflow-wrap: break-word;
}

.notice-author {
  display: flex;
  align-items: center;
  gap: $spacing-md;
  margin-top: $spacing-lg;
}

.author-avatar {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 76rpx;
  height: 76rpx;
  border-radius: $border-radius-full;
  background: $color-identity-dna-terracotta-soft;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-lg;
  font-weight: $typography-font-weight-medium;
}

.author-text {
  display: flex;
  flex-direction: column;
  gap: 4rpx;
  min-width: 0;
}

.author-name {
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-semibold;
  line-height: 1.4;
}

.author-meta {
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-caption;
  line-height: 1.4;
}

.sheet-rule {
  height: 1rpx;
  margin: $spacing-xl 0;
  background: $color-identity-dna-hair;
}

.notice-body {
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-lg;
  line-height: 1.65;
}

.notice-para {
  display: block;
  overflow-wrap: break-word;
}

.notice-para + .notice-para {
  margin-top: $spacing-md;
}

.attachments {
  margin-top: $spacing-2xl;
}

.attachments-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: $spacing-md;
  margin-bottom: $spacing-md;
}

.attachments-label {
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-medium;
  line-height: 1.4;
}

.attachments-count {
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-caption;
  line-height: 1.4;
}

.attachments-list {
  display: flex;
  flex-direction: column;
  gap: $spacing-md;
}

.attachment-card {
  display: flex;
  align-items: center;
  gap: $spacing-md;
  padding: $spacing-md;
}

.att-thumb {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 104rpx;
  height: 104rpx;
  overflow: hidden;
  border-radius: $border-radius-xl;
  background: $color-identity-dna-card-soft;
}

.att-thumb.is-error {
  background: $color-identity-dna-danger-soft;
}

.att-image {
  width: 100%;
  height: 100%;
}

.att-icon {
  color: $color-identity-dna-sage-deep;
  font-family: remixicon;
  font-size: 48rpx;
}

.att-copy {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 4rpx;
  min-width: 0;
}

.att-name {
  overflow: hidden;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-medium;
  line-height: 1.4;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.att-meta {
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-caption;
  line-height: 1.4;
}

.att-error {
  color: $color-identity-dna-danger;
  font-size: $typography-font-size-caption;
  line-height: 1.4;
}

.att-action {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: center;
  min-width: 88rpx;
  height: 88rpx;
  padding: 0 $spacing-sm;
  border: 1rpx solid $color-identity-dna-hair;
  border-radius: $border-radius-full;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-caption;
  font-weight: $typography-font-weight-medium;
  line-height: 1.2;
}

.att-action.is-busy {
  background: $color-identity-dna-sage-pale;
  pointer-events: none;
}

.no-confirm-row,
.read-block,
.revoked-note {
  display: flex;
  align-items: center;
  gap: $spacing-sm;
  margin-top: $spacing-xl;
  // 状态行沿用设计稿的紧凑内边距，20/28rpx 非 spacing token 组合。
  padding: 20rpx 28rpx;
  border-radius: $border-radius-dna-card;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-base;
  line-height: 1.4;
}

.no-confirm-row,
.read-block {
  background: $color-identity-dna-card-soft;
}

.read-block.is-confirmed {
  background: $color-identity-dna-sage-pale;
  // sage-deep 在 sage-pale 上仅 4.41:1，改用更深的 pine-soft 达到正文对比度。
  color: $color-identity-dna-pine-soft;
}

.read-icon,
.revoked-note-icon {
  flex: none;
  font-family: remixicon;
  font-size: $typography-font-size-lg;
}

.revoked-note {
  background: $color-identity-dna-terracotta-soft;
  color: $color-identity-dna-pine;
}

.read-error {
  display: block;
  margin-top: $spacing-sm;
  color: $color-identity-dna-danger;
  font-size: $typography-font-size-caption;
  line-height: 1.4;
}

.confirm-bar {
  display: flex;
  align-items: center;
  gap: $spacing-lg;
  padding: $spacing-lg 40rpx calc(24rpx + env(safe-area-inset-bottom));
  border-top: 1rpx solid $color-identity-dna-hair;
  background: $color-identity-dna-card;
}

.confirm-copy {
  display: flex;
  flex: 1 1 auto;
  min-width: 0;
}

.confirm-hint,
.confirm-error {
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-sm;
  line-height: 1.4;
}

.confirm-error {
  color: $color-identity-dna-danger;
  font-weight: $typography-font-weight-medium;
}

.confirm-btn {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: center;
  gap: $spacing-sm;
  min-width: 240rpx;
  height: 96rpx;
  padding: 0 $spacing-xl;
  border-radius: $border-radius-full;
  background: $color-identity-dna-pine;
  color: $color-identity-dna-bone;
  font-size: $typography-font-size-lg;
  font-weight: $typography-font-weight-semibold;
  line-height: 1;
}

// 微信原生 disabled 样式会将“确认中”覆盖为浅灰色。
.confirm-btn.is-busy[disabled] {
  background: $color-identity-dna-pine;
  color: $color-identity-dna-bone;
}

.confirm-icon {
  font-family: remixicon;
  font-size: $typography-font-size-xl;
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

.viewer-top {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: $spacing-xl;
}

.viewer-title {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  color: $color-identity-dna-bone;
  font-size: $typography-font-size-lg;
  line-height: 1.4;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.viewer-close,
.viewer-nav {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: $component-input-height;
  height: $component-input-height;
  border-radius: $border-radius-full;
  background: $color-identity-dna-hair-soft;
  color: $color-identity-dna-bone;
  font-family: remixicon;
  font-size: $typography-font-size-2xl;
}

.viewer-stage {
  position: relative;
  z-index: 1;
  display: flex;
  flex: 1 1 auto;
  align-items: center;
  justify-content: center;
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

.viewer-nav.is-disabled {
  opacity: 0.3;
  pointer-events: none;
}

.viewer-count {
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

.skeleton-card {
  padding: $spacing-xl 0;
}

.sk {
  background: $color-identity-dna-skeleton;
  border-radius: $border-radius-full;
}

.sk-pill {
  width: 112rpx;
  height: 48rpx;
}

.sk-title {
  width: 86%;
  height: 72rpx;
  margin-top: $spacing-xl;
}

.sk-author {
  width: 48%;
  height: 76rpx;
  margin-top: $spacing-xl;
}

.sk-line {
  width: 100%;
  height: 28rpx;
  margin-top: $spacing-xl;
}

.sk-line.is-short {
  width: 72%;
  margin-top: $spacing-md;
}

.sk-attachment {
  width: 100%;
  height: 168rpx;
  margin-top: $spacing-2xl;
  border-radius: $border-radius-dna-card;
}
</style>
