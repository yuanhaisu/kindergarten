<script setup>
/**
 * 家长登录 · 全页只有一个问题：怎么进去
 *
 * 入口根页面（三个调用点全部 reLaunch），所以没有返回箭头；页面不在 tabBar 里。
 * 首屏协议默认未勾选，点击登录只做门禁提示，不进入 loading。
 */
import { computed, ref } from "vue"
import { onLoad, onUnload } from "@dcloudio/uni-app"
import { ensureConsent, getIdentityConflict, recheckSharedIdentity, silentLogin, toLoginError } from "@/utils/login"
import { getSessionVersion, getToken, getUser } from "@/utils/auth"
import { takePendingRoute, resumePendingRoute } from "@/utils/pendingRoute"
import { hasParentRole } from "@/utils/onboarding.mjs"
import { nextAfterLogin, toPhoneBindError } from "@/utils/authErrors.mjs"
import { parentSession } from "@/utils/dedicatedSession.mjs"
import { createParentGate } from "@/utils/dedicatedGate.mjs"
import { school } from "@/utils/dedicatedBrand.mjs"
import { bindParentPhone, fetchMyKindergartens } from "@/api/auth"
import { getConsentStatus } from "@/api/consent"
import { switchStudent } from "@/api/parent-home"
import { fetchStudents } from "@/api/parent-student"
import { fetchTaskDetail } from "@/api/parent-task"
import DnaPage from "@/dna/DnaPage.vue"
import DnaButton from "@/dna/DnaButton.vue"

const loading = ref(false)
// 内联错误态 { title, detail }；null 表示无错误
const loginError = ref(null)
const sharedConflict = ref(false)
// 主动勾选：两端一致，不用「登录即视为同意」的被动推定
const agreed = ref(false)
const consentError = ref("")
const gate = parentSession && createParentGate(parentSession, {
  silentLogin, getConsentStatus, fetchMyKindergartens,
  bindParentPhone, fetchStudents, switchStudent, fetchTaskDetail
})
const stage = ref("login")
const children = ref([])
// 微信按字段合并 setData。即使选择区已隐藏，也要把旧名单替换为空数组。
const selecting = computed(() => !loading.value && !loginError.value?.terminal &&
  (stage.value === "choose" || stage.value === "task-choice"))
const visibleChildren = computed(() => selecting.value ? children.value : [])
const verifiedSchool = ref(null)
let stopGateView
let pageActive = true
const isPageActive = () => pageActive

// 不等到 onLoad 或点击时再判断，避免错包的首帧显示园名和登录按钮。
if (gate) {
  try {
    parentSession.loginIdentity()
    verifiedSchool.value = school
  } catch {
    loginError.value = { title: "小程序版本不符", detail: "请从本园入口重新打开或联系园所管理员", terminal: true }
  }
}

function showGateStage(next, students = []) {
  stage.value = next
  children.value = students
  stopGateView?.()
  // 会话撤销时登录页可能仍在原页面栈，名单和旧操作须先消失。
  stopGateView = parentSession.onSessionInvalidated(() => {
    stage.value = "login"
    children.value = []
    agreed.value = false
    consentError.value = ""
    const conflict = getIdentityConflict()
    loginError.value = conflict ? toLoginError(conflict) : null
  })
}

async function runGate(action, fromStage) {
  if (loading.value || loginError.value?.terminal || (fromStage && stage.value !== fromStage)) return
  loading.value = true
  loginError.value = null
  const version = parentSession.version
  try {
    const result = await action()
    // 门禁核对完成与页面接收结果之间，也可能发生断网或新入口。
    if (["choose", "task-choice", "phone", "empty", "ready"].includes(result.stage) && !parentSession.consented) return
    if (result.students?.some(child => !parentSession.canChoose(child.id))) return
    if (result.stage === "ready" && !parentSession.studentId) return
    if (result.stage === "consent" && !parentSession.token) return
    showGateStage(result.stage, result.students)
    if (result.stage === "consent" || result.stage === "ready") {
      await gate.navigate(result, options => uni.reLaunch(options))
    }
    if (result.stage === "check-binding") {
      loginError.value = { title: "暂未确认绑定结果", detail: "请先重新核对微信身份，确认绑定是否生效。" }
    }
    if (result.stage === "policy") {
      loginError.value = { title: "协议版本不符", detail: "请更新小程序后重新打开", terminal: true }
    }
  } catch (err) {
    // 已有会话失效由请求层跳转；首次登录换码失败留在当前页面。
    if (err?.code === "SESSION_CHANGED" || (err?.code === 40100 && parentSession.version !== version)) return
    if (err?.code === "INVALID_APP") verifiedSchool.value = null
    if (err?.code === "NAVIGATION_FAILED") {
      showGateStage("retry")
      loginError.value = { title: "页面打开失败", detail: "请重新核对后继续。" }
    } else if (err?.code === 40033) {
      showGateStage("entry")
    } else if (gate.canRetryBinding()) {
      showGateStage("retry-binding")
      loginError.value = { title: "暂未收到绑定结果", detail: "请再次确认刚才的绑定" }
    } else if (!parentSession.bound && ["phone", "retry-binding"].includes(stage.value)) {
      showGateStage("phone")
      const issue = toPhoneBindError(err)
      loginError.value = { title: "暂时无法绑定", detail: issue.kind === "error" ? "请稍后重试" : issue.message, terminal: issue.kind === "identity-conflict" }
    } else {
      showGateStage("retry")
      loginError.value = toLoginError(err)
    }
  } finally {
    loading.value = false
  }
}

