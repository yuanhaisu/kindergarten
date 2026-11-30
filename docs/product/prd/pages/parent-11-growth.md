# 家长端 · 11 成长时光

> 设计：`docs/design-previews/2026-11-13-parent-dna-opendesign/parent-chosen/11-growth`
> 契约：`backend/api/api-parent/04-growth.md`
> 状态：P2 成长/相册模块；设计基线 `design-v1.0.2` / `eadbf0bd`

## 1. 页面定位

家长查看孩子在园的成长记录时间线（底部 tab 第 2 个）。首屏先给本学期统计与筛选，再按日期倒序展示记录；照片、老师寄语、点赞/评论都在卡片上可见。v1 不做积分、公开、排行榜。

## 2. 入口与出口

| 类型 | 来源 / 目标 | 参数 | 说明 |
|---|---|---|---|
| 入口 | 底部 tab「成长」 | — | 01/17/31 均可进入 |
| 入口 | 01 成长动态卡 | `record=tableware&from=01` | 直接进 12 |
| 出口 | 「成长相册」 | — | → `13-growth-album` |
| 出口 | 班级相册快捷 | — | → `15-album-index` |
| 出口 | 空态「看看班级相册」 | — | → `15-album-index` |
| 出口 | 记录卡 | — | **设计未接详情**；生产应进 12（`[GAP]`） |

## 3. 布局

- 状态栏 `10:20`；页头孩子标识 + 标题「成长时光」。
- 统计卡：`本学期` + `5 成长记录 / 12 照片 / 3 老师寄语` +「成长相册」入口。
- 筛选 chips：全部 / 本月 / 有照片 / 老师寄语 / 只看孩子。
- 时间线：日期分组（今天/昨天/日期），记录卡：标题、正文、照片网格、老师寄语、作者/时间、点赞/评论数。
- 底部「上拉加载更多」。
- 空态：`还没有成长记录 / 老师记录下孩子在园的瞬间后，会出现在这里。` +「看看班级相册」。
- 底部导航：首页/成长/接送/我的，成长当前。

## 4. 字段

| 区域 | 字段 | 设计示例 | 契约来源 | 状态 |
|---|---|---|---|---|
| 统计 | 记录数 | `5 成长记录` | 设计依赖 `stats.records` | `[GAP]` |
| 统计 | 照片数 | `12 照片` | `stats.photos` | `[GAP]` |
| 统计 | 老师寄语 | `3 老师寄语` | `stats.teacher_notes` | `[GAP]` |
| 记录 | 日期 | `今天 · 11 月 12 日` | `date` | 已有 |
| 记录 | 标题 | `第一次自己系好了鞋带` | 无标题字段（可由内容/首句派生） | `[GAP]` |
| 记录 | 正文 | 午睡起床后… | `content` | 已有 |
| 记录 | 照片 | 2 张 | `media[]` | 已有 |
| 记录 | 老师寄语 | 引用句 | 设计依赖 `teacher_note` | `[GAP]` |
| 记录 | 作者/时间 | `王老师 · 12:10` | `creator.nickname` / `created_at` | 已有 |
| 记录 | 点赞/评论 | `2 / 8` | `is_liked` / `comments_count`；`likes_count` 列表缺 | 部分 |
| 记录 | 范围 | `只看孩子` | `scope` + `media[].student_ids` | 已有 |
| 相册 | 入口 | `成长相册` | `album_summary`（设计依赖） | `[GAP]` |

## 5. 状态

| 状态 | 深链 | 表现 | 证据 |
|---|---|---|---|
| 默认 | `index.html` | 统计 5/12/3；5 条时间线；上拉加载更多 | `evidence/parent-11-growth/default.json` |
| 空态 | `?state=empty` | 空态 + 看看班级相册 | `empty.json` |
| 照片查看 | `?state=photo` | 打开照片查看器（1/7） | `photo.json` |

> 筛选是客户端状态；`?state=empty` 只用于画廊直链。

## 6. 交互

| 动作 | 结果 | 目标 / 参数 |
|---|---|---|
| 切筛选 | 全部/本月/有照片/老师寄语/只看孩子；列表即时过滤 | 本页 |
| 上拉加载更多 | 追加下一批记录；统计不变 | 本页 |
| 点照片 | 打开查看器；左右切换/关闭 | 本页 |
| 点「成长相册」 | 打开孩子全部照片 | `13-growth-album` |
| 点班级相册快捷 | 打开班级相册 | `15-album-index` |
| 点空态 CTA | 打开班级相册 | `15-album-index` |
| 点记录卡 | 设计未接详情 | `[GAP]` 应进 `12?id=<record>` |

