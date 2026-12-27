# 家长端 · 01 首页

> 设计：`docs/design-previews/2026-11-13-parent-dna-opendesign/parent-chosen/01-home`
> 契约：`backend/api/api-common.md`（手机号绑定）、`backend/api/api-parent/01-home.md`（另有任务/通知跨契约）
> 状态：P1 试点页；设计基线 `design-v1.0.2` / `eadbf0bd` + G-01 手机号状态（2026-12-01 局部补充）

## 1. 页面定位

家长打开小程序的第一屏，也是底部 tab 第 1 个。用户目标是在 3 秒内回答三件事：孩子在园是否正常、今晚有没有要做的任务、有没有待我确认的通知。页面不是信息流首页，不承担搜索、轮播、排行或运营位。

手机号未绑定（家长角色但账号尚未并入预创建账号）时，首屏替换为手机号绑定卡；授权成功后已有孩子回首页，零孩子展示「去绑孩子」卡并进 03 绑孩子。从 03 返回时若仍零孩子，继续展示去绑孩子卡，不得重新要求手机号授权。

演示时钟固定为 **2026-11-12（周四）**；页面上的「今天 / 昨天 / 截止」都相对这一时钟，不是真实系统日期。

## 2. 入口与出口

| 类型 | 来源 / 目标 | 参数 | 说明 |
|---|---|---|---|
| 入口 | 小程序启动 / 底部 tab「首页」 | — | tab 1 |
| 入口 | `07-notice-detail` 返回 | `from=01` | 返回首页 |
| 入口 | `10-leave-detail` 返回 | `from=01` | 返回首页 |
| 入口 | `12-growth-detail` 返回 | `from=01` | 返回首页 |
| 入口 | `26-calendar` 返回 | `from=26` → 26，非 01 | 日历回日历 |
| 入口 | `32-unavailable`「返回首页」 | — | hidden 兜底回首页 |
| 出口 | 手机号授权 | `wx_phone_code` | `POST /common/user/bind-parent-phone` → 已有孩子回 01，零孩子进 03 |
| 出口 | 绑定失败 | — | 信息不匹配时在卡内提示联系老师。原身份失效或绑定归属校验失败（40100）时重新登录 |
| 出口 | 快捷「请假」 | — | → `08-leave-index` |
| 出口 | 快捷「亲子任务」 | `fixture=record` | → `21-tasks` |
| 出口 | 快捷「班级日历」 | — | → `26-calendar` |
| 出口 | 快捷「通知」 | — | → `06-notice-index` |
| 出口 | 今晚任务 CTA | `fixture=record&task=collect-leaves&state=pending|waiting` | → `22-tasks-detail` |
| 出口 | 最新动态「通知」卡 | `from=01` | → `07-notice-detail` |
| 出口 | 最新动态「成长记录」卡 | `record=tableware&from=01` | → `12-growth-detail` |
| 出口 | 「全部」 | — | → `06-notice-index` |
| 出口 | 底部 tab | — | → `11-growth` / `17-pickup` / `31-profile` |

> 快捷入口在 HTML 中是 `href="#"`，由 `_shared/nav.js` 的 `pageRoutes['01-home']` 接管点击；证据 JSON 记录的是 JS 执行前的 `href`，不能按 `#` 判定为死控件。

## 3. 布局

单列纵向，390×844，无横向滚动：

1. 状态栏：`10:20` + 信号/Wi-Fi/电池。
2. 页头：眉题日期（`11 月 12 日 · 周四 · 晴`）、H1「早上好，妈妈」、右侧圆形头像「乐」。
3. 孩子卡：头像/姓名/班级/年龄 + 今日在园一句话。
4. 快捷入口：4 个等分圆形图标 + 文字；「通知」右上角橙色数字角标。
5. 今晚一件事：松绿实底卡，眉题 + 任务标题 + 说明 + 状态/截止 + CTA。
6. 最新动态：标题 + 「全部」；通知、成长记录两条，发丝线分隔，无卡片外框。
7. 底部悬浮胶囊导航：首页/成长/接送/我的，首页激活。

