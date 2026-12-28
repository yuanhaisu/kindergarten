<script setup>
/**
 * 请假详情 · DNA B
 *
 * 状态、审批进度、请假信息与就医凭证都消费详情接口；附件预览失败时只刷新
 * 当前凭证签名，不重建整页或丢失当前图片索引。
 */
import { computed, ref } from "vue"
import { onLoad, onUnload } from "@dcloudio/uni-app"
import { fetchLeaveDetail, cancelLeave } from "@/api/parent-leave"
import { parentSession } from "@/utils/dedicatedSession.mjs"
import {
  formatCommentTime,
  formatMonthDayWeekday,
  inclusiveDays
} from "@/utils/time"
import {
  LEAVE_STATUS,
  leaveStatusTitle,
  leaveStatusTone,
  leaveTypeLabel
} from "@/utils/leave"
import DnaPage from "@/dna/DnaPage.vue"
import { readWechatNavigationMetrics } from "@/dna/navigationLayout"
import DnaCard from "@/dna/DnaCard.vue"
import DnaButton from "@/dna/DnaButton.vue"
import DnaStateBlock from "@/dna/DnaStateBlock.vue"

const viewerTop = readWechatNavigationMetrics().height
const STATUS_ICON = {
  pending: "/static/icons/dna/pine/icon-clock.svg",
  approved: "/static/icons/dna/pine/icon-check.svg",
  rejected: "/static/icons/dna/pine/icon-error.svg",
  cancelled: "/static/icons/dna/muted/icon-clock.svg"
}

const leaveId = ref(0)
const detail = ref({})
const loading = ref(true)
const loadError = ref("")
const retrying = ref(false)
const cancelling = ref(false)
const previewOpen = ref(false)
const previewIndex = ref(0)
const previewError = ref(false)
const refreshingAttachment = ref(false)
const savingAttachment = ref(false)
let loadSeq = 0
const pageVersion = parentSession?.version
let disposed = false

function current(seq = loadSeq) {
  return !disposed && seq === loadSeq && pageVersion === parentSession?.version
}

function finishSave() {
  if (!savingAttachment.value) return
  savingAttachment.value = false
  uni.hideLoading()
}

function clearDetail() {
  loadSeq++
  closePreview()
  detail.value = {}
  loading.value = false
  loadError.value = "请假详情加载失败，请检查网络后重试。"
  finishSave()
}

if (parentSession) {
  function dispose() {
    disposed = true
    leaveId.value = 0
    clearDetail()
  }
  const stopMedia = parentSession.onMediaInvalidated(dispose)
  onUnload(() => {
    stopMedia()
    dispose()
  })
}

const status = computed(() => Number(detail.value.status))
const canRetryDetail = computed(() => Number.isSafeInteger(leaveId.value) && leaveId.value > 0)
const errorActionText = computed(() =>
  canRetryDetail.value ? (retrying.value ? "重试中…" : "重试") : "返回列表"
)
const errorDescription = computed(() =>
  canRetryDetail.value
    ? "请检查网络后重试，或返回重新进入"
    : "请假信息不完整，请返回列表重新进入"
)
const statusTone = computed(() => leaveStatusTone(status.value))
const statusTitle = computed(() => leaveStatusTitle(status.value, detail.value.status_label))
const statusIcon = computed(() => STATUS_ICON[statusTone.value] || STATUS_ICON.pending)
const statusMeta = computed(() => {
  if (status.value === LEAVE_STATUS.PENDING) return "申请已提交，正在等待老师处理"
  if (status.value === LEAVE_STATUS.APPROVED) return "老师已同意这次请假。"
  if (status.value === LEAVE_STATUS.REJECTED) return "老师未通过这次请假。"
  if (status.value === LEAVE_STATUS.CANCELLED) return "你已撤回这次请假，如需请假请重新提交。"
  return ""
})

