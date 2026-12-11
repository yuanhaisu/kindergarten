# 06 成长记录列表 · 原型说明

> baseline 功能页，不计 DNA v1。#316 已补 default/empty/error/expired-readonly 自动化回归；真实交互与视觉证据 pending #326，未标记 functional-pass。

## 这一页验证什么

把「翻记录」做成可收窄的时间线：按日期分组，日期和幼儿可叠加筛；每条卡片一眼能判断
**有没有照片、给谁、是否已发布、有没有待确认建议**，卡片整体可点。
有待确认建议的整卡直接落到 07 的照片面板，省掉「进详情再找建议」的一跳。成长记录到期后
按 ADR-0015「停写保读」降级：顶部解释 + 联系园长，列表仍可翻看。

## 状态（`?state=`）

| 状态 | 文件 | 说明 |
| --- | --- | --- |
| `default`（无参数） | `preview.png` | 8 条记录 / 6 个日期组，日期与幼儿均未筛选 |
| `empty` | `preview-empty.png` | 列表 0 条；筛选条隐藏；文案「点右下角，写下第一条。」，页内不再放按钮 |
| `error` | 生产页状态 | 首次加载失败显示错误卡与重试；已有内容的刷新失败保留原列表 |
| `filter-date` | `preview-filter-date.png` | 日期=今天（11-20），剩 3 条；日期 chip 激活 |
| `filter-child` | `preview-filter-child.png` | 幼儿=乐乐，剩 1 条；幼儿 chip 激活 |
| `noresult` | `preview-noresult.png` | 日期=11-18 + 幼儿=乐乐 → 0 条；显示清除筛选 |
| `expired` | `preview-expired.png` | 8 条仍可读；右下 FAB 变暗（`aria-disabled`）；顶部到期说明 + 联系园长 |

交互态另存：`preview-date-sheet.png`（日期面板）、`preview-child-sheet.png`（幼儿面板）、
`preview-list-lower.png`（11-19 起的下半段，含待确认建议 / 纯文字 / 多图计数）。

## 交互

1. **日期 chip** → 底部日期面板。面板里每个日期的条数会先应用当前幼儿筛选，避免出现
   「写着 1 条、选完 0 条」；0 条的行仍然可选，选完由 no-result 态解释，而不是偷偷藏掉。
2. **幼儿 chip** → 28 名幼儿 + 全部幼儿的 chips；选中后只保留该幼儿的个别记录（班级记录
   不冒充某个幼儿的记录）。
3. 日期 + 幼儿按 AND 叠加；「清除」回到全部；无结果时给出「换一个日期或幼儿试试」。
4. **卡片 / 详情** → 整卡与右下 `详情 ›` 都真实跳到
   `../07-growth-detail/index.html?id=<id>&from=06`；`pending_suggestions_count > 0` 的
   卡片再带 `&state=photo-suggestions`，落地即打开照片面板处理建议。点击 / Enter / Space
   等价。8 个 id 与 07 的 mock 记录一一对应；`from=06` 让 07 的返回动作回到本页。
5. **写记录** → 唯一入口是右下 52px FAB，真实跳到 `../01-growth-create/index.html`；
   页头写按钮与空态按钮均已移除。到期态下 FAB 变暗并标 `aria-disabled`，点击只解释
   「已到期，联系园长后可继续记录」，不跳转、不改状态；列表仍可翻看（停写保读）。
6. 面板：scrim / X / Escape 关闭；打开后焦点进入面板，关闭后回到触发 chip；Tab 在面板内循环。
7. 返回 / 联系园长 → 只给 toast，不伪造跳转或消息。

## API 对齐

生产页：`teacher/src/pages/growth/index.vue`；契约：`backend/api/api-teacher/06-growth.md`。

- **列表**：`GET /teacher/growth/logs?date=YYYY-MM-DD&page=1&page_size=20`。契约的 `date`
  是真实参数，日期筛选直接映射；本页的 8 条 < page_size 20，所以没有 load-more。
- **字段**：`date / content / performance_tags / media_preview / likes_count /
  comments_count / related_students_count / pending_suggestions_count / sync_to_feed /
  target_type / creator / created_at`。卡片上的「1 张照片」= `media_preview.length`；
  「已发布」= `sync_to_feed`；「3 条待确认建议」= `pending_suggestions_count`；
  赞/评论取 `likes_count / comments_count`。
