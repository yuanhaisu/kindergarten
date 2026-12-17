# 老师端 · 08a 通知详情

> 设计：`docs/design-previews/2026-11-19-teacher-dna-validation/teacher/08a-notice-detail`
> 契约：`backend/api/api-teacher/04-notices.md`
> 状态：P2 通知模块；设计基线 `design-v1.0.1` / `520152e`；跨小程序分享 BLOCKED（缺 URL Link/Short Link），DNA/runtime pending #326

## 1. 页面定位

待审核（4）只展示详情和审核提示，不提供回执或重复发布入口。审核通过后，若原定发送时间未到则保留定时，否则立即发布。

老师查看一条通知的详情，并按状态执行允许的动作：已发布可查看分享阻塞说明/看回执；草稿可编辑；定时可编辑；存量已撤回只读查看回执。页面不提供撤回、删除、重发、取消定时或失败重试。

## 2. 入口与出口

| 类型 | 来源 / 目标 | 参数 | 说明 |
|---|---|---|---|
| 入口 | 08 通知卡 | `id=<notice>` | 202 / 204 / 205 / 206（存量撤回） |
| 出口 | 返回键 | — | → `08-notice-index`（保留 `teacher_state`） |
| 出口 | 查看回执 | `id=<notice>&tab=unread` | → `08b-notice-receipts` |
| 出口 | 编辑 / 编辑定时 | `id=<notice>&state=edit` | → `03-notice-create` |
| 出口 | 分享到班级群 | — | 打开分享阻塞说明，本页内 |

## 3. 布局

- 状态栏 `10:20`；页头返回键 + 标题「通知详情」+ 状态副行（如「已发布 · 小一班」）。
- 正文卡：分类标签 + 状态 pill + 标题 + 班级/作者/时间 + 正文 + 附件列表（文件名/大小/查看）。
- 回执区（已发布/已撤回/失败有数据时）：`21 已读 / 7 未读 / 18 已确认` + 进度条 + `已读 21/28 · 75%` + 口径说明。
- 状态说明：`已发布 · 家长端可见` / `草稿 · 仅自己可见` / `定时待发 · 11月22日 09:00` / `已撤回 · 家长端仅可只读查看`。
- 底部 dock：已发布=分享 + 查看回执；草稿/定时=编辑；存量已撤回=查看回执。
- 分享 sheet：封面、分类、班级、标题、摘要、发布时间、需家长确认标记；明确「跨小程序分享尚未接入，暂不能分享到家长端。」。

## 4. 字段

| 区域 | 字段 | 设计示例 | 契约来源 | 状态 |
|---|---|---|---|---|
| 页头 | 状态 | `已发布` / `草稿` / `定时待发` / `存量已撤回` | `status_label` / `status` | 已有 |
| 正文 | 分类 | `活动` / `健康` | `category_label` | 已有 |
| 正文 | 标题 | `秋季运动会通知` | `title` | 已有 |
| 正文 | 班级 | `小一班` | `class_names[]` | 已有 |
| 正文 | 作者 | `王老师` | `creator.nickname` | 已有 |
| 正文 | 时间 | `11月18日 09:00 发布` / `11月20日 09:00 创建` / `11月22日 09:00 定时发送` | `published_at` / `created_at` / `scheduled_at` | 已有 |
| 正文 | 内容 | 通知正文 | `content` | 已有 |
| 附件 | 文件名/大小 | `运动会流程.jpg` / 500 KB | `attachments[]` | 已有 |
| 回执 | 已读/未读/已确认 | `21 / 7 / 18` | `read_stats.read_count/unread_count/confirmed_count` | 已有 |
| 回执 | 分母/比例 | `28` / `75%` | `read_stats.total_count/read_rate` | 已有 |
| 回执 | 撤回前数据 | `12 已读 / 16 未读 / 43%` | 撤回后仍可读 `read_stats` | 已有（W2-2） |

## 5. 状态

| 状态 | 深链 | 动作 | 证据 |
|---|---|---|---|
| 已发布 | `?id=202` | 查看回执 / 分享到班级群 | `evidence/teacher-08a-notice-detail/published.json` |
| 草稿 | `?id=204` | 编辑 | `draft.json` |
| 定时待发 | `?id=205` | 编辑定时 | `scheduled.json` |
| 存量已撤回 | `?id=206` | 查看回执（撤回前数据） | `revoked.json` |
| 分享 | `?id=202&state=share` | 显示跨小程序分享阻塞说明 | `share.json` |
| 附件查看 | `?id=202&state=attachment` | 关闭 | `attachment.json` |
| 错误 | `?state=error` | 重试 | `error.json` |

> 未知 `id` 回落 202；未知 `state` 留默认详情。v1 不提供撤回/删除/取消定时/重发/失败重试状态。

## 6. 交互

