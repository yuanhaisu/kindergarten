<script setup>
/**
 * 设置（家长端子页）
 *
 * 7 个可见开关（6 通知 + 手机号可见性）真实读写 GET/PUT /parent/settings；切换采用乐观更新，
 * 行内「同步中…」期间禁点，PUT 失败回滚并 toast。退出登录只在本页：先调
 * POST /auth/logout，再清本地并 reLaunch 登录页，失败也清本地并提示。
 *
 * 逐孩授权与旧的全园设置独立。保存后以服务端重新加载的状态为准。
 */
import { computed, ref } from "vue"
import { onLoad } from "@dcloudio/uni-app"
import { ensureLogin } from "@/utils/login"
import { clearAuth } from "@/utils/auth"
import { parentSession } from "@/utils/dedicatedSession.mjs"
import { fetchSettings, normalizeSettings, updateSettings } from "@/api/parent-settings"
import { logout } from "@/api/parent-user"
import DnaPage from "@/dna/DnaPage.vue"

// remixicon 字形（App.vue 已全局注册字体）；小程序 WXML 不允许内联 SVG。
const ICON = {
  alert: "" // error-warning-line
}

// 原生 switch 的 color 只能传色值，不认 CSS 变量；对应 $color-identity-dna-pine。
const SWITCH_COLOR = "#173220"

const NOTIFICATION_ROWS = [
  { key: "notice_push", label: "园所通知" },
  { key: "leave_push", label: "请假通知" },
  { key: "pickup_push", label: "接送通知" },
  { key: "growth_push", label: "成长记录" },
  { key: "task_push", label: "任务提醒" },
  { key: "announcement_push", label: "公告通知" }
]

const PRIVACY_ROWS = [
  { key: "show_phone_to_teacher", label: "向老师展示手机号" }
]

// 归一化由 parent-settings.js 的 SETTINGS_DEFAULTS 统一负责：缺键按契约默认值
// 回落（班内共享默认关闭），旧键 allow_growth_share 不再读取。
const settings = ref(normalizeSettings(null))
const shareChildren = ref([])
const choosing = ref(false)
const syncing = ref({})
const loading = ref(true)
const retrying = ref(false)
const loggingOut = ref(false)
const hasLoaded = ref(false)
const loadError = ref("")

const isFirstLoading = computed(
  () => loading.value && !hasLoaded.value && !retrying.value
)
const isSyncing = key => Boolean(syncing.value[key])

async function loadData() {
  loading.value = true
  try {
    await ensureLogin()
    const res = await fetchSettings()
    settings.value = normalizeSettings(res?.data)
    const children = Array.isArray(res?.data?.class_share) ? res.data.class_share : []
    shareChildren.value = parentSession ? children.filter(child => child.student_id === parentSession.studentId) : children
    loadError.value = ""
    hasLoaded.value = true
  } catch (err) {
    // 失败不静默：整页错误态 + 重试；退出卡仍渲染，用户不会被困在本页。
    // 清错误文案放在成功分支：重试期间错误卡与「重试中…」保持可见，不闪默认值。
    console.warn("[settings] load failed:", err?.message || err)
    loadError.value = "网络不太稳定，请稍后再试"
  } finally {
    loading.value = false
  }
}

async function chooseShare(child) {
  if (choosing.value || loading.value || !child.revision) return
  choosing.value = true
  const allowed = !child.allowed
  try {
    const confirmed = await new Promise(resolve => uni.showModal({
      title: allowed ? "同意班内共享？" : "撤回班内共享？",
      content: allowed
        ? `所有绑定监护人同意后，本班其他家庭可看到老师此后发布且逐张确认有${child.name}的照片。可随时撤回，不影响通知和请假。`
        : `撤回后，其他家庭无法再从相册获取${child.name}的照片。已保存的副本无法收回。`,
      confirmText: allowed ? "同意共享" : "确认撤回",
      cancelText: "取消",
      success: res => resolve(res.confirm),
      fail: () => resolve(false)
    }))
    if (!confirmed) return
    await updateSettings({ class_share: { student_id: child.student_id, allowed, revision: child.revision } })
    await loadData()
    if (!loadError.value) uni.showToast({ title: allowed ? "已记录你的同意" : "已撤回", icon: "none" })
  } catch {
    await loadData()
    uni.showToast({ title: "请核对最新状态后重试", icon: "none" })
  } finally {
    choosing.value = false
  }
}