**手机号未绑定态**（`?state=phone-required`）：页头 H1 改为「你好，家长」；孩子卡/快捷入口/今晚任务/最新动态整体替换为一张绑定卡：
图标 + 标题「绑定手机号以查看孩子信息」+ 说明「园所已为你创建家长账号。授权微信手机号后，系统会自动匹配孩子的在园信息。」+ 隐私说明 + 主按钮「微信手机号一键授权」+ 帮助文案。失败时（`?state=phone-error`）在按钮下方显示错误行。底部 tab 保留，首页仍激活。

**待绑孩子态**（`?state=child-required`）：同一张卡，标题改为「绑定孩子以查看在园信息」，说明「手机号已验证。请用班级老师提供的学号绑定孩子…」，主按钮「去绑定孩子」，隐藏手机号隐私说明，帮助改为学号说明。

不出现：搜索框、Banner 轮播、营销文案、排行榜、积分入口。

## 4. 字段

### 4.1 展示字段

| 区域 | 字段 | 设计示例 | 契约来源 | 状态 |
|---|---|---|---|---|
| 页头 | 日期 | `11 月 12 日 · 周四` | `GET /parent/home/overview` → `date` / `weekday` | 已有 |
| 页头 | 天气 | `晴` | 无契约字段 | `[GAP]` 需产品确认是否接天气；不接则删「晴」 |
| 页头 | 问候语 | `早上好，妈妈` | 无直接字段；`students[].relation_label` 可取「妈妈」 | `[TBC]` 问候时段规则 + 关系称谓来源 |
| 孩子卡 | 姓名 | `乐乐` | `current_student.name` | 已有 |
| 孩子卡 | 班级 | `小一班` | `current_student.class_name` | 已有 |
| 孩子卡 | 年龄 | `5 岁 2 个月` | 无契约字段 | `[GAP]` 契约无生日/年龄 |
| 孩子卡 | 今日在园 | `已入园，07:52 到园。` | `today_summary.attendance_label` / `arrive_time` | 已有 |
| 快捷入口 | 4 个标签 | `请假 / 亲子任务 / 班级日历 / 通知` | 静态导航，无接口 | 已有（设计固定） |
| 快捷入口 | 通知角标 | `1` + 读屏「1 条待我确认」 | `today_summary.pending_confirm_count` | 已有 |
| 今晚任务 | 标题 | `收集十片叶子` | `today_summary.today_task.title`（`GET /parent/home/overview`） | 已有 |
| 今晚任务 | 说明 | `和乐乐一起收集十片不同的叶子…` | `today_task.description` | 已有 |
| 今晚任务 | 状态/截止 | `待提交 · 截止 11 月 23 日` | `today_task.{submitted_current_period,responded,end_date}` | 已有 |
| 今晚任务 | CTA | `去提交` / `看看详情` | `today_task.submitted_current_period` 派生 | 已有 |
| 动态 | 通知标题/摘要 | `秋季亲子运动会安排` / 本周六… | `GET /parent/home/feeds` → `notice.title` / `content_preview` | 已有 |
| 动态 | 通知作者 | `李老师` | `feeds[].notice.creator.nickname` | 已有 |
| 动态 | 通知时间 | `今天 08:30` | `feeds[].created_at` | 已有 |
| 动态 | 成长标题/摘要 | `乐乐主动帮小朋友分餐具` / 午餐时… | `feeds[].growth.content` | 已有 |
| 动态 | 成长作者 | `王老师` | `feeds[].growth.creator.nickname` | 已有 |
| 动态 | 成长时间 | `昨天 12:10` | `feeds[].growth.created_at` | 已有 |
| 手机号卡 | 标题/说明/隐私 | 绑定手机号以查看孩子信息… | 静态 | 设计 |
| 手机号卡 | 授权按钮 | `微信手机号一键授权` | `wx.getPhoneNumber` → `wx_phone_code` | 已有 |
| 手机号卡 | 错误行 | `未找到匹配的家长信息…` | `bind-parent-phone` 40030/40031 message | 已有 |
| 待绑孩子卡 | 标题/说明/按钮 | `绑定孩子以查看在园信息` / `去绑定孩子` | 客户端状态 | 设计 |
| tab | 4 个标签 | `首页 / 成长 / 接送 / 我的` | 静态 | 已有 |

### 4.2 控件

