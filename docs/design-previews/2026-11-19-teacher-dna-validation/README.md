# 老师端 DNA 验证 · 8 个 v1 页面 + 7 个 baseline 页面

- 日期：2026-11-19
- 规则：DNA v1（`docs/design-dna/2026-11-11-kinderly/DESIGN.md`，2026-11-12 冻结）+ 老师端方向「顺手优先」（2026-11-19 确认）+ Seesaw 的作品流结构（只借结构，不借皮肤）
- 变更单：`docs/design-changes/2026-11-19-teacher-dna-validation.md`
- 页面：
  - **v1（8 页，本轮验收）**
    - `teacher/01-growth-create/`
    - `teacher/02-home-feed/`（主稿，右下 FAB + 提亮画布）
    - `teacher/08-notice-index/`
    - `teacher/08a-notice-detail/`
    - `teacher/08b-notice-receipts/`
    - `teacher/09-tasks-index/`
    - `teacher/10-tasks-detail/`
    - `teacher/10a-tasks-create/`
  - **baseline（7 页，保留对照，不计入 8/8）**
    - `teacher/03-notice-create/`
    - `teacher/03a-notice-preview/`
    - `teacher/03b-notice-templates/`
    - `teacher/04-checkin/`
    - `teacher/05-pickup/`
    - `teacher/06-growth-index/`
    - `teacher/07-growth-detail/`
- 状态：**v1.0 设计定稿（2026-11-29）；8 个 v1 页面 + 7 个 baseline 页面**

> **探索资产边界**：早期 `2026-10-25-full-redesign/_shared/teacher-dna.css` / `teacher-dna.js` 只作视觉探索，包含独立硬编码样式，**不是生产 design token，禁止用于生产验收**。生产样式以 `shared-design-tokens/tokens.json` 与已接受页面为准。

## 验收页集（ticket #230 / spec #229）

- **8 个 v1 页面**：01-growth-create / 02-home-feed / 08-notice-index / 08a-notice-detail / 08b-notice-receipts / 09-tasks-index / 10-tasks-detail / 10a-tasks-create。
- **7 个 baseline 页面**：03-notice-create / 03a-notice-preview / 03b-notice-templates / 04-checkin / 05-pickup / 06-growth-index / 07-growth-detail。继续保留在画廊并在标题旁打 `baseline` 徽标，不计入 v1 的 8/8；`_shared/inventory-check.mjs` 只对它们做存在性与源码 hash 未改动的 smoke。
- 唯一清单：`_shared/inventory.mjs`。画廊分区、README 口径与检查脚本都从这里取数；`node _shared/inventory-check.mjs` 校验页集，baseline 有意改动后用 `--update-baseline` 重锁。

## v1.0 设计定稿（2026-11-29）

- 页集：**8 个 v1 页面 + 7 个 baseline 页面**；baseline 继续冻结、不计入 8/8。
- 验收：最终 PASS；01 **288** / 02 **235** / 08 **449** / 08a **568** / 08b **605** / 09 **168** / 10a **584**；10 gate **43/231/598/84/64/137/88**；manifest 8 页 / **94** 张；`gallery-verify` **21/21**；baseline hash 7/7。最终报告：`.claude/runs/task-a/A8/impl/V1.0-final-acceptance.md`。
- P2 backlog（v1.1）：群发提醒二次确认；16 相册查看器上一张/下一张；未知 id 终态（10/10a）；08 本页 detail sheet 死代码；08 创建后列表回写（baseline）；08→08b 来源返回；10 回应后样例名单；baseline 04/05/07 旧图、README 历史 90 张口径。
- 定稿后页面只按新 ticket 修改。

> **渠道真相（2026-11-22 统一）**：站内提醒只触达会打开小程序的家长；真正覆盖全班的是老师把卡片转发到班级群；群里的卡片发出去就收不回来，撤回 / 删除通知都不会收回群卡片；一条通知覆盖多个班时，必须分别转发到对应班级群。回执与成功态只统计小程序内已读 / 已确认，群转发不计数，也不把「已提醒」当成「已触达」。

> **演示时钟与共享夹具（T04 #233）**：老师端统一以 `2026-11-20（周五）` 为「今天」，01 / 02 / 08 / 08a / 08b / 09 / 10 / 10a 的日期与数字都从 `_shared/teacher-fixtures.js` 取，页面根节点写 `.mp-app[data-demo-date]` 供检查脚本核对。首页 3 条待办对应 `reference_id` 101（请假）/ 201（通知）/ `null`（成长记录）；28 位家长账号 = 每家庭主家长（多家长家庭的第二位暂不计入 v1），任务统计按孩子计、通知回执按家长账号去重。

## 01 写成长记录

现在的 `teacher/src/pages/growth/create.vue` 是「日期 → 全班/个别 → 餐点评分 → 午睡 → 情绪 → 表现标签 → 照片 → 文字 → 徽章 → 发布」。必填只有文字和个别记录选人，但老师要滚过四张卡才到文字框。2026-11-19 用户确认：老师最容易放弃的动作是**记录太慢**。

这一页只验证一件事：**把「拍照 → 一句话 → 发布」变成默认路径。**

