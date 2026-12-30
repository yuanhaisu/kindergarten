import { defineStore } from 'pinia'
import type { AuthUser, LoginResult } from '~/types/api'
import { sameSession, sessionCookies, type SessionCookies } from '~/utils/sessionCookies'

export const useAuthStore = defineStore('auth', () => {
  const user = ref<AuthUser | null>(null)
  // 刷新页面时从当前 Cookie 初始化。旧页签失去归属后不自动接管新登录。
  let owned: SessionCookies | null = sessionCookies('admin')

  // 隐私政策同意状态：登录响应先给一次，路由守卫再用 /common/consent 校准。
  const consentRequired = ref(false)
  const currentPolicyVersion = ref('')
  const consentChecked = ref(false)

  // 同页换账号或退出后，上一轮登录发出的请求可能仍在途中。正常续期不改变登录代次。
  const sessionVersion = ref(0)
  function resetProfile() {
    sessionVersion.value++
    usePermissionStore().reset()
    user.value = null
    consentRequired.value = false
    currentPolicyVersion.value = ''
    consentChecked.value = false
  }

  function ownsSession(version = sessionVersion.value) {
    if (version !== sessionVersion.value || !owned) return false
    const current = sessionCookies('admin')
    if (sameSession(owned, current)) {
      owned = current
      return true
    }
    owned = null
    resetProfile()
    ElMessage.warning('登录状态已变化，请刷新页面并核对账号和园所。')
    return false
  }

  function setSession(data: LoginResult) {
    if (!ownsSession()) return false
    resetProfile()
    owned = sessionCookies('admin', { token: data.token, refresh_token: data.refresh_token })
    user.value = data.user
    consentRequired.value = Boolean(data.consent_required)
    currentPolicyVersion.value = data.current_policy_version || ''
    return true
  }

  function saveTokens(data: { token: string; refresh_token?: string }) {
    if (!owned || !ownsSession()) return
    owned = sessionCookies('admin', {
      token: data.token,
      refresh_token: data.refresh_token || owned.refresh_token,
    })
  }

  function clearSession() {
    if (!ownsSession()) return false
    resetProfile()
    owned = sessionCookies('admin', { token: null, refresh_token: null })
    return true
  }

  function wasSessionCleared(version: number) {
    // 归属丢失时 owned 为 null。同页清理后还要确认 Cookie 没被其他页签接管。
    return sessionVersion.value === version + 1
      && owned !== null
      && owned.token === null
      && owned.refresh_token === null
      && sameSession(owned, sessionCookies('admin'))
  }

  async function fetchProfile() {
    const version = sessionVersion.value
    const { getUserProfile } = await import('~/api/common')
    if (!ownsSession(version)) return
    const profile = await getUserProfile()
    if (!ownsSession(version)) return
    user.value = profile
    // 服务端下发的权限码同步进权限 store（菜单过滤与路由守卫唯一数据源）
    const codes = (profile.roles || [])
      .filter((r) => r.role === 'admin')
      .flatMap((r) => r.permissions || [])
    usePermissionStore().setCodes(codes)
  }

  /** 返回 true 表示已同意当前政策。force 用于政策更新后重新校准。 */
  async function ensureConsent(force = false): Promise<boolean> {
    if (!ownsSession()) return false
    if (!force && consentChecked.value) return !consentRequired.value
    const version = sessionVersion.value
    const { getConsentStatus } = await import('~/api/consent')
    if (!ownsSession(version)) return false
    const status = await getConsentStatus()
    if (!ownsSession(version)) return false
    consentChecked.value = true
    currentPolicyVersion.value = status.policy_version || currentPolicyVersion.value
    consentRequired.value = !status.consented
    return !consentRequired.value
  }

  function markConsented(status: { policy_version?: string }) {
    if (!ownsSession()) return
    consentRequired.value = false
    consentChecked.value = true
    if (status?.policy_version) currentPolicyVersion.value = status.policy_version
  }

  return {
    user,
    sessionVersion,
    ownsSession,
    getAccessToken: () => owned?.token ?? null,
    getRefreshToken: () => owned?.refresh_token ?? null,
    saveTokens,
    consentRequired,
    currentPolicyVersion,
    setSession,
    clearSession,
    wasSessionCleared,
    fetchProfile,
    ensureConsent,
    markConsented,
  }
})
