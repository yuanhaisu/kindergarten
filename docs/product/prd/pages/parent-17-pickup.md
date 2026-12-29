# 家长端 · 17 接送

> 设计：`docs/design-previews/2026-11-13-parent-dna-opendesign/parent-chosen/17-pickup`
> 契约：`backend/api/api-parent/05-pickup.md`
> 状态：P2 接送模块；设计基线 `design-v1.0.2` / `eadbf0bd`

## 1. 页面定位

家长接送 tab（第 3 个）。首屏回答：孩子今天到园/接走了吗、今天谁来接、下一步该做什么；并可进入接送码或接送管理。v1 不做授权审批（家长侧只提交，园所审核）。历史流水已移到 19 接送管理页，今日页不再承载历史列表。

## 2. 入口与出口

| 类型 | 来源 / 目标 | 参数 | 说明 |
|---|---|---|---|
| 入口 | 底部 tab「接送」 | — | 01/11/31 均可进入 |
| 出口 | 今日行动卡「出示接送码」 | — | → `18-pickup-qrcode` |
| 出口 | 接送管理 | — | → `19-pickup-authorized` |
| 出口 | 已接走「看看今天的成长记录」 | — | → `12-growth-detail?id=<record>` |
| 出口 | 更换 / 指定今日接走人 | — | 本页 designate sheet |
| 出口 | 底部 tab | — | → 01/11/31 |

## 3. 布局

- 状态栏 `10:20`；页头孩子标识 + 标题「接送」。
- 今日状态卡：`在园中 / 未入园 / 已接走` + 说明；送入/接走两行（时间、接送人、核验状态）。
- 今天谁来接：姓名 + 关系 + `已通过`；已指定时提供次级「更换」。
- 今日行动卡：每个状态只保留一个主行动——未指定「指定今日接走人」、已指定「出示接送码」、已接走「看看今天的成长记录」。
- 已指定时展示凭证摘要（接走人 + 关系/审核状态 + 当日有效说明），不展示伪造二维码图标；真实二维码在 18 页本地渲染。
- 接送管理入口：`可接送人 · 历史记录` → 19。
- 底部导航：首页/成长/接送/我的，接送当前。
- 指定 sheet：`选择今天接走的人` + 已通过授权人列表；无授权人时空态。
- 未指定/无授权：隐藏姓名，显示「还没指定今天接走人」/「还没有可接送人」。

## 4. 字段

| 区域 | 字段 | 设计示例 | 契约来源 | 状态 |
|---|---|---|---|---|
| 今日状态 | 在园状态 | `在园中` / `未入园` / `已接走` | `GET /parent/pickup/today` → `state` / `state_label` | 已有 |
| 今日状态 | 送入 | `07:52 · 妈妈 · 已核验` | `today.timeline[]`（`type_label` / `pickup_name` / `method_label`） | 已有 |
| 今日状态 | 接走 | `17:12 · 妈妈 · 已核验` | `today.timeline[]` | 已有 |
| 今日状态 | 在园时长 | `9 小时 20 分` | `today.in_park_minutes`（首次送入→最后接走，分钟） | 已有 |
| 指定 | 姓名 | `王磊` | `designation.person.name` | 已有 |
| 指定 | 关系/状态 | `爸爸 · 已通过` | `relation` + `review_status_label` | 已有 |
| 指定 | 未指定 | `还没指定今天接走人` | `designated=false` | 已有 |
| 接送码 | 状态 | `有效` / `已失效` | `qrcode.state`（`active`/`verified`/`auth_invalid`/`not_designated`） | 已有 |
| 接送码 | 首页表现 | 接走人凭证摘要 +「出示接送码」 | `designation.person` + `qrcode.state` | 已有 |
| 接送码 | 有效期 | `当日有效，核验后失效` | `expire_at` | 已有 |
| 管理 | 入口 | `可接送人 · 历史记录` | 19 | 已有 |

## 5. 状态

