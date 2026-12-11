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
    return {
      ...row,
      check_status: 1,
      overall_status: numericStatus(item.overall_status, 0)
    }
  })
}

export function buildHealthBatchRetry({ rows = [], previousResult, idempotencyKey, ...options }) {
  const failed = new Set(
    (previousResult?.failed_pickup_record_ids || []).map((id) => Number(id))
  )
  for (const item of previousResult?.results || []) {
    if (!item.success) failed.add(Number(item.pickup_record_id))
  }
  return buildHealthBatchRequest({
    ...options,
    rows: rows.filter((row) => failed.has(Number(row.pickup_record_id))),
    idempotencyKey
  })
}

export function canReplayHealthBatchAttempt(attempt, request) {
  return Boolean(
    attempt?.request &&
      request &&
      JSON.stringify(attempt.request) === JSON.stringify(request)
  )
}
