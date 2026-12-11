# 10 亲子任务详情 · 原型说明

> 记录型任务的产品决策见 [../../TASK-RECORD-PRODUCT.md](../../TASK-RECORD-PRODUCT.md)。
>
> **G9 范围覆盖（#299/#318，2026-12-11）**：v1 只保留逐条回应、补充回应与 append-only 历史。未提交名单 / participants、邀请/提醒、选中批量、部分失败重试、语音转文字、手动结束/撤回均为 **non-v1 归档**，不得进入 10 的 v1 状态、画廊、截图 manifest 或验收。下文 A2a/A2b 记录保留作历史追溯，但不构成当前 v1 范围。
>
> **A2a（#188）收口上半段**：参与/待回应/已回应三统计、当前在读未提交名单（未提交/家长未绑定/已转班）、邀请未绑定家长。
>
> **A2b（#189）收口下半段**：待回应队列按本周期/旧周期分组、单条回应（贴纸 + 可选文字 + 语音转文字）、多选批量回应（仅本周期）+ 部分失败、回应下一条、内部已阅自动/内部、编辑、补充回应。A 页面不出现 public / star / manual read。
>
> **v1 收口（2026-11-25）**：任务只做到期结束。结束任务、撤回任务、提醒未提交三组入口默认隐藏，仅在 `?state=` 深链打开时显示 `B/C 参考` 横幅；页面保留这些 sheet 作为设计参考，不进 v1 画廊。

## 这一页验证什么

在 390×844 内验证一条记录型亲子任务的「看任务 → 看待回应 → 看一条提交 → 单条回应/补充 → 查看历史」闭环。v1 提效路径是**本周期/旧周期分开的待回应队列**与**逐条回应**；G9 排除的批量、名单、邀请提醒、语音与手动结束/撤回只保留归档。

「关闭」在本页指**提交级关闭**：老师回应（贴纸 + 可选文字）后，这条提交不再待回应。任务本身不提供手动结束 / 撤回入口——v1 任务到期自动结束。对应 sheet 仅作为 B/C 参考保留在深链里。

## 状态（`?state=`）

> `select` / `batch-*` / `voice-text` / `missing` / `invite-roster` / `remind-*` / `end-*` / `withdraw-*` 均为 **non-v1 归档**；只有 `pending` / `parent-withdrawn` / `submitted` / `modified` / `sheet` / `closed` / `closed-next` / `supplement` / `supplement-sent` / `no-submissions` / `share-card` 进入当前 v1 页集。

| 状态 | 文件 | 说明 |
| --- | --- | --- |
| `pending`（默认） | `preview.png` | 任务卡 + 三统计 + 未提交入口 + 待回应队列；本周期 3 条 + 旧周期 2 条样本 |
| `parent-withdrawn` | `preview-parent-withdrawn.png` | 家长撤回痕迹：提交离开待回应、不进队列/统计；旧回应以历史样式保留，标注「家长撤回后已转为历史」 |
| `select` | `preview-select.png` | 多选：只有本周期行出现勾选点；旧周期行提示「逐条回应」 |
| `batch-sticker` | `preview-batch-sticker.png` | 批量回应面板：同一贴纸 + 统一文字；只处理本周期 |
| `batch-result` | `preview-batch-result.png` | 批量成功结果：已回应 N 条 + 完成 |
| `batch-partial` | `preview-batch-partial.png` | 批量部分失败：已回应 1 条 · 1 条失败；失败提交仍待回应，可重试 |
| `submitted` | `preview-submitted.png` | 待回应提交详情；等待回应，底部主按钮 `回应{孩子}`。`?checkin=407` 是家长修改后的历史回应样本（`preview-modified.png`） |
| `sheet` | `preview-sheet.png` | 回应面板初始态：贴纸 + 文字（选填），未选贴纸时提交禁用 |
| `voice-text` | `preview-voice-text.png` | 语音转文字：转写结果填入可编辑文本框；不产生独立语音回应 |
| `closed` | `preview-closed.png` | 回应后关闭：显示主回应与补充回应；可继续补充 |
| `closed-next` | `preview-closed-next.png` | 刚回应完、队列里还有下一条：底部主按钮 `回应下一条` + ghost `返回待回应` |
| `supplement` | `preview-supplement.png` | 补充回应面板：补充会出现在家长端同一条回应下，不单独推送消息 |
| `supplement-sent` | `preview-supplement-sent.png` | 补充已发送：补充条数 +1，成功条 `补充回应已发送` |
| `missing` | `preview-missing.png` | 未提交名单：当前在读 11 人 = 8 未提交 + 3 家长未绑定；另 1 位已转班不提醒 |
| `invite-roster` | `preview-invite-roster.png` | 未提交 sheet 内点 `邀请 3 位未绑定家长`：同一 sheet 换成 02 共用名单（11 位当前在读、学号、绑定摘要、复制）；关闭回到未提交名单 |
| `remind-confirm` / `remind-sending` / `remind-success` / `remind-partial` / `remind-unbound` | `preview-remind-*.png` | **B/C 参考**：提醒确认 / 发送 / 成功 / 部分失败 / 全部未绑定；深链打开时显示 B/C 横幅 |
| `end-confirm` | `preview-end-confirm.png` | **B/C 参考**：结束任务二次确认；深链打开时显示 B/C 横幅 |
| `ended` | `preview-ended.png` | **B/C 参考**：任务已结束状态样本；v1 任务由到期自动进入该态 |
| `no-submissions` | `preview-no-submissions.png` | 刚发布、还没有家长提交：统计 0，编辑可用 |
| `withdraw-confirm` | `preview-withdraw-confirm.png` | **B/C 参考**：撤回任务二次确认；深链打开时显示 B/C 横幅 |
| `withdrawn` | `preview-withdrawn.png` | **B/C 参考**：任务已撤回状态样本；v1 无撤回入口 |
| `share-card` | `preview-share-card.png` | 分享给家长：原生转发为主、保存海报为兜底；不承诺回应/送达 |