| 状态 | 深链 | 表现 | 证据 |
|---|---|---|---|
| 默认（在园中） | `index.html` | 07:52 送入；17:00 后可接；王磊指定；码有效 | `evidence/parent-17-pickup/default.json` |
| 未入园 | `?state=away` | `未入园`；送入等待；接走 17:00 后；允许提前指定/更换接走人，已指定时可取码 | `away.json` |
| 已接走 | `?state=done` | `已接走`；17:12 妈妈；码失效；成长记录入口 | `done.json` |
| 指定抽屉 | `?state=picker` | 打开选择今天接走的人；李静/王磊/陈秀兰 | `picker.json` |
| 未指定 | `?state=undesignated` | 隐藏姓名；唯一主行动「指定今日接走人」 | `undesignated.json` |
| 无授权人 | `?state=no-auth` | 抽屉空态；无已通过授权人 | `no-auth.json` |

> `state=picker|undesignated|no-auth` 是指定抽屉的评审态；到园状态只认 default/away/done。

## 6. 交互

| 动作 | 结果 | 目标 / 参数 |
|---|---|---|
| 点「更换」 | 打开指定 sheet；仅已指定时显示 | 本页 |
| 点「指定今日接走人」/「重新指定今日接走人」 | 打开指定 sheet | 本页 |
| 选授权人 | 指定今日接走人；覆盖旧指定；旧接送码失效 | `POST /parent/pickup/designate` |
| 点「出示接送码」 | 打开接送码 | `18-pickup-qrcode` |
| 点接送管理 | 打开可接送人/历史 | `19-pickup-authorized` |
| 点已接走成长记录 | 打开成长详情 | `12-growth-detail?id=<record>`（当天无记录时提示并停留本页） |
| 切 tab | 01/11/31 | 底部导航 |

## 7. 业务规则

1. **指定优先**：只有已审核通过且有效的授权人才能被指定；指定覆盖当日旧指定，并使旧接送码全部失效。指定事务锁内重读并锁定授权行，并发删除/撤销后必须拒绝，不得返回成功却写入 `auth_invalid` 指定。指定写入使用唯一键原子 upsert，并发硬删旧指定后不得出现 API 成功但指定行丢失；锁等待后的授权有效期与业务日期按锁内当前时间校验。
2. **接送码前提**：必须先指定今日接走人；码当日有效、一次有效；同一接走人刷新复用同一张码，重新指定会作废旧码。`未入园` 不阻断提前指定或取码。取码与指定共用学生行锁，锁内重读指定，并发换指定后不得留下绑定旧接走人的 active 凭证。
3. **到园状态**：`在园中` / `未入园` / `已接走` 由当日**最后一条**接送记录的方向派生（`today.state`）；只有 `已接走` 是终态，指定与取码不再开放，码失效（`qrcode.state=verified`）。页面提交前重验今日状态，服务端 `designate` 在事务内重验最后记录；迟到请求返回 `40900`，不得覆盖当日指定。终态校验、指定写入与凭证作废通过与接走登记共享的学生行锁/外键边界串行化。老师扫码首次读码只用于识别学生，写入前必须在学生行锁内重读码状态；旧码在等待锁期间被换指定作废后必须拒绝，不得形成「指定 B、实际接走 A」。历史记录出现未知 direction 时按错误处理，不得静默当成在园继续取码或指定。
4. **未指定/无授权**：不展示有效码，给出唯一主行动「指定今日接走人」或引导添加授权人。
5. **接送管理**：授权人按孩子隔离。新增或修改实质资料需园所审核。保留已核实的同一张照片不触发重审。编辑使今日接走人不再符合条件时，清除指定并作废旧码，返回本页后重新读取今日状态。历史流水只在 19 页展示。
6. **A 页面不出现公开/积分/星星/排行**；不出现「老师已阅」。

## 8. 接口映射与缺口

