# 老师端 · 10 亲子任务详情

> 设计：`docs/design-previews/2026-11-19-teacher-dna-validation/teacher/10-tasks-detail`
> 契约：`backend/api/api-teacher/09-class-and-tasks.md`（§9 记录型任务 P0 增量）
> 状态：P2 任务模块；设计基线 `design-v1.0.2` / `eadbf0bd`；#318 DNA 代码已迁移，runtime / 视觉证据 pending #326，未 accept

## 1. 页面定位

老师查看一条记录型任务的详情，完成「看统计 → 看待回应 → 看一条提交 → 单条回应/补充 → 查看历史」闭环。v1 只做到期自动结束，不提供老师手动结束入口。

**G9 Out of Scope（#299/#318）**：未提交名单 / participants、邀请与提醒、选中批量回应、批量部分失败与重试、语音转文字、手动结束/撤回均不属于 v1。归档原型与 legacy 契约可以保留，但不得进入 10 的 v1 状态、画廊、截图 manifest 或验收。

## 2. 入口与出口

| 类型 | 来源 / 目标 | 参数 | 说明 |
|---|---|---|---|
| 入口 | 09 任务卡 | `from=09&id=<task_id>` | 301/302/303/304 |
| 入口 | 30 消息任务卡 | `task=<id>&state=...` | 家长回应/提交 |
| 出口 | 返回 | `from=09` | → `09-tasks-index` |
| 出口 | 编辑 | `id=<task_id>&from=10` | → `10a-tasks-create`；是否有提交由 10a  detail 快照决定锁定字段 |
| 出口 | 分享卡片 | `id=<task_id>&from=share`（个别任务带 `target_student_id`） | 先打开老师端分享落地页；落地页不调用老师端详情 API |
| 出口 | 落地页「打开家长端任务」 | 家长端 `pages/tasks/detail?id=<task_id>`（个别任务带 `student_id`） | 用户点击后调用 `wx.navigateToMiniProgram`，微信确认跨 AppID 跳转 |

## 3. 布局

- 状态栏 `10:20`；DNA 页头返回键 +「亲子任务」+ 班级/任务副行。
- 任务卡：标题、状态、频率/周期/范围、说明、学习关联与提交要求、工具行（`编辑任务` / `生成小程序码`）。
- 三统计：`参与 17/28 人` + `另 1 位已转班`；`待回应 10 条`；`已回应 15 条`；每个数字带基数说明。
- 待回应队列：本周期 / 旧周期分组，各带条数；行显示孩子/提交时间/状态；家长已修改标记。
- 单条回应：家长提交文字/照片；贴纸 + 文字回应；已回应详情与补充回应。
- append-only 历史：分页查看旧内容、旧主回应与旧补充回应。
- G9 排除能力不出现：未提交名单、邀请/提醒、多选/批量、部分失败重试、语音、手动结束/撤回。

## 4. 字段

| 区域 | 字段 | 设计示例 | 契约来源 | 状态 |
|---|---|---|---|---|
| 任务卡 | 标题/说明/周期 | `每日阅读10分钟` / 每天陪孩子… / 每日 11-17 至 11-23 | `GET /teacher/tasks/:id` | 已有 |
| 任务卡 | 状态/范围 | `进行中` / `全班` | `status` / `target_student_id` | 已有 |
| 统计 | 参与 | `17/28` + `另 1 位已转班` | `stats.current_participant_count` / `total_students` / `transferred_count` | T6b 已接通当前在读分子与转班脚注 |
| 统计 | 待回应 | `10 条` | `stats.pending_count` / `pending_period` | 已有 |
| 统计 | 已回应 | `15 条` | `stats.responded_count` | 已有 |
| 队列 | 本周期/旧周期 | `3 条 / 2 条` | `checkins?status=pending` + 日期 | 已有；分组使用 `period_start/end` |
| 队列 | 孩子/家长/时间 | `乐乐 / 乐乐妈妈 / 今天 08:10` | `checkins[].student_name/parent_name/created_at` | 已有 |
| 队列 | 家长已修改 | `家长已修改` | `checkin.updated_at` / `version` / `history_summary` | T6b UI 已实现；真实点击留 T6c |
| 队列 | 旧回应提示 | `旧回应已移入历史` | `checkin.has_previous_response` | T6b review fix：仅真实存在旧主回应时显示 |
| 队列 | 家长已撤回痕迹 | `家长已撤回` | `checkin.withdrawn_at` / `history_summary` | T6b UI 已实现；独立撤回痕迹页签 |
| 提交 | 文字/照片 | 家长提交内容 | `checkins[].content/media_url` | 已有 |
| 回应 | 贴纸/文字 | 4 选 1 贴纸 + 100 字 | `POST response` | 已有 |
| 补充 | 补充条数 | `补充 1 条` | `supplements[]` | 已有 |
| 历史 | 分页版本历史 | `版本 1…N` | `GET /teacher/tasks/:id/checkins/:checkin_id/history` | 已实现分页与旧主/补充快照 |
| 分享 | 两段式链路 | 老师端落地页 + 「打开家长端任务」按钮 | 原生转发只开当前老师端；跨 AppID 由点击跳转 |
| 分享 | 截止行 | `截止 11月23日 · 老师会看到` | `share-card` + 任务字段 | 已有 |

