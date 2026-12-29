# 家长端 · 22 亲子任务详情

> 设计：`docs/design-previews/2026-11-13-parent-dna-opendesign/parent-chosen/22-tasks-detail`
> 契约：`backend/api/api-parent/06-task.md`
> 状态：P2 任务模块；设计基线 `design-v1.0.2` / `eadbf0bd`

## 1. 页面定位

家长查看一条记录型任务的详情，并完成提交、修改、撤回、看待老师回应与补充回应的闭环。页面覆盖「待提交 → 等老师看到 → 老师已回应」以及已结束、未绑定、已撤回、任务不存在等边界。

## 2. 入口与出口

| 类型 | 来源 / 目标 | 参数 | 说明 |
|---|---|---|---|
| 入口 | 21 任务行 | `fixture=record&task=<id>&state=<state>` | 任务身份 |
| 入口 | 01 今晚一件事 CTA | `fixture=record&task=collect-leaves&state=pending|waiting` | 直接提交/查看 |
| 入口 | 30 消息任务卡 | `task=<id>&state=pending|responded` | 从消息进 |
| 出口 | 返回 | — | → `21-tasks?fixture=record` |
| 出口 | 未绑定「绑定孩子」 | — | → `03-bind` |
| 出口 | 已结束未提交「返回任务列表」 | — | → `21-tasks?fixture=record` |
| 出口 | 任务不存在「返回任务列表」 | — | → `21-tasks?fixture=record` |

## 3. 布局

- 状态栏 `10:20`；页头返回键 + 标题「亲子任务」+ 孩子标识。
- 任务卡：状态 tag（`待提交 / 等老师看到 / 老师已回应 / 已结束·未提交 / 已结束·未回应 / 已结束·已回应 / 可补交 / 已补交·等老师看到`）、标题、说明、截止、老师、任务要求列表。
- 提交区（按状态）：
  - 待提交/修改/补交：文本框（0/200）、添加照片（最多 1 张）、提交按钮。
  - 等老师看到：我的提交（文字/照片/时间）+ 修改/撤回。
  - 老师已回应：老师的回应 + 补充；我的提交；修改/撤回。
  - 已结束：我的提交 + 结束说明；未提交则显示「已结束 · 未提交」。
- 历史区：修改/撤回后旧回应以「历史」样式保留。本期已提交时按历史摘要中提交 ID 与版本均匹配的事件标记「已修改」或「已重新提交」。撤回成功仅提示「已撤回」，刷新后按原周期及权限判断是否可重交，跨期按新提交处理。
- 未绑定：绑定提示 + CTA。
- 任务不存在：`任务不存在或已撤回` + 返回任务列表。

## 4. 字段

| 区域 | 字段 | 设计示例 | 契约来源 | 状态 |
|---|---|---|---|---|
| 任务卡 | 标题 | `收集十片叶子` | `title` | 已有 |
| 任务卡 | 说明 | `和乐乐一起收集十片不同的叶子…` | `description` | 已有 |
| 任务卡 | 周期/截止 | `一次性` / `截止 11 月 23 日` | `frequency` / `end_date` | 已有 |
| 任务卡 | 老师 | `王老师` | `creator{id,nickname,avatar}` | 已有（C5-T4） |
| 任务卡 | 要求 | 3 条要求 | `requirements[]` | 已有 |
| 状态 | tag | `待提交` / `等老师看到` / `老师已回应` / `已结束·未提交` / … | `status` + `current_checkin` + `responses` 派生 | 部分 |
| 提交 | 文字 | `周末和乐乐在小区捡了…` | `current_checkin.content` | 已有 |
| 提交 | 照片 | 1 张 | `current_checkin.media_file_id`、`current_checkin.media_url` | 已有 |
| 提交 | 时间 | `今天 08:10 · 乐乐` | `current_checkin.created_at` | 已有 |
| 回应 | 主回应 | 王老师 · 今天 08:50 + 文字 | `responses[].content/teacher/created_at` | 已有 |
| 回应 | 补充 | `补充 1 条未读` + 文字 | `responses[].supplements[]` / `has_unread_supplement` | 已有 |
| 提交 | 版本/撤回 | `v2` / `已撤回` | `current_checkin.version/withdrawn/withdrawn_at` | 已有（C5-T4） |
| 提交 | 修改/撤回入口 | 按钮显隐 | `can_modify/can_withdraw` | 已有（C5-T4） |
| 历史 | 旧回应 | `之前的回应 · 历史` | `history_summary/history_total` + 版本历史接口 | 已有（C5-T4） |
| 已结束 | 未提交说明 | `截止 11 月 11 日 20:00，未提交。` | `status=0` + `current_checkin=null` | 已有 |
| 未绑定 | 绑定提示 | `绑定后才能提交内容，并看到老师的回应。` | `student_id` / 绑定状态 | 已有 |