| 控件 | 类型 | 可操作 | 说明 |
|---|---|---|---|
| 快捷入口 4 项 | `<a>` | 是 | `nav.js` 接管；保留 `demo_state` |
| 今晚任务 CTA | `<a>` | 是 | `DemoState.href` 合并跨页状态 |
| 通知卡 / 成长卡 | `<a>` | 是 | 带 `from` / `record` |
| 「全部」 | `<a>` | 是 | `nav.js` → 06 |
| 底部 tab 4 项 | `<a>` | 是 | `nav.js` → 11/17/31；首页当前项 |
| 手机号授权按钮 | `<button open-type="getPhoneNumber">` | 是 | `wx.getPhoneNumber` 返回 `wx_phone_code`；绑定中禁用并显示「正在打开微信授权…」 |
| 「去绑定孩子」 | `<button>` | 是 | 零孩子态 → `03-bind` |
| 头像/孩子卡 | 非交互 | 否 | 无切换孩子入口；切换在 31 |

> `tonight` 是展示变体，不是契约状态；默认等价于 `pending`。手机号未绑定态是契约状态；其余加载失败行为 `[TBC]`。

## 5. 状态

| 状态 | 深链 | 表现 | 证据 |
|---|---|---|---|
| 默认（今晚任务待提交） | `index.html` | 任务卡状态 `待提交 · 截止 11 月 23 日`，CTA「去提交」 | `evidence/parent-01-home/default.json` |
| 已提交 | `?tonight=submitted` | 状态 `已提交` + 提交时间，CTA「看看详情」；目标 22 `state=waiting` | 代码 `app.js:58-83` |
| 等老师看到 | `?tonight=waiting` | 状态 `等老师看到 · 仅本班老师可见`，CTA「看看详情」；目标 22 `state=waiting` | 代码 `app.js:58-83` |
| 通知已确认 | `demo_state=notice.flu-vaccine=confirmed` | 角标数字减 1；0 时隐藏，读屏文案变「没有待我确认的通知」 | `app.js:31-48` |
| 手机号未绑定 | `?state=phone-required` | H1「你好，家长」；仅绑定卡；正常首页内容隐藏 | `evidence/parent-01-home/phone-required.json` |
| 手机号绑定失败 | `?state=phone-error` | 绑定卡 + 错误行「未找到匹配的家长信息…」+ 联系老师 | `phone-error.json` |
| 待绑孩子 | `?state=child-required` | 同卡：标题「绑定孩子以查看在园信息」+ 去绑定孩子 | `evidence/parent-01-home/child-required.json` |

> `tonight` 是展示变体，不是契约状态；默认等价于 `pending`。手机号未绑定/失败是契约状态；首页概览其它加载失败仍未设计态，行为 `[TBC]`。

## 6. 交互

| 动作 | 结果 | 目标 / 参数 | 状态保持 |
|---|---|---|---|
| 点「请假」 | 打开请假记录 | `08-leave-index` | `DemoState.href` |
| 点「亲子任务」 | 打开记录型任务列表 | `21-tasks?fixture=record` | `DemoState.href` |
| 点「班级日历」 | 打开班级日历 | `26-calendar` | `DemoState.href` |
| 点「通知」 | 打开通知列表 | `06-notice-index` | `DemoState.href` |
| 点「去提交 / 看看详情」 | 打开任务详情对应状态 | `22-tasks-detail?fixture=record&task=collect-leaves&state=pending|waiting` | `DemoState.href` |
| 点通知动态卡 | 打开通知详情 | `07-notice-detail?from=01` | `DemoState.href` |
| 点成长动态卡 | 打开成长详情 | `12-growth-detail?record=tableware&from=01` | `DemoState.href` |
| 点「全部」 | 打开通知列表 | `06-notice-index` | `DemoState.href` |
| 点「微信手机号一键授权」 | 调起微信授权；成功后换 token；已有孩子回 01，零孩子进 03 | `POST /common/user/bind-parent-phone` → 01 / 03 | 新 token 落盘 |
| 授权失败 | 卡内错误行；按钮恢复可点 | 40030/40031 message | 不跳页 |
| 点 tab | 切 tab | `11` / `17` / `31` | `DemoState.href` |

> 所有跨页链接由 `_shared/nav.js` 的 `go()` 调用 `DemoState.href()`；`demo_state` 只走 query string，不落 localStorage。

## 7. 业务规则

