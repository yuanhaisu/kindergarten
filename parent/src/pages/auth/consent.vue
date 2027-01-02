<script setup>
/**
 * 隐私政策阻断页：三份约定分别确认，同意后恢复生产既有的深链/首页分流。
 */
import { computed, ref } from "vue"
import { onLoad, onUnload } from "@dcloudio/uni-app"
import DnaPage from "@/dna/DnaPage.vue"
import DnaCard from "@/dna/DnaCard.vue"
import DnaButton from "@/dna/DnaButton.vue"
import { getConsentStatus, recordConsent } from "@/api/consent"
import { logout } from "@/api/parent-user"
import { clearAuth, getUser } from "@/utils/auth"
import { parentSession } from "@/utils/dedicatedSession.mjs"
import { hasParentRole } from "@/utils/onboarding.mjs"
import { takePendingRoute, resumePendingRoute } from "@/utils/pendingRoute"
import { toConsentError } from "@/utils/authErrors.mjs"
import { site } from "../../../../website/content/site.ts"

const versionError = "协议版本不一致，请更新小程序后重新打开"
const DOCS = [
  { key: "privacy", title: "隐私政策", description: "我们如何收集、使用与保护你的信息" },
  { key: "minor", title: "未成年人个人信息保护规则", description: "孩子的信息如何被专门保护" },
  { key: "terms", title: "用户协议", description: "使用养成星球服务的约定" }
]

const status = ref({ policy_version: "", consented: false })
const checks = ref([false, false, false])
const loading = ref(true)
const loadFailed = ref(false)
const submitting = ref(false)
const succeeded = ref(false)
const declining = ref(false)
const declineOpen = ref(false)
const terminal = ref(false)
const error = ref("")

let unloaded = false
let statusRequestId = 0
let successTimer = null

const missingCount = computed(() => checks.value.filter((checked) => !checked).length)
const locked = computed(() => loading.value || submitting.value || succeeded.value)
const canSubmit = computed(() =>
  !locked.value && !loadFailed.value && !terminal.value && missingCount.value === 0 && status.value.policy_version === site.policyVersion
)
const gateNote = computed(() => {
  if (succeeded.value) return "已记录你的同意，正在继续…"
  return missingCount.value === 0 ? "三份约定均已勾选" : `还需勾选 ${missingCount.value} 份约定`
})

function resetChecks() {
  checks.value = [false, false, false]
}

function toggleCheck(index) {
  if (locked.value) return
  checks.value[index] = !checks.value[index]
  if (!loadFailed.value && !terminal.value) error.value = ""
}

function openPolicy(key) {
  uni.navigateTo({ url: `/pages/auth/policy?type=${key}` })
}

async function loadStatus() {
  const requestId = ++statusRequestId
  loading.value = true
  loadFailed.value = false
  error.value = ""
  try {
    const res = await getConsentStatus()
    if (unloaded || requestId !== statusRequestId) return
    status.value = res.data || {}
    if (status.value.consented) {
      leave()
      return
    }
    if (!status.value.policy_version) {
      loadFailed.value = true
      error.value = "政策版本缺失，请重新读取"
    } else if (status.value.policy_version !== site.policyVersion) {
      resetChecks()
      loadFailed.value = true
      error.value = versionError
    }
  } catch (e) {
    if (unloaded || requestId !== statusRequestId) return
    loadFailed.value = true
    error.value = (!parentSession && e?.message) || "读取政策状态失败，请稍后重试"
  } finally {
    if (requestId === statusRequestId) loading.value = false
  }
}

function leave() {
  if (parentSession) {
    const version = parentSession.version
    const requestId = statusRequestId
    succeeded.value = true
    function failed() {
      if (unloaded || version !== parentSession.version || requestId !== statusRequestId) return
      succeeded.value = false
      loadFailed.value = true
      resetChecks()
      error.value = "暂时无法返回，请重新读取同意状态。"
    }
    try {
      uni.reLaunch({ url: "/pages/auth/login", fail: failed })?.catch?.(failed)
    } catch {
      failed()
    }
    return
  }
  // 待绑定账号先丢弃深链：首页手机号门禁优先，绑定后再去业务页。
  if (!hasParentRole(getUser())) {
    takePendingRoute()
    uni.switchTab({ url: "/pages/index/index" })
    return
  }
  if (!resumePendingRoute()) uni.switchTab({ url: "/pages/index/index" })
}

