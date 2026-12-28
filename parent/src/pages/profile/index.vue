<script setup>
/**
 * 我的 · 家长端 DNA v1
 *
 * 账号资料来自 /common/user/profile，请求失败时保留登录缓存兜底；孩子来自
 * overview 的当前孩子与绑定列表。累计统计没有契约字段，整块不渲染。
 */
import { computed, ref } from "vue"
import { onHide, onShow, onUnload } from "@dcloudio/uni-app"
import { clearAuth, getSessionVersion, getToken, getUser, setUser } from "@/utils/auth"
import { entitlementExpiresAt, expiryHintText, hasModule, loadEntitlements } from "@/utils/entitlements"
import { ensureLogin } from "@/utils/login"
import { fetchCurrentUser } from "@/api/auth"
import { logout } from "@/api/parent-user"
import { fetchParentHomeOverview, switchStudent } from "@/api/parent-home"
import {
  getCurrentStudentId,
  getSelectionRevision,
  homeReselectionRequired,
  setCurrentStudentId,
  setHomeReselectionRequired,
  syncCurrentStudentFromOverview
} from "@/utils/currentStudent"
import { relationLabel } from "@/utils/relation"
import { syncTabBar } from "@/utils/tabbar"
import DnaPage from "@/dna/DnaPage.vue"
import DnaCard from "@/dna/DnaCard.vue"
import DnaButton from "@/dna/DnaButton.vue"
import DnaStateBlock from "@/dna/DnaStateBlock.vue"

const APP_VERSION = "v1.0.0"

// B v1 只保留服务与设置；premium 入口不重新出现，过滤逻辑仍供后续授权项复用。
const menuGroups = [
  {
    key: "services",
    title: "我的服务",
    items: [
      {
        key: "student",
        title: "幼儿信息",
        description: "档案、健康与紧急联系人",
        icon: "/static/icons/dna/pine/icon-profile.svg",
        path: "/pages/student/index",
        needsStudent: true
      },
      {
        key: "class",
        title: "班级信息",
        descriptionKey: "class",
        icon: "/static/icons/dna/pine/icon-home.svg",
        path: "/pages/class/index"
      }
    ]
  },
  {
    key: "school",
    title: "园所与消息",
    items: [
      { key: "kindergartens", title: "我的园所", descriptionKey: "kindergarten", path: "/pages/kindergartens/index" },
      { key: "messages", title: "消息", description: "通知、请假与系统消息", path: "/pages/messages/index" }
    ]
  },
  {
    key: "settings",
    title: "设置",
    items: [
      { key: "notifications", title: "消息通知", path: "/pages/settings/index" },
      {
        key: "privacy",
        title: "隐私与协议",
        description: "用户协议、隐私政策、儿童信息授权",
        path: "/pages/settings/index"
      },
      { key: "about", title: "关于养成星球", action: "about" }
    ]
  }
]

const entVersion = ref(0)
const visibleMenuGroups = computed(() => {
  entVersion.value
  return menuGroups
    .map(group => ({
      ...group,
      items: group.items
        .filter(item => !item.module || hasModule(item.module))
        .map(item => ({
          ...item,
          description: item.descriptionKey === "class"
            ? currentStudent.value?.class_name || "孩子所在的班级"
            : item.descriptionKey === "kindergarten"
              ? displaySchool.value
              : item.description || ""
        }))
    }))
    .filter(group => group.items.length > 0)
})

const expiryHint = computed(() => {
  entVersion.value
  return expiryHintText(entitlementExpiresAt())
})

const user = ref(getUser())
const overview = ref({ current_student: null, students: [] })
const loading = ref(true)
const retrying = ref(false)
const hasLoaded = ref(false)
const loadError = ref("")
const childError = ref("")
const childSheetOpen = ref(false)
const aboutSheetOpen = ref(false)
const switching = ref(false)
const loggingOut = ref(false)

let loadSeq = 0
let displayedScope = ""

const isFirstLoading = computed(
  () => loading.value && !hasLoaded.value && !user.value && !retrying.value
)
const showError = computed(() => Boolean(loadError.value) && !user.value)
const showEmpty = computed(() => hasLoaded.value && !showError.value && !user.value)
const students = computed(() => Array.isArray(overview.value.students) ? overview.value.students : [])
const currentStudent = computed(() => overview.value.current_student || null)

