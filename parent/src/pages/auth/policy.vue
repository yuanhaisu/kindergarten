<script setup>
/**
 * 政策全文：家长端非个人号，可用 web-view 打开官网。
 * 老师端个人号不支持 web-view，不使用此页面（改用摘要 + 复制链接）。
 */
import { ref } from "vue"
import { onLoad } from "@dcloudio/uni-app"
import config from "@/config/env"

const src = ref("")

onLoad((query) => {
  // 三份文档同版：privacy / minor / terms。兼容旧入口的 type 参数。
  const doc = query?.doc || query?.type
  const type = doc === "terms" || doc === "minor" ? doc : "privacy"
  src.value = `${config.siteURL}/${type}`
})
</script>

<template>
  <web-view v-if="src" :src="src" />
</template>