- 首屏是相机入口，不是日期和评分。
- 餐点 / 午睡 / 情绪 / 标签收进「补充观察」，默认收起。
- 「全班 / 个别」不再是前置模式，而是「照片里有谁」的结果；选了照片就预选照片里的孩子，可打开底部面板多选家长，确定后可见范围写进 dock 与成功条。
- G4/H04 已批准移出「语音转文字」：01/07 不提供麦克风、录音计时或假转写；历史 `preview-voice.png` / `preview-comment-voice.png` 仅作归档。
- 发布后给可核实反馈：成功条写「已发布 / 给谁」，不出现已读，不跳走。
- 同一表单复用为**编辑**，编辑只用于纠错（错字、错孩子、错照片）：预填原记录、日期锁定、保存后回 07；不做追加，想记录新瞬间就新增一条。
- 家族感只保留四个信号：暖纸底、松墨、发丝线、衬线页标题。

## 02 工作台 · 学生作品流

借 Seesaw 的**结构**，不借它的**皮肤**：

- 首页主角是班级作品，不是 8 个等权功能入口。
- 今日条只保留三个数字：在园 / 请假 / 待处理。
- 作品卡 = 孩子 + 照片或一句话；成长记录不做已读，不显示已读回执。
- 写记录**只保留右下 FAB**（2026-11-19 用户选择）；页头写按钮已删，空态也不再放按钮，文案指向 FAB。到期时 FAB 变暗，点击只解释「联系园长」，不跳转。
- 色系仍是纸白 / 松墨 / 鼠尾草；赤陶和万寿菊只做信号。
- 全部老师端页面统一提亮画布 `#F4F0E7`；骨白对比稿（02a / 02b）已按用户要求删除。

## 03 通知发布

把「填一张长表单」改成**选模板 → 写一句 → 设范围 / 确认 / 时间 → 预览**；本页不直接发布，先看家长端效果，再在 03a 确认：

- 模板分「园所模板」（只读，右上「园所」徽标）与「我的模板」（「我的」徽标）；模板区右上「存为模板」保存当前标题 / 正文，「全部模板 ›」进入 03b 模板库。
- 接收范围用底部 sheet 多选班级：小一班 28 + 小二班 24 → 41 位家长（按人去重，不按孩子计数）；0 个班时「确定」禁用。
- 需家长确认默认关；开启后家长端出现「已确认收到」，确认人数计入回执。
- 发送时间：立即发送 / 定时发送；定时默认明天 09:00，不能早于当前 10:20，提示「发送后开始统计已读」。
- 附件只做三种视觉态（已选 / 上传中 / 失败），`图片 · 最多 9 张`，不产生真实文件。
- dock 为「存草稿」+「预览」；预览把表单写进 query 跳到 03a，草稿只弹 `已存草稿`。
- 编辑：草稿 / 定时 / 发送失败可编辑（`?id=204&state=edit`、`?id=205&state=edit`、`?id=207&state=edit`），标题分别是「编辑通知」「编辑定时通知」，发送失败页头另写「发送失败 · 原定 11 月 22 日 09:00」；主按钮「保存并预览」。已发布通知没有编辑入口，手拼 `?id=201&state=edit` 只显示「撤回后重发」拦截。
- 重发：已撤回通知从 08a 点 `重发这条` 进入 `?id=206&state=resend`，预填原标题 / 正文 / 分类 / 范围，页头「重发已撤回通知」，主按钮仍是「预览」；重发创建新通知，原通知与回执保留。
- 产品口径（2026-11-21 用户确认）：已发布只能撤回后重发；共享模板老师只读；需确认默认关；家长数按人去重；站内提醒只做手动，群分享才是真覆盖，群卡片不可撤回。
- 发送失败：207 用 `status=4 / send_failed` + `send_error`，08 列表标「发送失败」，08a 给「重试发送 / 编辑 / 删除」，08b 显示「通知尚未发出，暂无回执」。
- 契约缺口：`GET /teacher/notices/templates` 没有 `scope / owner_type`，前端无法区分园所共享与个人模板（03b 详见该页 notes）；通知契约只有状态 0–3，需补 `4 发送失败` 与失败原因 / 重试接口。生产页 `need_confirm` 目前默认 `true`，需改为 `false`。多个班的 `parent_count` 不能直接相加（28 + 24 = 52），`read_stats.total_count` 才是去重口径。

## 03a 通知预览

发布前先看家长端长什么样：**家长端预览 → 确认 → 已发布 / 已定时**：

- 分类、标题、发布人、时间、正文段落、1–2 张附件占位都来自 03；页头带「家长端预览」标签，卡下固定写明「内容与家长端一致；实际视觉以家长端小程序为准」。
- 需确认开启时，家长卡下方出现模拟确认条，按钮「已确认收到」保持禁用（预览不可交互）。
- dock 为「返回修改」+「确认发布」；定时态文案 `将于 11月22日 09:00 发送给 2 个班 · 41 位家长`，主按钮「确认定时」。
- 确认 sheet 汇总接收范围、发送时间、家长确认、附件；Esc / 取消 / 遮罩 / 关闭键都能收起。确认后进入 700ms 提交中：主按钮变 `发布中… / 定时中…`，提交、取消、关闭键禁用。
- 成功态：`已发布` + `已发布到家长端` + `家长打开小程序可见`，或 `已定时` + 发送时间；不承诺微信推送，订阅消息尚未接入。成功页另写「仅统计小程序内已读/已确认；班级群转发不计数」。
- 发布失败：`?state=publish-error` 在确认 sheet 内联「发布失败，请检查网络后重试」+ 重试，重试后正常进入成功态。
- 成功态主按钮「分享到班级群」打开分享卡片贴底 sheet：本地封面、分类、标题、班级、发布时间、一行摘要、104px 二维码（带白色静区）；`need_confirm` 才写「需家长确认」。底注固定「已生成分享卡片，转发到班级群后家长可见」，绝不写「已通知 N 位家长」；其下固定写「卡片转发到群后无法撤回；撤回通知不会收回群里的卡片。」≥2 个班时显示「本通知覆盖 N 个班级群，请分别转发到对应班级群。」，单班隐藏。Sheet 固定底部动作区，卡片区可滚动：390×844 首屏不滚动即可看到卡片、两条提示、两个并排按钮与底注。`分享到群` toast「调起微信原生分享」，`保存海报` toast「已保存到相册」，关闭键 / 遮罩 / Escape 关闭。次按钮「查看通知」→ 08a（立即 `?id=202` / 定时 `?id=205`），文字入口「再发一条」回 03；定时成功态不显示分享，只写「发送后可分享到班级群」。
- 「返回修改」把同一组参数写回 03，表单内容不丢。

