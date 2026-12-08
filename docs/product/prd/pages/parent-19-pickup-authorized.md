# 家长端 · 19 接送管理

> 设计：`docs/design-previews/2026-11-13-parent-dna-opendesign/parent-chosen/19-pickup-authorized`
> 契约：`backend/api/api-parent/05-pickup.md`
> 状态：P2 接送模块；设计基线 `design-v1.0.2` / `eadbf0bd`

## 1. 页面定位

家长管理可接送人与查看接送历史。授权人按**孩子**隔离（不是家庭级）；新增/修改需园所审核，审核通过且有效才能被指定为今日接走人。v1 的家长侧只提交与撤回/删除，不做审批。

## 2. 入口与出口

| 类型 | 来源 / 目标 | 参数 | 说明 |
|---|---|---|---|
| 入口 | 17 接送「接送管理」 | — | 从 17 进 |
| 出口 | 添加授权人 | — | → `20-pickup-authorized-create` |
| 出口 | 已通过「编辑资料」 | `mode=edit&id=<auth_id>` | → 20 编辑 |
| 出口 | 已拒绝「重新提交」 | `mode=edit&id=<auth_id>` | → 20 编辑（W3-2 落地） |
| 出口 | 返回 | — | → `17-pickup` |
| 出口 | 历史记录区 | — | 本页按当前孩子加载最近 50 条 |

## 3. 布局

- 状态栏 `10:20`；页头返回键 + 标题「接送管理」+ 副行「可接送人与历史记录，都在这里」。
- 可接送人列表与历史记录区同页展示；历史记录区不替代授权人列表。
- 可接送人列表：头像、姓名、状态标签（已通过/待审核/已拒绝）、关系 · 授权类型 · 脱敏手机号。
- 「添加授权人」按钮 + 说明「名单有变更时会通知班级老师；新添加的家人需审核通过后才能接走孩子。」
- 历史记录区：从 17 页移入；按日分组展示最近 50 条送入/接走记录，加载失败独立重试，不阻断授权人名单。
- 详情 sheet：姓名/关系/手机号/授权类型/状态 + 编辑资料/删除（按状态）。
- 删除确认：`删除后X将从名单移除；若今日已指定该接走人，接送码会失效。`
- 空态：`还没有添加其他接送人` + 「添加授权人」。
- 历史记录：最近 50 条，按日分组；送入/接走两行（关系、时间）。

## 4. 字段

| 区域 | 字段 | 设计示例 | 契约来源 | 状态 |
|---|---|---|---|---|
| 列表 | 姓名 | `李静` / `王磊` / `陈秀兰` / `赵国强` | `name` | 已有 |
| 列表 | 状态 | `已通过` / `待审核` / `已拒绝` | `review_status_label` | 已有 |
| 列表 | 关系 | `妈妈` / `爸爸` / `外婆` / `叔叔` | `relation` + 映射 | 已有 |
| 列表 | 授权类型 | `长期授权` | `auth_type_label` | 已有 |
| 列表 | 手机号 | `138****6721` | `phone`（脱敏） | 已有 |
| 详情 | 姓名/关系/手机 | 同上 | 列表字段 | 已有 |
| 详情 | 授权类型/状态 | 长期授权 / 已通过 | `auth_type_label` / `review_status_label` | 已有 |
| 详情 | 操作 | 编辑资料/删除；待审核删除；已拒绝重新提交/删除 | 设计 | 部分 |
| 历史 | 日期 | `11 月 11 日 周三` | `records[].date` | 已有 |
| 历史 | 送入/接走 | `送入 妈妈 07:55` / `接走 爸爸 17:32` | `records[].type/person/time` | 部分 |
| 历史 | 范围 | `最近 50 条` | records 查询范围 | 已有 |

## 5. 状态