async function handleRetry() {
  if (retrying.value || loading.value) return
  retrying.value = true
  await loadData()
  retrying.value = false
  if (loadError.value) {
    uni.showToast({ title: "仍无法加载，请稍后再试", icon: "none" })
  } else {
    uni.showToast({ title: "设置已刷新", icon: "none" })
  }
}

function markSyncing(key, value) {
  const next = { ...syncing.value }
  if (value) next[key] = true
  else delete next[key]
  syncing.value = next
}

// 只提交本次改动的键（契约支持部分更新）：同一分组里其他键的并发切换
// 不会因为整组回传而互相覆盖。
async function applySwitch(group, key, nextValue) {
  if (isSyncing(key)) return
  const previous = Boolean(settings.value[group][key])
  if (nextValue === previous) return

  settings.value = {
    ...settings.value,
    [group]: { ...settings.value[group], [key]: nextValue }
  }
  markSyncing(key, true)
  try {
    await updateSettings({ [group]: { [key]: nextValue } })
    uni.showToast({ title: "已更新", icon: "none" })
  } catch (err) {
    settings.value = {
      ...settings.value,
      [group]: { ...settings.value[group], [key]: previous }
    }
    uni.showToast({ title: err?.message || "更新失败", icon: "none" })
  } finally {
    markSyncing(key, false)
  }
}

function toggleRow(group, key) {
  applySwitch(group, key, !settings.value[group][key])
}

function onSwitchChange(group, key, event) {
  applySwitch(group, key, Boolean(event?.detail?.value))
}

function confirmLogout() {
  return new Promise(resolve => {
    uni.showModal({
      title: "退出登录",
      content: "退出后需重新微信授权登录。",
      success: res => resolve(Boolean(res.confirm)),
      fail: () => resolve(false)
    })
  })
}

async function handleLogout() {
  if (loggingOut.value) return
  const version = parentSession?.version
  if (!(await confirmLogout()) || version !== parentSession?.version) return

  loggingOut.value = true
  let synced = true
  try {
    await logout()
  } catch (err) {
    // token 可能已过期：服务端确认失败不阻止本地退出。
    synced = false
    console.warn("[settings] logout failed:", err?.message || err)
  }
  if (version !== parentSession?.version) {
    loggingOut.value = false
    return
  }
  clearAuth()
  const signedOutVersion = parentSession?.version
  function notifyIfUnsynced() {
    if (synced) return
    // 延后提示，避免导航吞掉 toast。新会话已经开始时不再打扰。
    setTimeout(() => {
      if (signedOutVersion !== parentSession?.version) return
      uni.showToast({ title: "已清除本地登录，请重新登录", icon: "none" })
    }, 400)
  }
  if (parentSession) {
    parentSession.redirectToAuth(uni)
    notifyIfUnsynced()
  } else {
    uni.reLaunch({ url: "/pages/auth/login", complete: notifyIfUnsynced })
  }
}

const disclosure = ref("")
const updateStatus = ref("")
let checkStarted = false
let updateTimer

function toggleDisclosure(name) {
  disclosure.value = disclosure.value === name ? "" : name
}

function checkUpdate() {
  disclosure.value = "update"
  if (checkStarted) return
  const unavailable = "暂时无法获取版本信息，请重新进入小程序后再试。"
  try {
    const manager = uni.getUpdateManager?.()
    if (!manager?.onCheckForUpdate) {
      updateStatus.value = unavailable
      return
    }
    checkStarted = true
    updateStatus.value = "正在等待微信返回检查结果…"
    updateTimer = setTimeout(() => { updateStatus.value = unavailable }, 8000)
    manager.onCheckForUpdate((result) => {
      clearTimeout(updateTimer)
      updateStatus.value = result?.hasUpdate === true
        ? "有新版本，请按微信提示完成更新。"
        : result?.hasUpdate === false ? "已是最新版本" : unavailable
    })
  } catch {
    clearTimeout(updateTimer)
    checkStarted = false
    updateStatus.value = unavailable
  }
}

