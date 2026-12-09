import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const root = join(dirname(fileURLToPath(import.meta.url)), "..")
const read = (path) => readFileSync(join(root, path), "utf8")

test("老师端内置保健入口，不按小程序 doctor 角色隐藏", () => {
  const source = read("src/pages/more/index.vue")
  assert.match(source, /title:\s*"入园晨检"/)
  assert.match(source, /path:\s*"\/pages\/doctor\/checkin"/)
  assert.doesNotMatch(source, /doctorOnly|isDoctor|role\s*===\s*"doctor"/)
})

test("晨检与保健日历页面保持注册，保健入口不再做角色过滤", () => {
  const pages = JSON.parse(read("src/pages.json"))
  assert.ok(pages.pages.some((page) => page.path === "pages/doctor/checkin"))
  assert.ok(pages.pages.some((page) => page.path === "pages/doctor/calendar"))

  const source = read("src/pages/more/index.vue")
  assert.match(source, /return\s+GROUPS\.map\(/)
})
