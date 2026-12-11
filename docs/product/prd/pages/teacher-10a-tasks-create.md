# 老师端 · 10a 亲子任务创建 / 编辑

> 设计：`docs/design-previews/2026-11-19-teacher-dna-validation/teacher/10a-tasks-create`
> 契约：`backend/api/api-teacher/09-class-and-tasks.md`（§8 亲子任务、§9 记录型任务 P0 增量）
> 状态：P2 任务模块；设计基线 `design-v1.0.2` / `eadbf0bd`；#318 DNA 代码已迁移，runtime / 视觉证据 pending #326，未 accept

## 1. 页面定位

老师创建或编辑**记录型**亲子任务。v1 只采集记录型字段；公开申请、星星罐、回应仪式、积分、草稿、语音回应全部移除。回应方式固定为「贴纸 + 文字」。编辑态与创建态复用同一页面。

#318 按已批准 DNA v1 迁移为骨白画布、松墨衬线页标题、发丝线表单卡与鼠尾草状态色；G9（#299）将 `allow_late_submission` 纳入 v1，创建与编辑均可配置，活动任务仍由管理端整组维护。runtime / 视觉证据 pending #326。

## 2. 入口与出口

| 类型 | 来源 / 目标 | 参数 | 说明 |
|---|---|---|---|
| 入口 | 09 右上「+」/ 空态「新建任务」 | `from=09` | 创建 |
| 入口 | 10 任务卡「编辑」 | `state=edit&from=10` 或 `state=edit-locked&from=10` | 编辑 |
| 出口 | 返回 | `from=09` / `from=10` / `from=gallery` | 回对应页；无 from toast |
| 出口 | 创建/保存成功 | — | 本页成功态；分享卡 sheet |
| 出口 | 分享 | `id=<task_id>&from=share` | 原生转发打开老师端落地页；落地页点击「打开家长端任务」跨 AppID 跳转 |
| 出口 | 编辑态「查看任务」 | `from=10` | → `10-tasks-detail?id=<task>` |

## 3. 布局

- 状态栏 `10:20`；页头返回键 + 标题「新建任务」/「编辑任务」+ 班级/提交数副行。
- 第一张白卡「任务内容」：标题（40）、说明（200）、提交要求（60，预填示例）、和幼儿园学习的关系（80，必填）。
- 第二张白卡「安排与回应」：范围（全班/个别幼儿）、选择幼儿、频率（一次性/每日/每周）、起止日期、截止规则（「允许截止后补交」开关，默认关闭）、回应方式（固定「贴纸 + 文字」）。
- 底部 dock：创建任务 / 保存修改；摘要（`全班 28 人 · 每日`）。
- 成功态：摘要卡 + 分享卡片；编辑成功 dock「继续编辑」。
- 编辑锁定态：顶部限制条「已有 25 份家长提交」+ 冻结说明。

## 4. 字段

| 区域 | 字段 | 设计示例 | 契约来源 | 状态 |
|---|---|---|---|---|
| 内容 | 标题（必填，40） | `每日阅读10分钟` | `title` | 已有 |
| 内容 | 说明（200） | `每天陪孩子阅读10分钟绘本` | `description` | 已有 |
| 内容 | 提交要求（60） | `记录一句话，或传一张阅读照片` | `requirements[]` | 已有 |
| 内容 | 学习关系（必填，80） | `延续本周班级的春天主题` | `learning_link` | 已有 |
| 安排 | 范围 | `全班` / `个别幼儿` | `target_student_id` | 已有 |
| 安排 | 目标幼儿 | `乐乐` | `target_student_id > 0` | 已有 |
| 安排 | 频率 | `一次性` / `每日` / `每周` | `frequency` | 已有 |
| 安排 | 起止日期 | `2026-11-17` – `2026-11-23` | `start_date` / `end_date` | 已有 |
| 安排 | 截止规则 | `截止后不可补交` / `允许截止后补交` | `allow_late_submission`（默认 false） | 已有；创建/编辑均可切换 |
| 回应 | 回应方式 | `贴纸 + 文字（记录型任务固定）` | `recognition_ritual=sticker` | 设计固定 |
| 编辑 | 提交历史 | `已有 25 条提交记录` | `stats.submission_history_count` | T6b 用于锁定条；包含已撤回、排除软删 |
| 成功 | 摘要 | `记录型` + 任务摘要 | 表单快照 | 设计 |
| 分享 | 两段式链路 | 老师端落地页 + 「打开家长端任务」按钮 | 原生转发只开当前老师端；跨 AppID 由点击跳转 |
| 分享 | 截止行 | `截止 11月27日 · 老师会看到` | `share-card` + 任务字段 | 已有 |

