# 家长端 · 21 亲子任务（记录型）

> 设计：`docs/design-previews/2026-11-13-parent-dna-opendesign/parent-chosen/21-tasks`
> 契约：`backend/api/api-parent/06-task.md`
> 状态：P2 任务模块；设计基线 `design-v1.0.2` / `eadbf0bd`

## 1. 页面定位

家长查看当前孩子的记录型亲子任务：进行中、已结束两段，按「待提交 / 等老师看到 / 老师已回应 / 已结束·未提交 / 未回应 / 已回应」区分。v1 只有记录型任务，不展示任务墙、积分、星星、公开或草稿。

> **注意**：本目录 `README.md` 是 V2 任务积分提案，不是 v1 口径。v1 口径以 `record.js` 与 `?fixture=record` 为准；页面没有积分/streak。

## 2. 入口与出口

| 类型 | 来源 / 目标 | 参数 | 说明 |
|---|---|---|---|
| 入口 | 01 首页快捷「亲子任务」 | `fixture=record` | 记录面 |
| 入口 | 01 今晚一件事 CTA | `fixture=record&task=collect-leaves&state=...` | 直达详情，不经本页 |
| 入口 | 22 / 30 返回 | — | 回 21 |
| 出口 | 任务行 | `fixture=record&task=<id>&state=<state>` | → `22-tasks-detail` |
| 出口 | 未绑定 CTA | — | → `03-bind` |
| 出口 | 多孩切换 | `child=duoduo` | 本页切换孩子数据 |

## 3. 布局

- 状态栏 `10:20`；页头返回键 + 标题「亲子任务」+ 孩子标识（`乐乐 · 小一班` / `朵朵 · 小二班` / `未绑定孩子`）。
- 副行：`记录型任务 · 提交后等老师看到`。
- 「进行中」段：行数 + 任务行列表。
- 「已结束」段：行数 + 任务行列表。
- 任务行：图标 + 标题 + 状态 tag + 元信息（频率/截止/已提交时间）+ 右侧老师/未读标记/状态补充 + chevron。
- 空态：`还没有亲子任务 / 老师发布后，会出现在这里。`
- 未绑定：任务行「未绑定」+ 说明 +「绑定孩子」。

## 4. 字段

| 区域 | 字段 | 设计示例 | 契约来源 | 状态 |
|---|---|---|---|---|
| 页头 | 孩子 | `乐乐 · 小一班` | `student_id` / 当前孩子 | 已有 |
| 行 | 标题 | `收集十片叶子` | `title` | 已有 |
| 行 | 状态 tag | `待提交` / `等老师看到` / `老师已回应` / `已结束·未提交` / `已结束·未回应` / `已结束·已回应` | `submitted_current_period` / `responded` / `status` / `checkin_count` | 部分；需组合派生 |
| 行 | 频率/截止 | `一次性 · 截止 11 月 23 日` / `今天 · 每天` | `frequency` / `start_date` / `end_date` | 已有 |
| 行 | 补交规则 | `可补交` / `已结束` | `allow_late_submission` + `status` + `end_date` | 后端已有；UI 后续 |
| 行 | 已提交时间 | `今天 · 每天 · 08:40 已提交` | `current_checkin.created_at` | 已有（C5-T4） |
| 行 | 老师 | `王老师` | `creator{id,nickname,avatar}` | 已有（C5-T4） |
| 行 | 未读回应 | `1 条新回应` | `has_unread_response` | 已有（C5-T4） |
| 行 | 补充未读 | `补充 1 条未读` | `has_unread_supplement` | 已有 |
| 行 | 已修改标记 | `已修改` | `current_checkin.version/updated_at` | 已有（C5-T4） |
| 未绑定 | 任务/老师/截止 | `秋天的叶子拼贴` / 王老师 / 截止 11 月 23 日 | 任务详情 | 已有 |

## 5. 状态

| 状态 | 深链 | 表现 | 证据 |
|---|---|---|---|
| 默认（乐乐） | `?fixture=record` | 进行中 3 项 + 已结束 3 项 | `evidence/parent-21-tasks/default.json` |
| 空列表 | `?fixture=record&state=empty` | 空态；无任务 | `empty.json` |
| 未绑定 | `?fixture=record&state=unbound` | 单任务「未绑定」+ 绑定孩子 | `unbound.json` |
| 多孩（朵朵） | `?fixture=record&state=duoduo` | 进行中 2 项 + 已结束 1 项 | `duoduo.json` |

> 默认行的「帮忙做一件家务」显示「已修改」并链到 22 `state=waiting-edited`；这是 #224 的轻量标记，不是独立状态。

## 6. 交互

| 动作 | 结果 | 目标 / 参数 |
|---|---|---|
| 点「收集十片叶子」 | 打开待提交详情 | `22?fixture=record&task=collect-leaves&state=pending` |
| 点「帮忙做一件家务」 | 打开已修改等待详情 | `22?fixture=record&state=waiting-edited` |
| 点「秋天的叶子拼贴」 | 打开老师已回应详情 | `22?fixture=record&task=leaf-collage&state=responded` |
| 点已结束行 | 打开对应结束态 | `22?...&state=ended-*` |
| 点未绑定「绑定孩子」 | 绑定孩子 | `03-bind` |
| 点多孩入口 | 切换孩子数据 | `state=duoduo` |
| 返回 | 回 01 | `01-home` |

## 7. 业务规则