function firstChar(value, fallback) {
  const chars = Array.from(String(value || "").trim())
  return chars[0] || fallback
}

const displayName = computed(() => String(user.value?.nickname || "").trim() || "家长")
const displayPhone = computed(() => String(user.value?.phone || "").trim() || "微信用户")
const parentRole = computed(() => {
  const roles = Array.isArray(user.value?.roles) ? user.value.roles : []
  return roles.find(role => role.role === "parent") || roles[0] || null
})
const displaySchool = computed(
  () => String(parentRole.value?.kindergarten_name || "").trim() || "未绑定园所"
)
const selectedStudent = computed(() =>
  students.value.find(student => Number(student.id) === Number(currentStudent.value?.id)) || currentStudent.value
)
const displayRelation = computed(() =>
  selectedStudent.value?.relation_label || relationLabel(selectedStudent.value?.relation, "家长")
)
const accountMeta = computed(() => `${displayPhone.value} · ${displayRelation.value}`)
const avatarInitial = computed(() => firstChar(user.value?.nickname, "家"))
const childInitial = computed(() => firstChar(currentStudent.value?.name, "孩"))
const childMeta = computed(() =>
  [currentStudent.value?.class_name, displaySchool.value].filter(Boolean).join(" · ")
)

function profileScope() {
  return [getSessionVersion(), getSelectionRevision(), getCurrentStudentId(), homeReselectionRequired()].join("/")
}

function clearProfile() {
  displayedScope = ""
  user.value = null
  overview.value = { current_student: null, students: [] }
  childSheetOpen.value = false
  childError.value = ""
  loadError.value = ""
  hasLoaded.value = false
}

function isCurrentProfile(seq, scope) {
  if (seq !== loadSeq) return false
  if (scope === profileScope()) return true
  clearProfile()
  user.value = getUser()
  childError.value = "孩子信息加载失败"
  if (!user.value) loadError.value = "账号已变化，请重试"
  return false
}

function requestReselection() {
  leaveProfile()
  if (!homeReselectionRequired()) setHomeReselectionRequired(true)
  uni.reLaunch({ url: "/pages/index/index" })
}

function redirectedByHttp(error) {
  return error?.code === "STUDENT_SELECTION_REQUIRED" || error?.code === 40301 ||
    error?.code === 40100 || error?.statusCode === 401
}

function deferProfileFailure(failure) {
  if (redirectedByHttp(failure) || failure?.code === "SESSION_CHANGED") throw failure
  return { failure }
}

class StudentMismatch extends Error {}

async function readProfileOverview(requestedId, targetId) {
  const result = await fetchParentHomeOverview(requestedId, { silent: true }).catch(deferProfileFailure)
  if (result.failure) {
    if (result.failure.code === 40300 && !requestedId) return { data: { current_student: null, students: [] } }
    if (targetId || result.failure.code === 40300) throw result.failure
  } else if (requestedId && result.data?.current_student?.id !== requestedId) {
    throw new StudentMismatch("概览与选择不一致")
  }
  return result
}