| 状态 | 深链 | 表现 | 证据 |
|---|---|---|---|
| 默认 | `index.html` | 4 位授权人；已通过/待审核/已拒绝 | `evidence/parent-19-pickup-authorized/default.json` |
| 空态 | `?state=empty` | 「还没有添加其他接送人」+ 添加 | `empty.json` |
| 已通过详情 | `?state=detail` | 李静详情；编辑资料/删除 | `detail.json` |
| 待审核详情 | `?state=detail-pending` | 陈秀兰详情；仅删除 | `detail-pending.json` |
| 已拒绝详情 | `?state=detail-rejected` | 赵国强详情；重新提交/删除 | `detail-rejected.json` |
| 历史记录 | 本页历史区 | 最近 50 条送入/接走，按日分组 | `history.json`；已落地 |

## 6. 交互

| 动作 | 结果 | 目标 / 参数 |
|---|---|---|
| 查看历史记录区 | 按日分组展示最近 50 条送入/接走 | 本页 |
| 点授权人行 | 打开详情 sheet | 本页 |
| 点「编辑资料」 | 编辑授权人 | `20?mode=edit&id=<auth_id>` |
| 点「删除」 | 二次确认；确认后移除；若今日指定该人，接送码失效 | `DELETE /authorized-persons/:id` |
| 点「重新提交」 | 进入编辑页重新提交 | `20?mode=edit&id=<auth_id>` |
| 点「添加授权人」 | 新增授权人 | `20-pickup-authorized-create` |
| 点返回 | 回 17 | `17-pickup` |

## 7. 业务规则

1. **孩子级授权**：授权记录挂具体孩子；列表只返回该孩子授权人。
2. **有效接送人**：`status=1` 且 `review_status=1` 且未过期（`expire_at` 为空或 `>= 当前时间`）；待审核/已拒绝/已撤销/已过期不能接走。
3. **审核状态**：`0 待审核 / 1 已通过 / 2 已拒绝`；展示用 `review_status_label`。
4. **手机号脱敏**：只返回 `138****6721`；不返回证件号。
5. **删除影响**：删除授权人后，若该人是今日指定人，服务端在同一事务内硬删当日指定并作废该生全部 `active` 接送码；非今日指定人删除不影响指定/码；重复删除返回 404。
6. **重新提交**：编辑实质字段（姓名/手机号/关系/头像/有效期）会把授权人重置为待审核；已拒绝的人通过编辑页修改即相当于重新提交。
7. **历史范围**：`GET /parent/pickup/records` 第一页、`page_size=50`；送入/接走按日期分组，当天记录按时间升序。
8. **A 页面不出现公开/积分/星星/排行**；不出现「老师已阅」。
9. **已接走终态**：`GET /parent/pickup/today` 返回 `picked_up` 时，管理页隐藏「设为今日接走人」并拒绝本地指定操作；今日状态未知时也不放行指定。提交前重验今日状态，服务端 `designate` 在事务内重验最后记录并拒绝迟到请求；终态校验、指定写入与凭证作废通过与接走登记共享的学生行锁/外键边界串行化。
10. **今日状态失败**：`today` 查询失败时单独展示错误与重试，不折叠成「未指定」，也不显示指定 CTA；名单与历史仍可独立使用。

## 8. 接口映射与缺口

| 能力 | 契约 | 关键字段 | 状态 |
|---|---|---|---|
| 授权人列表 | `GET /parent/pickup/authorized-persons?student_id&valid&page&page_size` | `name,relation,phone,auth_type_label,allow_*,status,review_status,review_status_label,expire_at` | 已有 |
| 新增 | `POST /parent/pickup/authorized-persons?student_id` | 表单字段 | 20 使用 |
| 编辑 | `PUT /parent/pickup/authorized-persons/:id?student_id` | 部分字段 | 20 使用 |
| 删除 | `DELETE /parent/pickup/authorized-persons/:id?student_id` | 必须带 `student_id` | 本页 |
| 历史 | `GET /parent/pickup/records` | `type,date,time,person,status` | 已有 |
| 今日状态 | `GET /parent/pickup/today` | `state` | 已有（指定终态门禁） |

**缺口**：

