<template>
  <view class="dna-card" :class="['is-' + variant, { 'is-unpadded': !padded }, customClass]">
    <slot />
  </view>
</template>

<script setup>
defineProps({
  variant: { type: String, default: "default" },
  padded: { type: Boolean, default: true },
  customClass: { type: String, default: "" }
})
</script>

<style scoped lang="scss">
.dna-card {
  box-sizing: border-box;
  border: 1rpx solid $color-identity-dna-hair;
  border-radius: $border-radius-dna-card;
  background: $color-identity-dna-card;
  color: $color-identity-dna-pine;
}

.dna-card:not(.is-unpadded) {
  // B card padding: 20px / 18px；保留设计稿的紧凑阅读密度。
  padding: 36rpx 40rpx;
}

.dna-card.is-unpadded {
  padding: 0;
}

.dna-card.is-soft {
  background: $color-identity-dna-card-soft;
}

.dna-card.is-pine {
  border-color: $color-identity-dna-pine;
  background: $color-identity-dna-pine;
  color: $color-identity-dna-bone;
}
</style>
