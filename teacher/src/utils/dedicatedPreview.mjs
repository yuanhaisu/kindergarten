// 微信预览可覆盖整个页面栈。旧基础库即使没有关闭接口，也必须继续撤下页面内容。
export function closeTeacherPreview() {
  try { wx.closePreviewImage?.({ fail() {} }) } catch { /* 平台不支持 */ }
}

function unavailable() {
  throw new Error("图片暂不可用，请重新打开")
}
const validId = value => Number.isSafeInteger(value) && value > 0

// 预览时重新取可见记录。只接受同一附件和版本的新签名，不用旧图作为请求失败时的替代。
export async function resolveTeacherPreview(session, { kind, objectId, row, checkinId }, reload) {
  const version = session.version
  session.requireReady(version)
  if (!validId(objectId) || !validId(row?.id)) unavailable()
  const data = (await reload()).data
  session.requireReady(version)
  let url
  if (kind === "notice") {
    if (data?.id !== objectId) unavailable()
    url = data.attachments?.find(file => file.id === row.id)?.file_url
  } else {
    if (!validId(row.media_file_id) || !validId(row.version)) unavailable()
    let item
    if (kind === "task" && data?.task?.id === objectId) {
      item = data.checkins?.list?.find(record => record.id === row.id)
    } else if (kind === "history" && validId(checkinId)) {
      item = data?.items?.find(record => record.id === row.id && record.check_in_id === checkinId)
    }
    if (!item || item.withdrawn_at || item.media_file_id !== row.media_file_id || item.version !== row.version) unavailable()
    url = item.media_url
  }
  if (typeof url !== "string" || !/^https:\/\/[^/\s]+\/\S+$/.test(url)) unavailable()
  return url
}
