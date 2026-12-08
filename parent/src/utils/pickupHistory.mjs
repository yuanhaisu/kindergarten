import { relationLabel } from "./relation.js"
import { formatClock, formatDateLabel, formatWeekday } from "./time.js"

function timestampOf(value) {
  const timestamp = new Date(value).getTime()
  return Number.isNaN(timestamp) ? 0 : timestamp
}

export function groupPickupHistory(records) {
  const groups = []
  const seen = new Map()
  for (const record of Array.isArray(records) ? records : []) {
    const key = String(record.date || "") || "unknown"
    if (!seen.has(key)) {
      const group = {
        key,
        label: formatDateLabel(key) || "日期未知",
        weekday: formatWeekday(key),
        rows: []
      }
      seen.set(key, group)
      groups.push(group)
    }
    seen.get(key).rows.push(record)
  }

  return groups.map((group) => ({
    ...group,
    rows: group.rows
      .slice()
      .sort((a, b) => timestampOf(a.recorded_at) - timestampOf(b.recorded_at))
      .map((record) => ({
        id: record.id,
        typeLabel: record.type_label || (Number(record.type) === 2 ? "接走" : "入园"),
        isOut: Number(record.type) === 2,
        name: record.pickup_name || "",
        relation: record.pickup_relation ? relationLabel(record.pickup_relation) : "",
        time: formatClock(record.recorded_at),
        abnormal: Boolean(record.is_abnormal)
      }))
  }))
}
