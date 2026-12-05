# 老师端 · 10 亲子任务详情

> 设计：`docs/design-previews/2026-11-19-teacher-dna-validation/teacher/10-tasks-detail`
> 契约：`backend/api/api-teacher/09-class-and-tasks.md`（§9 记录型任务 P0 增量）
> 状态：P2 任务模块；设计基线 `design-v1.0.2` / `eadbf0bd`

## 1. 页面定位

老师查看一条记录型任务的详情，完成「看统计 → 看待回应 → 看一条提交 → 回应/补充 → 关闭」闭环。v1 只做到期自动结束；手动结束、撤回、提醒未提交三组入口默认隐藏，仅 `?state=` 深链作为 B/C 参考。

**Out of Scope（#277）**：选中提交批量回应、批量标记已阅均不属于 v1；相关原型状态只作探索，不构成验收。

## 2. 入口与出口

| 类型 | 来源 / 目标 | 参数 | 说明 |
|---|---|---|---|
| 入口 | 09 任务卡 | `from=09&id=<task_id>` | 301/302/303/304 |
| 入口 | 30 消息任务卡 | `task=<id>&state=...` | 家长回应/提交 |
| 出口 | 返回 | `from=09` | → `09-tasks-index` |
| 出口 | 编辑 | `state=edit|edit-locked&from=10` | → `10a-tasks-create` |
| 出口 | 分享卡片 | — | 本页 sheet |
| 出口 | 未提交「邀请未绑定家长」 | — | 本页 roster sheet |
| 出口 | B/C 结束/撤回/提醒 | `state=...` | 仅参考，不进 v1 |

## 3. 布局

- 状态栏 `10:20`；页头返回键 + 任务标题/状态 + 班级。
- 任务卡：标题、状态、频率/周期/范围、说明、工具行（`编辑` / `分享卡片`；B/C 深链才出现 `更多` / `撤回`）。
- 三统计：`参与 17/28 人` + `另 1 位已转班`；`待回应 10 条`；`已回应 15 条`；每个数字带基数说明。
- 未提交入口：`未提交 11 人 →`（当前在读）。
- 待回应队列：本周期 / 旧周期分组，各带条数；行显示孩子/家长/提交时间/状态；家长已修改标记。
- 提交详情：家长提交文字/照片；回应面板；已回应详情；补充回应。
- Out of Scope：选中批量回应、批量标记已阅（#277 明确排除）；生产页不提供多选入口。
- 未提交 sheet：名单 + 邀请未绑定家长；B/C 提醒入口默认隐藏。
- B/C 状态：页级 `B/C 参考` 横幅。

## 4. 字段

| 区域 | 字段 | 设计示例 | 契约来源 | 状态 |
|---|---|---|---|---|
| 任务卡 | 标题/说明/周期 | `每日阅读10分钟` / 每天陪孩子… / 每日 11-17 至 11-23 | `GET /teacher/tasks/:id` | 已有 |
| 任务卡 | 状态/范围 | `进行中` / `全班` | `status` / `target_student_id` | 已有 |
| 统计 | 参与 | `17/28` + `另 1 位已转班` | `stats.current_participant_count` / `total_students` / `transferred_count` | T6b 已接通当前在读分子与转班脚注 |
| 统计 | 待回应 | `10 条` | `stats.pending_count` / `pending_period` | 已有 |
| 统计 | 已回应 | `15 条` | `stats.responded_count` | 已有 |
| 未提交 | 人数 | `11 人` | `stats.unsubmitted_count` / participants | 部分；拆 `[GAP]` |
| 队列 | 本周期/旧周期 | `3 条 / 2 条` | `checkins?status=pending` + 日期 | 部分；分组需 `period_start/end` |
| 队列 | 孩子/家长/时间 | `乐乐 / 乐乐妈妈 / 今天 08:10` | `checkins[].student_name/parent_name/created_at` | 已有 |
| 队列 | 家长已修改 | `家长已修改` | `checkin.updated_at` / `version` / `history_summary` | T6b UI 已实现；真实点击留 T6c |
| 队列 | 旧回应提示 | `旧回应已移入历史` | `checkin.has_previous_response` | T6b review fix：仅真实存在旧主回应时显示 |
| 队列 | 家长已撤回痕迹 | `家长已撤回` | `checkin.withdrawn_at` / `history_summary` | T6b UI 已实现；独立撤回痕迹页签 |
| 提交 | 文字/照片 | 家长提交内容 | `checkins[].content/media_url` | 已有 |
| 回应 | 贴纸/文字 | 4 选 1 贴纸 + 100 字 | `POST response` | 已有 |
| 补充 | 补充条数 | `补充 1 条` | `supplements[]` | 已有 |
| 历史 | 分页版本历史 | `版本 1…N` | `GET /teacher/tasks/:id/checkins/:checkin_id/history` | T6b UI 已实现分页与旧主/补充快照 |
| 未提交 | 未绑定/转班 | `未提交 8 · 未绑定 3` / `另 1 位已转班` | `participants` / stats | 部分；拆 `[GAP]` |
| 分享 | 截止行 | `截止 11月23日 · 老师会看到` | `share-card` + 任务字段 | 已有 |

