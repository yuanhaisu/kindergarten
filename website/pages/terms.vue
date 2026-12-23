<script setup lang="ts">
import { policyDocuments, site } from '~/content/site'

const canonical = `${site.siteUrl}/terms`
const description = '养成星球软件服务的适用范围、账号与园所责任、服务变更与争议解决。'

useHead({
  title: '服务条款 · 养成星球',
  link: [{ rel: 'canonical', href: canonical }],
  meta: [
    { name: 'description', content: description },
    { property: 'og:url', content: canonical },
    { property: 'og:title', content: '服务条款 · 养成星球' },
    { property: 'og:description', content: description },
    { property: 'og:site_name', content: site.name },
  ],
})

const entity = computed(() => site.legalEntity || '（主体名称待补充）')
const doc = policyDocuments.terms
</script>

<template>
  <div class="site">
    <SiteNav />

    <main class="legal">
      <div class="container legal__inner">
        <NuxtLink to="/" class="legal__back">← 返回首页</NuxtLink>

        <h1>{{ doc.title }}</h1>
        <p class="legal__meta">
          服务提供方：{{ entity }}　·　生效日期：{{ site.policyEffectiveDate }}　·　版本：{{ site.policyVersion }}{{ site.legalDraft ? '（初稿）' : '' }}
        </p>

        <LegalSections :document="doc" />

        <p v-if="site.legalDraft" class="legal__draft">
          本文本为初稿，正式上线前将由法务复核，并按备案主体信息补全。
        </p>
      </div>
    </main>

    <SiteFooter />
  </div>
</template>
