# 03 发通知 · 原型说明

## 这一页验证什么

把新建通知压成一条顺手的路径：**选模板 → 写一句 → 设范围 / 确认 / 时间 → 预览**。
本页不直接发布；发布前先看家长端效果，再在 03a 确认。

产品口径（2026-11-21 用户确认）：

- 已发布通知只能撤回后重发，不能编辑；草稿 / 定时待发可编辑。
- 园所共享模板与老师个人模板共存；共享模板老师只读，个人模板在 03b 管理。
- 需家长确认默认关（所有分类）；开启后家长端显示「已确认收到」，**v1 不设确认截止**（2026-11-25 决策）。
- 家长数按人去重，不按孩子计数。
- 提醒只做手动，不做自动提醒。

## 状态（`?state=` / `?id=`）

| 状态 | 文件 | 说明 |
| --- | --- | --- |
| 默认 | `preview.png` | 园所模板 + 我的模板；空表单；附件三态；预览禁用 |
| `ready` | `preview-ready.png` | 套用「明天带水壶」：标题 / 正文 / 分类就位，预览可用 |
| `scope-sheet` | `preview-scope-sheet.png` | 接收范围 sheet 打开，两个班都勾选，汇总 41 位家长（已去重） |
| `scheduled` | `preview-scheduled.png` | 定时发送：明天 09:00，需确认默认关 |
| `need-confirm` | `preview-need-confirm.png` | 需确认开启：说明家长端出现「已确认收到」；无确认截止 |
| `?id=204&state=edit` | `preview-edit.png` | 编辑草稿：标题「编辑通知」，主按钮「保存并预览」 |
| `?id=205&state=edit` | — | 编辑定时：标题「编辑定时通知」 |
| `?state=edit-draft` / `?state=edit-scheduled` | — | 编辑态别名 |
| `?id=207&state=edit` | `preview-edit-failed.png` | 编辑发送失败：标题「编辑定时通知」，页头「发送失败 · 原定 11 月 22 日 09:00」 |
| `?id=206&state=resend` | `preview-resend.png` | 重发已撤回通知：预填 206 标题 / 正文 / 分类 / 范围，页头「重发已撤回通知」，主按钮仍是「预览」 |
| `?id=201&state=edit` | `preview-edit-blocked.png` | 已发布拦截：只提示撤回后重发 |
| `load-error` | `preview-load-error.png` | 模板 / 班级加载失败，发布入口收起，只留重新加载 |

## 交互

1. **模板**：分「园所模板」（2 张，右上「园所」徽标，只读）与「我的模板」（2 张，「我的」徽标）。点卡填标题 / 正文 / 分类；`自定义` 清空并聚焦标题。模板区右上「存为模板」把当前标题 / 正文存为个人模板（空内容 toast 提示先填写）；「全部模板 ›」进入 03b 通知模板页。
2. **表单**：标题 80 字上限；正文只显示字数。手改标题或正文会取消模板选中。标题和正文都非空才可预览。
3. **附件**：`图片 · 最多 9 张`；默认演示一个已选缩略图（可删除）+ 上传中 + 上传失败（可重试）三种小态，不做真实上传。
4. **接收范围**：底部 sheet 多选班级，每行 checkbox + 班级名 + 家长数；小一班 28 + 小二班 24 → `已选 2 个班 · 41 位家长（已去重）`。0 个班时「确定」禁用。范围行显示 `小一班、小二班 · 41 位家长`。
5. **需家长确认**：分段开关 `不需要确认 / 需要确认`，默认关；开启时说明家长端会出现「已确认收到」，且已确认人数计入回执。**v1 不设确认截止**：没有日期 / 时间行，也不校验截止时间；关闭需确认时说明一并隐藏。
6. **发送时间**：`立即发送`（默认）/ `定时发送`。定时显示日期 / 时间两行，默认明天 09:00；允许选今天，但不能早于当前 10:20。提示「发送后开始统计已读」。
7. **dock**：`存草稿`（ghost）+ `预览`（primary）；存草稿只弹 `已存草稿`，不落库。
8. **预览**：把 `title / content / category / classes / need_confirm / send / date / time / attachments` 写进 query，跳到 `../03a-notice-preview/`。
9. **编辑**：从 08 的草稿 / 定时 / 发送失败行进入；`showEdit` 预填并改标题。发送失败的 207 预填原内容，页头写明原定发送时间与失败状态。已发布 id 没有编辑入口；即使手拼 `?id=201&state=edit` 也只显示拦截卡。
10. **重发**：08a 已撤回通知点 `重发这条` → `?id=206&state=resend`。预填原通知标题 / 正文 / 分类 / 范围与确认开关，附件不复制，页头写「原通知已撤回 · 重发会创建一条新通知」，主按钮仍是 `预览`，dock 提示「重发会创建新通知，原回执保留」。重发走新建，不改原通知；只有 `status=3` 的通知能进入，其他 id 回落拦截卡。
11. **返回**：从 08 点进来回列表；无 referrer 时只 toast。
12. **模板入口**：`存为模板` 保存当前标题 / 正文 / 分类并 toast「已存为我的模板」，不落库；`全部模板` 跳 `../03b-notice-templates/`。使用模板回填后仍可继续改标题 / 正文，接收范围与发送时间不随模板带入。

