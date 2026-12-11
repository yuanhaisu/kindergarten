# 老师端 · 09 亲子任务列表

> 设计：`docs/design-previews/2026-11-19-teacher-dna-validation/teacher/09-tasks-index`
> 契约：`backend/api/api-teacher/09-class-and-tasks.md`（§8 亲子任务、§9 记录型任务 P0 增量）
> 状态：P1 试点页；设计基线 `design-v1.0.1` / `520152e`；#318 DNA 代码已迁移，runtime / 视觉证据 pending #326，未 accept

## 1. 页面定位

老师查看当前班级亲子任务的列表页。v1 只展示**记录型任务**；目标是让老师一眼判断每个任务的参与、待回应、未提交，并能进入详情回应或新建任务。不是任务墙、不是活动列表，不展示星星/公开/积分/草稿。

#318 按已批准 DNA v1 迁移为骨白画布、松墨衬线页标题、发丝线卡片与 3+2 筛选网格；G9（#299）排除的未提交名单、邀请/提醒、选中批量、部分失败与语音能力不进入 09/10/10a 的 v1 页集。补交配置属于 10a v1。

演示时钟固定为 **2026-11-20（周五）**；`进行中 / 已结束` 的日期判定以它为「今天」。

## 2. 入口与出口

| 类型 | 来源 / 目标 | 参数 | 说明 |
|---|---|---|---|
| 入口 | 老师工作台 / 任务入口 | — | 从 02 或功能聚合进入 |
| 入口 | `10-tasks-detail` 返回 | `from=09` | 详情返回本列表 |
| 入口 | `10a-tasks-create` 返回 | `from=09` | 创建/编辑返回本列表 |
| 出口 | 任务卡（整卡，含「查看回应」） | `from=09&id=<task_id>` | → `10-tasks-detail` |
| 出口 | 右上「+」/ 空态「新建任务」 | `from=09` | → `10a-tasks-create` |
| 出口 | 返回键 | — | `TeacherDNA.backOrToast("返回上一页")`：有历史则 back，无历史 toast |

> 本页无 tabBar；老师端靠页头返回与底部动作区导航。

## 3. 布局

单列纵向，390×844，无横向滚动：

1. 状态栏：`10:20`。
2. 页头：返回键、标题「亲子任务」、副行「小一班 · 28 位家长」、右上「+ 新建任务」。
3. 汇总：`共 4 个任务` + `15 条待回应`。
4. 筛选 chips：全部 4 / 进行中 2 / 待回应 2 / 待提交 2 / 已结束 2；DNA v1 使用 3+2 网格，已结束不单独占一行。
5. 任务卡列表：
   - 标题 + 状态 pill（进行中/已完成/已结束）
   - 元信息：频率 · 日期区间 · 范围（全班/个别幼儿）
   - 说明（单行省略）
   - 进度：`已参与 17/28` + `另 1 位已转班`；右侧 `待回应 10 · 本周期 3`
   - 卡脚：`未提交 8 · 未绑定 3` + `查看回应 ›`
6. 空态：`＋ 还没有亲子任务 / 创建一个任务，家长就能和孩子一起完成。 / 新建任务`。

## 4. 字段

### 4.1 任务卡字段

| 区域 | 字段 | 设计示例 | 契约来源 | 状态 |
|---|---|---|---|---|
| 标题 | `title` | `每日阅读10分钟` | `GET /teacher/tasks` → `title` | 已有 |
| 状态 pill | 派生状态 | `进行中` / `已完成` / `已结束` | `status` + `end_date` + `allow_late_submission` 派生 | 已有（客户端派生） |
| 元信息 | 频率 | `每日` / `一次性` | `frequency` | 已有；枚举映射 `[TBC]` |
| 元信息 | 日期区间 | `11-17 至 11-23` | `start_date` / `end_date` | 已有 |
| 元信息 | 范围 | `全班` / `个别幼儿` | `target_student_id`（0=全班） | 已有 |
| 说明 | `description` | `每天陪孩子阅读10分钟绘本` | `description` | 已有 |
| 进度 | 参与分子/分母 | `已参与 17/28` | `participant_count` / `student_count` | 部分；分子排除撤回、含有效转班历史，见缺口 |
| 进度 | 转班脚注 | `另 1 位已转班` | 无契约字段 | `[GAP]` 需 `transferred_count` 或名单派生 |
| 进度 | 待回应 | `待回应 10 · 本周期 3` | `pending_responses` / `pending_period` | 已有；T6b 起 `teacher_read_at` 不参与 |
| 卡脚 | 未提交拆分 | `未提交 8 · 未绑定 3` | `unsubmitted_count` | 部分；契约无未绑定拆分 |
| 卡脚 | CTA | `查看回应` | 静态 | 已有 |
| 状态 | 已完成 + 未提交 | `已完成 · 未提交 2` | 派生 | 已有 |
| 状态 | 已结束仍待回应 | `已结束 · 待回应 5` | `pending_responses` | 已有 |

