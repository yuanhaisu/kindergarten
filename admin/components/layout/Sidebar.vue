<template>
  <aside
    class="shrink-0 bg-sidebar border-r border-sidebar-hover flex flex-col transition-[width] duration-200"
    :class="collapsed ? 'w-[64px]' : 'w-[250px]'"
  >
    <!-- Logo 区域 -->
    <!-- 塌缩时去掉左右内边距并居中，否则 32px 徽章会被 64px 宽的容器裁掉 -->
    <div
      class="h-16 flex items-center overflow-hidden"
      :class="collapsed ? 'justify-center px-0' : 'px-6'"
    >
      <img
        src="/brand-badge.png"
        alt=""
        class="w-8 h-8 shrink-0 rounded-full"
      >
      <span
        v-if="!collapsed"
        class="ml-3 text-lg font-bold text-text-onBrand whitespace-nowrap"
      >养成星球</span>
    </div>

    <!-- 导航菜单 -->
    <el-scrollbar class="flex-1 px-3">
      <div class="py-4">
        <template v-for="group in visibleGroups" :key="group.label">
          <!-- 分组标签 -->
          <div
            v-if="!collapsed"
            class="text-xs font-semibold text-white/45 px-3 pt-4 pb-2 first:pt-0"
          >
            {{ group.label }}
          </div>
          <div v-else class="h-2" />

          <!-- 菜单项 -->
          <NuxtLink
            v-for="item in group.children"
            :key="item.path"
            :to="item.path"
            class="relative flex items-center h-10 px-3 rounded-lg my-0.5 text-sm no-underline transition-colors"
            :class="[
              collapsed ? 'justify-center' : '',
              isActive(item.path)
                ? 'bg-sidebar-hover text-text-onBrand font-semibold'
                : 'text-white/75 font-medium hover:bg-sidebar-hover',
            ]"
            :title="collapsed ? item.title : ''"
          >
            <!-- 选中项左侧品牌色竖条（DESIGN.md Navigation 段要求） -->
            <span
              v-if="isActive(item.path)"
              class="absolute left-0 top-1/2 h-6 w-[3px] -translate-y-1/2 rounded-full bg-brand-primary"
            />
            <el-icon :size="18" :color="isActive(item.path) ? '#3B82F6' : '#94A3B8'">
              <component :is="item.icon" />
            </el-icon>
            <span v-if="!collapsed" class="ml-3">{{ item.title }}</span>
            <!-- 紧急计数徽标：数字用深色保证对比度，危险色由底色与描边承担 -->
            <span
              v-if="badgeFor(item.path)"
              class="flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full bg-semantic-dangerBg border border-semantic-danger text-xs font-semibold text-text-primary"
              :class="collapsed ? 'absolute top-1 right-1' : 'ml-auto'"
            >
              {{ badgeFor(item.path) }}
            </span>
          </NuxtLink>
        </template>
      </div>
    </el-scrollbar>

    <!-- 底部用户信息 -->
    <div class="border-t border-sidebar-hover px-3 py-4" :class="collapsed ? 'flex justify-center' : ''">
      <div class="flex items-center gap-3" :class="collapsed ? 'justify-center' : ''">
        <div
          class="w-10 h-10 shrink-0 rounded-full bg-sidebar-hover flex items-center justify-center"
        >
          <el-icon :size="16" color="#E2E8F0">
            <UserFilled />
          </el-icon>
        </div>
        <div v-if="!collapsed" class="flex-1 min-w-0">
          <div class="text-sm font-semibold text-text-onBrand truncate">
            {{ auth.user?.nickname || '管理员' }}
          </div>
          <div class="text-xs text-white/55 truncate">
            {{ (auth.user && 'role' in auth.user && auth.user.role) || '系统管理员' }}
          </div>
        </div>
        <button
          v-if="!collapsed"
          class="shrink-0 w-8 h-8 flex items-center justify-center rounded-lg text-white/55 hover:bg-sidebar-hover hover:text-text-onBrand"
          @click="goSettings"
        >
          <el-icon :size="18"><Setting /></el-icon>
        </button>
      </div>
    </div>
  </aside>
</template>

<script setup lang="ts">
import { Setting, UserFilled } from '@element-plus/icons-vue'
import { ADMIN_MENU_GROUPS, matchMenuByPath } from '~/constants/menus'

const route = useRoute()
const app = useAppStore()
const auth = useAuthStore()
const perm = usePermissionStore()
const pickupAlert = usePickupAlertStore()
const router = useRouter()

const collapsed = computed(() => app.sidebarCollapsed)

/** 紧急计数只挂在对应业务入口上，不污染其他菜单项 */
function badgeFor(path: string): number {
  if (path === '/pickup') return pickupAlert.count
  return 0
}

const visibleGroups = computed(() =>
  ADMIN_MENU_GROUPS
    .map((g) => ({
      ...g,
      children: g.children.filter((m) => !m.permission || perm.can(m.permission)),
    }))
    .filter((g) => g.children.length > 0),
)

function isActive(path: string) {
  // 与标题/面包屑共用最长前缀匹配：/settings/dict 只亮「字典管理」，不双亮「基础设置」
  return matchMenuByPath(route.path)?.path === path
}

function goSettings() {
  router.push('/settings')
}
</script>