- ✅ **重新提交**：编辑实质字段即重置 `review_status=0`（待审核）并清空审核痕迹；已拒绝「重新提交」接 `20?mode=edit&id=<id>`（W3-2 已落地）。
- ✅ **历史记录字段**：`records` 已按 `date` 分组，消费 `type/type_label/pickup_name/pickup_relation/recorded_at/is_abnormal`；从 17 页移入本页历史区。
- ✅ **删除与今日指定联动**：`DELETE` 支持 `student_id`，级联硬删当日指定 + 作废 `active` 码；重复删除 404。
- ✅ **授权类型**：契约 `auth_type` 为 `permanent` / `temporary`，列表消费 `auth_type_label`（W3-2 已落地）。
- ✅ **头像**：`avatar` 为空时用姓名首字占位，不请求额外接口（W3-2 已落地）。
- ✅ **分页**：本切片按 `page_size=50` 逐页拉全（最多 10 页），列表不做前端分页（W3-2 已落地）。
- ✅ **已撤销**：`status=0` 展示「已撤销」徽标，仅允许删除（W3-2 已落地）。
- ✅ **多孩子**：列表/编辑/删除统一 `resolvePickupStudentId` 并显式带 `student_id`；缺失时展示错误态，不回退默认孩子（W3-2 已落地）。

## 9. 验收标准

- [ ] AC1：390×844 渲染，无横向溢出，0 console error / pageerror。
- [ ] AC2：默认 4 位授权人；状态/关系/授权类型/脱敏手机号正确。
- [ ] AC3：已通过详情显示编辑/删除；待审核只有删除；已拒绝显示重新提交/删除。
- [ ] AC4：点编辑 → `20?mode=edit&id=<auth_id>`；点添加 → 20 新建；返回 17。
- [ ] AC5：删除二次确认文案含「今日已指定则接送码失效」；确认后移除。
- [ ] AC6：历史记录区显示最近 50 条送入/接走，按日分组；失败独立重试且不阻断授权人名单。
- [ ] AC7：空态显示添加 CTA；无公开/积分/星星/排行；无「老师已阅」。
- [ ] AC8：删除请求携带当前孩子 `student_id`；确认后若该人是今日指定人，17/18 的指定与接送码同步失效。
- [ ] AC9：编辑实质字段后列表状态变为「待审核」；仅切换 `allow_*`/`notify_on_pickup` 不改变审核状态。
- [ ] AC10：已接走时隐藏并拒绝「设为今日接走人」，迟到请求也被服务端拒绝；终态校验与并发接走登记串行化；切孩后旧名单/历史响应不得覆盖新孩子数据。
- [ ] AC11：今日状态查询失败显示独立错误与重试，不伪装成未指定，也不开放指定 CTA；重试不重新请求名单，按钮命中区至少 44px。

## 10. 待决 / TBC

| 编号 | 问题 | 影响 | 结论 |
|---|---|---|---|
| Q1 | 重新提交 | 已拒绝闭环 | ✅ 编辑实质字段即重置待审核 |
| Q2 | 删除联动 | 接送码 | ✅ 级联硬删当日指定 + 作废码 |
| Q3 | 历史字段 | 时间线 | ✅ 已收口：`records` 按日分组，最近 50 条 |
| Q4 | 授权类型枚举 | 展示 | ✅ 已收口：`permanent` / `temporary` |
| Q5 | 已撤销状态 | 边界 | ✅ 已收口：展示「已撤销」，仅允许删除 |
| Q6 | 分页 | 完整性 | ✅ 已收口：`page_size=50` 逐页拉全 |
| Q7 | 多孩子 | 数据归属 | ✅ 已收口：统一解析当前孩子并显式带 `student_id` |

## 11. 证据

- DOM/状态：`docs/product/evidence/parent-19-pickup-authorized/{default,empty,detail,detail-pending,detail-rejected,history}.json`
- 截图：同目录 `*.png`
- 源码：`parent-chosen/19-pickup-authorized/{app.js,index.html}`、`_shared/nav.js`
- 契约：`backend/api/api-parent/05-pickup.md`