## 交互

1. **三统计**：`参与 17/28 人`（当前在读孩子口径）+ 脚注 `另 1 位已转班`；`待回应 10 条`、`已回应 15 条`（提交级口径）。每个数字下方标注基数（孩子 / 提交），未提交入口标注「当前在读」，避免四个数被读成同一组算术。`17 + 11 = 28`，已转班历史提交者不混进分子，也不会出现 `18 + 11 = 29`。`submission_count` 不展示，三者不相加成「已提交」。内部已阅不改变任何统计。
2. **未提交名单**：`未提交 11 人 →` 来自当前在读且无有效提交的集合（8 未提交 + 3 未绑定 + 1 已转班单列），不是 `28 − 17 = 11` 的简单减法（名单含转班单列，共 12 行）。未绑定不计入提醒成功；已转班不提醒。点 `邀请 3 位未绑定家长` 时，**同一个 missing sheet** 换成 `_shared/teacher-roster.js` 的名单视图（不叠第二层）：11 位当前在读未提交幼儿、学号、`已绑定 N 位家长 · 主家长`、未绑定标签与复制按钮；转班的牛牛不出现。关闭 / 点遮罩 / Esc 都回到未提交名单，焦点交还 `邀请 3 位未绑定家长`。
3. **待回应队列分组**：本周期（11月20日）与旧周期（11月19日及以前）各自带组标题和条数。默认样本 5 条 = 本周期 3 条（乐乐、悦悦、糖糖）+ 旧周期 2 条（果果、小满），全任务待回应 10 条；页脚写明 `本页 5 条 · 余 5 条`。家长撤回的提交不属于待回应队列：`?state=parent-withdrawn` 在队列下方保留一条「家长已撤回」痕迹，旧回应以历史样式保留，待回应 10 / 已回应 15 都不含这条；真实统计排除由后端阶段实现。
4. **单条回应**：点行进入提交详情；底部主按钮 `回应{孩子}` 打开面板。回应 = 4 选 1 贴纸 + 选填文字（maxlength 100）。未选贴纸不能提交；文字标签行带「语音转文字」，转写结果填入可编辑文本框，**没有独立语音回应入口**。
5. **内部已阅（自动/内部）**：老师打开一条提交时自动写内部标记，只在 DOM 里保留 `data-internal-read` 与计数，没有任何「已阅 / 已读 / 轻确认」可见文案或手动按钮。内部已阅不改变待回应/已回应、不改变家长端、不影响完成判定（`data-completion` 保持 `pending`）。A 不出现单条/批量/全部已阅 UI。
6. **多选**：列表标题右侧 `选择` 进入多选，只有**本周期**行出现勾选点并可切换选中；旧周期行保持逐条回应，点击时 toast `旧周期提交需逐条回应`。`全选 / 全不选`只作用于当前可见的本周期行；底部 dock 换成 `已选 N 条 · 仅本周期` + `批量回应` + `取消`。
7. **批量回应（只关闭本周期）**：面板固定说明 `仅本周期参与批量；旧周期提交需逐条回应`，统一贴纸 + 统一文字（选填）。确认后每选中的本周期提交各写一条回应；旧周期提交不会因批量被关闭。对应 §9.2 `POST /teacher/tasks/:id/checkins/batch-response`，生产按 `checkin_ids` 提交。
8. **批量结果与部分失败**：确认后面板切换为结果视图，逐条列出「已回应 / 失败 · 仍待回应」。失败条目没有被写入、没有关闭，仍留在待回应；可 `重试失败 N 条`，也可 `完成` 后带着成功条 `已回应 X 条 · Y 条失败` 返回列表。失败行在列表里标 `上次回应失败 · 仍待回应`。`?state=batch-partial` 是确定性的部分失败深链。
9. **回应下一条**：单条回应成功后，如果队列里还有待回应提交，主按钮变为 `回应下一条`（进入下一条提交，不直接提交），ghost 为 `返回待回应`；没有下一条时只保留 `返回待回应`。
10. **回应后的列表**：该条从待回应移除 → 已回应 +1、待回应 −1、本周期 −1（仅本周期）；顶部松绿成功条 `回应已提交`；详情显示贴纸、文字与时间。
11. **补充回应**：已关闭详情的主回应卡片内提供 `补充回应`。补充 = 贴纸 + 选填文字；提交后追加到同一提交的补充列表，成功条 `补充回应已发送`，说明 `家长会在任务详情看到，不会单独收到消息`。补充未读在家长 21/22 呈现，不新增 30 消息（TC-NEW-TSK-0125）。
12. **编辑**：任务卡工具行只有 `编辑`。无提交时链到 `../10a-tasks-create/index.html?state=edit&from=10`（全部字段可改）；有提交时链到 `?state=edit-locked&from=10`（只改说明/要求，标题、learning link、周期、目标幼儿、频率、补交设置冻结）。10a 的返回按钮带 `from=10` 时回到本页。
13. **撤回 / 结束（B/C 参考）**：v1 默认不出现 `更多` 与 `撤回`。仅当 `?state=end-confirm|ended|withdraw-confirm|withdrawn` 时显示页级 `B/C 参考` 横幅，并恢复 `更多` 入口以打开对应确认 sheet；确认后状态 pill 变 `已撤回`/`已结束`。这些状态不进 v1 画廊。
14. **提醒家长（B/C 参考）**：未提交 sheet 内的 `提醒家长` 默认隐藏，仅 `?state=remind-*` 深链时显示并带 B/C 横幅。只对已绑定家长发送；成功 `已发到家长端 8 位家长`，未绑定 3 位不计成功，已转班 1 位不提醒；部分失败 `已发到家长端 7 位家长` + 1 位可重试；全部未绑定 `没有可提醒的家长`。不写「已送达」。
15. **分享卡片**：任务卡 `分享卡片` 打开原生转发为主的分享面板；海报截止行与 10a 共用 `TaskFixtures.shareDeadlineText()`，固定 `截止 11月23日 · 老师会看到`，不含星星/公开，不承诺回应或送达。微信原生转发仍只能打开老师端，标题与面板明确提示「扫码打开家长端」；生产以 Canvas 合成海报的二维码作为家长入口，不伪造跨 AppID 深链。
16. **公开/星星不在 A**：任务卡、统计、队列、回应面板与分享卡都不展示公开申请、星星目标、班级星星回应或积分。
17. **无提交态**：`?state=no-submissions` 把统计归零、未提交 28 人、队列换成「还没有家长提交」，用于验证编辑入口；此时 dock 为禁用的 `还没有待回应`。
18. **家长已修改**：悦悦（407）的待回应行带 `家长已修改` 小标签，表示家长提交后又改过内容；该条仍计入 `待回应 10 条`。样例包含「老师已回应 + 家长随后修改」：详情把上一次回应（小红花 + 文字 + 时间）放在 `history-block`，等待文案改为 `家长修改了内容 · 请重新回应，上一次回应已转为历史`；当前 `response` 仍为空。老师重新回应后历史收起，只显示本次有效回应，提交照常关闭。
19. 刷新即重置；本页不发请求。

