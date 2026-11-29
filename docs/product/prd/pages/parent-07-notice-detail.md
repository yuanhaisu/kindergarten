# 家长端 · 07 通知详情（只读）

> 设计：`docs/design-previews/2026-11-13-parent-dna-opendesign/parent-chosen/07-notice-detail`
> 契约：`backend/api/api-parent/02-notice.md`
> 状态：P2 通知模块；设计基线 `design-v1.0.1` / `520152e`

## 1. 页面定位

普通通知的只读详情页。v1 默认没有报名、没有确认截止、没有回执社交证明；需要回执的通知走 07a。07 只负责阅读、附件展示和「已读」状态。

## 2. 入口与出口

| 类型 | 来源 / 目标 | 参数 | 说明 |
|---|---|---|---|
| 入口 | 01 首页运动会卡 | `from=01` | 返回 01 |
| 入口 | 26 日历议程卡 | `from=26` | 返回 26 |
| 入口 | 06 通知列表普通卡 | — 或 `notice=<key>` | 默认返回 06 |
| 出口 | 返回键 | `from=01|26` | `01-home` / `26-calendar`；否则 `06-notice-index` |
| 出口 | 附件 | — | 查看附件（设计为附件卡） |
| 出口 | 需要确认的通知 | — | 不在本页确认，走 07a |

## 3. 布局

- 状态栏 `10:20`；页头返回键 + 标题「通知」。
- 正文卡：眉题 `园所通知 · 今天 08:30`；标题；作者头像/姓名/角色；正文多段；附件卡（文件名 + 图片/大小）；底部状态行 `无需确认` + `已读 · 今天 10:20`。
- 无底部动作栏、无报名按钮、无确认按钮、无截止文案。

## 4. 字段

| 区域 | 字段 | 设计示例 | 契约来源 | 状态 |
|---|---|---|---|---|
| 眉题 | 分类 + 时间 | `园所通知 · 今天 08:30` | `category_label` + `published_at` | 已有 |
| 标题 | `title` | `秋季亲子运动会安排` | `title` | 已有 |
| 作者 | 姓名/角色 | `李老师` / `小一班 · 班主任` | `creator.nickname` + 角色（契约无角色字段） | 部分；`[GAP]` 角色 |
| 正文 | `content` | 运动会安排多段 | `content` | 已有 |
| 附件 | 文件名/类型/大小 | `活动海报.jpg` / 图片 / 240 KB | `attachments[].file_name,file_type,file_size` | 已有 |
| 状态 | 确认要求 | `无需确认` | `need_confirm=false` | 已有 |
| 状态 | 已读时间 | `已读 · 今天 10:20` | `read_at` / `is_read` | 部分；见缺口 |
| 内容 key | `notice=` | `parent-meeting` / `weekly-menu` | 设计内容映射，生产用真实 id | `[TBC]` |

## 5. 状态

| 状态 | 深链 | 表现 | 证据 |
|---|---|---|---|
| 默认（运动会） | `index.html` | 只读；无需确认；已读时间 | `evidence/parent-07-notice-detail/default.json` |
| 家长会内容 | `?notice=parent-meeting` | 替换标题/正文/作者 | 源码 `NORMAL_NOTICES` |
| 食谱内容 | `?notice=weekly-menu` | 替换标题/正文/作者 | 源码 `NORMAL_NOTICES` |
| 旧普通通知三态 | `?state=normal|confirm|confirmed` | 流感通知的旧确认流程 | **不属 v1**；确认走 07a |
| 报名 B/C | `?variant=signup` | 页级 B/C 横幅 + 报名流程 | **不属 v1**；不进构建/画廊 |

> v1 只验收默认只读态；`state=normal|confirm|confirmed` 与 `variant=signup` 是历史/参考深链，生产不得复制。

## 6. 交互

| 动作 | 结果 | 目标 / 参数 |
|---|---|---|
| 打开页面 | 标记已读（设计上打开即已读） | 生产需接口支持 |
| 点附件 | 查看附件 | 签名 URL |
| 点返回 | 按 `from` 回 01 / 26 / 06 | 保留 `demo_state` |

