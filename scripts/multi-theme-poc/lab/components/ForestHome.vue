<template>
  <view>
    <view class="tile">ForestHome</view>
    <image class="icon" :src="source" mode="aspectFit" @load="loaded = true" @error="failed = true" />
    <view v-if="failed" class="failed">fallback</view>
    <view v-if="loaded" class="loaded">ready</view>
    <button class="local" @tap="count++">{{ count }}</button>
  </view>
</template>
<script setup>
import { ref, computed } from 'vue'
const loaded = ref(false)
const count = ref(0)
const failed = ref(false)
const source = computed(() => failed.value ? '/static/forest.png' : '/static/missing-probe-only.png')
</script>
<style scoped>
.tile { color: var(--brand, #000000); }
.icon { width: 64rpx; height: 64rpx; }
</style>
