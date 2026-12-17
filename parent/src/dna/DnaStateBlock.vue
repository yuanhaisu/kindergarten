<template>
  <view class="dna-state" :class="'is-' + state" role="status" :aria-label="displayTitle">
    <view v-if="state === 'loading'" class="dna-state__body">
      <view class="dna-state__icon is-loading">
        <image class="dna-state__image" src="/static/icons/dna/state-loading.png" mode="aspectFit" />
      </view>
      <text class="dna-state__title">{{ displayTitle }}</text>
      <text v-if="displayDescription" class="dna-state__description">{{ displayDescription }}</text>
    </view>

    <view v-else-if="state === 'error'" class="dna-state__body">
      <view class="dna-state__icon is-error">
        <image class="dna-state__image" src="/static/icons/dna/state-error.png" mode="aspectFit" />
      </view>
      <text class="dna-state__title">{{ displayTitle }}</text>
      <text v-if="displayDescription" class="dna-state__description">{{ displayDescription }}</text>
      <view v-if="actionText" class="dna-state__action">
        <DnaButton type="secondary" :size="actionSize" @click="$emit('action')">
          {{ actionText }}
        </DnaButton>
      </view>
    </view>

    <view v-else class="dna-state__body">
      <view v-if="!hideEmptyIcon" class="dna-state__icon is-empty">
        <image class="dna-state__image" src="/static/icons/dna/state-empty.png" mode="aspectFit" />
      </view>
      <text class="dna-state__title">{{ displayTitle }}</text>
      <text v-if="displayDescription" class="dna-state__description">{{ displayDescription }}</text>
      <view v-if="actionText" class="dna-state__action">
        <DnaButton type="secondary" :size="actionSize" @click="$emit('action')">
          {{ actionText }}
        </DnaButton>
      </view>
    </view>
  </view>
</template>

<script setup>
import { computed } from "vue"
import DnaButton from "./DnaButton.vue"

const props = defineProps({
  state: { type: String, default: "empty" },
  hideEmptyIcon: { type: Boolean, default: false },
  title: { type: String, default: "" },
  description: { type: String, default: "" },
  actionText: { type: String, default: "" },
  actionSize: { type: String, default: "sm" }
})
defineEmits(["action"])

const displayTitle = computed(() => {
  if (props.title) return props.title
  if (props.state === "loading") return "正在加载"
  if (props.state === "error") return "暂时没能加载"
  return "这里还没有内容"
})
const displayDescription = computed(() => props.description)
</script>

<style scoped lang="scss">
.dna-state {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 320rpx;
  padding: $spacing-2xl;
}

.dna-state__body {
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
}

.dna-state__icon {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 112rpx;
  height: 112rpx;
  margin-bottom: $spacing-lg;
  border-radius: $border-radius-full;
}

.dna-state__icon.is-loading,
.dna-state__icon.is-empty {
  background: $color-identity-dna-bone-cool;
}

.dna-state__icon.is-error {
  background: $color-identity-dna-danger-soft;
}

.dna-state__image {
  width: 64rpx;
  height: 64rpx;
}

.dna-state__title {
  color: $color-identity-dna-pine;
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-h2;
  font-weight: $typography-font-weight-normal;
  line-height: 1.4;
}

.dna-state__description {
  max-width: 520rpx;
  margin-top: $spacing-sm;
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-base;
  line-height: 1.65;
}

.dna-state__action {
  margin-top: $spacing-xl;
}
</style>