onLoad(loadData)
</script>

<template>
  <DnaPage bottom-space="48rpx" max-width="430px">
    <view class="settings-page">
      <!-- 加载：组标题条 + 三行骨架，退出卡不渲染（与源码 loading 分支一致） -->
      <view v-if="isFirstLoading" class="loading-state">
        <view class="sk sk-heading" />
        <view class="settings-card">
          <view v-for="i in 3" :key="i" class="skeleton-row">
            <view
              class="sk skeleton-bar"
              :class="i === 2 ? 'is-short' : i === 3 ? 'is-wide' : 'is-medium'"
            />
            <view class="sk skeleton-switch" />
          </view>
        </view>
      </view>

      <!-- 失败：重试；退出卡仍在下方 -->
      <view v-else-if="loadError" class="error-state">
        <view class="error-icon">
          <text class="error-glyph">{{ ICON.alert }}</text>
        </view>
        <text class="error-title">设置加载失败</text>
        <text class="error-desc">{{ loadError }}</text>
        <button class="retry-btn" :disabled="retrying" @click="handleRetry">
          {{ retrying ? "重试中…" : "重试" }}
        </button>
      </view>

      <!-- 正常 -->
      <template v-else>
        <view class="settings-group">
          <text class="group-title">消息通知</text>
          <view class="settings-card">
            <view
              v-for="row in NOTIFICATION_ROWS"
              :key="row.key"
              class="switch-row"
              hover-class="switch-row--active"
              @click="toggleRow('notification', row.key)"
            >
              <view class="row-copy">
                <text class="row-label" :class="{ 'is-muted': isSyncing(row.key) }">
                  {{ row.label }}
                </text>
              </view>
              <!-- 开关自己处理 tap：阻止冒泡到整行，避免一次点击翻转两次 -->
              <view class="row-tail" @click.stop>
                <text v-if="isSyncing(row.key)" class="row-sync">同步中…</text>
                <switch
                  class="row-switch"
                  :checked="settings.notification[row.key]"
                  :color="SWITCH_COLOR"
                  :disabled="isSyncing(row.key)"
                  @change="onSwitchChange('notification', row.key, $event)"
                />
              </view>
            </view>
          </view>
          <text class="group-note">各类提醒可单独设置。关闭后仍可在消息列表查看该类消息。</text>
        </view>

        <view class="settings-group">
          <text class="group-title">隐私</text>
          <view class="settings-card">
            <view
              v-for="row in PRIVACY_ROWS"
              :key="row.key"
              class="switch-row"
              hover-class="switch-row--active"
              @click="toggleRow('privacy', row.key)"
            >
              <view class="row-copy">
                <text class="row-label" :class="{ 'is-muted': isSyncing(row.key) }">
                  {{ row.label }}
                </text>
                <text v-if="row.desc" class="row-desc">{{ row.desc }}</text>
              </view>
              <view class="row-tail" @click.stop>
                <text v-if="isSyncing(row.key)" class="row-sync">同步中…</text>
                <switch
                  class="row-switch"
                  :checked="settings.privacy[row.key]"
                  :color="SWITCH_COLOR"
                  :disabled="isSyncing(row.key)"
                  @change="onSwitchChange('privacy', row.key, $event)"
                />
              </view>
            </view>
            <view class="switch-row">
              <view class="row-copy">
                <text class="row-label">班内共享</text>
                <text class="row-desc">默认关闭。所有绑定监护人同意后，仅共享老师此后发布并逐张确认的照片。可随时撤回，不影响通知和请假。</text>
                <text v-if="!shareChildren.length" class="row-desc">暂无可设置的孩子</text>
              </view>
            </view>
            <view v-for="child in shareChildren" :key="child.student_id" class="switch-row">
              <view class="row-copy">
                <text class="row-label">{{ child.name }}</text>
                <text class="row-desc">{{ !child.allowed ? '未授权' : child.effective ? '已开启共享' : '你已同意，等待其他监护人' }}</text>
              </view>
              <button class="share-choice" :disabled="choosing || loading" @click="chooseShare(child)">
                {{ child.allowed ? '撤回授权' : '同意共享' }}
              </button>
            </view>
          </view>
          <text class="group-note">手机号开关仅影响老师能否查看你的手机号。</text>
        </view>
      </template>

      <view v-if="!isFirstLoading && !loadError" class="settings-group">
        <text class="group-title">其他设置</text>
        <view class="settings-card">
          <button class="option-row quiet-option" :aria-expanded="disclosure === 'quiet'" @click="toggleDisclosure('quiet')">
            <text>免打扰时段</text><text class="row-status">暂不可用</text>
          </button>
          <text v-if="disclosure === 'quiet'" class="option-help">暂不支持按时段免打扰。可在上方按消息类型关闭提醒。</text>
          <button class="option-row delete-option" :aria-expanded="disclosure === 'delete'" @click="toggleDisclosure('delete')">
            <text>注销账号</text><text class="row-status">暂不可用</text>
          </button>
          <text v-if="disclosure === 'delete'" class="option-help">暂不支持在此注销账号。退出登录会保留账号及数据。</text>
          <button class="option-row update-option" :aria-expanded="disclosure === 'update'" @click="checkUpdate">
            <text>检查更新</text><text class="row-status">小程序版本</text>
          </button>
          <text v-if="disclosure === 'update'" class="option-help" aria-live="polite">{{ updateStatus }}</text>
        </view>
      </view>

      <!-- 退出登录：加载态不渲染（危险按钮不该悬在骨架后面），错误态保留 -->
      <view v-if="!isFirstLoading" class="logout-wrap">
        <button class="logout-button" :disabled="loggingOut" @click="handleLogout">
          {{ loggingOut ? "退出中…" : "退出登录" }}
        </button>
      </view>
    </view>
  </DnaPage>