## 5. 状态

| 状态 | 深链 | 表现 |
|---|---|---|
| 默认 | `index.html` | 空表单；创建禁用；全班/一次性；补交开关默认关闭 |
| 已填 | `?state=filled` | 标题/说明/学习关系已填；每日；创建可用 |
| 幼儿选择 | `?state=picker` | 范围=个别幼儿；班级幼儿面板 |
| 编辑（无提交） | `?state=edit` | 预填 301；全部字段可改；保存修改 |
| 编辑（有提交） | `?state=edit-locked` | 25 份提交；五个结构字段冻结；说明/要求/补交规则仍可改 |
| 已更新 | `?state=updated` | 任务已更新 + 摘要 + 分享/查看 + 继续编辑 |
| 已创建（班级） | `?state=created` | 任务已创建 + 摘要 + 分享卡片 |
| 已创建（个别） | `?state=created-individual` | 分享给乐乐家长 |
| 分享卡（班级） | `?state=share-card` | 原生转发 / 保存海报 |
| 分享卡（个别） | `?state=share-card-individual` | 仅发送给乐乐家长 |
| 创建失败 | `?state=error` | 红条 + 重试；保留已填内容 |
| v1 | 允许补交 | `?state=late` | 补交开关选「允许」；创建与编辑均发送 `allow_late_submission=true` |

> 未知 state 回落 default；已移除的 `public` / `star` / `validation` 不再存在。

## 6. 交互

| 动作 | 结果 | 目标 / 状态 |
|---|---|---|
| 输入 | 标题/说明/要求/学习关系实时计数；标题与学习关系必填 | 本页 |
| 切范围 | 全班/个别幼儿；个别需选幼儿，否则创建禁用 | 本页 |
| 选幼儿 | 面板搜索/选择；关闭后动作变「更换」 | picker |
| 切频率 | 一次性/每日/每周；dock 摘要同步 | 本页 |
| 改日期 | 开始晚于结束自动拉平；结束早于开始 toast | 本页 |
| 切补交 | 切换 `allow_late_submission`；活动任务由管理端整组维护，开关禁用 | 本页 |
| 创建/保存 | 门槛满足才可用；成功进入 created/updated | 本页 |
| 编辑保存 | 无提交全字段可改；有提交可改说明/要求/补交规则 | edit-locked |
| 分享 | 打开老师端分享落地页；落地页点击「打开家长端任务」后由微信确认并跳转家长端 | share → 家长端任务 |
| 失败重试 | 保留内容；重试成功 | error → created |
| 返回 | `from=09`→09；`from=10`→10；`from=gallery`→画廊；无 from toast | 对应页 |

## 7. 业务规则

