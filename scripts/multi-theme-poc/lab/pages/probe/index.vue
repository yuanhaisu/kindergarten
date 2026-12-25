<template>
  <view class="host" :style="{ '--brand': forest ? '#397D54' : '#F97316' }">
    <view class="marker">{{ marker }}</view>
    <ForestHome v-if="forest" />
    <ClassicHome v-else />
    <view class="tile">Outside</view>
    <DnaCard :padded="false"><view class="slot">{{ forest ? 'Leaf' : 'Sun' }}</view></DnaCard>
    <view class="nested">
      <view class="nested-label">Nested</view>
    </view>
    <scroll-view class="list" scroll-y>
      <view v-for="id in rows" :key="id" class="row">{{ id }}</view>
    </scroll-view>
    <view class="visits">{{ visits }}</view>
    <button class="toggle" @tap="toggle">Toggle</button>
    <button class="overlay" @tap="overlay = true">Overlay</button>
    <button class="next" @tap="go">Cache</button>
    <view v-if="overlay" class="mask">
      <button class="close" @tap.stop="overlay = false">Close</button>
    </view>
  </view>
</template>
<script setup>
import { computed, ref } from 'vue'
import { onShow } from '@dcloudio/uni-app'
import { marker } from '../../marker.js'
import { forest, toggle } from '../../state.js'
import ClassicHome from '../../components/ClassicHome.vue'
import ForestHome from '../../components/ForestHome.vue'
import DnaCard from '../../components/DnaCard.vue'
const overlay = ref(false)
const rows = computed(() => Array.from({ length: forest.value ? 120 : 80 },
  (_, i) => (forest.value ? 'leaf' : 'star') + i))
const visits = ref(0)
onShow(() => { visits.value++ })
const go = () => uni.switchTab({ url: '/pages/cache/index' })
</script>
<style scoped>
.tile { color: #0000ff; }
.slot, .row { color: var(--brand); }
.nested { --accent: var(--brand); }
.nested-label { color: var(--accent, #000000); }
.list { height: 100rpx; }
.mask { position: fixed; inset: 0; z-index: 9; background: var(--brand); }
</style>
