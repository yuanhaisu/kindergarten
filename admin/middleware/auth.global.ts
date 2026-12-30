export default defineNuxtRouteMiddleware(async (to) => {
  // 平台方是独立信任域：/platform/* 由 platform-auth.global.ts 守着。
  if (to.path.startsWith('/platform')) return
  if (to.path === '/login') return
  const auth = useAuthStore()
  if (!auth.ownsSession()) return false
  const access = auth.getAccessToken()
  if (!access && !auth.getRefreshToken()) {
    return navigateTo({ path: '/login', query: { redirect: to.fullPath } })
  }
  // 阻断页自身不再做同意检查，避免循环。
  if (to.path === '/consent') return

  const version = auth.sessionVersion
  try {
    // 仅访问 Cookie 到期时，即使已缓存同意状态，也需借本次查询恢复登录。
    const ok = await auth.ensureConsent(!access)
    if (!auth.ownsSession(version)) return false
    if (!ok) {
      return navigateTo({ path: '/consent', query: { redirect: to.fullPath } })
    }
  } catch {
    if (!auth.ownsSession(version)) return false
    // 网络异常不阻断导航；服务端 403 会在业务请求时兜底并跳到 /consent。
  }
})