1. **必填门槛**：标题 + 学习关系同时填写才可创建；个别幼儿还必须选中幼儿。
2. **长度**：标题 40、说明 200、提交要求 60、学习关系 80；提交要求按行映射为 `requirements` 字符串数组（空串 `[]`），编辑时保留已有多个条目。
3. **截止规则**：`allow_late_submission` 默认 `false`，创建与编辑均可切换；有提交后仍属安全字段。允许补交且 `status=1` 时截止后仍有效，管理端 `status=0` 优先结束。活动任务不提供老师端补交开关，由管理端整组维护。
4. **回应方式固定**：贴纸 + 文字；没有公开、星星、语音、积分、草稿。
5. **编辑冻结**：存在未软删的提交历史后标题/学习关系/周期/目标幼儿/频率冻结；只可改说明/提交要求/补交开关（公开开关不在 A 页展示）。历史包含已撤回提交，因此 `submission_count=0` 不得解锁结构；更新 DTO 对标题/学习关系/目标幼儿使用省略保留语义，`target_student_id: 0` 才显式改为班级任务；省略目标幼儿时不重新校验已转班/离园的历史目标。无提交历史的目标已转班时，保留原目标可继续保存，改选新目标仍按本班在读校验。管理端与老师端共用冻结规则，管理端 `requirements` 支持省略保留、空数组清空。C5-T1 后端已实现；**C5-T6b 老师 A 页锁定态已实现**：有提交历史仍发送说明/要求/补交开关；活动任务始终锁范围/频率/日期，标题与学习关系按 API 允许范围保留可编辑。
6. **分享只做触达**：文案「已发布到家长端，转发到班级群后家长会看到」/「已更新到家长端，转发后家长会看到」；不写「已送达 / 老师会回应 / 老师已阅」。
7. **A 页面不出现 public/star/points/draft**；不出现「老师已阅」。
8. **无图片上传**：契约不接收附件，本页不做附件。
9. **上海业务日**：新建默认日期与日期兜底按 `Asia/Shanghai` 计算，与后端 `business_date` 同语义；不得使用设备本地时区。
10. **两段式分享与重置**：原生分享卡片只打开老师端分享落地页；落地页通过 `wx.navigateToMiniProgram` 跳转家长端任务。海报使用客户端预置插画、截止文案与家长端二维码，自动生成 / 手动保存串行。点「再建一个」或「继续编辑」必须清空旧海报、分享签名并隐藏分享菜单；`onShow` 发现内容变化时同样处理。

## 8. 接口映射与缺口

| 能力 | 契约 | 关键字段 | 状态 |
|---|---|---|---|
| 创建 | `POST /teacher/tasks` | `title,description,requirements,learning_link,target_student_id,frequency,start_date,end_date,allow_late_submission` | 已发送记录型固定字段与补交开关 |
| 编辑 | `PUT /teacher/tasks/:id` | 同创建；有提交后限制 | 按锁定字段收窄请求体，始终发送补交开关 |
| 班级学生 | `GET /teacher/class/students` | 幼儿 id/姓名 | 已有 |
| 分享卡 | `GET /teacher/tasks/:id/share-card` | 分享字段 | 已有 |
| 任务详情 | `GET /teacher/tasks/:id/detail` | `task` 编辑预填 + `stats` 提交数 | 单 RR 快照已接通 |
| 提交历史 | `GET /teacher/tasks/:id/detail` | `stats.submission_history_count`（含撤回、排除软删） | 已接通 |

**缺口**：

- **C5-T6b 已落地（#283，老师 10a UI）**：记录型创建/编辑页已实现；有提交冻结结构，活动任务按 API 锁定范围/频率/日期；`activity_id` 由老师详情返回。真实点击与 390×844 验收留 T6c。
- **已落地（C5-T5 / T6b review fix）**：`GET /teacher/tasks/:id/stats` 返回排除撤回的 `submission_count` 与包含撤回的 `submission_history_count`；10a 使用后者锁定结构，撤回后不会解锁后再被后端 422。
- **C5-T1 已落地（#278）**：`allow_late_submission` 默认 false，创建/编辑/列表/详情全链可用；10a 创建与编辑均发送该开关，有提交后仍可修改。
- `[TBC]` **分享卡字段**：`share-card` 响应与设计封面/二维码/截止行映射需核对。
- `[TBC]` **创建/保存失败**：设计只有创建失败 error；编辑保存失败未设计。
- `[TBC]` **幼儿选择器**：设计 6 条 mock；生产全量 `GET /teacher/class/students`，需搜索/分页策略。
- **已落地（C5-T6b）**：生产记录型判别为 `recognition_ritual='sticker' && allow_public=false && star_scope='task' && star_goal=0`；legacy 任务不进入编辑页。

## 9. 验收标准

