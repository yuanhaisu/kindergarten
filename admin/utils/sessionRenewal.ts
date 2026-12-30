export type SessionDomain = 'admin' | 'platform'

const localLocks = new Map<SessionDomain, Promise<void>>()

// 自动续期、被拒后的清理和主动退出使用同一把锁。锁名不包含账号或凭据。
// 不支持 Web Locks 时只协调当前页。每个操作仍需在进入后重新判断登录归属。
export async function withSessionLock(domain: SessionDomain, work: () => Promise<void>): Promise<void> {
  if (typeof navigator !== 'undefined' && navigator.locks) {
    await navigator.locks.request(`kindergarten:${domain}:renewal`, work)
    return
  }
  const previous = localLocks.get(domain)
  const task = previous ? previous.then(work, work) : work()
  const next = task.finally(() => {
    if (localLocks.get(domain) === next) localLocks.delete(domain)
  })
  localLocks.set(domain, next)
  return next
}

// 登录与本人改密的 HTTP 响应到达时，另一页可能仍在续期或退出。
// 仅把最后的归属检查和同步写入排队，网络请求和后续路由均在锁外。
export async function commitSessionChange(
  domain: SessionDomain,
  session: { ownsSession(version: number): boolean },
  version: number,
  write: () => boolean,
): Promise<boolean> {
  let committed = false
  await withSessionLock(domain, async () => {
    if (session.ownsSession(version)) committed = write()
  })
  return committed
}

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
  domain: SessionDomain,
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

  function endLogin() {
    session.clearSession()
    session.redirectToLogin()
  }

  function refreshOnce(version?: number, sentRevision?: number): Promise<void> {
    const active = pending.get(version)
    if (active) return active
    // 并发的其他请求已完成续期，原请求可以直接用新凭据重试一次。
    if (sentRevision !== undefined && sentRevision !== revision) return Promise.resolve()
    const next = withSessionLock(domain, async () => {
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
    await withSessionLock(domain, async () => {
      if (sentRevision === revision && !pending.has(version) && currentLogin(version)) endLogin()
    })
  }

  return { currentLogin, refreshOnce, rejectWithoutReplay, get revision() { return revision } }
}
