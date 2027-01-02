import { requestWithAuth } from "@/api/http"
import { getCurrentStudentId, getSelectionRevision, syncCurrentStudentFromOverview } from "@/utils/currentStudent"
import { getSessionVersion } from "@/utils/auth"
import { fetchParentHomeOverview } from "@/api/parent-home"
import { parentSession } from "@/utils/dedicatedSession.mjs"

export function taskSelectionKey() {
  return [getSessionVersion(), getSelectionRevision(), getCurrentStudentId()].join("/")
}

// silent: 这三个接口参与「403 → 刷新孩子 → 重试」，全局 toast 会在重试成功前
// 先弹一句「无权查看该孩子的任务」；错误提示由调用页自己渲染。
// 列表 / 详情共用同一条「解析当前孩子 → 403 刷新 overview 重试一次」路径，
// 避免两处副本各自漂移（例如只在一处静默、或重试次数不一致）。
// fetcher(sid) 返回接口结果（可以是 Promise.all 的数组）；返回 null 表示取不到有效孩子。
export async function withStudentScope(fetcher, active = () => true) {
  let key = taskSelectionKey()
  let sid = getCurrentStudentId()
  function check() {
    if (!active() || key !== taskSelectionKey()) throw new Error("任务查看范围已变化")
  }
  if (parentSession) {
    check()
    // 不进入共享页的缺省选孩、学号加绑或换孩重试路径。不可访问的任务与撤回任务显示一致。
    if (!sid || !parentSession.consented) throw { code: "INVALID_SCOPE", message: "请先确认孩子" }
    try {
      const result = await fetcher(sid)
      check()
      return { sid, key, result }
    } catch (err) {
      check()
      if (err?.code === 40300 || err?.code === 40400) throw { code: 40400, message: "任务不可用" }
      throw err
    }
  }
  async function refresh() {
    // 仅首次无选择时允许补写。403 时按原孩子复核，撤权交由请求层回首页重选。
    const res = await fetchParentHomeOverview(sid)
    check()
    if (!sid) {
      syncCurrentStudentFromOverview(res.data)
      sid = getCurrentStudentId()
      key = taskSelectionKey()
    } else if (Number(res.data?.current_student?.id) !== sid) {
      throw new Error("任务查看范围已变化")
    }
  }
  if (!sid) {
    check()
    await refresh()
  }
  check()
  if (!sid) return null

  try {
    return { sid, key, result: await fetcher(sid) }
  } catch (err) {
    if (err?.code !== 40300) throw err
    check()
    await refresh()
    check()
    return { sid, key, result: await fetcher(sid) }
  }
}

export function fetchTasks(params = {}) {
  return requestWithAuth({
    url: "/parent/tasks",
    method: "GET",
    data: params,
    silent: true
  })
}

export function fetchTaskDetail(id, params = {}) {
  return requestWithAuth({
    url: `/parent/tasks/${id}`,
    method: "GET",
    data: params,
    silent: true
  })
}

// student_id 必须拼在 query 上：打卡 handler 只从 body 里取 content/media_file_id，
// body 中的 student_id 会被丢弃，真正生效的是 parentTaskCtx 读的 query 参数。
export function checkinTask(id, data, studentId) {
  const q = studentId ? `?student_id=${studentId}` : ""
  return requestWithAuth({
    url: `/parent/tasks/${id}/checkin${q}`,
    method: "POST",
    data
  })
}

function checkinUrl(checkinId, studentId) {
  return `/parent/tasks/checkins/${encodeURIComponent(checkinId)}?student_id=${Number(studentId) || 0}`
}

export function updateCheckin(checkinId, data, studentId) {
  return requestWithAuth({
    url: checkinUrl(checkinId, studentId),
    method: "PUT",
    data
  })
}

export function withdrawCheckin(checkinId, version, studentId) {
  return requestWithAuth({
    url: `${checkinUrl(checkinId, studentId)}&version=${Number(version) || 0}`,
    method: "DELETE"
  })
}

export function resubmitCheckin(checkinId, data, studentId) {
  return requestWithAuth({
    url: `/parent/tasks/checkins/${encodeURIComponent(checkinId)}/resubmit?student_id=${Number(studentId) || 0}`,
    method: "POST",
    data
  })
}

export function fetchCheckinRevisions(checkinId, studentId, params = {}) {
  return requestWithAuth({
    url: `/parent/tasks/checkins/${encodeURIComponent(checkinId)}/history`,
    method: "GET",
    data: { ...params, student_id: Number(studentId) || 0 },
    silent: true
  })
}

// 打卡记录的 handler 走 parentTaskCtx，student_id 必填
export function fetchCheckinHistory(id, params = {}) {
  return requestWithAuth({
    url: `/parent/tasks/${id}/checkin-history`,
    method: "GET",
    data: params,
    silent: true
  })
}

// 读标记：同时清除当前孩子在该任务下的主回应与补充回应未读。
// 已结束任务也可清除；失败不阻塞详情渲染（错误由调用页只记日志），所以 silent。
export function markTaskRead(id, studentId, canReplay) {
  return requestWithAuth({
    url: `/parent/tasks/${id}/read?student_id=${Number(studentId) || 0}`,
    method: "POST",
    canReplay,
    silent: true
  })
}

// 反馈记在「家长账号」维度：同一条周期汇总回应可能覆盖同一家长两个孩子的提交，
// 后端不接受按孩子收窄，student_id 只是与其它家长端任务接口保持一致的必填项。
export function reactResponse(responseId, reaction, studentId) {
  return requestWithAuth({
    url: `/parent/tasks/responses/${responseId}/reaction?student_id=${Number(studentId) || 0}`,
    method: "POST",
    data: { reaction }
  })
}

export function requestPublicCheckin(checkinId, studentId) {
  return requestWithAuth({
    url: `/parent/tasks/checkins/${checkinId}/public-request?student_id=${Number(studentId) || 0}`,
    method: "POST"
  })
}

// 取消申请／撤下已公开内容。后端「撤回永远可用」，所以这里不按任务状态拦。
export function cancelPublicCheckin(checkinId, studentId) {
  return requestWithAuth({
    url: `/parent/tasks/checkins/${checkinId}/public-request?student_id=${Number(studentId) || 0}`,
    method: "DELETE"
  })
}

export function fetchPublicWall(params = {}) {
  return requestWithAuth({
    url: "/parent/tasks/public-wall",
    method: "GET",
    data: params,
    silent: true
  })
}
