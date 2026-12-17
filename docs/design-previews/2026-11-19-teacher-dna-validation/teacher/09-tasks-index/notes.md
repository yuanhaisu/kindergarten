# 09 亲子任务列表 · 原型说明（A1 · 记录型任务口径）

> 记录型任务的产品决策见 [../../TASK-RECORD-PRODUCT.md](../../TASK-RECORD-PRODUCT.md)；
> A 的范围以 #185 / #187 为准，旧 #141 验收只是本页的布局与交互基线。

## 这一页验证什么

在 390×844 的一屏里验证「**看任务 → 按业务状态分流 → 进入任务详情**」：老师不需要先打开每个任务，就能从参与、待回应、未提交三个数判断哪个任务要催回应、哪个任务要催提交，再用筛选把目标任务单独捞出来。

A 只做记录型任务：卡片必须诚实暴露「未提交」，不能让 26/28 显示成「已收齐」。星星、公开、积分不在本页。

## 状态（`?state=`）

| 状态 | 文件 | 说明 |
| --- | --- | --- |
| `default`（默认） | `preview.png` | 4 个记录任务：301 进行中、302 个别幼儿（allow_late 进行中）、303 已完成且未提交 2、304 已结束且仍待回应 5 |
| `active` | `preview-active.png` | 进行中：301、302；302 过了结束日仍进行中，因为 `allow_late_submission=true` |
| `pending` | `preview-pending.png` | 待回应：301（10 条）、304（已结束，5 条）——已结束但有未回应提交的任务不能消失 |
| `todo` | `preview-todo.png` | 待提交：301（未提交 11）、302（个体任务 0/1，未提交 1） |
| `ended` | `preview-ended.png` | 已结束：303（已完成 · 未提交 2）、304（已结束 · 待回应 5） |
| `empty` | `preview-empty.png` | 班级还没有任务：隐藏列表/筛选/汇总，显示空态卡 + 「新建任务」 |
| `error` | `index.html?state=error` | 记录型任务读取失败时隐藏列表和统计，重试后回到全部任务。 |
| `?fixture=light`（A0） | — | 轻任务夹具：1 张卡，不进入记录态，不显示 已参与 / 待回应 / 查看回应 |

## 交互

1. **五个筛选 chip**：全部 / 进行中 / 待回应 / 待提交 / 已结束，数量 4 / 2 / 2 / 2 / 2。
   - `进行中` = `status=1` 且（`allow_late_submission=true` 或未过 `end_date`）。302 是 allow_late 的正例，过了 11-18 仍是进行中。
   - `待回应` = `pending_responses > 0`，**不**限 `status`；304 已结束但仍留在待回应。
   - `待提交` = 进行中且 `unsubmitted_count > 0`；用未提交人数，不用 `participant_count < student_count`。
   - `已结束` = 不满足进行中的任务；303 / 304。
2. **卡片状态**：进行中 / 已完成 / 已结束，都是派生文案，不是第六个 chip。已完成 = 已结束 + 至少 1 个孩子参与 + `pending_responses = 0`。
3. **参与与未提交**：进度行左侧是去重孩子口径 `已参与 17/28`，301 另注 `另 1 位已转班`；右侧是回应状态。卡片必须同时暴露未提交：
   - 301：`待回应 10 · 本周期 3`，卡脚 `未提交 8 · 未绑定 3`；
   - 302：个体任务分母为 1，`已参与 0/1`、`未提交 1`；
   - 303：`已完成 · 未提交 2`，不出现「已收齐」；
   - 304：`待回应 5`，卡脚 `未提交 23`。
4. **未提交不靠减法**：301 的 18 位参与里有 1 位已转班，参与分子只数当前在读 17 位（进度 61%）；`28 − 18 = 10` 会少报。当前在册未提交实际是 11（8 位未提交 + 3 位家长未绑定），T13 起卡脚拆成 `未提交 8 · 未绑定 3`，不再把未绑定混进未提交。`participant_count` 含已转班/离班的历史提交者，不能用 `student_count − participant_count` 反推。301 的统计与名单来自共享夹具 `_shared/task-fixtures.js` 的 `TASK_301`，与 10 详情页同源。
5. **内部已阅不计数**：301 的 10 条待回应里有 4 条老师内部已阅（`data-internal-read="4"`），仍显示待回应 10；本页不出现「已阅 / 已读」。
6. **卡脚**：左侧只在进度行没写出未提交时补未提交（301 拆成 `未提交 8 · 未绑定 3`）；右侧固定「查看回应」。整张卡（含「查看回应」）都跳 `../10-tasks-detail/index.html?from=09&id=<task_id>`，10 的返回键凭 `from=09` 回到本列表（T13）。
7. **新建任务**：右上「+」与空态「新建任务」都跳 `../10a-tasks-create/index.html?from=09`。
8. **深链**：`?state=active|pending|todo|ended` 直达筛选；`?state=empty` 空态；旧 `?state=done` 与未知值回落全部。

