import { requestWithAuth } from "@/api/http"

// uni.request 会把 undefined 也拼进 query（变成 "student_id=undefined"），
// 多孩场景下后端会把它当非法值直接 422。所有 query 先在这里剔空。
function pickupQuery(params = {}) {
  const query = {}
  Object.keys(params).forEach((key) => {
    const value = params[key]
    if (value !== undefined && value !== null && value !== "") query[key] = value
  })
  return query
}

function studentQuery(studentId) {
  return pickupQuery({ student_id: studentId })
}

export function fetchPickupQRCode(studentId, options = {}) {
  return requestWithAuth({
    url: "/parent/pickup/qrcode",
    method: "GET",
    data: studentQuery(studentId),
    silent: Boolean(options.silent)
  })
}

export function fetchPickupToday(studentId, options = {}) {
  return requestWithAuth({
    url: "/parent/pickup/today",
    method: "GET",
    data: studentQuery(studentId),
    silent: Boolean(options.silent)
  })
}

export function fetchPickupRecords(params = {}, options = {}) {
  return requestWithAuth({
    url: "/parent/pickup/records",
    method: "GET",
    data: pickupQuery(params),
    silent: Boolean(options.silent)
  })
}

// params: { valid?: 1, page?: number, pageSize?: number }
// 契约只认 valid=1（缺省返回全部，含待审核/已撤销），不要传 valid=0。
export function fetchAuthorizedPersons(studentId, params = {}, options = {}) {
  const data = pickupQuery({
    student_id: studentId,
    valid: params.valid ? 1 : undefined,
    page: params.page,
    page_size: params.pageSize || params.page_size
  })
  return requestWithAuth({
    url: "/parent/pickup/authorized-persons",
    method: "GET",
    data,
    silent: Boolean(options.silent)
  })
}

// 逐页拉完整名单。列表页与详情回退都需要「找得到某个人」，
// 只取首页会让第 51 位以后的人变成不存在。
export async function fetchAllAuthorizedPersons(studentId, params = {}, options = {}) {
  const pageSize = params.pageSize || 50
  const all = []
  let total = 0
  for (let page = 1; page <= 10; page += 1) {
    const res = await fetchAuthorizedPersons(
      studentId,
      { ...params, page, pageSize },
      options
    )
    const data = res?.data || {}
    const list = Array.isArray(data.list) ? data.list : []
    all.push(...list)
    total = Number(data.total || all.length)
    if (list.length === 0 || all.length >= total) break
  }
  return { list: all, total: total || all.length }
}

// 增改都必须把 student_id 放在 query 上：后端用的 `pc` 来自 parentCtx，
// 而 parentCtx 读的是 c.Query("student_id") —— body 里的 student_id 不会被读取。
export function createAuthorizedPerson(data, studentId, options) {
  const q = studentId ? `?student_id=${studentId}` : ""
  return requestWithAuth({
    url: `/parent/pickup/authorized-persons${q}`,
    method: "POST",
    data,
    ...(options?.silent === true ? { silent: true } : {})
  })
}

export function updateAuthorizedPerson(id, data, studentId, options) {
  const q = studentId ? `?student_id=${studentId}` : ""
  return requestWithAuth({
    url: `/parent/pickup/authorized-persons/${id}${q}`,
    method: "PUT",
    data,
    ...(options?.silent === true ? { silent: true } : {})
  })
}

// DELETE 同样要求显式 student_id：缺省时后端无法确认操作的是哪个孩子，
// 多孩家庭会直接拒绝。
export function deleteAuthorizedPerson(id, studentId) {
  const q = studentId ? `?student_id=${studentId}` : ""
  return requestWithAuth({
    url: `/parent/pickup/authorized-persons/${id}${q}`,
    method: "DELETE"
  })
}

// 指定今日接走人（pickup-custody-evidence 新增）
//
// student_id 与其它接口一样放 query（后端 parentCtx 只读 c.Query("student_id")）。
// 指定会覆盖该孩当日此前的指定，并作废当日已生成的凭证 —— 调用方须提示用户。
export function designatePickupPerson(authorizationId, studentId) {
  const q = studentId ? `?student_id=${studentId}` : ""
  return requestWithAuth({
    url: `/parent/pickup/designate${q}`,
    method: "POST",
    data: { authorization_id: authorizationId }
  })
}

// 只读查「今日接走人」指定（无副作用，不生成凭证）。
// 供接送首页与授权人列表页展示当前指定。
export function fetchDesignatedPerson(studentId, options = {}) {
  return requestWithAuth({
    url: "/parent/pickup/designation",
    method: "GET",
    data: studentQuery(studentId),
    silent: Boolean(options.silent)
  })
}
