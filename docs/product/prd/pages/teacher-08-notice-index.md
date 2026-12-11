# 老师端 · 08 通知列表

> 设计：`docs/design-previews/2026-11-19-teacher-dna-validation/teacher/08-notice-index`
> 契约：`backend/api/api-teacher/04-notices.md`
> 状态：P2 通知模块；设计基线 `design-v1.0.1` / `520152e`

## 1. 页面定位

老师查看本班通知的列表。目标是快速判断每条通知的状态（已发布/定时/草稿/已撤回/发送失败）、已读与待确认，并进入详情、回执或新建。v1 默认 **6 条通知**；发送失败 207 只作为 `?variant=failed` 参考态，不进默认列表。

## 2. 入口与出口

| 类型 | 来源 / 目标 | 参数 | 说明 |
|---|---|---|---|
| 入口 | 02 工作台通知入口 | `from=02` | 返回 02 |
| 入口 | 02 工作台真实 `remind` 待办 | `id=<notice>&tab=unread&from=02` | 打开真实通知详情并进入 08b 未读回执 |
| 入口 | 08a / 08b 返回 | — | 回 08 |
| 出口 | 通知卡「查看详情」 | `id=<notice>` | → `08a-notice-detail` |
| 出口 | 待确认筛选下的卡 | `id=<notice>` | 打开详情 sheet，可进 08b 待确认 tab |
| 出口 | 详情 sheet「查看全部回执」 | `id=<notice>&tab=unread` | → 08b 回执 overlay（同页，默认未读） |
| 出口 | ＋发通知 / 空态「发通知」 | — | → `03-notice-create` |
| 出口 | 草稿/定时/失败卡「编辑」 | `id=<notice>&state=edit` | → `03-notice-create` |
| 出口 | 失败提示行「去处理」 | `id=207` | → `08a-notice-detail` failed 态 |
| 出口 | 返回键 | — | → `02-home-feed` |

## 3. 布局

- 状态栏 `10:20`；页头「通知」+「小一班 · 11 月 20 日 周五」+「＋ 发通知」。
- 概览：`6 通知` / `3 已发布` / `56% 平均已读`。
- 状态筛选：全部 / 已发布 / 定时 / 待确认 / 草稿 / 已撤回。
- 类型筛选：全部 / 作业 / 带物 / 活动 / 健康 / 其他。
- 列表头：`共 6 条`（筛选后 `N 条 / 共 6 条`）。
- 通知卡：分类标签、状态 pill、时间、标题、正文摘要、班级/附件 chip、已读进度或状态说明、确认要求、待确认人数、`查看详情`。
- 空态：`还没有通知` + `发一条通知，家长在微信里就能收到。` + `发通知`。
- 筛选空态：`没有符合条件的通知` + `清除筛选`。
- 失败提示行（仅失败 variant）：`1 条通知发送失败 · 未送达家长 · 去处理`。

## 4. 字段

| 区域 | 字段 | 设计示例 | 契约来源 | 状态 |
|---|---|---|---|---|
| 概览 | 通知总数 | `6` | 列表 `total` / `list.length` | 部分；分页时需 stats |
| 概览 | 已发布数 | `3` | 列表按 `status=2` 计数 | 部分；需聚合 |
| 概览 | 平均已读 | `56%` | 无聚合字段；按 `read_rate` 平均 | `[GAP]` |
| 卡片 | 分类 | `带物` / `活动` / `健康` | `category_label` | 已有 |
| 卡片 | 状态 | `已发布` / `定时待发` / `草稿` / `已撤回` / `发送失败` | `status_label` / `status` | 部分；status 4 缺契约 |
| 卡片 | 时间 | `11月20日 08:00` | `published_at` / `created_at` / `scheduled_at` | 已有 |
| 卡片 | 标题/摘要 | `明天请带水壶` + 正文 | `title` / `content` | 已有 |
| 卡片 | 班级 | `小一班` | `class_names[]` | 已有 |
| 卡片 | 附件 | `1 个附件` | `attachments_count` | 已有 |
| 卡片 | 已读 | `已读 21/28 · 75%` | `read_count` / `total_count` / `read_rate` | 已有 |
| 卡片 | 确认要求 | `需家长确认` / `无需确认` | `need_confirm` | 已有 |
| 卡片 | 待确认人数 | `3 位待确认` | `unconfirmed_count` | 已有（W2-2） |
| 卡片 | 草稿/定时说明 | `仅自己可见 · 发布后开始统计已读` | `status` | 已有（客户端文案） |
| 卡片 | 已撤回说明 | `已撤回 · 家长已不可见` | `status=3` | 已有 |
| 卡片 | 发送失败说明 | `原定 11月22日 09:00 · 未送出` | `scheduled_at` + `status=4` / `send_error` | `[GAP]` |

