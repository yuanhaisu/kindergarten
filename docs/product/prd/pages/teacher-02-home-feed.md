# 老师端 · 02 工作台 · 学生作品流

> 设计：`docs/design-previews/2026-11-19-teacher-dna-validation/teacher/02-home-feed`
> 契约：`backend/api/api-teacher/03-home.md`、`04-notices.md`、`06-growth.md`
> 状态：P2 老师端收尾；设计基线 `design-v1.0.2` / `eadbf0bd`

## 1. 页面定位

老师打开小程序后的工作台。首屏回答三件事：今天班里到了多少人、有哪 3 件要处理、有没有待确认通知；下方是班级作品流。v1 不把 8 个功能入口等权铺开，也不把工作台做成待办列表。

## 2. 入口与出口

| 类型 | 来源 / 目标 | 参数 | 说明 |
|---|---|---|---|
| 入口 | 小程序启动 / 工作台 tab | — | 老师端首页 |
| 入口 | 01 / 06 / 08 / 09 返回 | `from=02` | 返回工作台 |
| 出口 | 今日条 / `?sheet=todos` | — | 今日待处理 sheet |
| 出口 | 待确认通知入口 | `from=02&filter=pending` | → `08-notice-index` |
| 出口 | 待确认通知卡 | `id=<notice>&tab=unconfirmed` | → `08b-notice-receipts` |
| 出口 | 通知 todo「去提醒」 | `id=201&tab=unread&from=02` | → `08b-notice-receipts` |
| 出口 | 成长 todo「去记录」 | `from=02` | → `01-growth-create` |
| 出口 | 邀请家长绑定「查看名单」 | `?sheet=roster` | 本页 sheet |
| 出口 | 更多「成长记录」 | `from=02` | → `06-growth-index` |
| 出口 | 更多「全部通知」 | `from=02` | → `08-notice-index` |
| 出口 | 更多「亲子任务」 | `from=02` | → `09-tasks-index` |
| 出口 | 快捷「发通知/接送/审批/相册」 | — | 设计为 toast 占位，生产目标 `[TBC]` |
| 出口 | 底部导航 | — | 设计 `href="#"` 占位，生产目标 `[TBC]` |

## 3. 布局

- 状态栏 `10:20`；页头头像「王」+「早上好，王老师」+「小一班 · 主班老师」+ 消息铃。
- 日期行：`今天 · 11 月 20 日 周五` + 查看。
- 今日条：`26 人在园` / `2 人请假` / `3 件待处理`。
- 待确认通知入口：`2 条通知 · 5 位待确认家长` + 查看。
- 快捷动作：发通知 / 接送 / 审批 / 相册。
- 更多模块：成长记录 / 全部通知 / 亲子任务。
- 邀请家长绑定卡：说明 +「查看名单」。
- 班级作品：`今天 3 条作品` + 全部 › + 今天/本周筛选；作品卡（孩子/班级/时间/照片/正文/类型标签/评论数）。
- 底部导航：工作台（当前）/ 班级 / 消息 / 我的。
- 今日待处理 sheet：3 件，标题 + 类型标签 + 说明 + 时间 + 动作。
- 邀请名单 sheet：学号 + 已绑定家长数 + 主家长 + 复制。

## 4. 字段

| 区域 | 字段 | 设计示例 | 契约来源 | 状态 |
|---|---|---|---|---|
| 页头 | 老师/班级/角色 | `王老师` / `小一班` / `主班老师` | `class_info.name/title_label`；用户资料 | 已有 |
| 日期 | 今天 | `11 月 20 日 周五` | `overview.date/weekday` | 已有 |
| 今日条 | 在园 | `26 人` | `attendance.present` | 已有 |
| 今日条 | 请假 | `2 人` | `attendance.leave` | 已有 |
| 今日条 | 待处理 | `3 件` | `pending_approvals` / `todos.total` | 部分；两个字段口径需统一 |
| 待确认 | 通知条数 | `2 条通知` | 无直接聚合字段 | `[GAP]` |
| 待确认 | 家长人数 | `5 位待确认家长` | 无直接聚合字段 | `[GAP]` |
| Todo | 类型 | `请假审批` / `通知未读提醒` / `成长记录待提交` | `todos[].type` | 已有 |
| Todo | 标题/说明/时间 | 乐乐奶奶请假… / 感冒发烧… / 07:30 | `title/description/created_at` | 已有 |
| Todo | 数字 | `28 位未读` | `reference_id` + 回执 | 部分 |
| Todo | 动作 | 通过/驳回/去提醒/去记录 | `todos[].actions` | 已有 |
| 邀请 | 学号/绑定 | `2025001` / `已绑定 2 位家长 · 妈妈 李娟` | `class/students` | 部分；绑定摘要 `[GAP]` |
| 作品 | 孩子/班级/时间 | `乐乐 · 小一班 · 今天 10:20` | growth logs | 已有 |
| 作品 | 内容/照片 | 记录正文 + 示例照片 | growth logs | 已有 |
| 作品 | 类型/评论 | `成长记录` / `2 条评论` | growth logs + comments | 已有 |
| 底栏 | 4 项 | 工作台/班级/消息/我的 | 静态 | 设计占位 |

