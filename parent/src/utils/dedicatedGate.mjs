// 登录页和同意页之间只传递流程状态。身份、同意与名单均来自本次受保护的请求。
export function createParentGate(session, api) {
  let disposed = false
  let retry = null
  let roster = []
  let reselect = null

  function check(version = session.version) {
    if (disposed || session.version !== version) {
      throw Object.assign(new Error("入口已变更"), { code: "SESSION_CHANGED" })
    }
    session.loginIdentity()
  }

  async function ready() {
    const id = session.entry.taskId
    const sid = session.studentId
    const version = session.version
    const others = roster.filter(child => child.id !== sid && !child.album_read_only && session.canChoose(child.id))
    // 只读核验家长已选定的孩子。详情页进入时仍独立取数，绝不缓存预检内容。
    if (id && sid && !session.albumReadOnly && others.length) {
      try {
        const task = await api.fetchTaskDetail(id, { student_id: sid })
        check(version)
        if (task?.data?.id !== id) throw new Error("任务信息不符，请重新核对")
      } catch (err) {
        check(version)
        if (err?.code !== 40300 && err?.code !== 40400) throw err
        reselect = { version, ids: others.map(child => child.id) }
        return { stage: "task-choice", students: others }
      }
    }
    reselect = null
    const destination = session.entry.take()
    return { stage: "ready", url: session.albumEntry || destination || "/pages/index/index" }
  }

  async function open() {
    check()
    reselect = null
    roster = []
    session.setConsent(false)
    if (session.entry.invalid) return { stage: "entry" }
    const reused = !!session.token
    if (!reused) await api.silentLogin()
    let version = session.version
    check(version)
    let policy = (await api.getConsentStatus()).data
    check(version)
    // 40301 后同意页会保留原凭证。只有旧会话明确跨版时才换码一次，不能沿用旧身份的同意。
    const target = policy?.policy_version
    if (reused && session.policyVersion && typeof target === "string" && target.trim() && target !== session.policyVersion) {
      const previousUser = session.user.id
      const renewedVersion = version + 1
      await api.silentLogin()
      // acceptLogin 只换一代。换号要在旧页卸载检查前丢弃原目标，后续新入口则不能碰。
      if (session.version === renewedVersion && session.user?.id !== previousUser) session.entry.clear()
      check(renewedVersion)
      version = renewedVersion
      if (session.policyVersion !== target) return { stage: "policy" }
      policy = (await api.getConsentStatus()).data
      check(version)
    }
    // 与本次签发凭证的政策版本比对。需要同意时，由同意页另行核验包内正文版本。
    if (typeof policy?.policy_version !== "string" || !policy.policy_version.trim() || policy.policy_version !== session.policyVersion) return { stage: "policy" }
    if (policy.consented !== true) return { stage: "consent" }
    session.setConsent(true)
    if (!session.bound) return { stage: "phone" }

    if (session.entry.publicCode) {
      if (session.albumReadOnly) {
        session.setConsent(false)
        return { stage: "entry" }
      }
      try {
        const memberships = (await api.fetchMyKindergartens()).data
        check(version)
        if (!session.entry.matches(memberships)) {
          session.setConsent(false)
          return { stage: "entry" }
        }
      } catch (err) {
        if (session.version === version) session.setConsent(false)
        throw err
      }
    }

    const list = (await api.fetchStudents()).data?.list
    check(version)
    const selected = session.restoreStudents(list)
    roster = list.map(({ id, name, class_name, album_read_only }) => ({ id, name, class_name, album_read_only }))
    if (session.entry.taskId && !session.albumReadOnly) roster = roster.filter(child => !child.album_read_only)
    if (selected) return ready()
    if (!roster.length) return { stage: "empty" }
    return { stage: "choose", students: roster }
  }

  async function choose(id) {
    const version = session.version
    check(version)
    if (reselect) {
      check(reselect.version)
      if (!reselect.ids.includes(id)) throw new Error("请重新选择孩子")
    }
    if (!session.canChoose(id) || !roster.some(child => child.id === id)) throw new Error("请重新选择孩子")
    let current
    try {
      current = await session.confirmStudent(id, api)
    } catch (err) {
      // 名单展示和确认之间关系可能已变。只重新核对身份、同意与名单，不重放切换。
      if (err?.code !== 40300) throw err
      check(version)
      if (session.isAlbumStudent(id)) throw err
      session.forgetStudent()
      return open()
    }
    check(version)
    session.choose(id, current)
    return ready()
  }

  function canRetryBinding() {
    return !!retry && !disposed && retry.version === session.version && !session.bound && session.consented
  }

  async function submit(operation) {
    check(operation.version)
    let result
    try {
      result = await api.bindParentPhone(operation.code, { publicCode: operation.publicCode })
    } catch (err) {
      check(operation.version)
      // 仅网络超时允许再次提交同一请求。授权码仅留在当前登录页闭包。
      if (Number(err?.code) === 40900) {
        session.rejectLoginConflict()
      } else if (/timeout|超时/i.test(err?.errMsg || "")) {
        retry = operation
      } else if (!Number(err?.code) || Number(err.code) >= 50000 || Number(err.statusCode) >= 500) {
        // 查询已绑定身份比重放手机号授权更可靠。重新取得微信码由家长主动触发。
        session.discardPendingLogin()
        return { stage: "check-binding" }
      }
      throw err
    }
    check(operation.version)
    const list = result?.data?.kindergartens
    if (!Array.isArray(list) || list.length !== 1 || list[0]?.kindergarten_id !== session.loginIdentity().kindergarten_id) {
      throw new Error("请联系园所管理员核实微信身份")
    }
    session.acceptLogin(result.data, true)
    return open()
  }

  return {
    open, choose, canRetryBinding,
    async returnToTasks() {
      if (!reselect || !session.consented || !session.studentId || session.albumReadOnly) throw new Error("请重新核对")
      check(reselect.version)
      session.entry.clear()
      reselect = null
      return { stage: "ready", url: "/pages/tasks/index" }
    },
    async navigate(result, launch) {
      const version = session.version
      check(version)
      const url = result.stage === "consent" ? "/pages/auth/consent" : result.url
      try {
        await new Promise((resolve, reject) => {
          launch({ url, success: resolve, fail: reject })?.then?.(resolve, reject)
        })
      } catch {
        check(version)
        // ready 已消费入口。只能恢复白名单中的业务路径，不能沿用旧孩子参数。
        if (result.stage === "ready") session.entry.remember(url)
        throw Object.assign(new Error("页面打开失败"), { code: "NAVIGATION_FAILED" })
      }
    },
    async bind(code) {
      if (!session.consented || session.bound || !code || canRetryBinding()) throw new Error("请先核对绑定状态")
      return submit({ code, publicCode: session.entry.publicCode, version: session.version })
    },
    async retryBinding() {
      if (!canRetryBinding()) throw new Error("请重新登录")
      const operation = retry
      retry = null
      return submit(operation)
    },
    dispose() {
      disposed = true
      retry = null
      roster = []
      reselect = null
    }
  }
}
