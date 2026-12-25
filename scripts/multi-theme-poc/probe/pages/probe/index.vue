<template>
  <view :style="{ '--brand': forest ? '#397D54' : '#F97316' }">
    <view class="probe-id">P2 isolated kit probe v1</view>
    <ForestHome v-if="forest" />
    <ClassicHome v-else />
    <button @tap="forest = !forest">Toggle</button>
    <view class="tile">Outside</view>
  </view>
</template>
<script setup>
import { ref } from 'vue'
import ClassicHome from '../../components/ClassicHome.vue'
import ForestHome from '../../components/ForestHome.vue'
const forest = ref(false)
</script>
<style scoped>
.tile { color: #0000ff; }
</style>