</template>

<style scoped lang="scss">
// ============================================================
// 设置 · 安静的开关板
// 深绿表示已开启；退出登录单独一张卡，红色文字不抢主视觉。
// ============================================================

.settings-page {
  display: flex;
  flex-direction: column;
}

.settings-group + .settings-group {
  // 设计稿 24px，超出 spacing token 上限（xl=32rpx）；仅用于两个分组之间。
  margin-top: 48rpx;
}

.group-title {
  display: block;
  margin-bottom: $spacing-md;
  color: $color-identity-dna-pine;
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-h1;
  font-weight: $typography-font-weight-normal;
  line-height: 1.4;
}

.settings-card {
  overflow: hidden;
  border: 1rpx solid $color-identity-dna-hair;
  border-radius: $border-radius-dna-card;
  background: $color-identity-dna-card;
}

.group-note {
  display: block;
  padding: 0 $spacing-xl;
  margin-top: $spacing-md;
  color: $color-identity-dna-ink-bone;
  // 说明性正文不低于 13px（设计审查 P2-3）
  font-size: $typography-font-size-base;
  line-height: 1.6;
}

// ---- 开关行 --------------------------------------------------

.switch-row {
  position: relative;
  display: flex;
  align-items: center;
  gap: $spacing-lg;
  min-height: $component-input-height;
  padding: $spacing-sm $spacing-xl;
}

.row-copy {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: $spacing-xs;
  min-width: 0;
}

.row-label {
  min-width: 0;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-md;
  line-height: 1.5;
  overflow-wrap: anywhere;
}

// 说明性正文不低于 13px（设计审查 P2-3）
.row-desc {
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-base;
  line-height: 1.6;
}

.row-label.is-muted {
  color: $color-identity-dna-ink-bone;
}

.row-tail {
  display: flex;
  align-items: center;
  flex: none;
  gap: $spacing-md;
}

.row-sync,
.row-status {
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-sm;
  font-weight: $typography-font-weight-medium;
  line-height: 1.35;
}

.row-switch {
  flex: none;
}

.switch-row + .switch-row::before {
  content: "";
  position: absolute;
  top: 0;
  right: $spacing-xl;
  left: $spacing-xl;
  height: 1rpx;
  background: $color-identity-dna-hair-soft;
}

