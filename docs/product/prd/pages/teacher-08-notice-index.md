# 老师端 · 08 通知列表

> 设计：`docs/design-previews/2026-11-19-teacher-dna-validation/teacher/08-notice-index`
> 契约：`backend/api/api-teacher/04-notices.md`
> 状态：P2 通知模块；设计基线 `design-v1.0.1` / `520152e`

## 1. 页面定位

开启审核的园所提交发布后进入待审核（4），列表可筛选。审核通过前不向家长展示、不计回执。拒绝后退回草稿。已发布通知保持可见。

老师查看本班通知的列表。目标是快速判断每条通知的状态（已发布/待审核/定时/草稿/存量已撤回）、已读与待确认，并进入详情、回执或新建。v1 默认 **6 条通知**；不做发送失败态。

## 2. 入口与出口

| 类型 | 来源 / 目标 | 参数 | 说明 |
|---|---|---|---|
| 入口 | 02 工作台通知入口 | `from=02` | 返回 02 |
| 入口 | 08a / 08b 返回 | — | 回 08 |
| 出口 | 通知卡「查看详情」 | `id=<notice>` | → `08a-notice-detail` |
| 出口 | 待确认筛选下的卡 | `id=<notice>` | 打开详情 sheet，可进 08b 待确认 tab |
| 出口 | 详情 sheet「查看全部回执」 | `id=<notice>&tab=unread` | → 08b 回执 overlay（同页，默认未读） |
| 出口 | ＋发通知 / 空态「发通知」 | — | → `03-notice-create` |
| 出口 | 草稿/定时卡 | `id=<notice>` | → 08a 获取详情，获准后可进入 03 |
| 出口 | 返回键 | — | → `02-home-feed` |

## 3. 布局

- 状态栏 `10:20`；页头「通知」+「小一班 · 11 月 20 日 周五」+「＋ 发通知」。
- 概览：`6 通知` / `3 已发布` / `56% 平均已读`。
- 状态筛选：全部 / 已发布 / 待审核 / 定时 / 待确认 / 草稿 / 已撤回。
- 类型筛选：全部 / 作业 / 带物 / 活动 / 健康 / 其他。
- 列表头：`共 6 条`（筛选后 `N 条 / 共 6 条`）。
- 通知卡：分类标签、状态 pill、时间、标题、正文摘要、班级/附件 chip、已读进度或状态说明、确认要求、待确认人数、`查看详情`。
- 空态：`还没有通知` + `发一条通知，家长在小程序里就能查看。` + `发通知`。
- 筛选空态：`没有符合条件的通知` + `清除筛选`。

## 4. 字段

| 区域 | 字段 | 设计示例 | 契约来源 | 状态 |
|---|---|---|---|---|
| 概览 | 通知总数 | `6` | `stats.total_count` | 已有 |
| 概览 | 已发布数 | `3` | `stats.published_count` | 已有 |
| 概览 | 平均已读 | `56%` | `stats.avg_read_rate` | 已有 |
| 卡片 | 分类 | `带物` / `活动` / `健康` | `category_label` | 已有 |
| 卡片 | 状态 | `已发布` / `待审核` / `定时待发` / `草稿` / `存量已撤回` | `status_label` / `status` | 已有 |
| 卡片 | 时间 | `11月20日 08:00` | `published_at` / `created_at` / `scheduled_at` | 已有 |
| 卡片 | 标题/摘要 | `明天请带水壶` + 正文 | `title` / `content` | 已有 |
| 卡片 | 班级 | `小一班` | `class_names[]` | 已有 |
| 卡片 | 附件 | `1 个附件` | `attachments_count` | 已有 |
| 卡片 | 已读 | `已读 21/28 · 75%` | `read_count` / `total_count` / `read_rate` | 已有 |
| 卡片 | 确认要求 | `需家长确认` / `无需确认` | `need_confirm` | 已有 |
| 卡片 | 待确认人数 | `3 位待确认` | `unconfirmed_count` | 已有（W2-2） |
| 卡片 | 草稿/定时说明 | `仅自己可见 · 发布后开始统计已读` | `status` | 已有（客户端文案） |
| 卡片 | 已撤回说明 | `已撤回 · 家长端仅可只读查看` | `status=3` | 已有 |