## 03b 通知模板

把「每次发通知都从零写」收成可复用的模板：**园所模板只读 → 我的模板可改 → 一键带回 03**：

- 顶部 `园所模板 / 我的模板` 分段，各带数量；园所模板 5 个、只读，分组标题下固定写「由园所统一维护，老师只读；可另存为我的模板。」，动作 `使用` + `另存为我的模板`；我的模板动作 `使用` + `编辑` + `删除`，删除二次确认。
- `新建模板` 底部 sheet（分类 / 标题 / 正文），空内容保存提示 `标题和正文都要填写`；新建 / 编辑保存后切到「我的模板」并置顶，数量同步；删到 0 显示空态。
- 03 的「存为模板」保存当前标题 / 正文，「全部模板 ›」进入本页。`使用` 回 03 的 `state=ready`，只预填分类 / 标题 / 正文，范围 / 确认 / 时间用默认值。
- 契约缺口：模板接口没有 `scope / owner_type`，无法区分园所与个人；也没有创建 / 更新 / 删除接口，原型只改内存。

## 04 晨检点名

一屏看完整班，默认动作是**全班正常 → 点异常 → 提交**：

- 进度条「已检 20/28」，一键「全班正常」只标未检，不动已标异常。
- 2 列幼儿卡：点卡片 = 正常（sage 勾）；卡片上的「异常」打开原因面板。
- 原因用 `api-doctor/01-health.md` 的真实 finding 码；可多选、写备注、改为正常。
- 提交口径「18 正常 · 2 异常 · 8 未检」；提交后松绿成功条 + 查看异常。
- `overall_status`（需观察 / 劝返）是逐幼儿字段，原型暂未做成可选，留待产品决策。

## 05 接送核验

把「可核实」直接做进界面：**扫码 → 核对孩子和接送人 → 确认接走**。

- 扫码态：扫描家长接送码 + 今日待接走列表；也可输入孩子姓名。
- 核验通过：孩子 + 接送人（张桂芳，奶奶）+ 脱敏手机号；底部「确认接走」。
- 已接走：松绿成功条 + 15:42；「下一位」回扫码。
- 未授权：只做 terracotta 警告，不虚构「联系家长 / 临时授权」；联系家长本身无接口。
- 手机号按 `GET /teacher/pickup/records/:record_id` 的脱敏字段取，不靠姓名匹配。

## 06–10a 补充页面

Wave 1 在 01–05 之后补齐成长 / 通知 / 任务三组页面；页面级口径、状态与已知差异见各自 `notes.md`：