- **已读**：成长记录不做已读，卡片不出现「已读」，契约也不需要 `read_count`；家长回应
  以评论 / 点赞表达。
- **建议计数不回写**：`pending_suggestions_count` 是服务端字段。07 里处理完建议后，
  原型不跨页回写 06，返回列表仍显示原数字；生产应在 07 处理成功后让列表重新拉取或
  由 07 返回时携带最新计数。
- **幼儿筛选是契约缺口**：契约没有按幼儿筛的参数，生产页在本地筛；列表响应也只有
  `related_students_count`，没有姓名。本页卡片上的「给乐乐」和筛选用的
  `101→乐乐 / 102→朵朵 / 104→果果 / 106→安安 / 108→悦悦` 是
  `_shared/mock-data.json` 叙事里的 **prototype-only 映射**，不是列表字段。接入时要么补
  `related_students` 的 id/姓名，要么在详情页补查；不要把这份映射当成契约。
- **到期只读**：`GET /common/entitlements` 已按模块返回 active/grace/expired/unpurchased 与 read_only；生产页消费同一状态，到期保留列表与详情阅读，只禁新增/编辑。原型 `expired` 仍保留作视觉对照。
- **缩略图**：契约给短时效签名 `thumb_url`；原型统一用 `.photo-sample`「示例照片」占位，
  多图用 `+N` 表达，不假装已加载真实图片。
- **班级口径**：`小一班 · 28 名幼儿`、`共 8 条` 取自 mock 的 class / growth.total；顶部
  副标题不随筛选变化，筛选结果数放在列表摘要行。

## 刻意不做 / 已知差异

- 原型不做 load-more；生产已实现首屏 loading、首次 error/retry 与刷新失败保留已加载内容。load-more 仍不在本票范围。
- 不接真实网络、上传、鉴权、推送；无暗色模式、无桌面断点。卡片跳转只带 `id`、
  `from=06`，有待确认建议时再加 `state=photo-suggestions`，不带详情数据；07 自行从
  mock 取记录。
- 空态指「整个列表为空」；某一天为空由日期筛选 + no-result 态表达。
- 面板是页内实现。README 约定「sheet 出现 2+ 页再晋升」，本页不提前抽到 `_shared`。
- 本页不新增 token，不动共享 CSS；画廊与 README 已在本轮统一更新。

## 验证

- `.claude/runs/teacher-dna/06-growth-index/check.mjs`：**202 项** DOM / 交互检查通过。
  覆盖六个 `?state=` 直链、日期/幼儿筛选、跨筛选的日期条数、面板焦点与关闭、组合无结果、
  清除筛选、整卡 / `详情 ›` / Enter / Space 跳到 07 对应 `?id=&from=06`（104 额外带
  `state=photo-suggestions`）、页面无「已读」「追加」、104 的「3 条待确认建议」与
  `pending_suggestions_count` 一致、FAB-only 写入口与目标页、空态无页内按钮、到期 FAB
  变暗与停留提示（列表仍可进 07）、命中区（`elementFromPoint` 探 52px FAB 与 44px chip）、
  无横向溢出、画布色 `rgb(244, 240, 231)`、无卡片阴影、零 console error。
- 截图 9 张（6 个状态 + 3 个交互态），均为 390×844、`--dsf 1`。
- `impeccable detect` 已跑：10 条提示全部来自仓库根旧 `DESIGN.md`（橙色体系）与本批次 DNA v1 的差异
  （骨白/松绿、Geist + Instrument Serif、44px 胶囊），属 README 已登记的已知误报，不据此改动。
  人工复核未发现 P0/P1；待 Wave 1 接分页时需把日期面板改成日期选择器/后端日期面，否则只能筛已加载记录。
- AI 视觉复核：T01b #136 夹具已合入 `cfac008`（`scripts/dna-review/` 在 HEAD）；本轮只做回归 check，未单独重跑本页视觉评审，不冒充通过。
- #316 baseline 回归：`teacher/tests/growth-pages.test.mjs` 的 `TC-NEW-TGR-0015` 覆盖 default/empty/error/expired-readonly；真实交互、截图与 reviewer/mcp-vision 证据 pending #326，本页保持 `functional-pending`，不计 DNA。