## 5. 状态

| 分组 | 状态 | 深链 | 表现 |
|---|---|---|---|
| v1 核心 | 默认待回应 | `index.html` | 统计 17/28、待回应 10、已回应 15；队列 5/10；本周期 3 + 旧周期 2 |
| v1 核心 | 家长已撤回 | `?state=parent-withdrawn` | 队列下方痕迹；旧回应历史；统计不含该条 |
| v1 核心 | 提交详情 | `?state=submitted` | 等待回应；回应{孩子} |
| v1 核心 | 家长已修改 | `?state=submitted&checkin=407` | 旧回应历史；请重新回应 |
| v1 核心 | 回应面板 | `?state=sheet` | 贴纸 + 文字；未选贴纸禁用 |
| v1 核心 | 已回应 | `?state=closed` | 主回应 + 补充；可继续补充 |
| v1 核心 | 回应下一条 | `?state=closed-next` | 回应下一条 + 返回待回应 |
| v1 核心 | 补充面板 | `?state=supplement` | 补充会出现在同一条回应下 |
| v1 核心 | 补充已发送 | `?state=supplement-sent` | 补充 +1；成功条 |
| v1 核心 | 无提交 | `?state=no-submissions` | 统计 0；未提交 28；编辑可用 |
| v1 核心 | 分享卡 | `?state=share-card` | 两段式分享：老师端落地页 + 点击打开家长端；保存海报可扫码 |
| non-v1 归档 | G9 排除态 | `select` / `batch-*` / `voice-text` / `missing` / `invite-roster` / `remind-*` / `end-*` / `withdraw-*` | 仅保留归档原型与 legacy 契约，不进 v1 画廊、截图 manifest、PRD states 或验收 |

> 10 的 v1 `states` 只列上表核心状态；G9 排除态不得以 `kind=bc` 形式重新混入 v1 清单。

## 6. 交互

| 动作 | 结果 | 目标 / 状态 |
|---|---|---|
| 点待回应行 | 打开提交详情 | submitted |
| 点「回应{孩子}」 | 打开回应面板；贴纸必选、文字≤100 | sheet |
| 提交回应 | 该条关闭：待回应 −1、已回应 +1、本周期 −1；成功条「回应已提交」 | closed |
| 回应下一条 | 进入下一条提交，不直接提交 | closed-next |
| 补充回应 | 追加到同一提交；家长同一回应下可见；不发消息 | supplement-sent |
| 查看全部历史 | 分页读取 append-only 版本；展示旧内容、旧主回应与旧补充回应 | history sheet |
| 编辑 | 进入 10a；是否有提交由 detail 的 `submission_history_count` 决定 | 10a |
| 分享卡片 | 打开老师端分享落地页；落地页点击「打开家长端任务」后由微信确认并跳转家长端 | share → 家长端任务 |
| G9 排除 | 不提供名单、邀请/提醒、多选/批量、部分失败重试、语音、手动结束/撤回 | — |

## 7. 业务规则