1. **只做记录型任务**：`?fixture=record` 才渲染记录面；没有记录标记时是旧的 light 页面，不属于 v1。
2. **两段分组**：进行中/已结束；已结束保留「未提交 / 未回应 / 已回应」三种历史结果。
3. **状态派生**：`待提交` = 本周期未提交；`等老师看到` = 已提交且未回应；`老师已回应` = 主回应已关闭；已结束再叠加提交/回应结果。有效结束 = `status=0`，或 `allow_late_submission=false` 且上海业务日期晚于 `end_date`。当前周期与老师端同锚点：允许补交且进行中时取当前业务日期，否则取 `min(当前业务日期, end_date)`；once 不按日期区间过滤，只要存在一条当前孩子未删除且未撤回的提交即视为已提交。业务日期优先取列表响应 `business_date`（旧服务端回退概览 `date`），两处都缺失时不用设备日期推断补交/重交入口。
4. **未读**：主回应「1 条新回应」与补充「补充 1 条未读」分别表达，均按当前孩子 + 当前家长隔离；打开详情后调 `POST /parent/tasks/:id/read` 同时清除，已结束任务也可清除。
5. **多孩隔离**：切孩子传 `student_id` / `child`，任务、提交、回应都按当前孩子隔离。
6. **未绑定**：只展示任务信息，不能提交；CTA 绑定孩子。
7. **A 页面不出现积分/星星/公开/草稿/排行榜**；不出现「老师已阅」。
8. **v1 不展示任务墙**（23 hidden）。

## 8. 接口映射与缺口

| 能力 | 契约 | 关键字段 | 状态 |
|---|---|---|---|
| 任务列表 | `GET /parent/tasks?student_id&page&page_size&scope=active|checked|all` | `id,title,description,frequency,target_student_id,start_date,end_date,status,business_date,checked_in_today,submitted_current_period,responded,can_modify,can_withdraw,checkin_count,creator,current_checkin,has_unread_response,has_unread_supplement` | 已有（C5-T4）；C5-T6a 已接 UI |
| 任务详情 | `GET /parent/tasks/:id?student_id` | 详情 + `current_checkin` + `responses` + `history_summary/history_total` | 已有（C5-T4） |
| 清主/补充未读 | `POST /parent/tasks/:id/read?student_id` | `last_read_at` | 已有（C5-T4 起同时清除） |
| 绑定 | 绑定接口 | `student_id` | 03 使用 |

**缺口**：

- **C5-T4 已落地（#281）**：列表返回 `creator`、`current_checkin{id,created_at,updated_at,version,withdrawn}`、`can_modify/can_withdraw`、`has_unread_response/has_unread_supplement`；主回应未读直接兼容存量 `response_id`，按 `(task,user,student)` 隔离（TC-NEW-TSK-0189/0190）。
- **C5-T6a 已落地（#283）**：`scope=all` 拉取后按服务端有效 `status` 分为进行中/已结束；列表展示老师、最近提交时间、主/补充未读、已修改/已撤回与补交状态；仅精确记录型任务进入 A 页面，legacy 任务不再提供入口。
- **C5-T1 已落地（#278）**：家长列表/详情返回 `allow_late_submission`，`scope=active` 与 `status` 使用有效结束公式；补交提交日期、家长当前周期与老师 period/pending/汇总回应使用同一锚点，once 补交在读侧不按日期区间过滤（TC-NEW-TSK-0147/0148/0152/0159）。
- **C5-T6a 已落地（#283）**：未开始任务在进行中段显示「未开始」，不提供提交入口；真实点击与跨端验收留待 T6c。
- `[TBC]` **分页**：设计 3+3 行无分页；T6a 使用 `page_size=50`，更大数据量的分段加载留待后续迭代。

## 9. 验收标准

- [ ] AC1：390×844 渲染，无横向溢出，0 console error / pageerror。
- [ ] AC2：默认进行中 3 项 + 已结束 3 项；标签/元信息/未读标记与设计一致。
- [ ] AC3：各行链接到 22 对应 `task` / `state`；`waiting-edited` 正确。
- [ ] AC4：空态显示「还没有亲子任务 / 老师发布后，会出现在这里。」。
- [ ] AC5：未绑定显示「未绑定」+ 说明 +「绑定孩子」→ 03。
- [ ] AC6：多孩入口切换后显示朵朵 2+1 项，数据隔离。
- [ ] AC7：无积分/星星/公开/草稿/任务墙；无「老师已阅」。
- [ ] AC8：打开详情后主回应与补充未读同时清除（22 调用 read）。

## 10. 待决 / TBC

| 编号 | 问题 | 影响 | 建议 |
|---|---|---|---|
| Q1 | 列表提交时间 | 行元信息 | C5-T4 已返回 `current_checkin.created_at/updated_at` |
| Q2 | 列表任务老师 | 行右侧 | C5-T4 已返回 `creator{id,nickname,avatar}` |
| Q3 | 主回应未读 | 红点 | C5-T4 已返回 `has_unread_response`，与补充未读独立 |
| Q4 | 本期操作 | 行标记 | 仅本期已提交且 `current_period_event` 为 modified 或 resubmitted 时分别显示「已修改」或「已重新提交」。撤回只显示一次状态，跨期不展示旧操作或旧提交时间。 |
| Q5 | 分段请求 | 数据完整性 | C5-T6a 已用 `scope=all` 拉取后按有效 `status` 分组 |
| Q6 | 未开始任务 | 列表范围 | C5-T6a 在进行中段显示「未开始」，不提供提交入口 |

## 11. 证据

- DOM/状态：`docs/product/evidence/parent-21-tasks/{default,empty,unbound,duoduo}.json`
- 截图：同目录 `*.png`
- 源码：`parent-chosen/21-tasks/record.js`、`_shared/demo-fixtures.js`、`_shared/demo-state.js`
- 契约：`backend/api/api-parent/06-task.md`
