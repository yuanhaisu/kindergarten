<script setup>
/**
 * 绑定孩子 · 把「填一个码」做成一次有把握的仪式
 *
 * 只有学号一个字段；手机号授权在家长首页，与本页无关。
 * 缺项 / 校验 / 提交 / 服务端失败四种句子都固定在同一块输入区播报，
 * 不用转瞬即逝的 toast 承载失败原因。
 */
import { computed, ref } from "vue"
import { onLoad, onUnload } from "@dcloudio/uni-app"
import DnaPage from "@/dna/DnaPage.vue"
import DnaCard from "@/dna/DnaCard.vue"
import DnaButton from "@/dna/DnaButton.vue"
import { bindStudent } from "@/api/parent-student"
import { toBindError } from "@/utils/bindError"
import { ensureConsent, ensureLogin, toLoginError } from "@/utils/login"
import { getUser } from "@/utils/auth"
import { takePendingRoute } from "@/utils/pendingRoute"
import { hasParentRole } from "@/utils/onboarding.mjs"

const MAX_LENGTH = 32
const CODE_PATTERN = /^[A-Za-z0-9_-]{1,32}$/
// 实测原生 blur 最晚在 tap 后 +82ms；150ms 留出 68ms 余量，避免焦点请求落入该恢复周期。
const REFILL_FOCUS_DELAY_MS = 150

const inviteCode = ref("")
const loading = ref(false)
const successStudent = ref(null)
const error = ref(null)
const focusInvite = ref(false)
const focused = ref(false)
const entryReady = ref(false)
const checkingEntry = ref(false)

let unloaded = false
let refillFocusTimer = null

const codeLength = computed(() => Array.from(inviteCode.value).length)
const locked = computed(() => !entryReady.value || loading.value || Boolean(successStudent.value))
const canSubmit = computed(() => !locked.value && !error.value?.switchChild && normalizeCode(inviteCode.value).length > 0)
const showCtaHint = computed(() => !locked.value && codeLength.value === 0)


function normalizeCode(value) {
  // 学号允许大小写（契约 ^[A-Za-z0-9_-]{1,32}$），不能像旧邀请码那样统一转大写，
  // 否则后端按 student_no 精确匹配会查不到。
  return String(value ?? "").trim()
}

function clearError() {
  error.value = null
}

function showInvalidError() {
  error.value = toBindError({ code: 422 })
}

function toEntryGateError(err) {
  // 入口失败尚未进入学号流程，不能套用 toBindError 的默认「学号无效」。
  const networkError = toBindError(err)
  if (networkError.kind === "network") return networkError
  const loginError = toLoginError(err)
  return {
    kind: "entry",
    title: loginError.title,
    body: loginError.detail,
    action: "重试",
    refill: false,
    switchChild: false
  }
}

function onInput(e) {
  if (locked.value) return
  const next = String(e?.detail?.value ?? "")
  const unchanged = normalizeCode(next) === normalizeCode(inviteCode.value)
  inviteCode.value = next
  if (unchanged && error.value?.switchChild) return
  clearError()
}

function onFocus() {
  focused.value = true
  // focus 是「请求聚焦」的一次性开关，聚焦后复位，避免后续渲染再次抢焦点
  focusInvite.value = false
}

// 离开输入框时才把明显不合法的内容标红；打字过程中不连续报错。
function onBlur() {
  focused.value = false
  if (locked.value || !inviteCode.value) return
  if (!CODE_PATTERN.test(normalizeCode(inviteCode.value))) showInvalidError()
}

async function submitCode(raw) {
  if (locked.value) return
  const code = normalizeCode(raw)
  if (error.value?.switchChild && code === normalizeCode(inviteCode.value)) return
  inviteCode.value = code

  clearError()
  if (!CODE_PATTERN.test(code)) {
    showInvalidError()
    return
  }

  loading.value = true
  try {
    const res = await bindStudent(code)
    if (unloaded) return
    successStudent.value = res?.data?.student || {}
  } catch (err) {
    if (unloaded) return
    error.value = toBindError(err)
  } finally {
    loading.value = false
  }
}

function handleSubmit() {
  submitCode(inviteCode.value)
}

function handleScan() {
  if (locked.value) return
  // 设计稿的扫码层是「模拟扫码」原型（notes 已注明不申请相机）；真机上用
  // uni.scanCode 拉起微信原生扫码，关闭/取消由原生界面提供，这里补齐三条 fail 分支。
  uni.scanCode({
    success: res => {
      const raw = res?.result ?? res?.scanCode ?? ""
      submitCode(raw)
    },
    fail: err => {
      const msg = String(err?.errMsg || err?.message || "")
      if (/cancel/i.test(msg)) return
      if (/auth|permission|deny|denied|forbidden/i.test(msg)) {
        uni.showToast({ title: "未获得相机权限，请在微信设置中开启后重试", icon: "none" })
        return
      }
      uni.showToast({ title: "扫码失败，请重试", icon: "none" })
    }
  })
}