| 动作 | 结果 | 目标 / 状态 |
|---|---|---|
| 分享到班级群 | 打开分享 sheet；显示跨小程序分享阻塞说明 | 本页 |
| 查看回执 | 打开未读名单 | `08b?id&tab=unread` |
| 编辑 / 编辑定时 | 打开 03 对应编辑态 | `03?id&state=edit` |
| 返回 | 回 08，保留 `teacher_state` | `08-notice-index` |

## 7. 业务规则

1. **状态机**：0 草稿 / 1 定时待发 / 2 已发布 / 3 存量已撤回；不新增发送失败状态。
2. **可编辑**：仅 0 草稿、1 定时；已发布/已撤回没有编辑入口。
3. **可查看回执**：2 已发布、3 存量已撤回；撤回后标记「撤回前数据」。
4. **分享 BLOCKED**：仅 2 已发布显示分享入口；当前没有跨小程序 URL Link/Short Link 能力，老师端原生分享不能指向家长端 AppID，因此不注册伪路由、不提供原生转发。
5. **不做**：撤回、删除、重发、取消定时、失败重试。
6. **阻塞说明**：分享 sheet 固定写「跨小程序分享尚未接入，暂不能分享到家长端。」；不把群转发计为已读或送达。
8. **回执口径**：仅统计小程序内已读/已确认；班级群转发不计数；不写「已通知 N 位家长」。
9. **v1 不做确认截止**：不显示「已截止」。
10. **A 页面不出现星星/公开/积分/草稿任务**；不出现「老师已阅」。

## 8. 接口映射与缺口

| 能力 | 契约 | 关键字段 | 状态 |
|---|---|---|---|
| 通知详情 | `GET /teacher/notices/:id` | `status,status_label,read_stats`（含 `unconfirmed_count`）、`attachments,creator,class_names,scheduled_at,published_at,created_at` | 已有 |
| 新建/编辑 | `POST /teacher/notices` / `PUT /teacher/notices/:id` | 通知字段 + `status` | 03 使用 |
| 回执 | `GET /teacher/notices/:id/read-status` | 名单 + 统计 | 08b 使用 |
| 分享 | 无（缺跨小程序 URL Link/Short Link） | — | BLOCKED；仅展示阻塞说明 |

**缺口**：

- **已关闭（W2-2）**：撤回后回执 — 撤回仍保留回执数据；前端对 `status=3` 且 `total_count>0` 的通知继续提供回执入口，标记为撤回前数据。
- **BLOCKED（#317 review）**：跨小程序分享 — 当前仅有家长端小程序码能力，没有 URL Link/Short Link；老师端原生分享只能留在老师端 AppID，不能伪造 `pages/notice/detail` 路由。待跨应用链接基础设施补齐后重新验收；多班只说明覆盖范围与阻塞，不提供分别转发指引。

## 9. 验收标准

- [ ] AC1：390×844 渲染，无横向溢出，0 console error / pageerror。
- [ ] AC2：202 已发布：回执 21/7/18、75%、1 附件；dock 查看回执/分享。
- [ ] AC3：204 草稿：仅自己可见；dock 编辑。
- [ ] AC4：205 定时：11月22日 09:00 自动发送；dock 编辑定时。
- [ ] AC5：206 存量已撤回：保留 12/28·43% 并标「撤回前数据」；dock 查看回执。
- [ ] AC6：不出现发送失败、撤回、删除、取消定时、重发或重试入口。
- [ ] AC7：分享入口只展示跨小程序分享阻塞说明；不伪造老师端路由、不提供指向家长端的原生转发；多班只说明覆盖范围，不暗示可转发。
- [ ] AC8：查看回执 → 08b?id&tab=unread；草稿/定时编辑 → 03；返回 08 保留 `teacher_state`。
- [ ] AC10：无截止/逾期；无星星/公开/积分/老师已阅。
- [ ] AC11：`need_confirm=false` 时回执区不显示「已确认」列与「N 位待确认」入口；回执 overlay 只保留未读/已读两个 tab。

## 10. 待决 / TBC

| 编号 | 问题 | 影响 | 建议 |
|---|---|---|---|
| Q1 | 撤回后回执可读 | 数据保留 | **已关闭（W2-2）**：撤回后仍保留回执数据 |
| Q2 | 跨小程序分享 | 分享体验 | **BLOCKED**：缺 URL Link/Short Link；当前只展示阻塞说明，不伪造 teacher 路由 |
| Q3 | 多班分享 | 文案 | **BLOCKED**：只说明覆盖范围与跨小程序分享阻塞，不提供转发指引 |

## 11. 证据

- DOM/状态：`docs/product/evidence/teacher-08a-notice-detail/{published,draft,scheduled,revoked,share,attachment,error}.json`
- 截图：同目录 `*.png`
- 源码：`teacher/08a-notice-detail/{app.js,index.html,notes.md}`、`_shared/notice-mock.js`、`_shared/teacher-demo-state.js`
- 契约：`backend/api/api-teacher/04-notices.md`