### 4.2 汇总与筛选

| 位置 | 字段 | 设计值 | 契约来源 | 状态 |
|---|---|---|---|---|
| 汇总 | 任务总数 | `共 4 个任务` | `stats.all` | 已有 |
| 汇总 | 待回应总条数 | `15 条待回应` | `stats.pending_responses` | 已有 |
| chip | 全部 | `4` | `stats.all` | 已有 |
| chip | 进行中 | `2` | `stats.active` | 已有 |
| chip | 待回应 | `2` | `stats.pending` | 已有 |
| chip | 待提交 | `2` | `stats.todo` | 已有 |
| chip | 已结束 | `2` | `stats.ended` | 已有 |

> 汇总与 chip 计数不受当前筛选影响；生产必须使用服务端 `stats`，不能用当前页列表二次统计。

## 5. 状态

| 状态 | 深链 | 可见任务 | 表现 | 证据 |
|---|---|---|---|---|
| 默认（全部） | `index.html` | 301 / 302 / 303 / 304 | 4 张卡；汇总 4 / 15 | `evidence/teacher-09-tasks-index/default.json` |
| 进行中 | `?state=active` | 301 / 302 | 302 过了结束日仍进行中（`allow_late_submission=true`） | `active.json` |
| 待回应 | `?state=pending` | 301 / 304 | 304 已结束但仍待回应 5 | `pending.json` |
| 待提交 | `?state=todo` | 301 / 302 | 用 `unsubmitted_count`，不用减法 | `todo.json` |
| 已结束 | `?state=ended` | 303 / 304 | 303 已完成·未提交 2；304 待回应 5 | `ended.json` |
| 空态 | `?state=empty` | 0 | 隐藏汇总/筛选/列表，显示空态卡 + 新建任务 | `empty.json` |
| 轻任务夹具 | `?fixture=light` | 901 | 1 张卡；隐藏待回应/待提交 chip；不出现记录态 | `light.json` |
| 旧 `?state=done` | — | — | 回落「全部」，不再表示已完成 | 代码 `initFromQuery` |
| 未知 state | — | — | 回落「全部」 | 代码 `initFromQuery` |

> 筛选 chip 的 0 条结果没有独立空态文案；当前代码只清空列表。`[TBC]` 是否补「没有符合条件的任务」。
> 10 回应成功后通过 `teacher_state` 的 `task.<id>.responded` 扣减本页待回应；不重拉列表也能保持一致。

## 6. 交互

| 动作 | 结果 | 目标 / 参数 | 状态保持 |
|---|---|---|---|
| 点 chip | 调用服务端 `filter` 重新拉取记录型任务；chip 高亮；`stats` 始终为班级总量 | — | 否 |
| 点任务卡（含「查看回应」） | 打开任务详情 | `10-tasks-detail?from=09&id=<task_id>` | — |
| 点「+」/ 空态「新建任务」 | 打开创建页 | `10a-tasks-create?from=09` | — |
| 点返回 | 有历史则 back，无历史回任务列表 | — | — |
| 10 回应后返回 | `onShow` 重新拉取列表与 `stats`；待回应数使用服务端快照，不用页面内减法 | — | — |

> 任务卡是 `<button>`，键盘可聚焦、回车打开；卡内文字全部用 `<span>`，避免 button 嵌套。

## 7. 业务规则

