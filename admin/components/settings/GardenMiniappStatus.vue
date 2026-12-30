<template>
  <el-card v-if="!hidden" shadow="never" aria-label="本园专属小程序" class="garden-apps">
    <template #header>
      <div class="flex flex-wrap items-center justify-between gap-2">
        <span>本园专属小程序</span>
        <el-button size="small" :loading="loading" @click="load">刷新状态</el-button>
      </div>
    </template>
    <el-skeleton v-if="loading" :rows="2" animated />
    <div v-else-if="apps" class="max-w-3xl space-y-3">
      <div v-for="role in roles" :key="role" class="app-row flex flex-wrap items-center gap-2">
        <span class="shrink-0 font-medium">{{ role === 'teacher' ? '老师端' : '家长端' }}</span>
        <span class="min-w-0 flex-1 basis-20 break-all">{{ apps[role].name || '未登记' }}</span>
        <el-tag :type="apps[role].available ? 'success' : 'info'">{{ apps[role].available ? '可用' : '暂不可用' }}</el-tag>
      </div>
      <p class="text-sm text-text-muted">如需开通或恢复使用，请联系平台核对。</p>
    </div>
    <p v-else role="alert">小程序状态读取失败，请刷新重试。</p>
  </el-card>
</template>

<script setup lang="ts">
import { ref, onMounted } from 'vue'
import { getGardenMiniapps, type GardenMiniapps } from '~/api/kindergarten'

const roles = ['teacher', 'parent'] as const
const apps = ref<GardenMiniapps | null>(null)
const loading = ref(false)
const hidden = ref(false)

async function load() {
  if (loading.value) return
  apps.value = null
  loading.value = true
  try {
    const data = await getGardenMiniapps()
    if (roles.every(role => typeof data?.[role]?.available === 'boolean' && typeof data[role].name === 'string')) {
      apps.value = data
    }
  } catch (error) {
    // 共享园、非在营或无权限时没有专属视图。
    hidden.value = (error as { status?: number })?.status === 403
  } finally {
    loading.value = false
  }
}

onMounted(load)
</script>

<style scoped>
.garden-apps { container-type: inline-size; }
@container (max-width: 210px) {
  .garden-apps :deep(.el-card__header),
  .garden-apps :deep(.el-card__body) { padding-inline: var(--spacing-sm); }
  .app-row { flex-direction: column; align-items: flex-start; }
  .app-row span { flex-basis: auto; }
}
</style>