function authorizePhone(event) {
  if (stage.value !== "phone" || loading.value) return
  const code = event?.detail?.code
  if (!code) {
    loginError.value = { title: "未获取微信手机号", detail: "请重新授权园所登记的手机号" }
    return
  }
  return runGate(() => gate.bind(code))
}

function pickStudent(id) {
  if (!children.value.some(child => child.id === id)) return
  return runGate(() => gate.choose(id))
}

function returnToSchool() {
  if (stage.value !== "entry" || loading.value) return
  parentSession.entry.clear()
  return runGate(gate.open)
}

function recheck() {
  if (["empty", "retry", "check-binding"].includes(stage.value)) return runGate(gate.open)
}

const buttonLabel = computed(() => {
  if (loading.value) return "正在唤起微信…"
  if (sharedConflict.value) return "重新核验微信身份"
  if (loginError.value) return "重新登录"
  return "微信一键登录"
})

function toggleAgreed() {
  if (loading.value) return
  agreed.value = !agreed.value
  if (agreed.value) consentError.value = ""
}

function showSharedConflict(conflict) {
  sharedConflict.value = true
  agreed.value = false
  loginError.value = toLoginError(conflict)
}

async function handleLogin() {
  if (!pageActive || loading.value || (loginError.value?.terminal && !sharedConflict.value)) return
  if (!gate && !sharedConflict.value) {
    const conflict = getIdentityConflict()
    if (conflict) showSharedConflict(conflict)
  }
  if (!agreed.value) {
    consentError.value = "请先阅读并同意《隐私政策》《未成年人个人信息保护规则》与《用户协议》"
    return
  }

  consentError.value = ""
  if (gate) return runGate(gate.open)
  // 身份冲突提示保留到服务器接受重新核验。
  if (!sharedConflict.value) loginError.value = null
  loading.value = true
  const rechecking = sharedConflict.value
  try {
    const result = rechecking ? await recheckSharedIdentity(isPageActive) : { data: await silentLogin() }
    const mayNavigate = () => pageActive && (!rechecking || getSessionVersion() === result.version)
    if (!mayNavigate()) return
    sharedConflict.value = false
    loginError.value = null
    const next = nextAfterLogin(result.data)
    // 已登录但未同意当前政策：先完成同意，不进入业务页。
    if (next === "consent") {
      uni.reLaunch({ url: "/pages/auth/consent" })
      return
    }
    // 待绑定账号不能回跳深链：先走首页手机号门禁，避免直接撞 40302。
    if (next === "bind-phone") {
      takePendingRoute()
      uni.showToast({ title: "登录成功", icon: "success" })
      setTimeout(() => {
        if (mayNavigate()) uni.reLaunch({ url: "/pages/index/index" })
      }, 800)
      return
    }
    uni.showToast({ title: "登录成功", icon: "success" })
    setTimeout(() => {
      // 从深链/401 过来时优先回到原页面；没有保留路径才回首页。
      if (mayNavigate() && !resumePendingRoute()) uni.reLaunch({ url: "/pages/index/index" })
    }, 800)
  } catch (err) {
    if (!pageActive || err?.code === "SESSION_CHANGED") return
    // 失败原因放在卡片内，便于读完后重试。
    const conflict = getIdentityConflict()
    if (conflict) showSharedConflict(conflict)
    else loginError.value = toLoginError(err)
  } finally {
    if (pageActive) loading.value = false
  }
}

function openPolicy(type) {
  uni.navigateTo({ url: `/pages/auth/policy?type=${type}` })
}