async function loadProfile({ targetId, retry = false } = {}) {
  if (homeReselectionRequired()) return requestReselection()
  const seq = ++loadSeq
  let requestedId
  let scope = profileScope()
  if (displayedScope && displayedScope !== scope) clearProfile()
  user.value = getUser()
  loading.value = true
  switching.value = Boolean(targetId)
  retrying.value = retry
  try {
    const login = await ensureLogin()
    if (seq !== loadSeq) return
    // 只有此次静默登录建立的当前会话可以继续，旧抽屉的选择不能跨会话。
    if (!targetId && login?.token && login.token === getToken()) {
      clearProfile()
      scope = profileScope()
      user.value = getUser()
      if (homeReselectionRequired()) return requestReselection()
    } else if (!isCurrentProfile(seq, scope)) return
    await loadEntitlements()
    if (!isCurrentProfile(seq, scope)) return
    entVersion.value += 1
    requestedId = targetId || getCurrentStudentId() || undefined
    if (targetId) {
      // 切换接口只核验归属，等指定孩子的概览也确认后再一起提交。
      const confirmed = await switchStudent(targetId, { silent: true })
      if (!isCurrentProfile(seq, scope)) return
      if (confirmed?.data?.current_student?.id !== targetId) throw new Error("未能确认选择")
    }
    // 普通网络故障允许账号与孩子各自兜底。明确拒绝要立即撤下资料。
    const [profileResult, overviewResult] = await Promise.all([
      fetchCurrentUser().catch(deferProfileFailure),
      readProfileOverview(requestedId, targetId)
    ])
    if (!isCurrentProfile(seq, scope)) return

    if (!profileResult.failure) {
      const profile = profileResult.data?.id ? profileResult.data : null
      user.value = profile
      setUser(profile)
      loadError.value = ""
    } else {
      console.warn("[profile] load failed:", profileResult.failure?.message || profileResult.failure)
      if (!user.value) loadError.value = "网络开小差了，请稍后重试"
    }

    if (!overviewResult.failure) {
      if (targetId) setCurrentStudentId(targetId)
      else syncCurrentStudentFromOverview(overviewResult.data)
      overview.value = overviewResult.data || { current_student: null, students: [] }
      displayedScope = profileScope()
      childError.value = ""
      if (targetId) uni.showToast({ title: `已切换到 ${currentStudent.value.name || "该孩子"}`, icon: "none" })
    } else {
      console.warn("[profile] child load failed:", overviewResult.failure?.message || overviewResult.failure)
      childError.value = "孩子信息加载失败"
    }
    hasLoaded.value = true
    if (retry) {
      const failed = showError.value || childError.value
      uni.showToast({ title: failed ? "仍无法加载，请稍后再试" : "已重新加载", icon: "none" })
    }
  } catch (err) {
    if (seq !== loadSeq) return
    if (redirectedByHttp(err)) {
      // 请求层已负责重选、隐私门禁和登录跳转，页面只撤下旧内容。
      leaveProfile()
      return
    }
    if (!isCurrentProfile(seq, scope)) return
    if (err?.code === "SESSION_CHANGED") return
    if (requestedId && (err?.code === 40300 || (!targetId && err instanceof StudentMismatch))) {
      return requestReselection()
    }
    if (targetId) {
      uni.showToast({ title: "切换孩子失败，请重试", icon: "none" })
      return
    }
    console.warn("[profile] load failed:", err?.message || err)
    hasLoaded.value = true
    if (!user.value) loadError.value = "网络开小差了，请稍后重试"
    if (retry) uni.showToast({ title: "仍无法加载，请稍后再试", icon: "none" })
  } finally {
    if (seq === loadSeq) {
      loading.value = false
      switching.value = false
      retrying.value = false
    }
  }
}

async function handleRetry() {
  if (retrying.value || loading.value) return
  await loadProfile({ retry: true })
}

function handleRelogin() {
  clearAuth()
  uni.reLaunch({ url: "/pages/auth/login" })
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
  const seq = loadSeq
  const session = getSessionVersion()
  if (loggingOut.value || !(await confirmLogout())) return
  if (seq !== loadSeq || session !== getSessionVersion() || loggingOut.value) return
  loggingOut.value = true
  let synced = true
  try {
    await logout()
  } catch (err) {
    // token 可能已过期：服务端确认失败不阻止本地退出。
    synced = false
    console.warn("[profile] logout failed:", err?.message || err)
  } finally {
    loggingOut.value = false
  }
  if (session !== getSessionVersion()) return
  clearAuth()
  const loggedOutSession = getSessionVersion()
  uni.reLaunch({
    url: "/pages/auth/login",
    complete() {
      if (!synced) {
        setTimeout(() => {
          if (loggedOutSession !== getSessionVersion()) return
          uni.showToast({ title: "已清除本地登录，请重新登录", icon: "none" })
        }, 400)
      }
    }
  })
}

const tabBarPaths = ["/pages/index/index", "/pages/growth/index", "/pages/pickup/index", "/pages/profile/index"]

function goPage(path) {
  if (tabBarPaths.includes(path)) uni.switchTab({ url: path })
  else uni.navigateTo({ url: path })
}

