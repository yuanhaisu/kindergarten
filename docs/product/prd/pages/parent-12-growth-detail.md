# 家长端 · 12 成长详情

> 设计：`docs/design-previews/2026-11-13-parent-dna-opendesign/parent-chosen/12-growth-detail`
> 契约：`backend/api/api-parent/04-growth.md`
> 状态：P2 成长/相册模块；设计基线 `design-v1.0.2` / `eadbf0bd`

## 1. 页面定位

一条成长记录的详情：正文、老师的观察、家人的回应（评论）、点赞与评论输入。家长从首页成长动态或成长时光进入；v1 不做公开、积分、排行。

## 2. 入口与出口

| 类型 | 来源 / 目标 | 参数 | 说明 |
|---|---|---|---|
| 入口 | 01 首页成长动态卡 | `record=tableware&from=01` | 餐具记录变体 |
| 入口 | 11 成长时光记录卡 | `id=<record>`（**设计未接**） | 生产应进本页 |
| 出口 | 返回 | `from=01` → 01；否则 11 | 保留来源 |
| 出口 | 点赞 / 评论 | — | 本页 |

## 3. 布局

- 状态栏 `10:20`；页头返回键 + 标题「成长时光」。
- 记录头：眉题 `09:20 · 教室门口` / `今天 · 11 月 12 日 · 王老师`；标题；正文多段。
- 「老师的观察」卡片：老师补充观察。
- 「家人的回应 2 条」：家长评论 + 老师回复；时间。
- 底部动作：已赞 8 / 评论 2；评论输入框。
- 无照片区（当前记录无图）；有图时按 media 渲染。

## 4. 字段

| 区域 | 字段 | 设计示例 | 契约来源 | 状态 |
|---|---|---|---|---|
| 记录头 | 日期/地点 | `今天 · 11 月 12 日` / `教室门口` | `date` / 无地点字段 | 部分；地点 `[GAP]` |
| 记录头 | 老师 | `王老师` | `creator.nickname` | 已有 |
| 记录头 | 标题 | `第一次自己系好了鞋带` | 无 `title` 字段 | `[GAP]` |
| 正文 | `content` | 午睡起床后… | `content` | 已有 |
| 观察 | 文字 | 他今天愿意多试几次… | 无 `teacher_note` | `[GAP]` |
| 回应 | 评论列表 | 妈妈 12:30 / 王老师 13:02 | `GET comments` | 已有 |
| 回应 | 条数 | `2 条` | `comments_count` | 已有 |
| 点赞 | 状态/数量 | `已赞 8` | `is_liked` / `likes_count` | 已有 |
| 评论 | 输入 | 输入框 | `POST comments` | 已有 |
| 变体 | `record=tableware` | 餐具记录内容 | 设计内容 map；生产用 id | `[TBC]` |

## 5. 状态

| 状态 | 深链 | 表现 | 证据 |
|---|---|---|---|
| 默认（系鞋带） | `index.html` | 正文 + 老师观察 + 2 条回应 + 已赞 8 / 评论 2 | `evidence/parent-12-growth-detail/default.json` |
| 餐具记录 | `?record=tableware&from=01` | 标题/正文替换为「乐乐主动帮小朋友分餐具」 | 源码 `app.js:39-52` |
| 点赞切换 | 点击 | `已赞 8` ↔ `点赞 9`（本地） | 源码 |
| 新增评论 | 提交 | 评论数 +1，追加到列表 | 源码 |

> `record=` 是设计内容 key，不是契约 id；生产按记录 id 取详情。

## 6. 交互

| 动作 | 结果 | 目标 / 参数 |
|---|---|---|
| 点返回 | `from=01` → 01；否则 11 | 保留来源 |
| 点「已赞/点赞」 | 本地切换；计数 ±1 | `POST/DELETE /parent/growth/feed/:id/like` |
| 输入评论并提交 | 追加评论；条数 +1 | `POST /parent/growth/feed/:id/comments` |
| 查看评论 | 2 条示例 | `GET /parent/growth/feed/:id/comments` |

## 7. 业务规则

1. **点赞**：`is_liked` 控制已赞/点赞；计数以服务端返回为准，本地乐观更新需回滚。
2. **评论**：评论按时间升序；家长与老师回复都在同一列表；提交后计数 +1。
3. **老师的观察**：与正文分开展示；当前契约无 `teacher_note`，需补字段。
4. **家人的回应**：即评论，不是独立“家庭回应”实体。
5. **A 页面不出现公开/积分/星星/排行**；不出现「老师已阅」。

## 8. 接口映射与缺口

| 能力 | 契约 | 关键字段 | 状态 |
|---|---|---|---|
| 记录详情 | `GET /parent/growth/feed/:id` | `id,date,content,media,likes_count,comments_count,is_liked,creator,related_students` | 部分 |
| 点赞 | `POST/DELETE /parent/growth/feed/:id/like` | `is_liked,likes_count` | 已有 |
| 评论列表 | `GET /parent/growth/feed/:id/comments` | `list,total,has_more` | 已有 |
| 发评论 | `POST /parent/growth/feed/:id/comments` | `content` | 已有 |

**缺口**：

- `[GAP]` **标题**：契约无 `title`；设计标题需由内容/教师标题派生。
- `[GAP]` **老师的观察**：契约无 `teacher_note`；设计单独卡片。
- `[GAP]` **地点**：`09:20 · 教室门口` 无字段。
- `[GAP]` **11 → 12 入口**：11 记录卡未接详情；生产需 `12?id=<record>`。
- `[TBC]` **`record=tableware`**：设计内容 key；生产用真实记录 id。
- `[TBC]` **评论分页**：契约 `has_more`；设计只展示 2 条，生产需加载更多。
- `[TBC]` **评论输入**：设计有输入框；生产需登录/敏感词/失败态。

## 9. 验收标准

- [ ] AC1：390×844 渲染，无横向溢出，0 console error / pageerror。
- [ ] AC2：默认展示正文、老师观察、2 条回应、已赞 8 / 评论 2。
- [ ] AC3：`record=tableware&from=01` 显示餐具记录；返回 01。
- [ ] AC4：点赞切换计数 ±1；评论提交后条数 +1。
- [ ] AC5：无照片时不渲染空照片区；有 media 时正常展示。
- [ ] AC6：无公开/积分/星星/排行；无「老师已阅」。

## 10. 待决 / TBC

| 编号 | 问题 | 影响 | 建议 |
|---|---|---|---|
| Q1 | 标题字段 | 记录头 | 契约补 `title` 或明确派生 |
| Q2 | teacher_note | 观察卡片 | 契约补字段 |
| Q3 | 地点 | 眉题 | 契约补 `location` 或删地点 |
| Q4 | 11→12 导航 | 核心入口 | 记录卡接 `12?id` |
| Q5 | 评论分页/输入 | 体验 | 补加载更多与失败态 |

## 11. 证据

- DOM/状态：`docs/product/evidence/parent-12-growth-detail/default.json`
- 截图：同目录 `default.png`
- 源码：`parent-chosen/12-growth-detail/app.js`、`_shared/demo-state.js`
- 契约：`backend/api/api-parent/04-growth.md`
