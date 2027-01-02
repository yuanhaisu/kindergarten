<script setup>
/**
 * 隐私政策阻断页（老师端）。
 * 老师端是个人主体 AppID，不支持 web-view；完整文本通过官网链接复制到浏览器查看。
 * 页面不在 tabBar；同意后用 reLaunch 回工作台（老师端没有 switchTab 场景）。
 */
import { computed, ref } from "vue"
import { onLoad, onUnload } from "@dcloudio/uni-app"
import { getConsentStatus, recordConsent } from "@/api/consent"
import { clearAuth } from "@/utils/auth"
import { teacherSession } from "@/utils/dedicatedSession.mjs"
import { school } from "@/utils/dedicatedBrand.mjs"
import config from "@/config/env"

const ICON = {
  check: "\u{eb7b}" // remixicon check-line
}

const status = ref({ policy_version: "", consented: false })
const loading = ref(false)
const submitting = ref(false)
const navigationState = ref("")
const agreed = ref(false)
const error = ref("")
const copied = ref(false)
const version = teacherSession?.version
let disposed = false
let submissionAttempt = 0
const current = () => !disposed && version === teacherSession?.version
onUnload(() => { disposed = true })

const versionLabel = computed(() =>
  status.value.policy_version ? `版本 ${status.value.policy_version}` : ""
)
const actionsLocked = computed(() => !!teacherSession && (submitting.value || navigationState.value !== ""))
const submitDisabled = computed(() => loading.value || submitting.value || actionsLocked.value)
const reloadDisabled = computed(() => loading.value || submitting.value || navigationState.value === "pending")

async function loadStatus() {
  if (!current() || reloadDisabled.value) return
  status.value = { policy_version: "", consented: false }
  agreed.value = false
  loading.value = true
  error.value = ""
  try {
    const { data } = await getConsentStatus()
    if (!current()) return
    if (!data?.policy_version || typeof data.consented !== "boolean") {
      error.value = "无法核实协议版本，请重新读取"
      return
    }
    if (teacherSession && data.policy_version !== teacherSession.policy) {
      error.value = "协议已更新，请从本园入口重新打开老师端"
      return
    }
    if (data.consented) return goHome()
    navigationState.value = ""
    status.value = data
  } catch {
    if (current()) error.value = "读取协议状态失败，请检查网络后重试"
  } finally {
    loading.value = false
  }
}

onLoad(loadStatus)

async function submit() {
  if (!current() || submitDisabled.value || !status.value.policy_version) return
  if (teacherSession && status.value.policy_version !== teacherSession.policy) return
  if (!agreed.value) {
    uni.showToast({ title: "请先勾选同意", icon: "none" })
    return
  }
  if (teacherSession) submissionAttempt++
  submitting.value = true
  error.value = ""
  try {
    await recordConsent(status.value.policy_version)
    if (!current()) return
    if (teacherSession) navigationState.value = "pending"
    uni.showToast({ title: "已同意", icon: "success" })
    setTimeout(goHome, 600)
  } catch (e) {
    if (!current()) return
    if (e?.code === 40030) {
      submitting.value = false
      await loadStatus()
      if (current() && status.value.policy_version) uni.showToast({ title: "政策已更新，请重新阅读", icon: "none" })
    } else {
      error.value = teacherSession ? "提交失败，请重试" : e?.message || "提交失败，请重试"
    }
  } finally {
    submitting.value = false
  }
}

function goHome() {
  if (!current()) return
  if (teacherSession) {
    navigationState.value = "pending"
    // 同意已经生效，不允许因导航失败重复提交。只重新核实协议状态。
    const failed = () => {
      if (!current()) return
      navigationState.value = "failed"
      status.value = { policy_version: "", consented: false }
      agreed.value = false
      error.value = "暂时无法返回，请重新读取协议"
    }
    try {
      uni.reLaunch({ url:"/pages/auth/login", fail:failed })?.catch?.(failed)
    } catch {
      failed()
    }
    return
  }
  // 老师端没有 tabBar，不存在 switchTab 场景。
  uni.reLaunch({ url: "/pages/index/index" })
}

function toggleAgreed() {
  if (!actionsLocked.value) agreed.value = !agreed.value
}

function decline() {
  if (actionsLocked.value) return
  const attempt = submissionAttempt
  uni.showModal({
    title: "暂不同意",
    content: "不同意隐私政策将无法使用老师端。",
    confirmText: "退出登录",
    success(res) {
      if (!res.confirm || !current() || actionsLocked.value || attempt !== submissionAttempt) return
      clearAuth()
      if (teacherSession) teacherSession.redirectToAuth(uni)
      else uni.reLaunch({ url: "/pages/auth/login" })
    }
  })
}

function copyPolicy(type) {
  const url = `${config.siteURL}/${type === "terms" ? "terms" : "privacy"}`
  uni.setClipboardData({
    data: url,
    success() {
      copied.value = true
      uni.showToast({ title: "链接已复制，请在浏览器打开", icon: "none" })
    }
  })
}
</script>

