# 老师端 · 08a 通知详情

> 设计：`docs/design-previews/2026-11-19-teacher-dna-validation/teacher/08a-notice-detail`
> 契约：`backend/api/api-teacher/04-notices.md`
> 状态：P2 通知模块；设计基线 `design-v1.0.1` / `520152e`

## 1. 页面定位

老师查看一条通知的详情，并按状态执行允许的动作：已发布可撤回/分享/看回执；草稿可编辑/删除；定时可取消/编辑；已撤回可重发/删除；发送失败可重试/编辑/删除。页面是通知状态机的唯一操作入口。

## 2. 入口与出口

| 类型 | 来源 / 目标 | 参数 | 说明 |
|---|---|---|---|
| 入口 | 08 通知卡 | `id=<notice>` | 202 / 204 / 205 / 206 / 207 |
| 入口 | 08 失败提示行 | `id=207` | 发送失败详情 |
| 出口 | 返回键 | — | → `08-notice-index`（保留 `teacher_state`） |
| 出口 | 查看回执 | `id=<notice>&tab=unread` | → `08b-notice-receipts` |
| 出口 | 编辑 / 编辑定时 / 重试发送 | `id=<notice>&state=edit` | → `03-notice-create` |
| 出口 | 重发这条 | `id=<notice>&state=resend` | → `03-notice-create` |
| 出口 | 分享到班级群 | — | 分享 sheet，本页内 |

## 3. 布局

- 状态栏 `10:20`；页头返回键 + 标题「通知详情」+ 状态副行（如「已发布 · 小一班」）。
- 正文卡：分类标签 + 状态 pill + 标题 + 班级/作者/时间 + 正文 + 附件列表（文件名/大小/查看）。
- 回执区（已发布/已撤回/失败有数据时）：`21 已读 / 7 未读 / 18 已确认` + 进度条 + `已读 21/28 · 75%` + 口径说明。
- 状态说明：`已发布 · 家长端可见` / `草稿 · 仅自己可见` / `定时待发 · 11月22日 09:00` / `已撤回 · 家长端不可见` / `发送失败 · 未送达家长`。
- 底部 dock：按状态变化（撤回/查看回执/分享；删除/编辑；取消定时/编辑定时；删除/查看回执/重发；删除/编辑/重试发送）。
- 确认 sheet：撤回/删除/取消定时二次确认，含后果说明。
- 分享 sheet：封面、分类、班级、标题、摘要、发布时间、二维码、需家长确认标记、群卡片不可撤回说明。

## 4. 字段

| 区域 | 字段 | 设计示例 | 契约来源 | 状态 |
|---|---|---|---|---|
| 页头 | 状态 | `已发布` / `草稿` / `定时待发` / `已撤回` / `发送失败` | `status_label` / `status` | 部分；status 4 缺契约 |
| 正文 | 分类 | `活动` / `健康` | `category_label` | 已有 |
| 正文 | 标题 | `秋季运动会通知` | `title` | 已有 |
| 正文 | 班级 | `小一班` | `class_names[]` | 已有 |
| 正文 | 作者 | `王老师` | `creator.nickname` | 已有 |
| 正文 | 时间 | `11月18日 09:00 发布` / `11月20日 09:00 创建` / `11月22日 09:00 定时发送` | `published_at` / `created_at` / `scheduled_at` | 已有 |
| 正文 | 内容 | 通知正文 | `content` | 已有 |
| 附件 | 文件名/大小 | `运动会流程.jpg` / 500 KB | `attachments[]` | 已有 |
| 回执 | 已读/未读/已确认 | `21 / 7 / 18` | `read_stats.read_count/unread_count/confirmed_count` | 已有 |
| 回执 | 分母/比例 | `28` / `75%` | `read_stats.total_count/read_rate` | 已有 |
| 回执 | 撤回前数据 | `12 已读 / 16 未读 / 43%` | 撤回后仍可读 `read_stats` | 部分；需后端保留 |
| 失败 | 失败原因 | `发送服务暂时不可用，通知未送出。` | `send_error` | `[GAP]` 契约无 |
| 失败 | 原定发送时间 | `原定 11月22日 09:00 发送` | `scheduled_at` | 已有 |

## 5. 状态

