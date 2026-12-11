# 老师端 · 08b 查看回执

> 设计：`docs/design-previews/2026-11-19-teacher-dna-validation/teacher/08b-notice-receipts`
> 契约：`backend/api/api-teacher/04-notices.md`
> 状态：P2 通知模块；设计基线 `design-v1.0.2` / `eadbf0bd`（含 08b 207 文案修复）

## 1. 页面定位

老师查看一条通知的家长回执名单：未读 / 已读待确认 / 已确认 / 全部已读。按家长账号统计（28 位家长账号，一个家庭一行），只展示家长名、关系、幼儿、状态与时间；不展示手机号。站内提醒只作用于未读家长；已读未确认没有提醒端点，只能分享到班级群。

## 2. 入口与出口

| 类型 | 来源 / 目标 | 参数 | 说明 |
|---|---|---|---|
| 入口 | 08a「查看回执」 | `id=<notice>&tab=unread` | 默认未读 |
| 入口 | 08 待确认筛选卡 | `id=<notice>&tab=unconfirmed` | 待确认名单 |
| 入口 | 02 真实通知 `remind` 待办 | `from=02&id=<notice>&tab=unread` | 未读名单；返回 02 |
| 入口 | 02 待确认通知待办 | `from=02&id=<notice>&tab=unconfirmed` | 返回 02 |
| 出口 | 返回键 | `from=02` → 02；否则 08a?id | 保留来源 |
| 出口 | 分享到班级群 | — | 分享 sheet，本页内 |
| 出口 | 站内提醒未读 | — | `POST /teacher/notices/:id/remind` |
| 出口 | 无回执「返回通知详情」 | — | → 08a?id |

## 3. 布局

- 状态栏 `10:20`；页头返回键 + 标题「查看回执」+ `秋季运动会通知 · 小一班`。
- 概览：`21 已读 / 7 未读 / 18 已确认` + `28 位家长账号` + 口径说明「仅统计小程序内已读/已确认；班级群转发不计数」。
- Tabs：未读 7 / 待确认家长 3 / 已确认 18 / 已读家长 21（need_confirm=false 时只保留未读/已读）。
- Tab 提示（本版实现）：待确认「已读但还没有点确认的家长。」；已读「已读 21 = 待确认 3 + 已确认 18」；未读/已确认无提示，`need_confirm=false` 时全部不显示。设计稿的未读「N 位家长未读」与待确认提示中的「暂时不能站内提醒；先分享到班级群」随动作条一并未实现（见 §8 GAP）。
- 名单：头像、家长名、关系、幼儿 + 班级、状态 + 时间；未读「尚未打开」；`need_confirm=false` 的已读行显示「已读」。
- 已撤回：概览上方显示「已撤回 · 以下为撤回前数据」，回执为撤回前冻结数据。
- 动作条：未读 tab → 分享 + 站内提醒未读；待确认 → 仅分享；已确认/已读 → 无动作条。
- 搜索：按家长名/幼儿名即时过滤；0 条「没有找到匹配的家长」+ 清除搜索。
- 无回执：草稿/定时「还没有回执」；发送失败「通知尚未发出，暂无回执」（设计意图）。
- 错误：`回执没有加载出来` + 重试。

## 4. 字段

| 区域 | 字段 | 设计示例 | 契约来源 | 状态 |
|---|---|---|---|---|
| 页头 | 通知标题/班级 | `秋季运动会通知 · 小一班` | `detail.title` / `class_names` | 已有 |
| 概览 | 已读 | `21` | `read_count` | 已有 |
| 概览 | 未读 | `7` | `unread_count` | 已有 |
| 概览 | 已确认 | `18` | `confirmed_count` | 已有 |
| 概览 | 分母 | `28 位家长账号` | `total_count` / 28 | 已有 |
| Tab | 未读/待确认/已确认/已读 | 7 / 3 / 18 / 21 | 服务端全量计数 | 已有（W2-2） |
| 名单 | 家长名 | `乐乐妈妈` | `parent_name` | 已有 |
| 名单 | 关系 | `妈妈` / `爸爸` | `relation` + 映射 | 已有 |
| 名单 | 幼儿/班级 | `乐乐 · 小一班` | `student_name` + 班级 | 部分；班级来自 detail |
| 名单 | 状态 | `未读` / `待确认` / `已确认` / `已读`（`need_confirm=false`） | `is_read` / `is_confirmed` | 已有 |
| 名单 | 时间 | `11月18日 09:23` / `尚未打开` | `read_at` / `confirmed_at` | 已有 |
| 动作 | 站内提醒 | `站内提醒未读` → `已提醒` | `POST remind` | `[GAP]` 路由未注册；本版不提供 |
| 动作 | 分享 | `分享到班级群` | 分享卡 | `[GAP]` 通知无分享卡端点 |
| 无回执 | 标题/说明 | `还没有回执` / `通知尚未发出，暂无回执` | 详情 `status` | 部分；207 bug |

