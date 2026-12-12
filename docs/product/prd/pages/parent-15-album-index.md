# 家长端 · 15 班级相册

> 设计：`docs/design-previews/2026-11-13-parent-dna-opendesign/parent-chosen/15-album-index`
> 契约：`backend/api/api-parent/13-class-albums.md`
> 状态：A03/#305 已实现 DNA B 与严格解析；真实运行时证据 pending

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
| 全班视图 | 不展示切换 | G1 起班内共享常开；`scope=all` 仅保留给旧客户端 | 已有 |

## 5. 状态

| 状态 | 深链 | 表现 | 证据 |
|---|---|---|---|
| 默认 | `index.html` | 7 个相册；精选 1 + 网格 6 | `evidence/parent-15-album-index/default.json` |
| 空态 | `?state=empty` | 空态 + 回到首页 | `empty.json` |
| expired-readonly | 模块到期 | 历史相册仍可打开；显示到期只读提示与「联系园所管理员」入口；续费后恢复 | A03 逻辑测试；⏳ 真实点击 |

## 6. 交互

| 动作 | 结果 | 目标 / 参数 |
|---|---|---|
| 点精选/相册卡 | 打开相册详情 | `16-album-detail?album=<key>` |
| 点返回 | 回 11 | `11-growth` |
| 点空态 CTA | 回首页 | `01-home` |
| 点到期提示「联系园所管理员」 | 打开班级信息，查看老师联系方式 | `25-class` |

> 卡片是 `button`，通过 `data-href` 进入 16；`nav.js` 优先读取 `data-href`。

## 7. 业务规则

1. **可见范围**：默认 `scope=mine`，只展示当前孩子可见的照片；`cover_urls` 也只取可见照片前 3 张。
2. **只返回元信息**：列表不返回全量照片；详情才拉照片。
3. **排序**：`album_date DESC, id DESC`。
4. **全班视图**：G1 起班内共享常开；旧 `classwide_enabled=false` 视为开启。DNA B 页面不展示切换，固定 `scope=mine`。
5. **A 页面不出现公开/积分/星星/排行**；不出现「老师已阅」。
6. **到期只读**：历史相册保持可读，提供「联系园所管理员」入口；不在家长端伪造支付或续费流程。

## 8. 接口映射与缺口

| 能力 | 契约 | 关键字段 | 状态 |
|---|---|---|---|
| 相册列表 | `GET /parent/class-albums?page&page_size&student_id&scope` | `id,title,category,category_label,album_date,photo_count,visible_photo_count,cover_urls,total,classwide_enabled` | 已有 |
| 相册详情 | `GET /parent/class-albums/:id` | `photos[]` 等 | 16 使用 |

**已收口**：

- 精选取当前可见列表第一本；生产使用真实 `id`，不使用设计内容 key。
- 封面只取 `cover_urls[0]`，分页保留「加载更多」。
- 全班视图不展示切换；G1 共享语义由服务端保证。
- 严格当前孩子解析与 expired-readonly 已实现。

**待验收**：390×844 视觉、0 console/pageerror、真实点击与续费恢复证据。

## 9. 验收标准

- [ ] AC1：390×844 渲染，无横向溢出，0 console error / pageerror。
- [ ] AC2：默认 7 个相册；精选 1 + 网格 6；标题/照片数/日期正确。
- [ ] AC3：点任意卡 → 16 对应真实 `id`；返回 11；空态 → 01。
- [ ] AC4：封面只展示当前孩子可见照片；不出现他人孩子照片。
- [ ] AC5：无公开/积分/星星/排行；无「老师已阅」。
- [ ] AC6：到期只读仍可打开历史相册；「联系园所管理员」进入班级信息；续费后提示消失。

## 10. 已决问题

| 编号 | 结论 |
|---|---|
| Q1 | 精选取当前可见列表第一本 |
| Q2 | 生产使用真实相册 `id` |
| Q3 | DNA B 固定 `scope=mine`，不展示全班切换 |
| Q4 | 保留分页与加载更多 |
| Q5 | 精选封面取 `cover_urls[0]` |

## 11. 证据

- DOM/状态：`docs/product/evidence/parent-15-album-index/{default,empty}.json`
- 截图：同目录 `*.png`
- 源码：`parent-chosen/15-album-index/{app.js,index.html}`、`_shared/nav.js`
- 契约：`backend/api/api-parent/13-class-albums.md`