1. **三统计口径**：参与按当前在读孩子（17/28），已转班 1 位只做脚注；待回应/已回应按提交级（10/15）；三个数不相加。
2. **待回应分组**：本周期（11月20日）与旧周期分开；v1 对两条队列都只提供逐条回应。家长撤回的提交不进 pending/responded 队列，也不计 submission/participant/pending/responded，撤回孩子计入当前未提交。
3. **回应即关闭**：单条回应写 `response_id`；第二条返回 409；补充回应是独立记录，不改变主回应。
4. **家长已修改**：旧回应保留为历史；当前回应为空，需重新回应；统计仍含该条且只计一次。重新回应后当前补充回应从空开始，旧补充只在历史中展示。
5. **append-only 历史**：每次修改/撤回/重交保留旧内容、旧主回应与旧补充回应；老师分页查看，不覆盖旧版本。
6. **v1 不手动结束/撤回/提醒**：任务到期自动结束；管理端 `status=0` 优先于补交开关。
7. **G9 排除**：不提供未提交名单 / participants、邀请、提醒、选中批量、部分失败重试、语音转文字或手动结束/撤回入口。
8. **A 页面不出现 public/star/points/草稿/星星**；不出现「老师已阅」。
9. **返回刷新与业务日**：从编辑页返回时 `onShow` 通过 `GET /teacher/tasks/:id/detail` 单请求刷新任务、统计与提交列表；三段共享同一 RR 快照，状态优先使用服务端 `business_date`，缺失时按 `Asia/Shanghai` 计算，不使用设备本地日期。
10. **DNA v1**：骨白画布、松墨衬线页标题、发丝线卡片、鼠尾草状态色；不得混回 legacy 橙色品牌渐变或暖阴影。runtime / 视觉证据 pending #326。
11. **两段式分享**：`onShareAppMessage` 的 `path` 只打开老师端分享落地页；落地页不调用老师端详情 API。用户点击「打开家长端任务」后，调用 `wx.navigateToMiniProgram`，目标为家长端 AppID 与家长端任务详情；个别任务携带 `student_id`。老师端 `app.json` 必须声明家长端 AppID 白名单。
12. **海报**：Canvas ≥750px，包含客户端预置插画、标题、要求、日期/频率、回应方式、班级/家长数、个别幼儿、家长端二维码与 quiet zone、截止文案「截止 … · 老师会看到」。自动生成与手动保存共用串行队列；缺失家长数/截止时间显示「暂不可用」。
13. **成功态分离**：主回应成功卡显示主回应与「本条提交已关闭」；补充成功卡显示刚新增的补充内容与「补充 +1」，不显示主回应关闭文案，也不提供「回应下一条」。
14. **刷新失败**：回应写入成功后先本地关闭该行；刷新失败时成功卡显示明确错误/重试，且不提供指向旧队列的「回应下一条」。统计字段缺失/null 显示「暂不可用」，只有真实队列 fallback 可用时才回退为队列计数。

## 8. 接口映射与缺口

| 能力 | 契约 | 关键字段 | 状态 |
|---|---|---|---|
| 任务详情 | `GET /teacher/tasks/:id/detail` | `task` 任务字段 + `requirements` + `business_date` | 单 RR 快照已接通 |
| 统计 | `GET /teacher/tasks/:id/detail` | `stats.total_students,participant_count,responded_count,pending_count,unsubmitted_count,submission_history_count` | 与任务/队列同快照 |
| 待回应/已回应 | `GET /teacher/tasks/:id/detail` | `checkins.list` 全部记录，本地分待回应/已回应/撤回痕迹 | 已实现；撤回不进当前队列 |
| 单条回应 | `POST /teacher/tasks/:id/checkins/:checkin_id/response` | `ritual,sticker_key,content` | 已有 |
| 补充回应 | `POST .../response/supplement` | `sticker_key,content` | 已有 |
| 分享卡 | `GET /teacher/tasks/:id/share-card` | `page/scene` | 已有 |
| 版本历史 | `GET /teacher/tasks/:id/checkins/:checkin_id/history` | `items,total,page,page_size`；旧主/补充快照与操作者 | 已实现分页；跨班/跨园/不可见 404 |
| G9 排除 | participants / batch-response / read / end / remind | — | legacy 契约保留；10 v1 不调用、不展示 |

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
- **G9 Out of Scope（#299/#318）**：未提交名单 / participants、邀请/提醒、选中批量、部分失败重试、语音转文字、手动结束/撤回；legacy 契约与归档原型保留，但不进 v1。
- `[TBC]` **分享卡字段**：`share-card` 响应与设计封面/二维码/截止行映射需核对。
- `[TBC]` **真实错误态**：生产已有加载/错误/单条重试；409 并发与真实微信分享仍需 runtime 验证。

