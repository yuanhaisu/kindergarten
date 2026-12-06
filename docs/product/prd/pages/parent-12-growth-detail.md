# 家长端 · 12 成长详情

> 设计：`docs/design-previews/2026-11-13-parent-dna-opendesign/parent-chosen/12-growth-detail`
> 契约：`backend/api/api-parent/04-growth.md`、`backend/api/api-parent/01-home.md`
> 状态：P2 成长/相册模块；B 视觉已迁移，真实点击验收 PASS

## 1. 页面定位

一条成长记录的详情：展示老师的记录、当日状态、照片/视频与家人的回应，支持点赞、评论、回复和评论分页。家长从首页成长动态或成长时光进入；v1 不做公开、积分、排行。

## 2. 入口与出口

| 类型 | 来源 / 目标 | 参数 | 说明 |
|---|---|---|---|
| 入口 | 01 首页成长动态卡 | `id=<record>` | 使用真实成长记录 id |
| 入口 | 11 成长时光记录卡 | `id=<record>` | 使用真实成长记录 id |
| 出口 | 返回 | — | 使用微信原生返回栈，不按 `from` 重写来源 |
| 出口 | 点赞 / 评论 | — | 留在本页 |

> 原型参数 `record=tableware` 与 `from=01` 不是生产路由，不采用。

## 3. 布局

- 原生导航标题「成长时光」，保留微信原生返回行为。
- 首张当前筛选照片作为 220px hero，圆角使用 DNA card token；hero 左上角只显示 `created_at` 的本地时刻。
- 其余照片为两列正方形画廊；视频保持全宽并显示原生控件。
- 记录元信息使用日期/日分组与发布者；无 hero 时在元信息旁显示时刻，确保生产时间信息不丢失。
- 正文直接排在 bone 背景上；表现标签为 sage 行内高亮，不做胶囊按钮。
- 早餐/午餐/午睡/情绪为紧凑四列发丝线状态条；徽章、相关孩子保留 DNA 语义色。
- 「家人的回应」评论卡展示服务端顶层评论数、头像/首字兜底、关系标签与一层回复。
- 固定底部动作条展示「已赞/点赞 + 服务端数量」与「评论 + 顶层评论数」。
- 评论通过底部 Sheet 输入，标题「写一句回应」，支持回复上下文、取消、发送和失败保留。
- 照片预览为当前筛选结果内的 DNA 风格弹层，可上一张/下一张。
- 无照片时不渲染 hero、画廊或空媒体容器。

## 4. 字段

| 区域 | 字段 | 契约来源 | 生产表现 |
|---|---|---|---|
| 记录元信息 | 日期/发布者 | `date` / `creator.nickname` / `creator.avatar` | 展示；发布者头像失败时显示名字首字 |
| 记录元信息 | 时刻 | `created_at` | hero 存在时显示在 hero 芯片，否则显示在元信息旁 |
| 正文 | `content` | `content` | 展示，保留换行 |
| 当日状态 | 早餐/午餐/午睡/情绪 | `breakfast_rating` / `lunch_rating` / `nap_duration` / `morning_mood` | 四列展示；缺项显示「—」 |
| 表现 | `performance_tags` | `performance_tags` | sage 行内高亮 |
| 徽章 | `badge` | `badge` | 按 `color_kind` 使用 DNA marigold/blue 语义色 |
| 相关孩子 | `related_students` | `related_students` | 仅个体记录有值时展示 |
| 媒体 | `media` | `media` | 图片/视频、孩子点名标识、预览与签名 URL 刷新 |
| 回应 | 评论列表 | `GET comments` | `root_total` 计数，顶层分页，回复随顶层返回 |
| 点赞 | 状态/数量 | `is_liked` / `likes_count` | 以服务端返回为准 |
| 评论 | 输入/回复 | `POST comments` | 不采用原型 120 字上限与字数计数器 |
| 契约缺失 | `title` / `location` / `teacher_note` | 无 | 无条件隐藏，不派生、不 mock |

## 5. 状态

| 状态 | 触发条件 | 表现 |
|---|---|---|
| 首屏加载 | 详情/首屏评论请求中 | 静态 DNA 骨架，无无限动画，不显示动作条 |
| 加载失败 | 首次详情或评论请求失败 | DNA 错误态与重试 |
| 非法 id | 路由缺少有效 `id` | DNA 错误态，不请求详情/评论 |
| 无媒体 | `media=[]` | 不渲染 hero、画廊或媒体容器 |
| 筛选为空 | 班级记录默认只看当前孩子但无匹配媒体 | 提示并允许「看全部」恢复 |
| 无评论 | `root_total=0` | DNA 空态与「写第一条评论」 |
| 评论加载更多 | `has_more=true` | 追加下一页；失败保留已加载内容与游标，可重试同一页 |
| 评论发送中 | 请求未返回 | 发送按钮禁用，Sheet 保持 |
| 评论发送失败 | 请求失败 | 保留输入与 Sheet，不清空回复上下文 |
| 评论发送成功 | 请求成功 | 关闭 Sheet，重取已加载页并保留分页 |

## 6. 交互