- **06 成长记录列表**：日期 + 幼儿叠加筛选，卡片给出有无照片 / 给谁 / 是否发布 / 待确认建议；有待确认建议的整卡带 `state=photo-suggestions` 直接进 07 照片面板，其余进详情首屏；到期按「停写保读」降级，FAB 变暗不跳转；不做已读，卡片不出现「已读」。
- **07 成长记录详情**：正文后紧跟家长评论（首屏可见第一条留言），观察与相关孩子收进评论后的详情卡；固定 dock 为 `写一句 · N` + 编辑，点开底部 sheet 写评论或回复（120 字、计数、空态 CTA 同入口，无语音入口）；正文与评论独立加载，评论 loading/error 不拖垮正文；编辑真实跳 01 并预填（只用于纠错）；G4/H04 后无删除入口、确认或终态；照片预览含 AI 点名结果（已确认 / 待确认 / 未标记），待确认可逐条确认 / 拒绝或一键确认高置信；互动条只给点赞与评论数，不做已读，也没有追加入口；接受 `?id=` 对齐 06 的 8 条记录；覆盖无权限、评论空 / 关闭、到期、正文错误与评论独立错误。
- **08 通知列表**：7 条通知（含 1 条发送失败 207，标「发送失败 / 原定 11月22日 09:00 · 未送出」，不新增筛选 chip）；状态 / 类型筛选、已读统计、未读名单、再次提醒；卡片与详情都写明「仅统计小程序内已读/已确认；班级群转发不计数」；详情 sheet 保留紧凑的回执样本，并给出 `完整详情` / `查看全部回执` 两个出口；覆盖空态、筛选无结果、详情 sheet 与错误态。
- **08a 通知详情**：单条通知的正文、附件与回执；已发布 dock 改为 `分享到班级群` + `查看回执`，`撤回` 移到 dock 上方文字入口；定时可编辑 / 取消，草稿可编辑，已撤回可重发 / 查看回执；发送失败（207）页头写「定时发送失败 / 未送达家长」+ 原因，dock 为 `重试发送` / `编辑` / `删除`，不显示回执；删除只对草稿 / 已撤回开放。撤回、删除、取消定时都有后果确认；撤回确认四条写明群卡片无法收回，已撤回删除再补「转发到群里的卡片不会随删除消失」，分享 sheet 底注写明卡片转发后不可撤回；覆盖分享 sheet、附件 sheet、错误与删除终态。
- **08b 查看回执**：未读 / 待确认 / 已确认 / 已读四类名单与 tab 计数、家长 / 幼儿搜索、搜索空态、动作条内联反馈；未读 / 待确认给「分享到班级群」主按钮 +「站内提醒未读 / 待确认」ghost 按钮，并写明「站内提醒只触达会打开小程序的家长；群里的家长请转发卡片。」；成功只写「已发站内提醒给 N 位…」，不写「已提醒」；已读 tab 写明「已读 21 = 待确认 3 + 已确认 18」；发送失败 207 显示「通知尚未发出，暂无回执」；`need_confirm=false` 时只保留未读 / 已读；覆盖无回执、已撤回回执（隐藏分享）、错误与返回 08a。
- **09 亲子任务列表**：全部 / 进行中 / 待回应 / 待提交 / 已结束五筛选，任务卡带参与进度与待回应数；待回应按提交级、已结束的 304 也算在内，内部已阅不推进完成；303 显示「已完成 · 未提交 2」，304 显示「5 人参与 / 待回应 5」；新建入口跳 10a。
- **10 亲子任务详情**：三个统计（参与 / 待回应 / 已回应，带单位）+ 当前在读未提交名单与提醒入口（未绑定 3 位不计提醒成功）；待回应队列支持多选批量（同一贴纸 + 统一文字，`全选 / 全不选` 只作用于可见样本）、批量部分失败重试、回应下一条与补充回应。内部已阅在打开提交时自动写入，家长不可见、不算已回应、不推进完成，页面没有「已阅」按钮或批量已阅入口。无提交时工具行给撤回，有提交时只给任务级「结束任务」二次确认；结束后已有提交仍可回应。回应面板只做贴纸 + 文字，麦克风是「语音转文字」输入；分享给家长以原生转发为主、保存海报兜底。A 页面不出现公开 / 星星 / 积分 / 草稿。
- **10a 亲子任务创建 / 编辑**：标题 + 学习关系门槛、班级 / 个别幼儿范围与幼儿选择面板（搜索 + 6 条 mock，选中后分享只发给该家长）、提交要求字段（预填示例，映射 `requirements` 数组）、截止后允许补交开关、创建成功摘要与「分享到群 / 保存海报」（个别幼儿摘要 `乐乐 · 1 位家长`、主按钮 `分享给乐乐家长`）；记录型任务固定「贴纸 + 文字」，没有公开 / 星星 / 语音 / 校验态。编辑预填任务 301：`edit` 全部字段可改，`edit-locked` 冻结标题 / 学习关系 / 周期 / 目标 / 频率。`?state=` 十二态。幼儿选择依赖 `GET /teacher/class/students`；补交与结束分别按契约 §9.5 / §9.4 接入，见该页 notes。

已知边界（P2，本批不扩页）：未绑定家长不在回执内，站内提醒也覆盖不到不打开小程序的家长，班级群转发是唯一补充触达且转发后无法撤回；多孩家长的回执只显示单个孩子；回执与通知都没有导出 / 审计；08 列表没有关键词搜索；03 没有自动保存。

记录型任务的产品决策（先做记录型、只覆盖老师端、语音转文字企业主体修正、P1 不采纳、P0 收口项）见 [TASK-RECORD-PRODUCT.md](TASK-RECORD-PRODUCT.md)。

T01b #136 评审夹具已合入 `cfac008`（`scripts/dna-review/` 在 HEAD），本轮是在其基础上做补充评审；不把补充评审的个别误报写成 #136 verdict。

## 怎么审阅

直接双击批次画廊 `index.html`，或分别打开各页。画廊顶部有「旧工作台 vs 学生作品流」对比：旧版来自 2026-10-25 冻结批次，橙色体系；对比的是结构，不是配色。

**01 写成长记录**：拍照 → 写一句 → 选家长 → 补充观察 → 发布 → 再写一条。

**02 工作台**：点作品卡 / 常用按钮 / 筛选 / 底部导航看提示；写记录只点右下 FAB 进入 01。

**03 / 03b 通知发布与模板**：点模板卡 → 改标题/内容 → 预览 → 03a 确认发布 → `分享到班级群` 看分享卡片（多班提示 + 不可撤回）→ `查看通知`（08a）→ `查看回执`（08b）→ 在 08b 点 `站内提醒未读` 看「已发站内提醒」文案；在 03 点「全部模板」进 03b，试使用 / 另存 / 新建 / 编辑 / 删除，并看园所模板顶部的治理说明；再试 `?id=206&state=resend` 重发与 `?id=207` 发送失败。

**04 晨检点名**：全班正常 → 点一张卡 → 点「异常」看原因面板 → 筛选 → 提交 → 再点一次。

**05 接送核验**：扫码 → 核验通过 → 确认接走 → 下一位；也可直接看 `?state=unauthorized`。

**06–10a**：按各页 notes 的 `?state=` 直链逐态看。08 / 08a / 08b 重点看 207 发送失败、08a 已发布「分享到班级群」与撤回文字入口、撤回确认的群卡片说明、回执四类名单与统计口径、08b 的分享 + 站内提醒双动作；09 重点看五个 chip 与「已完成 · 未提交 2 / 5 人参与」的区分；10 重点看三统计 + 当前在读未提交名单、提醒的确认 / 成功 / 部分失败 / 全部未绑定、多选批量与部分失败、回应下一条、补充回应、撤回 / 结束、回应面板的贴纸 + 语音转文字与分享面板；10a 重点看创建门槛、提交要求、班级 / 个别幼儿范围、编辑与冻结、保存成功、分享面板。