## 5. 状态

| 状态 | 深链 | 表现 | 证据 |
|---|---|---|---|
| 未读（默认） | `?id=202` / `&tab=unread` | 7 行未读；分享 + 站内提醒 | `evidence/teacher-08b-notice-receipts/unread.json` |
| 待确认 | `?id=202&tab=unconfirmed` | 3 行；仅分享；解释文案 | `unconfirmed.json` |
| 已确认 | `?id=202&tab=confirmed` | 18 行；无动作条 | `confirmed.json` |
| 已读家长 | `?id=202&tab=read` | 21 行；`21 = 3 + 18` 说明 | `read.json` |
| 搜索空 | `?id=202&q=zzz` | `没有找到匹配的家长` + 清除搜索 | `search-empty.json` |
| 提醒成功 | `?id=202&tab=unread&state=remind-success` | 按钮「已提醒」+ `已提醒 7 位未读家长` | `remind-success.json` |
| 无需确认 | `?id=201` | 只有未读/已读；28 位未读；可提醒 | `no-confirm.json` |
| 无回执（草稿/定时） | `?id=204` | `还没有回执` + 返回详情 | `no-stats.json` |
| 发送失败 | `?id=207` | 「通知尚未发出，暂无回执」+「定时发送失败，重试发送后才会开始统计已读。」 | `send-failed.json`（2026-11-29 已修复） |
| 错误 | `?state=error` | 错误块 + 重试 | `error.json` |

> 未知 `id` 回落 202；未知 `tab` 回落 unread；`tab=unconfirmed|confirmed` 只在 `need_confirm=true` 时存在。`from=02` 时返回 02，否则回 08a。

## 6. 交互

| 动作 | 结果 | 目标 / 状态 |
|---|---|---|
| 切 tab | 只切当前名单与动作条，不改概览 | 本页 |
| 搜索 | 按家长名/幼儿名即时过滤当前 tab；0 条搜索空态 | 本页；`?q=` 仅原型直链 |
| 站内提醒未读 | 只提醒未读；按钮变「已提醒」+ 内联说明 | `POST /teacher/notices/:id/remind` |
| 分享到班级群 | 分享 sheet；群卡片不可撤回说明 | 本页 |
| 点返回 | `from=02` → 02；否则 08a?id | 保留来源 |
| 无回执返回 | 返回通知详情 | 08a?id |

## 7. 业务规则

1. **按家长账号统计**：28 位家长账号，一个家庭只取主家长；不按孩子或家庭计数；分母说明固定。
2. **四个 tab 口径**：未读 = `!is_read`；待确认 = `is_read && !is_confirmed`；已确认 = `is_confirmed`；已读 = `is_read`（= 待确认 + 已确认）。
3. **站内提醒只提醒未读**：`POST /:id/remind` 只作用于未读家长；已读未确认没有提醒端点，只能分享到班级群。
4. **不显示手机号**：契约无该字段；名单只展示家长名、关系、幼儿、状态、时间。
5. **只统计小程序内**：班级群转发不计数；概览下固定口径说明。
6. **v1 不做确认截止**：只区分未读/已读待确认/已确认，不做逾期提示、不做提醒禁用。
7. **A 页面不出现星星/公开/积分/草稿**；不出现「老师已阅」。

## 8. 接口映射与缺口

| 能力 | 契约 | 关键字段 | 状态 |
|---|---|---|---|
| 回执名单 | `GET /teacher/notices/:id/read-status?status=read\|unread\|unconfirmed\|confirmed&page&page_size` | `user_id,parent_name,student_name,relation,is_read,read_at,is_confirmed,confirmed_at,read_count,unread_count,confirmed_count,unconfirmed_count,total,total_count` | 已有（W2-2） |
| 站内提醒 | `POST /teacher/notices/:id/remind` | `reminded_count` | `[GAP]` 路由未注册；本版不提供 |
| 通知详情 | `GET /teacher/notices/:id` | `title,class_names,need_confirm,status,read_stats` | 已有 |
| 分享卡 | 无（任务分享卡不适用通知） | — | `[GAP]` 通知无分享卡端点 |

**缺口**：

