import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"

import { filterHomeGrowth, homeClassLine, homeGrowthCard, homeInviteRow } from "../src/utils/teacher-home.mjs"

test("工作台班级行只展示真实班级与职务，缺失时使用中性兜底", () => {
  assert.equal(
    homeClassLine({ class_info: { name: "向日葵班", title_label: "配班老师" } }),
    "向日葵班 · 配班老师"
  )
  assert.equal(homeClassLine({ class_info: { name: "向日葵班" } }), "向日葵班")
  assert.equal(homeClassLine({}), "班级信息暂不可用")
  assert.equal(homeClassLine({ class_info: { name: "", title_label: "" } }), "班级信息暂不可用")
})

test("作品流按服务端业务日筛选今天与本周，不读取设备日期", () => {
  const logs = [
    { id: 1, date: "2026-12-10" },
    { id: 2, date: "2026-12-07" },
    { id: 3, date: "2026-12-06" },
    { id: 4, date: "2026-12-11" }
  ]
  assert.deepEqual(filterHomeGrowth(logs, "today", "2026-12-10").map(item => item.id), [1])
  assert.deepEqual(filterHomeGrowth(logs, "week", "2026-12-10").map(item => item.id), [1, 2, 4])
})

test("邀请名单只映射真实学号与绑定摘要，缺失字段不编造", () => {
  assert.deepEqual(
    homeInviteRow({
      student_id: 7,
      name: "朵朵",
      student_no: "2025007",
      bound_parent_count: 2,
      primary_parent: { name: "李娟", relation_label: "妈妈" }
    }),
    {
      id: 7,
      name: "朵朵",
      studentNo: "2025007",
      boundText: "已绑定 2 位家长",
      primaryText: "妈妈 李娟",
      canCopy: true
    }
  )
  assert.deepEqual(
    homeInviteRow({ student_id: 8, name: "果果", bound_parent_count: 0, primary_parent: null }),
    {
      id: 8,
      name: "果果",
      studentNo: "",
      boundText: "已绑定 0 位家长",
      primaryText: "暂无主家长",
      canCopy: false
    }
  )
})

test("作品卡只展示契约已有字段，不虚构孩子或班级名", () => {
  const card = homeGrowthCard({
    id: 11,
    date: "2026-12-10",
    created_at: "2026-12-10T10:20:00",
    target_type: 1,
    performance_tags: ["乐于助人"],
    comments_count: 2,
    media_preview: [{ thumb_url: "https://example.test/1.jpg", type: "image" }]
  }, "向日葵班", "2026-12-10")
  assert.equal(card.title, "全班")
  assert.equal(card.meta, "向日葵班 · 今天 10:20")
  assert.equal(card.tag, "乐于助人")
  assert.equal(card.commentsText, "2 条评论")
  assert.equal(card.media.length, 1)

  const individual = homeGrowthCard({ target_type: 2, related_students_count: 3 }, "", "2026-12-10")
  assert.equal(individual.title, "3 位孩子")
  assert.match(individual.meta, /^本班/)
  assert.equal(homeGrowthCard({ target_type: 2 }, "", "2026-12-10").title, "个别记录")
})

test("工作台生产页保留唯一 FAB，并接入真实作品流与班级名单 API", () => {
  const source = readFileSync(new URL("../src/pages/index/index.vue", import.meta.url), "utf8")
  assert.equal((source.match(/class="[^"]*\bfab\b/g) || []).length, 1)
  assert.doesNotMatch(source, /小一班|主班老师/)
  assert.match(source, /fetchTeacherGrowthLogs/)
  assert.match(source, /fetchTeacherClassStudents/)
  assert.match(source, /activeSheet/)
})