## 5. 状态

| 分组 | 状态 | 深链 | 表现 |
|---|---|---|---|
| v1 核心 | 默认待回应 | `index.html` | 统计 17/28、待回应 10、已回应 15；队列 5/10；本周期 3 + 旧周期 2 |
| v1 核心 | 家长已撤回 | `?state=parent-withdrawn` | 队列下方痕迹；旧回应历史；统计不含该条 |
| Out of Scope | 多选 | `?state=select` | 原型参考；v1 不提供勾选 |
| Out of Scope | 批量面板 | `?state=batch-sticker` | 原型参考；v1 不提供批量回应 |
| Out of Scope | 批量结果 | `?state=batch-result` | 原型参考；不进 v1 验收 |
| Out of Scope | 批量部分失败 | `?state=batch-partial` | 原型参考；不进 v1 验收 |
| v1 核心 | 提交详情 | `?state=submitted` | 等待回应；回应{孩子} |
| v1 核心 | 家长已修改 | `?state=submitted&checkin=407` | 旧回应历史；请重新回应 |
| v1 核心 | 回应面板 | `?state=sheet` | 贴纸 + 文字；未选贴纸禁用 |
| v1 核心 | 语音转文字 | `?state=voice-text` | 转写进文本框；无独立语音回应 |
| v1 核心 | 已回应 | `?state=closed` | 主回应 + 补充；可继续补充 |
| v1 核心 | 回应下一条 | `?state=closed-next` | 回应下一条 + 返回待回应 |
| v1 核心 | 补充面板 | `?state=supplement` | 补充会出现在同一条回应下 |
| v1 核心 | 补充已发送 | `?state=supplement-sent` | 补充 +1；成功条 |
| v1 核心 | 未提交名单 | `?state=missing` | 11 人 = 8 未提交 + 3 未绑定；另 1 转班 |
| v1 核心 | 邀请名单 | `?state=invite-roster` | 同 sheet 换名单；3 位未绑定 |
| v1 核心 | 无提交 | `?state=no-submissions` | 统计 0；未提交 28；编辑可用 |
| v1 核心 | 分享卡 | `?state=share-card` | 原生转发/保存海报；不承诺回应 |
| B/C | 提醒确认/发送/成功/部分失败/全部未绑定 | `?state=remind-*` | 页级 B/C 横幅；默认隐藏 |
| B/C | 结束确认/已结束 | `?state=end-confirm|ended` | B/C；v1 到期自动结束 |
| B/C | 撤回确认/已撤回 | `?state=withdraw-confirm|withdrawn` | B/C；v1 无撤回入口 |

> v1 默认不出现 `更多` / `撤回` / 提醒入口；只有对应深链才显示 B/C 横幅和入口。B/C 状态不进 v1 画廊。

## 6. 交互

| 动作 | 结果 | 目标 / 状态 |
|---|---|---|
| 点待回应行 | 打开提交详情 | submitted |
| 点「回应{孩子}」 | 打开回应面板；贴纸必选、文字≤100 | sheet |
| 提交回应 | 该条关闭：待回应 −1、已回应 +1、本周期 −1；成功条「回应已提交」 | closed |
| 回应下一条 | 进入下一条提交，不直接提交 | closed-next |
| 补充回应 | 追加到同一提交；家长同一回应下可见；不发消息 | supplement-sent |
| Out of Scope | 多选 / 批量 | 不执行；#277 已排除 | — |
| 内部已阅 | 打开提交时自动写；无可见文案；不改变统计 | — |
| 编辑 | 无提交 → 10a `state=edit&from=10`；有提交 → `state=edit-locked&from=10` | 10a |
| 分享卡片 | 原生转发为主、保存海报兜底；截止行「老师会看到」 | sheet |
| 未提交 → 邀请未绑定 | 同 sheet 换名单；复制学号；不出现转班孩子 | invite-roster |
| B/C 结束/撤回/提醒 | 仅深链显示；确认后状态变化 | B/C |

## 7. 业务规则

