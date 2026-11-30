# 家长端 · 10 请假详情

> 设计：`docs/design-previews/2026-11-13-parent-dna-opendesign/parent-chosen/10-leave-detail`
> 契约：`backend/api/api-parent/03-leave.md`
> 状态：P2 请假模块；设计基线 `design-v1.0.2` / `eadbf0bd`

## 1. 页面定位

一条请假申请的详情：状态卡、审批进度、请假信息、事由、就医凭证，以及待审批时的撤回、已取消时的重新提交。v1 只有班级老师审批，没有园长节点，也没有确认截止。

## 2. 入口与出口

| 类型 | 来源 / 目标 | 参数 | 说明 |
|---|---|---|---|
| 入口 | 08 请假卡 | `record=<key>&status=<status>` | 病假/事假/其他 |
| 入口 | 09 提交成功后（生产） | `id=<leave_id>` | `[GAP]` 设计未跳转 |
| 出口 | 返回 | — | → `08-leave-index` |
| 出口 | 撤回申请 | — | 本页确认 sheet → 已取消 |
| 出口 | 已取消「重新提交」 | `from=10&reason=...` | → `09-leave-create` |

## 3. 布局

- 状态栏 `10:20`；页头返回键 + 孩子标识 + 标题「请假详情」。
- 标题：`因发烧请假一天` + `11 月 13 日 · 病假`。
- 状态卡：待审批 / 已同意 / 已拒绝 / 已取消 + 说明。
- 审批进度：提交申请（时间/提交人）→ 等待/已同意/未通过/申请已取消。
- 信息区：类型、开始、结束、天数。
- 请假事由：多段文本。
- 就医凭证：2 张（缩略图）。
- 底部动作：待审批「撤回申请」；已取消「重新提交」；已同意/已拒绝无动作。

## 4. 字段

| 区域 | 字段 | 设计示例 | 契约来源 | 状态 |
|---|---|---|---|---|
| 标题 | 标题 | `因发烧请假一天` | 无 `title` 字段 | `[GAP]` |
| 标题 | 日期/类型 | `11 月 13 日 · 病假` | `start_date` + `leave_type_label` | 已有 |
| 状态 | 状态 | `待审批` / `已同意` / `已拒绝` / `已取消` | `status_label` | 已有 |
| 状态 | 说明 | `已提交 2 小时，等待老师审批。` | 设计文案 | 设计 |
| 进度 | 提交 | `11 月 12 日 08:20 · 妈妈` | `created_at` + 提交人 | 部分；提交人字段 |
| 进度 | 审批 | `等待李老师审批` / `李老师已同意` / `未通过` | `reviewer.nickname` + `status` | 已有 |
| 进度 | 审批时间 | 审批完成 | `reviewed_at` | 已有 |
| 信息 | 类型/开始/结束/天数 | 病假 / 11 月 13 日 / 11 月 13 日 / 1 天 | `leave_type_label/start_date/end_date/days` | 已有 |
| 事由 | 文本 | 凌晨乐乐发烧… | `reason` | 已有 |
| 凭证 | 张数/图片 | `2 张` | `attachments[]` | 已有 |
| 审批备注 | 备注 | 设计未展示 | `review_remark` | 契约有余 |

## 5. 状态

| 状态 | 深链 | 表现 | 证据 |
|---|---|---|---|
| 待审批 | `index.html` | 状态卡待审批；进度等待李老师；撤回申请 | `evidence/parent-10-leave-detail/default.json` |
| 已取消 | `?state=cancelled` | 状态卡已取消；进度申请已取消；重新提交 | `cancelled.json` |
| 已同意 | `?record=fever&status=approved` | 状态卡已同意；进度李老师已同意；无动作 | `approved.json` |
| 已拒绝 | `?record=fever&status=rejected` | 状态卡已拒绝；进度李老师未通过；无动作 | `rejected.json` |
| 撤回回写 | `demo_state=leave.<record>.status=cancelled` | 再进详情仍已取消 | 源码 |
| 其他记录 | `record=cough|birthday` | 内容 map 替换 | 源码 |

> 状态优先级：显式 `state=cancelled` > `demo_state leave.<record>.status` > URL `status` > 记录默认。终态（已同意/已拒绝/已取消）覆盖 `status=approved` 等旧参数。

## 6. 交互

