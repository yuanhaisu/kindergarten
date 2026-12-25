<template>
  <view>
    <view class="tile">ClassicHome</view>
    <image class="icon" src="/static/classic.png" mode="aspectFit" @load="loaded = true" />
    <view v-if="loaded" class="loaded">ready</view>
    <button class="local" @tap="count++">{{ count }}</button>
  </view>
</template>
<script setup>
import { ref } from 'vue'
const loaded = ref(false)
const count = ref(0)
</script>
<style scoped>
.tile { color: var(--brand, #000000); }
.icon { width: 64rpx; height: 64rpx; }
</style>
