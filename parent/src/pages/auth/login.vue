<script setup>
/**
 * 家长登录 · 全页只有一个问题：怎么进去
 *
 * 入口根页面（三个调用点全部 reLaunch），所以没有返回箭头；页面不在 tabBar 里。
 * 首屏协议默认未勾选，点击登录只做门禁提示，不进入 loading。
 */
import { computed, ref } from "vue"
import { onLoad } from "@dcloudio/uni-app"
import { ensureConsent, silentLogin, toLoginError } from "@/utils/login"
import { getToken, getUser } from "@/utils/auth"
import { takePendingRoute, resumePendingRoute } from "@/utils/pendingRoute"
import { hasParentRole } from "@/utils/onboarding.mjs"
import { nextAfterLogin } from "@/utils/authErrors.mjs"
import DnaPage from "@/dna/DnaPage.vue"
import DnaButton from "@/dna/DnaButton.vue"

const loading = ref(false)
// 内联错误态 { title, detail }；null 表示无错误
const loginError = ref(null)
// 主动勾选：两端一致，不用「登录即视为同意」的被动推定
const agreed = ref(false)
const consentError = ref("")

// 一颗按钮承载三态文案：空闲 / 登录中 / 失败后重试
const buttonLabel = computed(() => {
  if (loading.value) return "正在唤起微信…"
  if (loginError.value) return "重新登录"
  return "微信一键登录"
})

function toggleAgreed() {
  if (loading.value) return
  agreed.value = !agreed.value
  if (agreed.value) consentError.value = ""
}

async function handleLogin() {
  if (loading.value) return
  if (!agreed.value) {
    consentError.value = "请先阅读并同意《隐私政策》《未成年人个人信息保护规则》与《用户协议》"
    return
  }

  // 重试前先清掉上一轮错误，避免旧错误与本次请求同屏。
  consentError.value = ""
  loginError.value = null
  loading.value = true
  try {
    const data = await silentLogin()
    const next = nextAfterLogin(data)
    // 已登录但未同意当前政策：先完成同意，不进入业务页。
    if (next === "consent") {
      uni.reLaunch({ url: "/pages/auth/consent" })
      return
    }
    // 待绑定账号不能回跳深链：先走首页手机号门禁，避免直接撞 40302。
    if (next === "bind-phone") {
      takePendingRoute()
      uni.showToast({ title: "登录成功", icon: "success" })
      setTimeout(() => uni.reLaunch({ url: "/pages/index/index" }), 800)
      return
    }
    uni.showToast({ title: "登录成功", icon: "success" })
    setTimeout(() => {
      // 从深链/401 过来时优先回到原页面；没有保留路径才回首页。
      if (!resumePendingRoute()) uni.reLaunch({ url: "/pages/index/index" })
    }, 800)
  } catch (err) {
    // 不用 toast —— 1.5 秒就消失，失败原因读不到，也没有第二次机会。
    // 改渲染成卡片内常驻错误条，按钮切「重新登录」。
    loginError.value = toLoginError(err)
  } finally {
    loading.value = false
  }
}

function openPolicy(type) {
  uni.navigateTo({ url: `/pages/auth/policy?type=${type}` })
}

onLoad(async () => {
  // 已登录则直接离开登录页，不在登录页停留；先与 handleLogin 共用「同意优先」，
  // 待绑定账号再丢弃深链回首页门禁。
  if (!getToken()) return
  if (!(await ensureConsent())) return
  if (!hasParentRole(getUser())) {
    takePendingRoute()
    uni.reLaunch({ url: "/pages/index/index" })
    return
  }
  if (!resumePendingRoute()) uni.reLaunch({ url: "/pages/index/index" })
})
</script>