## 5. 状态

| 分组 | 状态 | 深链 | 表现 | 证据 |
|---|---|---|---|---|
| 提交 | 默认待提交 | `fixture=record` | 今天最开心的事；0/200；提交 | `evidence/parent-22-tasks-detail/default.json` |
| 提交 | 已填 | `...&state=ready` | 26/200 + 1 张照片；提交可用 | `ready.json` |
| 提交 | 修改 | `...&state=edit` | 修改提交；18/200 + 照片；保存修改/取消 | `edit.json` |
| 提交 | 补交 | `...&state=late` | 补交记录；提交补交 | `late.json` |
| 等待 | 等老师看到 | `...&state=waiting` | 我的提交 + 修改/撤回 | `waiting.json` |
| 等待 | 已修改 | `...&state=waiting-edited` | 已修改·等老师看到；旧回应历史 | `waiting-edited.json` |
| 等待 | 补交后 | `...&state=late-waiting` | 已补交·等老师看到；老师仍可回应 | `late-waiting.json` |
| 回应 | 老师已回应 | `...&state=responded` | 主回应 + 补充；修改/撤回 | `responded.json` |
| 结束 | 已结束·已回应 | `...&state=ended-answered` | 回应 + 补充未读；不可修改/撤回 | `ended-answered.json` |
| 结束 | 已结束·未提交 | `...&state=ended-missing` | 未提交说明 + 返回任务列表 | `ended-missing.json` |
| 结束 | 已结束·未回应 | `...&state=ended-unanswered` | 提交保留；老师未回应 | `ended-unanswered.json` |
| 边界 | 已撤回 | `...&state=withdrawn` | 可在截止前重新提交；旧回应历史 | `withdrawn.json` |
| 边界 | 未绑定 | `...&state=unbound` | 绑定提示 + 绑定孩子 | `unbound.json` |
| 边界 | 任务不存在 | `...&state=missing` | 任务不存在或已撤回 | `missing.json` |
| 多孩 | 朵朵 | `...&child=duoduo` | 我会自己穿鞋；待提交 | `duoduo.json` |

> 终态优先：显式 `state=responded|ended-*|late-waiting|withdrawn` 不被 `DemoState task.<id>.status=waiting` 覆盖；只有 `state=pending` 或无 state 时，waiting 才覆盖。未知 state 回落 pending。

## 6. 交互

| 动作 | 结果 | 状态/目标 |
|---|---|---|
| 输入文字 | 0/200 计数；与照片至少一项才可提交 | 本页 |
| 添加照片 | 1 张；可查看/删除 | 本页 |
| 提交 | 按钮「提交中…」→ 等老师看到；写 `task.<id>.status=waiting` | waiting |
| 修改 | 待提交/等待/已回应可进入编辑；预填上次提交 | edit |
| 保存修改 | 等老师看到；旧回应转历史 | waiting-edited |
| 取消修改 | 回原状态 | 原状态 |
| 撤回 | 待提交/等待/已回应可撤回；二次确认；截止前可重新提交 | withdrawn |
| 补交 | 已结束且允许补交；提交补交 → late-waiting | late / late-waiting |
| 打开详情 | 清主回应与补充未读 | `POST /parent/tasks/:id/read` |
| 未绑定 CTA | 绑定孩子 | `03-bind` |
| 返回 | 回 21 | `21-tasks?fixture=record` |

## 7. 业务规则

