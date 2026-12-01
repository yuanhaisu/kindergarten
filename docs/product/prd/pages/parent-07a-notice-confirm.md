# 家长端 · 07a 确认收到

> 设计：`docs/design-previews/2026-11-13-parent-dna-opendesign/parent-chosen/07a-notice-confirm`
> 契约：`backend/api/api-parent/02-notice.md`
> 状态：P2 通知模块；设计基线 `design-v1.0.1` / `520152e`

## 1. 页面定位

需要回执（`need_confirm=true`）的通知详情页。唯一动作是「确认收到」；不占名额、不选项目、没有取消报名。07 是普通只读通知，07a 是需要确认的通知；两者不能合并成同一个底部动作。

## 2. 入口与出口

| 类型 | 来源 / 目标 | 参数 | 说明 |
|---|---|---|---|
| 入口 | 06 待我确认卡 | — | 流感疫苗等待确认通知 |
| 入口 | 30 消息「提醒你确认」 | — | 王老师消息直达 07a |
| 出口 | 返回键 | — | → `06-notice-index`（保留 `demo_state`） |
| 出口 | 确认成功 | — | 本页转 confirmed；06/01/30 通过 `demo_state` 回写 |

> 设计未做从 07a 返回 30 的来源判定；当前返回固定 06。`[TBC]` 是否需要按 `from=30` 回消息。

## 3. 布局

- 状态栏 `10:20`；页头返回键 + 标题「通知」。
- 正文卡：眉题 `园所通知 · 昨天 16:20`；标题；作者头像/姓名/角色；正文两段；阅读行 `已读 · 今天 10:20`；附件卡（知情同意书.jpg / 图片 / 340 KB）；底部帮助文案。
- 确认栏：提示「请确认收到，老师会看到」+ 主按钮「确认收到」。
- 已确认：顶部 banner「已确认收到 · 11月12日 10:20」；底部栏消失。
- 提交中：按钮「确认中…」禁用；无 banner。
- 失败：底部栏保留 + 内联「确认失败，请重试」。
- 已撤回：无底部栏；正文下方「该通知已撤回，无需确认。」

## 4. 字段

| 区域 | 字段 | 设计示例 | 契约来源 | 状态 |
|---|---|---|---|---|
| 眉题 | 分类/时间 | `园所通知 · 昨天 16:20` | `category_label` + `published_at` | 已有 |
| 标题 | `title` | `流感疫苗接种安排` | `title` | 已有 |
| 作者 | 姓名/角色 | `王老师` / `小一班 · 配班` | `creator.nickname` + `creator.role/role_label/class_name` | 已有 |
| 正文 | `content` | 接种安排两段 | `content` | 已有 |
| 读态 | 已读时间 | `已读 · 今天 10:20` | `read_at`；打开详情 `PUT /read` | 已有 |
| 附件 | 文件名/类型/大小 | `知情同意书.jpg` / 图片 / 340 KB | `attachments[]` | 已有 |
| 确认 | 是否需确认 | `need_confirm=true` | `need_confirm` | 已有 |
| 确认 | 已确认时间 | banner `11月12日 10:20` | `confirmed_at` | 已有 |
| 确认 | 确认状态 | `is_confirmed` | `is_confirmed` | 已有 |
| 提示 | 确认文案 | `请确认收到，老师会看到` | 静态 | 已有 |

## 5. 状态

| 状态 | 深链 | 表现 | 证据 |
|---|---|---|---|
| 默认 | `index.html` | 正文 + 已读 + 附件 + 确认栏 | `evidence/parent-07a-notice-confirm/default.json` |
| 已确认 | `?state=confirmed` 或 `demo_state=notice.flu-vaccine=confirmed` | 顶部 banner；确认栏消失 | `confirmed.json` |
| 提交中 | `?state=submitting` | 按钮「确认中…」禁用；无 banner | `submitting.json` |
| 确认失败 | `?state=error` | 确认栏保留 + 内联错误；可重试 | `error.json` |
| 已撤回 | `?state=revoked` | 无确认栏；提示「该通知已撤回，无需确认。」 | `revoked.json` |

> 未知 `?state=` 回落 default；`demo_state` 的 confirmed 优先于 default。`submitting` 是 900ms 演示中间态。

## 6. 交互

| 动作 | 结果 | 状态/目标 |
|---|---|---|
| 点「确认收到」 | 按钮变「确认中…」并禁用；900ms 后 banner 出现、确认栏消失 | 本页 → confirmed |
| 确认成功 | 写 `notice.<id>=confirmed` + `message.<msg>=read`；06 卡片已确认、01 角标减 1、30 未读减 1 | `DemoState.commit` |
| 确认失败 | 底部栏保留 +「确认失败，请重试」；再次点击重试并落到 confirmed | error → confirmed |
| 已撤回 | 无确认栏；不写确认状态 | revoked |
| 返回 | 回 06，保留 `demo_state` | `06-notice-index` |

> 设计用固定 key `notice.flu-vaccine`；生产用真实通知 id，确认接口返回 `is_confirmed/confirmed_at`，列表/角标/消息必须重新取数或乐观更新。