async function submit() {
  if (locked.value || terminal.value) return
  if (missingCount.value > 0) {
    uni.showToast({ title: "请先勾选三份约定", icon: "none" })
    return
  }
  const version = status.value.policy_version
  if (!version) {
    loadFailed.value = true
    error.value = "政策版本缺失，请重新读取后重试"
    return
  }

  if (version !== site.policyVersion || loadFailed.value) {
    resetChecks()
    loadFailed.value = true
    error.value = versionError
    return
  }
  submitting.value = true
  error.value = ""
  try {
    await recordConsent(version)
    if (unloaded) return
    succeeded.value = true
    successTimer = setTimeout(() => {
      successTimer = null
      if (!unloaded) leave()
    }, 900)
  } catch (e) {
    if (unloaded) return
    const mapped = toConsentError(e)
    if (mapped.kind === "policy-updated") {
      resetChecks()
      await loadStatus()
      if (!unloaded) uni.showToast({ title: mapped.message, icon: "none" })
    } else if (mapped.kind === "consent-required") {
      // http.js 已对 HTTP 403 做过一次门禁跳转；其余来源在这里补齐。
      if (Number(e?.statusCode) !== 403) {
        if (parentSession) parentSession.redirectToAuth(uni, true)
        else uni.reLaunch({ url: "/pages/auth/consent" })
      }
    } else if (mapped.kind === "terminal") {
      terminal.value = true
      error.value = mapped.message
    } else {
      error.value = parentSession ? "提交失败，请稍后重试" : mapped.message
    }
  } finally {
    submitting.value = false
  }
}

function decline() {
  if (locked.value || declining.value) return
  declineOpen.value = true
}

function closeDecline() {
  if (declining.value) return
  declineOpen.value = false
}

async function confirmDecline() {
  if (declining.value) return
  const version = parentSession?.version
  declining.value = true
  try {
    await logout()
  } catch (e) {
    if (!parentSession) console.warn("[consent] logout failed:", e?.message || e)
  }
  declining.value = false
  declineOpen.value = false
  if (version !== parentSession?.version) return
  // 登出失败仍须清除本地会话与深链，仅限发起退出时的身份。
  try {
    clearAuth()
  } catch (e) {
    if (!parentSession) console.warn("[consent] clear auth failed:", e?.message || e)
  } finally {
    takePendingRoute()
    if (parentSession) parentSession.redirectToAuth(uni)
    else uni.reLaunch({ url: "/pages/auth/login" })
  }
}

onLoad(() => {
  // pages.json 仍拥有原生导航栏；只同步标题，保留微信原生返回行为。
  uni.setNavigationBarTitle({ title: "隐私与协议" })
  return loadStatus()
})

onUnload(() => {
  unloaded = true
  statusRequestId += 1
  if (successTimer !== null) {
    clearTimeout(successTimer)
    successTimer = null
  }
})
</script>

