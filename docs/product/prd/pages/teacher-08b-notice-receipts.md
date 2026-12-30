# 老师端 · 08b 查看回执

> 设计：`docs/design-previews/2026-11-19-teacher-dna-validation/teacher/08b-notice-receipts`
> 契约：`backend/api/api-teacher/04-notices.md`
> 状态：P2 通知模块；G7/#317 收口（只提醒未读、24h 去重、无失败/撤回/重发/删除/取消定时）；跨小程序分享 BLOCKED（缺 URL Link/Short Link），DNA/runtime pending #326

## 1. 页面定位

待审核通知不提供回执入口。仅在实际发布后开始统计，历史已撤回通知保留原有只读规则。

老师查看一条通知的家长回执名单：未读 / 已读待确认 / 已确认 / 全部已读。按家长账号统计（28 位家长账号，一个家庭一行），只展示家长名、关系、幼儿、状态与时间；不展示手机号。站内提醒只作用于未读家长；已读未确认没有提醒端点，分享入口只展示跨小程序分享阻塞说明。

## 2. 入口与出口

| 类型 | 来源 / 目标 | 参数 | 说明 |
|---|---|---|---|
| 入口 | 08a「查看回执」 | `id=<notice>&tab=unread` | 默认未读 |
| 入口 | 08 待确认筛选卡 | `id=<notice>&tab=unconfirmed` | 待确认名单 |
| 入口 | 02 真实通知 `remind` 待办 | `from=02&id=<notice>&tab=unread` | 未读名单；返回 02 |
| 入口 | 02 待确认通知待办 | `from=02&id=<notice>&tab=unconfirmed` | 返回 02 |
| 出口 | 返回键 | `from=02` → 02；否则 08a?id | 保留来源 |
| 出口 | 分享到班级群 | — | 打开分享阻塞说明，本页内 |
| 出口 | 站内提醒未读 | — | `POST /teacher/notices/:id/remind` |
| 出口 | 无回执「返回通知详情」 | — | → 08a?id |

## 3. 布局

- 状态栏 `10:20`；页头返回键 + 标题「查看回执」+ `秋季运动会通知 · 小一班`。
- 概览：`21 已读 / 7 未读 / 18 已确认` + `28 位家长账号` + 口径说明「仅统计小程序内已读/已确认；班级群转发不计数」。
- Tabs：未读 7 / 待确认家长 3 / 已确认 18 / 已读家长 21（need_confirm=false 时只保留未读/已读）。
- Tab 提示（本版实现）：待确认「已读但还没有点确认的家长。」；已读「已读 21 = 待确认 3 + 已确认 18」；未读/已确认无提示，`need_confirm=false` 时全部不显示。设计稿的未读「N 位家长未读」与待确认提示中的分享指引随动作条一并未实现（见 §8 GAP）。
- 名单：头像、家长名、关系、幼儿 + 班级、状态 + 时间；未读「尚未打开」；`need_confirm=false` 的已读行显示「已读」。
- 已撤回：概览上方显示「已撤回 · 以下为撤回前数据」，回执为撤回前冻结数据。
- 动作条：未读 tab → 分享入口（明确阻塞）+ 站内提醒未读；待确认 → 仅分享入口（明确阻塞）；已确认/已读 → 无动作条。
- 搜索：按家长名/幼儿名即时过滤；0 条「没有找到匹配的家长」+ 清除搜索。
- 无回执：草稿/定时「还没有回执」。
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
| 动作 | 站内提醒 | `站内提醒未读` → `已提醒` | `POST /teacher/notices/:id/remind` | 已有；24h 去重 |
| 动作 | 分享 | `分享到班级群` | 阻塞说明；无跨小程序链接能力 | BLOCKED |
| 无回执 | 标题/说明 | `还没有回执` / `通知尚未发出，暂无回执` | 详情 `status` | 已有；草稿/定时 |

## 5. 状态

