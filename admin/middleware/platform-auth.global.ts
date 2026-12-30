import { usePlatformAuthStore } from '~/stores/platformAuth'

export default defineNuxtRouteMiddleware((to) => {
  // 园所后台的全局守卫先跑；这里只管平台路由树。
  if (!to.path.startsWith('/platform')) return
  if (to.path === '/platform/login') return
  const auth = usePlatformAuthStore()
  if (!auth.ownsSession()) return false
  if (!auth.getAccessToken() && !auth.getRefreshToken()) {
    return navigateTo({ path: '/platform/login', query: { redirect: to.fullPath } })
  }
})
