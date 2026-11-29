# 03b 通知模板 · 原型说明

## 这一页验证什么

把「每次发通知都从零写」收成可复用的模板：**园所模板只读 → 我的模板可改 → 一键带回 03**。老师只需要维护标题与正文，接收范围、家长确认和发送时间仍在 03 设置，避免模板偷偷改变触达范围。

不验证：真实模板接口、真实持久化、模板审核 / 上下架、园所管理员维护模板。

## 状态（`?state=` / `?id=`）

| 状态 | 入口 | 文件 | 说明 |
| --- | --- | --- | --- |
| 园所模板（默认） | `index.html` | `preview.png` | 5 个只读园所模板；顶部治理说明 `由园所统一维护，老师只读；可另存为我的模板。`；分类 / 标题 / 正文摘要 / 使用次数 / 「园所」徽标；动作 `使用` + `另存为我的模板` |
| 我的模板 | `?state=mine` | `preview-mine.png` | 2 个个人模板；带「我的」徽标；动作 `使用` + `编辑` + `删除` |
| 新建模板 | `?state=create` | `preview-create.png` | 底部 sheet：分类 chip + 标题 + 正文；空内容保存显示 `标题和正文都要填写` |
| 编辑模板 | `?state=edit&id=m1` | `preview-edit.png` | 预填 m1；保存修改不新增副本 |
| 删除确认 | `?state=delete&id=m1` | `preview-delete.png` | `确定删除「秋游报名接龙」？删除后不能恢复；已经发布的通知不受影响。` |
| 新建成功 | 新建后 | `preview-mine-created.png` | 自动切到「我的模板」，新模板置顶，数量 +1，toast `已存为我的模板` |
| 另存成功 | 园所模板点 `另存为我的模板` | `preview-mine-cloned.png` | 复制园所模板到「我的」，原园所模板保留 |
| 我的模板为空 | 删除全部后 | `preview-mine-empty.png` | `还没有我的模板` + 新建入口；删除全部后仍可新建 |

未知 `?id=` 回落到提示 `模板不存在，请刷新后重试`；未知 `?state=` 回到园所模板。

## 交互

1. **分组**：顶部 `园所模板 / 我的模板` 分段按钮，各带数量；园所模板只读，没有编辑 / 删除动作。园所分组标题下固定写 `由园所统一维护，老师只读；可另存为我的模板。`（11px 次要色），切到「我的模板」时随分组隐藏。
2. **园所模板**：点 `使用` 跳 03；点 `另存为我的模板` 复制一份到「我的模板」并切换分组，toast `已存为我的模板`。使用次数只展示，不因原型操作变化。园所模板由园所统一维护，老师端没有新建 / 编辑 / 下架入口。
3. **我的模板**：`使用` 同上；`编辑` 打开预填 sheet；`删除` 打开二次确认。
4. **新建 / 编辑 sheet**：分类默认 `作业`；标题、正文都必填，保存失败时错误行出现并聚焦第一个空项，输入后错误消失。编辑保存 toast `已更新模板`，数量不变；新建保存 toast `已存为我的模板`。
5. **删除**：确认后 toast `已删除模板`，数量减一；删到 0 时显示空态，仍可点 `新建模板`。
6. **关闭方式**：关闭键 / 取消 / 遮罩 / Escape 都能收起 sheet，不保存；打开时焦点落到标题输入，关闭后回到触发按钮。
7. **返回**：从 03 进入时回 03；`?from=gallery` 回画廊；无 referrer 时只 toast `返回上一页（原型不跳转）`。
8. **使用模板的 query**：`../03-notice-create/index.html?state=ready&title=…&content=…&category=…&classes=1&need_confirm=0&send=now&attachments=0`；只带回分类、标题、正文，范围 / 确认 / 时间用默认值。

## 数据与 API 对齐

- 生产页建议落在 `teacher/src/pages/notice/templates.vue`；契约参考 `backend/api/api-teacher/04-notices.md` 的 `GET /teacher/notices/templates`。
- **契约缺口**：模板响应目前只有 `id / category / category_label / title / content / usage_count / created_at`，**没有 `scope / owner_type`**，前端无法区分园所共享与个人模板。原型 mock 了 `template_scope: school | mine`；生产需补字段，并明确园所模板只读、个人模板归属当前老师。此前页面底部曾写明「模板接口暂未返回 scope / owner_type」的研发说明，客户稿已删除，只保留在本文件。
- 模板的创建 / 更新 / 删除在原型里只改内存；生产需补 `POST /teacher/notices/templates`、`PUT /teacher/notices/templates/:id`、`DELETE /teacher/notices/templates/:id`，并确认园所模板不可写。
- `usage_count` 只做展示；使用模板是否回写计数，需要产品确认，原型不伪造增长。
- 使用模板跳 03 时只预填分类 / 标题 / 正文；生产若改用路由 state，需避免把 `class_ids / need_confirm / scheduled_at` 一起带入。

## 已知边界

- 未绑定家长不覆盖：模板与通知都只触达小程序内已绑定家长；班级群分享才有机会覆盖未绑定家庭。
- 多孩家长的回执只显示单个孩子（见 08b）；模板本身不区分孩子。
- 没有导出 / 审计：模板使用次数不等于送达或已读。
- 08 列表没有关键词搜索；03 没有自动保存；本页也没有模板搜索 / 排序 / 分页。
- 园所模板的维护入口（园所管理员新建 / 下架）不在本批，老师端只读。

## 验证

- `.claude/runs/teacher-dna/03b-notice-templates/check.mjs`：**254 项通过，0 失败**，0 console error / 0 exception。覆盖园所 / 我的两组卡片与徽标、园所治理说明（园所页显示 ≥11px / 我的页隐藏）、只读动作集、使用次数与正文截断、使用 → 03 query、另存为我的模板、新建校验 / 保存 / 置顶、编辑预填 / 保存 / 不新增副本、删除确认三种关闭 / 确认 / 删空空态、深链接（mine / create / edit / delete）、返回路径、44px 命中区、390×844、画布 `rgb(244, 240, 231)`、无横向溢出。
- 8 张截图均为 390×844、`--dsf 1`，写入本页目录：`preview.png`、`preview-mine.png`、`preview-create.png`、`preview-edit.png`、`preview-delete.png`、`preview-mine-created.png`、`preview-mine-cloned.png`、`preview-mine-empty.png`。