1. **通知角标口径是「待我确认」，不是「未读」。** `DemoFixtures.pendingNoticeCount(DemoState.state())` 计算；07a 确认后写 `notice.flu-vaccine=confirmed`，01 重进时角标减少；0 时隐藏角标并把读屏文案改为「没有待我确认的通知」。
2. **今晚任务与 21/22 共用 `collect-leaves` 夹具。** 标题、说明、截止、提交时间同源；`?tonight` 只切换展示状态，不改任务数据。
3. **不出现「老师已阅 / 已读」。** 等待态文案是「等老师看到」/「仅本班老师可见」。
4. **A 页面不出现公开、星星、积分、草稿。** 01 不展示积分，不展示排行榜。
5. **无报名。** 通知卡是普通只读通知；报名 B/C 深链不进 v1。
6. **日期是演示时钟。** 眉题、截止、动态时间都以 `2026-11-12` 为基准；生产必须用服务端时间。
7. **手机号门禁**：首页概览返回未绑定（403/`roles=[]`）时进入 `phone-required`，只展示绑定卡；不得同时渲染孩子卡/快捷/任务/动态，也不得把 403 当网络错误重试。
8. **绑定成功分流**：`bind-parent-phone` 返回新 token 后先落盘；`GET /parent/students` 为空进 03，有孩子回 01。40030（code 无效）给重试，40031（手机号未录入）提示联系管理员/老师，不循环授权。
9. **零孩子回退**：手机号已绑定但孩子列表仍为空时，首页展示「去绑孩子」卡；从 03 返回若仍未绑定孩子，不得重新出现手机号授权卡。

## 8. 接口映射与缺口

| 能力 | 契约 | 关键字段 | 状态 |
|---|---|---|---|
| 首页概览 | `GET /parent/home/overview` | `date`, `weekday`, `current_student.{name,class_name}`, `students[].relation_label`, `today_summary.{attendance_label,arrive_time,new_notice_count,pending_tasks,pending_confirm_count,today_task}` | 部分（`today_task` 已有） |
| 动态流 | `GET /parent/home/feeds` | `type`, `notice.{title,content_preview,need_confirm,is_read,is_confirmed,creator.nickname}`, `growth.{content,creator.nickname,created_at}`, `created_at` | 部分 |
| 公告轮播 | `GET /parent/home/announcements` | `list[]` | **v1 不使用**（设计明确无 Banner） |
| 切换孩子 | `PUT /parent/home/switch-student` | `student_id` | 01 不使用；31 使用 |
| 手机号绑定 | `POST /common/user/bind-parent-phone` | `wx_phone_code,public_code,kindergarten_id` → `token,user.roles,kindergartens` | 已有 |
| 通知确认 | `PUT /parent/notices/:id/confirm`（`02-notice.md`） | `need_confirm,is_confirmed,confirmed_at` | 07a 使用；01 只读角标 |

**缺口清单**：

- **天气「晴」：设计稿保留，生产不新增天气接口、不显示「晴」**（2026-11-29 决定；避免为装饰性文案引入外部依赖）。
- **契约 delta（待办）**：`current_student.age_label`（孩子卡年龄）。
- ✅ **`today_summary.pending_confirm_count` 已解决（2026-12-02）**：首页角标取该字段，与列表 `pending=true` 的 `total` 同口径；0 时隐藏。
- ✅ **`feeds[].notice.creator` 已解决（2026-12-02）**：动态卡通知作者取 `creator.nickname`，空回退「园所通知」。
- ✅ **`today_summary.today_task` 已解决（2026-12-02）**：首页今晚卡只读该字段，不再调 `GET /parent/tasks`；对象或 `null`，未提交优先、否则最新已提交。见 `backend/api/api-parent/01-home.md`。
- `[TBC]` 问候语时段规则与关系称谓映射未定义；`current_student` 无 `relation_label`，需从 `students[]` 匹配。
- 通知确认不设截止；`need_confirm` 默认 `false`，v1 不渲染截止/逾期。
- `[TBC]` 首页概览其它加载失败（非手机号未绑定）的错误态未设计；`today_task` 查询失败时后端降级为 `null`、`pending_tasks=0`，不阻塞首页。
- `[TBC]` 手机号绑定的 `public_code` 入口码来自 31/园所入口；01 未设计入口码展示/切换。

## 9. 验收标准

