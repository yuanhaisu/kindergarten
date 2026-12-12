# 家长端 · 07a 确认收到

> 设计：`docs/design-previews/2026-11-13-parent-dna-opendesign/parent-chosen/07a-notice-confirm`
> 契约：`backend/api/api-parent/02-notice.md`
> 状态：DNA B 代码已实现；真实 DevTools/读屏/视觉验收待 #325，保持 pending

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
4. **v1 不做确认截止**：不出现「已截止 / 逾期」；确认只执行一次。
5. **不占名额/不选项目/无取消报名**：动作只有确认收到。
6. **撤回后不可确认**：revoked 态无确认栏；存量已撤回通知按 G7 结论只读展示撤回前正文与附件，不写读、不写确认。
7. **A 页面不出现 public/star/points/draft**；不出现「老师已阅」。

## 8. 接口映射与缺口

| 能力 | 契约 | 关键字段 | 状态 |
|---|---|---|---|
| 通知详情 | `GET /parent/notices/:id` | `need_confirm,is_confirmed,confirmed_at,read_at,content,attachments,creator.{nickname,role,role_label,class_name}` | 已有 |
| 确认 | `PUT /parent/notices/:id/confirm` | 请求 `{}`；响应 `is_confirmed,confirmed_at` | 已有 |
| 截止校验 | 无 | v1 不设截止 | 不使用 |
| 错误映射 | 确认接口错误包络 | `40013` / `40400` → 进入撤回只读态（无确认底栏，正文保留）；网络/5xx → 「确认失败，请重试」可重试 | 已有 |
| 消息回写 | `PUT /parent/notices/:id/confirm` 隐式写消息读态 | `type=notice` + `reference_id=notice.id`；已读保留首次 `read_at` | 已有 |

**缺口**：

- ✅ **作者角色（2026-12-02 已解决）**：`creator.role/role_label/class_name`；家长详情本地映射为班主任/配班/生活老师。
- ✅ **确认后消息已读（2026-12-12 已解决）**：确认接口在同一事务内把该家长 `type=notice` 且 `reference_id` 等于此通知的未读消息标为已读；已读消息保留首次 `read_at`，失败则整笔确认回滚。
- `[TBC]` **返回来源**：设计固定回 06；从 30 消息进入时是否应回 30 未定义。
- ✅ **失败重试（2026-12-12 已解决）**：确认错误按 40013 / 404 / 网络 / 5xx 映射；40013 与 404 一样进入撤回只读态（底栏消失，不保留禁用按钮），网络/5xx 保留按钮可重试；成功仅显示 banner，不再叠 toast。撤回前已确认过的通知只显示撤回提示，不再显示「已确认收到」。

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
- [ ] AC10：网络/5xx 在底栏内联「确认失败，请重试」且按钮可重试；40013/404 均进入撤回只读态「该通知已撤回，无需确认。」，无底栏；确认时 404 保留已加载正文；撤回且曾确认过时不显示确认 banner。（TC-PRN-NOTI-010）
- [ ] AC11：双击只发一次确认请求；成功只采用服务端 `is_confirmed/confirmed_at`，不伪造 `read_at`；确认后列表待确认项消失、计数减 1，同通知未读消息在同一事务内标为已读。（TC-PRN-NOTI-003、TC-PRN-NOTI-007、TC-PRN-NOTI-010）
- [ ] AC12：07a 的 default/submitting/confirmed/error/revoked 使用 DNA B；自动化状态断言通过，真实 DevTools/读屏/视觉验收待 #325，保持 pending。（TC-PRN-NOTI-010）

## 10. 待决 / TBC

| 编号 | 问题 | 影响 | 建议 |
|---|---|---|---|
| Q1 | 作者角色/班级 | 作者区 | **已实现（2026-12-02）**：`creator.role/role_label/class_name` |
| Q2 | 确认后消息已读 | 30 未读准确性 | **已实现（2026-12-12）**：确认事务按 `reference_id` 回写同通知未读消息 |
| Q3 | 从 30 进入的返回 | 导航 | 支持 `from=30` 回 30 |
| Q4 | 真实失败/重试 | 体验 | **已实现（2026-12-12）**：40013/404 进入撤回只读（无底栏）；网络/5xx 可重试 |

## 11. 证据

- DOM/状态：`docs/product/evidence/parent-07a-notice-confirm/{default,confirmed,submitting,error,revoked}.json`
- 截图：同目录 `*.png`
- 源码：`parent-chosen/07a-notice-confirm/{app.js,index.html,notes.md}`、`_shared/demo-state.js`
- 契约：`backend/api/api-parent/02-notice.md`