function goStudent() {
  if (switching.value || (displayedScope && !isCurrentProfile(loadSeq, displayedScope))) return
  const sid = currentStudent.value?.id
  if (!sid) {
    if (!loading.value) uni.showToast({ title: childError.value || "还没有绑定孩子", icon: "none" })
    return
  }
  goPage(`/pages/student/index?student_id=${sid}`)
}

function openChildSheet() {
  if (switching.value || !displayedScope || !isCurrentProfile(loadSeq, displayedScope)) return
  childSheetOpen.value = true
}

function closeChildSheet() {
  if (!switching.value) childSheetOpen.value = false
}

function goBindChild() {
  closeChildSheet()
  goPage("/pages/auth/bind")
}

function handleMenu(item) {
  if (item.action === "about") {
    aboutSheetOpen.value = true
    return
  }
  if (item.key === "student") {
    goStudent()
    return
  }
  if (item.path) goPage(item.path)
}

function openAbout() {
  aboutSheetOpen.value = true
}

function closeAbout() {
  aboutSheetOpen.value = false
}

function goPolicy(doc) {
  const type = ["privacy", "terms", "minor"].includes(doc) ? doc : "privacy"
  goPage(`/pages/auth/policy?doc=${type}`)
}

async function handleSwitchStudent(student) {
  if (switching.value || !Number.isSafeInteger(student?.id) || student.id <= 0) return
  if (!displayedScope || !isCurrentProfile(loadSeq, displayedScope)) return
  if (!students.value.some(item => item.id === student.id)) return
  childSheetOpen.value = false
  if (student.id !== currentStudent.value?.id) await loadProfile({ targetId: student.id })
}

onShow(() => {
  syncTabBar(3)
  loadProfile()
})

function leaveProfile() {
  loadSeq++
  clearProfile()
  loading.value = true
  retrying.value = false
  switching.value = false
}
onHide(leaveProfile)
onUnload(leaveProfile)
</script>