| 能力 | 契约 | 关键字段 | 状态 |
|---|---|---|---|
| 今日指定 | `GET /parent/pickup/designation` | `designated,authorization_id,person{name,relation},state` | 已有 |
| 指定接走人 | `POST /parent/pickup/designate` | `authorization_id` → `person,designated_at` | 已有 |
| 今日接送状态 | `GET /parent/pickup/today?student_id` | `state,state_label,first_drop_at,last_pickup_at,in_park_minutes,pickup_deadline,timeline[]` | 已有（本切片新增） |
| 接送码 | `GET /parent/pickup/qrcode?student_id` | `state,state_label,qr_code,student,person,expire_at` | 已有 |
| 接送记录 | `GET /parent/pickup/records` | `type,date,time,person,status` | 已移到 19；17 不再请求 |
| 授权人（指定抽屉） | `GET /parent/pickup/authorized-persons?student_id&valid=1` | `name,relation,phone,review_status_label` | 已有 |

**缺口**：

- ✅ **今日状态聚合**：已由 `GET /parent/pickup/today` 补齐；`state` 只由当日最后一条记录方向决定（无记录 `not_arrived`、最后送入 `in_park`、最后接走 `picked_up`）。
- ✅ **在园时长**：`today.in_park_minutes` 仅在「首次送入 + 最后接走」都存在时返回，否则为 `null`；只有接走的脏数据不臆造时长。
- ✅ **授权人可指定筛选**：`valid=1` 仅返回 `status=1 && review_status=1 && 未过期` 的授权人，与老师端选人列表同一口径。
- ✅ **接送码失效判定**：`qrcode.state` 四态（`not_designated`/`auth_invalid`/`active`/`verified`）替代「失效原因」推断；`verified` 表示当日已核验，不再发新码。
- ✅ **刷新/重新指定**：同一接走人刷新复用同一张码（不轮换）；重新指定其他授权人会作废旧码。
- ✅ **未指定/无授权**：契约返回 `state=not_designated`（200，非 4xx）；页面空态与唯一主行动 CTA 已落地。
- ✅ **记录字段**：今日时间线以 `today.timeline[]` 为准（`id,type,type_label,method,method_label,pickup_name,pickup_relation,is_abnormal,recorded_at`）；历史流水已移到 19 页按 `records[].date` 分组。
- ✅ **多孩子**：首屏先拉 `GET /parent/home/overview` 落盘 `current_student`，其余请求显式带 `student_id`；拿不到当前孩子时展示错误态，不静默回退默认孩子（W3-2 落地）。
- ✅ **成长记录入口**：overview 不提供成长记录 id，已接走后按当日 `GET /parent/growth/feed?student_id&year&month` 查当天第一条记录，进 `12-growth-detail?id=<record>`；当天没有记录时提示「今天还没有成长记录」并停留本页，不退化成成长 tab（W3-2 落地，降级口径）。

## 9. 验收标准