## A2b 口径说明

- **批量只关闭本周期**：按 #185「batch response only closes the current period and never silently closes old-period submissions」。本周期 3 条全部纳入样本，旧周期只展示 2 条；批量面板明示范围，旧周期行不提供勾选点。
- **内部已阅**：`teacher_read_at` 若保留，只在打开提交时自动写入，是私有分诊标记，不是用户可见的 task state；A 页面无任何已阅按钮、确认面板或批量入口。
- **回应类型**：只写 `ritual=sticker` + `sticker_key` + 选填 `content`。契约仍支持 `ritual=voice`，但本设计不产生也不展示独立语音回应；语音只作为文字输入方式（WechatSI，失败回退键盘）。
- **部分失败**：批量写失败的那条不建回应、不关闭，保留在待回应；重试只针对失败条目。
- **撤回 vs 结束（B/C 参考）**：v1 两者都不进主流程，任务到期自动结束。sheet 仅保留设计参考：无提交 → 撤回（不留记录）；有提交 → 只允许结束（保留记录、已有提交仍可回应）。当前 PUT 在有提交后仍允许改标题/learning link，是 deferred contract delta。

## API 对齐

口径来自 `_shared/mock-data.json`（task 301 / stats 301 / checkins 301）与 `backend/api/api-teacher/09-class-and-tasks.md`（§9.1–§9.9 记录型任务 P0 增量）：