<template>
  <view class="page">
    <view class="card">
      <view class="head">
        <text class="title">隐私政策与用户协议</text>
        <text v-if="versionLabel" class="version">{{ versionLabel }}</text>
      </view>

      <text class="lead">在使用{{ school ? school.name : "养成星球老师端" }}前，请阅读并同意以下内容。</text>

      <view class="points">
        <view class="point">
          <text class="point-title">我们处理哪些信息</text>
          <text class="point-body">手机号、微信身份、姓名与班级；以及你录入的通知、成长记录、晨检与接送信息。</text>
        </view>
        <view class="point">
          <text class="point-title">谁可以看到</text>
          <text class="point-body">班内共享默认关闭。老师须逐张确认出镜幼儿。只有在每名出镜幼儿的所有已绑定监护人都同意后首次发布的照片，才能在班内共享。任一监护人可随时撤回。</text>
        </view>
        <view class="point">
          <text class="point-title">你的权利</text>
          <text class="point-body">可查询、更正、删除信息，或通过邮箱申请注销。</text>
        </view>
      </view>

      <view class="links">
        <text class="link" @click="copyPolicy('privacy')">复制《隐私政策》链接</text>
        <text class="link" @click="copyPolicy('terms')">复制《用户协议》链接</text>
        <text class="hint">老师端不支持内嵌网页，完整文本见官网；点击链接复制后在浏览器打开。</text>
      </view>

      <view v-if="error" class="error" role="alert">{{ error }}</view>

      <button v-if="!status.policy_version" class="btn" :disabled="reloadDisabled" @click="loadStatus">
        {{ loading ? "正在读取协议…" : "重新读取协议" }}
      </button>

      <view v-if="status.policy_version" class="agree-row" @click="toggleAgreed">
        <view class="agree-box" :class="{ 'is-checked': agreed }">
          <text class="agree-check">{{ ICON.check }}</text>
        </view>
        <text class="agree-text">我已阅读并同意《用户协议》和《隐私政策》</text>
      </view>

      <button v-if="status.policy_version" class="btn" :disabled="submitDisabled" @click="submit">
        {{ submitting ? "提交中..." : "同意并继续" }}
      </button>
      <text class="decline" @click="decline">暂不同意</text>
    </view>
  </view>
</template>

<style scoped lang="scss">
.page {
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  min-height: 100vh;
  padding: 48rpx 40rpx calc(48rpx + env(safe-area-inset-bottom));
  background: $color-identity-dna-canvas-light;
}

.card {
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: $spacing-lg;
  padding: $spacing-xl;
  border: 1rpx solid $color-border-subtle;
  border-radius: $component-card-radius;
  background: $color-bg-card;
  box-shadow: $shadow-md;
}

.head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: $spacing-md;
}

.title {
  color: $color-text-primary;
  font-size: $typography-font-size-2xl;
  font-weight: $typography-font-weight-bold;
  line-height: 1.35;
}

.version {
  flex: none;
  padding: 4rpx 16rpx;
  border-radius: $border-radius-full;
  background: $color-identity-dna-sage-pale;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-xs;
  font-weight: $typography-font-weight-medium;
}

.lead {
  color: $color-text-muted;
  font-size: $typography-font-size-sm;
  line-height: 1.7;
}

.points {
  display: flex;
  flex-direction: column;
  gap: $spacing-lg;
  padding: $spacing-lg 0;
  border-top: 1rpx solid $color-border-subtle;
  border-bottom: 1rpx solid $color-border-subtle;
}

.point-title {
  display: block;
  color: $color-text-primary;
  font-size: $typography-font-size-md;
  font-weight: $typography-font-weight-semibold;
  line-height: 1.5;
}

.point-body {
  display: block;
  margin-top: 6rpx;
  color: $color-text-body;
  font-size: $typography-font-size-sm;
  line-height: 1.65;
}

.links {
  display: flex;
  flex-direction: column;
}

.link {
  min-height: 80rpx;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-md;
  line-height: 80rpx;
  text-decoration: underline;
}

.hint {
  margin-top: 4rpx;
  color: $color-text-muted;
  font-size: $typography-font-size-xs;
  line-height: 1.6;
}

.error {
  padding: 20rpx 24rpx;
  border: 1rpx solid $color-semantic-danger-border;
  border-radius: $border-radius-xl;
  background: $color-semantic-danger-bg;
  color: $color-semantic-danger-strong;
  font-size: $typography-font-size-sm;
  line-height: 1.6;
}

.agree-row {
  display: flex;
  align-items: center;
  gap: 20rpx;
  min-height: 88rpx;
  padding: 0 8rpx;
}

.agree-box {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 40rpx;
  height: 40rpx;
  border: 3rpx solid $color-text-muted;
  border-radius: $border-radius-md;
  background: $color-bg-card;
}

.agree-box.is-checked {
  border-color: $color-identity-dna-pine;
  background: $color-identity-dna-pine;
}

.agree-check {
  color: $color-text-on-brand;
  font-family: remixicon;
  font-size: $typography-font-size-xs;
  line-height: 1;
  opacity: 0;
}

.agree-box.is-checked .agree-check {
  opacity: 1;
}

.agree-text {
  min-width: 0;
  color: $color-text-body;
  font-size: $typography-font-size-sm;
  line-height: 1.6;
}

.btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 96rpx;
  border-radius: $border-radius-full;
  background: $color-identity-dna-pine;
  color: $color-text-on-brand;
  font-size: $typography-font-size-lg;
  font-weight: $typography-font-weight-bold;
  box-shadow: $shadow-md;
}

.btn[disabled] {
  opacity: 0.55;
  background: $color-identity-dna-pine;
  color: $color-text-on-brand;
}

.decline {
  min-height: 88rpx;
  color: $color-text-muted;
  font-size: $typography-font-size-sm;
  line-height: 88rpx;
  text-align: center;
}
</style>
