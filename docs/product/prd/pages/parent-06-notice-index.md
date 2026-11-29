# 家长端 · 06 通知列表

> 设计：`docs/design-previews/2026-11-13-parent-dna-opendesign/parent-chosen/06-notice-index`
> 契约：`backend/api/api-parent/02-notice.md`
> 状态：P2 通知模块；设计基线 `design-v1.0.1` / `520152e`

## 1. 页面定位

家长查看园所通知的列表。v1 只做**已读 + 确认**：可筛选「全部 / 未读 / 待我确认」，点开通知阅读；需要回执的通知进入 07a 确认。不做报名、置顶、任务分类、确认截止或「N 位家长已读」的回执展示。

## 2. 入口与出口

| 类型 | 来源 / 目标 | 参数 | 说明 |
|---|---|---|---|
| 入口 | 01 首页快捷「通知」 | — | `nav.js` → 06 |
| 入口 | 01 首页「全部」动态 | — | `nav.js` → 06 |
| 入口 | 07 返回 | `from=06` 或缺省 | 07 默认回 06 |
| 出口 | 待确认通知卡 | — | → `07a-notice-confirm` |
| 出口 | 已确认通知卡 | `state=confirmed` | → `07a-notice-confirm?state=confirmed` |
| 出口 | 普通通知卡 | `notice=<key>` | → `07-notice-detail` |
| 出口 | 返回键 / 空态 CTA | — | → `01-home` |
| 出口 | 筛选 chip | `filter=all|unread|pending` | 本页内筛选，不改 URL |

## 3. 布局

- 状态栏 `10:20`；页头返回键 + 标题「通知」+ 孩子标识「乐乐 · 小一班」。
- 筛选行：全部 / 未读 / 待我确认（单选 chip）。
- 通知卡列表：分类标签、标题、摘要、作者、时间；需要确认的卡带「待我确认 / 已确认」徽标；未读有圆点。
- 筛选空态：标题 + 说明（「没有待我确认的通知」/「没有符合条件的通知」）。
- 列表空态：插画 + 「还没有通知」+ 「园所有新通知时会出现在这里」+「回到首页」。

不出现：搜索、置顶、报名入口、确认截止、任务筛选、回执统计。

## 4. 字段

| 区域 | 字段 | 设计示例 | 契约来源 | 状态 |
|---|---|---|---|---|
| 页头 | 孩子标识 | `乐乐 · 小一班` | `GET /parent/home/overview` / 当前孩子 | 已有 |
| 卡片 | 分类 | `通知` / `健康` 等 | `category` / `category_label` | 已有 |
| 卡片 | 标题 | `流感疫苗接种安排` | `title` | 已有 |
| 卡片 | 摘要 | `本周四上午社区卫生服务中心到园接种…` | `content_preview` | 已有 |
| 卡片 | 作者 | `王老师` / `李老师` / `园务办公室` | `creator.nickname` | 已有 |
| 卡片 | 时间 | `昨天 16:20` / `11 月 10 日` | `published_at` | 已有 |
| 卡片 | 确认徽标 | `待我确认` / `已确认` | `need_confirm` + `is_confirmed` | 已有 |
| 卡片 | 未读圆点 | 有 / 无 | `is_read` | 已有 |
| 卡片 | 附件数 | 设计未展示 | `attachments_count` | 契约有余，v1 不展示 |
| 筛选 | 全部/未读/待我确认 | 3 个 chip | `is_read` / `need_confirm` / `is_confirmed` | 部分；待我确认无直接 query |

## 5. 状态

| 状态 | 深链 | 表现 | 证据 |
|---|---|---|---|
| 默认 | `index.html` | 4 条通知；流感「待我确认」+ 未读点；其余已读/已确认 | `evidence/parent-06-notice-index/default.json` |
| 空列表 | `state=empty` | 「还没有通知」+ 回到首页 | `empty.json` |
| 待我确认筛选 | `filter=pending` | 仅流感一条；其余隐藏 | `filter-pending.json` |
| 已确认 | `state=confirmed` 或 `demo_state=notice.flu-vaccine=confirmed` | 流感卡变「已确认」、未读点消失、链接改 `07a?state=confirmed`；待我确认筛选为空 | `confirmed.json` |
| 筛选空态 | 筛选后 0 条 | 「没有待我确认的通知」/「没有符合条件的通知」+ 说明 | 源码 `app.js:87-102` |

> `state=confirmed` 是演示深链；生产以服务端 `is_confirmed` 为准。`demo_state` 只用于画廊跨页回写，不是生产接口。

## 6. 交互

