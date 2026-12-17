<script setup>
import { navigationBarStyle, readWechatNavigationMetrics } from "@/dna/navigationLayout"

const barStyle = navigationBarStyle(readWechatNavigationMetrics())

function goHome() {
  uni.switchTab({ url: "/pages/index/index" })
}

function goBack() {
  if (getCurrentPages().length < 2) return goHome()
  uni.navigateBack({ fail: goHome })
}
</script>

<template>
  <view class="unavailable">
    <view class="page-bar" :style="barStyle">
      <button class="back-button" aria-label="返回" @click="goBack"><view class="chevron" /></button>
    </view>
    <view class="content">
      <image class="sprout" src="/static/unavailable.svg" aria-hidden="true" />
      <text class="title">该功能暂未开放</text>
      <text class="description">这个功能还在准备中，先回首页看看孩子的今天。</text>
      <button class="return-home" @click="goHome">返回首页</button>
    </view>
  </view>
</template>

<style scoped lang="scss">
.unavailable, .content {
  display: flex;
  flex-direction: column;
}
.unavailable {
  min-height: 100vh;
  // 设计稿使用固定 px，生成的字号与圆角 token 按 750rpx 导出。
  font-size: calc($typography-font-size-md / 2rpx * 1px);
  color: $color-identity-dna-pine;
  background: $color-identity-dna-bone;
}
.page-bar {
  box-sizing: border-box;
  padding-left: 10px;
}
button {
  margin: 0;
  padding: 0;
  border-radius: 0;
  font-size: calc($typography-font-size-xl / 2rpx * 1px);
  line-height: 44px;
  background: transparent;
  color: inherit;
  &::after { border: none; }
}
.back-button {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
}
.chevron {
  width: 10px;
  height: 10px;
  border-left: 2px solid currentColor;
  border-bottom: 2px solid currentColor;
  transform: rotate(45deg);
}
.content {
  flex: 1;
  align-items: center;
  justify-content: center;
  padding: 16px 32px 76px;
  text-align: center;
}
.sprout {
  width: 112px;
  height: 112px;
  margin-bottom: 24px;
}
.title {
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-h1;
  line-height: 1.35;
}
.description {
  max-width: 11em;
  margin-top: 10px;
  font-size: calc($typography-font-size-sm / 2rpx * 1px);
  line-height: 1.7;
  color: $color-identity-dna-ink-bone;
}
.return-home {
  margin-top: 30px;
  min-width: 176px;
  padding: 0 28px;
  border-radius: calc($border-radius-dna-lg / 2rpx * 1px);
  background: $color-identity-dna-pine;
  color: $color-identity-dna-bone;
  font-size: 17px;
  font-weight: 600;
  line-height: 52px;
  letter-spacing: 0.02em;
  &.button-hover { background: $color-identity-dna-pine-ink; }
}
</style>
