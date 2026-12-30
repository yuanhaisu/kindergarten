// 仅专属包业务页使用。一次登录结束后，旧页面不能因重试或新登录而恢复。
export function bindPage(session, open, page, runtime, photo, taskId) {
  let mounted = true
  let visible = true
  let denied = false
  let previewAttempt = 0
  const version = session.version

  // 微信原生预览不属于页面栈。私有图只在原页面、原会话和原孩子仍有效时显示。
  function closePhoto() {
    previewAttempt++
    if (photo) photo.value = ''
  }
  const stopMedia = photo && session.onMediaInvalidated?.(closePhoto)
  const stopTask = taskId && session.onTaskInvalidated(id => {
    if (id === taskId()) {
      denied = true
      closePhoto()
    }
  })
  const unsubscribe = session.onSessionInvalidated(() => {
    open.value = false
    closePhoto()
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
  function canPreview() {
    return photo && mounted && visible && !denied && open.value && version === session.version &&
      session.consented && session.bound
  }
  function preview({ urls, current }) {
    if (!canPreview() || !Array.isArray(urls) || urls.length !== 1) return
    const url = urls[0]
    if (typeof url === 'string' && url && (!current || current === url)) photo.value = url
  }
  return {
    preview,
    beginPreview() {
      // 异步取图前登记这次点击。前后台切换、关闭或另一次点击后，旧应答不再可用。
      if (!canPreview()) return () => {}
      const attempt = ++previewAttempt
      return options => {
        if (previewAttempt === attempt) preview(options)
      }
    },
    closePhoto,
    hide() {
      visible = false
      closePhoto()
    },
    show() { visible = true },
    stop() {
      mounted = false
      closePhoto()
      stopMedia?.()
      stopTask?.()
      unsubscribe()
    },
    retry() {
      if (!mounted || open.value) return
      if (!session.retryAuthRedirect(runtime)) session.redirectToAuth(runtime)
    }
  }
}