| 状态 | 深链 | 动作 | 证据 |
|---|---|---|---|
| 已发布 | `?id=202` | 撤回 / 查看回执 / 分享到班级群 | `evidence/teacher-08a-notice-detail/published.json` |
| 草稿 | `?id=204` | 删除 / 编辑 | `draft.json` |
| 定时待发 | `?id=205` | 取消定时 / 编辑定时 | `scheduled.json` |
| 已撤回 | `?id=206` | 删除 / 查看回执 / 重发这条 | `revoked.json` |
| 发送失败 | `?id=207` | 删除 / 编辑 / 重试发送 | `failed.json` |
| 分享 | `?id=202&state=share` | 分享到群 / 保存海报 | `share.json` |
| 撤回确认 | `?id=202&state=revoke-confirm` | 再想想 / 确认撤回 | `revoke-confirm.json` |
| 删除确认 | `?id=204&state=delete-confirm` | 再想想 / 确认删除 | `delete-confirm.json` |
| 取消定时确认 | `?id=205&state=cancel-confirm` | 再想想 / 取消定时 | `cancel-confirm.json` |
| 附件查看 | `?id=202&state=attachment` | 关闭 | `attachment.json` |
| 错误 | `?state=error` | 重试 | `error.json` |

> 未知 `id` 回落 202；未知 `state` 留默认详情。确认类深链只在对应状态生效：`revoke-confirm` 只对已发布，`cancel-confirm` 只对定时，`delete-confirm` 只对草稿/已撤回/失败。

## 6. 交互

| 动作 | 结果 | 目标 / 状态 |
|---|---|---|
| 分享到班级群 | 打开分享 sheet；分享到群 / 保存海报 toast | 本页 |
| 查看回执 | 打开未读名单 | `08b?id&tab=unread` |
| 撤回 | 二次确认 → 状态变已撤回、回执保留并标「撤回前数据」、dock 变重发/回执/删除 | 本页 + `teacher_state notice.<id>.status=revoked` |
| 删除 | 二次确认 → 本页显示已删除块；返回 08 时卡片移除 | 本页 + `teacher_state notice.<id>.status=deleted` |
| 取消定时 | 二次确认 → 回草稿，到点不发送 | 本页 + 03 链路 |
| 编辑 / 编辑定时 / 重试发送 | 打开 03 对应编辑态 | `03?id&state=edit` |
| 重发这条 | 打开 03 预填原内容，创建新通知 | `03?id&state=resend` |
| 返回 | 回 08，保留 `teacher_state` | `08-notice-index` |

## 7. 业务规则

1. **状态机**：0 草稿 / 1 定时待发 / 2 已发布 / 3 已撤回 / 4 发送失败。
2. **可编辑**：0 草稿、1 定时、4 失败；已发布/已撤回没有编辑入口。
3. **可撤回**：仅 2 已发布；撤回不是删除，回执保留为「撤回前数据」。
4. **可删除**：仅 0 草稿、3 已撤回、4 失败；已发布需先撤回。
5. **可重发**：3 已撤回；重发创建新通知，原回执保留。
6. **失败重试**：4 发送失败；重试发送后开始统计已读；失败不产生家长端可见通知。
7. **群卡片不可撤回**：分享 sheet 固定写「卡片转发到群后无法撤回；撤回通知不会收回群里的卡片。」
8. **回执口径**：仅统计小程序内已读/已确认；班级群转发不计数；不写「已通知 N 位家长」。
9. **v1 不做确认截止**：不显示 `confirm_deadline` /「已截止」。
10. **A 页面不出现星星/公开/积分/草稿任务**；不出现「老师已阅」。

## 8. 接口映射与缺口

| 能力 | 契约 | 关键字段 | 状态 |
|---|---|---|---|
| 通知详情 | `GET /teacher/notices/:id` | `status,status_label,read_stats`（含 `unconfirmed_count`）`,attachments,creator,class_names,scheduled_at,published_at,created_at` | 部分 |
| 撤回 | `PUT /teacher/notices/:id/revoke` | 响应 `status=3,status_label` | 已有 |
| 删除 | `DELETE /teacher/notices/:id` | 无 | 已有 |
| 新建/编辑/发布 | `POST /teacher/notices` / `PUT /teacher/notices/:id` | 通知字段 + `status` | 03 使用 |
| 回执 | `GET /teacher/notices/:id/read-status` | 名单 + 统计 | 08b 使用 |
| 分享卡 | 无（任务分享卡不适用通知） | — | `[GAP]` 通知无分享卡端点 |