<template>
  <DnaPage max-width="430px" class="consent-dna-page" bottom-space="0rpx" :safe-bottom="false">
    <view class="consent-page">
      <text class="page-title">开始之前</text>
      <text class="lead">在开始之前，有三份约定需要你确认。它们说明我们会怎样使用你和孩子的信息，以及<text class="hl">哪些授权可以撤回、该联系谁</text>。</text>

      <DnaCard :padded="false">
        <view v-if="loading" class="status-block" role="status">
          <text class="status-text">正在读取政策状态…</text>
        </view>
        <view v-else-if="loadFailed" class="status-block status-block--error" role="alert">
          <text class="status-text">{{ error }}</text>
          <button class="retry-button" @click="loadStatus">重新读取</button>
        </view>
        <template v-else>
          <view v-for="(doc, index) in DOCS" :key="doc.key" class="consent-row">
            <view
              class="row-toggle"
              role="checkbox"
              :aria-checked="checks[index]"
              :aria-disabled="locked"
              :aria-label="`同意${doc.title}`"
              @click="toggleCheck(index)"
            >
              <view class="checkbox" :class="{ 'is-checked': checks[index] }" aria-hidden="true">
                <image v-if="checks[index]" class="checkbox-icon" src="/static/icons/dna/bone/icon-check.svg" mode="aspectFit" />
              </view>
              <view class="row-copy">
                <text class="row-title">{{ doc.title }}</text>
                <text class="row-sub">{{ doc.description }}</text>
              </view>
            </view>
            <button class="row-view" :aria-label="`查看${doc.title}全文`" @click.stop="openPolicy(doc.key)">查看</button>
          </view>
        </template>
      </DnaCard>

      <view v-if="!loading" class="actions">
        <view v-if="error && !loadFailed" class="error" role="alert">{{ error }}</view>
        <DnaButton
          class="submit-button"
          type="primary"
          size="lg"
          pill
          :disabled="!canSubmit"
          :aria-busy="submitting"
          @click="submit"
        >
          {{ succeeded ? "已记录你的同意，正在继续…" : submitting ? "提交中..." : "同意并继续" }}
        </DnaButton>
        <text v-if="!loadFailed" class="gate-note" role="status" aria-live="polite">{{ gateNote }}</text>
        <DnaButton class="decline-button" type="ghost" size="md" pill :disabled="locked" @click="decline">
          暂不同意
        </DnaButton>
      </view>

      <text class="footnote">三份文档均可随时查看；如需撤回授权，请联系班主任。</text>
    </view>

    <view v-if="declineOpen" class="sheet-layer" @click="closeDecline">
      <view class="sheet-scrim" aria-hidden="true" />
      <view class="sheet" role="dialog" aria-modal="true" aria-labelledby="decline-title" aria-describedby="decline-desc" @click.stop>
        <view class="sheet-handle" aria-hidden="true" />
        <text id="decline-title" class="sheet-title">不同意将无法使用家长端</text>
        <text id="decline-desc" class="sheet-desc">三份约定是使用家长端与园所沟通的前提。你可以返回再想想，或退出登录。</text>
        <view class="sheet-actions">
          <DnaButton type="primary" size="lg" pill :disabled="declining" @click="closeDecline">返回再想想</DnaButton>
          <DnaButton class="sheet-danger" type="ghost" size="md" :disabled="declining" @click="confirmDecline">退出登录</DnaButton>
        </view>
      </view>
    </view>
  </DnaPage>
</template>

<style scoped lang="scss">
.consent-dna-page :deep(.dna-page__body) {
  display: flex;
  flex-direction: column;
  min-height: 100vh;
}

.consent-page {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
  padding-bottom: calc($spacing-2xl + env(safe-area-inset-bottom));
}

.page-title {
  display: block;
  margin-top: $spacing-xs;
  color: $color-identity-dna-pine;
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-h1;
  font-weight: $typography-font-weight-normal;
  line-height: 1.35;
  font-synthesis-weight: none;
}

.lead {
  display: block;
  margin-top: $spacing-sm;
  color: $color-identity-dna-pine-soft;
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-lg;
  font-weight: $typography-font-weight-normal;
  line-height: 1.8;
}

.hl {
  padding: 0 $spacing-xs;
  background: $color-identity-dna-sage-pale;
}


.consent-row {
  position: relative;
  display: flex;
  align-items: center;
  gap: $spacing-sm;
  min-height: 140rpx;
  margin: 0 $spacing-lg;
  padding: $component-consent-row-padding-y 0;
}

.consent-row + .consent-row::before {
  content: "";
  position: absolute;
  top: 0;
  right: 0;
  left: 72rpx;
  height: 1rpx;
  background: $color-identity-dna-hair-soft;
}

