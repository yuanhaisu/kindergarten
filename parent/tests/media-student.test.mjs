import test from "node:test"
import assert from "node:assert/strict"
import { parseRequestedStudentId, resolveMediaStudentId } from "../src/utils/mediaStudent.mjs"

test("媒体孩子 ID 解析只接受正整数安全整数", () => {
  assert.equal(parseRequestedStudentId(undefined), null)
  assert.equal(parseRequestedStudentId(null), null)
  assert.equal(parseRequestedStudentId("7"), 7)
  for (const raw of ["", "0", "01", "1.5", "abc", "-1", "9007199254740992"]) {
    assert.equal(parseRequestedStudentId(raw), -1, raw)
  }
})

test("媒体孩子解析显式 ID 永不回退，未传时仅单孩或有效本地选择可自动解析", () => {
  const students = [{ id: 7 }, { id: 8 }]
  assert.deepEqual(resolveMediaStudentId(-1, students, 7), { error: "无效的孩子信息" })
  assert.deepEqual(resolveMediaStudentId(999, students, 7), { error: "无权查看该孩子的媒体" })
  assert.deepEqual(resolveMediaStudentId(8, students, 7), { id: 8 })
  assert.deepEqual(resolveMediaStudentId(null, students, 7), { id: 7 })
  assert.deepEqual(resolveMediaStudentId(null, students, 999), { error: "请选择孩子后查看相册" })
  assert.deepEqual(resolveMediaStudentId(null, [{ id: 7 }], null), { id: 7 })
})