## 9. 验收标准

- [ ] AC1：390×844 渲染，无横向溢出，0 console error / pageerror。
- [ ] AC2：统计 17/28 + 另 1 位转班、待回应 10、已回应 15；三者不相加。
- [ ] AC3：待回应队列本周期 3 + 旧周期 2；家长撤回不进队列/统计。
- [ ] AC4：单条回应贴纸必选、文字≤100；提交后该条关闭、统计更新；第二条 409（生产）。
- [ ] AC5：补充回应追加到同一提交，家长同一回应下可见；不发消息。
- [ ] AC6：家长已修改 407 显示旧回应历史、需重新回应；统计仍含该条。
- [ ] AC7：编辑 → 10a；是否有提交由 `submission_history_count` 决定结构锁定。
- [ ] AC8：无 public/star/points/草稿；无「老师已阅」。
- [ ] AC9：后端统计排除撤回且撤回孩子计入未提交；修改只计一条并回到待回应；老师历史分页可读旧主/补充快照，跨班/跨园/不可见拒绝。
- [ ] AC10：G9 排除能力均不存在：未提交名单、邀请/提醒、多选/批量、部分失败重试、语音、手动结束/撤回。
- [ ] AC11：#318 静态门禁已通过（10 使用批准 DNA token、无 legacy 品牌渐变/暖阴影，排除状态不在 v1 manifest/gallery/shots）；runtime / 视觉证据 pending #326。
- [ ] AC12：390×844 DNA 视觉与真实点击（单条/补充/历史）证据 pending #326；未完成前不得 accept。
- [ ] AC13：原生分享只打开老师端落地页；落地页不请求老师端详情，点击按钮以家长端 AppID / 任务路径跳转，个别任务携带 `student_id`。
- [ ] AC14：海报包含预置插画、截止文案与 quiet zone；自动生成 / 手动保存串行；缺失人数与日期不伪造为 0。
- [ ] AC15：补充成功卡显示新增内容与「补充 +1」，不显示主回应关闭文案或「回应下一条」。
- [ ] AC16：回应成功后刷新失败仍本地关闭该行，并显示错误/重试；统计 null 显示「暂不可用」，真实队列 fallback 保持有效。

## 10. 待决 / TBC

| 编号 | 问题 | 影响 | 建议 |
|---|---|---|---|
| Q1 | 家长修改标记 | 队列/历史 | **已实现**：`updated_at/version/history_summary/history_total`；真实点击留 #326 |
| Q2 | 家长撤回痕迹 | 统计/队列 | **已实现**：`withdrawn_at` + 全部列表痕迹 + 分页历史；真实点击留 #326 |
| Q3 | 编辑冻结 | 10a 一致性 | **已实现**：有提交冻结五项，说明/要求/补交仍可改 |
| Q4 | 批量部分失败 | 重试 | **G9 Out of Scope（#299/#318）**：v1 不提供选中批量回应 |
| Q5 | 分享卡字段 | 分享 | 对齐 share-card |
| Q6 | 加载/409/重试 | 生产健壮性 | 已有加载/错误/单条重试；409 与真实分享留 #326 |

## 11. 证据

- DOM/状态：`docs/product/evidence/teacher-10-tasks-detail/*.json`；v1 仅 11 个核心状态，其余为 G9 排除态归档，不计入 v1。
- 截图：同目录 `*.png`
- 源码：`teacher/10-tasks-detail/{app.js,index.html,notes.md}`、`_shared/task-fixtures.js`、`_shared/teacher-demo-state.js`
- #318 静态证据：`teacher/tests/task-record-ui.test.mjs` 覆盖 10 DNA token、G9 排除能力与 v1 页集；runtime / 视觉证据 pending #326。
- 契约：`backend/api/api-teacher/09-class-and-tasks.md` §9