1. **三统计口径**：参与按当前在读孩子（17/28），已转班 1 位只做脚注；待回应/已回应按提交级（10/15）；三个数不相加。
2. **未提交不能减法**：当前在读未提交 11 = 8 未提交 + 3 未绑定；已转班单独列出，不提醒；不能用 `28 − 18` 反推。
3. **待回应分组**：本周期（11月20日）与旧周期分开；v1 对两条队列都只提供逐条回应，不提供选中批量回应；家长撤回的提交不进 pending/responded 队列，也不计 submission/participant/pending/responded，撤回孩子计入当前未提交。
4. **内部已阅**：打开提交自动写，仅私有分诊；不产生可见「已阅/已读」，不改变待回应/已回应/完成判定。**2026-11-29 决定：按设计，内部已阅仍计入待回应；契约 delta `pending_responses` 只按 `response_id=0`。**
5. **回应即关闭**：单条回应写 `response_id`；第二条返回 409；补充回应是独立记录，不改变主回应。
6. **Out of Scope**：选中批量回应与批量标记已阅已由 #277 排除；旧周期与本周期都只逐条回应。
7. **家长已修改**：旧回应保留为历史；当前回应为空，需重新回应；统计仍含该条且只计一次。重新回应后当前补充回应从空开始，旧补充只在历史中展示。
8. **v1 不手动结束/撤回/提醒**：任务到期自动结束；B/C sheet 仅参考。
9. **A 页面不出现 public/star/points/草稿/星星**；不出现「老师已阅」。
10. **返回刷新与业务日**：从编辑页返回时 `onShow` 通过 `GET /teacher/tasks/:id/detail` 单请求刷新任务、统计与提交列表；三段共享同一 RR 快照，状态优先使用服务端 `business_date`，缺失时按 `Asia/Shanghai` 计算，不使用设备本地日期。

## 8. 接口映射与缺口

| 能力 | 契约 | 关键字段 | 状态 |
|---|---|---|---|
| 任务详情 | `GET /teacher/tasks/:id/detail` | `task` 任务字段 + `requirements` + `business_date` | 单 RR 快照已接通 |
| 统计 | `GET /teacher/tasks/:id/detail` | `stats.total_students,participant_count,responded_count,pending_count,unsubmitted_count,submission_history_count` | 与任务/队列同快照 |
| 未提交名单 | `GET /teacher/tasks/:id/participants?status=unsubmitted` | 幼儿/绑定/转班 | 部分 |
| 待回应/已回应 | `GET /teacher/tasks/:id/detail` | `checkins.list` 全部记录，本地分待回应/已回应/撤回痕迹 | T6b 已实现；撤回不进当前队列 |
| 单条回应 | `POST /teacher/tasks/:id/checkins/:checkin_id/response` | `ritual,sticker_key,content` | 已有 |
| Out of Scope | `POST /teacher/tasks/:id/checkins/batch-response` | `checkin_ids,response` | #277 排除；不进 v1 |
| 标记已阅 | Out of Scope | — | #277 排除；生产页无入口 |
| 补充回应 | `POST .../response/supplement` | `sticker_key,content` | 已有 |
| 结束任务 | `POST /teacher/tasks/:id/end` | `status=0` | B/C 不使用 |
| 分享卡 | `GET /teacher/tasks/:id/share-card` | `page/scene` | 已有 |
| 版本历史 | `GET /teacher/tasks/:id/checkins/:checkin_id/history` | `items,total,page,page_size`；旧主/补充快照与操作者 | T6b UI 已实现分页；跨班/跨园/不可见 404 |

**缺口**：

