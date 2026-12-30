import { defineStore } from 'pinia'
import { effectScope } from 'vue'
import type { AuthUser, LoginResult } from '~/types/api'
import {
  ADMIN_REFRESH_COOKIE,
  ADMIN_TOKEN_COOKIE,
  ADMIN_TOKEN_MAX_AGE,
  buildAuthCookieOptions,
} from '~/utils/authCookie'

type SessionCookies = { token: string | null; refresh_token: string | null }

// 每次读取浏览器此刻的值。Nuxt 的 Cookie ref 会异步接收其他页签的更新，
// 不能把 ref 当作登录快照，也不能给每个请求留下永久监听器。
function sessionCookies(next?: SessionCookies): SessionCookies {
  const scope = effectScope()
  try {
    return scope.run(() => {
      const access = useCookie<string | null>(
        ADMIN_TOKEN_COOKIE,
        buildAuthCookieOptions({ maxAge: ADMIN_TOKEN_MAX_AGE }),
      )
      const refresh = useCookie<string | null>(ADMIN_REFRESH_COOKIE, buildAuthCookieOptions())
      if (next) {
        access.value = next.token
        refresh.value = next.refresh_token
      }
      return { token: access.value ?? null, refresh_token: refresh.value ?? null }
    })!
  } finally {
    scope.stop()
  }
}

export const useAuthStore = defineStore('auth', () => {
  const user = ref<AuthUser | null>(null)
  // 刷新页面时从当前 Cookie 初始化。旧页签失去归属后不自动接管新登录。
  let owned: SessionCookies | null = sessionCookies()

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
    const current = sessionCookies()
    if (current.refresh_token === owned.refresh_token) {
      if (current.token === owned.token) return true
      // 浏览器清除到期的访问 Cookie 时，仍可用同一份续期凭证恢复。
      if (!current.token && current.refresh_token) {
        owned = current
        return true
      }
    }
    owned = null
    resetProfile()
    ElMessage.warning('登录状态已变化，请刷新页面并核对账号和园所。')
    return false
  }

  function setSession(data: LoginResult) {
    if (!ownsSession()) return
    resetProfile()
    owned = sessionCookies({ token: data.token, refresh_token: data.refresh_token })
    user.value = data.user
    consentRequired.value = Boolean(data.consent_required)
    currentPolicyVersion.value = data.current_policy_version || ''
  }

  function saveTokens(data: { token: string; refresh_token?: string }) {
    if (!owned || !ownsSession()) return
    owned = sessionCookies({
      token: data.token,
      refresh_token: data.refresh_token || owned.refresh_token,
    })
  }

  function clearSession() {
    if (!ownsSession()) return
    resetProfile()
    owned = sessionCookies({ token: null, refresh_token: null })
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
    fetchProfile,
    ensureConsent,
    markConsented,
  }
})
