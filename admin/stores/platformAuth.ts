import { defineStore } from 'pinia'
import type { PlatformAuthTokens } from '~/api/platform/types'
import { sameSession, sessionCookies, type SessionCookies } from '~/utils/sessionCookies'

export const usePlatformAuthStore = defineStore('platform-auth', () => {
  const sessionVersion = ref(0)
  // 凭据只保留在当前 Pinia 实例的闭包，不能进入可序列化状态或跨页共享。
  let owned: SessionCookies | null = sessionCookies('platform')

  function ownsSession(version = sessionVersion.value) {
    if (version !== sessionVersion.value || !owned) return false
    const current = sessionCookies('platform')
    if (sameSession(owned, current)) {
      owned = current
      return true
    }
    owned = null
    sessionVersion.value++
    ElMessage.warning('平台登录状态已变化，请刷新页面并核对操作账号。')
    return false
  }

  function setSession(data: PlatformAuthTokens, version = sessionVersion.value) {
    if (!ownsSession(version)) return false
    owned = sessionCookies('platform', { token: data.token, refresh_token: data.refresh_token || null })
    // 显示名沿用顶部菜单的存储，只作展示，不参与认证。
    if (data.admin) localStorage.setItem('platform_user_name', data.admin.name || data.admin.username)
    else localStorage.removeItem('platform_user_name')
    sessionVersion.value++
    return true
  }

  function saveTokens(data: PlatformAuthTokens) {
    if (!owned || !ownsSession()) return
    owned = sessionCookies('platform', {
      token: data.token,
      refresh_token: data.refresh_token || owned.refresh_token,
    })
  }

  function clearSession(version = sessionVersion.value) {
    if (!ownsSession(version)) return false
    owned = sessionCookies('platform', { token: null, refresh_token: null })
    localStorage.removeItem('platform_user_name')
    sessionVersion.value++
    return true
  }

  return {
    sessionVersion,
    ownsSession,
    getAccessToken: () => owned?.token ?? null,
    getRefreshToken: () => owned?.refresh_token ?? null,
    setSession,
    saveTokens,
    clearSession,
  }
})
