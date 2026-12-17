<template>
  <view class="dna-page" :style="rootStyle">
    <view
      class="dna-page__body"
      :class="{ 'is-flush-top': flushTop, 'is-unpadded': !padded }"
      :style="bodyStyle"
    >
      <view v-if="showRule" class="dna-page__rule" />
      <slot />
    </view>
    <view class="dna-page__bottom" :style="bottomStyle">
      <slot name="bottom" />
    </view>
  </view>
</template>

<script setup>
import { computed } from "vue"
import { readWechatNavigationMetrics } from "./navigationLayout"

const props = defineProps({
  padded: { type: Boolean, default: true },
  flushTop: { type: Boolean, default: false },
  customHeader: { type: Boolean, default: false },
  showRule: { type: Boolean, default: false },
  bottomSpace: { type: String, default: "176rpx" },
  safeBottom: { type: Boolean, default: true },
  maxWidth: { type: String, default: "430px" }
})

const rootStyle = computed(() => props.maxWidth ? { maxWidth: props.maxWidth } : {})
const bodyStyle = computed(() => {
  const space = props.bottomSpace || "0rpx"
  return {
    ...(props.customHeader ? { paddingTop: `${readWechatNavigationMetrics().top}px` } : {}),
    paddingBottom: props.safeBottom ? `calc(${space} + env(safe-area-inset-bottom))` : space
  }
})
const bottomStyle = computed(() => props.maxWidth ? { maxWidth: props.maxWidth } : {})
</script>

<style scoped lang="scss">
.dna-page {
  box-sizing: border-box;
  width: 100%;
  min-height: 100vh;
  margin: 0 auto;
  background: $color-identity-dna-bone;
  color: $color-identity-dna-pine;
  font-family: $typography-font-family-base;
}

.dna-page__body {
  box-sizing: border-box;
}

.dna-page__body:not(.is-unpadded) {
  padding-top: 16rpx;
  // B parent-chosen 的 --page-x: 20px；当前共享 token 无这一档，按 390 宽设计稿换算。
  padding-right: 40rpx;
  padding-left: 40rpx;
}

.dna-page__body.is-flush-top {
  padding-top: 0;
}

.dna-page__body.is-unpadded {
  padding-right: 0;
  padding-left: 0;
}

.dna-page__rule {
  height: 1rpx;
  margin-bottom: $spacing-xl;
  background: $color-identity-dna-hair-soft;
}

.dna-page__bottom {
  position: fixed;
  right: 0;
  bottom: 0;
  left: 0;
  z-index: 20;
  margin: 0 auto;
}
</style>
