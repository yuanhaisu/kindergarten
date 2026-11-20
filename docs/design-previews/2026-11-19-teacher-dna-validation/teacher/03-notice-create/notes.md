# 03 发通知 · 原型说明

## 这一页验证什么

把新建通知从「填完整张表」变成两步：**选一张模板 → 改一句 → 发布**。
发布后不跳走，给一条可核实的回执（`已发布 · 已读 0/28`），底部切到后续动作。

## 状态（`?state=`）

| 状态 | 文件 | 说明 |
| --- | --- | --- |
| `empty`（默认） | `preview.png` | 模板行是起点，表单为空，发布禁用 |
| `ready` | `preview-ready.png` | 套用「明天带水壶」：标题/正文/类型就位，发布可用 |
| `published` | `preview-published.png` | 回执条出现；底部换成 `查看通知` + `再发一条` |

## 交互

1. 点模板卡 → 填标题、正文和类型；`自定义` 清空表单并聚焦标题。
2. 手改标题或正文 → 取消模板选中（不再声称是那条模板）；任一项为空 → 发布禁用，提示 `写标题和内容即可发布`。
3. 类型 chips → 切换类型；套用模板时同步到模板对应的类型。
4. 发布 → 深松绿回执条 `已发布 · 已读 0/28`；已发布内容转为只读，避免「条上说已发布、正文还能改」。
5. `再发一条` → 回到空态（清空、类型回默认、模板取消选中）。
6. 返回 / 更多 / 发布给 / 图片 → 只给 `.demo-toast`（原型不跳转）。

## API 对齐

生产页：`teacher/src/pages/notice/create.vue`；契约：`backend/api/api-teacher/04-notices.md`。

- **模板**：`GET /teacher/notices/templates` 返回 `id / category / title / content / usage_count`。本页 4 张卡是示例文案；真实模板由园所配置。
- **发布**：`POST /teacher/notices` 用 `title / content / category / class_ids / attachments / status`。本页最小字段是标题 + 正文（`category` 有默认值）。
- **分类**：契约只有 5 个码 `homework / bring / activity / health / other` → `作业 / 带物 / 活动 / 健康 / 其他`（与 `teacher/src/utils/notice.js` 一致）。brief 建议的 `通知 / 提醒 / 活动` 不是契约码，**未采用**，避免发明分类；因此这里显示 5 个 chip。
- **附件**：契约支持图片（最多 9 张、单张 ≤20MB），所以保留一行「图片 · 最多 9 张 · 添加」，点击只 toast。
- **范围**：生产是多班 `class_ids`，人数来自 `/teacher/class/list` 的 `parent_count`；此处固定「小一班 · 28 位家长」。
- **已读回执**：详情契约的 `read_stats.read_count / total_count`；`0/28` 是示例值。
- **默认类型**：`homework`（作业），与生产页一致。
- 模板映射：明天带水壶 → `bring`；秋季运动会 → `activity`；家长会 → `other`（契约没有「会议」码）；自定义 → 不预设，回落 `homework`。

## 刻意不做 / 已知差异

- 不做草稿、定时发送、需家长确认、发布确认弹窗，也不做真实上传 / 发布 / 跳转。
- 不做多班级选择、编辑态、加载态和失败态；接入生产页时补模板/班级加载失败路径。
- 模板文案与 `已读 0/28` 都是示例数据，不是园所真实数据。
- 标题上限 80 与生产一致；正文不设上限（生产 `maxlength=-1`），只显示字数。
- 已发布后表单只读是本原型补的约束，brief 未要求；理由见交互 4。

## 验证

- `.claude/runs/teacher-dna/03-notice-create/check.mjs`：95 项 DOM 检查全部通过，含初始态、模板填充、手改/改类型取消选中、空值禁用、分类切换、toast、发布、只读、命中区不遮挡、重置、自定义、三态直链、无横向溢出、画布色、字号/圆角/无卡片阴影、零 console error。
- 三张截图均为 390×844、`--dsf 1`；逐张看过，无溢出、无对比度问题。