## 7. 业务规则

1. **时间线**：按记录日期倒序；今天/昨天/日期分组；上拉加载更多不改变统计。
2. **筛选口径**：
   - 本月：`date` 在当前月；
   - 有照片：`media.length > 0`；
   - 老师寄语：`teacher_note` 非空；
   - 只看孩子：`scope=individual` 或 `media[].student_ids` 包含当前孩子。
3. **统计**：本学期记录/照片/老师寄语，与分页无关；不能按当前页计算。
4. **点赞/评论**：卡片显示点赞与评论数；点赞状态 `is_liked`；评论数 `comments_count`。
5. **照片查看**：媒体 `file_type=image|video`；视频显示时长。
6. **A 页面不出现积分/星星/公开/排行榜**；不出现「老师已阅」。

## 8. 接口映射与缺口

| 能力 | 契约 | 关键字段 | 状态 |
|---|---|---|---|
| 成长流 | `GET /parent/growth/feed?student_id&year&month&page&page_size` | `id,scope,date,content,media[],comments_count,is_liked,creator,created_at` | 部分 |
| 记录详情 | `GET /parent/growth/feed/:id` | 详情 + likes/comments | 12 使用 |
| 点赞/评论 | `POST/DELETE like`、`GET/POST comments` | `is_liked,likes_count,comments_count` | 12 使用 |
| 成长相册 | `GET /parent/growth/album?student_id&year&month` | 月度媒体 | 13 使用 |
| 班级相册 | `GET /parent/class-albums` | 相册元信息 | 15 使用 |

**缺口**：

- `[GAP]` **统计字段**：契约无 `stats {records,photos,teacher_notes}`；顶部统计无法计算。
- `[GAP]` **老师寄语**：契约无 `teacher_note`；「老师寄语」筛选与计数依赖它。
- `[GAP]` **列表点赞数**：feed 只有 `comments_count`/`is_liked`，没有 `likes_count`；卡片「2 / 8」中的 8 需补字段。
- `[GAP]` **卡片进详情**：设计记录卡不是链接；生产应支持 `12?id=<record>`。
- `[GAP]` **成长相册汇总**：`album_summary {photos,videos}` 是设计依赖，未实现；13 的 48/6 依赖它。
- `[TBC]` **标题**：契约无 `title`；设计标题可能由内容首句/教师标题派生，需明确。
- `[TBC]` **「本月」口径**：按记录日期还是创建时间；契约 `date` 为记录日期，建议按 `date`。
- `[TBC]` **视频播放**：设计只显示时长；是否内嵌播放未定义。

## 9. 验收标准

- [ ] AC1：390×844 渲染，无横向溢出，0 console error / pageerror。
- [ ] AC2：统计 5/12/3；5 条时间线；上拉加载更多。
- [ ] AC3：5 个筛选结果正确；老师寄语/只看孩子按契约字段过滤。
- [ ] AC4：点照片打开查看器；左右切换/关闭。
- [ ] AC5：成长相册 → 13；班级相册/空态 CTA → 15。
- [ ] AC6：记录卡在生产可进 12（设计稿当前未接，标 `[GAP]`）。
- [ ] AC7：无积分/星星/公开/排行榜；无「老师已阅」。

## 10. 待决 / TBC

| 编号 | 问题 | 影响 | 建议 |
|---|---|---|---|
| Q1 | stats 字段 | 顶部统计 | 契约补 `stats` |
| Q2 | teacher_note | 筛选/计数 | 契约补 `teacher_note` |
| Q3 | likes_count | 卡片数字 | feed 补 `likes_count` |
| Q4 | 记录卡进详情 | 核心导航 | 接 `12?id` |
| Q5 | 标题来源 | 卡片标题 | 明确 title/派生规则 |
| Q6 | 视频播放 | 体验 | 明确内嵌/跳转 |

## 11. 证据

- DOM/状态：`docs/product/evidence/parent-11-growth/{default,empty,photo}.json`
- 截图：同目录 `*.png`
- 源码：`parent-chosen/11-growth/{app.js,index.html}`、`_shared/nav.js`
- 契约：`backend/api/api-parent/04-growth.md`、`13-class-albums.md`