## 5. 状态

| 状态 | 深链 | 表现 | 证据 |
|---|---|---|---|
| 默认 | `index.html` | 6 条：3 已发布 + 1 草稿 + 1 定时 + 1 已撤回；概览 6/3/56% | `evidence/teacher-08-notice-index/default.json` |
| 空列表 | `?state=empty` | 0 条；概览 0/0/—；空态 + 发通知 | `empty.json` |
| 筛选空态 | `?state=filter-empty` | 已发布 + 作业 0 条；`0 条 / 共 6 条` + 清除筛选 | `filter-empty.json` |
| 详情 sheet | `?state=detail-sheet` | 202 详情 sheet；回执 21/7/18；75%；1 附件 | `detail-sheet.json` |
| 未读名单 sheet | `?state=read-status-sheet` | 202 详情 + 未读名单展开 | `read-status-sheet.json` |
| 错误 | `?state=error` | 概览/筛选隐藏；错误块 + 重试 | `error.json` |

> 存量撤回通知只读展示；v1 不提供撤回、删除、重发、取消定时或失败重试动作。

## 6. 交互

| 动作 | 结果 | 目标 / 参数 |
|---|---|---|
| 点状态/类型 chip | 客户端筛选；列表头变 `N / 共 M`；0 条显示筛选空态 | — |
| 点待确认筛选下的卡 | 打开通知详情 | `08a?id=<notice>` |
| 点普通卡 /「查看详情」 | 打开通知详情 | `08a?id=<notice>` |
| 详情 sheet 内「查看全部回执」 | 打开回执 overlay（未读 tab） | 同页 08b；`tab=unread` |
| 详情 sheet 内「N 位待确认」 | 打开回执 overlay（待确认 tab） | 同页 08b；`tab=unconfirmed` |
| 点＋发通知 / 空态发通知 | 新建通知 | `03-notice-create` |
| 点草稿/定时卡 | 每次重新获取详情。专属园仅原作者可从详情进入编辑 | `08a?id=<notice>` → `03?id=<notice>` |
| 点返回 | 回工作台 | `02-home-feed` |

> 提醒动作只出现在 08b 未读 tab；列表与详情不提供撤回/删除/重发/取消定时。

## 7. 业务规则

1. **默认 6 条**：3 已发布（201/202/203）+ 1 草稿（204）+ 1 定时（205）+ 1 存量已撤回（206）；不做发送失败态。
2. **待确认** = 已发布且 `need_confirm=true` 且 `read_count > confirmed_count`；撤回/草稿/定时不催确认。
3. **待确认筛选**是派生视图，不是 `status=pending` 的契约状态；点击卡先打开通知详情（08a 详情 sheet），再由详情内「N 位待确认」进 08b 待确认 tab。
4. **已读统计只算小程序内**；班级群转发不计数；文案固定「仅统计小程序内已读/已确认；班级群转发不计数」。
5. **草稿/定时没有回执**：显示「仅自己可见 · 发布后开始统计已读」/「定时发送 · 到点后开始统计已读」。
6. **已撤回保留撤回前数据**：`已读 12/28 · 43%` +「已撤回 · 家长已不可见」。
7. **不做发送失败**：不新增失败状态、失败卡或重试入口；存量撤回通知只读展示。
8. **v1 不做确认截止**：不显示「已截止」。
9. **概览口径**：`stats` 基于完整可见通知集，不随状态/类型筛选或分页变化；平均已读只统计已发布且目标家长数大于 0 的通知，撤回通知不参与。
10. **A 页面不出现星星/公开/积分/草稿入口**（草稿是通知状态，不是任务草稿）；不出现「老师已阅」。

## 8. 接口映射与缺口