const studentLabel = computed(() => {
  const student = detail.value.student
  return [student?.name, student?.class_name].filter(Boolean).join(" · ") || "当前孩子"
})
const recordHeading = computed(() => {
  const reason = String(detail.value.reason || "").trim()
  if (!reason) return "请假申请"
  const firstSentence = reason.split(/[。！？!?；;\n]/)[0].trim()
  return Array.from(firstSentence || reason).slice(0, 42).join("")
})
const dateTypeOverline = computed(() => {
  const date = formatMonthDayWeekday(detail.value.start_date)
  return [date, leaveTypeLabel(detail.value)].filter(Boolean).join(" · ")
})

const reviewerName = computed(() => detail.value.reviewer?.nickname || "老师")
const submittedTime = computed(() => formatCommentTime(detail.value.created_at))
const reviewedTime = computed(() =>
  status.value === LEAVE_STATUS.APPROVED || status.value === LEAVE_STATUS.REJECTED
    ? formatCommentTime(detail.value.reviewed_at)
    : ""
)
const approvalNodeText = computed(() => {
  if (status.value === LEAVE_STATUS.APPROVED) return `${reviewerName.value}已同意`
  if (status.value === LEAVE_STATUS.REJECTED) return `${reviewerName.value}未通过`
  if (status.value === LEAVE_STATUS.PENDING) return `等待${reviewerName.value}审批`
  return "申请已取消"
})
const approvalNodeMeta = computed(() => {
  if (status.value === LEAVE_STATUS.PENDING) return "通常 4 小时内回复"
  if (status.value === LEAVE_STATUS.CANCELLED) return "你已撤回这次请假，可重新提交"
  return "审批完成"
})

const daysValue = computed(() => {
  const fromApi = Number(detail.value.days) || 0
  if (fromApi > 0) return fromApi
  return inclusiveDays(detail.value.start_date, detail.value.end_date)
})
const daysText = computed(() => `共 ${daysValue.value} 天`)
const contactName = computed(() => String(detail.value.emergency_contact?.name || ""))
const contactPhone = computed(() => String(detail.value.emergency_contact?.phone || ""))
const hasContact = computed(() => Boolean(contactName.value || contactPhone.value))
const approvalText = computed(() => detail.value.review_remark || "—")
const canRevoke = computed(() => status.value === LEAVE_STATUS.PENDING)

const attachments = computed(() =>
  (Array.isArray(detail.value.attachments) ? detail.value.attachments : []).filter(
    item => item && String(item.file_url || "").trim()
  )
)
const currentAttachment = computed(() => attachments.value[previewIndex.value] || null)
const canPrev = computed(() => previewIndex.value > 0)
const canNext = computed(() => previewIndex.value < attachments.value.length - 1)

// 微信只合并本次提交的键。关闭时显式提交空数组，清掉隐藏分支中的旧凭证。
const detailViews = computed(() => loading.value || loadError.value ? [] : [detail.value])
const previews = computed(() => previewOpen.value && currentAttachment.value ? [currentAttachment.value] : [])

async function loadData(id, options = {}) {
  if (!current()) return
  const keepView = Boolean(options.keepView)
  const seq = ++loadSeq
  if (!keepView) {
    loading.value = true
    loadError.value = ""
  }
  try {
    const res = await fetchLeaveDetail(id)
    if (!current(seq)) return
    if (parentSession && Number(res.data?.id) !== id) throw new Error("LEAVE_CONTEXT_MISMATCH")
    detail.value = res.data || {}
    loadError.value = ""
  } catch (err) {
    if (!current(seq)) return
    console.warn("[leave-detail] load failed:", err?.message || err)
    detail.value = {}
    loadError.value = "请假详情加载失败，请检查网络后重试。"
  } finally {
    if (seq === loadSeq) loading.value = false
  }
}

async function handleRetry() {
  if (retrying.value || loading.value || !canRetryDetail.value) return
  retrying.value = true
  await loadData(leaveId.value, { keepView: true })
  retrying.value = false
  if (current() && !loadError.value) uni.showToast({ title: "请假详情已重新加载", icon: "none" })
}