- [ ] AC1：390×844 渲染，无横向溢出，0 console error / pageerror。
- [ ] AC2：孩子卡展示姓名、班级、年龄、今日在园一句话；年龄与天气字段未接入时按产品决定隐藏，不编造。
- [ ] AC3：4 个快捷入口分别落到 08 / 21?fixture=record / 26 / 06，跳转保留 `demo_state`。
- [ ] AC4：通知角标 = 待我确认数；0 时隐藏；07a 确认后重进 01 角标减少。
- [ ] AC5：今晚任务保留原三态。未提交且 `withdrawn_current_period=true` 时显示「已撤回」和「查看详情」，进入 22 核对重交资格。缺字段沿用原三态，不增加列表请求。切孩子和返回后刷新。
- [ ] AC6：最新动态一条通知 + 一条成长；通知 → 07?from=01，成长 → 12?record=tableware&from=01。
- [ ] AC7：底部 tab 落到 11 / 17 / 31，首页为当前项。
- [ ] AC8：无 Banner、搜索、积分、排行；无 public/star/points/draft；无「原型/提案/接口」。
- [ ] AC9：`demo_state` 只走 query string；刷新后不依赖 localStorage。
- [ ] AC10：`?state=phone-required` 只展示绑定卡（图标/标题/说明/隐私/授权按钮/帮助），H1「你好，家长」，孩子卡/快捷/任务/动态隐藏。
- [ ] AC11：`?state=phone-error` 在绑定卡内显示 40031 错误行与联系老师提示；按钮仍可重试。
- [ ] AC11a：只有同一微信身份重试绑定同一账号才按成功处理。原身份失效或归属不符时不展示该账号的孩子，不自动改绑。
- [ ] AC12：授权成功后 token 落盘；有孩子回 01，零孩子进 03（生产路由，G-01）。
- [ ] AC13：零孩子时首页展示「去绑孩子」；从 03 返回仍零孩子时继续展示该卡，不再出现手机号授权卡。

**生产补充（W2-3，2026-12-02）**

- [ ] AC14：快捷入口通知角标 = `today_summary.pending_confirm_count`；0 时隐藏；数值与列表 `pending=true` 的 `total` 一致；确认后经 `onShow` 刷新。（TC-PRN-HOME-007）
- [ ] AC15：今晚卡只读 `today_summary.today_task`；`null` 时整卡隐藏；pending/submitted/waiting 三态文案、截止/提交时间与 CTA 正确；首页不再请求 `GET /parent/tasks`；不出现「老师已阅」。（TC-PRN-HOME-008）
- [ ] AC16：最新动态的通知与成长条目均显示 `creator.nickname`，缺失时回退「园所通知」。（TC-PRN-HOME-009）

## 10. 待决 / TBC

| 编号 | 问题 | 影响 | 建议 |
|---|---|---|---|
| Q1 | 天气是否接入 | 页头文案 | **已决定（2026-11-29）**：不新增天气接口；生产隐藏「晴」 |
| Q2 | 年龄字段来源 | 孩子卡副行 | **已决定（2026-11-29）**：契约补 `current_student.age_label` |
| Q3 | 待确认计数 | 通知角标 | **已实现（2026-12-02）**：`today_summary.pending_confirm_count` |
| Q4 | 通知作者 | 动态卡 | **已实现（2026-12-02）**：`feeds[].notice.creator.nickname`，空回退「园所通知」 |
| Q5 | 今晚任务来源 | 今晚卡 | **已实现（2026-12-02）**：`today_summary.today_task`；未提交优先，否则最新已提交 |
| Q6 | 空/错态 | 首页 | `[TBC]` 补设计或明确降级 |
| Q7 | 问候语关系称谓 | 页头 H1 | `[TBC]` 从 `students[]` 匹配 `relation_label`，或在 `current_student` 补字段 |

## 11. 证据

- DOM/状态：`docs/product/evidence/parent-01-home/{default,tonight-submitted,tonight-waiting,phone-required,phone-error,child-required}.json`
- 截图：同目录 `*.png`
- 行为源码：`parent-chosen/01-home/app.js`、`_shared/nav.js`、`_shared/demo-state.js`、`_shared/demo-fixtures.js`
- 契约：`backend/api/api-common.md`（手机号绑定）、`backend/api/api-parent/01-home.md`、`backend/api/api-parent/02-notice.md`、`backend/api/api-parent/06-task.md`
