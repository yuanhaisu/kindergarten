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
  let ok: boolean | undefined
  try {
    // 仅访问 Cookie 到期时，即使已缓存同意状态，也需借本次查询恢复登录。
    ok = await auth.ensureConsent(!access)
  } catch {
    // 网络异常不阻断导航；服务端 403 会在业务请求时兜底并跳到 /consent。
  }
  if (!auth.ownsSession(version)) {
    // 拦截器在中间件内无法代为跳转，必须由守卫返回登录目标。
    if (auth.wasSessionCleared(version)) {
      return navigateTo({ path: '/login', query: { redirect: to.fullPath } })
    }
    return false
  }
  if (ok === false) {
    return navigateTo({ path: '/consent', query: { redirect: to.fullPath } })
  }
})