function handleErrorAction() {
  if (canRetryDetail.value) handleRetry()
  else goBack()
}

function handleCancel() {
  const seq = loadSeq
  if (!current(seq) || cancelling.value || !canRevoke.value) return
  uni.showModal({
    title: "确认撤回",
    content: "撤回后审批会立即终止，如需请假要重新提交。",
    confirmText: "确认撤回",
    cancelText: "暂不撤回",
    success: async res => {
      if (!res.confirm || !current(seq) || cancelling.value || !canRevoke.value) return
      cancelling.value = true
      try {
        await cancelLeave(leaveId.value)
        if (!current(seq)) return
        // 接口未返回 reviewer 快照，这里也不需要伪造审批信息。
        detail.value = { ...detail.value, status: LEAVE_STATUS.CANCELLED, status_label: "已取消" }
        uni.showToast({ title: "已取消", icon: "success" })
      } catch (err) {
        if (!current(seq)) return
        if (parentSession && [40300, 40400].includes(Number(err?.code))) clearDetail()
        // 失败保持待审批；http 层已把后端原因 toast 出来，按钮恢复可点。
        console.warn("[leave-detail] cancel failed:", err?.message || err)
      } finally {
        cancelling.value = false
      }
    }
  })
}

function handleResubmit() {
  if (status.value !== LEAVE_STATUS.CANCELLED) return
  const query = [
    ["from", "10"],
    ["type", detail.value.leave_type || "other"],
    ["start", detail.value.start_date || ""],
    ["end", detail.value.end_date || ""],
    ["reason", detail.value.reason || ""]
  ]
    .map(([key, value]) => `${key}=${encodeURIComponent(String(value))}`)
    .join("&")
  uni.navigateTo({ url: `/pages/leave/create?${query}` })
}

function goBack() {
  if (previewOpen.value) return closePreview()
  uni.navigateBack({
    fail: () => uni.redirectTo({ url: "/pages/leave/index" })
  })
}

function openPreview(index) {
  if (!attachments.value.length) return
  previewIndex.value = Math.min(Math.max(Number(index) || 0, 0), attachments.value.length - 1)
  previewOpen.value = true
  previewError.value = false
}

function closePreview() {
  previewOpen.value = false
  previewIndex.value = 0
  previewError.value = false
}

function stepPreview(delta) {
  if (!previewOpen.value || refreshingAttachment.value) return
  const next = previewIndex.value + delta
  if (next < 0 || next >= attachments.value.length) return
  previewIndex.value = next
  previewError.value = false
}

function onAttachmentError() {
  if (!previewOpen.value) return
  previewError.value = true
}

async function refreshAttachmentSignature() {
  const seq = loadSeq
  const attachment = currentAttachment.value
  if (!current(seq) || !attachment?.id || !leaveId.value || refreshingAttachment.value) return
  refreshingAttachment.value = true
  try {
    const res = await fetchLeaveDetail(leaveId.value)
    if (!current(seq)) return
    if (parentSession && Number(res.data?.id) !== leaveId.value) throw new Error("LEAVE_CONTEXT_MISMATCH")
    const fresh = (Array.isArray(res.data?.attachments) ? res.data.attachments : []).find(
      item => Number(item.id) === Number(attachment.id)
    )
    if (!String(fresh?.file_url || "").trim()) throw new Error("ATTACHMENT_NO_LONGER_VISIBLE")
    if (parentSession) {
      detail.value = { ...detail.value, attachments: res.data.attachments }
      previewIndex.value = attachments.value.findIndex(item => Number(item.id) === Number(attachment.id))
      previewError.value = false
      return fresh
    }
    const nextAttachments = attachments.value.map(item =>
      Number(item.id) === Number(attachment.id) ? { ...item, ...fresh } : item
    )
    detail.value = { ...detail.value, attachments: nextAttachments }
    previewError.value = false
    return fresh
  } catch (err) {
    if (!current(seq)) return
    if (parentSession) return clearDetail()
    console.warn("[leave-detail] attachment refresh failed:", err?.message || err)
    previewError.value = true
  } finally {
    refreshingAttachment.value = false
  }
}