.row-toggle {
  position: relative;
  display: flex;
  flex: 1 1 auto;
  align-items: center;
  gap: $spacing-md;
  min-width: 0;
  min-height: 88rpx;
}

.checkbox {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: center;
  width: 36rpx;
  height: 36rpx;
  border: 2rpx solid $color-identity-dna-hair-strong;
  border-radius: $border-radius-sm;
  background: $color-identity-dna-card;
}

.checkbox.is-checked {
  border-color: $color-identity-dna-pine;
  background: $color-identity-dna-pine;
}

.checkbox-icon {
  width: 24rpx;
  height: 24rpx;
}

.row-copy {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: $spacing-xs;
  min-width: 0;
  text-align: left;
}

.row-title {
  display: block;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-semibold;
  line-height: 1.4;
}

.row-sub {
  display: block;
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-caption;
  font-weight: $typography-font-weight-normal;
  line-height: 1.5;
}

.row-view {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: center;
  min-height: 88rpx;
  margin: 0;
  padding: 0 $spacing-xs 0 $spacing-md;
  border: 0;
  border-radius: $border-radius-sm;
  background: transparent;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-sm;
  font-weight: $typography-font-weight-medium;
  line-height: 1.4;
  text-decoration: underline;
  text-underline-offset: 6rpx;

  &::after {
    border: none;
  }
}

.status-block {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  justify-content: center;
  gap: $spacing-md;
  min-height: 280rpx;
  padding: $spacing-xl;
}

.status-block--error {
  background: $color-identity-dna-danger-soft;
}

.status-text {
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-base;
  line-height: 1.6;
}

.retry-button {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 88rpx;
  margin: 0;
  padding: 0 $spacing-xl;
  border: 1rpx solid $color-identity-dna-hair-strong;
  border-radius: $border-radius-full;
  background: $color-identity-dna-card;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-sm;
  font-weight: $typography-font-weight-medium;
  line-height: 1.4;

  &::after {
    border: none;
  }
}

.actions {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  margin-top: $spacing-2xl;
}

.submit-button,
.decline-button {
  &::after {
    border: none;
  }
}

.gate-note {
  display: block;
  margin-top: $spacing-lg;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-caption;
  font-weight: $typography-font-weight-normal;
  line-height: 1.5;
  text-align: center;
  font-variant-numeric: tabular-nums;
}

.decline-button {
  margin-top: $spacing-xs;
}

.error {
  margin-bottom: $spacing-md;
  padding: $spacing-md $spacing-lg;
  border-radius: $border-radius-xl;
  background: $color-identity-dna-danger-soft;
  color: $color-identity-dna-danger;
  font-size: $typography-font-size-sm;
  line-height: 1.6;
}

.footnote {
  display: block;
  margin-top: $spacing-xl;
  padding: 0 $spacing-xs;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-caption;
  line-height: 1.6;
  text-align: center;
}

.sheet-layer {
  position: fixed;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  z-index: 100;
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
  position: absolute;
  right: 0;
  bottom: 0;
  left: 0;
  box-sizing: border-box;
  padding: $spacing-md $spacing-xl calc($spacing-xl + env(safe-area-inset-bottom));
  border-radius: $border-radius-2xl $border-radius-2xl 0 0;
  background: $color-identity-dna-card;
}

.sheet-handle {
  width: 72rpx;
  height: 8rpx;
  margin: 0 auto $spacing-xl;
  border-radius: $border-radius-full;
  background: $color-identity-dna-hair-strong;
}

.sheet-title {
  display: block;
  color: $color-identity-dna-pine;
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-h2;
  font-weight: $typography-font-weight-normal;
  line-height: 1.4;
}

.sheet-desc {
  display: block;
  margin-top: $spacing-md;
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-sm;
  font-weight: $typography-font-weight-normal;
  line-height: 1.7;
}

.sheet-actions {
  display: flex;
  flex-direction: column;
  gap: $spacing-xs;
  margin-top: $spacing-xl;
}

.sheet-danger {
  min-height: 96rpx;
  color: $color-identity-dna-danger !important;

  &::after {
    border: none;
  }
}
</style>