## API 对齐

契约：`_shared/contract-index.md` → 09 tasks-index；A 口径见 #185 的 deferred deltas。

- `GET /teacher/tasks` 的卡片字段：`id / title / description / frequency / start_date / end_date / target_student_id / status / allow_late_submission / participant_count / student_count / unsubmitted_count / pending_responses / pending_period`。
- `unsubmitted_count` 是 A 新增的契约 delta（当前契约还没有）；本原型用静态 mock，接口字段核对后续做。
- `pending_responses` 在 A 中必须包含「内部已阅但未真实回应」的提交；当前契约用 `teacher_read_at IS NULL` 排除已阅，是 deferred delta。
- `target_student_id`：0 显示「全班」，非 0 显示「个别幼儿」并让 `student_count=1`；列表无幼儿姓名，原型不额外查学生表。
- 本页已移除 `star_scope / star_goal / star_count` 与语音奖项示例；A 页面不出现星星、公开、积分。

## 与生产页 / 契约的差异

- **筛选在前端派生**：生产应按契约 `filter=all|active|pending|todo|ended` 在服务端筛选并返回 `stats`；本原型按 4 条静态 mock 派生，只用于验证信息层级。
- **已完成是派生状态**：生产由服务端判定（ended + submission_count > 0 + pending_responses = 0）；原型按 participant / pending 派生。
- **待提交不再用减法**：生产必须取 `unsubmitted_count`，不能沿用 `participant_count < student_count`。
- **汇总不随筛选变化**：顶部「共 4 个任务 · 15 条待回应」始终是班级总量；chip 自带筛选后的数量。
- **无分页 / 搜索 / 下拉刷新**：本页按契约一次取列表。

## 设计取舍

- 任务卡是 `<button>`，键盘可聚焦、可回车打开；卡内文字全部用 `<span>`，避免 button 嵌套。
- 状态 pill 只做信息标注，不承担筛选；进行中用 sage soft 底 + 松绿点，已完成用更浅的琥珀底，已结束用 bone-cool 底。
- 进度条 6px，进行中 sage、已结束 icon-soft；只作为扫视线索，不显示百分比。
- 「已完成 · 未提交 2」放在原「已收齐」的进度状态位：同一位置从一句完成宣告改成完成 + 未提交，避免出现第二套状态语言。
- 卡片无阴影，只有 hairline；页标题衬线 22px，其余全部无衬线。
- 共享 `.chip::after` 以 padding box 定位，1px 边框后会只剩 42px 触控高度；本页在 `styles.css` 局部补到 44px（`inset: -7px -2px`）。

## 验证

- `.claude/runs/teacher-dna/09-tasks-index/check.mjs --shots`：**136 项通过，0 失败**，0 console error / exception；覆盖默认、进行中、待回应、待提交、已结束、空态六态直链与 chip 切换，303 的「已完成 · 未提交 2」与不出现「已收齐」，304 已结束仍待回应，302 的 allow_late 与 0/1 分母，301 的 `17/28` + `另 1 位已转班` + 61% 进度与 `未提交 8 · 未绑定 3` 拆分，内部已阅不改变待回应，record/light 标记，无星星/公开/积分/已阅文案，44px 触控区，摘要 4 / 15，卡片与「查看回应」跳 10（`from=09&id=301`）并校验详情标题，新建入口，旧 `?state=done` 回落，无横向溢出，画布色 `rgb(244, 240, 231)`。
- 六张截图均为 390×844、`--dsf 1`：`preview.png` / `preview-active.png` / `preview-pending.png` / `preview-todo.png` / `preview-ended.png` / `preview-empty.png`；已逐张看过：303 显示「已完成 · 未提交 2」，304 显示「已结束 · 待回应 5」，302 显示 `0/1` 与「个别幼儿」，无溢出。
- A0 夹具门禁：`_shared/record-fixture-check.mjs` 的 09 段保持通过（light 夹具 1 张卡、0 记录态、无记录文案）。
- `.claude/runs/task-a/A7c/check-cross-page.mjs`：**43 通过，0 失败**；301 卡片未提交数与 10 详情页统计、名单、滚动提示同源于 `TASK_301.missingBreakdown`。