function getSaveAuth() {
  return new Promise(resolve => {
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
    content: "保存凭证需要允许写入相册，请在设置中开启后重试。",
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
        const message = String(err?.errMsg || "")
        if (message.includes("cancel")) reject({ code: "cancel" })
        else if (/auth|deny|denied|permission/i.test(message)) reject({ code: "auth" })
        else reject({ code: "save" })
      }
    })
  })
}

async function saveCurrentAttachment() {
  const seq = loadSeq
  const version = parentSession?.version
  const attachment = currentAttachment.value
  if (!current(seq) || !attachment || savingAttachment.value || refreshingAttachment.value || previewError.value) return
  const url = String(attachment.file_url || "").trim()
  if (!url) {
    uni.showToast({ title: "图片地址无效", icon: "none" })
    return
  }
  savingAttachment.value = true
  uni.showLoading({ title: "保存中…", mask: true })
  try {
    const allowed = await getSaveAuth()
    if (!current(seq)) return
    if (!allowed) {
      finishSave()
      promptOpenSetting()
      return
    }
    parentSession?.checkMedia(version)
    const fresh = parentSession ? await refreshAttachmentSignature() : attachment
    if (!current(seq)) return
    if (!fresh?.file_url || fresh.id !== attachment.id) throw { code: "download" }
    parentSession?.checkMedia(version)
    const filePath = await downloadImage(fresh.file_url)
    if (!current(seq)) return
    parentSession?.checkMedia(version)
    await saveToAlbum(filePath)
    if (!current(seq)) return
    finishSave()
    uni.showToast({ title: "已保存到相册", icon: "success" })
  } catch (err) {
    if (!current(seq) || err?.code === "SESSION_CHANGED") return
    finishSave()
    if (err?.code === "auth") promptOpenSetting()
    else if (err?.code === "cancel") uni.showToast({ title: "已取消保存", icon: "none" })
    else if (err?.code === "download") uni.showToast({ title: "下载失败，请检查网络", icon: "none" })
    else uni.showToast({ title: "保存失败，请稍后再试", icon: "none" })
  } finally {
    if (seq === loadSeq) finishSave()
  }
}

onLoad(options => {
  if (!current()) return
  leaveId.value = 0
  const rawID = String(options?.id ?? "").trim()
  const id = Number(rawID)
  if (!/^\d+$/.test(rawID) || !Number.isSafeInteger(id) || id <= 0) {
    loading.value = false
    loadError.value = "请假详情加载失败，请检查网络后重试。"
    return
  }
  leaveId.value = id
  loadData(id)
})
</script>