## 5. 状态

| 状态 | 深链 | 表现 | 证据 |
|---|---|---|---|
| 默认 | `index.html` | 6 条：3 已发布 + 1 草稿 + 1 定时 + 1 已撤回；概览 6/3/56% | `evidence/teacher-08-notice-index/default.json` |
| 空列表 | `?state=empty` | 0 条；概览 0/0/—；空态 + 发通知 | `empty.json` |
| 筛选空态 | `?state=filter-empty` | 已发布 + 作业 0 条；`0 条 / 共 6 条` + 清除筛选 | `filter-empty.json` |
| 详情 sheet | `?state=detail-sheet` | 202 详情 sheet；回执 21/7/18；75%；1 附件 | `detail-sheet.json` |
| 未读名单 sheet | `?state=read-status-sheet` | 202 详情 + 未读名单展开 | `read-status-sheet.json` |
| 提醒成功 | `?state=remind-success` | 202 详情；按钮「已提醒 · 刚刚」+ 内联说明 | `remind-success.json` |
| 错误 | `?state=error` | 概览/筛选隐藏；错误块 + 重试 | `error.json` |
| 发送失败 variant | `?variant=failed` | 追加 207 发送失败卡 + 顶部失败提示行 | `failed-variant.json` |

> 08a 的撤回/删除通过 `teacher_state` 的 `notice.<id>.status=revoked|deleted` 回写：只改被操作卡片；deleted 卡片从列表移除。未知 `?state=` 回落 default。

## 6. 交互

| 动作 | 结果 | 目标 / 参数 |
|---|---|---|
| 点状态/类型 chip | 客户端筛选；列表头变 `N / 共 M`；0 条显示筛选空态 | — |
| 点待确认筛选下的卡 | 打开通知详情 | `08a?id=<notice>` |
| 点普通卡 /「查看详情」 | 打开通知详情 | `08a?id=<notice>` |
| 详情 sheet 内「查看全部回执」 | 打开回执 overlay（未读 tab） | 同页 08b；`tab=unread` |
| 详情 sheet 内「N 位待确认」 | 打开回执 overlay（待确认 tab） | 同页 08b；`tab=unconfirmed` |
| 点＋发通知 / 空态发通知 | 新建通知 | `03-notice-create` |
| 真实 `remind` 深链进入 | 按 `id` 拉取详情并打开 `tab` 回执；`from=02` 返回工作台 | 同页 08b overlay |
| 点草稿/定时/失败「编辑」 | 编辑通知 | `03?id=<notice>&state=edit` |
| 点失败提示行 | 打开失败详情 | `08a?id=207` |
| 点返回 | 回工作台 | `02-home-feed` |

> 本版不提供「再次提醒」：`POST /teacher/notices/:id/remind` 路由未注册，详情 sheet 的提醒按钮与 API 调用已移除。

## 7. 业务规则

1. **默认 6 条**：3 已发布（201/202/203）+ 1 草稿（204）+ 1 定时（205）+ 1 已撤回（206）；207 发送失败只在 `variant=failed`。
2. **待确认** = 已发布且 `need_confirm=true` 且 `read_count > confirmed_count`；撤回/草稿/定时不催确认。
3. **待确认筛选**是派生视图，不是 `status=pending` 的契约状态；点击卡先打开通知详情（08a 详情 sheet），再由详情内「N 位待确认」进 08b 待确认 tab。
4. **已读统计只算小程序内**；班级群转发不计数；文案固定「仅统计小程序内已读/已确认；班级群转发不计数」。
5. **草稿/定时没有回执**：显示「仅自己可见 · 发布后开始统计已读」/「定时发送 · 到点后开始统计已读」。
6. **已撤回保留撤回前数据**：`已读 12/28 · 43%` +「已撤回 · 家长已不可见」。
7. **发送失败**：状态 pill「发送失败」+「原定 11月22日 09:00 · 未送出」；顶部提示行常驻，不受筛选影响；点进 08a failed。
8. **v1 不做确认截止**：不显示 `confirm_deadline` /「已截止」。
9. **A 页面不出现星星/公开/积分/草稿入口**（草稿是通知状态，不是任务草稿）；不出现「老师已阅」。

## 8. 接口映射与缺口

