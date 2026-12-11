import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"

import { filterHomeGrowth, homeClassLine, homeFeedSub, homeGrowthCard, homeInviteRow, homeTodoKey, homeTodoSub, mergeHomeTodos } from "../src/utils/teacher-home.mjs"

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
      primaryText: "主家长暂不可用",
      canCopy: false
    }
  )
  assert.equal(homeInviteRow({ student_id: 9, name: "豆豆" }).primaryText, "主家长暂不可用")
  assert.equal(homeInviteRow({ student_id: 10, name: "米米", primary_parent: {} }).primaryText, "主家长暂不可用")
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

  const unavailable = homeGrowthCard({ id: 12 }, "", "2026-12-10")
  assert.equal(unavailable.title, "范围暂不可用")
  assert.equal(unavailable.tag, "成长记录")
  assert.equal(unavailable.commentsText, "评论暂不可用")
  assert.equal(homeGrowthCard({ target_type: null, comments_count: null }, "", "2026-12-10").title, "范围暂不可用")
  assert.equal(homeGrowthCard({ target_type: 1, comments_count: 0 }, "", "2026-12-10").commentsText, "0 条评论")
})

test("作品区加载与错误状态不显示假 0", () => {
  assert.equal(homeFeedSub({ loading: true, loaded: false, count: 0 }), "作品加载中")
  assert.equal(homeFeedSub({ loading: false, loaded: false, error: "该功能未开通", count: 0 }), "作品暂不可用")
  assert.equal(homeFeedSub({ loading: false, loaded: true, count: 0 }), "今天 0 条作品")
  assert.equal(homeFeedSub({ loading: false, loaded: true, filter: "week", count: 2 }), "本周 2 条作品")
})

test("待办首次加载失败不显示空态或假 0", () => {
  assert.equal(homeTodoSub({ loading: true, loaded: false, pendingCount: 0 }), "待处理事项加载中")
  assert.equal(homeTodoSub({ loading: false, loaded: false, error: "网络异常", pendingCount: 0 }), "待处理事项暂不可用")
  assert.equal(homeTodoSub({ loading: false, loaded: true, pendingCount: 0 }), "0 件 · 今天要处理的班级事务")
})

test("处理后的待办在刷新列表缺失时仍保留行内结果", () => {
  const done = { id: 1, title: "请假审批" }
  const processed = { [homeTodoKey(done)]: { action: "approve", todo: done } }
  assert.deepEqual(mergeHomeTodos([{ id: 2, title: "通知提醒" }], processed).map(todo => todo.id), [2, 1])
  assert.deepEqual(mergeHomeTodos([], processed).map(todo => todo.id), [1])
  assert.equal(mergeHomeTodos([{ id: 1, title: "服务端最新标题" }], processed)[0].title, "服务端最新标题")
})

test("工作台水平内边距只由 PageShell 计算", () => {
  const source = readFileSync(new URL("../src/pages/index/index.vue", import.meta.url), "utf8")
  assert.doesNotMatch(source, /<PageShell[\s\S]*?:padded="false"/)
  assert.match(source, /\.home-content\s*\{\s*padding:\s*\$spacing-md 0 \$spacing-3xl;/)
})

test("老师专用画布 token 来自 teacher token 源且不污染 parent", () => {
  const tokens = JSON.parse(readFileSync(new URL("../../shared-design-tokens/tokens.json", import.meta.url), "utf8"))
  const teacherScss = readFileSync(new URL("../../shared-design-tokens/build/scss/tokens-teacher.scss", import.meta.url), "utf8")
  const teacherCss = readFileSync(new URL("../../shared-design-tokens/build/css/tokens-teacher.css", import.meta.url), "utf8")
  const parentScss = readFileSync(new URL("../../shared-design-tokens/build/scss/tokens-parent.scss", import.meta.url), "utf8")
  const parentCss = readFileSync(new URL("../../shared-design-tokens/build/css/tokens-parent.css", import.meta.url), "utf8")
  const source = readFileSync(new URL("../src/pages/index/index.vue", import.meta.url), "utf8")
  const helper = readFileSync(new URL("../src/utils/teacher-home.mjs", import.meta.url), "utf8")

  assert.equal(tokens.shared.color.identity.dna.canvasLight, undefined)
  assert.equal(tokens.teacher.color.identity.dna.canvasLight.value, "#F4F0E7")
  assert.match(teacherScss, /\$color-identity-dna-canvas-light:\s*#F4F0E7/)
  assert.match(teacherCss, /--color-identity-dna-canvas-light:\s*#F4F0E7/)
  assert.doesNotMatch(parentScss, /\$color-identity-dna-canvas-light/)
  assert.doesNotMatch(parentCss, /--color-identity-dna-canvas-light/)
  assert.doesNotMatch(source, /TEACHER_DNA_CANVAS_LIGHT/)
  assert.doesNotMatch(helper, /TEACHER_DNA_CANVAS_LIGHT|#F4F0E7/)
  assert.match(source, /background="var\(--color-identity-dna-canvas-light\)"/)
})