状态直链：

| 页面 | 状态 | 直链 |
|---|---|---|
| 01 | 空态 / 可发布 / 已发布 | `index.html` / `?state=ready` / `?state=published` |
| 03 | 空态 / 可预览 / 定时 / 编辑 / 编辑失败 / 重发 / 加载失败 | `index.html` / `?state=ready` / `?state=scheduled` / `?id=204&state=edit` / `?id=207&state=edit` / `?id=206&state=resend` / `?state=load-error` |
| 03a | 预览 / 定时预览 / 确认 / 发布失败 / 已发布 / 已定时 / 分享卡片 | `index.html` / `?state=preview-scheduled` / `?state=confirm` / `?state=publish-error` / `?state=published` / `?state=published-scheduled` / `?state=share-card` |
| 03b | 园所模板 / 我的模板 / 新建 / 编辑 / 删除确认 | `index.html` / `?state=mine` / `?state=create` / `?state=edit&id=m1` / `?state=delete&id=m1` |
| 04 | 默认 / 全班正常 / 异常 / 已提交 | `index.html` / `?state=normal` / `?state=exceptions` / `?state=submitted` |
| 05 | 扫码 / 核验通过 / 已接走 / 未授权 | `index.html` / `?state=verified` / `?state=confirmed` / `?state=unauthorized` |
| 06 | 默认 / 空 / 日期筛选 / 幼儿筛选 / 无结果 / 到期 | `index.html` / `?state=empty` / `?state=filter-date` / `?state=filter-child` / `?state=noresult` / `?state=expired` |
| 07 | 默认 / 评论空 / 评论不可见 / 到期 / 错误 / 照片预览 / 待确认建议 / 班级照片（一键全班） | `index.html` / `?state=comments-empty` / `?state=comments-blocked`（`no-permission` 同义）/ `?state=expired` / `?state=error` / `?state=photo` / `?state=photo-suggestions` / `?state=photo-class`；任意记录用 `?id=101`…`108` |
| 08 | 默认 / 空 / 筛选无结果 / 详情 / 未读名单 / 已提醒 / 错误 | `index.html` / `?state=empty` / `?state=filter-empty` / `?state=detail-sheet` / `?state=read-status-sheet` / `?state=remind-success` / `?state=error` |
| 08a | 已发布 / 分享卡片 / 发送失败 / 草稿 / 定时 / 已撤回 / 撤回确认 / 附件 / 删除确认 / 取消定时确认 / 错误 | `?id=202` / `?id=202&state=share` / `?id=207` / `?id=204` / `?id=205` / `?id=206` / `?id=202&state=revoke-confirm` / `?id=202&state=attachment` / `?id=204&state=delete-confirm` / `?id=205&state=cancel-confirm` / `?state=error` |
| 08b | 未读 / 待确认 / 已确认 / 已读 / 搜索空 / 无需确认 / 无回执 / 发送失败无回执 / 错误 | `?id=202` / `?id=202&tab=unconfirmed` / `?id=202&tab=confirmed` / `?id=202&tab=read` / `?id=202&q=zzz` / `?id=201` / `?id=204` / `?id=207` / `?state=error` |
| 09 | 默认 / 进行中 / 待回应 / 待提交 / 已结束 / 空 | `index.html` / `?state=active` / `?state=pending` / `?state=todo` / `?state=ended` / `?state=empty` |
| 10 | 待回应 / 未提交名单 / 提醒确认 / 发送中 / 成功 / 部分失败 / 全部未绑定 / 多选 / 全选 / 批量贴纸 / 批量部分失败 / 已提交 / 回应面板 / 转写 / 已关闭 / 下一条 / 补充 / 补充已发送 / 样本耗尽 / 无提交 / 撤回确认 / 已撤回 / 分享面板 / 结束确认 / 已结束 | `index.html` / `?state=missing` / `?state=remind-confirm` / `?state=remind-sending` / `?state=remind-success` / `?state=remind-partial` / `?state=remind-unbound` / `?state=select` / `?state=select` / `?state=batch-sticker` / `?state=batch-partial` / `?state=submitted` / `?state=submitted&sheet=1` / `?state=voice-text` / `?state=closed` / `?state=closed-next` / `?state=supplement` / `?state=supplement-sent` / `?state=sample-empty` / `?state=no-submissions` / `?state=withdraw-confirm` / `?state=withdrawn` / `?state=share-card` / `?state=end-confirm` / `?state=ended` |
| 10a | 默认 / 已填 / 允许补交 / 选择幼儿 / 编辑 / 编辑冻结 / 保存成功 / 已创建 / 个别幼儿已创建 / 分享面板 / 个别幼儿分享 / 错误 | `index.html` / `?state=filled` / `?state=late` / `?state=picker` / `?state=edit` / `?state=edit-locked` / `?state=updated` / `?state=created` / `?state=created-individual` / `?state=share-card` / `?state=share-card-individual` / `?state=error` |

## 文件