function refill() {
  if (locked.value) return
  inviteCode.value = ""
  clearError()
  if (refillFocusTimer !== null) {
    clearTimeout(refillFocusTimer)
    refillFocusTimer = null
  }
  focusInvite.value = false
  // 等微信完成本次 tap 的失焦/焦点恢复，再通过 input 的 focus 属性请求原生聚焦。
  refillFocusTimer = setTimeout(() => {
    refillFocusTimer = null
    if (unloaded || locked.value || focused.value) return
    focusInvite.value = true
  }, REFILL_FOCUS_DELAY_MS)
}

function handleErrorAction() {
  if (!error.value) return
  if (!entryReady.value) {
    prepareEntry()
    return
  }
  if (locked.value) return
  if (error.value.kind === "phone-required") {
    takePendingRoute()
    uni.switchTab({ url: "/pages/index/index" })
    return
  }
  if (error.value.refill) {
    refill()
    return
  }
  submitCode(inviteCode.value)
}

function goHome() {
  uni.switchTab({ url: "/pages/index/index" })
}

function goSwitchChild() {
  uni.switchTab({ url: "/pages/profile/index" })
}

async function prepareEntry() {
  if (checkingEntry.value || unloaded) return
  checkingEntry.value = true
  clearError()
  try {
    await ensureLogin()
    if (unloaded) return
    if (!(await ensureConsent())) return
    if (unloaded) return
    if (!hasParentRole(getUser())) {
      takePendingRoute()
      uni.switchTab({ url: "/pages/index/index" })
      return
    }
    entryReady.value = true
  } catch (err) {
    if (unloaded) return
    console.warn("[parent-bind] entry gate failed:", err?.message || err)
    error.value = toEntryGateError(err)
  } finally {
    if (!unloaded) checkingEntry.value = false
  }
}

onLoad(() => prepareEntry())

onUnload(() => {
  unloaded = true
  if (refillFocusTimer !== null) {
    clearTimeout(refillFocusTimer)
    refillFocusTimer = null
  }
})
</script>

<template>
  <DnaPage max-width="430px" class="bind-dna-page">
    <view class="bind-page">
      <view class="bind-head">
        <text class="bind-title">找到你的孩子</text>
        <view class="bind-art" aria-hidden="true">
          <view class="art-disc" />
          <view class="art-ring art-ring--terracotta" />
          <view class="art-ring art-ring--pine" />
          <view class="art-leaf" />
          <view class="art-dot" />
        </view>
      </view>

      <template v-if="successStudent">
        <DnaCard custom-class="success-card">
          <image class="success-check" src="/static/icons/dna/bone/icon-check.svg" mode="aspectFit" />
          <text class="success-title">绑定成功</text>
          <text class="success-name">{{ successStudent.name }}</text>
          <view class="success-meta">
            <text class="success-meta-label">班级</text>
            <text class="success-meta-value">{{ successStudent.class_name }}</text>
          </view>
          <text class="success-note">孩子的通知、成长记录与接送信息已经出现在首页。</text>
          <DnaButton class="success-button" type="primary" size="lg" pill @click="goHome">
            进入首页
          </DnaButton>
        </DnaCard>
      </template>

      <template v-else>
        <text class="bind-intro">孩子的学号由班级老师提供。绑定后，孩子的通知、成长与接送都会出现在这里。同一位孩子可以由多位家长分别绑定。</text>

        <DnaCard>
          <view v-if="error" class="bind-alert" role="alert">
            <text class="alert-title">{{ error.title }}</text>
            <text class="alert-body">{{ error.body }}</text>
            <view class="alert-actions">
              <text class="alert-action" @click="handleErrorAction">{{ error.action }}</text>
            </view>
          </view>

          <view class="field-block" :class="{ 'is-busy': loading }">
            <view class="field-heading">
              <text class="field-label">孩子学号</text>
              <text class="field-count">{{ codeLength }}/{{ MAX_LENGTH }}</text>
            </view>

            <input
              class="invite-input"
              :class="{ 'is-error': error && !error.switchChild, 'is-focused': focused }"
              :value="inviteCode"
              placeholder="请输入老师提供的学号"
              placeholder-class="invite-placeholder"
              :disabled="locked"
              :focus="focusInvite"
              confirm-type="done"
              @input="onInput"
              @blur="onBlur"
              @focus="onFocus"
              @confirm="handleSubmit"
            />

            <view v-if="!error" class="field-report" role="status">
              <view class="report-dot" aria-hidden="true" />
              <text class="report-text">请输入老师提供的学号</text>
            </view>
          </view>

          <view class="submit-block">
            <DnaButton v-if="error && error.switchChild" class="switch-button" type="primary" size="lg" pill @click="goSwitchChild">
              去切换孩子
            </DnaButton>
            <DnaButton
              v-else
              class="submit-button"
              type="primary"
              size="lg"
              pill
              :disabled="!canSubmit"
              :aria-busy="loading || !entryReady"
              @click="handleSubmit"
            >
              <text>{{ loading ? "绑定中..." : "绑定孩子" }}</text>
            </DnaButton>

            <view v-if="!loading" class="submit-meta">
              <text v-if="showCtaHint" class="cta-hint">还差学号</text>
            </view>
          </view>

          <DnaButton
            class="scan-button"
            type="ghost"
            size="md"
            :disabled="locked"
            @click="handleScan"
          >
            <image class="scan-icon" src="/static/icons/dna/icon-qr.svg" mode="aspectFit" />
            <text>扫描二维码绑定</text>
          </DnaButton>
        </DnaCard>

        <text class="bind-help">没有学号？请联系园所老师，老师核对后会把孩子的学号发给你。</text>
      </template>

      <view class="privacy-note">
        <image class="privacy-icon" src="/static/icons/dna/icon-sprout.svg" mode="aspectFit" />
        <text class="privacy-text">孩子信息只用于家园沟通，不会对外公开。</text>
      </view>
    </view>
  </DnaPage>