| 动作 | 结果 | 目标 / 参数 | 状态保持 |
|---|---|---|---|
| 点「全部 / 未读 / 待我确认」 | 客户端筛选；chip 高亮；0 条显示筛选空态 | — | 否 |
| 点流感「待我确认」卡 | 打开确认页 | `07a-notice-confirm` | `DemoState.href` |
| 点流感「已确认」卡 | 打开确认页已确认态 | `07a-notice-confirm?state=confirmed` | `DemoState.href` |
| 点家长会卡 | 打开通知详情 | `07-notice-detail?notice=parent-meeting` | `DemoState.href` |
| 点运动会卡 | 打开通知详情 | `07-notice-detail` | `DemoState.href` |
| 点食谱卡 | 打开通知详情 | `07-notice-detail?notice=weekly-menu` | `DemoState.href` |
| 点返回 / 空态「回到首页」 | 回首页 | `01-home` | `DemoState.href` |

> 卡片是 `article[role=button]`，支持 Enter/Space；点击 handler 用捕获阶段并 `stopImmediatePropagation`，避免被 `nav.js` 二次改写。

## 7. 业务规则

1. **待我确认** = `need_confirm=true` 且 `is_confirmed=false`；包含未读和已读未确认。
2. **已确认** = `is_confirmed=true`；确认后从未读/待确认语义中移除。
3. **未读** = `is_read=false`；打开通知即已读，读态与确认态分离。
4. **v1 不做确认截止**：不渲染 `confirm_deadline`、不出现「已截止 / 逾期」。
5. **v1 不做报名**：普通通知卡只读；`07?variant=signup` 是 B/C 深链，不进 v1。
6. **不展示回执统计**：家长列表不显示「N 位家长已读/已确认」。
7. **A 页面不出现 public/star/points/draft**；不出现「老师已阅」。

## 8. 接口映射与缺口

| 能力 | 契约 | 关键字段 | 状态 |
|---|---|---|---|
| 通知列表 | `GET /parent/notices?category&is_read&page&page_size` | `id,category,category_label,title,content_preview,need_confirm,confirm_deadline,is_read,is_confirmed,attachments_count,creator.nickname,published_at` | 部分 |
| 通知详情 | `GET /parent/notices/:id` | 同上 + `content,read_at,attachments` | 07 使用 |
| 确认 | `PUT /parent/notices/:id/confirm` | `is_confirmed,confirmed_at` | 07a 使用 |
| 首页概览 | `GET /parent/home/overview` | 当前孩子 | 页头使用 |

**缺口**：

- `[GAP]` **待我确认筛选没有 query 参数**：契约只支持 `is_read=false`，不能表达 `need_confirm=true && is_confirmed=false`。生产要么加 `pending=true`/`is_confirmed=false` 参数，要么客户端过滤；分页下客户端过滤会漏数据。
- `[GAP]` **待确认 / 未读计数**：列表响应没有 `pending_count` / `unread_count`；如产品要在 chip 上显示数字，需要聚合字段。
- `[TBC]` `confirm_deadline` 契约存在但 v1 不渲染；接入时不得显示截止/逾期。
- `[TBC]` 通知卡 `notice=parent-meeting` / `weekly-menu` 是设计内容 key，生产应使用真实 `id`。
- `[TBC]` 分页：设计只展示 4 条，无分页器；生产 `page_size=20` 时是否加载更多需定义。
- `[TBC]` 家长会卡在设计中显示「已确认」但 `need_confirm=false`；需确认这是数据集特例还是渲染规则错误。

## 9. 验收标准

- [ ] AC1：390×844 渲染，无横向溢出，0 console error / pageerror。
- [ ] AC2：默认 4 条通知；流感「待我确认」+ 未读点；家长会「已确认」；运动会/食谱无确认徽标。
- [ ] AC3：全部 / 未读 / 待我确认三个筛选结果正确；待我确认只含流感；0 条显示筛选空态文案。
- [ ] AC4：流感待确认卡 → 07a；已确认卡 → 07a?state=confirmed；其余卡 → 07 对应 notice。
- [ ] AC5：`state=confirmed` / `demo_state` 回写后，流感卡变已确认、未读点消失、待我确认筛选为空。
- [ ] AC6：空态「回到首页」→ 01；返回键 → 01。
- [ ] AC7：无报名、置顶、确认截止、回执统计；无「原型/提案/接口/老师已阅」。
- [ ] AC8：卡片键盘可操作（Enter/Space）。

## 10. 待决 / TBC

| 编号 | 问题 | 影响 | 建议 |
|---|---|---|---|
| Q1 | 待我确认筛选参数 | 分页正确性 | 契约加 `pending=true` 或 `is_confirmed=false` |
| Q2 | chip 计数 | 体验 | 契约加 `pending_count` / `unread_count` |
| Q3 | 分页/加载更多 | 列表完整性 | 明确 page_size 与加载方式 |
| Q4 | 家长会「已确认」与 `need_confirm=false` | 数据一致性 | 核对夹具/渲染规则 |

## 11. 证据

- DOM/状态：`docs/product/evidence/parent-06-notice-index/{default,empty,filter-pending,confirmed}.json`
- 截图：同目录 `*.png`
- 源码：`parent-chosen/06-notice-index/{app.js,index.html}`、`_shared/nav.js`、`_shared/demo-state.js`
- 契约：`backend/api/api-parent/02-notice.md`
