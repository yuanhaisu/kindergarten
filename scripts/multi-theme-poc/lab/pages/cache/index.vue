<template>
  <view>
    <view class="marker">{{ marker }}</view>
    <view class="kit">{{ forest ? 'Forest' : 'Classic' }}</view>
    <button class="toggle" @tap="toggle">Toggle</button>
    <button class="back" @tap="go">Probe</button>
  </view>
</template>
<script setup>
import { marker } from '../../marker.js'
import { forest, toggle } from '../../state.js'
const go = () => uni.switchTab({ url: '/pages/probe/index' })
</script>
