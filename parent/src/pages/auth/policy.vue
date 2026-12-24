<script setup>
import { computed, ref } from "vue"
import { onLoad } from "@dcloudio/uni-app"
import config from "@/config/env"
import DnaPage from "@/dna/DnaPage.vue"
import DnaButton from "@/dna/DnaButton.vue"
import { policyDocuments, site } from "../../../../website/content/site.ts"

const tabs = [
  { id: "privacy", label: "隐私政策" },
  { id: "minor", label: "未成年人规则" },
  { id: "terms", label: "用户协议" }
]
const selected = ref("privacy")
const article = computed(() => policyDocuments[selected.value])
const src = computed(() => `${config.siteURL}/${selected.value}`)
const phase = ref("reader")
const attempt = ref(0)

function openDocument() {
  if (!["reader", "error", "unavailable"].includes(phase.value)) return
  phase.value = phase.value === "reader" ? "loading" : "retry"
  const id = ++attempt.value
  // 网络状态不可查询时仍交给原生 web-view 加载。
  uni.getNetworkType({
    complete(result) {
      if (id !== attempt.value || !["loading", "retry"].includes(phase.value)) return
      phase.value = result?.networkType === "none" ? "unavailable" : "opening"
    }
  })
}

function returnToReader() {
  // 使仍在等待网络状态的回调失效，避免返回阅读后意外跳转。
  attempt.value++
  phase.value = "reader"
}

function documentFailed(event) {
  if (phase.value !== "opening" || Number(event.currentTarget?.dataset?.attempt) !== attempt.value) return
  phase.value = "error"
}

onLoad((query) => {
  // 三份文档同版：privacy / minor / terms。兼容旧入口的 type 参数。
  const doc = query?.doc || query?.type
  selected.value = doc === "terms" || doc === "minor" ? doc : "privacy"
})
</script>

<template>
  <scroll-view v-if="phase === 'reader'" scroll-y class="policy-scroll">
    <DnaPage bottom-space="64rpx">
      <view class="policy-reader">
        <text class="policy-title">隐私与协议</text>
        <view class="policy-tabs">
          <button v-for="tab in tabs" :key="tab.id" class="policy-tab"
            :class="{ 'is-active': selected === tab.id }" :aria-pressed="selected === tab.id"
            @click="selected = tab.id">{{ tab.label }}</button>
        </view>
        <text class="policy-meta">{{ selected === 'terms' ? '服务提供方' : '适用主体' }}：{{ site.legalEntity || '（主体名称待补充）' }}</text>
        <text class="policy-meta">生效日期：{{ site.policyEffectiveDate }}　·　版本：{{ site.policyVersion }}{{ site.legalDraft ? '（初稿）' : '' }}</text>
        <DnaButton type="secondary" class="policy-official" :data-url="src" @click="openDocument">查看官网全文</DnaButton>
        <text class="policy-heading">{{ article.title }}</text>
        <text v-if="article.lede" class="policy-copy">{{ article.lede }}</text>
        <view v-for="section in article.sections" :key="section.heading">
          <text class="policy-heading">{{ section.heading }}</text>
          <text v-for="(line, i) in section.paragraphs" :key="i" class="policy-copy">{{ line }}</text>
          <text v-for="(item, j) in section.items" :key="j" class="policy-copy">• {{ item }}</text>
          <text v-for="(after, k) in section.paragraphsAfter" :key="k" class="policy-copy">{{ after }}</text>
        </view>
        <text v-if="site.legalDraft" class="policy-meta">本文本为初稿，正式上线前将由法务复核，并按备案主体信息补全。</text>
      </view>
    </DnaPage>
  </scroll-view>
  <web-view
    v-else-if="phase === 'opening'"
    :key="attempt"
    :data-attempt="attempt"
    :src="src"
    @error="documentFailed"
  />
  <view v-else class="policy-state">
    <text class="policy-title" aria-live="polite">{{ phase === 'error' ? '政策全文加载失败' : phase === 'unavailable' ? '当前网络不可用' : phase === 'retry' ? '正在重新加载' : '正在加载政策全文' }}</text>
    <template v-if="phase === 'error' || phase === 'unavailable'">
      <text class="policy-hint">{{ phase === 'unavailable' ? '连接网络后，请重试。' : '请检查网络，或稍后再试。' }}</text>
      <button class="policy-retry" @click="openDocument">重试</button>
    </template>
    <view v-else class="policy-spinner" aria-hidden="true" />
    <button class="policy-tab" @click="returnToReader">返回阅读</button>
  </view>
</template>

<style scoped lang="scss">
.policy-scroll {
  height: 100vh;
  height: calc(100vh - env(safe-area-inset-bottom));
}
.policy-spinner {
  width: $spacing-2xl;
  height: $spacing-2xl;
  margin: $spacing-lg 0;
  border: 6rpx solid $color-identity-dna-pine;
  border-right-color: transparent;
  border-radius: 50%;
  animation: policy-spin 0.8s linear infinite;
}
@keyframes policy-spin {
  to { transform: rotate(360deg); }
}
.policy-reader {
  color: $color-identity-dna-pine;
  font-size: $typography-font-size-md;
  line-height: 1.8;
  overflow-wrap: anywhere;
}
.policy-tabs {
  display: flex;
  margin: $spacing-md 0;
  gap: $spacing-xs;
}
.policy-tab {
  flex: 1 0 auto;
  margin: 0;
  padding: 0 $spacing-sm;
  font-size: $typography-font-size-base;
  line-height: $component-input-height;
  border-radius: $border-radius-full;
  background: $color-identity-dna-bone;
  color: $color-identity-dna-pine;
}
.policy-state .policy-tab { flex: none; }
.policy-tab.is-active {
  background: $color-identity-dna-pine;
  color: $color-identity-dna-bone;
}
.policy-meta, .policy-copy, .policy-heading {
  display: block;
  margin-bottom: $spacing-sm;
}
.policy-meta {
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-base;
}
.policy-copy { font-size: $typography-font-size-md; }
.policy-heading {
  margin-top: $spacing-xl;
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-h2;
}
.policy-state {
  min-height: 100vh;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: $spacing-md;
  background: $color-bg-page;
  color: $color-identity-dna-pine;
}

.policy-title {
  font-family: $typography-font-family-serif;
  font-size: $typography-font-size-h2;
}

.policy-hint {
  color: $color-identity-dna-ink-bone;
  font-size: $typography-font-size-base;
}

.policy-retry {
  margin: $spacing-md 0 0;
  padding: 0 $spacing-xl;
  line-height: $component-input-height;
  border-radius: $border-radius-full;
  background: $color-identity-dna-pine;
  color: $color-identity-dna-bone;
  font-size: $typography-font-size-md;
}

.policy-retry::after { border: 0; }
</style>