- **已关闭（W2-2 / W2-4）**：待确认 tab — 契约已支持 `status=unconfirmed`，服务端分页；`need_confirm=false` 时返回空名单。
- `[GAP]` **搜索没有契约参数**：契约无 `q`；设计 `?q=` 只用于原型直链。生产若搜索全量名单，需要 `q` 或客户端仅筛当前页。
- `[GAP]` **站内提醒路由未注册**：契约文档有 `POST /teacher/notices/:id/remind`，但 `server/internal/app/router.go` 尚未注册；本版回执 overlay 不提供提醒与分享动作。
- `[GAP]` **Tab 提示文案**：设计稿的未读「N 位家长未读」与待确认提示「暂时不能站内提醒；先分享到班级群」未实现；本版只显示待确认「已读但还没有点确认的家长。」与已读「已读 N = 待确认 X + 已确认 Y」，随动作条一并不做，待提醒/分享切片补齐。
- **已修复（2026-11-29，design-v1.0.2）**：207 的 `summary` 不在 `NOTICES`，原 `failed = summary && summary.status === 4` 为 false，页面显示通用「还没有回执 / 通知发布后才开始统计已读…」；修复为 `(summary && summary.status === 4) || (detail && detail.status === 4)`。`send-failed` 证据已重出，显示「通知尚未发出，暂无回执」+「定时发送失败，重试发送后才会开始统计已读。」。
- `[TBC]` **无回执状态**：草稿/定时/已撤回的 `read-status` 返回什么未定义；设计只覆盖草稿/定时，已撤回未覆盖。
- **已关闭（W2-4）**：分页 — 回执 overlay 固定 `page_size=20`，滚动触底或「加载更多」翻页；切 tab 重置到第 1 页。
- **已关闭（W2-2）**：已读 tab 语义 — 契约 `status=read` 包含已确认（`read` = `unconfirmed` + `confirmed`）。
- **已关闭（W2-2）**：`total_count` — read-status 响应已提供 `total_count` 作为去重家长分母；`total` 为当前筛选行数。
- **已关闭（PR 272 review）**：`need_confirm=false` 的已读行 — 确认接口拒绝这类通知、`confirmed_count` 恒 0，已读 tab 行状态固定「已读」，不出现待确认/已确认语义。
- **已关闭（PR 272 review）**：已撤回回执提示 — overlay 覆盖详情 sheet 后，概览上方保留「已撤回 · 以下为撤回前数据」。

## 9. 验收标准

- [ ] AC1：390×844 渲染，无横向溢出，0 console error / pageerror。
- [x] AC2：202 概览 21/7/18；tabs 未读 7、待确认 3、已确认 18、已读 21；四个计数来自服务端全量口径，切 tab / 翻页不变。
- [ ] AC3：未读 tab 动作条 = 分享 + 站内提醒；待确认 = 仅分享；已确认/已读无动作条。（本版不含分享/站内提醒动作条）
- [x] AC4：待确认文案「已读但还没有点确认的家长。」；已读文案「21 = 3 + 18」。
- [ ] AC5：搜索 `zzz` 显示「没有找到匹配的家长」+ 清除搜索；清除后恢复名单。（本版不含搜索）
- [ ] AC6：站内提醒成功 → 按钮「已提醒」+「已提醒 7 位未读家长」；不改变已读/已确认统计。（提醒路由未注册）
- [x] AC7：`?id=201` 只保留未读/已读两个 tab；28 位未读。
- [ ] AC8：`?id=204` 显示「还没有回执」+ 返回详情；`?id=207` 显示「通知尚未发出，暂无回执」+「定时发送失败，重试发送后才会开始统计已读。」。（生产入口仅在 `status=2/3` 且有回执时出现）
- [ ] AC9：`from=02` 返回 02；否则返回 08a?id；保留 `teacher_state`。（本版为同页 overlay，无独立路由）
- [x] AC10：名单不显示手机号；无截止/逾期；无星星/公开/积分/老师已阅。

## 10. 待决 / TBC

| 编号 | 问题 | 影响 | 建议 |
|---|---|---|---|
| Q1 | 待确认 filter | 分页正确性 | **已关闭（W2-2 / W2-4）**：契约已支持 `status=unconfirmed` |
| Q2 | 搜索参数 | 全量搜索 | 契约加 `q`，或明确只筛当前页 |
| Q3 | 207 文案 bug | 失败态 | **已修复（2026-11-29）**：`failed` 同时判断 `detail.status === 4` |
| Q4 | 无回执状态 | 草稿/定时/已撤回 | 明确各状态返回与文案 |
| Q5 | 分页 | 28+ 家长 | **已关闭（W2-4）**：page_size=20 + 加载更多 |
| Q6 | 已读 tab 语义 | 契约 filter | **已关闭（W2-2）**：`status=read` 含 confirmed |

## 11. 证据

- DOM/状态：`docs/product/evidence/teacher-08b-notice-receipts/{unread,unconfirmed,confirmed,read,search-empty,remind-success,no-confirm,no-stats,send-failed,error}.json`
- 截图：同目录 `*.png`
- 源码：`teacher/08b-notice-receipts/{app.js,index.html,notes.md}`、`_shared/notice-mock.js`、`_shared/teacher-demo-state.js`
- 契约：`backend/api/api-teacher/04-notices.md`