| 能力 | 契约 | 关键字段 | 状态 |
|---|---|---|---|
| 通知列表 | `GET /teacher/notices?status&category&page&page_size` | `id,category,category_label,title,content,class_names,need_confirm,confirm_deadline,status,status_label,read_count,total_count,read_rate,attachments_count,published_at,created_at,confirmed_count,unconfirmed_count` | 部分 |
| 通知详情 | `GET /teacher/notices/:id` | 同上 + `read_stats`（含 `unconfirmed_count`）+ `creator` + `scheduled_at` | 08a 使用 |
| 回执名单 | `GET /teacher/notices/:id/read-status?status=read\|unread\|unconfirmed\|confirmed&page&page_size` | `read_count,unread_count,confirmed_count,unconfirmed_count,list[]` | 08b 使用 |
| 提醒 | `POST /teacher/notices/:id/remind` | `reminded_count` | 路由未注册；本版 UI 不提供 |
| 新建/编辑 | `POST /teacher/notices` / `PUT /teacher/notices/:id` | 通知字段 | 03 使用 |

**缺口**：

- `[GAP]` **status=4 发送失败不在契约枚举**：契约只定义 0 草稿 / 1 定时 / 2 已发布 / 3 已撤回；设计用 4 + `send_error`。需要契约 delta 或独立 `send_status`。
- **已关闭（W2-2 / W2-4）**：待确认人数 — 列表已补 `confirmed_count` / `unconfirmed_count`；卡片仅在 `need_confirm=true`、已发布、`unconfirmed_count > 0` 时显示「N 位待确认」。
- **已关闭（W2-2 / W2-4）**：待确认筛选 — 列表接口支持 `status=unconfirmed` 服务端派生筛选；前端以字符串传参（不转数字，避免 `NaN`），分页在服务端完成。
- `[GAP]` **概览 3 已发布 / 56% 平均已读**：契约无班级级聚合；需 `stats` 或专门 overview 接口。
- `[TBC]` **分页**：设计 6 条无分页器；契约 page_size=20。生产是否加载更多/无限滚动未定义。
- `[TBC]` **筛选计数**：chip 不带数字；若后续要显示计数，需服务端 stats。
- `[TBC]` **`confirm_deadline`**：契约存在但 v1 不显示；接入时不得渲染截止。
- `[TBC]` **附件/详情 sheet**：sheet 数据来自详情接口；生产是否每次点开都请求详情需定义。

## 9. 验收标准

- [ ] AC1：390×844 渲染，无横向溢出，0 console error / pageerror。
- [ ] AC2：默认 6 条；概览 `6 / 3 / 56%`；列表头 `共 6 条`。
- [ ] AC3：状态/类型筛选正确；筛选空态显示 `0 条 / 共 6 条` + 清除筛选。
- [ ] AC4：待确认筛选只显示 202/203；点卡打开详情，详情内待确认入口进 `08b tab=unconfirmed`。
- [ ] AC5：普通卡 → `08a?id`；详情 sheet 可打开；查看全部回执 → `08b tab=unread`；本版不提供再次提醒。
- [ ] AC6：草稿/定时/已撤回状态文案与设计一致；已撤回保留撤回前已读数据。
- [ ] AC7：`variant=failed` 追加 207 卡 + 顶部失败提示；点提示进 `08a?id=207`；默认态不出现 207。
- [ ] AC8：08a 撤回/删除后返回，列表卡片状态更新/移除。
- [ ] AC9：＋发通知/空态发通知 → 03；草稿/定时/失败编辑 → 03?id&state=edit；返回 → 02。
- [ ] AC10：无截止/逾期；无星星/公开/积分/老师已阅。

## 10. 待决 / TBC

| 编号 | 问题 | 影响 | 建议 |
|---|---|---|---|
| Q1 | status=4 发送失败 | 列表/详情状态机 | 契约补 status 4 或 send_status；明确重试接口 |
| Q2 | 待确认计数 | 卡片/筛选正确性 | **已关闭（W2-2 / W2-4）**：列表已补 `confirmed_count`/`unconfirmed_count` |
| Q3 | 待确认筛选 | 分页正确性 | **已关闭（W2-2 / W2-4）**：服务端支持 `status=unconfirmed` |
| Q4 | 概览聚合 | 头部数字 | 契约补 stats/overview |
| Q5 | 分页 | 列表完整性 | 明确加载更多/无限滚动 |
| Q6 | 详情 sheet 请求策略 | 性能/一致性 | 点开请求详情或列表带详情 |

## 11. 证据

- DOM/状态：`docs/product/evidence/teacher-08-notice-index/{default,empty,filter-empty,detail-sheet,read-status-sheet,remind-success,error,failed-variant}.json`
- 截图：同目录 `*.png`
- 源码：`teacher/08-notice-index/{app.js,index.html,notes.md}`、`_shared/notice-mock.js`、`_shared/teacher-demo-state.js`
- 契约：`backend/api/api-teacher/04-notices.md`
