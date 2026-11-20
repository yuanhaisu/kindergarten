# 08 通知列表 · 原型说明

## 这一页验证什么

在 390×844 的一屏里验证「**看通知 → 看已读 → 找到没读的家长 → 提醒**」：把产品说的「发了不知道谁看到」落成一条可核实的闭环。列表先回答「哪条需要我处理」，详情 sheet 再回答「谁读了、谁没读、要不要再提醒」。

不验证：发布流程（03 页）、模板、真实分页、真实网络请求、家长端回执。

## 状态（`?state=`）

| 状态 | 文件 | 说明 |
| --- | --- | --- |
| `default` | `preview.png` | 6 条通知：3 条已发布、1 条草稿、1 条定时、1 条已撤回；概览 `6 / 3 / 56%`；202 有 1 个附件 |
| `empty` | `preview-empty.png` | 0 条：概览 `0 / 0 / —`，空态 `还没有通知` + `发通知` |
| `filter-empty` | `preview-filter-empty.png` | 已发布 + 作业：0 条，`没有符合条件的通知` + `清除筛选`；概览仍显示全量 `6 / 56%` |
| `detail-sheet` | `preview-sheet.png` | 202 详情 sheet：活动 / 已发布 / 小一班 · 11月18日 09:00 · 王老师；21 已读 / 7 未读 / 18 已确认；75%；1 个附件 |
| `read-status-sheet` | `preview-read-status.png` | 202 详情 + 未读名单展开：`未读家长（7）`，示例只列 `糖糖爸爸` |
| `remind-success` | `preview-remind.png` | 同上，提醒后：按钮 `已提醒 · 刚刚`，动作行下方内联 `已提醒未读家长（原型示例）`（不再用 toast 盖住动作行） |
| `error` | `preview-error.png` | 列表读取失败：概览与筛选隐藏，`通知没有加载出来` + `重试` |

未知的 `?state=` 回落到 `default`。

## 交互

1. **状态 / 类型筛选**：客户端筛当前 6 条；列表头从 `共 6 条` 变为 `3 条 / 共 6 条`；筛到 0 条时显示筛选空态，`清除筛选` 同时复位两组 chip。
2. **点通知卡** → 打开详情 sheet：焦点落到关闭键；`Escape`、背景遮罩、关闭键都能退出，退出后焦点回到刚才的通知卡。
3. **查看未读家长 / 收起未读家长**：未读名单在详情 sheet 内展开，不另起一层（与生产页一致）。
4. **再次提醒** → 动作行下方出现内联 `已提醒未读家长（原型示例）`，按钮变 `已提醒 · 刚刚`；再次打开同一条会复位为 `再次提醒`。
5. **草稿 / 定时 / 已撤回**：草稿动作只有 `继续编辑`，定时只有 `编辑定时`，已撤回无动作；三者都不显示已读统计，只给一行状态说明。
6. **空态 `发通知` / 页头 `＋ 发通知` / 返回** → `.demo-toast`，不跳转。
7. **错误态重试** → 恢复 6 条列表 + toast `已重新加载（原型）`。
8. **命中区**：通知卡整卡可点（高度 >44px）；chip 视觉 32px、通过共享 `::after` 扩到 44px；sheet 关闭键 44×44；提醒 / 未读按钮高 48px。

## API 对齐（T01c 契约索引 · 08）

- **`GET /teacher/notices`**：卡片只用列表字段 `id,category,category_label,title,content,class_names,need_confirm,status,status_label,read_count,total_count,read_rate,attachments_count,published_at,created_at`。卡上的时间取 `published_at`，草稿 / 定时没有 `published_at` 时回落到 `created_at`。筛选码 `status=0/1/2/3` 与 `category=homework/bring/activity/health/other` 与契约 Query 参数一致。
- **`GET /teacher/notices/:id`**：详情 sheet 用 `read_stats.read_count/unread_count/confirmed_count/total_count/read_rate`、`attachments[].file_name/file_size`、`published_at`、`creator.nickname`。列表没有 `creator`，所以 204/205/206 的详情没有作者行——这是契约缺口，不是漏渲染。
- **`GET /teacher/notices/:id/read-status`**：未读名单按 `is_read=false` 过滤 `sample`；行内展示 `parent_name`、`student_name`、`relation`。契约没有家长手机号，因此不显示电话。
- **`POST /teacher/notices/:id/remind`**：按钮与 toast 不展示触达人数，只用「原型示例」措辞；契约索引注明该接口不返回实际提醒人数。
- **概览 `6 / 3 / 56%`** 均从当前列表推导：总数、`status=2` 条数、已发布条目 `read_rate` 的平均值（0/75/93 → 56%）。生产分页时这组数字只代表当前页，需改为契约 `total` 或专门统计接口。

## 契约缺口与实现差异（接入前必须处理）