.switch-row--active {
  background: $color-identity-dna-sage-pale;
}

// ---- 退出登录卡 ----------------------------------------------

.logout-wrap {
  margin-top: 48rpx;
}

.logout-button {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  min-height: 112rpx;
  padding: $spacing-md $spacing-xl;
  border-radius: $component-card-radius;
  background: $color-identity-dna-card;
  color: $color-identity-dna-danger;
  font-size: $typography-font-size-lg;
  font-weight: $typography-font-weight-medium;
  line-height: 1.35;
  text-align: center;
}

.logout-button[disabled] {
  opacity: 0.6;
}

// ---- 错误态 --------------------------------------------------

.error-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 120rpx $spacing-xl $spacing-xl;
  text-align: center;
}

.error-icon {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 128rpx;
  height: 128rpx;
  margin-bottom: $spacing-xl;
  border-radius: $border-radius-full;
  background: $color-semantic-danger-bg;
}

.error-glyph {
  color: $color-identity-dna-danger;
  font-family: remixicon;
  font-size: 48rpx;
  line-height: 1;
}

.error-title {
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-2xl;
  font-weight: $typography-font-weight-semibold;
  line-height: 1.35;
}

.error-desc {
  max-width: 500rpx;
  margin-top: $spacing-sm;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-base;
  line-height: 1.6;
}

.retry-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  min-width: 264rpx;
  min-height: $component-input-height;
  margin-top: 40rpx;
  padding: 0 $spacing-xl;
  border-radius: $border-radius-full;
  background: $color-identity-dna-pine;
  color: $color-identity-dna-bone;
  font-size: $typography-font-size-md;
  font-weight: $typography-font-weight-semibold;
  line-height: 1.3;
}

.retry-btn[disabled] {
  opacity: 0.68;
  box-shadow: none;
}

// ---- 骨架 ----------------------------------------------------

.sk {
  display: block;
  font-size: $typography-font-size-md;
  background: $color-identity-dna-hair-soft;
  border-radius: $border-radius-full;
  animation: settings-pulse 1.6s $animation-easing-default infinite;
}

.sk-heading {
  width: 128rpx;
  height: 24rpx;
  margin: 0 0 $spacing-md $spacing-xl;
}

.skeleton-row {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: $spacing-xl;
  min-height: 112rpx;
  padding: 0 $spacing-xl;
}

.skeleton-row + .skeleton-row::before {
  content: "";
  position: absolute;
  top: 0;
  right: $spacing-xl;
  left: $spacing-xl;
  height: 1rpx;
  background: $color-identity-dna-hair-soft;
}

.skeleton-bar {
  height: 24rpx;
}

.skeleton-bar.is-short {
  width: 136rpx;
}

.skeleton-bar.is-medium {
  width: 176rpx;
}

.skeleton-bar.is-wide {
  width: 208rpx;
}

.skeleton-switch {
  flex: none;
  width: 96rpx;
  height: 60rpx;
}

@keyframes settings-pulse {
  0%,
  100% {
    opacity: 0.44;
  }
  50% {
    opacity: 0.92;
  }
}

@media (prefers-reduced-motion: reduce) {
  .sk {
    animation: none;
    opacity: 0.7;
  }
}
.share-choice {
  flex-shrink: 0;
  margin: 0;
  padding: 0 $spacing-md;
  min-height: 88rpx;
  line-height: 88rpx;
  color: $color-identity-dna-pine;
  background: transparent;
  font-size: $typography-font-size-md;
  font-weight: $typography-font-weight-medium;
}

.option-row {
  display: flex;
  border-radius: $border-radius-sm;
  align-items: center;
  justify-content: space-between;
  min-height: 96rpx;
  padding: $spacing-md $spacing-xl;
  background: transparent;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-md;
  line-height: 1.5;
}
.option-row::after { border: 0; }
.option-help {
  display: block;
  padding: 0 $spacing-xl $spacing-md;
  font-size: $typography-font-size-base;
  color: $color-identity-dna-ink-bone;
  line-height: 1.6;
}
</style>
