// 专属版启动不经过共享邀请码 storage 或共享静默登录。即使冷启动首屏为业务页，
// 也先同步截断其请求，再等微信挂载首屏后替换整个页面栈。
export function createTeacherLifecycle(session, runtime, fetchUser, defer = fn => setTimeout(fn,0)) {
  let firstShow = true
  let offline = false
  function redirect() {
    const version = session.version
    defer(() => {
      if (session.version === version) session.redirectToAuth(runtime)
    })
  }
  function leave() {
    session.clear()
    redirect()
  }
  return {
    launch(options) {
      session.begin(options)
      if (options?.path !== "pages/auth/login") redirect()
    },
    async show(options) {
      if (firstShow) {
        firstShow = false
        return
      }
      if (Object.keys(options?.query || {}).length || options?.referrerInfo?.appId ||
          ["pages/messages/index","pages/notice/index","pages/leave/index"].includes(options?.path)) {
        session.begin(options)
        redirect()
        return
      }
      if (offline || session.retryAuthRedirect(runtime)) return
      if (!session.bound || !session.consented) return
      const version = session.version
      try {
        const res = await fetchUser()
        session.requireReady(version)
        session.updateUser(res.data)
      } catch {
        if (session.version === version) leave()
      }
    },
    network(state) {
      if (state.isConnected === false) {
        offline = true
        if (session.bound) leave()
      } else if (state.isConnected === true && offline) {
        offline = false
        session.retryAuthRedirect(runtime)
      }
    }
  }
}