- `_shared/teacher-dna.css` — 老师端共享 token 与组件（电话壳、按钮、胶囊、页头、dock、toast、照片占位、空 / 错误 / 骨架块、`mp-app--light`）
- `_shared/teacher-dna.js` — 共享原型行为：`TeacherDNA.toast(message)`、`TeacherDNA.bindToasts(root)`
- `_shared/notice-mock.js` — 03 / 03b / 08 / 08a / 08b 共用的通知、模板、详情与回执名单 mock；同一组 id 与去重口径（207 = 发送失败，`status=4 / send_error`）
- `_shared/teacher-fixtures.js` — 老师端共享演示夹具（`window.TeacherFixtures`）：演示时钟、小一班与 28 位主家长账号、首页 3 条待办、通知回执口径、TASK_301 统计；01 / 02 / 08 / 08a / 08b / 09 / 10 / 10a 共用
- `_shared/teacher-fixture-check.mjs` — 共享夹具自检：逐页核对演示时钟标记、首页待办与待确认数字、通知回执与 TASK_301 统计（`node _shared/teacher-fixture-check.mjs`）
- `_shared/notice-cover.svg` — 分享卡片本地封面（纸 / 叶 / 铃，无外链）
- `_shared/shell-check.mjs` — 共享骨架自检：各页 390×844 渲染、页头 / dock / toast / 照片占位、空 / 错误 / 骨架块、减少动效（`node _shared/shell-check.mjs`，`--shots <dir>` 出图）
- `_shared/task-cover-autumn.svg` — 10 / 10a 分享卡共用的本地预置插画封面（秋天落叶 + 亲子阅读，无外链）
- `_shared/fonts.css` + `_shared/fonts/` — 自托管 Instrument Serif + Noto Serif SC 子集（从 2026-11-13 批次复制，避免 Google Fonts 阻塞）
- `_shared/old-workbench-2026-10-25-390.png` — 旧工作台对比截图（来自 2026-10-25 冻结批次，按 390 宽重出）
- `teacher/01-growth-create/` — 写成长记录
- `teacher/02-home-feed/` — 主稿 · 右下 FAB + 提亮画布
- `teacher/03-notice-create/` — 通知发布
- `teacher/03a-notice-preview/` — 通知预览 / 发布确认
- `teacher/03b-notice-templates/` — 通知模板（园所 / 我的）
- `teacher/04-checkin/` — 晨检点名
- `teacher/05-pickup/` — 接送核验
- `teacher/06-growth-index/` — 成长记录列表
- `teacher/07-growth-detail/` — 成长记录详情
- `teacher/08-notice-index/` — 通知列表
- `teacher/08a-notice-detail/` — 通知详情
- `teacher/08b-notice-receipts/` — 查看回执
- `teacher/09-tasks-index/` — 亲子任务列表
- `teacher/10-tasks-detail/` — 亲子任务详情
- `teacher/10a-tasks-create/` — 亲子任务创建
- `TASK-RECORD-PRODUCT.md` — 记录型任务产品决策与 P0 收口项
- 批次画廊：`index.html`

## 共享页面骨架（T01a）

后续页面只写页面本身，下面这些不再复制：

| 骨架 | 用法 |
|---|---|
| 页头 | `.page-head` + `.head-copy` + `.page-title` / `.head-sub`；返回键用 `.icon-btn.back` |
| dock | `.dock`（骨白）/ `.dock--light`（提亮画布）；`.dock-meta` + 主按钮；双按钮行用 `.dock-actions` |
| toast | 页面引入 `_shared/teacher-dna.js`，调用 `TeacherDNA.toast("…")`；`[data-toast]` 用 `TeacherDNA.bindToasts()` |
| 照片占位 | `.photo-img` + `.photo-sample`（「示例照片」标签）；色只用 `--sage` / `--gold` / `--clay` 三个变体 |
| 空 / 错误 / 骨架 | `.state-block`（空）、`.state-block--error`、`.state-block--skeleton` + `.skeleton-line`；块内 `.state-mark` / `.state-title` / `.state-copy` |

sheet 仍页内实现；出现 2+ 页再晋升。

## 已验证

