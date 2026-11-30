# 家长端 · 30 消息

> 设计：`docs/design-previews/2026-11-13-parent-dna-opendesign/parent-chosen/30-messages`
> 契约：`backend/api/api-common.md`（消息）、`backend/api/api-parent/01-home.md`
> 状态：P2 档案与设置模块；设计基线 `design-v1.0.2` / `eadbf0bd`

## 1. 页面定位

站内消息收件箱：按全部/系统/老师筛选、未读计数、全部已读、消息详情 sheet；任务发布/回应卡深链 22，通知确认卡深链 07a，成长/园长消息深链对应页面。

## 2. 入口与出口

| 类型 | 来源 / 目标 | 参数 | 说明 |
|---|---|---|---|
| 入口 | 31 我的「消息」 | — | nav.js 已接 |
| 出口 | 待确认消息行 | — | → `07a-notice-confirm` |
| 出口 | 任务发布/回应卡 | `task=<id>&state=...&child=...` | → `22-tasks-detail` |
| 出口 | 成长记录消息 | — | → `11-growth` |
| 出口 | 返回 | — | 浏览器 history |
| 出口 | 空态「回到首页」 | — | 设计绑定 history.back（缺陷） |

## 3. 布局

- 状态栏 `10:20`；页头返回键。
- 标题「消息」+ 孩子 chip（`乐乐 · 小一班`）+ 未读计数（`5 条未读`）。
- 筛选：全部 / 系统 / 老师；本组未读 +「全部已读」。
- 消息列表：头像、发送人、徽标（待我确认/老师回应/任务）、未读点、时间、摘要。
- 任务发布/回应卡注入在「李老师 09:24」之后。
- 列表尾：`已显示全部消息`。
- 空态：插画 +「暂时没有新消息」+「老师和园所的消息会出现在这里」+「回到首页」。
- 详情 sheet：标题、关闭、头像/发送人/时间、正文段落。

## 4. 字段

| 区域 | 字段 | 设计示例 | 契约来源 | 状态 |
|---|---|---|---|---|
| 页头 | 孩子 | 乐乐 · 小一班 | 孩子上下文 | 设计 |
| 页头 | 未读总数 | 5 条未读 | `GET /common/messages/unread-count` `total` | 已有 |
| 筛选 | 全部/系统/老师 | 3 项 | `type` 7 类 | `[GAP]` 映射 |
| 行 | 发送人 | 王老师 / 系统 / 园长 | 无 | `[GAP]` |
| 行 | 头像 | 王/李/系统图标 | 无 | `[GAP]` |
| 行 | 徽标 | 待我确认/老师回应/任务 | 无 | `[GAP]` |
| 行 | 时间 | 刚刚 / 09:24 / 昨天 16:40 | `created_at` | 已有；需格式化 |
| 行 | 摘要 | 提醒你确认… | `title` / `content` | 部分 |
| 详情 | 正文段落 | 2 段 | `content` | 部分 |
| 详情 | 时间 | 今天 09:24 | `created_at` | 已有 |
| 任务卡 | 任务 id/状态 | `task=...&state=...` | `reference_id` / `action_path` | 部分 |

## 5. 状态

| 状态 | 操作 | 表现 | 证据 |
|---|---|---|---|
| 默认 | 打开页面 | 8 条消息；5 条未读；含任务发布/回应卡 | `evidence/parent-30-messages/default.json` |
| 空态 | `?state=empty` | 插画 + 暂时没有新消息 + 回到首页 | `empty.json` |
| 详情 | `?state=detail` | 李老师消息 sheet；该行未读消失，总数 4 | `detail.json` |
| 朵朵 | `?child=duoduo` | 孩子 chip 变朵朵；任务卡换成朵朵的；其余消息仍是乐乐 | `duoduo.json` |

## 6. 交互

| 动作 | 结果 | 目标 / 参数 |
|---|---|---|
| 点筛选 | 过滤行；更新本组未读；分隔线重算 | 本页 |
| 点消息行（有 `data-href`） | 先标已读，再跳转 | 07a / 22 / 11 |
| 点消息行（无 `data-href`） | 标已读 + 打开详情 sheet | 本页 |
| 点「全部已读」 | 全部标已读，计数归零 | `PUT /common/messages/read-all` |
| 关闭 sheet / Esc | 关闭，焦点回原行 | 本页 |
| 点返回 | 浏览器返回 | 上一页 |
| 空态「回到首页」 | 设计执行 history.back（不是首页） | 缺陷 |

## 7. 业务规则