- `GET /teacher/tasks/:id/stats`：`total_students 28`、`participant_count 18`（含 1 位已转班历史提交者）、`responded_count 15`、`pending_count 10`、`pending_period 3`。前端把 `participant_count` 拆成当前在读 17 + 已转班脚注 1；后端暂未返回拆分字段，是 #228 的后续契约增量。内部已阅必须包含在 `pending_responses` 内（当前契约用 `teacher_read_at IS NULL` 排除，是 deferred delta）。
- `GET /teacher/tasks/:id/participants?status=unsubmitted`（§9.7）：未提交名单来源；当前在读 11 人 + 1 位已转班单列。
- `GET /teacher/tasks/:id/checkins?status=pending`：样本 401 / 407 / 406 / 403 / 405；`status=responded` 的 402 用于已关闭详情与补充回应。
- `POST /teacher/tasks/:id/checkins/:id/response`：本设计只提交贴纸 + 选填文字；第二条回应返回 409，因此回应即关闭。
- `POST /teacher/tasks/:id/checkins/batch-response`（§9.2）：按 `checkin_ids` 逐条写回应；原型只在内存写入，不调接口。
- `POST /teacher/tasks/:id/checkins/:checkin_id/read`（§9.3）：A 不提供手动入口；若接生产，只在打开提交时自动写，不建 `TaskResponse`、不通知家长。批量标记已阅无端点，A 也不使用。
- `POST .../response/supplement`：补充回应入口；契约的 supplement 支持贴纸 + 文字。
- `POST /teacher/tasks/:id/end`（§9.4）：结束任务，写 `status=0`，不通知家长、不关闭已有提交。**v1 不调用**，仅 B/C 参考。
- 撤回任务无独立端点（A 假设删除/撤回走任务删除或状态撤销，需字段核对）；原型只演示入口与结果。**v1 不调用**。
- `GET /teacher/tasks/:id/share-card`：分享海报仍以原生转发为主、示例码为占位，不生成真实小程序码。

## 刻意不做 / 已知差异

- **手动已阅全部移除**：单条 `仅标记已阅`、`全部标为已阅`、批量已阅与确认面板都已删除；A2b check 断言这些节点与文案不存在。
- **批量不跨周期**：旧周期只能逐条回应；这是对 #185 的直接实现，代价是旧积压不能一键清空。
- **部分失败是确定性深链**：`?state=batch-partial` 固定让悦悦那条失败；真实生产按接口返回逐条标记。
- **无真实接口 / 无 loading**：本页不发请求；网络失败、409 并发冲突、批量重试的真实错误码未做，错误态用确定性样本表达。
- **无语音回应**：生产 `detail.vue` 的录音/上传能力保留，但本设计不暴露入口；语音转文字只模拟结果，不伪造 WechatSI 调用。
- **列表是样本**：本页展示 5/10 条待回应，页脚说明剩余条数，不把样本当全量；样本耗尽态写 `本页已回应完` 并给出剩余待回应。
- **字号下限**：正文/说明性小字统一到 11.5px caption floor，行内日期与备注用 12px；示例照片标签不低于 11.5px。
- **无提交态的未提交名单**：`?state=no-submissions` 用当前在读 28 人全部「未提交」的名单；只用于验证编辑/撤回，不额外设计空任务引导。

