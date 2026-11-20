# 09 亲子任务列表 · 原型说明

## 这一页验证什么

在 390×844 的一屏里验证「**看任务 → 按回应状态分流 → 进入任务详情**」：老师不需要先打开每个任务，就能从进度与「待回应」数字判断哪个任务需要催，再用筛选把需要催的任务单独捞出来。

不验证新建任务表单、任务编辑、回应明细、星星罐配置。

## 状态（`?state=`）

| 状态 | 文件 | 说明 |
| --- | --- | --- |
| `default`（默认） | `preview.png` | 3 个任务：2 个进行中（待回应 10 / 11）、1 个已结束（已收齐） |
| `pending` | `preview-pending.png` | 待回应筛选：301、302 两个任务，chip 为选中态 |
| `done` | `preview-done.png` | 已完成筛选：只剩 303（已收齐） |
| `empty` | `preview-empty.png` | 班级还没有任务：隐藏列表/筛选/汇总，显示空态卡 + 「新建任务」 |

## 交互

1. **筛选 chip**：全部 / 待回应 / 已完成，右侧带数量（3 / 2 / 1），支持点击切换。待回应 = `pending_responses > 0`；已完成 = `pending_responses === 0`。
2. **任务卡**：整卡是 `<button>`，显示标题、进行中 / 已结束、频率·奖励物·日期·范围、描述、已参与人数与进度条、待回应数（含本周期）、星星进度，以及「查看回应」。
3. **待回应文案**：`pending_responses !== pending_period` 时显示「待回应 N · 本周期 M」（301），否则只显示「待回应 N」（302）；为 0 时换成「已收齐」。
4. **星星进度**：任务维度显示 `star_count/star_goal`（301 为 12/20，303 为 26/28）；班级星星罐维度显示「班级星星罐 · 本任务已集 N 星」（302）。
5. **卡片点击**：toast `打开「任务名」任务详情（原型不跳转）`。
6. **返回 / 新建**：只给共享 `.demo-toast`，不跳转、不展开表单。
7. **深链**：`?state=pending|done` 直接进入对应筛选；`?state=empty` 进入空态；未知值回落默认。

## API 对齐

契约：`_shared/contract-index.md` → 09 tasks-index。

- `GET /teacher/tasks`：`list[]` 的 `id / title / description / frequency / ritual / start_date / end_date / target_student_id / status / participant_count / pending_responses / pending_period / star_count / star_scope / star_goal` 全部落到卡片上；`stats.all / active / ended` 是本页 3 个 chip 计数的来源。
- 进度条分母取 `GET /teacher/class/info` 的 `student_count = 28`；任务卡本身没有「总人数」字段，这是本页唯一需要跨接口拼的数值。
- `status=1 进行中 / 0 已结束` 与生产页 `teacher/src/utils/tasks.js` 的 `isTaskActive` 一致：状态为 1 且 `end_date >= 今天`；本文档截图以 2026-11-20 为「今天」。
- `target_student_id`：为 0 显示「全班」，非 0 显示「个别幼儿」；列表没有幼儿姓名，原型不额外查学生表。
- `star_scope`：`task` 显示任务目标进度，`class` 显示班级星星罐文案；`star_count` 为空时整段隐藏。

## 与生产页 / 契约的差异

- **筛选口径不同**：生产页 `tasks/index.vue` 是「全部 / 进行中 / 已结束」，由服务端 `status` 过滤；#141 要求「待回应 / 已完成」，只能按 `pending_responses` 判断。当前 `GET /teacher/tasks` 没有回应状态参数，接入时需要**客户端二次过滤**或新增查询参数（例如 `pending=1`），本页按前者模拟。
- **汇总与筛选并存**：顶部「共 3 个任务 · 21 条待回应」始终是班级总量，不随 chip 变化；chip 自带筛选后的数量，避免误读。
- **班级星星罐卡未做**：契约另有 `GET/PUT /teacher/class/star-jar`，但 #141 只要求列表、筛选与空态，星星罐入口留给后续页面。
- **新建任务未做**：右上「+」和空态按钮只提示，不展开表单。
- **无分页 / 无搜索 / 无下拉刷新**：本页按契约一次取列表；真实数据量变大后需要补分页或滚动加载。
- **`pending_period` 语义未定**：契约缺口写明「本周期待回应」与 `pending_responses` 的口径可能重叠，本页按「总数 + 本周期」并列展示，不做加减运算。

## 设计取舍

- 任务卡是 `<button>`，键盘可聚焦、可回车打开；卡内文字全部用 `<span>`，避免 button 嵌套。
- 状态 pill 只做信息标注，不承担筛选；进行中用 sage soft 底 + 松绿点，已结束用 bone-cool 底。
- 进度条 6px，进行中 sage、已结束 icon-soft；只作为扫视线索，不显示百分比。
- 卡片无阴影，只有 hairline；页标题衬线 22px，其余全部无衬线。
- 共享 `.chip::after` 以 padding box 定位，1px 边框后会只剩 42px 触控高度；本页在 `styles.css` 局部补到 44px（`inset: -7px -2px`），不改共享 token 与组件。

## 验证

- `.claude/runs/teacher-dna/09-tasks-index/check.mjs`：81 项（含 4 张截图）全部通过，0 console error / exception；覆盖默认、待回应、已完成、空态四态直链与 chip 切换，3 张卡片字段与进度文案，44px 触控区，摘要与 chip 计数，toast 文案，无横向溢出，画布色 `rgb(244, 240, 231)`。
- 四张截图均为 390×844、`--dsf 1`；逐张看过：标题衬线、UI 无衬线、无卡片阴影、无溢出。
- AI 视觉评审（mcp-vision / impeccable）：**AI review pending #136**（本执行环境未提供 mcp-vision 工具，不伪造通过）。
