<script setup lang="ts">
import type { PolicyDocument } from '~/content/site'

defineProps<{ document: PolicyDocument }>()
</script>

<template>
  <p v-if="document.lede">{{ document.lede }}</p>
  <section v-for="section in document.sections" :key="section.heading" class="legal__section">
    <h2>{{ section.heading }}</h2>
    <p v-for="(paragraph, index) in section.paragraphs || []" :key="`p-${index}`">
      {{ paragraph }}
    </p>
    <ul v-if="section.items?.length">
      <li v-for="(item, index) in section.items" :key="`li-${index}`">{{ item }}</li>
    </ul>
    <p v-for="(paragraph, index) in section.paragraphsAfter || []" :key="`pa-${index}`">
      {{ paragraph }}
    </p>
  </section>
</template>
