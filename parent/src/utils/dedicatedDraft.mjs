// 仅专属包固定编辑页打开时的身份和孩子。相册或相机可能触发 onHide，
// 直到真正卸载或这次选择失效才撤销草稿。切回同一孩子不能恢复旧操作。
export function bindParentDraft(session, onUnload, clearDraft) {
  if (!session) return () => true

  const { version, studentId } = session
  let closed = false
  const close = () => {
    if (closed) return
    closed = true
    unsubscribe()
    clearDraft()
  }
  const unsubscribe = session.onMediaInvalidated(close)
  onUnload(close)

  return (sid = studentId) => !closed && !!studentId && session.version === version &&
    session.studentId === studentId && Number(sid) === studentId &&
    session.consented && session.bound && !session.albumReadOnly
}