| 状态 | 深链 | 表现 | 证据 |
|---|---|---|---|
| 未读（默认） | `?id=202` / `&tab=unread` | 7 行未读；分享 + 站内提醒 | `evidence/teacher-08b-notice-receipts/unread.json` |
| 待确认 | `?id=202&tab=unconfirmed` | 3 行；仅分享入口（明确阻塞）；解释文案 | `unconfirmed.json` |
| 已确认 | `?id=202&tab=confirmed` | 18 行；无动作条 | `confirmed.json` |
| 已读家长 | `?id=202&tab=read` | 21 行；`21 = 3 + 18` 说明 | `read.json` |
| 搜索空 | `?id=202&q=zzz` | `没有找到匹配的家长` + 清除搜索 | `search-empty.json` |
| 提醒成功 | `?id=202&tab=unread&state=remind-success` | 按钮「已提醒」+ `已提醒 7 位未读家长` | `remind-success.json` |
| 无需确认 | `?id=201` | 只有未读/已读；28 位未读；可提醒 | `no-confirm.json` |
| 无回执（草稿/定时） | `?id=204` | `还没有回执` + 返回详情 | `no-stats.json` |
| 错误 | `?state=error` | 错误块 + 重试 | `error.json` |

> 未知 `id` 回落 202；未知 `tab` 回落 unread；`tab=unconfirmed|confirmed` 只在 `need_confirm=true` 时存在。`from=02` 时返回 02，否则回 08a。

## 6. 交互

| 动作 | 结果 | 目标 / 状态 |
|---|---|---|
| 切 tab | 只切当前名单与动作条，不改概览 | 本页 |
| 搜索 | 按家长名/幼儿名即时过滤当前 tab；0 条搜索空态 | 本页；`?q=` 仅原型直链 |
| 站内提醒未读 | 只提醒未读；24h 内重复/并发点击不重复写消息 | `POST /teacher/notices/:id/remind` |
| 分享到班级群 | 分享 sheet；显示跨小程序分享阻塞说明 | 本页 |
| 点返回 | `from=02` → 02；否则 08a?id | 保留来源 |
| 无回执返回 | 返回通知详情 | 08a?id |

## 7. 业务规则

1. **按家长账号统计**：28 位家长账号，一个家庭只取主家长；不按孩子或家庭计数；分母说明固定。
2. **四个 tab 口径**：未读 = `!is_read`；待确认 = `is_read && !is_confirmed`；已确认 = `is_confirmed`；已读 = `is_read`（= 待确认 + 已确认）。
3. **站内提醒只提醒未读**：专属园家长端停用或老师不能覆盖通知全部目标班级时，回执内显示权限提示，保留未读状态。整条通知都不发送，恢复后仍可提醒。`POST /:id/remind` 只作用于未读家长；已读未确认没有提醒端点，分享入口只展示跨小程序分享阻塞说明。
4. **不显示手机号**：契约无该字段；名单只展示家长名、关系、幼儿、状态、时间。
5. **只统计小程序内**：班级群转发不计数；概览下固定口径说明。
6. **v1 不做确认截止**：只区分未读/已读待确认/已确认，不做逾期提示、不做提醒禁用。
7. **A 页面不出现星星/公开/积分/草稿**；不出现「老师已阅」。

## 8. 接口映射与缺口

| 能力 | 契约 | 关键字段 | 状态 |
|---|---|---|---|
| 回执名单 | `GET /teacher/notices/:id/read-status?status=read\|unread\|unconfirmed\|confirmed&q&page&page_size` | `user_id,parent_name,student_name,relation,is_read,read_at,is_confirmed,confirmed_at,read_count,unread_count,confirmed_count,unconfirmed_count,total,total_count` | 已有（W2-2 + #317 q） |
| 站内提醒 | `POST /teacher/notices/:id/remind` | `reminded_count/skipped_count/unread_count` | 已有；24h 去重 |
| 通知详情 | `GET /teacher/notices/:id` | `title,class_names,need_confirm,status,read_stats` | 已有 |
| 分享 | 无（缺跨小程序 URL Link/Short Link） | — | BLOCKED；仅展示阻塞说明 |

**缺口**：