<template>
  <DnaPage :padded="false" :safe-bottom="false" bottom-space="0rpx" max-width="430px">
    <view class="login-page">
      <view class="brand">
        <image class="brand-logo" src="/static/icons/dna/logo-dna.svg" mode="aspectFit" />
        <text class="brand-overline">养成星球 · NURTURE PLANET</text>
        <text class="brand-title">孩子的每一天</text>
        <text class="brand-title">都值得被看见</text>
        <text class="brand-lead">家园沟通、成长记录与接送，都在这一个地方。</text>
      </view>

      <view class="login-actions">
        <!-- 失败态：卡片内常驻错误条，文案按 toLoginError 的分支切换 -->
        <view v-if="loginError" class="error-strip" role="alert">
          <view class="error-copy">
            <text class="error-title">{{ loginError.title }}</text>
            <text class="error-desc">{{ loginError.detail }}</text>
          </view>
        </view>

        <DnaButton
          class="login-button"
          type="primary"
          size="lg"
          pill
          :disabled="loading"
          :aria-busy="loading"
          @click="handleLogin"
        >
          <image class="login-icon" src="/static/icons/dna/icon-wechat.svg" mode="aspectFit" />
          <text class="login-label" aria-live="polite">{{ buttonLabel }}</text>
        </DnaButton>

        <!-- 主动勾选：整行是命中区，协议名可点开全文。 -->
        <view
          class="agree-row"
          :class="{ 'is-loading': loading, 'is-invalid': Boolean(consentError) }"
          role="checkbox"
          :aria-checked="agreed"
          :aria-invalid="Boolean(consentError)"
          :aria-disabled="loading"
          @click="toggleAgreed"
        >
          <view class="agree-box" :class="{ 'is-checked': agreed }" aria-hidden="true" />
          <view class="agree-text">
            我已阅读并同意
            <text class="agree-link" @click.stop="openPolicy('privacy')">《隐私政策》</text>
            <text class="agree-link" @click.stop="openPolicy('minor')">《未成年人个人信息保护规则》</text>
            与
            <text class="agree-link" @click.stop="openPolicy('terms')">《用户协议》</text>
          </view>
        </view>
        <text v-if="consentError" class="consent-error" role="alert">{{ consentError }}</text>
      </view>

      <text class="support-note">遇到问题？请联系园所老师协助绑定</text>
    </view>
  </DnaPage>
</template>

<style scoped lang="scss">
.login-page {
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  width: 100%;
  min-height: 100vh;
  // B 的 --page-x: 20px；共享 token 无这一档，按设计稿换算。
  padding: 56rpx 40rpx calc(32rpx + env(safe-area-inset-bottom));
}

.brand {
  width: 100%;
  max-width: 700rpx;
  margin: 72rpx auto 0;
}

.brand-logo {
  display: block;
  width: 112rpx;
  height: 112rpx;
  border: 1rpx solid $color-identity-dna-hair;
  border-radius: $border-radius-full;
  background: $color-identity-dna-card;
}

.brand-overline {
  display: block;
  margin-top: 36rpx;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-caption;
  font-weight: $typography-font-weight-semibold;
  line-height: 1.4;
  letter-spacing: 3rpx;
}

.brand-title {
  display: block;
  margin-top: 32rpx;
  color: $color-identity-dna-pine;
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-h1;
  font-weight: $typography-font-weight-normal;
  line-height: 1.35;
  font-synthesis-weight: none;
}

.brand-title + .brand-title {
  margin-top: 0;
}

.brand-lead {
  display: block;
  margin-top: 28rpx;
  color: $color-identity-dna-ink-bone;
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-md;
  font-weight: $typography-font-weight-normal;
  line-height: 1.8;
  font-synthesis-weight: none;
}

.login-actions {
  width: 100%;
  max-width: 700rpx;
  margin: auto auto 0;
  padding-top: 96rpx;
}

.error-strip {
  margin-bottom: $spacing-lg;
  padding: $spacing-md $spacing-lg;
  border-left: 6rpx solid $color-identity-dna-danger;
  border-radius: $border-radius-sm;
  background: $color-identity-dna-danger-soft;
}

