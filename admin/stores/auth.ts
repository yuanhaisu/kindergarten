import { defineStore } from 'pinia'
import type { AuthUser, LoginResult } from '~/types/api'
import {
  ADMIN_REFRESH_COOKIE,
  ADMIN_TOKEN_COOKIE,
  ADMIN_TOKEN_MAX_AGE,
  buildAuthCookieOptions,
} from '~/utils/authCookie'

export const useAuthStore = defineStore('auth', () => {
  const user = ref<AuthUser | null>(null)
  const refreshTokenValue = useCookie<string | null>(
    ADMIN_REFRESH_COOKIE,
    buildAuthCookieOptions(),
  )

  // 隐私政策同意状态：登录响应先给一次，路由守卫再用 /common/consent 校准。
  const consentRequired = ref(false)
  const currentPolicyVersion = ref('')
  const consentChecked = ref(false)

  // 同页换账号或退出后，上一轮登录发出的请求可能仍在途中。正常续期不改变登录代次。
  const sessionVersion = ref(0)
  function resetProfile() {
    sessionVersion.value++
    usePermissionStore().reset()
  }

  function setSession(data: LoginResult) {
    resetProfile()
    const token = useCookie<string | null>(
      ADMIN_TOKEN_COOKIE,
      buildAuthCookieOptions({ maxAge: ADMIN_TOKEN_MAX_AGE }),
    )
    token.value = data.token
    refreshTokenValue.value = data.refresh_token
    user.value = data.user
    consentRequired.value = Boolean(data.consent_required)
    currentPolicyVersion.value = data.current_policy_version || ''
    consentChecked.value = false
  }

  function clearSession() {
    resetProfile()
    const token = useCookie<string | null>(ADMIN_TOKEN_COOKIE, buildAuthCookieOptions())
    token.value = null
    refreshTokenValue.value = null
    user.value = null
    consentRequired.value = false
    currentPolicyVersion.value = ''
    consentChecked.value = false
  }

  async function fetchProfile() {
    const version = sessionVersion.value
    const { getUserProfile } = await import('~/api/common')
    if (version !== sessionVersion.value) return
    const profile = await getUserProfile()
    if (version !== sessionVersion.value) return
    user.value = profile
    // 服务端下发的权限码同步进权限 store（菜单过滤与路由守卫唯一数据源）
    const codes = (profile.roles || [])
      .filter((r) => r.role === 'admin')
      .flatMap((r) => r.permissions || [])
    usePermissionStore().setCodes(codes)
  }

  /** 返回 true 表示已同意当前政策。force 用于政策更新后重新校准。 */
  async function ensureConsent(force = false): Promise<boolean> {
    if (!force && consentChecked.value) return !consentRequired.value
    const version = sessionVersion.value
    const { getConsentStatus } = await import('~/api/consent')
    if (version !== sessionVersion.value) return false
    const status = await getConsentStatus()
    if (version !== sessionVersion.value) return false
    consentChecked.value = true
    currentPolicyVersion.value = status.policy_version || currentPolicyVersion.value
    consentRequired.value = !status.consented
    return !consentRequired.value
  }

  function markConsented(status: { policy_version?: string }) {
    consentRequired.value = false
    consentChecked.value = true
    if (status?.policy_version) currentPolicyVersion.value = status.policy_version
  }

  return {
    user,
    sessionVersion,
    // 续期拦截器与登出需要直接读取/清理 refresh Cookie
    refreshTokenValue,
    consentRequired,
    currentPolicyVersion,
    setSession,
    clearSession,
    fetchProfile,
    ensureConsent,
    markConsented,
  }
})