## 验证

- `.claude/runs/teacher-dna/10-tasks-detail/check.mjs`：**A0 43 通过 / 0 失败；A2a 231 通过 / 0 失败；A2b 526 通过 / 0 失败；Stats split + parent-edit history 84 通过 / 0 失败；Parent withdraw trace 64 通过 / 0 失败；Invite roster 137 通过 / 0 失败**。A2a / A2b 的 v1 陈旧断言已随本轮更新（参与分子 18 → 17）；新检查覆盖 17/28 + 已转班脚注、17 + 11 = 28、未提交入口、407 行 `家长已修改`、407 详情历史回应、401 无历史、重新回应后历史收起、无提交态隐藏脚注；#225 检查覆盖 `?state=parent-withdrawn` 痕迹块、`家长已撤回` 标签、旧回应历史（`家长撤回后已转为历史`）、404 不在队列、待回应 10 / 已回应 15 不含该条及统计排除文案，并覆盖默认态无痕迹、任务撤回态（B/C）不受影响；#218 名单检查覆盖同 sheet 替换、11 行 / 无牛牛 / 3 位未绑定、复制反馈、三种关闭路径的焦点归还与 `?state=invite-roster` 深链。
- `.claude/runs/teacher-dna/v1-refine/smoke.mjs`：**40 项通过，0 失败**（四页合计；10 占 15 项）。10 覆盖：默认隐藏 `更多` / `撤回` / `missing-remind` / B/C 横幅、悦悦 407 行 `家长已修改` 标签、待回应统计仍含该条、未提交 sheet 可开且邀请按钮可见、默认文案 `未绑定家长可先邀请绑定；已转班幼儿不计入本班。`、`?state=end-confirm` / `?state=remind-confirm` / `?state=withdraw-confirm` / `?state=withdrawn` 均显示 B/C 横幅并恢复对应入口、0 console error。
- `.claude/runs/teacher-dna/10a-tasks-create/check.mjs`：**535 项通过，0 失败**（编辑入口联动未受本轮影响）。
- `_shared/record-fixture-check.mjs`：**43 项通过，0 失败**（record/light 标记门禁）。
- 旧 `.claude/runs/task-a/A7c/check-cross-page.mjs` 未重跑；其覆盖的 09 卡片 / 分享截止行本轮未改。
- 截图：页面 `preview-*.png` 已用 A2a / A2b 本轮新出的 shots 同步（pending、missing、remind-*、end-*、ended、withdraw-*、select、batch-*、closed、voice-text、supplement、submitted、sheet、no-submissions、sample-empty、share-card）；B/C 状态截图现在都带页级 `B/C 参考` 横幅。`preview-missing-ended.png` 保留；本轮新增 `preview-invite-roster.png`。
- #228 / #224 截图：`preview.png` 为 17/28 + 已转班脚注的默认列表；`preview-submitted.png` 为乐乐 401（无历史）；`preview-modified.png` 为悦悦 407 详情（上一次回应作为历史）。三张由 `check-stats-modified.mjs` 与 `v1-refine/gallery-shots.mjs` 双路径生成并断言。
- #225 截图：`preview-parent-withdrawn.png` 为 `?state=parent-withdrawn`（痕迹块 + 旧回应历史 + 统计排除文案），由 `check-parent-withdrawn.mjs` 与 `v1-refine/gallery-shots.mjs` 双路径生成并断言。
- 统计卡可见的其余截图已重出（`recapture-previews.mjs`，逐张断言 17/28 + 脚注 + 无横向溢出）：`preview-select.png`、`preview-select-all.png`、`preview-batch-sticker.png`、`preview-batch-result.png`、`preview-batch-partial.png`、`preview-sample-empty.png`、`preview-ended.png`、`preview-end-confirm.png`。被 sheet 完全遮住统计卡的截图（missing / share-card / remind-*）保持原样，不含旧分子。
