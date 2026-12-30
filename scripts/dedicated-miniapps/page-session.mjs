// 仅专属包业务页使用。一次登录结束后，旧页面不能因重试或新登录而恢复。
export function bindPage(session, open, page, runtime, photo, taskId, detail) {
  const detailEpoch = detail?.epoch
  let mounted = true
  let visible = true
  let denied = false
  let previewAttempt = 0
  let version = session.version
  let renderId = 0

  // 微信原生预览不属于页面栈。私有图只在原页面、原会话和原孩子仍有效时显示。
  function closePhoto() {
    previewAttempt++
    if (photo) photo.value = ''
  }
  // 默认锁定挂载版本。仅显式接入的家长任务页可在新的详情提交成功后更换版本。
  function clearDetail() {
    closePhoto()
    if (detailEpoch) detailEpoch.value = ''
  }
  function invalidateMedia() {
    clearDetail()
    if (!detail || !mounted || !open.value) return
    // 只在换孩时重置原详情。先清除 Vue 的旧值，防止下一帧写回已经隐去的图片地址。
    try {
      detail.reset()
    } finally {
      // 取消上传提示等平台操作即便抛错，也要撤下已经投递的图片地址。
      clearBusinessData(true)
    }
  }
  let stopMedia = photo && session.onMediaInvalidated?.(invalidateMedia)
  function confirmDetail(sid) {
    if (!detailEpoch || !mounted || !visible || !open.value || !session.consented ||
        !session.bound || !sid || sid !== session.studentId) return
    if (version !== session.version) {
      // 换孩会清空一次性媒体订阅。不要在清空过程中重新订阅。
      stopMedia?.()
      stopMedia = session.onMediaInvalidated(invalidateMedia)
      version = session.version
    }
    closePhoto()
    detailEpoch.value = 'v' + ++renderId
  }
  const stopTask = taskId && session.onTaskInvalidated(id => {
    if (id === taskId()) {
      denied = true
      closePhoto()
    }
  })
  const unsubscribe = session.onSessionInvalidated(() => {
    open.value = false
    closePhoto()
    clearBusinessData(false)
  })
  function clearBusinessData(changingStudent) {
    // setData 只合并本次传入的字段。v-if 不再输出的旧列表和签名也必须撤下。
    // 身份失效时撤下所有业务值，正常换孩保留条件开关，避免误显登录提示。
    const current = page()
    if (!current?.data || !current.setData) return
    const cleared = {}
    for (const [key, value] of Object.entries(current.data)) {
      if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(key) || key === 'r0' || key === 'r1') continue
      if (changingStudent && typeof value === 'boolean') continue
      cleared[key] = Array.isArray(value) ? [] : typeof value === 'string' ? ''
        : typeof value === 'number' ? 0 : typeof value === 'boolean' ? false : null
    }
    current.setData(cleared)
  }
  function canPreview() {
    return photo && mounted && visible && !denied && open.value && version === session.version &&
      session.consented && session.bound
  }
  function preview({ urls, current }, event) {
    if (detailEpoch && (!detailEpoch.value || event?.currentTarget?.dataset?.dmpEpoch !== detailEpoch.value)) return
    if (!canPreview() || !Array.isArray(urls) || urls.length !== 1) return
    const url = urls[0]
    if (typeof url === 'string' && url && (!current || current === url)) photo.value = url
  }
  return {
    preview,
    confirmDetail,
    clearDetail,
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
      if (detailEpoch?.value) detailEpoch.value = 'v' + ++renderId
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