## 7. 业务规则

1. **只有 `need_confirm=true` 才展示确认栏**；普通通知走 07。
2. **读态与确认态分离**：打开即已读（`read_at`），确认写 `confirmed_at`；确认不改变正文。
3. **不回执社交化**：家长个人页不显示「N 位家长已读」。
4. **v1 不做确认截止**：不出现 `confirm_deadline`、不出现「已截止 / 逾期」；契约 409 截止分支在 v1 不触发。
5. **不占名额/不选项目/无取消报名**：动作只有确认收到。
6. **撤回后不可确认**：revoked 态无确认栏；老师撤回后家长端不可见（设计以 revoked 深链表达）。
7. **A 页面不出现 public/star/points/draft**；不出现「老师已阅」。

## 8. 接口映射与缺口

| 能力 | 契约 | 关键字段 | 状态 |
|---|---|---|---|
| 通知详情 | `GET /parent/notices/:id` | `need_confirm,is_confirmed,confirmed_at,read_at,content,attachments,creator.{nickname,role,role_label,class_name}` | 已有 |
| 确认 | `PUT /parent/notices/:id/confirm` | 请求 `{}`；响应 `is_confirmed,confirmed_at` | 已有 |
| 截止校验 | 同上 | `confirm_deadline`；过期 409/40900 | v1 不使用 |
| 错误映射 | 确认接口错误包络 | `40013` → 「该通知当前不可确认」禁重试；`40400` → 已撤回；网络/5xx → 「确认失败，请重试」可重试 | 已有 |
| 消息回写 | 消息接口 | 30 未读状态 | 设计用 `demo_state` |

**缺口**：

- ✅ **作者角色（2026-12-02 已解决）**：`creator.role/role_label/class_name`；家长详情本地映射为班主任/配班/生活老师。
- `[GAP]` **通知 id 与消息关联**：设计用固定 `flu-vaccine` / `wanglaoshi-confirm-flu` key；生产需真实 `notice_id` 与消息 `reference_id`，并定义确认后消息已读的回写方式（W2-5）。
- `[TBC]` **返回来源**：设计固定回 06；从 30 消息进入时是否应回 30 未定义。
- `[TBC]` **409 截止**：契约有截止 409，但 v1 明确不做截止；接入时需忽略/不展示截止。
- ✅ **失败重试（2026-12-02 已解决）**：确认错误按 40013 / 404 / 网络 / 5xx 映射；40013 禁用重试，网络/5xx 保留按钮可重试；成功仅显示 banner，不再叠 toast。

## 9. 验收标准

- [ ] AC1：390×844 渲染，无横向溢出，0 console error / pageerror。
- [ ] AC2：默认显示正文、已读时间、附件、确认栏文案「请确认收到，老师会看到」+「确认收到」。
- [ ] AC3：点击确认 → 「确认中…」→ banner「已确认收到 · 11月12日 10:20」；确认栏消失。
- [ ] AC4：确认后 06 流感卡「已确认」、01 通知角标减 1、30 未读减 1（`demo_state` 回写）。
- [ ] AC5：error 态显示「确认失败，请重试」，再次点击可成功；submitting 态按钮禁用。
- [ ] AC6：revoked 态无确认栏，显示「该通知已撤回，无需确认。」。
- [ ] AC7：无截止/逾期、无报名/取消报名、无「N 位家长已读」、无「老师已阅」。
- [ ] AC8：返回 06 保留 `demo_state`。

**生产补充（W2-3，2026-12-02）**

- [ ] AC9：确认中按钮显示「确认中…」并禁用；成功显示 banner 且底栏消失，无重复 toast。（TC-PRN-NOTI-010）
- [ ] AC10：网络/5xx 在底栏内联「确认失败，请重试」且按钮可重试；40013 内联「该通知当前不可确认」并禁用按钮；404 进入「该通知已撤回，无需确认。」，无底栏；确认时 404 保留已加载正文。（TC-PRN-NOTI-010）

## 10. 待决 / TBC

| 编号 | 问题 | 影响 | 建议 |
|---|---|---|---|
| Q1 | 作者角色/班级 | 作者区 | **已实现（2026-12-02）**：`creator.role/role_label/class_name` |
| Q2 | 确认后消息已读 | 30 未读准确性 | 明确由确认接口隐式写消息读态，或客户端补 `PUT message/read`（W2-5） |
| Q3 | 从 30 进入的返回 | 导航 | 支持 `from=30` 回 30 |
| Q4 | 截止 409 | v1 边界 | v1 不展示截止；确认接口忽略截止或后端保证不触发 |
| Q5 | 真实失败/重试 | 体验 | **已实现（2026-12-02）**：40013 禁重试；404 撤回；网络/5xx 可重试 |

## 11. 证据

- DOM/状态：`docs/product/evidence/parent-07a-notice-confirm/{default,confirmed,submitting,error,revoked}.json`
- 截图：同目录 `*.png`
- 源码：`parent-chosen/07a-notice-confirm/{app.js,index.html,notes.md}`、`_shared/demo-state.js`
- 契约：`backend/api/api-parent/02-notice.md`
