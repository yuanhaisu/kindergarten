<script setup>
import { computed, onMounted, ref } from "vue"
import { onPageShow } from "@dcloudio/uni-app"
import { fetchTeacherMessages } from "@/api/messages"
import { goTab } from "@/utils/nav"

const props = defineProps({
  active: { type: Number, default: 0 },
  unreadCount: { type: Number, default: null },
})

const tabs = [
  { label: "首页", icon: "home", path: "/pages/index/index" },
  { label: "班级", icon: "class", path: "/pages/class/index" },
  { label: "消息", icon: "messages", path: "/pages/messages/index" },
  { label: "我的", icon: "profile", path: "/pages/profile/index" },
]

// 消息页直接提供实时计数。其余页仅取一条，使用接口返回的全量 unread_count。
const fetchedCount = ref(0)
const count = computed(() => props.unreadCount ?? fetchedCount.value)
const badgeText = computed(() => count.value > 99 ? "99+" : String(count.value))
let refreshing = false
async function refreshBadge() {
  if (props.unreadCount != null || refreshing) return
  refreshing = true
  try {
    const result = await fetchTeacherMessages({ page: 1, page_size: 1 }, { silent: true })
    fetchedCount.value = Number(result.data?.unread_count) || 0
  } catch {
    // 不让辅助计数的失败阻断页面。
    fetchedCount.value = 0
  } finally {
    refreshing = false
  }
}
onMounted(refreshBadge)
onPageShow(refreshBadge)

function onTab(tab, index) {
  // 点当前 tab 时 goTab 内部会滚动置顶，与原来的行为一致
  if (index === props.active) {
    uni.pageScrollTo({ scrollTop: 0, duration: 300 })
    return
  }
  goTab(tab.path)
}
</script>

<template>
  <view class="bottom-nav" role="tablist">
    <view
      v-for="(tab, index) in tabs"
      :key="tab.path"
      class="nav-item"
      role="tab"
      :aria-selected="active === index"
      :aria-label="index === 2 && count > 0 ? '消息，' + count + ' 条未读' : tab.label"
      :class="{ active: active === index }"
      @click="onTab(tab, index)"
    >
      <view class="msg-icon-wrap">
        <image
          class="nav-symbol"
          :src="'/static/icons/dna/nav-' + tab.icon + (active === index ? '-active' : '') + '.svg'"
          mode="aspectFit"
          aria-hidden="true"
        />
        <view v-if="index === 2 && count > 0" class="msg-badge">
          <text class="msg-badge-text">{{ badgeText }}</text>
        </view>
      </view>
      <text class="nav-label">{{ tab.label }}</text>
    </view>
  </view>
</template>

<style scoped lang="scss">
.bottom-nav {
  position: fixed;
  right: 0;
  bottom: 0;
  left: 0;
  z-index: 20;
  display: flex;
  justify-content: space-between;
  max-width: 430px;
  margin: 0 auto;
  box-sizing: border-box;
  padding: $spacing-sm $spacing-xl calc($spacing-sm + env(safe-area-inset-bottom));
  border-top: 1rpx solid $color-identity-dna-hair;
  background: $color-identity-dna-card;
}

.nav-item {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  min-height: 88rpx;
  gap: 4rpx;
  color: $color-identity-dna-ink-mid;
  border-radius: $border-radius-full;
}

.nav-label {
  font-size: $typography-font-size-xs;
  line-height: 1.3;
}

.nav-symbol {
  display: block;
  width: 40rpx;
  height: 40rpx;
}

.nav-item.active {
  background: $color-identity-dna-sage-pale;
  color: $color-identity-dna-pine;
  font-weight: $typography-font-weight-semibold;
}

.msg-icon-wrap {
  position: relative;
}

.msg-badge {
  position: absolute;
  top: -8rpx;
  right: -14rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  min-width: 28rpx;
  height: 28rpx;
  padding: 0 6rpx;
  border-radius: $border-radius-full;
  background: $color-semantic-danger;
  box-sizing: border-box;
}

.msg-badge-text {
  font-size: 18rpx;
  font-weight: 700;
  line-height: 1;
  color: $color-text-on-brand;
}
</style>