## 03 → 03a 的 query 契约

```
title, content, category, classes=1,2, need_confirm=0|1,
send=now|schedule, date=0|1|2, time=HH:mm, attachments=0..9
```

`date` 只在 `send=schedule` 时写；03a 用同一组参数渲染家长端预览。03a 的「返回修改」再把同一组参数写回 03，表单内容不丢。

## API 对齐

生产页：`teacher/src/pages/notice/create.vue`；契约：`backend/api/api-teacher/04-notices.md`。

- **模板**：`GET /teacher/notices/templates` 返回 `id / category / category_label / title / content / usage_count / created_at`。**没有 `scope / owner_type`**——这是契约缺口，前端无法区分园所共享模板与老师个人模板。原型 mock 了 `template_scope: shared | personal`，生产需补字段，并明确共享模板只读。
- **发布 / 编辑 / 重发**：`POST /teacher/notices`（创建）与 `PUT /teacher/notices/:id`（编辑）支持 `title / content / category / class_ids / attachments / need_confirm / scheduled_at / status`。状态 `0 草稿 / 1 定时 / 2 发布 / 3 撤回`；契约已规定仅 0/1 可编辑、仅 2 可撤回，与「已发布不能编辑」一致。重发是 `POST` 新建一条，不 `PUT` 原通知；原通知与其回执保留。
- **发送失败（契约缺口）**：原型新增 `status=4`（`send_failed`）与 `send_error` 字段，用于 207「定时发送失败 · 原定 11月22日 09:00 · 未送出」。现有契约只有 0–3，也没有失败原因字段；接生产前需补 `status=4`（或独立 `send_state`）与 `send_error` / `failed_at`，并明确失败条目可编辑、可重试发送、可直接删除。重试成功后转回已发布并开始统计已读。
- **需确认**：生产页 `need_confirm` 当前默认 `true`，与「所有分类默认关」冲突，需要改为 `false`。v1 不设确认截止，因此不提交 `confirm_deadline`，也不需要「晚于发送时间」的前置校验；截止相关能力（延长截止、截止后不可确认）留待后续版本。
- **定时**：`scheduled_at` 必须是带时区 RFC3339 且晚于当前时间；原型用本地日期 + 时间模拟，生产要补时区与秒。
- **接收范围**：生产是多班 `class_ids`；人数来自 `/teacher/class/list` 的 `parent_count`。但多个班的 `parent_count` 直接相加会把同一家长多孩重复计数（28 + 24 = 52），必须按人去重；契约里 `read_stats.total_count` 已明确「目标范围去重家长数」。
- **草稿**：契约 `status=0` 只要求标题或正文至少一项非空，`class_ids` 可为空；原型的「存草稿」不校验完整度。
- **附件**：契约支持图片（最多 9 张、单张 ≤20MB）；原型只做视觉状态，不产生真实文件。
- **提醒**：`POST /teacher/notices/:id/remind` 是手动接口；不做自动提醒。
- **分类**：`homework / bring / activity / health / other` → 作业 / 带物 / 活动 / 健康 / 其他。模板映射：带水壶 → `bring`；运动会 → `activity`；家长会 → `other`；自定义 → 回落 `homework`，与生产页一致。

## 刻意不做 / 已知差异

- 不做真实上传、真实发布、真实定时任务、草稿落库；也没有自动保存，刷新即丢表单，`存草稿` 只 toast 不落库。
- 模板管理已拆到 03b；本页「存为模板」只做界面反馈，不写接口，也不刷新模板列表。
- 不做自动提醒、到达时间提醒。
- 已发布通知没有编辑表单；只做拦截说明。
- 重发不复制原附件，标题 / 正文 / 范围是示例预填；原型不保存新通知，也不修改旧通知。
- 模板文案、`41 位家长` 与附件状态都是示例数据。

## 验证

- `.claude/runs/teacher-dna/03-notice-create/check.mjs`：**315 项通过，0 失败**，0 console error / 0 exception。覆盖模板分组 / 徽标、`存为模板` 与 `全部模板` 入口、范围 sheet 去重（28 + 24 → 41）、0 班禁用、sheet 四种关闭方式、需确认默认关、**确认截止已移除**（无 `#deadline-block`、无「确认截止」文案、预览 query 不带 `deadline`）、定时校验（今天 09:00 拒绝 / 14:00 接受）、存草稿、编辑草稿 / 编辑定时 / 编辑发送失败（207 的预填、原定时间、预览参数）、已发布拦截、重发 206 的预填 / 页头 / 预览 / 跳转、加载失败重新加载、03a 返回恢复、44px 命中区、390×844、无横向溢出。
- 10 张截图均为 390×844、`--dsf 1`，写入本页目录：`preview.png`、`preview-ready.png`、`preview-scope-sheet.png`、`preview-scheduled.png`、`preview-need-confirm.png`、`preview-edit.png`、`preview-edit-failed.png`、`preview-edit-blocked.png`、`preview-resend.png`、`preview-load-error.png`。