| 动作 | 结果 | 目标 / 参数 |
|---|---|---|
| 点「撤回申请」 | 打开确认 sheet；确认后状态变已取消 | `PUT /parent/leaves/:id/cancel` |
| 撤回成功 | 写 `leave.<record>.status=cancelled`；08 卡变已取消 | `DemoState.commit` |
| 点「重新提交」 | 打开新建请假，预填原事由 | `09?from=10&reason=...` |
| 点返回 | 回 08，保留 `demo_state` | `08-leave-index` |
| 已同意/已拒绝 | 只读，无动作 | — |

## 7. 业务规则

1. **状态机**：待审批 → 已同意 / 已拒绝 / 已取消；只有待审批可撤回。
2. **撤回即终态**：撤回后状态变 `cancelled`；不得再审批；需重新提交。
3. **状态优先级**：显式 `state=cancelled` > DemoState > URL `status` > 记录默认；终态不被旧 `status=approved` 覆盖。
4. **无园长审批**：审批人只到班级老师；不展示园长节点。
5. **审批时效**：通常 4 小时内回复；不展示确认截止。
6. **已取消可重提**：重新提交会带入原事由；可修改后提交。
7. **A 页面不出现公开/积分/星星/排行**；不出现「老师已阅」。

## 8. 接口映射与缺口

| 能力 | 契约 | 关键字段 | 状态 |
|---|---|---|---|
| 请假详情 | `GET /parent/leaves/:id` | `leave_type,leave_type_label,reason,start_date,end_date,days,attachments,status,status_label,reviewer,reviewed_at,review_remark,created_at` | 部分 |
| 撤回 | `PUT /parent/leaves/:id/cancel` | 响应 `status=3,status_label=已取消` | 已有 |
| 修改 | `PUT /parent/leaves/:id` | 仅待审批可改 | 设计未接 |
| 新建 | `POST /parent/leaves` | 重新提交 | 09 使用 |

**缺口**：

- `[GAP]` **标题**：契约无 `title`；设计标题需补或派生。
- `[GAP]` **提交人**：设计显示「妈妈」，契约详情无提交人关系字段（可能从当前家长推）。
- `[GAP]` **record key**：设计 `fever/cough/birthday` 是内容 key；生产用真实 `id`。
- `[GAP]` **审批备注**：契约有 `review_remark`，设计未展示；已同意/已拒绝是否展示需确认。
- `[GAP]` **重新提交**：设计用 `from=10&reason=` 预填；生产应按原请假 id 取详情预填。
- `[GAP]` **09 提交后跳转**：设计只 toast，生产应进本页或回 08。
- `[TBC]` **status=cancelled 参数**：契约 list filter 不含 cancelled；详情 `status` 是 0–3 还是字符串需对齐（设计用字符串）。
- `[TBC]` **撤回确认文案**：设计「撤回后审批会立即终止，如需请假要重新提交」；生产需确认 409/状态冲突处理。

## 9. 验收标准

- [ ] AC1：390×844 渲染，无横向溢出，0 console error / pageerror。
- [ ] AC2：待审批：状态卡、进度等待李老师、类型/日期/天数/事由/凭证、撤回申请。
- [ ] AC3：撤回确认后变已取消；08 卡同步；再进详情仍已取消；重新提交 → 09 预填。
- [ ] AC4：已同意/已拒绝：状态卡与进度正确，无动作。
- [ ] AC5：`state=cancelled` 优先于 `status=approved`；DemoState 回写优先 URL。
- [ ] AC6：record=cough/birthday 内容切换正确；生产用真实 id。
- [ ] AC7：无园长审批、确认截止、公开/积分/星星/排行；无「老师已阅」。

## 10. 待决 / TBC

| 编号 | 问题 | 影响 | 建议 |
|---|---|---|---|
| Q1 | 标题字段 | 头部 | 契约补 title 或派生 |
| Q2 | 提交人关系 | 进度 | 契约补 submitter/relation |
| Q3 | 审批备注 | 结果 | 明确是否展示 review_remark |
| Q4 | 重新提交预填 | 体验 | 按原 id 取详情 |
| Q5 | 撤回冲突 | 并发 | 定义 409/状态冲突 |
| Q6 | status 参数类型 | 路由 | 统一 0–3 或字符串 |

## 11. 证据

- DOM/状态：`docs/product/evidence/parent-10-leave-detail/{default,cancelled,approved,rejected}.json`
- 截图：同目录 `*.png`
- 源码：`parent-chosen/10-leave-detail/{app.js,index.html}`、`_shared/demo-state.js`
- 契约：`backend/api/api-parent/03-leave.md`