1. **打开即已读**：打开详情或跳转前先 `PUT /common/messages/:id/read`；未读计数同步减少。
2. **全部已读**：`PUT /common/messages/read-all`；设计按全部类型，契约可选 `type`。
3. **筛选映射**：设计「系统/老师」两类；契约有 `notice/leave/pickup/growth/album/task/system` 七类，老师消息没有独立 type，需定义映射（如非 system 归老师）。
4. **任务卡**：发布卡深链 22 的 pending 态，回应卡深链 responded 态；`taskId` 必须带，且多孩要带 `student_id`/child。
5. **待确认卡**：直接进 07a，不在消息 sheet 里重复确认；确认后徽标转「已确认」（demo_state）。
6. **多孩子**：设计 `child=duoduo` 只替换任务卡与孩子 chip，普通消息仍是乐乐的；生产必须整个收件箱按当前孩子隔离，不能混展示。
7. **分页**：契约 `page_size=20`；设计一次渲染 8 条并写「已显示全部」，无加载更多。
8. **空态 CTA**：「回到首页」必须真的回 01；设计绑定的是 history.back，属实现缺陷。
9. **A 页面**不出现公开/积分/星星/排行；不出现「老师已阅」。

## 8. 接口映射与缺口

| 能力 | 契约 | 关键字段 | 状态 |
|---|---|---|---|
| 消息列表 | `GET /common/messages` | `type,is_read,page,page_size` → `list{id,type,title,content,reference_id,action_path,is_read,created_at}` | 已有 |
| 未读数 | `GET /common/messages/unread-count` | `total,by_type` | 已有 |
| 单条已读 | `PUT /common/messages/:id/read` | `id` | 已有 |
| 全部已读 | `PUT /common/messages/read-all` | 可选 `type` | 已有 |
| 发送人/头像/徽标 | 无 | — | `[GAP]` |
| 详情正文 | `content` 单字段 | — | 部分 |

**缺口**：

- `[GAP]` **发送人/头像/徽标**：契约消息没有 sender、avatar、badge 字段；设计有王老师/李老师/园长、头像和「待我确认/老师回应/任务」徽标。
- `[GAP]` **筛选映射**：设计「系统/老师」两类，契约 7 个 type；老师消息无独立 type，映射未定义。
- `[GAP]` **详情正文**：契约只有 `content` 一个字符串；设计详情是多段正文，列表摘要是另一段文案。
- `[GAP]` **待确认徽标**：契约无「待我确认」状态字段；需由 `reference_id`/业务状态推导或补字段。
- `[GAP]` **多孩子隔离**：设计只换任务卡；契约列表无 `student_id`/child 过滤参数，收件箱可能混孩子。
- `[TBC]` **分页**：设计无加载更多；契约 20/页。
- `[TBC]` **空态 CTA**：设计文案「回到首页」但绑 history.back；生产必须回 01。
- `[TBC]` **时间格式**：契约 ISO 时间；设计「刚刚/09:24/昨天/11-10」需客户端格式化。
- `[TBC]` **未读计数口径**：设计页头总数含全部孩子；多孩子时应按当前孩子还是账号全局未定。

## 9. 验收标准

- [ ] AC1：390×844 渲染，无横向溢出，0 console error / pageerror。
- [ ] AC2：默认 8 条消息、5 条未读；任务发布/回应卡在正确位置。
- [ ] AC3：筛选全部/系统/老师正确过滤并更新本组未读。
- [ ] AC4：点无语义 href 的消息打开详情 sheet，行未读消失、总数减一。
- [ ] AC5：点待确认卡进 07a；点任务卡进 22 对应 task/state；点成长消息进 11。
- [ ] AC6：全部已读后计数归零、按钮禁用。
- [ ] AC7：空态文案完整；生产 CTA 必须回 01（设计现状为缺陷）。
- [ ] AC8：`child=duoduo` 任务卡与 chip 切换；生产整个列表按孩子隔离。
- [ ] AC9：无公开/积分/星星/排行；无「老师已阅」。

## 10. 待决 / TBC

| 编号 | 问题 | 影响 | 建议 |
|---|---|---|---|
| Q1 | 发送人/头像/徽标 | 信息完整 | 契约补字段 |
| Q2 | 筛选映射 | 交互 | 定义 type→系统/老师 |
| Q3 | 详情正文 | 阅读 | 补正文/段落字段 |
| Q4 | 多孩子隔离 | 正确性 | 列表补 student 过滤 |
| Q5 | 分页 | 数据量 | 补加载更多 |
| Q6 | 空态 CTA | 导航 | 修 handler 回 01 |
| Q7 | 未读口径 | 计数 | 明确按孩子/账号 |

## 11. 证据

- DOM/状态：`docs/product/evidence/parent-30-messages/{default,empty,detail,duoduo}.json`
- 截图：同目录 `*.png`
- 源码：`parent-chosen/30-messages/{app.js,index.html,task-messages.js}`、`_shared/nav.js`
- 契约：`backend/api/api-common.md`（消息）、`backend/api/api-parent/01-home.md`