1. **列表缺 `creator` / `confirmed_count` / `scheduled_at`**：只有详情返回。卡上因此不显示作者；撤回通知（206）没有详情统计，未读用 `total_count - read_count` 推导为 16，`已确认` 整项隐藏，而不是填 0。
2. **已读名单没有手机号**：名单只能展示家长名 + 幼儿 + 关系；老师要打电话需另开家长档案。
3. **提醒接口的文档 / 索引 / 实现三方不一致**：`backend/api/api-teacher/04-notices.md` 文档返回 `reminded_count + message`；T01c 索引说「不返回实际提醒人数」；`server/internal/app/router.go` 的 teacher notices 路由**没有注册 `POST /:id/remind`**（只有列表 / 创建 / 模板 / 详情 / 更新 / 删除 / 撤回 / read-status），而生产页 `teacher/src/pages/notice/index.vue` 已在调用它。原型只做 UI 占位，不宣称人数；接生产前必须补路由并统一响应口径。
4. **mock 的 `read_status` 用 `sample`，实际契约响应是 `list` + 分页**（`?status=read|unread|confirmed&page=&page_size=`）。原型消费 `sample`；移植时改读 `list`，并显式传 `status=unread`，不要拉全量再前端过滤。
5. **201 没有可用的未读名单示例**：mock 的 `read_status["201"].sample` 为空，展开后只能提示「原型未提供这条通知的家长名单，接口未读 28 位」，不能编造名单。
6. **筛选、空态、错误态都是本地模拟**：不发请求；生产应由 `GET /teacher/notices?status=&category=&page=` 返回，`total` 取响应顶层。原型把筛选做成即时客户端过滤，只为验证信息层级。
7. **概览的平均已读是原型口径**：生产若分页（默认 20 条/页），不能把当前页均值当全园均值；要么拉全量、要么新增统计字段。
8. **未做分页 / 下拉刷新 / 加载骨架**：6 条以内一屏可滚完；加载态留给后续批次。
9. **附件只做占位图**：`file_url` 是 1 小时签名 URL，原型不请求网络；图片加载失败 / 过期态未覆盖。
10. **草稿仅在创建者可见**：原型不区分当前老师身份，204 草稿默认属于当前老师。

## 设计取舍

- **一条通知 = 一张卡 + 一条已读进度**：已发布卡直接给 `已读 21/28 · 75%` 和进度条，点击才进详情；老师扫一眼就知道哪条要追。0% 仍保留空进度槽，避免被误读成「没有统计」。
- **状态用低饱和信号**：已发布鼠尾草、定时万寿菊、草稿中性描边、已撤回灰描边；赤陶只留给错误与「需要老师动作」，不在列表里制造第二种红。
- **草稿 / 定时不显示已读统计**：没发出去就没有已读；用一行说明替代 0/0，避免老师误判「家长都没看」。
- **已撤回保留撤回前数据**：显示 `12/28 · 43%` 但隐藏全部动作，并明确写「家长端不再展示，以上为撤回前数据」。比直接清空更能回答「撤回前谁看过」。
- **未读名单内联在详情 sheet**：与生产页一致，少一层弹层；名单只展示示例 1 位，并在底部说明「接口未读 7 位」，不把示例当全量。
- **详情 sheet 页内实现**：批次约定「sheet 出现 2+ 页再晋升共享」；本页只写页内 CSS，不动 `_shared/`。
- **卡片是单个 `<button>`**：整卡可点、键盘可达；内部只用 span，不嵌套交互元素。
- **焦点闭环**：打开落在关闭键，关闭回到来源卡；`Escape` 与遮罩都可退出，Tab 在 sheet 内循环。
- **sheet 头部吸顶**：内容滚动时关闭键不离开视口。拖拽把手是批次统一的视觉约定（04 同样只有把手、无滑动关闭），本页不实现手势。

## 验证

- `.claude/runs/teacher-dna/08-notice-index/check.mjs`：**331 项通过，0 失败**，0 console error / 0 exception。覆盖 7 个状态直链、筛选与清除、打开 / 关闭 / Escape / 遮罩、未读展开、提醒内联反馈、重试、草稿 / 定时 / 已撤回动作与说明、390×844、画布 `rgb(244, 240, 231)`、无横向溢出、卡片与 sheet 控件命中区，以及「详情滚到底时关闭键仍可点」和「无需确认的通知不显示已确认」。
- 7 张截图均为 390×844、`--dsf 1`，写入本页目录：`preview.png`、`preview-empty.png`、`preview-filter-empty.png`、`preview-sheet.png`、`preview-read-status.png`、`preview-remind.png`、`preview-error.png`。

## AI 复核记录（impeccable，2026-11-20）

双评估均为 **PASS-WITH-ISSUES**，无 P0。

- **设计评审（A，28/40）**
  - 已改：关闭键随内容滚走 → sheet 头部吸顶（P1）；`201` 无需确认却显示「已确认 0」→ 按 `need_confirm` 隐藏（P2）；提醒 toast 盖住动作行 → 改为动作行下方内联提示（P2）。
  - 未改：一键提醒无二次确认（P1）——与生产页当前行为一致，且 `POST /:id/remind` 尚未在 router 注册，属接入时的产品决策；两组筛选各有一个「全部」（P2）——加组标题会让筛选区变三行，两行并置时上下文已足够区分。
- **检测器评审（B，20 条：5 warning / 15 advisory）**
  - 18 条命中的是 DNA v1 冻结值（松绿 / 鼠尾草 / 18px 圆角 / Instrument Serif + Geist），不是缺陷。
  - 真实项已处理：`9px` → `11px`、`19px` → `20px`、4 处硬编码 rgba → `color-mix()` 引用 `--pine` / `--sage`。
  - 浏览器 overlay 未跑（无原生浏览器工具），以 CDP DOM 检查兜底。
- **`mcp-vision.analyze_image`**：本切片环境未提供该工具，视觉复核挂 **#136**，未伪造通过。
