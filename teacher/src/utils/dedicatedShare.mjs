// 只有本次已核验且绘制成功的码才能开启任务入口。普通转发也指定公共图片，
// 防止微信缺省使用当前任务或回应页截图。共享版原有内容排版由 task-share 单独处理。
const issued = new WeakMap()

export function registerPoster(poster, taskId, version) {
  issued.set(poster,{taskId,version})
  return Object.freeze(poster)
}

export function taskPreview(session, taskId, poster, imageUrl) {
  const record = issued.get(poster)
  if (record && taskId === record.taskId) {
    try {
      session.requireReady(record.version)
      return { title:"亲子任务", path:"/pages/auth/login?id=" + taskId, imageUrl }
    } catch { /* 旧身份不能给出任务入口 */ }
  }
  return { title:"本园老师端", path:"/pages/auth/login", imageUrl }
}

export function checkCard(session, version, taskId, response) {
  session.requireReady(version)
  const data = response?.data
  const environments = session.app.environment === "staging" ? ["develop","trial"] : ["release"]
  if (!Number.isSafeInteger(taskId) || taskId <= 0 || response?.code !== 0 || data?.task_id !== taskId ||
      data.parent_app_id !== session.app.peer_app_id || data.page !== "pages/tasks/detail" ||
      data.scene !== "t=" + taskId || !environments.includes(data.env_version) || Object.keys(data).length !== 6 ||
      typeof data.image_base64 !== "string" || !/^(?:iVBORw0KGgo|\/9j\/)[A-Za-z0-9+/]+=*$/.test(data.image_base64)) {
    throw new Error("本园家长端暂不可用")
  }
}

// 该函数只接收受控素材和样式，不接收任务对象、班级或孩子信息。
export function drawSchoolPoster(ctx, { layout, illustration, qrPath, palette }) {
  const { width, height } = layout
  const center = width / 2
  ctx.setFillStyle(palette.background)
  ctx.fillRect(0,0,width,height)
  ctx.setFillStyle(palette.card)
  ctx.fillRect(32,32,width-64,height-64)
  ctx.drawImage(illustration,64,66,width-128,330)
  ctx.setTextAlign("center")
  ctx.setFillStyle(palette.title)
  ctx.setFontSize(56)
  ctx.fillText("亲子任务",center,516)
  ctx.setFillStyle(palette.body)
  ctx.setFontSize(30)
  ctx.fillText("请使用微信扫码打开本园家长端",center,596)
  ctx.drawImage(qrPath,center-190,668,380,380)
  ctx.setFillStyle(palette.muted)
  ctx.setFontSize(26)
  ctx.fillText("确认家长身份后即可查看任务",center,1150)
  ctx.setTextAlign("left")
}