- **已决定（2026-11-29）**：内部已阅仍计入待回应；契约 `pending_responses` 只按 `response_id=0`，`teacher_read_at` 不参与扣减。
- **已决定（2026-11-29）**：补 `transferred_count` / `current_participant_count`，让统计显示 17/28 + 另 1 位转班。
- **已决定（2026-11-29）**：补 `unsubmitted_only` / `unbound_count`，让未提交显示 8 + 3。
- **C5-T5 已落地（#282，后端）**：checkins 返回 `updated_at/version/withdrawn_at/history_summary/history_total`；pending/responded 队列排除撤回，全部列表保留痕迹；老师分页历史 HTTP 已实现，跨班/跨园/不可见 404。UI 不在 #282 范围（TC-NEW-TSK-0195–0197）。
- **C5-T1 已落地（#278）**：编辑冻结后端已拒绝标题/学习关联/频率/日期/目标幼儿修改，说明/要求/公开/补交仍可改；管理端 `status=0` 优先于补交。老师结构编辑与家长首次提交通过任务行锁串行化，首条提交落地后结构编辑必须拒绝；周期汇总回应在任务行锁内重算周期，管理端结束/切补交开关并发时不沿用旧周期（TC-NEW-TSK-0148/0149/0150/0154/0158）。
- **C5-T2 底座已落地（#279）**：提交版本/撤回字段、append-only 历史、当时主回应/补充回应快照、存量回填与家长/老师权限原语已落地；老师统计与历史 HTTP 由 C5-T5 收口（TC-NEW-TSK-0168–0177）。
- **C5-T3 写保护已落地（#280）**：老师单条、批量与补充回应拒绝 withdrawn；混合批量只回应有效提交，当前周期仅撤回提交返回 409。当前补充回应只保留严格晚于当前主回应 id 的关系，旧补充仅在 revision 历史中展示（TC-NEW-TSK-0188）。
- **C5-T6b 已落地（#283，老师 10 UI）**：待回应/已回应/撤回痕迹、本周期/旧周期分组、修改痕迹、贴纸+文字重新回应、补充回应与分页历史已实现；不提供批量、标记已阅、手动结束/提醒入口。真实点击留 T6c。
- **C5-T6b review fix 已落地**：编辑返回 `onShow` 刷新任务/统计/提交；`business_date` 统一上海业务日；`has_previous_response` 由完整 revision 历史判断，回应前修改不显示旧回应提示。
- **Out of Scope（#277）**：选中批量回应、批量标记已阅；原型批量状态不构成 v1 验收。
- `[TBC]` **B/C 撤回**：契约无独立撤回端点；设计只作参考。
- `[TBC]` **分享卡字段**：`share-card` 响应与设计封面/二维码/截止行映射需核对。
- `[TBC]` **无 loading/真实错误态**：设计不发请求；生产需补加载、409 并发、单条重试。

## 9. 验收标准

- [ ] AC1：390×844 渲染，无横向溢出，0 console error / pageerror。
- [ ] AC2：统计 17/28 + 另 1 位转班、待回应 10、已回应 15；三者不相加。
- [ ] AC3：待回应队列本周期 3 + 旧周期 2，页脚 5/10；家长撤回不进队列/统计。
- [ ] AC4：单条回应贴纸必选、文字≤100；提交后该条关闭、统计更新；第二条 409（生产）。
- Out of Scope：多选、批量回应、批量部分失败与批量标记已阅（#277）。
- [ ] AC6：补充回应追加到同一提交，家长同一回应下可见；不发消息。
- [ ] AC7：内部已阅无可见文案、不改变统计；待回应仍为 10。
- [ ] AC8：未提交 11 = 8 + 3；邀请 3 位未绑定；转班 1 位不提醒。
- [ ] AC9：家长已修改 407 显示旧回应历史、需重新回应；统计仍含该条。
- [ ] AC10：B/C 入口默认隐藏；深链显示横幅；v1 无手动结束/撤回/提醒。
- [ ] AC11：编辑 → 10a；无提交 edit，有提交 edit-locked（25 份）。
- [ ] AC12：无 public/star/points/草稿；无「老师已阅」。
- [ ] AC13：后端统计排除撤回且撤回孩子计入未提交；修改只计一条并回到待回应；老师历史分页可读旧主/补充快照，跨班/跨园/不可见拒绝。

## 10. 待决 / TBC

| 编号 | 问题 | 影响 | 建议 |
|---|---|---|---|
| Q1 | 家长修改标记 | 队列/历史 | **C5-T5 后端已决定**：`updated_at/version/history_summary/history_total`；UI 后续 |
| Q2 | 家长撤回痕迹 | 统计/队列 | **C5-T5 后端已决定**：`withdrawn_at` + 全部列表痕迹 + 分页历史；UI 后续 |
| Q3 | 编辑冻结 | 10a 一致性 | **已决定（C5-T1）**：后端已冻结五项，UI 锁定态后续切片 |
| Q4 | 批量部分失败 | 重试 | **Out of Scope（#277）**：v1 不提供选中批量回应 |
| Q5 | 分享卡字段 | 分享 | 对齐 share-card |
| Q6 | 加载/409/重试 | 生产健壮性 | 补设计或明确降级 |

## 11. 证据

- DOM/状态：`docs/product/evidence/teacher-10-tasks-detail/*.json`（27 态）
- 截图：同目录 `*.png`
- 源码：`teacher/10-tasks-detail/{app.js,index.html,notes.md}`、`_shared/task-fixtures.js`、`_shared/teacher-demo-state.js`
- 契约：`backend/api/api-teacher/09-class-and-tasks.md` §9