.error-copy {
  min-width: 0;
}

.error-title {
  display: block;
  color: $color-identity-dna-danger;
  font-size: $typography-font-size-md;
  font-weight: $typography-font-weight-semibold;
  line-height: 1.4;
  overflow-wrap: anywhere;
}

.error-desc {
  display: block;
  margin-top: $spacing-xs;
  color: $color-identity-dna-pine-soft;
  font-size: $typography-font-size-sm;
  font-weight: $typography-font-weight-normal;
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.login-button {
  gap: $spacing-md;
  height: 108rpx;
  border-radius: $border-radius-full;
  font-size: $typography-font-size-lg;
  letter-spacing: 1rpx;

  &::after {
    border: none;
  }

  &[disabled] {
    background: $color-identity-dna-pine;
    color: $color-identity-dna-bone;
  }
}

.login-icon {
  flex: none;
  width: 44rpx;
  height: 44rpx;
}

.login-label {
  min-width: 0;
}

.agree-row {
  display: flex;
  align-items: flex-start;
  gap: 20rpx;
  width: 100%;
  min-height: 88rpx;
  margin-top: 36rpx;
  border-radius: $border-radius-sm;
  transition:
    opacity $animation-duration-fast $animation-easing-default,
    background-color $animation-duration-fast $animation-easing-default;
}

.agree-row:active {
  background: $color-identity-dna-sage-pale;
}

.agree-row.is-loading {
  opacity: 0.55;
  pointer-events: none;
}

.agree-box {
  position: relative;
  flex: none;
  width: 36rpx;
  height: 36rpx;
  margin-top: 28rpx;
  border: 3rpx solid $color-identity-dna-pine;
  border-radius: $border-radius-sm;
  background: $color-identity-dna-card;
  transition:
    background-color $animation-duration-fast $animation-easing-default,
    border-color $animation-duration-fast $animation-easing-default;
}

.agree-box::after {
  content: "";
  position: absolute;
  top: 6rpx;
  left: 10rpx;
  width: 10rpx;
  height: 18rpx;
  border-right: 4rpx solid $color-identity-dna-bone;
  border-bottom: 4rpx solid $color-identity-dna-bone;
  opacity: 0;
  transform: rotate(45deg) scale(0.7);
  transition:
    opacity $animation-duration-fast $animation-easing-default,
    transform $animation-duration-fast $animation-easing-default;
}

.agree-box.is-checked {
  background: $color-identity-dna-pine;
}

.agree-box.is-checked::after {
  opacity: 1;
  transform: rotate(45deg) scale(1);
}

.agree-row.is-invalid .agree-box {
  border-color: $color-identity-dna-danger;
}

.agree-text {
  min-width: 0;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-sm;
  font-weight: $typography-font-weight-normal;
  line-height: 1.7;
  overflow-wrap: anywhere;
}

.agree-link {
  display: inline-block;
  min-height: 88rpx;
  padding: 28rpx 0;
  margin: 0;
  border-radius: $border-radius-sm;
  color: $color-identity-dna-pine;
  font-weight: $typography-font-weight-medium;
  text-decoration: underline;
  text-underline-offset: 2rpx;
}

.consent-error {
  display: block;
  margin: $spacing-xs 0 0 56rpx;
  color: $color-identity-dna-danger;
  font-size: $typography-font-size-caption;
  font-weight: $typography-font-weight-normal;
  line-height: 1.5;
}

.support-note {
  width: 100%;
  max-width: 700rpx;
  margin: 36rpx auto 0;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-caption;
  font-weight: $typography-font-weight-normal;
  line-height: 1.5;
  text-align: center;
}

@media (prefers-reduced-motion: reduce) {
  .login-button,
  .agree-row,
  .agree-box,
  .agree-box::after {
    transition: none;
  }
}
</style>