| 能力 | 契约 | 关键字段 | 状态 |
|---|---|---|---|
| 通知列表 | `GET /teacher/notices?status&category&page&page_size` | `id,category,category_label,title,content,class_names,need_confirm,status,status_label,read_count,total_count,read_rate,attachments_count,published_at,created_at,confirmed_count,unconfirmed_count,stats` | 已有 |
| 通知详情 | `GET /teacher/notices/:id` | 同上 + `read_stats`（含 `unconfirmed_count`）+ `creator` + `scheduled_at` + 专属园 `can_edit` | 08a 使用 |
| 回执名单 | `GET /teacher/notices/:id/read-status?status=read\|unread\|unconfirmed\|confirmed&page&page_size` | `read_count,unread_count,confirmed_count,unconfirmed_count,list[]` | 08b 使用 |
| 提醒 | `POST /teacher/notices/:id/remind` | `reminded_count/skipped_count/unread_count` | 已有；只在 08b 未读 tab 使用 |
| 新建/编辑 | `POST /teacher/notices` / `PUT /teacher/notices/:id` | 通知字段 | 03 使用 |

**缺口**：

- **已关闭（W2-2 / W2-4）**：待确认人数 — 列表已补 `confirmed_count` / `unconfirmed_count`；卡片仅在 `need_confirm=true`、已发布、`unconfirmed_count > 0` 时显示「N 位待确认」。
- **已关闭（W2-2 / W2-4）**：待确认筛选 — 列表接口支持 `status=unconfirmed` 服务端派生筛选；前端以字符串传参（不转数字，避免 `NaN`），分页在服务端完成。
- **已关闭（#317 r2）**：概览聚合 — 列表响应新增 `stats.total_count` / `published_count` / `avg_read_rate`，基于完整通知集；撤回通知不进入平均已读。
- `[TBC]` **分页**：设计 6 条无分页器；契约 page_size=20。生产是否加载更多/无限滚动未定义。
- `[TBC]` **筛选计数**：chip 不带数字；若后续要显示计数，需服务端 stats。
- **附件和编辑权限**取自本次打开的详情。专属园只有草稿、定时通知且 `can_edit === true` 才显示编辑。请求失败、缺值或已切换身份时均不沿用上次授权。共享园沿用原规则。

## 9. 验收标准

- [ ] AC1：390×844 渲染，无横向溢出，0 console error / pageerror。
- [ ] AC2：默认 6 条；概览 `6 / 3 / 56%`；列表头 `共 6 条`。
- [ ] AC3：状态/类型筛选正确；筛选空态显示 `0 条 / 共 6 条` + 清除筛选。
- [ ] AC4：待确认筛选只显示 202/203；点卡打开详情，详情内待确认入口进 `08b tab=unconfirmed`。
- [ ] AC5：普通卡 → `08a?id`；详情 sheet 可打开；查看全部回执 → `08b tab=unread`；本版不提供再次提醒。
- [ ] AC6：草稿/定时/已撤回状态文案与设计一致；已撤回保留撤回前已读数据。
- [ ] AC7：不做发送失败态，不出现失败卡、失败提示或重试入口。
- [ ] AC8：不提供撤回/删除/重发/取消定时动作；存量撤回通知只读展示。
- [ ] AC9：＋发通知/空态发通知 → 03；草稿/定时从 08a 授权后 → 03?id；同班非作者查看专属园定时卡时没有编辑入口；返回 → 02。
- [ ] AC10：无截止/逾期；无星星/公开/积分/老师已阅。

## 10. 待决 / TBC

| 编号 | 问题 | 影响 | 建议 |
|---|---|---|---|
| Q4 | 概览聚合 | 头部数字 | **已关闭（#317 r2）**：列表 `stats` 提供完整通知集聚合 |
| Q5 | 分页 | 列表完整性 | 明确加载更多/无限滚动 |
| Q6 | 详情 sheet 请求策略 | 性能/一致性 | 已确定，每次点开请求详情，列表状态不能授予编辑权限 |

## 11. 证据

- DOM/状态：`docs/product/evidence/teacher-08-notice-index/{default,empty,filter-empty,detail-sheet,read-status-sheet,error}.json`
- 截图：同目录 `*.png`
- 源码：`teacher/08-notice-index/{app.js,index.html,notes.md}`、`_shared/notice-mock.js`、`_shared/teacher-demo-state.js`
- 契约：`backend/api/api-teacher/04-notices.md`
