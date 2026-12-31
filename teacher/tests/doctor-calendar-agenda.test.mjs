import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"
import { fileURLToPath } from "node:url"
import { compileScript, parse } from "@vue/compiler-sfc"
import { computed, reactive, ref } from "vue"
import { formatDateLabel, formatMonthLabel, formatWeekdayShort, monthKeyOf } from "../src/utils/time.js"

const filename = fileURLToPath(new URL("../src/pages/doctor/calendar.vue", import.meta.url))
const { descriptor } = parse(readFileSync(filename, "utf8"), { filename })
const { content } = compileScript(descriptor, { id: "doctor-calendar-agenda-test" })
const script = content
  .replace(/^import\s+[\s\S]*?\s+from\s+["'][^"']+["'];?\s*$/gm, "")
  .replace("export default", "return")

function loadCalendar(fetchDoctorCalendarEvents) {
  const bindings = {
    computed, reactive, ref, formatDateLabel, formatMonthLabel, formatWeekdayShort, monthKeyOf,
    todayKey: () => "2026-12-15",
    onLoad() {}, onShow() {},
    fetchDoctorCalendarEvents,
    PageShell: {},
    uni: { showToast() {} }
  }
  const calendar = new Function(...Object.keys(bindings), script)(...Object.values(bindings))
  return calendar.setup({}, { expose() {} })
}

test("园级日程按日期分组，每条事件只归组一次", async () => {
  let dateReads = 0
  function event(id, date, details) {
    return {
      id,
      get event_date() {
        dateReads++
        return date
      },
      ...details
    }
  }
  const events = [
    event(1, "2026-12-14"),
    event(2, "2026-12-16"),
    event(3, "2026-12-15", { start_time: "13:00" }),
    event(4, "2026-12-15", { start_time: "09:00" }),
    event(5, "2026-12-15", { is_all_day: true, start_time: "18:00" }),
    event(6, "2026-12-15", { start_time: "09:00" }),
    event(7, undefined),
    event(8, "2026-12-13"),
    event(9, "")
  ]
  const page = loadCalendar(async () => ({ data: { list: events } }))
  await page.loadEvents()

  const agenda = page.agendaItems.value
  assert.deepEqual(agenda.map((item) => item.date || item.key), [
    "2026-12-15", "2026-12-16", "past-divider", "2026-12-14", "2026-12-13"
  ])
  assert.deepEqual(agenda[0].rows.map((item) => item.id), [5, 4, 6, 3])
  assert.equal(agenda[0].isToday, true)
  assert.equal(agenda[3].isPast, true)
  assert.deepEqual(agenda.flatMap((item) => item.rows?.map((row) => row.id) || []), [5, 4, 6, 3, 2, 1, 8])
  assert.equal(dateReads, events.length)
  assert.deepEqual(events.map((item) => item.id), [1, 2, 3, 4, 5, 6, 7, 8, 9])
})

test("园级日程加载失败后可重试，并能编辑刷新得到的草稿", async () => {
  let requests = 0
  const event = { id: 12, title: "晨检培训", event_date: "2026-12-16", status: "draft", is_all_day: true }
  const page = loadCalendar(async () => {
    requests++
    if (requests === 1) throw new Error("offline")
    return { data: { list: [event] } }
  })
  await page.loadEvents()
  assert.equal(page.viewState.value, "error")
  assert.deepEqual(page.agendaItems.value, [])

  await page.loadEvents({ retry: true })
  assert.equal(page.viewState.value, "normal")
  page.openEdit(page.agendaItems.value[0].rows[0])
  assert.equal(page.sheetVisible.value, true)
  assert.equal(page.editId.value, event.id)
  assert.equal(page.form.title, event.title)
  assert.equal(page.form.event_date, event.event_date)
  assert.equal(page.form.is_all_day, true)
})
