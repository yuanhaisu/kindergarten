# 家长端 · 15 班级相册

> 设计：`docs/design-previews/2026-11-13-parent-dna-opendesign/parent-chosen/15-album-index`
> 契约：`backend/api/api-parent/13-class-albums.md`
> 状态：P2 成长/相册模块；设计基线 `design-v1.0.2` / `eadbf0bd`

## 1. 页面定位

家长查看当前孩子所在班级的已发布相册：本月精选 + 全部相册。v1 只做「我的孩子」可见范围；全班视图开关未在设计中展示。

## 2. 入口与出口

| 类型 | 来源 / 目标 | 参数 | 说明 |
|---|---|---|---|
| 入口 | 11 成长时光「班级相册」/ 空态 CTA | — | 从 11 进 |
| 入口 | 01 首页成长模块（如有） | — | 设计未直接链接 |
| 出口 | 相册卡 / 精选卡 | `album=<key>` | → `16-album-detail` |
| 出口 | 返回 | — | → `11-growth` |
| 出口 | 空态「回到首页」 | — | → `01-home` |

## 3. 布局

- 状态栏 `10:20`；页头返回键 + 标题「班级相册」+ 副行「小一班 · 共 7 个相册」。
- 本月精选：大卡（封面、标题、照片数/日期、本月精选标签）。
- 全部相册：2 列网格（封面、标题、照片数、日期）。
- 空态：`还没有相册 / 老师上传照片后会显示在这里` +「回到首页」。

## 4. 字段

| 区域 | 字段 | 设计示例 | 契约来源 | 状态 |
|---|---|---|---|---|
| 页头 | 班级 | `小一班` | 当前孩子班级 | 已有 |
| 页头 | 相册数 | `共 7 个相册` | `total` | 已有 |
| 精选 | 标题 | `秋日远足` | `title` | 已有 |
| 精选 | 照片数 | `32 张照片` | `visible_photo_count` / `photo_count` | 部分 |
| 精选 | 日期 | `10 月 24 日` | `album_date` | 已有 |
| 精选 | 封面 | 图片 | `cover_urls[]` | 已有 |
| 列表 | 标题 | `手工课` / `音乐课` … | `title` | 已有 |
| 列表 | 照片数 | `18 张照片` | `visible_photo_count` | 已有 |
| 列表 | 日期 | `11 月 6 日` | `album_date` | 已有 |
| 列表 | 分类 | 设计未展示 | `category_label` | 契约有余 |
| 全班视图 | 切换 | 设计未展示 | `classwide_enabled` | `[TBC]` |

## 5. 状态

| 状态 | 深链 | 表现 | 证据 |
|---|---|---|---|
| 默认 | `index.html` | 7 个相册；精选 1 + 网格 6 | `evidence/parent-15-album-index/default.json` |
| 空态 | `?state=empty` | 空态 + 回到首页 | `empty.json` |

## 6. 交互

| 动作 | 结果 | 目标 / 参数 |
|---|---|---|
| 点精选/相册卡 | 打开相册详情 | `16-album-detail?album=<key>` |
| 点返回 | 回 11 | `11-growth` |
| 点空态 CTA | 回首页 | `01-home` |

> 卡片是 `button`，通过 `data-href` 进入 16；`nav.js` 优先读取 `data-href`。

## 7. 业务规则

1. **可见范围**：默认 `scope=mine`，只展示当前孩子可见的照片；`cover_urls` 也只取可见照片前 3 张。
2. **只返回元信息**：列表不返回全量照片；详情才拉照片。
3. **排序**：`album_date DESC, id DESC`。
4. **全班视图**：`classwide_enabled=true` 时才显示切换；设计未展示，`[TBC]`。
5. **A 页面不出现公开/积分/星星/排行**；不出现「老师已阅」。

## 8. 接口映射与缺口

| 能力 | 契约 | 关键字段 | 状态 |
|---|---|---|---|
| 相册列表 | `GET /parent/class-albums?page&page_size&student_id&scope` | `id,title,category,category_label,album_date,photo_count,visible_photo_count,cover_urls,total,classwide_enabled` | 已有 |
| 相册详情 | `GET /parent/class-albums/:id` | `photos[]` 等 | 16 使用 |

**缺口**：

- `[GAP]` **精选标记**：设计有「本月精选」，契约无 `featured`/`pinned` 字段；需补或由前端按规则选。
- `[GAP]` **相册 key**：设计 `album=autumn-hike` 是内容 key；生产用真实 `id`。
- `[TBC]` **全班视图**：`classwide_enabled` 契约有，设计未展示切换；v1 是否支持需确认。
- `[TBC]` **分页**：设计 7 个相册一屏；契约 page_size 20，无分页器。
- `[TBC]` **封面口径**：`cover_urls` 最多 3 张；设计精选只用 1 张封面，需明确取第 1 张。

## 9. 验收标准

- [ ] AC1：390×844 渲染，无横向溢出，0 console error / pageerror。
- [ ] AC2：默认 7 个相册；精选 1 + 网格 6；标题/照片数/日期正确。
- [ ] AC3：点任意卡 → 16 对应 `album`；返回 11；空态 → 01。
- [ ] AC4：封面只展示当前孩子可见照片；不出现他人孩子照片。
- [ ] AC5：无公开/积分/星星/排行；无「老师已阅」。

## 10. 待决 / TBC

| 编号 | 问题 | 影响 | 建议 |
|---|---|---|---|
| Q1 | 精选标记 | 本月精选 | 契约补 featured/pinned 或明确规则 |
| Q2 | 真实 id vs key | 详情 | 生产用 `id` |
| Q3 | 全班视图 | 功能边界 | 明确 v1 是否支持 |
| Q4 | 分页 | 完整性 | 明确加载更多 |
| Q5 | 封面取第几张 | 视觉 | 明确 cover_urls[0] |

## 11. 证据

- DOM/状态：`docs/product/evidence/parent-15-album-index/{default,empty}.json`
- 截图：同目录 `*.png`
- 源码：`parent-chosen/15-album-index/{app.js,index.html}`、`_shared/nav.js`
- 契约：`backend/api/api-parent/13-class-albums.md`