<template>
  <DnaPage bottom-space="48rpx" max-width="430px" custom-header>
    <view class="leave-head">
      <view class="page-bar">
        <view class="back-button" aria-label="返回" @click="goBack">
          <image class="back-icon" src="/static/icons/dna/icon-chevron-left.svg" mode="aspectFit" />
        </view>
        <text class="page-bar-title">{{ studentLabel }}</text>
        <view class="page-bar-side" />
      </view>
      <text class="page-title">请假详情</text>
    </view>

    <DnaCard v-if="loading" :padded="false" custom-class="skeleton-card">
      <view class="sk sk-heading" />
      <view class="sk sk-status" />
      <view class="sk sk-timeline" />
      <view class="sk sk-info" />
      <view class="sk sk-reason" />
      <view class="sk sk-receipt" />
    </DnaCard>

    <DnaStateBlock
      v-else-if="loadError"
      state="error"
      title="请假详情加载失败"
      :description="errorDescription"
      :action-text="errorActionText"
      @action="handleErrorAction"
    />

    <view v-for="record in detailViews" :key="record.id" class="detail-body">
      <text class="record-heading">{{ recordHeading }}</text>

      <DnaCard :padded="false" variant="soft">
        <view class="status-card" :class="'status--' + statusTone">
          <view class="status-head">
            <text class="status-overline">{{ dateTypeOverline }}</text>
            <view class="status-icon">
              <image class="status-icon-image" :src="statusIcon" mode="aspectFit" />
            </view>
          </view>
          <text class="status-title">{{ statusTitle }}</text>
          <text v-if="statusMeta" class="status-description">{{ statusMeta }}</text>
        </view>
      </DnaCard>

      <DnaCard custom-class="approval-card">
        <text class="card-title">审批进度</text>
        <view class="timeline">
          <view class="timeline-item timeline-item--first">
            <view class="timeline-marker marker--done" />
            <view class="timeline-copy">
              <text class="timeline-title">提交申请</text>
              <text v-if="submittedTime" class="timeline-meta">{{ submittedTime }}</text>
            </view>
          </view>
          <view class="timeline-item timeline-item--last">
            <view class="timeline-marker" :class="'marker--' + statusTone" />
            <view class="timeline-copy">
              <text class="timeline-title">{{ approvalNodeText }}</text>
              <text class="timeline-meta">
                {{ approvalNodeMeta }}<text v-if="reviewedTime"> · {{ reviewedTime }}</text>
              </text>
            </view>
          </view>
        </view>
        <view
          v-if="(status === LEAVE_STATUS.APPROVED || status === LEAVE_STATUS.REJECTED) && detail.review_remark"
          class="approval-note"
          :class="{ 'approval-note--danger': status === LEAVE_STATUS.REJECTED }"
        >
          <text class="approval-note-label">审批意见</text>
          <text class="approval-note-text">{{ approvalText }}</text>
        </view>
      </DnaCard>

      <DnaCard :padded="false">
        <view class="info-card">
          <view class="info-row">
            <text class="info-label">类型</text>
            <text class="info-value">{{ leaveTypeLabel(detail) }}</text>
          </view>
          <view class="info-row">
            <text class="info-label">开始</text>
            <text class="info-value">{{ formatMonthDayWeekday(detail.start_date) }}</text>
          </view>
          <view class="info-row">
            <text class="info-label">结束</text>
            <text class="info-value">{{ formatMonthDayWeekday(detail.end_date) }}</text>
          </view>
          <view class="info-row">
            <text class="info-label">天数</text>
            <text class="info-value">{{ daysText }}</text>
          </view>
          <view v-if="hasContact" class="info-row">
            <text class="info-label">接送人</text>
            <view class="info-value info-value--stack">
              <text v-if="contactName">{{ contactName }}</text>
              <text v-if="contactPhone" class="info-sub">{{ contactPhone }}</text>
            </view>
          </view>
        </view>
      </DnaCard>

      <DnaCard custom-class="reason-card">
        <text class="overline">请假事由</text>
        <text class="reason-copy">{{ detail.reason }}</text>
      </DnaCard>

      <DnaCard v-if="attachments.length" custom-class="receipt-card">
        <view class="receipt-head">
          <text class="overline">就医凭证</text>
          <text class="receipt-count">{{ attachments.length }} 张</text>
        </view>
        <view class="receipt-grid">
          <view
            v-for="(attachment, index) in attachments"
            :key="attachment.id"
            class="receipt-thumb"
            :aria-label="`查看就医凭证 ${index + 1}`"
            @click="openPreview(index)"
          >
            <image class="receipt-image" :src="attachment.file_url" mode="aspectFill" />
          </view>
        </view>
      </DnaCard>

      <view v-if="canRevoke" class="action-section">
        <DnaButton
          type="ghost"
          size="md"
          :block="false"
          class="withdraw-button"
          :class="{ 'is-busy': cancelling }"
          :disabled="cancelling"
          @click="handleCancel"
        >
          {{ cancelling ? "撤回中…" : "撤回申请" }}
        </DnaButton>
        <text class="action-note">撤回后审批会立即终止，如需请假要重新提交</text>
      </view>

      <view v-else-if="status === LEAVE_STATUS.CANCELLED" class="action-section">
        <DnaButton type="primary" size="lg" pill class="resubmit-button" @click="handleResubmit">
          重新提交
        </DnaButton>
        <text class="action-note action-note--center">会带出原请假信息，可修改后再提交</text>
      </view>

      <view v-else class="terminal-note">
        <image class="terminal-icon" src="/static/icons/dna/muted/icon-clock.svg" mode="aspectFit" />
        <text class="terminal-text">已结束的申请不可撤销，如需再次请假请重新提交</text>
      </view>
    </view>

    <view v-for="photo in previews" :key="photo.id" class="viewer" :style="{ top: viewerTop + 'px' }" @touchmove.stop.prevent>
      <view class="viewer-scrim" @click="closePreview" />
      <view class="viewer-top">
        <text class="viewer-title">就医凭证</text>
        <view class="viewer-close" aria-label="关闭大图" @click="closePreview">
          <text class="viewer-close-icon" aria-hidden="true">×</text>
        </view>
      </view>

      <view class="viewer-stage">
        <image
          v-if="!previewError"
          class="viewer-image"
          :src="photo.file_url"
          mode="aspectFit"
          @error="onAttachmentError"
        />
        <view v-else class="viewer-error">
          <text class="viewer-error-title">图片暂时无法加载</text>
          <DnaButton
            type="secondary"
            size="sm"
            :block="false"
            pill
            :disabled="refreshingAttachment"
            @click="refreshAttachmentSignature"
          >
            {{ refreshingAttachment ? "刷新中…" : "重新加载" }}
          </DnaButton>
        </view>
      </view>

      <view class="viewer-nav-row">
        <view
          class="viewer-nav"
          :class="{ 'is-disabled': !canPrev || refreshingAttachment }"
          aria-label="上一张"
          @click="stepPreview(-1)"
        >
          <text class="viewer-nav-icon" aria-hidden="true">‹</text>
        </view>
        <text class="viewer-count">第 {{ previewIndex + 1 }} / {{ attachments.length }} 张</text>
        <view
          class="viewer-nav"
          :class="{ 'is-disabled': !canNext || refreshingAttachment }"
          aria-label="下一张"
          @click="stepPreview(1)"
        >
          <text class="viewer-nav-icon" aria-hidden="true">›</text>
        </view>
      </view>

      <view class="viewer-actions">
        <DnaButton
          type="secondary"
          size="lg"
          pill
          :disabled="savingAttachment || previewError"
          @click="saveCurrentAttachment"
        >
          {{ savingAttachment ? "保存中…" : "保存原图" }}
        </DnaButton>
      </view>
    </view>
  </DnaPage>
