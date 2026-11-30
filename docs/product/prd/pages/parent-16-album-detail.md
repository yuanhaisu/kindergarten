# 家长端 · 16 相册详情

> 设计：`docs/design-previews/2026-11-13-parent-dna-opendesign/parent-chosen/16-album-detail`
> 契约：`backend/api/api-parent/13-class-albums.md`
> 状态：P2 成长/相册模块；设计基线 `design-v1.0.2` / `eadbf0bd`

## 1. 页面定位

班级相册的详情：标题、日期/张数、相册说明、照片网格与照片查看器。家长只看当前孩子可见的照片；不展示老师端字段。

## 2. 入口与出口

| 类型 | 来源 / 目标 | 参数 | 说明 |
|---|---|---|---|
| 入口 | 15 班级相册卡 / 精选卡 | `album=<key>` | 设计内容 key |
| 出口 | 返回 | — | → `15-album-index` |
| 出口 | 照片查看器 | — | 本页 dialog |

## 3. 布局

- 状态栏 `10:20`；页头返回键 + 标题「班级相册」。
- 相册头：标题「秋日远足」+ `32 张照片 · 10 月 24 日`。
- 相册说明：2–3 行文字（含行内高亮）。
- 照片网格：3–4 列方形 tile。
- 照片查看器：全屏 dialog，显示 `照片 1 / 32` + 相册标题 + 关闭。

## 4. 字段

| 区域 | 字段 | 设计示例 | 契约来源 | 状态 |
|---|---|---|---|---|
| 相册头 | 标题 | `秋日远足` | `title` | 已有 |
| 相册头 | 照片数 | `32 张照片` | `visible_photo_count` / `photo_count` | 部分 |
| 相册头 | 日期 | `10 月 24 日` | `album_date` | 已有 |
| 说明 | 文字 | 秋游那天… | 无 `description` 字段 | `[GAP]` |
| 网格 | 照片 | 32 张 tile | `photos[]` | 已有 |
| 网格 | 顺序 | 老师创建时的 `sort_num, id` | `photos[]` 顺序 | 已有 |
| 查看器 | 计数 | `照片 1 / 32` | 客户端 | 设计 |
| 查看器 | 大图 | 原图 | `photos[].file_url` | 已有 |
| 查看器 | 标题 | 相册标题 | `title` | 已有 |

## 5. 状态

| 状态 | 深链 | 表现 | 证据 |
|---|---|---|---|
| 默认（秋日远足） | `index.html` | 32 张照片；说明；网格 | `evidence/parent-16-album-detail/default.json` |
| 其他相册 | `?album=craft/music/birthday/sports/garden/lunch` | 标题/张数/说明替换 | 源码 `ALBUMS` |
| 查看器打开 | 点照片 | 大图 + `照片 N / 32`；关闭 | 源码 `app.js` |

> 未知 `album` 回落 `autumn-hike`；查看器只支持关闭，无左右滑动（设计未做 `[TBC]`）。

## 6. 交互

| 动作 | 结果 | 目标 / 参数 |
|---|---|---|
| 点照片 tile / Enter | 打开查看器 | 本页 dialog |
| 点关闭 / 遮罩 / Esc | 关闭查看器；焦点回到 tile | 本页 |
| 点返回 | 回 15 | `15-album-index` |

## 7. 业务规则

1. **可见照片**：只返回当前 `student_id` / `scope=mine` 可见的照片；不能展示他人孩子照片。
2. **顺序**：按老师创建时的 `sort_num, id`；过滤只删减，不改变相对顺序。
3. **照片数**：显示 `visible_photo_count`（当前可见），不是 `photo_count`（总照片数）。
4. **查看器**：`photos[].file_url` 为 1 小时签名 URL；过期重拉。
5. **不展示老师端字段**：不返回 `file_id`、`students` 等。
6. **A 页面不出现公开/积分/星星/排行**；不出现「老师已阅」。

## 8. 接口映射与缺口

| 能力 | 契约 | 关键字段 | 状态 |
|---|---|---|---|
| 相册详情 | `GET /parent/class-albums/:id?student_id&scope` | `id,title,category,category_label,album_date,photo_count,visible_photo_count,photos[]` | 部分 |
| 照片 URL | 同上 | `file_url,thumb_url,width,height` | 已有 |

**缺口**：

- `[GAP]` **相册说明**：设计有 2–3 行说明，契约详情无 `description`/`note`。
- `[GAP]` **album key vs id**：设计 `album=autumn-hike` 是内容 key；生产用真实 `id`。
- `[TBC]` **照片查看器左右切换**：设计只有关闭；是否补上一张/下一张需确认。
- `[TBC]` **照片分页/懒加载**：设计 32 张一屏；契约详情一次返回可见照片，大相册需确认性能。
- `[TBC]` **保存/下载**：设计未提供；是否需要长按保存需确认。
- `[TBC]` **空相册**：可见照片 0 时的空态未设计。

## 9. 验收标准

- [ ] AC1：390×844 渲染，无横向溢出，0 console error / pageerror。
- [ ] AC2：默认显示标题、`32 张照片 · 10 月 24 日`、说明、网格。
- [ ] AC3：点照片打开查看器；显示 `照片 N / 32`；关闭/遮罩/Esc 可关。
- [ ] AC4：切换 `album=craft/music/...` 显示对应标题/张数/说明。
- [ ] AC5：只展示当前孩子可见照片；不出现他人照片或老师端字段。
- [ ] AC6：返回 15；无公开/积分/星星/排行；无「老师已阅」。

## 10. 待决 / TBC

| 编号 | 问题 | 影响 | 建议 |
|---|---|---|---|
| Q1 | 相册说明 | 详情文案 | 契约补 `description` |
| Q2 | 真实 id | 导航 | 生产用 `id` |
| Q3 | 查看器左右切换 | 体验 | 补上一张/下一张 |
| Q4 | 大相册性能 | 加载 | 明确分页/懒加载 |
| Q5 | 保存/下载 | 功能 | 明确是否支持 |
| Q6 | 空相册 | 边界 | 补空态 |

## 11. 证据

- DOM/状态：`docs/product/evidence/parent-16-album-detail/default.json`
- 截图：同目录 `default.png`
- 源码：`parent-chosen/16-album-detail/app.js`、`index.html`
- 契约：`backend/api/api-parent/13-class-albums.md`
