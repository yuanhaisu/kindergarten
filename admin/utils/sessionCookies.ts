import { effectScope } from 'vue'
import {
  ADMIN_REFRESH_COOKIE,
  ADMIN_TOKEN_COOKIE,
  ADMIN_TOKEN_MAX_AGE,
  PLATFORM_REFRESH_COOKIE,
  PLATFORM_REFRESH_MAX_AGE,
  PLATFORM_TOKEN_COOKIE,
  PLATFORM_TOKEN_MAX_AGE,
  buildAuthCookieOptions,
} from '~/utils/authCookie'

export type SessionCookies = { token: string | null; refresh_token: string | null }

// 每次读取浏览器此刻的值。Nuxt 的 Cookie ref 会异步接收其他页签的更新，
// 不能把 ref 当作登录快照，也不能给每个请求留下永久监听器。
export function sessionCookies(domain: 'admin' | 'platform', next?: SessionCookies): SessionCookies {
  const platform = domain === 'platform'
  const scope = effectScope()
  try {
    return scope.run(() => {
      const access = useCookie<string | null>(
        platform ? PLATFORM_TOKEN_COOKIE : ADMIN_TOKEN_COOKIE,
        buildAuthCookieOptions({ maxAge: platform ? PLATFORM_TOKEN_MAX_AGE : ADMIN_TOKEN_MAX_AGE }),
      )
      const refresh = useCookie<string | null>(
        platform ? PLATFORM_REFRESH_COOKIE : ADMIN_REFRESH_COOKIE,
        buildAuthCookieOptions({ maxAge: platform ? PLATFORM_REFRESH_MAX_AGE : undefined }),
      )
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

export function sameSession(owned: SessionCookies, current: SessionCookies): boolean {
  // 浏览器清除到期的访问 Cookie 时，仍可用同一份续期凭证恢复。
  return current.refresh_token === owned.refresh_token &&
    (current.token === owned.token || (!current.token && !!current.refresh_token))
}