<template>
  <DnaPage bottom-space="176rpx" max-width="430px">
    <view class="profile-head">
      <text class="page-title">我的</text>
    </view>

    <DnaCard v-if="isFirstLoading" :padded="false" custom-class="account-card account-state">
      <DnaStateBlock state="loading" title="正在加载账号信息" />
    </DnaCard>
    <DnaCard v-else-if="showError" :padded="false" custom-class="account-card account-state">
      <DnaStateBlock
        state="error"
        title="账号信息加载失败"
        :description="loadError"
        :action-text="retrying ? '重试中…' : '重试'"
        @action="handleRetry"
      />
    </DnaCard>
    <DnaCard v-else-if="showEmpty" :padded="false" custom-class="account-card account-state">
      <DnaStateBlock
        state="empty"
        title="还没有读取到家长信息"
        description="重新登录后可查看账号与孩子信息"
        action-text="重新登录"
        @action="handleRelogin"
      />
    </DnaCard>

    <DnaCard v-else class="account-card">
      <view class="account-main">
        <view class="avatar avatar--account" aria-hidden="true">
          <text class="avatar-text">{{ avatarInitial }}</text>
        </view>
        <view class="account-copy">
          <text class="account-name">{{ displayName }}</text>
          <text class="account-meta">{{ accountMeta }}</text>
        </view>
      </view>
      <view class="child-row">
        <template v-if="currentStudent">
          <view class="avatar avatar--child" aria-hidden="true">
            <text class="child-avatar-text">{{ childInitial }}</text>
          </view>
          <view class="child-copy">
            <text class="child-name">{{ currentStudent.name || "孩子" }}</text>
            <text class="child-meta">{{ childMeta }}</text>
            <text v-if="childError" class="child-refresh-error">{{ childError }} · 显示上次孩子</text>
          </view>
          <button
            class="child-switch"
            aria-label="切换孩子"
            :aria-expanded="childSheetOpen"
            :disabled="switching"
            @click="openChildSheet"
          >{{ switching ? "切换中…" : "切换" }}</button>
        </template>
        <view v-else-if="childError" class="child-inline-error">
          <text>{{ childError }}</text>
          <text class="child-retry" @click="handleRetry">重试</text>
        </view>
        <view v-else-if="loading" class="child-skeleton">
          <view class="sk sk-child-avatar" />
          <view class="sk sk-child-line" />
        </view>
        <view v-else class="child-inline-error">
          <text>还没有绑定孩子</text>
          <text class="child-retry" @click="goBindChild">绑定孩子</text>
        </view>
      </view>
    </DnaCard>

    <view v-if="expiryHint" class="expiry-banner">
      <image class="expiry-icon" src="/static/icons/dna/muted/icon-error.svg" mode="aspectFit" />
      <text class="expiry-text">{{ expiryHint }}</text>
    </view>

    <view v-if="isFirstLoading" class="menu-skeleton">
      <view class="sk sk-menu-title" />
      <view v-for="i in 3" :key="i" class="sk sk-menu-row" />
    </view>
    <view v-else class="menu-groups">
      <view v-for="group in visibleMenuGroups" :key="group.key" class="menu-group">
        <text class="group-title">{{ group.title }}</text>
        <DnaCard :padded="false" custom-class="menu-card">
          <view
            v-for="item in group.items"
            :key="item.key"
            class="menu-row"
            :class="{ 'is-service': group.key === 'services', 'is-school': group.key === 'school' }"
            hover-class="menu-row--active"
            @click="handleMenu(item)"
          >
            <image v-if="item.icon" class="service-icon" :class="`is-${item.key}`" :src="item.icon" mode="aspectFit" />
            <view class="row-copy">
              <text class="row-title">{{ item.title }}</text>
              <text v-if="item.description" class="row-sub">{{ item.description }}</text>
            </view>
            <view class="chevron" aria-hidden="true" />
          </view>
        </DnaCard>
      </view>
    </view>

    <view class="profile-footer">
      <DnaButton type="ghost" size="md" class="logout-button" :disabled="loggingOut" @click="handleLogout">
        {{ loggingOut ? "退出中…" : "退出登录" }}
      </DnaButton>
      <view class="version-row">
        <text class="version-text">技术支持：养成星球</text>
      </view>
    </view>

    <view v-if="childSheetOpen" class="sheet-layer">
      <view class="sheet-scrim" @click="closeChildSheet" />
      <view class="sheet child-sheet" role="dialog" aria-modal="true" aria-label="选择孩子">
        <view class="sheet-handle" aria-hidden="true" />
        <view class="sheet-heading">
          <text class="sheet-title">选择孩子</text>
          <button class="sheet-close" aria-label="关闭" @click="closeChildSheet">×</button>
        </view>
        <view v-if="students.length === 0" class="sheet-empty">还没有绑定孩子</view>
        <button
          v-for="student in students"
          :key="student.id"
          class="child-option"
          :class="{ 'is-selected': Number(student.id) === Number(currentStudent?.id) }"
          :aria-pressed="Number(student.id) === Number(currentStudent?.id)"
          :disabled="switching"
          @click="handleSwitchStudent(student)"
        >
          <view class="avatar avatar--sheet" aria-hidden="true">{{ firstChar(student.name, "孩") }}</view>
          <view class="child-option-copy">
            <text class="child-option-name">{{ student.name || "孩子" }}</text>
            <text class="child-option-meta">{{ student.class_name || "未分班" }}</text>
          </view>
          <image v-if="Number(student.id) === Number(currentStudent?.id)" class="option-check" src="/static/icons/dna/pine/icon-check.svg" mode="aspectFit" />
        </button>
        <button class="child-add" @click="goBindChild">
          <view class="add-icon">+</view>
          <view class="child-option-copy">
            <text class="child-option-name">添加孩子</text>
            <text class="child-option-meta">用学号绑定另一个孩子</text>
          </view>
          <view class="chevron" aria-hidden="true" />
        </button>
        <text class="child-note">绑错孩子了？请联系老师线下处理。</text>
      </view>
    </view>

    <view v-if="aboutSheetOpen" class="sheet-layer">
      <view class="sheet-scrim" @click="closeAbout" />
      <view class="sheet about-sheet" role="dialog" aria-modal="true" aria-label="关于养成星球">
        <view class="sheet-handle" aria-hidden="true" />
        <view class="sheet-heading">
          <text class="sheet-title">关于养成星球</text>
          <button class="sheet-close" aria-label="关闭" @click="closeAbout">×</button>
        </view>
        <view class="about-brand">
          <image class="about-logo" src="/static/logo.png" mode="aspectFit" />
          <view class="about-brand-copy">
            <text class="about-name">养成星球 · 家长端</text>
            <text class="about-version">{{ APP_VERSION }}</text>
          </view>
        </view>
        <text class="about-copy">让家园沟通、成长记录与接送，都在一个地方。</text>
        <view class="about-meta">
          <view class="about-meta-row">
            <text class="about-meta-label">开发主体</text>
            <text class="about-meta-value">湘潭市岳塘区稚序软件开发工作室</text>
          </view>
          <view class="about-meta-row">
            <text class="about-meta-label">联系邮箱</text>
            <text class="about-meta-value">contact@nurtureplanet.cn</text>
          </view>
        </view>
        <view class="about-links">
          <button class="about-link" @click="goPolicy('privacy')">隐私政策</button>
          <button class="about-link" @click="goPolicy('terms')">用户协议</button>
          <button class="about-link" @click="goPolicy('minor')">儿童个人信息保护规则</button>
        </view>
      </view>
    </view>
  </DnaPage>