1. **提交内容**：文字与照片至少一项；文字最多 200 字；照片最多 1 张。
2. **状态机**：待提交 → 等老师看到 → 老师已回应；已结束叠加「未提交 / 未回应 / 已回应」；已撤回可在截止前重新提交。
3. **终态优先**：`responded`、`ended-*`、`late-waiting`、`withdrawn` 以 URL 显式状态为准；`task.<id>.status=waiting` 只覆盖 pending/无状态。
4. **修改**：已回应仍可在截止前修改；旧回应保留为历史，修改后回到等待；老师重新回应后历史收起。
5. **撤回**：截止前可撤回；撤回后旧回应保留为历史，重新提交后老师看到新内容。专属园的当前孩子在本周期仍可重交时，经监护关系、任务和照片来源核验，在家长私有详情保留原照片。撤回不计入老师可见的有效提交，照片不进入公开墙。
6. **已结束**：不能提交/修改/撤回；未回应/未提交保留说明。`allow_late_submission=true` 且 `status=1` 时不属于已结束；管理端 `status=0` 始终优先。
7. **补交**：只有任务允许补交时出现；补交后等老师看到，任务已结束仍可回应。补交提交日期与当前周期查询使用服务端统一锚点，不与老师端周期分叉；详情 `business_date` 与状态快照同源，旧服务端回退概览 `date`，缺失时不推断提交入口。
8. **未读**：打开详情清主回应与补充未读；二者按当前孩子 + 当前家长隔离，已结束任务仍可清除。
9. **A 页面不出现积分/星星/公开/草稿**；不出现「老师已阅」。

## 8. 接口映射与缺口

| 能力 | 契约 | 关键字段 | 状态 |
|---|---|---|---|
| 任务详情 | `GET /parent/tasks/:id?student_id` | `title,description,requirements,frequency,start_date,end_date,status,business_date,creator,can_modify,can_withdraw,current_checkin,responses,supplements,has_unread_response,has_unread_supplement,history_summary,history_total` | 已有（C5-T4） |
| 提交 | `POST /parent/tasks/:id/checkin?student_id` | `content,media_file_id` → `id,message,created_at` | 已有；legacy 行为不变 |
| 修改提交 | `PUT /parent/tasks/checkins/:checkin_id?student_id` | `content,media_file_id?,version` → 当前提交摘要 | C5-T3 已落地；C5-T6a 已接 UI |
| 撤回提交 | `DELETE /parent/tasks/checkins/:checkin_id?student_id&version=` | 当前版本 → `withdrawn_at,already_withdrawn` | C5-T3 已落地；C5-T6a 已接 UI |
| 重新提交 | `POST /parent/tasks/checkins/:checkin_id/resubmit?student_id` | `content,media_file_id?,version` → 当前提交摘要。保留原图时省略媒体字段，明确移除传 0，换图传新文件 ID | C5-T3 已落地；C5-T6a 已接 UI |
| 提交历史 | `GET /parent/tasks/checkins/:checkin_id/history?student_id&page&page_size` | 版本内容、旧主/补充快照、事件与操作者 | 已有（C5-T4）；C5-T6a 已接分页 UI |
| 清主/补充未读 | `POST /parent/tasks/:id/read` | `last_read_at` | 已有（C5-T4 起同时清除） |
| 回应反馈 | `POST /parent/tasks/responses/:response_id/reaction` | `my_reaction` | 设计未展示；A 不使用 |
| 公开申请 | `POST /parent/tasks/checkins/:checkin_id/public-request` | `public_status` | A 不使用 |

**C5 后端进展**：