- **已关闭（W2-2 / W2-4）**：待确认 tab — 契约已支持 `status=unconfirmed`，服务端分页；`need_confirm=false` 时返回空名单。
- **已关闭（#317）**：搜索 — `read-status` 新增 `q`，按家长昵称/代表幼儿姓名搜索，四个全量计数不变。
- **已关闭（#317）**：站内提醒 — 路由已注册；只发未读，持久化 24h 去重，并发幂等。
- **BLOCKED（#317 review）**：跨小程序分享 — 当前仅有家长端小程序码能力，没有 URL Link/Short Link；老师端原生分享只能留在老师端 AppID，不能伪造 `pages/notice/detail` 路由。待跨应用链接基础设施补齐后重新验收。
- **已关闭（#317）**：分享入口的失败口径 — 不再返回家长端路由；点击后明确显示「跨小程序分享尚未接入，暂不能分享到家长端。」。
- **已关闭（#317 r3）**：无回执状态 — 草稿/定时深链不请求、不展示目标家长回执名单，统一显示「还没有回执」；已撤回仍展示撤回前数据。
- **已关闭（W2-4）**：分页 — 回执 overlay 固定 `page_size=20`，滚动触底或「加载更多」翻页；切 tab 重置到第 1 页。
- **已关闭（W2-2）**：已读 tab 语义 — 契约 `status=read` 包含已确认（`read` = `unconfirmed` + `confirmed`）。
- **已关闭（W2-2）**：`total_count` — read-status 响应已提供 `total_count` 作为去重家长分母；`total` 为当前筛选行数。
- **已关闭（PR 272 review）**：`need_confirm=false` 的已读行 — 确认接口拒绝这类通知、`confirmed_count` 恒 0，已读 tab 行状态固定「已读」，不出现待确认/已确认语义。
- **已关闭（PR 272 review）**：已撤回回执提示 — overlay 覆盖详情 sheet 后，概览上方保留「已撤回 · 以下为撤回前数据」。

## 9. 验收标准

- [ ] AC1：390×844 渲染，无横向溢出，0 console error / pageerror。
- [x] AC2：202 概览 21/7/18；tabs 未读 7、待确认 3、已确认 18、已读 21；四个计数来自服务端全量口径，切 tab / 翻页不变。
- [ ] AC3：未读 tab 动作条 = 分享（明确阻塞）+ 站内提醒；待确认 = 仅分享（明确阻塞）；已确认/已读无动作条。
- [x] AC4：待确认文案「已读但还没有点确认的家长。」；已读文案「21 = 3 + 18」。
- [ ] AC5：搜索 `zzz` 显示「没有找到匹配的家长」+ 清除搜索；清除后恢复名单。
- [ ] AC6：站内提醒成功 → 按钮「已提醒」+「已提醒 7 位未读家长」；24h 内重复点击不重复写消息；不改变已读/已确认统计。
- [x] AC7：`?id=201` 只保留未读/已读两个 tab；28 位未读。
- [ ] AC8：`?id=204` 显示「还没有回执」+ 返回详情；不做发送失败态。
- [ ] AC9：`from=02` 返回 02；否则返回 08a?id；保留 `teacher_state`。（本版为同页 overlay，无独立路由）
- [x] AC10：名单不显示手机号；无截止/逾期；无星星/公开/积分/老师已阅。

## 10. 待决 / TBC

| 编号 | 问题 | 影响 | 建议 |
|---|---|---|---|
| Q1 | 待确认 filter | 分页正确性 | **已关闭（W2-2 / W2-4）**：契约已支持 `status=unconfirmed` |
| Q2 | 搜索参数 | 全量搜索 | **已关闭（#317）**：契约新增 `q` |
| Q3 | 无回执状态 | 草稿/定时/已撤回 | **已关闭（#317 r3）**：草稿/定时显示无回执态；已撤回保留撤回前数据 |
| Q4 | 分页 | 28+ 家长 | **已关闭（W2-4）**：page_size=20 + 加载更多 |
| Q5 | 已读 tab 语义 | 契约 filter | **已关闭（W2-2）**：`status=read` 含 confirmed |

## 11. 证据

- DOM/状态：`docs/product/evidence/teacher-08b-notice-receipts/{unread,unconfirmed,confirmed,read,search-empty,remind-success,no-confirm,no-stats,error}.json`
- 截图：同目录 `*.png`
- 源码：`teacher/08b-notice-receipts/{app.js,index.html,notes.md}`、`_shared/notice-mock.js`、`_shared/teacher-demo-state.js`
- 契约：`backend/api/api-teacher/04-notices.md`