1. **有效进行中** = `status=1` 且（`allow_late_submission=true` 或 `end_date >= 今天`）。过了结束日但允许补交，仍是进行中。
2. **已结束** = 不满足有效进行中。它包含「已完成」「已结束未提交」「已结束仍待回应」三种，不等于已完成。
3. **待回应** = `pending_responses > 0`，**不限任务是否结束**；已结束但仍有未处理提交的任务必须留在待回应，否则失去入口。
4. **待提交** = 有效进行中且 `unsubmitted_count > 0`；`unsubmitted_count` 是当前在读未提交人数，不能用 `student_count - participant_count` 反推。
5. **已完成** = 已结束 + 至少 1 个孩子参与 + `pending_responses = 0`；已完成仍要暴露未提交人数（`已完成 · 未提交 2`），不能说「已收齐」。
6. **参与分子只数当前在读**：301 的 `participant_count=18` 含 1 位已转班历史提交者；列表显示 17/28，并用「另 1 位已转班」脚注，不把转班混进分母或未提交。
7. **未提交拆分**：301 的当前在读未提交 11 = 8 未提交 + 3 家长未绑定；进度区只显示 `unsubmitted_only`（8），卡脚单独显示 `unbound_count`（3），不得把未绑定混进「未提交 11」。字段缺失/null 或 `unsubmitted_only + unbound_count != unsubmitted_count` 时显示「暂不可用」。
8. **内部已阅不算回应**：301 的 10 条待回应里有 4 条老师内部已阅，仍显示待回应 10；本页不出现「已阅 / 已读」。
9. **汇总不受筛选影响**：`共 4 个任务 · 15 条待回应` 是班级总量；chip 计数是各视图任务数。
10. **A 页面不出现星星/公开/积分/草稿**；也不出现「老师已阅」。
11. **v1 无分页/搜索/下拉刷新**；列表一次取当前班级任务（契约支持分页，但设计不展示分页器）。
12. **当前周期跨端一致**：允许补交且进行中时 daily/weekly 锚点为当前业务日期，否则为 `min(当前业务日期, end_date)`；once 使用完整任务周期。家长提交日期、家长当前周期、老师 `pending_period` 与周期汇总回应共用该口径。老师列表响应 `business_date` 与筛选、列表项、`stats` 来自同一 RR 快照；客户端优先使用它，缺失时按 `Asia/Shanghai` 计算，不回退设备日期。
13. **撤回不计当前参与/待回应**：`participant_count`、`pending_responses`、`pending_period` 排除 `withdrawn_at` 非空的提交；撤回孩子按当前在读范围计入未提交。修改条仍计一次参与并回到待回应。

## 8. 接口映射与缺口

| 能力 | 契约 | 关键字段 | 状态 |
|---|---|---|---|
| 任务列表 | `GET /teacher/tasks?page&page_size&filter=&record_only=true` | `id,title,description,frequency,start_date,end_date,target_student_id,status,allow_late_submission,participant_count,current_participant_count,transferred_count,student_count,unsubmitted_count,unsubmitted_only,unbound_count,pending_responses,pending_period,period_start,period_end,business_date` | T6b 已补齐服务端筛选与统计；review fix 统一 RR 快照 |
| 列表汇总 | 同上 → `stats` | `all,active,pending,todo,ended,completed,pending_responses` | T6b 已补齐；record_only 时只统计记录型子集 |
| 任务详情 | `GET /teacher/tasks/:id` | 详情字段 | 10 使用 |
| 回应提交 | `POST /teacher/tasks/:id/checkins/:checkin_id/response` | `response_id` 等 | 10 使用 |
| 标记已阅 | `POST /teacher/tasks/:id/checkins/:checkin_id/read` | `responded_count` / `pending_count` | A 页面不提供入口；内部已阅不改变待回应 |

**缺口与冲突**：

- **已落地（2026-12-04，C5-T6b）**：`filter=all|active|pending|todo|ended|completed` 与完整 `stats` 已实现；`pending_responses` 只按 `response_id=0` 统计，`teacher_read_at` 不参与。
- **已落地（2026-12-04，C5-T6b）**：`current_participant_count` / `transferred_count` 与 `unsubmitted_only` / `unbound_count` 已返回，真实 MySQL 覆盖转班与未绑定。
- **已落地（2026-12-04，C5-T6b）**：`record_only=true` 让 A 页面列表与汇总只统计记录型任务；默认 API 保持 legacy 兼容。
- **已落地（C5-T6b review fix）**：`total`、列表项指标与 `stats` 共用 Repeatable Read 快照；真实 MySQL 并发撤回回归保证卡片与汇总不混读。
- `[TBC]` **客户端筛选 vs 服务端筛选**：设计按 4 条 mock 客户端筛选；契约要求 `filter` 在 SQL 中过滤并返回 `stats`。生产必须用服务端筛选，原型行为不能直接移植。
- **C5-T1 已落地（#278）**：`allow_late_submission` 全链返回，`active/ended` 与 stats 使用统一有效结束公式；真实 MySQL 覆盖班级/个体、上海午夜边界与 late daily/weekly 跨端周期锚点（TC-NEW-TSK-0147/0148/0152）。
- **C5-T5 已落地（#282，后端）**：列表 `participant_count/pending_responses/pending_period` 排除撤回；详情统计撤回孩子计入未提交，修改只计一条。真实 MySQL 覆盖班级/个体/活动/转班/已结束任务与并发（TC-NEW-TSK-0198/0200/0202）。
- **C5-T6b 已落地（#283，老师 09 UI）**：记录型列表、服务端筛选/统计、转班与未绑定拆分、新建/详情导航已实现；真实点击与 390×844 验收留 T6c（TC-NEW-TSK-0207–0211）。
- `[TBC]` **frequency 枚举映射**：设计显示「每日/一次性/每周」；契约 `frequency` 码需与 `system-enums` 对齐。
- `[TBC]` **筛选 0 条空态**：当前无文案，需产品确认。
- `[TBC]` **返回无历史**：`backOrToast` 只 toast；生产是否固定回 02 工作台需确认。

