<template>
  <el-button type="primary" plain @click="open">打开试讲图册</el-button>
  <dialog
    ref="book" @close="openNow = false" aria-labelledby="story-caption" class="m-auto w-11/12 max-w-5xl rounded-xl border border-platform-borderLight bg-white p-0 text-platform-textPrimary shadow-lg"
    @keydown.left.prevent="go(index - 1)" @keydown.right.prevent="go(index + 1)"
  >
    <template v-if="openNow && slide">
      <header class="flex items-center justify-between gap-3 border-b border-platform-borderLight px-5 py-3">
        <div class="flex items-center gap-3">
          <img v-if="logo" class="h-10 w-16 object-contain" :src="logo" alt="桃园幼儿园">
          <div>
            <h3 id="story-caption" class="font-semibold">中一班的六个教学日</h3>
            <p class="text-xs text-platform-textMuted">内部试讲 · 虚构故事与 AI 配图</p>
          </div>
        </div>
        <el-button autofocus @click="close">关闭</el-button>
      </header>
      <div class="grid items-center md:grid-cols-3" aria-live="polite">
        <div class="flex aspect-[3/2] items-center justify-center bg-platform-borderLight md:col-span-2">
          <img v-if="!failed" :key="slide.Key" class="h-full w-full object-contain" :src="slide.Image" :alt="slide.Title" @error="failed = true">
          <p v-else role="alert" class="p-6 text-sm">图片暂时无法加载。请关闭图册，重新检查素材。</p>
        </div>
        <div class="p-5 md:p-7">
          <p class="text-sm font-medium text-platform-brand">{{ slide.Key }} · {{ slide.Children.map(id => names[id] || id).join('、') }}</p>
          <h4 class="mt-2 text-xl font-semibold leading-snug">{{ slide.Title }}</h4>
          <p class="mt-4 text-base leading-7">{{ slide.Body }}</p>
          <p v-if="slide.Children.length > 1" class="mt-4 text-xs leading-5 text-platform-textMuted">合影仅作试讲。老师需确认所有出镜幼儿。</p>
        </div>
      </div>
      <footer class="flex flex-wrap items-center justify-between gap-3 border-t border-platform-borderLight px-5 py-4">
        <span class="text-sm tabular-nums text-platform-textMuted">第 {{ index + 1 }} 张，共 {{ slides.length }} 张</span>
        <div class="flex items-center gap-2">
          <el-button :disabled="index === 0" @click="go(index - 1)">上一张</el-button>
          <el-button type="primary" @click="go(index + 1 === slides.length ? 0 : index + 1)">{{ index + 1 === slides.length ? '回到开头' : '下一张' }}</el-button>
        </div>
      </footer>
    </template>
  </dialog>
</template>

<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'

const props = defineProps<{
  slides: Array<{ Key: string, Title: string, Body: string, Image: string, Children: string[] }>
  names: Record<string, string>
  logo?: string
}>()
const book = ref<HTMLDialogElement>()
const index = ref(0)
const openNow = ref(false)
const failed = ref(false)
const slide = computed(() => props.slides[index.value])
function go(target: number) {
  if (target < 0 || target >= props.slides.length) return
  index.value = target
  failed.value = false
}
async function open() {
  go(0)
  openNow.value = true
  await nextTick()
  book.value?.showModal()
}
function close() {
  book.value?.close()
  openNow.value = false
}
</script>
