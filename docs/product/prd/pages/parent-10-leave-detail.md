# 家长端 · 10 请假详情

> 设计：`docs/design-previews/2026-11-13-parent-dna-opendesign/parent-chosen/10-leave-detail`
> 契约：`backend/api/api-parent/03-leave.md`
> 状态：DNA B 生产实现已完成；真实 DevTools evidence pending；设计基线 `design-v1.0.2` / `eadbf0bd`

## 1. 页面定位

一条请假申请的详情：状态卡、审批进度、请假信息、事由、就医凭证，以及待审批时的撤回、已取消时的重新提交。v1 只有班级老师审批，没有园长节点，也没有确认截止。

## 2. 入口与出口

| 类型 | 来源 / 目标 | 参数 | 说明 |
|---|---|---|---|
| 入口 | 08 请假卡 | `id=<leave_id>` | 病假/事假/其他 |
| 入口 | 09 提交成功后（生产） | — | 返回 08 列表，不直接进入详情 |
| 出口 | 返回 | — | → `08-leave-index` |
| 出口 | 撤回申请 | — | 本页确认 sheet → 已取消 |
| 出口 | 已取消「重新提交」 | `from=10&reason=...` | → `09-leave-create` |

## 3. 布局

- 状态栏 `10:20`；页头返回键 + 孩子标识 + 标题「请假详情」。
- 标题：由 `reason` 首个句子派生 + `11 月 13 日 · 病假`。
- 状态卡：待审批 / 已同意 / 已拒绝 / 已取消 + 说明。
- 审批进度：提交申请（时间）→ 等待/已同意/未通过/申请已取消。
- 信息区：类型、开始、结束、天数。
- 请假事由：多段文本。
- 就医凭证：2 张（缩略图）。
- 底部动作：待审批「撤回申请」；已取消「重新提交」；已同意/已拒绝无动作。

## 4. 字段

| 区域 | 字段 | 设计示例 | 契约来源 | 状态 |
|---|---|---|---|---|
| 标题 | 标题 | `因发烧请假一天` | `reason` 首个句子派生 | 已有；不新增契约字段 |
| 标题 | 日期/类型 | `11 月 13 日 · 病假` | `start_date` + `leave_type_label` | 已有 |
| 状态 | 状态 | `待审批` / `已同意` / `已拒绝` / `已取消` | `status_label` | 已有 |
| 状态 | 说明 | `已提交 2 小时，等待老师审批。` | 设计文案 | 设计 |
| 进度 | 提交 | `11 月 12 日 08:20` | `created_at` | 已有；不伪造提交人 |
| 进度 | 审批 | `等待李老师审批` / `李老师已同意` / `未通过` | `reviewer.nickname` + `status` | 已有 |
| 进度 | 审批时间 | 审批完成 | `reviewed_at` | 已有 |
| 信息 | 类型/开始/结束/天数 | 病假 / 11 月 13 日 / 11 月 13 日 / 1 天 | `leave_type_label/start_date/end_date/days` | 已有 |
| 事由 | 文本 | 凌晨乐乐发烧… | `reason` | 已有 |
| 凭证 | 张数/图片 | `2 张` | `attachments[]` | 已有；真实预览/保存/重试 |
| 审批备注 | 备注 | 设计未展示 | `review_remark` | 契约有余 |

## 5. 状态

| 状态 | 深链 | 表现 | 证据 |
|---|---|---|---|
| 待审批 | `index.html` | 状态卡待审批；进度等待李老师；撤回申请 | `evidence/parent-10-leave-detail/default.json` |
| 已取消 | `?state=cancelled` | 状态卡已取消；进度申请已取消；重新提交 | `cancelled.json` |
| 已同意 | `?record=fever&status=approved` | 状态卡已同意；进度李老师已同意；无动作 | `approved.json` |
| 已拒绝 | `?record=fever&status=rejected` | 状态卡已拒绝；进度李老师未通过；无动作 | `rejected.json` |
| 撤回回写 | 从详情返回 | `onShow` 刷新列表，对应卡显示「已取消」 | 页面测试 |
| 加载错误 | 请求失败 | DNA 错误态 + 重试 | 页面测试 |
| 附件错误 | 页面故障注入 | 预览失败显示错误与「重新加载」；刷新当前凭证签名 | 页面测试 |

> 状态以详情接口数字 `0–3` 为准；生产不使用原型 `state/status/record` 参数覆盖真实数据。

## 6. 交互

| 动作 | 结果 | 目标 / 参数 |
|---|---|---|
| 点「撤回申请」 | 打开确认 sheet；确认后状态变已取消 | `PUT /parent/leaves/:id/cancel?student_id` |
| 撤回成功 | 本地状态变「已取消」；返回 08 后刷新为同一状态 | `PUT /parent/leaves/:id/cancel?student_id` |
| 点「重新提交」 | 打开新建请假，预填原事由 | `09?from=10&reason=...` |
| 点返回 | 回 08；无历史时回到请假列表 | `08-leave-index` |
| 点凭证 | 打开真实附件大图 | `attachments[].file_url` |
| 点保存 | 下载当前凭证并写入相册；失败可重试 | `uni.downloadFile` / `uni.saveImageToPhotosAlbum` |
| 已同意/已拒绝 | 只读，无动作 | — |