- [ ] AC1：390×844 渲染，无横向溢出，0 console error / pageerror。
- [ ] AC2：默认空表单；标题/学习关系必填；创建禁用；补交开关默认关闭。
- [ ] AC3：填写后创建可用；范围/幼儿/频率/日期联动正确；长度计数正确。
- [ ] AC4：个别幼儿未选时创建禁用；选择面板可搜索/选择/关闭。
- [ ] AC5：创建成功（班级/个别）摘要与分享卡正确；分享文案不承诺送达/回应。
- [ ] AC6：编辑无提交全部可改；有提交 edit-locked 冻结五项，说明/要求/补交规则仍可改。
- [ ] AC7：错误态保留内容 + 重试；返回按 `from` 正确。
- [ ] AC8：补交开关在创建与编辑态均可用；有提交后切换仍发送 `allow_late_submission`；活动任务禁用。
- [ ] AC9：无 public/star/points/draft/语音/积分；无「老师已阅」。
- [ ] AC10：#318 静态门禁已通过（10a 使用批准 DNA token、无 legacy 品牌渐变/暖阴影，`state=late` 属于 v1 manifest/gallery/shots）；runtime / 视觉证据 pending #326。
- [ ] AC11：390×844 DNA 视觉与真实点击（补交开/关、创建、编辑锁定）证据 pending #326；未完成前不得 accept。
- [ ] AC12：分享卡片打开老师端落地页；落地页按钮以家长端 AppID / 任务路径跳转，个别任务携带目标幼儿参数。
- [ ] AC13：再建一个 / 继续编辑 / `onShow` 内容变化会清空旧海报与分享签名、隐藏分享菜单；迟到旧海报不得回填。

## 10. 待决 / TBC

| 编号 | 问题 | 影响 | 建议 |
|---|---|---|---|
| Q1 | 编辑冻结 | 数据一致性 | **已实现**：有提交冻结五项，说明/要求/补交仍可改 |
| Q2 | 提交数 | 锁定条 | 使用 `submission_history_count`（含撤回、排除软删） |
| Q3 | allow_late | v1 边界 | **已决定（C5-T1 / G9）**：10a 创建与编辑均采集并发送，有提交后仍可改 |
| Q4 | 分享卡字段 | 分享 | 对齐 share-card |
| Q5 | 编辑失败态 | 健壮性 | 补错误/重试设计 |
| Q6 | 幼儿选择 | 规模 | 全量 + 搜索/分页策略 |

## 11. 证据

- C5-T1 后端：`TestTaskC5T1AllowLateSubmissionRoundTrip`、`TestTaskC5T1TeacherEditFreeze`、`TestTaskC5T1TeacherUpdateMinimalSafeFields`、`TestTaskC5T1TeacherMinimalUpdateAllowsInactiveHistoricalTarget`、`TestTaskC5T1TeacherOmittedTitleAndLinkPreserveHistoricalWhitespace`、`TestTaskC5T1TeacherUpdateMapsLockConflict`、`TestTaskC5T1TeacherStructuralEditRacesFirstSubmission`、`TestTaskC5T1AdminEditFreeze`、`TestTaskC5T1AdminRequirementsPointerSemantics`、`TestTaskC5T1AdminCreateRequirementsAndLateSubmission`、`TestTaskC5T1ActivityRequirementsRoundTrip`、`TestTaskC5T1ActivityEndIgnoresUnchangedStructure`、`TestTaskC5T1AdminHistoricalWhitespaceDoesNotLockSafeUpdates`、`TestTaskC5T1AdminEndIndividualLateTaskWithInactiveTarget`；管理端锁定态、整组状态与请求体契约 `lockedFieldsForTask` / `activityFormStateFromDetails` / `ACTIVITY_STATUS_MIXED_MESSAGE` / `taskUpdateBody.test.ts`，新建/编辑/锁定态均携带 `requirements` 与 `allow_late_submission`（TC-NEW-TSK-0147/0149/0150/0151/0153/0154/0155/0156/0157/0160/0161/0162/0163/0164/0165/0166/0167）。
- #318 静态证据：`teacher/tests/task-record-ui.test.mjs` 覆盖 09/10/10a DNA token、G9 v1 页集与 10a late v1；runtime / 视觉证据 pending #326。

- DOM/状态：`docs/product/evidence/teacher-10a-tasks-create/*.json`（12 态）
- 截图：同目录 `*.png`
- 源码：`teacher/10a-tasks-create/{app.js,index.html,notes.md}`、`_shared/task-fixtures.js`
- 契约：`backend/api/api-teacher/09-class-and-tasks.md`