</template>

<style scoped lang="scss">
.bind-dna-page :deep(.dna-page__body) {
  display: flex;
  flex-direction: column;
  min-height: 100vh;
}

.bind-page {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
}

.bind-head {
  display: flex;
  align-items: center;
  gap: $spacing-lg;
  padding: $spacing-sm 0 $spacing-xl;
}

.bind-title {
  flex: 1 1 auto;
  min-width: 0;
  color: $color-identity-dna-pine;
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-h1;
  font-weight: $typography-font-weight-normal;
  line-height: 1.35;
  font-synthesis-weight: none;
}

.bind-art {
  position: relative;
  flex: none;
  width: 184rpx;
  height: 184rpx;
}

.art-disc {
  position: absolute;
  top: 16rpx;
  right: 16rpx;
  bottom: 16rpx;
  left: 16rpx;
  border-radius: $border-radius-full;
  background: $color-identity-dna-sage;
  opacity: 0.3;
}

.art-ring {
  position: absolute;
  top: 62rpx;
  width: 84rpx;
  height: 84rpx;
  border: 10rpx solid;
  border-radius: $border-radius-full;
}

.art-ring--terracotta {
  left: 34rpx;
  border-color: $color-identity-dna-terracotta;
}

.art-ring--pine {
  right: 34rpx;
  border-color: $color-identity-dna-pine;
}

.art-leaf {
  position: absolute;
  top: 12rpx;
  left: 16rpx;
  width: 58rpx;
  height: 42rpx;
  border-radius: 80% 0 80% 0;
  background: $color-identity-dna-sage;
  transform: rotate(-18deg);
}

.art-leaf::after {
  content: "";
  position: absolute;
  top: 22rpx;
  left: 10rpx;
  width: 34rpx;
  height: 2rpx;
  background: $color-identity-dna-pine;
  opacity: 0.5;
  transform: rotate(-24deg);
}

.art-dot {
  position: absolute;
  top: 30rpx;
  right: 22rpx;
  width: 12rpx;
  height: 12rpx;
  border-radius: $border-radius-full;
  background: $color-identity-dna-marigold;
}

.bind-intro {
  display: block;
  margin-bottom: $spacing-2xl;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-normal;
  line-height: 1.65;
}


.field-block {
  min-width: 0;
  transition: opacity $animation-duration-fast $animation-easing-default;
}

.field-block.is-busy {
  opacity: 0.72;
}

.field-heading {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: $spacing-md;
  margin-bottom: $spacing-md;
}

.field-label {
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-sm;
  font-weight: $typography-font-weight-medium;
  line-height: 1.4;
}

.field-count {
  flex: none;
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-caption;
  font-weight: $typography-font-weight-normal;
  line-height: 1.4;
  font-variant-numeric: tabular-nums;
}

.invite-input {
  box-sizing: border-box;
  display: block;
  width: 100%;
  height: $component-input-height;
  padding: 0 $spacing-lg;
  border: 1rpx solid $color-identity-dna-hair-strong;
  border-radius: $border-radius-xl;
  background: $color-identity-dna-card;
  color: $color-identity-dna-pine;
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-lg;
  font-weight: $typography-font-weight-normal;
  line-height: 1.4;
  letter-spacing: 0.12em;
  caret-color: $color-identity-dna-pine;
  transition: border-color $animation-duration-fast $animation-easing-default;
}

.invite-input.is-focused {
  border-color: $color-identity-dna-pine;
}