## 7. 业务规则

专属端查看和撤销都带当前在读孩子的 `student_id` 查询参数。申请人即使有两名在读孩子，也不能在一个孩子的上下文内查看、修改或撤销另一个孩子的申请。跨孩子的申请按不存在处理，不显示原事由和凭证。

1. **状态机**：待审批 → 已同意 / 已拒绝 / 已取消；只有待审批可撤回。
2. **撤回即终态**：撤回后状态变 `cancelled`；不得再审批；需重新提交。
3. **状态来源**：列表与详情都以接口数字状态与标签为准，不使用原型参数覆盖。
4. **无园长审批**：审批人只到班级老师；不展示园长节点。
5. **审批时效**：通常 4 小时内回复；不展示确认截止。
6. **已取消可重提**：状态统一为「已取消」，文案为「你已撤回这次请假，如需请假请重新提交。」；重新提交会带入原事由，可修改后提交。
7. **就医凭证**：只渲染详情接口真实 `attachments`；预览失败时重新拉取详情刷新当前签名，保留图片索引，失败可显式重试。
8. **A 页面不出现公开/积分/星星/排行**；不出现「老师已阅」。

## 8. 接口映射与缺口

| 能力 | 契约 | 关键字段 | 状态 |
|---|---|---|---|
| 请假详情 | `GET /parent/leaves/:id?student_id` | `leave_type,leave_type_label,reason,start_date,end_date,days,attachments,status,status_label,reviewer,reviewed_at,review_remark,created_at` | 已有 |
| 撤回 | `PUT /parent/leaves/:id/cancel?student_id` | 响应 `status=3,status_label=已取消` | 已有 |
| 修改 | `PUT /parent/leaves/:id?student_id` | 仅待审批可改 | 设计未接 |
| 新建 | `POST /parent/leaves?student_id` | 重新提交 | 09 使用 |

**已收口**：

- 标题由 `reason` 首个句子派生，不新增 `title` 字段。
- 提交人关系字段不存在时不伪造「妈妈」，只展示提交时间。
- 生产导航使用真实请假 `id`，不使用原型内容 key。
- 已同意/已拒绝时展示真实 `review_remark`。
- 重新提交使用详情接口原数据预填 `from/type/start/end/reason`。
- 09 提交成功后回请假列表；本页从列表真实 id 进入。
- 详情状态以接口数字 `0–3` 为准，列表与详情统一标签。
- 撤回确认文案与取消态、重提引导一致；409/状态冲突由 http 层提示并保持原状态。

## 9. 验收标准

- [ ] AC1：390×844 渲染，无横向溢出，0 console error / pageerror。
- [ ] AC2：待审批：状态卡、进度等待李老师、类型/日期/天数/事由/凭证、撤回申请。
- [ ] AC3：撤回确认后变已取消；08 卡同步；再进详情仍已取消；重新提交 → 09 预填。
- [ ] AC4：已同意/已拒绝：状态卡与进度正确，无动作。
- [ ] AC5：详情状态以接口为准，不被原型 URL 参数覆盖。
- [ ] AC6：生产使用真实请假 id，列表与详情日期、状态同源。
- [ ] AC7：无园长审批、确认截止、公开/积分/星星/排行；无「老师已阅」。
- [ ] AC8：就医凭证使用真实 `attachments`，支持预览、保存、签名刷新与失败重试。
- [ ] AC9：default/cancelled/error 使用 DNA B 组件与 token；真实点击证据待归档。

## 10. 已决问题

| 编号 | 问题 | 影响 | 建议 |
|---|---|---|---|
| Q1 | 标题字段 | 头部 | 使用 reason 首句派生 |
| Q2 | 提交人关系 | 进度 | 无字段不伪造，仅展示时间 |
| Q3 | 审批备注 | 结果 | 已同意/已拒绝展示真实备注 |
| Q4 | 重新提交预填 | 体验 | 按原 id 取详情预填 |
| Q5 | 撤回冲突 | 并发 | 保持原状态并提示后端原因 |
| Q6 | status 参数类型 | 路由 | 统一使用接口数字 0–3 |

## 11. 证据

- DOM/状态：`docs/product/evidence/parent-10-leave-detail/{default,cancelled,approved,rejected}.json`
- 截图：同目录 `*.png`
- 源码：`parent-chosen/10-leave-detail/{app.js,index.html}`、`_shared/demo-state.js`
- 契约：`backend/api/api-parent/03-leave.md`
- 页面测试：`parent/tests/leave-pages.test.mjs`（setup + SSR；不等于 DevTools runtime evidence）