</template>

<style scoped lang="scss">
.leave-head {
  margin-bottom: $spacing-xl;
}

.page-bar {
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

.back-icon {
  width: $spacing-xl;
  height: $spacing-xl;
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

.page-bar-side {
  width: $component-input-height;
  height: $component-input-height;
}

.page-title {
  display: block;
  margin-top: $spacing-xs;
  color: $color-identity-dna-pine;
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-h1;
  font-weight: $typography-font-weight-normal;
  line-height: 1.35;
}

.detail-body {
  display: flex;
  flex-direction: column;
  gap: $spacing-lg;
}

.record-heading {
  display: block;
  margin: $spacing-xs 0 $spacing-xs;
  color: $color-identity-dna-pine;
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-h2;
  font-weight: $typography-font-weight-normal;
  line-height: 1.4;
  overflow-wrap: break-word;
}

.status-card {
  padding: $spacing-lg $spacing-xl $spacing-xl;
}

.status-head {
  position: relative;
  min-height: 100rpx;
  padding-right: 116rpx;
}

.status-overline {
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-xs;
  font-weight: $typography-font-weight-semibold;
  line-height: 1.4;
  letter-spacing: 0.12em;
}

.status-icon {
  position: absolute;
  top: 0;
  right: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100rpx;
  height: 100rpx;
  border-radius: $border-radius-full;
  background: $color-identity-dna-orange-soft;
}

.status--approved .status-icon {
  background: $color-identity-dna-sage-pale;
}

.status--rejected .status-icon {
  background: $color-identity-dna-danger-soft;
}

.status--cancelled .status-icon {
  background: $color-identity-dna-bone-cool;
}

.status-icon-image {
  width: $spacing-xl;
  height: $spacing-xl;
}

.status-title {
  display: block;
  margin-top: $spacing-sm;
  color: $color-identity-dna-pine;
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-h1;
  font-weight: $typography-font-weight-normal;
  line-height: 1.25;
}

.status-description {
  display: block;
  margin-top: $spacing-sm;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-base;
  line-height: 1.6;
}

.approval-card,
.reason-card,
.receipt-card {
  padding: $spacing-lg $spacing-xl $spacing-xl;
}

.card-title {
  display: block;
  margin-bottom: $spacing-xl;
  color: $color-identity-dna-pine;
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-2xl;
  font-weight: $typography-font-weight-normal;
  line-height: 1.4;
}

.timeline {
  display: flex;
  flex-direction: column;
}

.timeline-item {
  position: relative;
  display: grid;
  grid-template-columns: 20rpx minmax(0, 1fr);
  column-gap: $spacing-lg;
  padding-bottom: $spacing-xl;
}

.timeline-item--last {
  padding-bottom: 0;
}

.timeline-item--first::after {
  content: "";
  position: absolute;
  top: 28rpx;
  bottom: 0;
  left: 9rpx;
  width: 2rpx;
  background: $color-identity-dna-hair-strong;
}

.timeline-marker {
  position: relative;
  z-index: 1;
  display: block;
  width: 20rpx;
  height: 20rpx;
  margin-top: $spacing-xs;
  border-radius: $border-radius-full;
}

.marker--done {
  background: $color-identity-dna-pine;
}

.marker--pending {
  border: 4rpx solid $color-identity-dna-orange;
  background: $color-identity-dna-card;
}

.marker--approved {
  background: $color-identity-dna-sage-deep;
}

.marker--rejected {
  background: $color-identity-dna-danger;
}

.marker--cancelled {
  border: 3rpx solid $color-identity-dna-ink-soft;
  background: transparent;
}

.timeline-copy {
  min-width: 0;
}

.timeline-title {
  display: block;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-medium;
  line-height: 1.4;
}

.timeline-meta {
  display: block;
  margin-top: $spacing-xs;
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-caption;
  line-height: 1.5;
}

.approval-note {
  margin-top: $spacing-xl;
  padding: $spacing-lg;
  border-radius: $border-radius-xl;
  background: $color-identity-dna-card-soft;
}

.approval-note--danger {
  background: $color-identity-dna-danger-soft;
}

.approval-note-label {
  display: block;
  margin-bottom: $spacing-xs;
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-caption;
  font-weight: $typography-font-weight-medium;
  line-height: 1.4;
}

.approval-note-text {
  display: block;
  color: $color-identity-dna-pine-soft;
  font-size: $typography-font-size-base;
  line-height: 1.6;
  overflow-wrap: break-word;
}

.info-card {
  padding: $spacing-xs $spacing-xl;
}

.info-row {
  display: grid;
  grid-template-columns: 128rpx minmax(0, 1fr);
  align-items: center;
  column-gap: $spacing-xl;
  min-height: 100rpx;
  padding: $spacing-md 0;
  border-bottom: 1rpx solid $color-identity-dna-hair-soft;
}

.info-row:last-child {
  border-bottom: 0;
}

.info-label {
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-base;
  line-height: 1.5;
}

.info-value {
  min-width: 0;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-medium;
  line-height: 1.4;
  text-align: right;
  overflow-wrap: break-word;
  font-variant-numeric: tabular-nums;
}

.info-value--stack {
  display: flex;
  flex-direction: column;
  gap: $spacing-xs;
}

.info-sub {
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-caption;
  font-weight: $typography-font-weight-normal;
}

.overline {
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-xs;
  font-weight: $typography-font-weight-semibold;
  line-height: 1.4;
  letter-spacing: 0.12em;
}

.reason-copy {
  display: block;
  margin-top: $spacing-md;
  color: $color-identity-dna-pine-soft;
  font-size: $typography-font-size-base;
  line-height: 1.65;
  overflow-wrap: break-word;
  white-space: pre-wrap;
}

.receipt-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: $spacing-xl;
}

.receipt-count {
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-sm;
  line-height: 1.4;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.receipt-grid {
  display: flex;
  flex-wrap: wrap;
  gap: $spacing-lg;
  margin-top: $spacing-lg;
}

.receipt-thumb {
  flex: 0 0 168rpx;
  width: 168rpx;
  height: 168rpx;
  overflow: hidden;
  border: 1rpx solid $color-identity-dna-hair;
  border-radius: $border-radius-xl;
  background: $color-identity-dna-bone-cool;

  &:active {
    border-color: $color-identity-dna-hair-strong;
  }
}

.receipt-image {
  width: 100%;
  height: 100%;
}

.action-section {
  margin-top: $spacing-lg;
  padding-top: $spacing-xl;
  border-top: 1rpx solid $color-identity-dna-hair;
}

.withdraw-button {
  min-height: $component-input-height;
  padding: 0;
  color: $color-identity-dna-danger;
  font-weight: $typography-font-weight-medium;
}

.withdraw-button.is-busy {
  opacity: 0.55;
}

.resubmit-button {
  border-radius: $border-radius-full;
}

.action-note {
  display: block;
  margin-top: $spacing-sm;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-caption;
  line-height: 1.65;
}

.action-note--center {
  text-align: center;
}

.terminal-note {
  display: flex;
  align-items: flex-start;
  gap: $spacing-md;
  margin-top: $spacing-lg;
  padding-top: $spacing-xl;
  border-top: 1rpx solid $color-identity-dna-hair;
}

.terminal-icon {
  flex: none;
  width: $spacing-xl;
  height: $spacing-xl;
}

.terminal-text {
  min-width: 0;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-caption;
  line-height: 1.65;
}

.skeleton-card {
  display: flex;
  flex-direction: column;
  gap: $spacing-xl;
  padding: $spacing-xl $spacing-lg;
}

.sk {
  display: block;
  width: 100%;
  border-radius: $border-radius-xl;
  background: $color-identity-dna-skeleton;
}

.sk-heading {
  width: 58%;
  height: 60rpx;
}

.sk-status {
  height: 220rpx;
}

.sk-timeline {
  height: 260rpx;
}

.sk-info {
  height: 420rpx;
}

.sk-reason {
  height: 200rpx;
}

.sk-receipt {
  width: 70%;
  height: 260rpx;
}

.viewer {
  position: fixed;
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
  width: $component-input-height;
  height: $component-input-height;
  border-radius: $border-radius-full;
}

.viewer-close-icon {
  color: $color-identity-dna-bone;
  font-size: $typography-font-size-h1;
  line-height: 1;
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
  font-size: $typography-font-size-base;
  line-height: 1.5;
  text-align: center;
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
  width: $component-input-height;
  height: $component-input-height;
  border-radius: $border-radius-full;
}

.viewer-nav.is-disabled {
  opacity: 0.3;
  pointer-events: none;
}

.viewer-nav-icon {
  color: $color-identity-dna-bone;
  font-size: $typography-font-size-h1;
  line-height: 1;
}

.viewer-count {
  color: $color-identity-dna-bone;
  font-size: $typography-font-size-sm;
  line-height: 1.4;
  font-variant-numeric: tabular-nums;
}

.viewer-actions {
  position: relative;
  z-index: 1;
  margin-top: $spacing-xl;
}

@media (prefers-reduced-motion: reduce) {
  .receipt-thumb,
  .back-button {
    transition: none;
  }
}
</style>
