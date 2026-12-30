interface Tokens {
  token: string
  refresh_token?: string
}

interface Session {
  getSessionVersion?(): number
  ownsSession?(): boolean
  getRefreshToken(): string | null
  saveTokens(tokens: Tokens): void
  clearSession(): void
  redirectToLogin(): void
}

// 登录代次绑定操作人。正常续期不换操作人，另用本地轮次判断旧 401 能否结束登录。
export function createSessionRenewal(
  domain: 'admin' | 'platform',
  session: Session,
  exchange: (token: string, version?: number) => Promise<Tokens>,
  unauthorized: () => Error,
) {
  let revision = 0
  const pending = new Map<number | undefined, Promise<void>>()

  function currentLogin(version?: number) {
    return (version === undefined || version === session.getSessionVersion?.())
      && session.ownsSession?.() !== false
  }

  // 同源页签共用 Cookie。续期和清理按端互斥，拿到锁后重新核对归属。
  // 锁名不包含任何账号或凭据。不支持 Web Locks 的环境仍按当前实例合并并发请求。
  async function exclusive(work: () => Promise<void>) {
    if (typeof navigator !== 'undefined' && navigator.locks) {
      await navigator.locks.request(`kindergarten:${domain}:renewal`, work)
    } else {
      await work()
    }
  }

  function endLogin() {
    session.clearSession()
    session.redirectToLogin()
  }

  function refreshOnce(version?: number, sentRevision?: number): Promise<void> {
    const active = pending.get(version)
    if (active) return active
    // 并发的其他请求已完成续期，原请求可以直接用新凭据重试一次。
    if (sentRevision !== undefined && sentRevision !== revision) return Promise.resolve()
    const next = exclusive(async () => {
      if (!currentLogin(version)) throw unauthorized()
      try {
        const token = session.getRefreshToken()
        if (!token) throw unauthorized()
        const result = await exchange(token, version)
        if (!currentLogin(version) || !result?.token) throw unauthorized()
        session.saveTokens(result)
        revision++
      } catch (err) {
        if (currentLogin(version)) endLogin()
        throw err
      }
    }).finally(() => pending.delete(version))
    pending.set(version, next)
    return next
  }

  async function rejectWithoutReplay(version?: number, sentRevision?: number) {
    // 写操作始终向调用者报告失败。正进行的续期自行负责失效处理。
    if (sentRevision !== revision || pending.has(version)) return
    await exclusive(async () => {
      if (sentRevision === revision && !pending.has(version) && currentLogin(version)) endLogin()
    })
  }

  return { currentLogin, refreshOnce, rejectWithoutReplay, get revision() { return revision } }
}