- **C5-T1 已落地（#278）**：家长详情返回 `allow_late_submission`，提交判定复用有效结束公式；补交提交日期、当前周期与老师 period/pending/汇总回应一致，once 补交在读侧不按日期区间过滤（TC-NEW-TSK-0147/0148/0149/0152/0159）。
- **C5-T2 底座已落地（#279）**：当前提交具备 `version` / `withdrawn_at`；首次提交与后续版本变化共用 append-only `task_checkin_revisions`，历史保存当时主回应与补充回应快照，存量提交由 00017 回填（TC-NEW-TSK-0168–0178）。
- **C5-T3 写接口已落地（#280）**：`PUT /checkins/:id`、`DELETE /checkins/:id?version=`、`POST /checkins/:id/resubmit` 仅服务记录型任务；版本冲突/跨周期/状态冲突 409，媒体三态与 image-only 校验 422，共同家长记录真实 actor；修改/撤回/重交与 revision 同事务，老师单条/批量/补充回应拒绝 withdrawn。T4 读字段/历史 HTTP 已落地，T6a 页面交互已接入（TC-NEW-TSK-0179–0188）。
- **C5-T4 读接口已落地（#281）**：列表/详情返回任务老师、当前提交摘要、版本/撤回状态、`can_modify/can_withdraw`、主/补充未读与最近历史；主回应未读直接兼容存量 `response_id`，按 `(task,user,student)` 隔离，已结束任务可读历史并清除未读；新增分页版本历史 GET，跨孩子 403、跨园/转班/不可见 404，旧回应只读 revision 快照（TC-NEW-TSK-0189–0194）。
- **C5-T6a 已落地（#283）**：详情接入提交、修改、撤回、同周期重交、补交、主/补充未读清除与分页版本历史；媒体修改遵循保留/清空/替换三态；404 映射为「任务不存在或已撤回」，非记录型任务显示中性占位。真实点击与跨端验收留待 T6c。

**剩余缺口**：

- 无 T6a 静态/构建缺口；390×844 真实渲染、控制台检查、跨端点击与旧客户端兼容留待 T6c。

## 9. 验收标准

- [ ] AC1：390×844 渲染，无横向溢出，0 console error / pageerror。
- [ ] AC2：默认待提交：任务要求、0/200、添加照片、提交；文字/照片至少一项才可提交。
- [ ] AC3：提交后进入等待；21 对应行变「等老师看到」；`task.<id>.status=waiting` 回写。
- [ ] AC4：等待态显示我的提交 + 修改/撤回；修改后 `waiting-edited`，旧回应历史保留。
- [ ] AC5：已回应显示主回应 + 补充；主/补充未读标记；打开详情同时清未读。
- [ ] AC6：撤回后标记 `withdrawn`，旧回应保留在历史中。本期允许重交时，专属园的另一位监护人可以仅改文字并保留原图。有原图 ID 却无法预览时禁止静默提交，明确换图或移除后仍需满足文字或照片至少一项。跨周期不套用旧照片。
- [ ] AC7：已结束三态（未提交/未回应/已回应）正确；不可修改/撤回；未提交可返回列表。
- [ ] AC8：未绑定 CTA → 03；任务不存在 → 返回列表。
- [ ] AC9：朵朵入口显示朵朵任务，数据与乐乐隔离。
- [ ] AC10：无积分/星星/公开/草稿；无「老师已阅」。

## 10. 待决 / TBC

| 编号 | 问题 | 影响 | 建议 |
|---|---|---|---|
| Q1 | 修改提交（C5-T3 已完成） | 核心闭环 | C5-T6a 已接 `PUT /parent/tasks/checkins/:checkin_id` |
| Q2 | 撤回提交（C5-T3 已完成） | 核心闭环 | C5-T6a 已接 `DELETE /parent/tasks/checkins/:checkin_id?version=` |
| Q3 | 补交（C5-T1 已决定/已完成） | 已结束任务 | `allow_late_submission` 已落地，C5-T6a 已接补交 UI |
| Q4 | 任务老师 | 任务卡 | C5-T4 已返回 `creator{id,nickname,avatar}`，T6a 已展示 |
| Q5 | 主回应未读 | 红点 | C5-T4 已返回 `has_unread_response`，与补充未读独立；T6a 已展示并清除 |
| Q6 | 历史版本 | 修改后旧回应 | C5-T4 已返回 `history_summary/history_total` 与分页版本历史 HTTP，T6a 已接分页 UI |
| Q7 | 404 映射 | 错误态 | C5-T6a 已映射为「任务不存在或已撤回」 |

## 11. 证据

- DOM/状态：`docs/product/evidence/parent-22-tasks-detail/*.json`（15 态）
- 截图：同目录 `*.png`
- 源码：`parent-chosen/22-tasks-detail/record.js`、`_shared/demo-fixtures.js`、`_shared/demo-state.js`
- 契约：`backend/api/api-parent/06-task.md`
