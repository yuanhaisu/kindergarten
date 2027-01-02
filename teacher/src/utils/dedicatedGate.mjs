// 匿名接收者只能查同园目标。任务和老师身份均不交给公开接口，家长端自行验权。
export async function parentNavigation(session, fetchTarget) {
  const version = session.version
  const id = session.entry.taskId
  if (!id || session.bound) throw new Error("任务链接无效")
  const result = await fetchTarget(session.identity())
  session.check(version)
  const target = result?.data?.parent_app_id
  if (result?.code !== 0 || !target || target !== session.app.peer_app_id || Object.keys(result.data).length !== 1) {
    throw new Error("本园家长端暂不可用")
  }
  return { appId:target, path:"/pages/tasks/detail?id=" + id,
    envVersion:session.app.environment === "production" ? "release" : "trial" }
}

export function createTeacherGate(session, api) {
  let retry = null
  let policyRetryVersion = null
  let closed = false
  function check(version) {
    if (closed) throw Object.assign(new Error("页面已退出"), { code:"SESSION_CHANGED" })
    session.check(version)
  }

  async function open() {
    check()
    if (session.entry.invalid) return { stage:"invalid" }
    if (session.entry.taskId) return { stage:"relay" }
    if (retry?.version === session.version) return { stage:"timeout" }
    if (!session.token) await api.silentLogin({}, check)
    const version = session.version
    check(version)
    const status = (await api.getConsentStatus()).data
    check(version)
    if (!status?.policy_version || status.policy_version !== session.policy) {
      // 换版后旧凭证、待消费邀请和待重试绑定一起失效。
      session.clear()
      retry = null
      policyRetryVersion = session.version
      return { stage:"policy" }
    }
    if (status.consented !== true) return { stage:"consent" }
    session.consent(status.policy_version)
    if (session.bound) return { stage:"ready", url:session.entry.url }
    if (!session.invite) return { stage:"invite" }
    return submit({ version, code:session.invite })
  }

  async function submit(operation) {
    check(operation.version)
    let result
    try {
      result = await api.bindInvite(operation.code)
    } catch (err) {
      check(operation.version)
      if (/timeout|超时/i.test(err?.errMsg || "")) {
        retry = operation
        return { stage:"timeout" }
      }
      session.clear()
      throw err
    }
    check(operation.version)
    try {
      session.accept(result?.data, true)
    } catch (err) {
      // 已提交的写操作无法从无效响应推断成败。丢弃原凭证，重新核对当前微信身份。
      session.clear()
      throw err
    }
    return open()
  }

  return {
    open,
    async recheckPolicy() {
      check(policyRetryVersion)
      policyRetryVersion = null
      return open()
    },
    async retry() {
      const operation = retry
      retry = null
      if (!operation || operation.code !== session.invite) throw new Error("请重新打开邀请")
      return submit(operation)
    },
    dispose() {
      closed = true
      retry = null
    }
  }
}
