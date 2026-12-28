<script setup>
import { ref } from "vue"
import { onShow, onHide, onUnload } from "@dcloudio/uni-app"
import { fetchCurrentUser } from "@/api/auth"
import { fetchParentHomeOverview } from "@/api/parent-home"
import { fetchStudents } from "@/api/parent-student"
import { logout } from "@/api/parent-user"
import { clearAuth, setUser } from "@/utils/auth"
import { parentSession } from "@/utils/dedicatedSession.mjs"
import { school } from "@/utils/dedicatedBrand.mjs"
import { switchSchoolStudent } from "@/utils/schoolStudent"
import { entitlementExpiresAt, expiryHintText, loadEntitlements } from "@/utils/entitlements"
import { syncTabBar } from "@/utils/tabbar"
import DnaPage from "@/dna/DnaPage.vue"
import DnaCard from "@/dna/DnaCard.vue"
import DnaButton from "@/dna/DnaButton.vue"
import DnaStateBlock from "@/dna/DnaStateBlock.vue"

const profile = ref(null)
const child = ref(null)
const students = ref([])
const expiry = ref("")
const loading = ref(true)
const busy = ref(false)
const chooser = ref(false)
const about = ref(false)
const links = [
  { title: "幼儿信息", subtitle: "档案、健康与紧急联系人", path: "/pages/student/index" },
  { title: "班级信息", path: "/pages/class/index" },
  { title: "消息", subtitle: "通知、请假与系统消息", path: "/pages/messages/index" },
  { title: "消息通知与隐私设置", path: "/pages/settings/index" },
  { title: "隐私与协议", path: "/pages/auth/policy?type=privacy" }
]
let loadId = 0
let hidden = false
let switchId = 0
let switching = false

async function load() {
  const id = ++loadId
  const version = parentSession.version
  profile.value = null
  child.value = null
  students.value = []
  chooser.value = false
  loading.value = true
  try {
    if (!parentSession.consented || !parentSession.studentId || parentSession.albumReadOnly) return
    const [user, home] = await Promise.all([
      fetchCurrentUser(), fetchParentHomeOverview(parentSession.studentId), loadEntitlements()
    ])
    if (version !== parentSession.version || id !== loadId || home.data?.current_student?.id !== parentSession.studentId) return
    const choices = await parentSession.studentChoices(home.data.students, fetchStudents)
    if (version !== parentSession.version || id !== loadId) return
    setUser(user.data)
    profile.value = user.data
    child.value = home.data.current_student
    students.value = choices
    expiry.value = expiryHintText(entitlementExpiresAt())
  } catch {
    // 无法核实时不显示上一次成功加载的资料。
  } finally {
    if (id === loadId) loading.value = false
  }
}

async function choose(id) {
  if (hidden || busy.value || id === child.value?.id) return
  const ticket = ++switchId
  const version = parentSession.version
  const active = () => !hidden && ticket === switchId && version === parentSession.version
  switching = true
  busy.value = true
  try {
    await switchSchoolStudent(id, "/pages/profile/index", active)
  } catch (err) {
    if (!active() || err?.code === "SESSION_CHANGED") return
    uni.showToast({ title: "切换孩子失败，请重新核对", icon: "none" })
  } finally {
    if (ticket === switchId) {
      switching = false
      busy.value = false
    }
  }
}

function visit(url) {
  if (!busy.value && parentSession.studentId === child.value?.id) uni.navigateTo({ url })
}

async function signOut() {
  if (busy.value) return
  const version = parentSession.version
  busy.value = true
  const confirmed = await new Promise(resolve => uni.showModal({
    title: "退出登录", content: "退出后需重新微信授权登录。",
    success: res => resolve(!!res.confirm), fail: () => resolve(false)
  }))
  if (!confirmed || version !== parentSession.version) {
    busy.value = false
    return
  }
  try {
    await logout()
  } catch {
    if (version === parentSession.version) uni.showToast({ title: "未能同步退出，已清除本地登录", icon: "none" })
  } finally {
    if (version === parentSession.version) {
      clearAuth()
      uni.reLaunch({ url: "/pages/auth/login" })
    }
    busy.value = false
  }
}

function leave() {
  hidden = true
  loadId++
  switchId++
  if (switching) busy.value = false
  switching = false
}
onHide(leave)
onUnload(leave)
onShow(() => {
  hidden = false
  syncTabBar(3)
  return load()
})
</script>