> 07 没有其他业务动作；不要从 07 直接跳 07a，确认入口只在 06 的「待我确认」卡。

## 7. 业务规则

1. **只读**：v1 默认无报名、无确认、无截止。
2. **无需确认**：`need_confirm=false` 时状态行固定「无需确认」；`need_confirm=true` 的通知应进入 07a，不在 07 显示确认按钮。
3. **已读与确认分离**：打开详情写 `read_at`；确认是 07a 的 `confirmed_at`，两者不是同一字段。
4. **回执不社交化**：不显示「N 位家长已读 / 已确认」。
5. **附件**：展示文件名/类型/大小；图片用签名 URL，不抓外网。
6. **返回来源优先**：`from=01` → 01，`from=26` → 26，否则 06。

## 8. 接口映射与缺口

| 能力 | 契约 | 关键字段 | 状态 |
|---|---|---|---|
| 通知详情 | `GET /parent/notices/:id` | `id,category,category_label,title,content,need_confirm,confirm_deadline,is_read,read_at,is_confirmed,confirmed_at,attachments[],creator,published_at` | 部分 |
| 标记已读 | 契约未列独立端点 | `is_read` / `read_at` | `[GAP]` 读态写入方式未定义 |
| 附件 | 详情 `attachments[]` | `file_url,file_type,file_name,file_size` | 已有 |
| 确认 | `PUT /parent/notices/:id/confirm` | `is_confirmed,confirmed_at` | 07a 使用 |

**缺口**：

- `[GAP]` **作者角色**：设计显示「小一班 · 班主任」，契约 `creator` 只有 `nickname/avatar`，无角色/班级字段。
- `[GAP]` **已读写入口径**：契约详情返回 `is_read/read_at`，但没有定义「打开详情即已读」的写入端点；生产需明确 `GET` 是否隐式写读态，或新增 `PUT /read`。
- `[TBC]` `confirm_deadline` 契约存在但 v1 不显示；接入时不得渲染「已截止」。
- `[TBC]` `notice=parent-meeting|weekly-menu` 是设计内容 key，生产用真实 id；`state=normal|confirm|confirmed` / `variant=signup` 不属 v1。
- `[TBC]` 附件查看器未在设计中展开；是否需要大图/下载需确认。

## 9. 验收标准

- [ ] AC1：390×844 渲染，无横向溢出，0 console error / pageerror。
- [ ] AC2：默认显示运动会通知：分类/时间、标题、作者、正文、附件、`无需确认`、已读时间。
- [ ] AC3：无报名按钮、无确认按钮、无截止文案、无「N 位家长已读」。
- [ ] AC4：返回键按 `from=01|26` 回 01/26，否则回 06；保留 `demo_state`。
- [ ] AC5：`notice=parent-meeting` / `weekly-menu` 能替换内容；生产用真实 id。
- [ ] AC6：`state=normal|confirm|confirmed` 与 `variant=signup` 不出现在 v1 构建/画廊。
- [ ] AC7：附件卡展示文件名/类型/大小；图片 URL 为签名 URL。

## 10. 待决 / TBC

| 编号 | 问题 | 影响 | 建议 |
|---|---|---|---|
| Q1 | 打开详情如何写已读 | 老师回执准确性 | 明确 GET 隐式写读态，或新增 `PUT /parent/notices/:id/read` |
| Q2 | 作者角色/班级 | 作者区文案 | 契约补 `creator.role_label` / `class_name`，或设计降级 |
| Q3 | 附件查看器 | 体验 | 明确大图/下载/不可用态 |
| Q4 | 旧三态与 signup | 实现边界 | 明确不进入 v1 构建；仅保留设计参考 |

## 11. 证据

- DOM/状态：`docs/product/evidence/parent-07-notice-detail/default.json`
- 截图：同目录 `default.png`
- 源码：`parent-chosen/07-notice-detail/{app.js,index.html}`、`_shared/demo-state.js`
- 契约：`backend/api/api-parent/02-notice.md`
