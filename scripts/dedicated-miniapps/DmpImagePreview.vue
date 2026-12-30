<script setup>
import { ref, watch } from 'vue'

const props = defineProps({ src: { type: String, default: '' } })
defineEmits(['close'])
const failed = ref(false)
watch(() => props.src, () => { failed.value = false })
</script>

<template>
  <view v-if="src" class="photo-viewer" @touchmove.stop>
    <view v-if="failed" class="unavailable">图片暂不可用，请关闭后重试</view>
    <movable-area v-else class="photo-stage" scale-area>
      <movable-view class="photo-frame" direction="all" scale :scale-min="1" :scale-max="4">
        <image class="photo" :src="src" mode="aspectFit" aria-label="照片预览" @error="failed = true" />
      </movable-view>
    </movable-area>
    <view class="photo-actions">
      <text class="guide">{{ failed ? '照片预览' : '双指缩放，拖动查看' }}</text>
      <button class="dismiss" aria-label="关闭预览" @click.stop="$emit('close')">关闭</button>
    </view>
  </view>
</template>

<style lang="scss" scoped>
.photo-viewer {
  position: fixed;
  z-index: 10000;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  display: flex;
  flex-direction: column;
  background: $color-identity-dna-pine-ink;
  color: $color-text-on-brand;
}
.photo-stage, .unavailable {
  flex: 1;
  width: 100%;
  min-height: 0;
  overflow: hidden;
}
.photo-frame, .photo {
  display: block;
  width: 100%;
  height: 100%;
}
.photo-actions, .unavailable {
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: $typography-font-size-sm2;
}
.photo-actions {
  justify-content: space-between;
  flex: none;
  padding: $spacing-lg $spacing-xl;
  padding-bottom: calc(#{$spacing-lg} + env(safe-area-inset-bottom));
}
.guide {
  color: $color-identity-dna-sage-pale;
  font-size: $typography-font-size-sm;
}
.dismiss {
  min-width: 160rpx;
  margin: 0;
  padding: 0 $spacing-xl;
  border-radius: $border-radius-full;
  background: $color-identity-dna-card;
  color: $color-identity-dna-pine-ink;
  font-size: $typography-font-size-md;
  font-weight: $typography-font-weight-semibold;
  line-height: 88rpx;
}
</style>