## 5. 状态

| 状态 | 深链 | 表现 | 证据 |
|---|---|---|---|
| 默认 | `index.html` | 今日条 3 件；两个 sheet 关闭；作品流 3 条 | `evidence/teacher-02-home-feed/default.json` |
| 今日待处理 | `?sheet=todos` | 3 件明细：请假审批 / 通知未读 / 成长待提交 | `todos.json` |
| 邀请名单 | `?sheet=roster` | 学号 + 绑定摘要 + 复制 | `roster.json` |

> 两个 sheet 互斥；打开时主内容、底栏、FAB 加 `inert`/`aria-hidden`，Esc/X/遮罩关闭并归还焦点。

## 6. 交互

| 动作 | 结果 | 目标 / 参数 |
|---|---|---|
| 点今日条 / 查看 | 打开今日待处理 sheet | `sheet=todos` |
| 请假「通过」 | 行内「已通过 · 已从待处理移除」+ toast；3→2 | 本页；`PUT /todos/:id/action` |
| 请假「驳回」 | 行内「已驳回 · 已从待处理移除」+ toast；3→2 | 本页 |
| 通知 todo「去提醒」 | 打开 201 未读名单 | `08b?id=201&tab=unread&from=02` |
| 成长 todo「去记录」 | 打开写成长记录 | `01-growth-create?from=02` |
| 点待确认入口 | 打开 08 待确认筛选 | `08?from=02&filter=pending` |
| 点待确认卡 | 打开 08b 待确认 tab | `08b?id&tab=unconfirmed` |
| 查看名单 | 打开邀请名单 sheet | `sheet=roster` |
| 复制学号 | toast「已复制 2025001」 | 本页 |
| 全部 / 今天 / 本周 | 作品流筛选 | 本页 |
| 快捷动作 | 设计 toast（发通知/接送核验/请假审批/班级相册） | `[TBC]` 生产目标 |
| 底部导航 | 设计 `href="#"` 占位 | `[TBC]` 生产目标 |

## 7. 业务规则

1. **3 件待处理**来自 `GET /teacher/home/todos`，固定为请假审批 / 通知未读提醒 / 成长记录待提交；每件有动作，不把 3 件直接铺首屏。
2. **两种通知口径不能混**：3 件里的通知 todo 是 201 的 28 位未读家长；「待确认通知」入口是 202/203 的 2 条通知、5 位已读未确认家长。`unread_notices` 是未读通知条数，不是家长数。
3. **请假 inline**：通过/驳回在本页 sheet 完成，不新增教师请假页；处理后行内保留结果，3→2。
4. **通知去提醒是导航**：本页不伪造提醒成功，落到 08b 未读 tab，由 08b 的「站内提醒未读」触发。
5. **成长去记录**：进 01，带 `from=02`；发布后返回 02 并移除成长待办（`growth_done=1`）。
6. **邀请名单**：学号 + 已绑定家长数 + 主家长摘要；多家长家庭只取主家长；复制学号 toast。
7. **作品流**：班级作品 3 条，今天/本周筛选；卡片显示孩子/班级/时间/照片/正文/类型/评论数。
8. **A 页面不出现 public/star/points/draft**；不出现「老师已阅」。

## 8. 接口映射与缺口

