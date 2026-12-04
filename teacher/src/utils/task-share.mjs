function withTimeout(promise, ms, message) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error(message)), ms))
  ])
}

function writeBase64File(filePath, base64) {
  return new Promise((resolve, reject) => {
    wx.getFileSystemManager().writeFile({
      filePath,
      data: base64,
      encoding: "base64",
      success: resolve,
      fail: reject
    })
  })
}

function saveImageToAlbum(filePath) {
  return new Promise((resolve, reject) => {
    uni.saveImageToPhotosAlbum({ filePath, success: resolve, fail: reject })
  })
}

function shareError(stage, message) {
  return Object.assign(new Error(message), { stage })
}

export async function saveTaskShareCard(taskId, fetchShareCard) {
  let res
  try {
    res = await fetchShareCard(taskId, { silent: true })
  } catch (e) {
    throw shareError("generate", e?.message || "生成小程序码失败")
  }
  const base64 = res?.data?.image_base64 || ""
  if (!base64) throw shareError("generate", "小程序码为空，请检查家长端微信配置")

  const filePath = `${wx.env.USER_DATA_PATH}/task-share-${taskId}.png`
  try {
    await withTimeout(writeBase64File(filePath, base64), 8000, "写入图片失败")
  } catch (e) {
    throw shareError("write", e?.message || "写入图片失败")
  }
  try {
    await withTimeout(saveImageToAlbum(filePath), 15000, "保存到相册超时")
  } catch (e) {
    throw shareError("save", e?.message || "保存到相册失败")
  }
}
