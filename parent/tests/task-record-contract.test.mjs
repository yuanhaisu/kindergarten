import test from "node:test"
import assert from "node:assert/strict"

import { isRecordTask as parentIsRecordTask } from "../src/utils/taskRecord.mjs"
import { isRecordTask as teacherIsRecordTask } from "../../teacher/src/utils/task-record.mjs"

const base = {
  recognition_ritual: "sticker",
  allow_public: false,
  star_scope: "task"
}

const cases = [
  { name: "显式 0", task: { ...base, star_goal: 0 }, expected: true },
  { name: "缺失 star_goal", task: { ...base }, expected: true },
  { name: "NULL star_goal", task: { ...base, star_goal: null }, expected: true },
  { name: "正数目标", task: { ...base, star_goal: 20 }, expected: false },
  { name: "legacy 语音", task: { ...base, recognition_ritual: "voice" }, expected: false },
  { name: "公开任务", task: { ...base, allow_public: true }, expected: false },
  { name: "班级星星", task: { ...base, star_scope: "class" }, expected: false }
]

test("家长与老师记录型谓词跨端契约：缺失 star_goal 一律按 0", () => {
  for (const item of cases) {
    assert.equal(parentIsRecordTask(item.task), item.expected, `家长端 ${item.name}`)
    assert.equal(teacherIsRecordTask(item.task), item.expected, `老师端 ${item.name}`)
  }
})