<template>
  <DnaPage bottom-space="176rpx" max-width="430px">
    <text class="page-title">我的</text>
    <DnaCard v-if="loading || !profile">
      <DnaStateBlock v-if="loading" state="loading" title="正在加载账号信息" />
      <DnaStateBlock v-else state="error" title="账号信息加载失败" action-text="重试" @action="load" />
    </DnaCard>
    <template v-else>
      <DnaCard>
        <view class="row">
          <image class="logo" :src="school.logo" :style="{ borderColor: school.color }" mode="aspectFit" />
          <view class="copy">
            <text class="name">{{ profile.nickname || "家长" }}</text>
            <text class="sub">{{ school.name }}</text>
            <text v-if="profile.phone" class="sub">{{ profile.phone }}</text>
          </view>
        </view>
        <view class="row child">
          <view class="copy">
            <text>{{ child.name || "孩子" }}</text>
            <text class="sub">{{ child.class_name }}</text>
          </view>
          <DnaButton v-if="students.length > 1" :block="false" type="secondary" :disabled="busy" aria-label="切换孩子" @click="chooser = !chooser">
            {{ chooser ? "收起" : "切换" }}
          </DnaButton>
        </view>
        <template v-if="chooser">
          <button v-for="item in students" :key="item.id" class="row option" :disabled="busy" :aria-pressed="item.id === child.id" @click="choose(item.id)">
            <text>{{ item.name }} · {{ item.album_read_only ? "班级相册只读" : item.class_name }}</text>
            <image v-if="item.id === child.id" class="check" src="/static/icons/dna/pine/icon-check.svg" mode="aspectFit" />
          </button>
        </template>
      </DnaCard>
      <text v-if="expiry" class="sub expiry">{{ expiry }}</text>
      <text class="heading">我的服务</text>
      <DnaCard :padded="false">
        <button v-for="item in links" :key="item.path" class="row option" :disabled="busy" @click="visit(item.path)">
          <view class="copy">
            <text>{{ item.title }}</text>
            <text v-if="item.subtitle" class="sub">{{ item.subtitle }}</text>
          </view>
          <view class="chevron" aria-hidden="true" />
        </button>
        <button class="row option" :aria-expanded="about" @click="about = !about">
          <text>关于养成星球</text>
          <text class="sub">v{{ school.version }}</text>
        </button>
        <view v-if="about" class="about">
          <text class="sub">{{ school.name }} · 家长端</text>
          <text class="sub">需要帮助时，请联系园所老师。</text>
          <DnaButton type="ghost" @click="visit('/pages/auth/policy?type=privacy')">查看隐私政策及联系方式</DnaButton>
        </view>
      </DnaCard>
    </template>
    <view class="footer">
      <DnaButton type="ghost" :disabled="busy" @click="signOut">退出登录</DnaButton>
      <text class="sub">技术支持 · 养成星球</text>
    </view>
  </DnaPage>
</template>

<style scoped lang="scss">
.page-title, .name {
  display: block;
  color: $color-identity-dna-pine;
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-h1;
  line-height: 1.35;
}

.page-title { padding: $spacing-xs 0 $spacing-lg; }
.name { font-size: $typography-font-size-h2; }

.row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: $spacing-lg;
  min-height: 104rpx;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-md;
  line-height: 1.4;
}

.logo {
  flex: none;
  width: 112rpx;
  height: 112rpx;
  border: 3rpx solid $color-identity-dna-hair;
  border-radius: $border-radius-full;
}

.copy { flex: 1; min-width: 0; overflow-wrap: anywhere; }

.sub {
  display: block;
  margin-top: $spacing-xs;
  color: $color-identity-dna-ink-card;
  font-size: $typography-font-size-sm;
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.child {
  margin-top: $spacing-lg;
  padding-top: $spacing-md;
  border-top: 1rpx solid $color-identity-dna-hair;
}

.heading {
  display: block;
  margin: $spacing-xl 0 $spacing-md;
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-base;
  font-weight: $typography-font-weight-semibold;
}

.option {
  width: 100%;
  padding: $spacing-lg;
  background: transparent;
  border-radius: 0;
  text-align: left;
}

.option::after { border: none; }
.option + .option { border-top: 1rpx solid $color-identity-dna-hair; }
.option:active { background: $color-identity-dna-sage-pale; }
.check { width: 40rpx; height: 40rpx; }

.chevron {
  width: 14rpx;
  height: 14rpx;
  border-top: 3rpx solid $color-identity-dna-ink-card;
  border-right: 3rpx solid $color-identity-dna-ink-card;
  transform: rotate(45deg);
}

.about, .expiry { padding: $spacing-lg; }
.footer { margin-top: $spacing-lg; text-align: center; }
</style>