- **T01a 共享骨架**：`_shared/shell-check.mjs` **942** 项通过，0 console error；覆盖 01、02 主稿、03、03a、03b、04、05、06、07、08、08a、08b、09、10、10a 的 390×844 渲染与共享骨架；共享 toast、页头、dock、照片占位、空 / 错误 / 骨架块与减少动效均已覆盖。
- **01–05**：01 **270** 项 DOM 级交互检查（2026-11-23 扩写编辑态，收掉已读与追加）；02 三个变体各 14 项；03 **293** 项；03a **231** 项；04 113 项；05 99 项；全部通过，0 console error。01–05 五页均按 390×844、`--dsf 1` 截图并逐张检查；无横向溢出；画布 `rgb(244, 240, 231)`。
- **06–10a**：页面级 check 全部通过，0 console error / 0 exception——06 **202**（FAB-only / 待确认整卡进 07 / 到期）、07 **835**（评论区前移 / 固定写一句 sheet / 语音转文字 / 照片预览 / 建议处理 / 大合影一键全班 / 编辑 / 删除）、08 **343**、08a **541**、08b **493**、09 **130**（A1 记录型六态）、10 **798**（A2a **227** + A2b **528** + A0 **43**；记录型详情上下半段；旧 #142 harness 已由 A7 替换为这三段 A wave 门禁）、10a **541**（A3 创建 / 编辑十二态）。各页截图均为 390×844、`--dsf 1`，已逐张检查无横向溢出、画布 `rgb(244, 240, 231)`。画廊门禁：09 六个状态、10 二十五张卡片（22 个 `?state=` 状态 + 默认视图）、10a 十二个状态全部落到正确 `data-state` 与对应面板，且每页从画廊进入后能返回画廊。
- **2026-11-22 通知闭环批**：03 新增重发态（`?id=206&state=resend`）与 `preview-resend.png`；03a 新增提交中、发布失败 / 重试与 `preview-publish-error.png`，成功文案改为「已发布到家长端」且「查看通知」落到 08a；新增 08a（9 张截图 / 394 项）与 08b（9 张截图 / 405 项），并把 08 详情 sheet 接入 `完整详情` / `查看全部回执`（08 增至 334 项）。5 页 check 均 0 console error / 0 exception、0 横向溢出，截图均为 390×844、`--dsf 1`。
- **2026-11-22 通知触达批**：03a 成功态新增「分享到班级群」与分享卡片（`preview-share.png`，216 项）；08 新增 207 发送失败卡与统计口径（343 项）；08a 已发布 dock 改为分享主按钮 + 撤回文字入口，新增 207 失败态与 `preview-share.png` / `preview-failed.png` / `preview-failed-delete.png`（528 项，12 张截图）；08b 新增已读 tab 拆分与 207 无回执（441 项，10 张截图）；新增 03b 通知模板（251 项，8 张截图）与 `_shared/notice-cover.svg`；03 增至 293 项（含 207 编辑态）。七页 check 均 0 console error / 0 exception、0 横向溢出，截图均为 390×844、`--dsf 1`；`shell-check` 随之增至 942 项，画廊 `gallery-check.mjs` 通过。
- **2026-11-22 渠道一致性批**：03a / 08a / 08b 分享 sheet 补「卡片转发到群后无法撤回；撤回通知不会收回群里的卡片。」与多班提示（03a 两班可见、单班隐藏），三页 sheet 修正为贴底；随后改为**固定底部动作区 + 卡片区滚动**、两个按钮并排，390×844 首屏不滚动即可完整看到卡片、两条提示、两个按钮与底注，并在三页 check 中加 `getBoundingClientRect().bottom <= innerHeight` 可见性断言与「内容区无内部滚动」断言；08a 撤回确认补第 4 条群卡片后果，已撤回删除补「转发到群里的卡片不会随删除消失」；08b 动作条改为「分享到班级群」主按钮 +「站内提醒未读 / 待确认」ghost，补渠道解释与「已发站内提醒给 N 位…」文案，已撤回 206 隐藏分享；03b 补园所模板治理说明「由园所统一维护，老师只读；可另存为我的模板。」。03a **231**、08a **541**、08b **493**、03b **254** 项全部通过，0 console error / 0 exception、0 横向溢出；截图均为 390×844、`--dsf 1`（08b 新增 `preview-share.png`，共 11 张）；`shell-check` **942**、画廊 `gallery-check.mjs` 通过。
- **2026-11-23 成长记录补批**：07 照片建议可逐条确认 / 拒绝 / 全部确认高置信（`preview-photo-suggestions.png` / `preview-photo-suggestions-done.png`）、全班大合影「一键全班（28 人）」与最终名单（`preview-photo-class.png` / `preview-photo-class-done.png`）、删除二次确认与终态（`preview-delete-confirm.png` / `preview-delete-done.png`）、编辑真实跳转 01（仅用于纠错）；06 待确认整卡深链（`preview-list-lower.png` 重拍）。01 **270**、06 **202**、07 **835** 项通过，0 console error / 0 exception、0 横向溢出；截图均为 390×844、`--dsf 1`；`shell-check` **942**、画廊 `gallery-check.mjs` 通过。
- **2026-11-23 收掉已读与追加**：产品决策——成长记录不做已读、不做追加；一条记录 = 一个瞬间，想补内容就新增一条，编辑只用于纠错。01 删除 `?state=append` 追加态与 `preview-append.png`，成功条只写「已发布 / 给谁」；02 作品卡删除「已读 N」；06 卡片删除「已读 N」、`preview-list-lower.png` 重拍；07 互动条删除已读、dock 改为 写一句 / 编辑 / 删除、删除追加入口。三页 check 断言页面不再出现「已读」「追加」、01 append 深链回落到正常态、07 dock 无追加入口。01 **270**、06 **202**、07 **835** 项通过，0 console error / 0 exception；`shell-check` **942**、画廊 `gallery-check.mjs` 通过；截图均为 390×844、`--dsf 1`。
- **2026-11-21 成长记录反馈批**：01 新增 `preview-voice.png`、`preview-scope-sheet.png`；07 新增 `preview-photo.png`、`preview-photo-suggestions.png`、`preview-photo-class.png`，随后按评论入口反馈新增 `preview-comment-sheet.png` 并重拍 `preview-comments.png`（去掉内嵌输入框），再补 `preview-comment-voice.png`，07 check 736 项通过。三页 check 均 0 console error / 0 exception、0 横向溢出；02 改用 `mp-app--light`，骨白对比稿 02a / 02b 已删；`_shared/shell-check.mjs` 当时 451 项通过（通知闭环批后为 735）。
- **T04 共享夹具（#233）**：新增 `_shared/teacher-fixtures.js` 与 `_shared/teacher-fixture-check.mjs`（**109** 项通过）；01 / 02 / 08 / 08a / 08b / 09 / 10 / 10a 八页均读到同一演示时钟（`.mp-app[data-demo-date="2026-11-20"]`、星期五），02 显示「今天 · 11 月 20 日 周五」「3 件待处理」「2 条通知 · 5 位待确认家长」；夹具锁 3 条待办（101 / 201 / null）、201 未读 28、202 未读 7 / 待确认 3、203 未读 2 / 待确认 2、28 位主家长账号；TASK_301 = 28 人 / 参与 18（在读 17 + 转班 1）/ 未提交 8 + 未绑定 3 / 待回应 10 / 已回应 15，10 页渲染 17/28、「另 1 位已转班」、未提交 11；`check-contract-index` **397**、`record-fixture-check` **43**、`shell-check` **942** 均通过；页面检查 01 **270**、02 **103**、08a **491**、08b **513**、09 **130**、10 门禁 6/6 子检查、10a **535** 通过（08 仍按 6 条通知前的 7 条 / 207 断言，待 T11a 收口）。
- **T15 最终验收（#247 / spec #229）**：`_shared/inventory-check.mjs` 通过（8 v1 + 7 baseline，baseline 源码 hash 7/7 未变）；8 个 v1 页检查全绿——01 **270**、02 **188**、08 **393**、08a **491**、08b **602**、09 **136**、10 门禁 7/7（A0 **43** / A2a **231** / A2b **527** / 统计 **84** / 撤回 **64** / 邀请 **137** / T12 **88**）、10a **547**；新增 `_shared/shots-manifest.json`（8 页 / 90 张截图 / 演示时钟 2026-11-20）与 `_shared/gallery-verify.mjs`（manifest 新鲜 + 截图 390×844 + 画廊引用 + 禁用词 + README 口径，**21/21** 通过）。10 全选按钮的「全选 ↔ 全不选」文案改为随 `syncRowSelection()` 每次刷新（此前只在整页 render 时更新，点击后仍写「全选」），`preview-select-all.png` 重出，A2b 补「select-all label flips」断言。
- **2026-11-27 P0/P1 修复后验收**：老师端 09→10/10a 任务身份（302/303/304 各自标题/周期/统计，编辑带 id）、02 驳回理由必填、01 按 from 返回并在发布后带 `growth_done=1` 销待办、08 创建进 03 / 207 失败详情、08a 定时态先取消再删、08b from=02 返工作台；家长端 06/08/15 列表→详情身份、7 个详情返回键、10 撤回即时「已取消」、16 照片查看器、12 tableware 记录。老师 8 v1 + 7 baseline（baseline hash 7/7）、**5859** 条断言 0 失败、10 门禁 7/7（A0 **43** / A2a **231** / A2b **576** / 统计 **84** / 撤回 **64** / 邀请 **137** / T12 **88**）、manifest 8 页 / **94** 张、`gallery-verify` **21/21**；家长 29/29（**352**）、gallery **67**、font 29/29、audit 0 error / 25 warning、a6 **131**、a8 **83**、manifest 29 页 / 72 张。两树均未 commit / push。
- **画廊**：`index.html` 的全页检查通过，未出现的页面（如 19）不编造条目。
- **01–05 #136 baseline 复跑**：`node scripts/dna-review/baseline.mjs` 通过，交互 23/23（01）、11/11（02）、10/10（03）、16/16（04）、16/16（05），0 console error / 0 blocking；#136 评审夹具已合入 `cfac008`（`scripts/dna-review/` 在 HEAD）。
- 03/04/05 由 worker 实现、fresh reviewer 独立复核：03 PASS 90、04 PASS 92、05 PASS 90；P2 收口 PASS 94。
- P2 已修：03 chip 命中区补到 44px；04 notes 补逐幼儿 PUT fan-out；05 notes 改走 `records/:record_id`；05 四态统一「张桂芳（奶奶）」。
- 检测器剩余提示来自旧 DESIGN.md（橙色体系）与 DNA v1 的差异，以及照片满铺图/衬线字体等既定选择，不是这些页面的问题。

