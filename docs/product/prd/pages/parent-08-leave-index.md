# 家长端 · 08 请假记录

> 设计：`docs/design-previews/2026-11-13-parent-dna-opendesign/parent-chosen/08-leave-index`
> 契约：`backend/api/api-parent/03-leave.md`
> 状态：DNA B 生产实现已完成；真实 DevTools evidence pending；设计基线 `design-v1.0.2` / `eadbf0bd`

## 1. 页面定位

家长查看孩子的请假记录，按状态筛选，进入详情或新建请假。v1 只做提交/撤回/查看审批结果；不做园长审批、不做确认截止。

## 2. 入口与出口

| 类型 | 来源 / 目标 | 参数 | 说明 |
|---|---|---|---|
| 入口 | 01 首页快捷「请假」 | — | `nav.js` → 08 |
| 入口 | 10 请假详情返回 | — | 回 08 |
| 入口 | 09 新建请假返回 | — | 回 08 |
| 出口 | 新建 / 空态「新建请假」 | — | → `09-leave-create` |
| 出口 | 请假卡 | `id=<leave_id>` | → `10-leave-detail` |
| 出口 | 返回 | — | → `01-home` |

## 3. 布局

- 状态栏 `10:20`；页头返回键 + 孩子标识 + 标题「请假」+ 「新建」。
- 统计：顶部两格为全量 `stats.all` 与 `stats.approved`，不随筛选变化。
- 筛选 chips：全部 / 待审批 / 已同意 / 已拒绝。
- 请假卡：类型、日期范围/天数、事由（兼任卡片标题）、提交时间、状态标签。
- 底部：`共 N 条请假记录`。
- 空态：`还没有请假记录 / 需要请假时，提前在这里提交申请` +「新建请假」。
- 筛选空态：`没有<筛选项>的请假记录` + 清除筛选。

## 4. 字段

| 区域 | 字段 | 设计示例 | 契约来源 | 状态 |
|---|---|---|---|---|
| 统计 | 次数 | `3 次` / `已同意 2 次` | `stats.all/approved` | 已有；全量两格 |
| 卡片 | 类型 | `病假` / `事假` | `leave_type_label` | 已有 |
| 卡片 | 日期/天数 | `11 月 13 日 · 1 天` | `start_date/end_date/days` | 已有 |
| 卡片 | 标题 | `因发烧请假一天` | `reason` 派生 | 已有；不新增契约字段 |
| 卡片 | 事由摘要 | 凌晨烧到 38.4℃… | `reason` | 并入卡片标题，不重复展示 |
| 卡片 | 提交时间 | `提交于 11 月 12 日 08:20` | `created_at` | 已有 |
| 卡片 | 状态 | `待审批` / `已同意` / `已拒绝` / `已取消` | `status_label` | 已有 |
| 卡片 | 审批人 | 设计未展示 | `reviewer.nickname` | 列表不展示 |

## 5. 状态

| 状态 | 深链 | 表现 | 证据 |
|---|---|---|---|
| 默认 | `index.html` | 3 条：待审批/已同意/已同意；统计 3/2/已同意 | `evidence/parent-08-leave-index/default.json` |
| 空态 | `?state=empty` | 空态 + 新建请假 | `empty.json` |
| 筛选空 | 客户端 | `没有<筛选项>的请假记录` + 清除筛选 | 源码 `app.js:74-82` |
| 撤回回写 | 从详情返回 | `onShow` 重新拉取列表，对应卡显示「已取消」 | 页面测试 |

## 6. 交互

| 动作 | 结果 | 目标 / 参数 |
|---|---|---|
| 切筛选 | 全部/待审批/已同意/已拒绝；0 条显示筛选空态 | 本页 |
| 点新建 / 空态 CTA | 打开新建请假 | `09-leave-create` |
| 点卡片 | 打开请假详情 | `10-leave-detail?id=<leave_id>` |
| 点返回 | 回 01 | `01-home` |

## 7. 业务规则

1. **状态标签**：待审批 / 已同意 / 已拒绝 / 已取消；撤回后详情与列表一致，返回列表通过 `onShow` 刷新。
2. **筛选**：全部/待审批/已同意/已拒绝；没有「已取消」筛选 chip，已取消只在全部里出现。
3. 顶部两格使用 `stats.all` 与 `stats.approved`，不随筛选或分页变化。专属端仅统计本人为本园当前在读孩子提交的申请，切换孩子须重新获取列表和统计。共享端沿用本园申请人范围。
4. **日期/天数**：显示开始–结束与天数；单日只显示一个日期。
5. **v1 不做园长审批**：审批人只到班级老师；不展示园长节点。
6. **A 页面不出现公开/积分/星星/排行**；不出现「老师已阅」。

## 8. 接口映射与缺口

| 能力 | 契约 | 关键字段 | 状态 |
|---|---|---|---|
| 请假列表 | `GET /parent/leaves?student_id&status&page&page_size` | `id,leave_type,leave_type_label,reason,start_date,end_date,days,status,status_label,reviewer,created_at` | 已有 |
| 统计 | `GET /parent/leaves` → `stats` | `all,approved` | 已有 |
| 详情 | `GET /parent/leaves/:id` | 详情 | 10 使用 |

**已收口**：

- 卡片标题直接使用 `reason`，不新增 `title` 字段。
- 统计使用 `stats.all` 与 `stats.approved` 两格，切换筛选不改变统计。两名在读孩子各有一单时，专属端切换前后总数都为 1，列表只展示对应申请。
- 已取消记录只在「全部」中出现，不新增已取消 chip。
- 生产导航使用真实请假 `id`，不使用原型内容 key。
- 首屏请求 `page_size=50`，在已加载记录内做状态筛选。
- 列表不展示审批人；审批人只在详情时间线展示。

## 9. 验收标准

- [ ] AC1：390×844 渲染，无横向溢出，0 console error / pageerror。
- [ ] AC2：默认 3 条；类型/日期/天数/标题/事由/提交时间/状态正确。
- [ ] AC3：全部/待审批/已同意/已拒绝筛选正确；0 条显示筛选空态并可清除。
- [ ] AC4：卡片 → 10 对应真实 id；新建/空态 → 09；返回 → 01。
- [ ] AC5：撤回回写后对应卡变「已取消」，返回列表刷新后与详情一致。
- [ ] AC6：无园长审批、无公开/积分/星星/排行；无「老师已阅」。
- [ ] AC7：default/empty/error 使用 DNA B 组件与 token；真实点击证据待归档。

## 10. 已决问题

| 编号 | 问题 | 影响 | 建议 |
|---|---|---|---|
| Q1 | 卡片标题 | 列表可读性 | 使用 `reason` 派生，不新增字段 |
| Q2 | 统计映射 | 顶部数字 | 使用 all/approved 两格 |
| Q3 | 已取消筛选 | 筛选完整性 | 只在「全部」展示 |
| Q4 | record key vs id | 详情 | 生产统一用真实 id |
| Q5 | 分页/审批人 | 列表 | 50 条前端筛选；不展示审批人 |

## 11. 证据

- DOM/状态：`docs/product/evidence/parent-08-leave-index/{default,empty}.json`
- 截图：同目录 `*.png`
- 源码：`parent-chosen/08-leave-index/{app.js,index.html}`、`_shared/nav.js`、`_shared/demo-state.js`
- 契约：`backend/api/api-parent/03-leave.md`
- 页面测试：`parent/tests/leave-pages.test.mjs`（setup + SSR；不等于 DevTools runtime evidence）