</template>

<style scoped lang="scss">
.profile-head {
  padding: $spacing-xs 0 $spacing-lg;
}

.page-title {
  display: block;
  color: $color-identity-dna-pine;
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-h1;
  font-weight: $typography-font-weight-normal;
  line-height: 1.35;
}

.account-card {
  overflow: hidden;
}

.account-state {
  min-height: 208rpx;
}

.account-main {
  display: flex;
  align-items: center;
  gap: $spacing-lg;
  min-height: 116rpx;
}

.avatar {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: none;
  border-radius: $border-radius-full;
  font-family: $typography-font-family-serif;
  font-weight: $typography-font-weight-normal;
}

.avatar--account {
  width: 112rpx;
  height: 112rpx;
  background: $color-identity-dna-pine;
  color: $color-identity-dna-bone;
}

.avatar-text {
  font-size: $typography-font-size-2xl;
  line-height: 1;
}

.account-copy,
.child-copy {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-width: 0;
}

.account-name {
  color: $color-identity-dna-pine;
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-h2;
  font-weight: $typography-font-weight-normal;
  line-height: 1.3;
  overflow-wrap: anywhere;
}

.account-meta,
.child-meta {
  margin-top: $spacing-xs;
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-xs;
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.child-row {
  display: flex;
  align-items: center;
  gap: $spacing-md;
  min-height: 94rpx;
  margin-top: $spacing-lg;
  padding-top: $spacing-lg;
  border-top: 1rpx solid $color-identity-dna-hair;
}

.child-switch {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: none;
  height: 68rpx;
  padding: 0 $spacing-lg;
  border: 1rpx solid $color-identity-dna-pine;
  border-radius: $border-radius-full;
  background: $color-identity-dna-card;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-xs;
  font-weight: $typography-font-weight-semibold;
  line-height: 1;
}

.child-switch::after {
  border: 0;
}

.child-switch[disabled] {
  opacity: 0.55;
}

.avatar--child {
  width: 64rpx;
  height: 64rpx;
  background: $color-identity-dna-terracotta-soft;
  color: $color-identity-dna-pine;
}

.child-avatar-text {
  font-size: $typography-font-size-base;
  line-height: 1;
}

.child-name {
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-semibold;
  line-height: 1.35;
}

.child-refresh-error {
  margin-top: $spacing-xs;
  color: $color-identity-dna-orange-text;
  font-size: $typography-font-size-caption;
  line-height: 1.4;
}

.child-inline-error {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: $spacing-md;
  width: 100%;
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-sm;
  line-height: 1.5;
}

.child-retry {
  flex: none;
  min-height: 64rpx;
  padding: 0 $spacing-md;
  color: $color-identity-dna-pine;
  line-height: 64rpx;
}

.child-skeleton {
  display: flex;
  align-items: center;
  gap: $spacing-md;
  width: 100%;
}

.sk {
  display: block;
  background: $color-identity-dna-skeleton;
}

.sk-child-avatar {
  flex: none;
  width: 64rpx;
  height: 64rpx;
  border-radius: $border-radius-full;
}

.sk-child-line {
  width: 52%;
  height: 24rpx;
  border-radius: $border-radius-full;
}

.expiry-banner {
  display: flex;
  align-items: flex-start;
  gap: $spacing-sm;
  margin-top: $spacing-md;
  padding: $spacing-sm $spacing-md;
  border-radius: $border-radius-md;
  background: $color-identity-dna-orange-soft;
}

.expiry-icon {
  flex: none;
  width: $spacing-xl;
  height: $spacing-xl;
}

.expiry-text {
  min-width: 0;
  color: $color-identity-dna-orange-text;
  font-size: $typography-font-size-sm;
  line-height: 1.5;
}

.menu-groups {
  display: flex;
  flex-direction: column;
  gap: $spacing-2xl;
  margin-top: $spacing-2xl;
}

.group-title {
  display: block;
  margin: 0 0 $spacing-md 4rpx;
  color: $color-identity-dna-pine;
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-lg;
  font-weight: $typography-font-weight-normal;
  line-height: 1.4;
}

.menu-card {
  overflow: hidden;
}

.menu-row {
  display: flex;
  align-items: center;
  gap: $spacing-md;
  min-height: 112rpx;
  padding: $spacing-md $spacing-xl;
}

.menu-row.is-school {
  min-height: 148rpx;
}

.menu-row.is-service {
  min-height: 128rpx;
  gap: $spacing-lg;
}

.menu-row + .menu-row {
  border-top: 1rpx solid $color-identity-dna-hair-soft;
}

.menu-row--active {
  background: $color-identity-dna-card-soft;
}

.service-icon {
  flex: none;
  width: 72rpx;
  height: 72rpx;
  padding: $spacing-md;
  border-radius: $border-radius-full;
  background: $color-identity-dna-sage-pale;
}

.service-icon.is-class {
  background: $color-identity-dna-marigold-soft;
}

.row-copy {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-width: 0;
}

.row-title {
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-semibold;
  line-height: 1.35;
  overflow-wrap: anywhere;
}

.row-sub {
  margin-top: $spacing-xs;
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-xs;
  line-height: 1.45;
  overflow-wrap: anywhere;
}

.chevron {
  flex: none;
  width: 16rpx;
  height: 16rpx;
  border-top: 2rpx solid $color-identity-dna-ink-soft;
  border-right: 2rpx solid $color-identity-dna-ink-soft;
  transform: rotate(45deg);
}

.menu-skeleton {
  display: flex;
  flex-direction: column;
  gap: $spacing-md;
  margin-top: $spacing-2xl;
}

.sk-menu-title {
  width: 36%;
  height: 28rpx;
  border-radius: $border-radius-full;
}

.sk-menu-row {
  width: 100%;
  height: 112rpx;
  border: 1rpx solid $color-identity-dna-hair;
  border-radius: $border-radius-dna-card;
}

.profile-footer {
  padding-top: $spacing-2xl;
  text-align: center;
}

.logout-button {
  height: 96rpx;
  border-radius: $border-radius-md;
  color: $color-identity-dna-ink-bone;
}

.version-row {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: $spacing-sm;
  margin-top: $spacing-md;
}

.version-text {
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-xs2;
  line-height: 1.5;
}

.sheet-layer {
  position: fixed;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  z-index: 100;
  display: flex;
  align-items: flex-end;
  justify-content: center;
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
  position: relative;
  box-sizing: border-box;
  width: 100%;
  max-width: 430px;
  max-height: 86vh;
  padding: $spacing-md $spacing-xl calc(#{$spacing-lg} + env(safe-area-inset-bottom));
  overflow-y: auto;
  border-radius: $border-radius-dna-lg $border-radius-dna-lg 0 0;
  background: $color-identity-dna-card;
  animation: sheet-in $animation-duration-base $animation-easing-default;
}

.sheet-handle {
  width: 72rpx;
  height: $spacing-xs;
  margin: 0 auto $spacing-md;
  border-radius: $border-radius-full;
  background: $color-identity-dna-hair-strong;
}

.sheet-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: $spacing-md;
  margin-bottom: $spacing-md;
}

.sheet-title {
  color: $color-identity-dna-pine;
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-h2;
  font-weight: $typography-font-weight-normal;
  line-height: 1.4;
}

.sheet-close {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 68rpx;
  height: 68rpx;
  border-radius: $border-radius-full;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-2xl;
  font-weight: $typography-font-weight-normal;
  line-height: 1;
}

.sheet-close::after,
.child-option::after,
.child-add::after {
  border: 0;
}

.child-option,
.child-add {
  display: flex;
  align-items: center;
  gap: $spacing-md;
  width: 100%;
  min-height: 128rpx;
  padding: $spacing-md $spacing-lg;
  border: 1rpx solid $color-identity-dna-hair;
  border-radius: $border-radius-lg;
  background: $color-identity-dna-card-soft;
  color: $color-identity-dna-pine;
  text-align: left;
}

.child-option + .child-option {
  margin-top: $spacing-md;
}

.child-option.is-selected {
  border-color: $color-identity-dna-sage-deep;
  background: $color-identity-dna-sage-pale;
}

.avatar--sheet {
  width: 76rpx;
  height: 76rpx;
  background: $color-identity-dna-sage-pale;
  font-size: $typography-font-size-lg;
}

.child-option.is-selected .avatar--sheet {
  background: $color-identity-dna-card;
}

.child-option-copy {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-width: 0;
}

.child-option-name {
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-medium;
  line-height: 1.4;
}

.child-option-meta {
  margin-top: $spacing-xs;
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-xs;
  line-height: 1.5;
}

.option-check {
  flex: none;
  width: $spacing-xl;
  height: $spacing-xl;
}

.child-add {
  margin-top: $spacing-md;
  border-style: dashed;
  border-color: $color-identity-dna-hair-strong;
  background: transparent;
}

.add-icon {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 72rpx;
  height: 72rpx;
  border-radius: $border-radius-full;
  background: $color-identity-dna-sage-pale;
  color: $color-identity-dna-sage-deep;
  font-size: $typography-font-size-2xl;
  font-weight: $typography-font-weight-normal;
  line-height: 1;
}

.child-note,
.sheet-empty {
  display: block;
  margin-top: $spacing-md;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-caption;
  line-height: 1.5;
}

.sheet-empty {
  padding: $spacing-2xl 0;
  text-align: center;
}

.about-brand {
  display: flex;
  align-items: center;
  gap: $spacing-md;
  margin-top: $spacing-xs;
}

.about-logo {
  flex: none;
  width: 88rpx;
  height: 88rpx;
  border-radius: $border-radius-full;
}

.about-brand-copy {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.about-name {
  color: $color-identity-dna-pine;
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-lg;
  font-weight: $typography-font-weight-normal;
  line-height: 1.4;
}

.about-version {
  margin-top: $spacing-xs;
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-caption;
  line-height: 1.5;
}

.about-copy {
  display: block;
  margin-top: $spacing-lg;
  color: $color-identity-dna-pine-soft;
  font-size: $typography-font-size-base;
  line-height: 1.65;
}

.about-meta {
  margin-top: $spacing-lg;
  border-top: 1rpx solid $color-identity-dna-hair-soft;
}

.about-meta-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: $spacing-lg;
  padding: $spacing-md 0;
  border-bottom: 1rpx solid $color-identity-dna-hair-soft;
}

.about-meta-label {
  flex: none;
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-sm;
  line-height: 1.5;
}

.about-meta-value {
  min-width: 0;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-sm;
  line-height: 1.5;
  text-align: right;
  overflow-wrap: anywhere;
}

.about-links {
  display: flex;
  flex-wrap: wrap;
  gap: $spacing-sm $spacing-lg;
  margin-top: $spacing-lg;
}

.about-link {
  width: auto;
  margin: 0;
  padding: 0;
  border: 0;
  background: transparent;
  color: $color-identity-dna-pine-soft;
  font-size: $typography-font-size-sm2;
  line-height: 1.5;
  text-decoration: underline;
  text-underline-offset: 4rpx;
}

.about-link::after {
  border: 0;
}

@keyframes sheet-in {
  from {
    opacity: 0;
    transform: translateY($spacing-lg);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

@media (prefers-reduced-motion: reduce) {
  .menu-row {
    transition: none;
  }

  .sheet {
    animation: none;
  }
}
</style>
