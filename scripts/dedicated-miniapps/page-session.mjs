// 仅专属包业务页使用。一次登录结束后，旧页面不能因重试或新登录而恢复。
export function bindPage(session, open, page, runtime) {
  let mounted = true
  const unsubscribe = session.onSessionInvalidated(() => {
    open.value = false
    // setData 只合并本次传入的字段。v-if 不再输出的旧列表和签名也必须撤下。
    // 在 Vue 下一次渲染登录提示之前，清除本页已写入的业务值，保留框架状态。
    const current = page()
    if (!current?.data || !current.setData) return
    const cleared = {}
    for (const [key, value] of Object.entries(current.data)) {
      if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(key) || key === 'r0' || key === 'r1') continue
      cleared[key] = Array.isArray(value) ? [] : typeof value === 'string' ? ''
        : typeof value === 'number' ? 0 : typeof value === 'boolean' ? false : null
    }
    current.setData(cleared)
  })
  return {
    stop() {
      mounted = false
      unsubscribe()
    },
    retry() {
      if (!mounted || open.value) return
      if (!session.retryAuthRedirect(runtime)) session.redirectToAuth(runtime)
    }
  }
}