## 刻意不做

- 真实照片与上传、真实 AI 点名、真实发布 / 跳转：示例数据 + 自绘 toast；AI 相似度是静态 mock，确认 / 拒绝只在 07 的本次页面会话内生效，刷新即还原，不调真实点名接口。
- 02 的「今天 / 本周」只切换选中态，不改 feed；作品流是 mock。
- 03 / 03b 模板是示例（生产走 `/teacher/notices/templates`）；草稿 / 定时 / 需确认 / 发送失败只在前端模拟，不落库；重发不复制附件；真实附件上传不做；班级群分享只生成 DOM 卡片，不调原生分享 / 相册，转发无回执。
- 207 的 `status=4 / send_failed`、`send_error` 与重试是契约缺口；模板的 `scope / owner_type` 与增删改接口同样是缺口，接生产前需补。
- 01 语音转文字已按 G4/H04 移出，不再用定时器模拟；家长面板在历史原型中使用 28 条 mock 名册，生产按真实班级接口。
- 04 不做 `overall_status` 选择、体温 / 隔离 / 跳过 / 照片 / 人脸；提交为逐幼儿 `PUT /doctor/health/check/:id`，无班级级接口。
- 05 不做真实相机 / 扫码；确认接走目前是前端确认（scan 已落库，产品待定）；未授权不显示接送人（错误响应无该字段）；联系家长无接口。
- 加载骨架、全局网络失败重试、全部生产页面、token 迁移、design-sync 门禁：留给后续批次。

## 下一步

1. 用户按上面步骤把 01–10a（含 03a / 03b / 08a / 08b）点一遍，确认「快」「作品流」「状态一眼可判」「可核实」是否成立。
2. 成立则进入 `tokens.json` 迁移：老师端画布 `#F4F0E7`、状态色收敛、组件 token。
3. 再按页面逐批实现生产代码；01/02 优先，03/04/05 按模块排期。
4. 不成立则先改对应页，再决定是否继续。
