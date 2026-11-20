# 老师端 DNA 验证 · 五页

- 日期：2026-11-19
- 规则：DNA v1（`docs/design-dna/2026-11-11-kinderly/DESIGN.md`，2026-11-12 冻结）+ 老师端方向「顺手优先」（2026-11-19 确认）+ Seesaw 的作品流结构（只借结构，不借皮肤）
- 变更单：`docs/design-changes/2026-11-19-teacher-dna-validation.md`
- 页面：
  - `teacher/01-growth-create/`
  - `teacher/02-home-feed/`（主稿，右下 FAB + 提亮画布）、`teacher/02a-home-feed-center/`（对比稿，居中记录）、`teacher/02b-home-feed-bone/`（对比稿，骨白画布）
  - `teacher/03-notice-create/`
  - `teacher/04-checkin/`
  - `teacher/05-pickup/`
- 状态：**prototype，待用户评审**

## 01 写成长记录

现在的 `teacher/src/pages/growth/create.vue` 是「日期 → 全班/个别 → 餐点评分 → 午睡 → 情绪 → 表现标签 → 照片 → 文字 → 徽章 → 发布」。必填只有文字和个别记录选人，但老师要滚过四张卡才到文字框。2026-11-19 用户确认：老师最容易放弃的动作是**记录太慢**。

这一页只验证一件事：**把「拍照 → 一句话 → 发布」变成默认路径。**

- 首屏是相机入口，不是日期和评分。
- 餐点 / 午睡 / 情绪 / 标签收进「补充观察」，默认收起。
- 「全班 / 个别」不再是前置模式，而是「照片里有谁」的结果。
- 发布后给可核实反馈：`已读 0/28`，不跳走。
- 家族感只保留四个信号：暖纸底、松墨、发丝线、衬线页标题。

## 02 工作台 · 学生作品流

借 Seesaw 的**结构**，不借它的**皮肤**：

- 首页主角是班级作品，不是 8 个等权功能入口。
- 今日条只保留三个数字：在园 / 请假 / 待处理。
- 作品卡 = 孩子 + 照片或一句话 + 已读回执。
- 「记录」按钮定为**右下 FAB**（2026-11-19 用户选择；4 个 tab，FAB 浮在导航上方）；居中抬起保留为对比稿。点击都进入 01。
- 色系仍是纸白 / 松墨 / 鼠尾草；赤陶和万寿菊只做信号。

### 02-画布 · 骨白 vs 提亮

- 已选：**提亮 `#F4F0E7`** 作为主稿（2026-11-19 用户选择；只改 `.mp-app` 背景，其他颜色不动）。
- 骨白 `#ECE6D7`：保留为对比稿；暖纸感强，像一本工作手册；白卡与底色的层次更明显。
- 提亮 `#F4F0E7`：更清爽，强光下更清楚；暖纸感略减，白卡更接近底色。
- 两版都保留松墨、鼠尾草、赤陶 / 万寿菊；这一步只影响气质，不影响状态色。

## 03 通知发布

把「填一张长表单」改成**选一张模板卡 → 改一句 → 发布**：

- 4 张模板卡（带水壶 / 运动会 / 家长会 / 自定义），点一下就填好标题、内容、分类。
- 标题 + 内容齐了才可发布；底部 dock 显示「发布给 28 位家长」。
- 发布后松绿成功条 + `已读 0/28`，可「查看通知」或「再发一条」。
- 分类用契约里真实存在的 5 个码（作业 / 带物 / 活动 / 健康 / 其他），不是临时发明的标签。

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

## 怎么审阅

直接双击批次画廊 `index.html`，或分别打开五页。画廊顶部有「旧工作台 vs 学生作品流」对比：旧版来自 2026-10-25 冻结批次，橙色体系；对比的是结构，不是配色。

**01 写成长记录**：拍照 → 点提示词 → 补充观察 → 改为全班 / 个人 → 发布 → 再写一条。

**02 工作台**：点作品卡 / 常用按钮 / 筛选 / 底部导航看提示；主稿点右下 FAB 进入 01；对比稿在画廊里。

**03 通知发布**：点模板卡 → 改标题/内容 → 发布 → 查看已读 → 再发一条。

**04 晨检点名**：全班正常 → 点一张卡 → 点「异常」看原因面板 → 筛选 → 提交 → 再点一次。

**05 接送核验**：扫码 → 核验通过 → 确认接走 → 下一位；也可直接看 `?state=unauthorized`。

状态直链：