| 动作 | 结果 | 目标 / 参数 |
|---|---|---|
| 点返回 | 返回原生上一页 | 微信原生返回栈 |
| 点照片 | 打开当前筛选照片预览 | 本地预览索引映射筛选后的 `photos` 数组 |
| 点上一张/下一张 | 在筛选结果内翻页；首张禁用上一张、末张禁用下一张，预览不循环 | 本地预览状态 |
| 点「只看我的孩子/看全部」 | 仅切换展示筛选，不改服务端数据 | 班级记录按当前 `student_id` 过滤；个体记录绕过 |
| 点「已赞/点赞」 | 单飞请求，以服务端布尔值与计数更新 | `POST/DELETE /parent/growth/feed/:id/like` |
| 点「评论」或「写第一条评论」 | 打开评论 Sheet 并聚焦输入 | 本地 Sheet 状态 |
| 点「回复」 | 打开 Sheet 并显示回复上下文 | `parent_id=<comment id>` |
| 点发送 | 提交评论/回复，成功后关闭 Sheet | `POST /parent/growth/feed/:id/comments` |
| 点加载更多 | 追加下一页顶层评论 | `GET /parent/growth/feed/:id/comments?page=N&page_size=20` |
| 媒体 URL 过期 | 只刷新详情媒体与作者头像，不重置评论/点赞 | `GET /parent/growth/feed/:id` |

## 7. 业务规则

1. **孩子筛选**：班级记录默认 `onlyMine=true`，只展示 `student_ids` 包含当前孩子的媒体；个体记录不做筛选。缺少当前孩子时先通过 overview 自愈，失败则退化为看全部且不显示筛选。
2. **媒体预览**：hero 是筛选后第一张照片，画廊是其余照片；预览索引始终相对筛选后的照片数组。
3. **签名 URL**：媒体错误刷新只更新 `media` 与 `creator`，保留已加载评论页、评论游标和当前点赞状态。
4. **点赞**：不做本地乐观翻转；双击只发一个请求；缺少布尔 `is_liked` 视为失败；数量只采用服务端返回值。
5. **评论计数**：标题与动作条使用 `root_total`，不是已加载数组长度。
6. **评论分页**：页大小固定 20，分页只作用于顶层；加载更多追加；发布后重取已加载的所有页，失败时保留输入。
7. **评论回复**：只展示一层回复；关系标签复用共享关系枚举，教师/无关系字段使用 sage 头像色调。
8. **契约缺口**：`title`、`location`、`teacher_note` 保持隐藏；不采用原型 `record=tableware`、`from=01`、本地点赞和 120 字上限。
9. **授权与鉴权**：继续使用现有 `requestWithAuth` 与 401/403 行为，不新增 entitlement gate 或裸请求路径。

## 8. 接口映射与缺口

| 能力 | 契约 | 关键字段 | 状态 |
|---|---|---|---|
| 当前孩子自愈 | `GET /parent/home/overview` | `current_student.id` | 已有 |
| 记录详情 | `GET /parent/growth/feed/:id` | `id,date,created_at,content,media,creator,related_students,badge,target_type` | 已有 |
| 点赞/取消 | `POST/DELETE /parent/growth/feed/:id/like` | `is_liked,likes_count` | 已有 |
| 评论列表 | `GET /parent/growth/feed/:id/comments` | `list,root_total,has_more` | 已有 |
| 发评论/回复 | `POST /parent/growth/feed/:id/comments` | `content,parent_id` | 已有 |

**当前无生产契约缺口**。原型独有字段、路由与交互均按上文明确不采用。

## 9. 验收标准

- [ ] AC1：390×844 渲染，无横向溢出，0 console error / pageerror。
- [ ] AC2：默认展示正文、当日状态、标签、徽章、相关孩子、筛选后 hero/画廊/视频与发布时间。
- [ ] AC3：`title`、`location`、`teacher_note` 即使出现在 fixture 中也不渲染。
- [ ] AC4：班级媒体按当前孩子过滤，个体记录绕过；无孩子自愈失败回退看全部；看全部可恢复媒体。
- [ ] AC5：点赞双击单飞，服务端布尔值与计数获胜；缺失布尔值或失败不翻转本地状态。
- [ ] AC6：评论使用 `root_total`，页大小 20；加载更多追加，失败重试同一页；发布后重取已加载页。
- [ ] AC7：评论 Sheet 支持打开/关闭、回复上下文、禁用态；成功关闭，失败保留输入与 Sheet；无 120 字上限。
- [ ] AC8：媒体签名 URL 刷新后，已加载两页评论与游标保持不变。
- [ ] AC9：无媒体不渲染空媒体容器；筛选为空可看全部恢复。
- [ ] AC10：保留原生导航标题与返回栈，不采用 `record=tableware` / `from=01`。

## 10. 待决 / TBC

| 编号 | 问题 | 影响 | 建议 |
|---|---|---|---|
| Q1 | 真实点击验收 | 发布门禁 | 已验收 PASS；证据见 §11 与 fix-round-2 runtime-summary |

## 11. 证据

- 设计源：`parent-chosen/12-growth-detail/index.html`、`styles.css`、`app.js`
- 自动化回归：`parent/tests/growth-detail-page.test.mjs`
- 契约：`backend/api/api-parent/04-growth.md`、`backend/api/api-parent/01-home.md`
- 真实点击证据：PASS；见 `docs/design-previews/2026-10-25-full-redesign/_shared/impl-reviews/parent-dna-wave2-growth-detail.md` 与 `.claude/runs/parent-dna-wave2/growth-detail/fix-round-2/evidence/runtime-summary.json`