**缺口**：

- `[GAP]` **status=4 发送失败**：契约状态枚举只到 3；设计用 4 + `send_error`。需要契约 delta 或 `send_status`。`send_error` 文案也缺字段。
- `[GAP]` **失败重试接口**：契约没有「重试发送」端点；设计打开 03 编辑态，但保存后是重新发布还是重试原通知未定义。
- `[GAP]` **分享卡无接口**：设计分享 sheet 需要封面/标题/摘要/二维码；契约只有任务分享卡 `GET /teacher/tasks/:id/share-card`，没有通知分享卡端点。
- **已关闭（W2-2）**：撤回后回执 — 撤回仍保留回执数据；前端对 `status=3` 且 `total_count>0` 的通知继续提供回执入口，标记为撤回前数据。
- `[TBC]` **删除后详情**：`DELETE` 后本页显示已删除块；生产是否 404 需定义。
- `[TBC]` **`confirm_deadline`**：契约存在但 v1 不展示；接入时不得渲染截止。
- `[TBC]` **多班通知**：设计分享 sheet 有「本通知覆盖 N 个班级群」；08a mock 单班，默认隐藏；生产需按 `class_names.length` 展示。

## 9. 验收标准

- [ ] AC1：390×844 渲染，无横向溢出，0 console error / pageerror。
- [ ] AC2：202 已发布：回执 21/7/18、75%、1 附件；dock 撤回/查看回执/分享。
- [ ] AC3：204 草稿：仅自己可见；dock 删除/编辑；删除确认后本页已删除、08 卡片移除。
- [ ] AC4：205 定时：11月22日 09:00 自动发送；dock 取消定时/编辑定时；取消后回草稿。
- [ ] AC5：206 已撤回：保留 12/28·43% 并标「撤回前数据」；dock 删除/查看回执/重发。
- [ ] AC6：207 发送失败：显示失败原因「发送服务暂时不可用，通知未送出。」；dock 删除/编辑/重试发送。
- [ ] AC7：撤回二次确认四条后果；取消后保留已发布；确认后状态/回执/dock 全部更新，08 卡片同步。
- [ ] AC8：分享 sheet 含封面/标题/摘要/二维码/需确认标记；固定「群卡片不可撤回」说明；不写「已通知 N 位家长」。
- [ ] AC9：查看回执 → 08b?id&tab=unread；编辑/重发 → 03 对应状态；返回 08 保留 `teacher_state`。
- [ ] AC10：无截止/逾期；无星星/公开/积分/老师已阅。
- [ ] AC11：`need_confirm=false` 时回执区不显示「已确认」列与「N 位待确认」入口；回执 overlay 只保留未读/已读两个 tab。

## 10. 待决 / TBC

| 编号 | 问题 | 影响 | 建议 |
|---|---|---|---|
| Q1 | status=4 / send_error | 状态机 | 契约补 status 4 或 send_status + 错误文案 |
| Q2 | 失败重试接口 | 重试语义 | 明确重试是重新发布还是重发原通知 |
| Q3 | 撤回后回执可读 | 数据保留 | **已关闭（W2-2）**：撤回后仍保留回执数据 |
| Q4 | 删除后详情 | 404/已删除块 | 明确生产行为 |
| Q5 | 分享卡接口 | 分享体验 | 定义通知分享卡端点或改用任务卡片 |
| Q6 | 多班分享 | 文案 | 按 class_names 数量展示 |

## 11. 证据

- DOM/状态：`docs/product/evidence/teacher-08a-notice-detail/{published,draft,scheduled,revoked,failed,share,revoke-confirm,delete-confirm,cancel-confirm,attachment,error}.json`
- 截图：同目录 `*.png`
- 源码：`teacher/08a-notice-detail/{app.js,index.html,notes.md}`、`_shared/notice-mock.js`、`_shared/teacher-demo-state.js`
- 契约：`backend/api/api-teacher/04-notices.md`
