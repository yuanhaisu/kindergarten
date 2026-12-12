function numericStatus(value, fallback = 0) {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : fallback
}

export function buildHealthBatchRequest({
  date,
  classId = 0,
  rows = [],
  drafts = {},
  temperatureRequired = false,
  idempotencyKey
}) {
  const items = []
  const invalid = []
  const seen = new Set()

  for (const row of rows) {
    if (Number(row.check_status) !== 0) continue
    const pickupRecordId = Number(row.pickup_record_id)
    if (!pickupRecordId || seen.has(pickupRecordId)) continue
    seen.add(pickupRecordId)

    const draft = drafts[pickupRecordId] || {}
    const overallStatus = numericStatus(draft.overall_status, 0)
    const rawTemperature = String(draft.temperature ?? "").trim()
    const temperature = rawTemperature ? Number(rawTemperature) : null

    if (overallStatus < 0 || overallStatus > 2) {
      invalid.push({ pickupRecordId, message: "请选择有效的晨检结论" })
      continue
    }
    if (temperatureRequired && temperature === null) {
      invalid.push({ pickupRecordId, message: "请先录入体温" })
      continue
    }
    if (temperature !== null && (!Number.isFinite(temperature) || temperature < 30 || temperature > 45)) {
      invalid.push({ pickupRecordId, message: "请输入正确的体温" })
      continue
    }

    items.push({
      pickup_record_id: pickupRecordId,
      temperature,
      throat_status: numericStatus(draft.throat_status, 0),
      hand_status: numericStatus(draft.hand_status, 0),
      mouth_status: numericStatus(draft.mouth_status, 0),
      eye_status: numericStatus(draft.eye_status, 0),
      skin_status: numericStatus(draft.skin_status, 0),
      overall_status: overallStatus,
      is_isolated: Boolean(draft.is_isolated),
      remark: String(draft.remark ?? "").trim()
    })
  }

  if (invalid.length || !items.length) {
    return { request: null, invalid }
  }
  const request = {
    date,
    idempotency_key: idempotencyKey,
    items
  }
  if (Number(classId) > 0) request.class_id = Number(classId)
  return { request, invalid }
}

export function applyHealthBatchResult(rows, result) {
  const byPickup = new Map((result?.results || []).map((item) => [Number(item.pickup_record_id), item]))
  return rows.map((row) => {
    const item = byPickup.get(Number(row.pickup_record_id))
    if (!item?.success) return row
    const checkID = Number(item.check_id)
    return {
      ...row,
      // 尚无晨检行的队列项 id=0，批量成功后必须回写服务端返回的 check_id，
      // 否则多条成功项在「已完成」列表里共用 key=0。
      id: checkID > 0 ? checkID : row.id,
      check_status: 1,
      overall_status: numericStatus(item.overall_status, 0)
    }
  })
}

const SYMPTOM_FIELDS = ["throat_status", "hand_status", "mouth_status", "eye_status", "skin_status"]

// 这些逐人错误是终态：原样重发不会成功，必须退出重试模式并解锁班级切换。
const TERMINAL_BATCH_ERRORS = new Set([
  "HEALTH_CHECK_DATA_CONFLICT",
  "HEALTH_CHECK_ALREADY_COMPLETED",
  "HEALTH_CHECK_QUEUE_ITEM_NOT_FOUND",
  "HEALTH_CHECK_BATCH_INVALID"
])

// 已记录症状但结论仍停在「健康」的幼儿：按现状提交会把异常幼儿记成健康
// 且不通知家长，因此必须在提交/重试前显式阻断，要求先选结论。
export function listSymptomWithoutConclusion({ rows = [], drafts = {} } = {}) {
  const ids = []
  for (const row of rows) {
    if (Number(row.check_status) !== 0) continue
    const draft = drafts[row.pickup_record_id]
    if (!draft) continue
    const hasSymptom = SYMPTOM_FIELDS.some((field) => Number(draft[field] || 0) > 0)
    if (hasSymptom && Number(draft.overall_status || 0) <= 0) {
      ids.push(Number(row.pickup_record_id))
    }
  }
  return ids
}

// 批量对象是「当日已送入队列」（G8）：selectedClass 为 0 时跨班提交是设计行为，
// 文案必须说「全部班级」，不能让保健医以为只影响当前班（单班视图对齐原型「全班」）。
export function healthBatchCopy({ classId = 0, exceptionCount = 0, unresolvedCount = 0 } = {}) {
  const scoped = Number(classId) > 0
  if (Number(unresolvedCount) > 0) {
    return {
      title: `${Number(unresolvedCount)} 人已选症状未选结论`,
      sub: "请展开对应幼儿选择「需观察」或「劝返就医」后再提交",
      submit: "请先选择结论"
    }
  }
  if (Number(exceptionCount) > 0) {
    return {
      title: `${Number(exceptionCount)} 人标记异常`,
      sub: scoped ? "其余待检幼儿将按健康提交" : "其余全部待检幼儿将按健康提交",
      submit: `提交（${Number(exceptionCount)} 人异常，其余正常）`
    }
  }
  return scoped
    ? { title: "全班正常", sub: "仅提交当前待检幼儿，不改已完成结论", submit: "提交全班正常" }
    : { title: "全部班级正常", sub: "仅提交全部待检幼儿，不改已完成结论", submit: "提交全部班级正常" }
}

// 失败集合来自批量响应（failed_pickup_record_ids + 非 success 的逐人结果），
// 但只有「仍在待检（check_status=0）且错误可重试」的才算可重试：并发完成、
// 数据冲突、已完成后结论不同等终态失败不能继续占着重试状态，否则会发出空请求
// 并锁死班级切换。
export function listRetryablePickupIds({ rows = [], previousResult } = {}) {
  const failed = new Set()
  const terminal = new Set()
  for (const item of previousResult?.results || []) {
    if (item.success) continue
    const id = Number(item.pickup_record_id)
    failed.add(id)
    if (TERMINAL_BATCH_ERRORS.has(item.error_code)) terminal.add(id)
  }
  for (const id of previousResult?.failed_pickup_record_ids || []) {
    failed.add(Number(id))
  }
  const pending = new Set(
    rows.filter((row) => Number(row.check_status) === 0).map((row) => Number(row.pickup_record_id))
  )
  const retryable = []
  for (const id of failed) {
    if (!terminal.has(id) && pending.has(id)) retryable.push(id)
  }
  return retryable
}

export function buildHealthBatchRetry({ rows = [], previousResult, idempotencyKey, ...options }) {
  const retryable = new Set(listRetryablePickupIds({ rows, previousResult }))
  return buildHealthBatchRequest({
    ...options,
    rows: rows.filter((row) => retryable.has(Number(row.pickup_record_id))),
    idempotencyKey
  })
}