onLoad(async () => {
  const conflict = getIdentityConflict()
  if (conflict) {
    if (gate) loginError.value = toLoginError(conflict)
    else showSharedConflict(conflict)
    return
  }
  if (gate) {
    const automatic = parentSession.takeAutomaticLogin()
    if (automatic || parentSession.token) await runGate(gate.open)
    return
  }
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
onUnload(() => {
  pageActive = false
  stopGateView?.()
  gate?.dispose()
})
</script>

<template>
  <DnaPage :padded="false" :safe-bottom="false" bottom-space="0rpx" max-width="430px">
    <view class="login-page">
      <view class="brand">
        <image class="brand-logo" :src="verifiedSchool ? verifiedSchool.logo : '/static/icons/dna/logo-dna.svg'" mode="aspectFit" :style="verifiedSchool ? { borderColor: verifiedSchool.color } : {}" />
        <text class="brand-overline">{{ verifiedSchool ? verifiedSchool.name + " · 家长端" : "养成星球 · NURTURE PLANET" }}</text>
        <text class="brand-title">孩子的每一天</text>
        <text class="brand-title">都值得被看见</text>
        <text v-if="gate && parentSession.albumReadOnly" class="brand-lead">当前仅可查看本园班级相册。</text>
        <text v-else class="brand-lead">家园沟通、成长记录与接送，都在这一个地方。</text>
      </view>

      <view class="login-actions">
        <!-- 失败态：卡片内常驻错误条，文案按 toLoginError 的分支切换 -->
        <view v-if="loginError" class="error-strip" role="alert">
          <view class="error-copy">
            <text class="error-title">{{ loginError.title }}</text>
            <text class="error-desc">{{ loginError.detail }}</text>
          </view>
        </view>

        <view v-if="loginError && loginError.terminal && !sharedConflict" />
        <view v-else-if="gate && loading" class="gate-note" role="status">正在核对本园信息…</view>
        <view v-else-if="stage === 'phone'">
          <text class="gate-title">核对家长手机号</text>
          <text class="gate-note">请使用在本园登记的手机号，仅用于确认你的家长身份。</text>
          <button class="phone-button" open-type="getPhoneNumber" :disabled="loading" @getphonenumber="authorizePhone">授权微信手机号</button>
        </view>
        <view v-else-if="stage === 'choose' || stage === 'task-choice'">
          <text class="gate-title">{{ stage === "task-choice" ? "重新选择孩子" : "选择孩子" }}</text>
          <text v-if="stage === 'task-choice'" class="gate-note">当前孩子暂时无法查看。可选择本园其他孩子，或返回任务列表。</text>
          <text v-else-if="parentSession.albumReadOnly" class="gate-note">选择孩子后，可在班级相册切换。</text>
          <text v-else class="gate-note">选择后，可在首页或「我的」切换。</text>
        </view>
        <view v-else-if="stage === 'entry'">
          <text class="gate-title">无法确认这个入口</text>
          <text class="gate-note">请核对园所提供的二维码，或直接返回本园。</text>
          <DnaButton size="lg" pill @click="returnToSchool">返回本园入口</DnaButton>
        </view>
        <view v-else-if="stage === 'empty'">
          <text class="gate-title">还没有关联的孩子</text>
          <text class="gate-note">请联系园所管理员核实孩子与家长的关系。</text>
          <DnaButton size="lg" pill @click="recheck">重新查看</DnaButton>
        </view>
        <DnaButton v-else-if="stage === 'retry-binding'" size="lg" pill @click="runGate(gate.retryBinding, 'retry-binding')">确认绑定结果</DnaButton>
        <DnaButton v-else-if="stage === 'retry' || stage === 'check-binding'" size="lg" pill @click="recheck">重新核对</DnaButton>
        <template v-else-if="stage === 'login'">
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
        </template>
        <button v-for="child in visibleChildren" :key="child.id" class="child-choice" :disabled="loading" @click="pickStudent(child.id)">
          <text>{{ child.name || "孩子" }}</text>
          <text class="child-class">{{ child.album_read_only ? "班级相册只读" : child.class_name }}</text>
        </button>
        <DnaButton v-if="selecting && stage === 'task-choice'" type="ghost" size="md" :disabled="loading" @click="runGate(gate.returnToTasks, 'task-choice')">
          返回任务列表
        </DnaButton>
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
  overflow-wrap: anywhere;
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

.gate-title {
  display: block;
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-lg;
  color: $color-identity-dna-pine;
}

.gate-note {
  display: block;
  margin: $spacing-sm 0 $spacing-lg;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-base;
  line-height: 1.6;
}

.phone-button,
.child-choice {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 104rpx;
  margin-top: $spacing-sm;
  padding: $spacing-md $spacing-lg;
  border-radius: $border-radius-full;
  color: $color-identity-dna-bone;
  background: $color-identity-dna-pine;
  font-size: $typography-font-size-md;
  line-height: 1.5;
}

.child-choice {
  justify-content: space-between;
  gap: $spacing-md;
  border-radius: $border-radius-lg;
  background: $color-identity-dna-card;
  color: $color-identity-dna-pine;
  overflow-wrap: anywhere;
}

.child-class {
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-sm;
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