## 9. 验收标准

- [ ] AC1：390×844 渲染，无横向溢出，0 console error / pageerror。
- [ ] AC2：默认显示 4 张卡；汇总 `共 4 个任务 / 15 条待回应`；chip 计数 4/2/2/2/2。
- [ ] AC3：`active` 显示 301/302；`pending` 显示 301/304；`todo` 显示 301/302；`ended` 显示 303/304。
- [ ] AC4：303 显示 `已完成 · 未提交 2`，不出现「已收齐」；304 已结束仍显示 `待回应 5`。
- [ ] AC5：301 显示 `已参与 17/28` + `另 1 位已转班` + `未提交 8 · 未绑定 3`；不得用 `28-18=10` 少报。
- [ ] AC6：301 内部已阅 4 条不影响 `待回应 10`；页面无「已阅/已读」文案。
- [ ] AC7：点 301/302/303/304 卡分别进入 `10?from=09&id=<id>`；10 的返回键回 09。
- [ ] AC8：`+` 与空态「新建任务」进入 `10a?from=09`；10a 返回 09。
- [ ] AC9：`?fixture=light` 只显示 901，隐藏待回应/待提交 chip，不出现记录态。
- [ ] AC10：`?state=done` 与未知值回落「全部」。
- [ ] AC11：无星星/公开/积分/草稿；无「老师已阅」。
- [ ] AC12：10 回应后返回，`onShow` 重新拉取列表与 `stats`，对应任务待回应使用服务端快照。
- [ ] AC13：任务卡键盘可聚焦、回车打开；chip 触控高度 ≥44px。
- [x] AC14：后端列表与详情统计排除撤回，撤回孩子计入未提交；修改只计一条参与并回到待回应。
- [ ] AC15：#318 静态门禁已通过（09 使用批准 DNA token、无 legacy 品牌渐变/暖阴影，G9 排除状态不在 v1 manifest/gallery/shots）；runtime / 视觉证据 pending #326。
- [ ] AC16：390×844 DNA 视觉与真实点击证据 pending #326；未完成前不得 accept。
- [ ] AC17：301 进度区显示「未提交 8」，卡脚显示「未提交 8 · 未绑定 3」；全部未绑定时进度区不显示「未提交 3」。
- [ ] AC18：09 不注册 `onPullDownRefresh`，`pages.json` 不启用下拉刷新；缺失/null 统计显示「暂不可用」。

## 10. 待决 / TBC

| 编号 | 问题 | 影响 | 建议 |
|---|---|---|---|
| Q1 | 内部已阅是否计入待回应 | 列表与详情统计 | **已决定（2026-11-29）**：按设计，计入；契约 delta `pending_responses` 只按 `response_id=0` |
| Q2 | 转班人数 | 参与分子/脚注 | **已决定（2026-11-29）**：补 `transferred_count` / `current_participant_count` |
| Q3 | 未绑定拆分 | 卡脚文案 | **已决定（2026-11-29）**：补 `unsubmitted_only` / `unbound_count` |
| Q4 | 筛选 0 条 | 空态 | 补「没有符合条件的任务」+ 清除筛选 |
| Q5 | 生产筛选 | 正确性/分页 | 服务端 `filter` + `stats`，禁止客户端二次统计 |
| Q6 | 返回无历史 | 导航 | 固定回 02 工作台，或保留 toast |

## 11. 证据

- DOM/状态：`docs/product/evidence/teacher-09-tasks-index/{default,active,pending,todo,ended,empty,light}.json`
- 截图：同目录 `*.png`
- 行为源码：`teacher/09-tasks-index/app.js`、`_shared/task-fixtures.js`、`_shared/teacher-demo-state.js`
- 页面说明：`teacher/09-tasks-index/notes.md`
- #318 静态证据：`teacher/tests/task-record-ui.test.mjs` 覆盖 09 DNA token 与 G9 v1 页集；runtime / 视觉证据 pending #326。
- 契约：`backend/api/api-teacher/09-class-and-tasks.md` §8、§9