.invite-input.is-error {
  border-color: $color-identity-dna-danger;
}

.invite-input[disabled] {
  background: $color-identity-dna-card-soft;
  color: $color-identity-dna-ink-bone;
}

.invite-placeholder {
  color: $color-identity-dna-ink-card;
  font-family: $typography-font-family-base;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-normal;
  letter-spacing: 0;
}

.field-report {
  display: flex;
  align-items: flex-start;
  gap: $spacing-sm;
  min-height: 40rpx;
  margin-top: $spacing-md;
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-caption;
  font-weight: $typography-font-weight-normal;
  line-height: 1.5;
}


.report-dot {
  flex: none;
  width: 10rpx;
  height: 10rpx;
  margin-top: $spacing-xs;
  border-radius: $border-radius-full;
  background: currentColor;
}

.report-text {
  min-width: 0;
  overflow-wrap: anywhere;
}

.submit-block {
  margin-top: $spacing-lg;
}

.submit-button {
  height: 108rpx;
  font-size: $typography-font-size-lg;
  letter-spacing: 1rpx;

  &::after {
    border: none;
  }
}

.submit-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: $spacing-md;
  min-height: 48rpx;
  margin-top: $spacing-xs;
}

.cta-hint {
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-caption;
  font-weight: $typography-font-weight-normal;
  line-height: 1.5;
}

.bind-alert {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  margin-bottom: $spacing-lg;
  padding: $spacing-md $spacing-lg;
  border-radius: $border-radius-xl;
  background: $color-identity-dna-danger-soft;
}

.alert-title {
  color: $color-identity-dna-danger;
  font-size: $typography-font-size-sm;
  font-weight: $typography-font-weight-semibold;
  line-height: 1.5;
}

.alert-body {
  margin-top: $spacing-xs;
  color: $color-identity-dna-pine-soft;
  font-size: $typography-font-size-sm;
  font-weight: $typography-font-weight-normal;
  line-height: 1.6;
  overflow-wrap: anywhere;
}

.alert-actions {
  display: flex;
  flex-wrap: wrap;
  gap: $spacing-sm $spacing-lg;
  margin-top: $spacing-sm;
}

.alert-action {
  min-height: 88rpx;
  padding: $spacing-lg 0;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-sm;
  font-weight: $typography-font-weight-medium;
  line-height: 1.5;
  text-decoration: underline;
  text-underline-offset: 4rpx;
}

.scan-button {
  gap: $spacing-sm;
  min-height: 88rpx;
  margin-top: $spacing-sm;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-sm;
  font-weight: $typography-font-weight-medium;
}

.scan-icon {
  flex: none;
  width: 40rpx;
  height: 40rpx;
}

.bind-help {
  display: block;
  margin-top: $spacing-lg;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-sm;
  font-weight: $typography-font-weight-normal;
  line-height: 1.6;
  text-align: center;
}

.privacy-note {
  display: flex;
  align-items: center;
  gap: $spacing-md;
  margin-top: auto;
  padding: $spacing-lg;
  border-radius: $border-radius-xl;
  background: $color-identity-dna-blue-soft;
}

.privacy-icon {
  flex: none;
  width: 36rpx;
  height: 36rpx;
}

.privacy-text {
  min-width: 0;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-sm;
  font-weight: $typography-font-weight-normal;
  line-height: 1.6;
}

.success-card {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  margin-top: $spacing-lg;
  padding: $spacing-2xl;
}

.success-check {
  display: block;
  box-sizing: border-box;
  padding: $spacing-sm;
  border-radius: $border-radius-full;
  background: $color-identity-dna-pine;
  width: 56rpx;
  height: 56rpx;
  margin-bottom: $spacing-lg;
}

.success-title {
  color: $color-identity-dna-sage-deep;
  font-size: $typography-font-size-sm;
  font-weight: $typography-font-weight-medium;
  line-height: 1.4;
  letter-spacing: 2rpx;
}

.success-name {
  display: block;
  margin-top: $spacing-sm;
  color: $color-identity-dna-pine;
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-h2;
  font-weight: $typography-font-weight-normal;
  line-height: 1.3;
}

.success-meta {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: $spacing-lg;
  width: 100%;
  margin-top: $spacing-lg;
  padding: $spacing-md 0;
  border-top: 1rpx solid $color-identity-dna-hair;
  border-bottom: 1rpx solid $color-identity-dna-hair;
}

.success-meta-label {
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-sm;
  line-height: 1.5;
}

.success-meta-value {
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-medium;
  line-height: 1.5;
}

.success-note {
  display: block;
  margin-bottom: $spacing-xl;
  margin-top: $spacing-lg;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-sm;
  line-height: 1.6;
}


@media (prefers-reduced-motion: reduce) {
  .field-block,
  .invite-input {
    transition: none;
  }
}
</style>