| 页面 | 状态 | 直链 |
|---|---|---|
| 01 | 空态 / 可发布 / 已发布 | `index.html` / `?state=ready` / `?state=published` |
| 03 | 空态 / 可发布 / 已发布 | `index.html` / `?state=ready` / `?state=published` |
| 04 | 默认 / 全班正常 / 异常 / 已提交 | `index.html` / `?state=normal` / `?state=exceptions` / `?state=submitted` |
| 05 | 扫码 / 核验通过 / 已接走 / 未授权 | `index.html` / `?state=verified` / `?state=confirmed` / `?state=unauthorized` |

## 文件

- `_shared/teacher-dna.css` — 老师端共享 token 与组件（电话壳、按钮、胶囊、页头、dock、toast、照片占位、空 / 错误 / 骨架块、`mp-app--light`）
- `_shared/teacher-dna.js` — 共享原型行为：`TeacherDNA.toast(message)`、`TeacherDNA.bindToasts(root)`
- `_shared/shell-check.mjs` — 共享骨架自检：五页 390×844 渲染、页头 / dock / toast / 照片占位、空 / 错误 / 骨架块、减少动效（`node _shared/shell-check.mjs`，`--shots <dir>` 出图）
- `_shared/fonts.css` + `_shared/fonts/` — 自托管 Instrument Serif + Noto Serif SC 子集（从 2026-11-13 批次复制，避免 Google Fonts 阻塞）
- `_shared/old-workbench-2026-10-25-390.png` — 旧工作台对比截图（来自 2026-10-25 冻结批次，按 390 宽重出）
- `teacher/01-growth-create/` — 写成长记录
- `teacher/02-home-feed/` — 主稿 · 右下 FAB + 提亮画布
- `teacher/02a-home-feed-center/` — 对比稿 · 居中记录
- `teacher/02b-home-feed-bone/` — 对比稿 · 骨白画布
- `teacher/03-notice-create/` — 通知发布
- `teacher/04-checkin/` — 晨检点名
- `teacher/05-pickup/` — 接送核验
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

- **T01a 共享骨架**：`_shared/shell-check.mjs` 451 项通过，0 console error；01、02 主稿、03、04、05 在 390×844 下无横向溢出；共享 toast、页头、dock、照片占位、空 / 错误 / 骨架块与减少动效均已覆盖。
- **01**：31 项 DOM 级交互检查；**02 三个变体**：各 14 项；**03**：97 项；**04**：113 项；**05**：99 项；全部通过，0 console error。
- 五页均按 390×844、`--dsf 1` 截图并逐张检查；无横向溢出；画布 `rgb(244, 240, 231)`。
- 03/04/05 由 worker 实现、fresh reviewer 独立复核：03 PASS 90、04 PASS 92、05 PASS 90；P2 收口 PASS 94。
- P2 已修：03 chip 命中区补到 44px；04 notes 补逐幼儿 PUT fan-out；05 notes 改走 `records/:record_id`；05 四态统一「张桂芳（奶奶）」。
- 检测器剩余提示来自旧 DESIGN.md（橙色体系）与 DNA v1 的差异，以及照片满铺图/衬线字体等既定选择，不是这些页面的问题。

## 刻意不做

- 真实照片与上传、真实 AI 点名、真实发布 / 跳转：示例数据 + 自绘 toast。
- 02 的「今天 / 本周」只切换选中态，不改 feed；作品流是 mock。
- 03 模板是示例（生产走 `/teacher/notices/templates`）；不做草稿 / 定时 / 需确认 / 真实附件上传；已读 0/28 是示例。
- 04 不做 `overall_status` 选择、体温 / 隔离 / 跳过 / 照片 / 人脸；提交为逐幼儿 `PUT /doctor/health/check/:id`，无班级级接口。
- 05 不做真实相机 / 扫码；确认接走目前是前端确认（scan 已落库，产品待定）；未授权不显示接送人（错误响应无该字段）；联系家长无接口。
- 加载态、错误态、网络失败、全部 23 页、token 迁移、design-sync 门禁：留给后续批次。

## 下一步

1. 用户按上面步骤把五页点一遍，确认「快」「作品流」「状态一眼可判」「可核实」是否成立。
2. 成立则进入 `tokens.json` 迁移：老师端画布 `#F4F0E7`、状态色收敛、组件 token。
3. 再按页面逐批实现生产代码；01/02 优先，03/04/05 按模块排期。
4. 不成立则先改对应页，再决定是否继续。