| 能力 | 契约 | 关键字段 | 状态 |
|---|---|---|---|
| 概览 | `GET /teacher/home/overview` | `date,weekday,class_info,attendance,pending_approvals,unread_notices` | 部分 |
| 待办 | `GET /teacher/home/todos` | `type,title,description,reference_id,actions,priority,created_at` | 已有 |
| 处理待办 | `PUT /teacher/home/todos/:id/action` | `action,remark` → `status,message` | 已有 |
| 待确认聚合 | 无直接端点 | 202/203 的 `read_count - confirmed_count` | `[GAP]` |
| 回执 | `GET /teacher/notices/:id/read-status` | 未读/待确认名单 | 08b 使用 |
| 提醒 | `POST /teacher/notices/:id/remind` | `reminded_count` | 08b 使用 |
| 成长流 | `GET /teacher/growth/logs` | 作品/评论数 | 部分 |
| 班级学生 | `GET /teacher/class/students` | 学号/家长绑定 | 部分 |

**缺口**：

- `[GAP]` **待确认聚合**：入口显示「2 条通知 / 5 位待确认家长」，契约无班级级聚合；需 overview 补字段，或客户端逐条查 read-status（分页/性能风险）。
- `[GAP]` **邀请名单绑定摘要**：设计显示「已绑定 2 位家长 · 妈妈 李娟」；`class/students` 是否返回绑定摘要/主家长需核对。
- `[GAP]` **作品流数据**：设计 3 条作品 + 评论数；`GET /teacher/growth/logs` 是否含评论数/类型标签需核对。
- `[TBC]` **快捷动作**：发通知/接送/审批/相册在设计中是 toast 占位，未接页面；生产目标需定义。
- `[TBC]` **底部导航**：4 项 `href="#"` 占位；生产目标需定义（班级/消息/我的）。
- `[TBC]` **今日条数字**：`pending_approvals` 与 `todos.total` 口径需统一；设计 3 件。
- `[TBC]` **Todo 条数**：设计固定 3 件；生产 todos 可能更多，sheet 是否分页/滚动需定义。
- `[TBC]` **`unread_notices`**：仅概览用，不能用于待确认人数。

## 9. 验收标准

- [ ] AC1：390×844 渲染，无横向溢出，0 console error / pageerror。
- [ ] AC2：默认今日条 26/2/3；待确认入口 2 条/5 位；作品流 3 条。
- [ ] AC3：点今日条打开 3 件明细；请假通过/驳回后行内结果 + 3→2。
- [ ] AC4：通知 todo → `08b?id=201&tab=unread&from=02`；成长 todo → `01?from=02`。
- [ ] AC5：待确认入口 → `08?from=02&filter=pending`；卡 → `08b?id&tab=unconfirmed`。
- [ ] AC6：邀请名单 sheet 显示学号/绑定摘要；复制 toast；关闭归还焦点。
- [ ] AC7：两个 sheet 互斥、inert、Esc/X/遮罩关闭。
- [ ] AC8：作品流今天/本周筛选可用；卡片字段完整。
- [ ] AC9：无 public/star/points/draft；无「老师已阅」。

## 10. 待决 / TBC

| 编号 | 问题 | 影响 | 建议 |
|---|---|---|---|
| Q1 | 待确认聚合 | 入口数字 | overview 补 `pending_confirm_notices/accounts` |
| Q2 | 绑定摘要 | 邀请名单 | `class/students` 补绑定摘要/主家长 |
| Q3 | 作品流字段 | Feed | 明确 growth logs 的评论数/类型 |
| Q4 | 快捷动作目标 | 可用性 | 定义 4 个快捷入口生产路由 |
| Q5 | 底部导航目标 | 导航 | 定义班级/消息/我的 |
| Q6 | Todo 条数/分页 | 完整性 | 明确 sheet 加载方式 |

## 11. 证据

- DOM/状态：`docs/product/evidence/teacher-02-home-feed/{default,todos,roster}.json`
- 截图：同目录 `*.png`
- 源码：`teacher/02-home-feed/{app.js,index.html,notes.md}`、`_shared/teacher-fixtures.js`、`_shared/notice-mock.js`
- 契约：`backend/api/api-teacher/03-home.md`、`04-notices.md`、`06-growth.md`