- [ ] AC1：390×844 渲染，无横向溢出，0 console error / pageerror。
- [ ] AC2：默认在园中：07:52 送入、17:00 后可接、王磊已通过、凭证摘要与「出示接送码」可见。
- [ ] AC3：away/done 两态文案与时间正确；away 允许提前指定/取码；done 码失效并显示成长记录入口；done 后迟到指定请求被服务端拒绝。
- [ ] AC4：更换/指定打开 sheet；已通过授权人可选；选定后姓名/关系更新；旧码失效；并发换指定后不得残留旧接走人的 active 凭证；并发撤销授权后指定被拒且不落库。
- [ ] AC5：未指定/无授权不显示有效码；每个状态只保留一个主行动。
- [ ] AC6：接送码 → 18；接送管理 → 19；成长记录 → `12-growth-detail?id=<record>`（当天无记录时提示并停留 17）。成长请求在途时切孩、页面隐藏/卸载或代际变化，旧响应不得导航到旧孩子记录，也不得弹旧孩子错误 toast。
- [ ] AC7：无公开/积分/星星/排行；无「老师已阅」；今日页无历史列表。
- [ ] AC8：今日状态与 `GET /parent/pickup/today` 对齐：`not_arrived/in_park/picked_up` 分别渲染「未入园/在园中/已接走」；在园时长取 `in_park_minutes`；放学时刻取 `pickup_deadline`。
- [ ] AC9：多孩子页面切换孩子后请求显式带 `student_id`；缺失时不得静默展示默认孩子数据；本地当前孩子已失效时不得落盘 overview 的首孩回退，且隐藏旧孩子数据并展示错误/重试；指定面板的旧孩子响应不得覆盖新孩子名单。overview 在途期间切孩时，迟到响应不得把当前孩子写回旧值，且必须按新孩子重新加载，不得永久停在加载态或继续展示旧孩数据（含 loading 期间的孩子抬头）。指定预检/POST 返回 403 时必须复核当前孩子并在失效时清空旧数据、关闭面板、展示整页重试；指定抽屉刷新授权人遇严格 403 同样清空旧数据并关闭面板，并确保停止原生下拉刷新；`40900` 必须进入已接走终态，且不得保留与“已接走”矛盾的旧 timeline/等待接走文案。
- [ ] AC10：主要可点击控件命中区至少 44px；指定 sheet 保留对话框与选中态语义。
- [ ] AC11：老师扫码在等待学生行锁期间旧码被换指定作废后，锁内重读必须拒绝该码，且不产生接走记录或覆盖新指定。
- [ ] AC12：已加载页面再次 onShow/下拉刷新时 overview 失败，必须退出可操作态并显示整页错误/重试，不能永久停在禁用加载态。
- [ ] AC13：指定面板旧请求被新代际取代后必须结束 loading 并提供重试，不得永久显示“正在加载可接送人”；今日状态与指定状态的独立重试必须按请求代际丢弃迟到旧响应，不得覆盖更新的终态或接走人；`active` 指定缺少授权 ID、人员或姓名时按未知态处理，不展示空姓名或允许取码。
- [ ] AC14：接走登记事务内的辅助查询复用事务连接，不得在连接池耗尽时等待第二条连接形成自死锁。
- [ ] AC15：overview 刷新失败或当前孩子失效时关闭已打开的旧指定面板，旧孩子数据不得覆盖整页错误与重试。
- [ ] AC16：指定事务等待锁后按锁内当前时间校验授权有效期与业务日期；并发硬删旧指定后仍须保证指定行落库。
- [ ] AC17：老师扫码接走事务取得学生/授权锁后按当前时间重验凭证与授权；等待期间达到或超过 `expire_at` 必须拒绝，Date/RecordedAt 不得沿用锁前时间。
- [ ] AC18：扫码凭证必须绑定当日指定人；升级前遗留的旧指定人 active 码不得接走孩子。指定事务等待指定行锁后重新确认业务日与授权有效期，跨午夜不得写入前一天指定。
- [ ] AC19：扫码取得指定行锁后按当前时间重验授权、凭证与业务日；指定成功与刷新并发时重新拉取最新接走人；已接走刷新失败显示重试而非旧终态。
- [ ] AC20：指定 upsert 必须复活同 `(student_id,date)` 的软删 designation 行，清除 `deleted_at`，不得出现 API 成功但指定仍不可见。

## 10. 待决 / TBC

| 编号 | 问题 | 影响 | 结论 |
|---|---|---|---|
| Q1 | 今日状态聚合 | 首屏 | ✅ 已收口：`GET /parent/pickup/today` |
| Q2 | 码失效状态 | 今日行动卡 | ✅ 已收口：`qrcode.state` 四态 |
| Q3 | 刷新语义 | 一次有效 | ✅ 已收口：同人刷新复用同码；重新指定作废旧码 |
| Q4 | 授权人筛选 | 指定抽屉 | ✅ 已收口：`valid=1` |
| Q5 | 记录字段 | 时间线 | ✅ 已收口：`today.timeline[]` |
| Q6 | 多孩子首屏 | 数据归属 | ✅ 已收口：overview 先行落盘，再带 `student_id` 拉 today/designation/valid；历史在 19 页独立加载 |

## 11. 证据

- DOM/状态：`docs/product/evidence/parent-17-pickup/{default,away,done,picker,undesignated,no-auth}.json`
- 截图：同目录 `*.png`
- 源码：`parent-chosen/17-pickup/{app.js,index.html}`、`_shared/nav.js`
- 契约：`backend/api/api-parent/05-pickup.md`
