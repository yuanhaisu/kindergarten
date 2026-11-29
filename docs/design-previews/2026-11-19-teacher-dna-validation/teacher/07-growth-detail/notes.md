# 07 成长记录详情 · 原型说明

## 这一页验证什么

在 390×844 的一屏里验证「**老师看一条成长记录 → 回应家长 → 编辑 / 删除**」：首屏先看到正文与第一条家长留言；家长评论前移到正文之后，在园观察与相关孩子收进评论之后的独立详情卡。回应入口是 dock 里固定的 `写一句 · N`，打开底部 sheet 写评论或回复。互动条只给点赞与评论数，不出现已读（成长记录不做已读）。

页面同时保留**照片预览**：大图占位、上一张 / 下一张、说明、以及照片上孩子的「已确认 / 待确认 / 未标记」三态。待确认建议可**就地处理**：逐条「确认 / 不是 TA」，底部「全部确认高置信」一次收掉 `tier=high` 的建议；处理完显示「建议已处理」。**全班大合影不产生逐人建议**，空结果区改为「一键全班」，点击后只显示最终点名名单。仍不验证：点赞名单、徽章授予、评论分页。

## 状态（`?state=`）

| 状态 | 文件 | 说明 |
| --- | --- | --- |
| `default`（默认） | `preview.png`、`preview-comments.png`、`preview-comment-sheet.png` | 记录 101：正文 + 照片 + 2 条顶层评论（3 条含 1 条回复）+ 观察 / 相关孩子详情卡；`preview.png` 首屏已露出评论区标题与第一条家长留言，`preview-comments.png` 滚到评论区（无内嵌输入框），`preview-comment-sheet.png` 是回复「乐乐妈妈」时的写一句 sheet |
| `comments-empty` | `preview-comments-empty.png` | 记录 104：7 个点赞、0 条评论；空态卡 + `写第一条评论`（打开写一句 sheet），发一条后变列表 |
| `comments-blocked`（别名 `no-permission`） | `preview-comments-blocked.png` | 正文仍可读；评论区换成 `评论暂不可见`，评论列表不渲染、`写一句` 隐藏（保留编辑），删除禁用 |
| `expired` | `preview-expired.png` | 顶部 `成长记录授权已到期`；`写一句`、编辑 / 删除全部禁用；详情卡后保留只读说明；历史评论仍可读，赞 / 回复禁用 |
| `error` | `preview-error.png` | 记录与评论整体失败：隐藏正文、评论区与 dock，只留错误卡 + `重试` |
| `deleted` | `preview-delete-done.png` | 删除后的终态：`这条记录已被删除` + `返回成长记录`，dock 隐藏；也可用深链 `?state=deleted` 直接查看 |
| `photo` | `preview-photo.png` | 记录 101 照片预览：1 张图，孩子「乐乐 · 已确认」 |
| `photo-suggestions` | `preview-photo-suggestions.png`、`preview-photo-suggestions-done.png` | 记录 104：果果已确认 + 淘淘 72% / 多多 68% / 米粒 91%（高置信）待确认；处理后全部转为已确认并显示「建议已处理」 |
| `photo-class` | `preview-photo-class.png`、`preview-photo-class-done.png` | 记录 103：3 张班级照片、无逐人建议；空态给「一键全班（28 人）」，点击后显示「已点名 28 人」+ 最终名单 chips |

未知 `?state=` 回落到 `default`。任意记录用 `?id=101…108` 打开，8 条与 06 列表 mock 对齐；
未知 `id` 回落 101。`?id=104&state=photo-suggestions` 这类组合也支持。

## 交互

1. **照片** → 底部大图面板：标题「照片预览」、`第 X 张 / 共 N 张`、说明、上一张 / 下一张
   （单张隐藏翻页）、关闭。面板下半是「照片上的孩子」：已确认为鼠尾草绿状态，AI 建议为
   万寿菊「待确认」+ `相似 72%`；**个体记录**无孩子时给「这张照片还没标记孩子 / 可在编辑页点名」。
   待确认行带「确认」「不是 TA」：确认后变「已确认」并保留在列表，拒绝后移除；任一行处理后
   焦点落到下一条待确认的「确认」。存在 `tier=high` 建议时面板底部出现「全部确认高置信」，
   点击后只收高置信行，低置信行仍待确认；全部处理完显示「建议已处理」。
   **全班记录**（`target_type=1`）不铺逐人建议：空态标题「这张大合影还没点名」，主按钮
   「一键全班（28 人）」；点击后隐藏空态与逐人列表，只显示「已点名 28 人」+ 姓名 chips，
   焦点回到关闭键。个体记录（`target_type=2`）不出现该按钮。
   关闭可点 X、点遮罩或按 Escape，关闭后焦点回到正文照片；方向键翻页。
2. **在园观察** → 展开 / 收起；进餐、午睡时长与质量、上下午情绪都来自详情字段。
3. **评论赞** → 就地切换 `赞 3 ↔ 赞 4`，同步 `aria-pressed`；不做乐观并发，等价于以服务端返回的 `liked / likes_count` 收口。
4. **写一句** → dock 主按钮 `写一句 · N`（N 为顶层评论 + 回复总数）打开底部 sheet：标题「写一句回应」、占位「写一句回应…」、`maxlength=120`、计数 `n/120`，空内容禁用发送；X / 遮罩 / Escape 关闭，焦点回到 `写一句`，sheet 打开期间主内容锁定不滚动。**语音转文字**：标题行的 mic 与 01 同款，点按开始录音（红点 + 计时 + `正在听…` + 取消），约 2.2s 自动停止，再约 0.9s 把一句中性文案追加到 textarea 末尾（回复上下文同样适用），字数与发送按钮同步，并显示「语音已转成文字，可修改」；录音中再点 mic 提前停止，转写中禁用；取消、关闭 sheet（X / 遮罩 / Escape）或切换回复上下文都会清掉计时器，关闭再打开回到 idle。
5. **回复** → 评论的 `回复` 打开同一 sheet，顶部出现 `回复 乐乐妈妈` 与 `取消`（取消回到顶层评论，焦点留在输入框）；发送后进入该顶层评论的一级回复，计数变 `4 条（含 2 条回复）`、`写一句 · 4`，互动条顶层数不变。
6. **发顶层评论** → 从 `写一句` 或空态 `写第一条评论` 进入；发送后追加到列表末尾，计数变 `5 条（含 2 条回复）`、互动条 `2 → 3 条评论`、`写一句 · 5`；空态首次发送后空态消失、列表出现。输入超过 120 字被截断到 120，计数显示 `120/120`。
7. **编辑** → 跳 `../01-growth-create/index.html?id=<id>&state=edit`，由 01 预填原正文 /
   照片 / 标签 / 范围 / 家长；标题「编辑成长记录」、主按钮「保存修改」，日期锁定，保存后
   回到本页。编辑只用于纠错，不用于追加内容。评论与点赞不回填到 01，也不因编辑被重置。
8. **删除** → dock 的赤陶色「删除」打开二次确认「删除这条成长记录？家长端不再显示，
   评论会归档」；取消 / 遮罩 / Escape 关闭并把焦点还给「删除」，确认后进入 `deleted`
   终态，dock 隐藏，焦点回到 `返回成长记录`。到期或无权限（评论不可见）时删除禁用。
9. **返回** → 来自 06（`from=06` 或 referrer 命中 `/06-growth-index/`）时真实回到
   `../06-growth-index/index.html`；其它入口只 toast。删除终态的「返回成长记录」始终回 06。
   **更多 / 重新加载评论 / 联系园长** 仍只 toast。
10. **错误重试** → 回到 `default`，焦点落到 `编辑`，避免原按钮消失后焦点掉回 body。
11. 状态切换都会把 `main.scrollTop` 归零。
12. **`?id=` 切记录** → 正文、目标（个体 / 全班）、照片数、相关孩子、评论都换；评论只在
   101（2 条顶层 + 1 条回复）与 104（空态）有数据，其余记录显示空态。缺失的观察字段用
   prototype 默认值补齐，不伪造接口字段。

## API 对齐

生产页 `teacher/src/pages/growth/detail.vue`；契约 `backend/api/api-teacher/06-growth.md`。

- **`GET /teacher/growth/logs/:id`** → 正文、`performance_tags`、`media[].ref_desc`（照片说明）、`target_type`（2 个体 / 1 全班，页上为 `个体记录`）、`related_students[].name`、`likes_count`、`comments_count`、`creator.nickname`、`created_at`，以及 `breakfast_rating / lunch_rating / dinner_rating / nap_duration / sleep_quality / morning_mood / afternoon_mood`。评分文案取创建页口径：餐 3 好 / 2 一般 / 1 不好，睡眠质量 3 很好 / 2 一般 / 1 不好。
- **照片点名** → `media[].student_ids` 是已确认孩子；`media[].student_suggestions`
  （或 `tagging-status` 的 `media[].suggestions`）是待处理建议，`confidence` 四舍五入成
  `相似 72%`。两者都为空 = 未标记。
- **建议处理** → 单条「确认 / 不是 TA」对应
  `PUT /teacher/growth/media/:id/students/:sid`（`action=confirm|reject`；确认 →
  `status=1` 点名生效，拒绝 → `status=2` 不再提示）；「全部确认高置信」对应
  `POST /teacher/growth/logs/:id/suggestions/confirm-high`，只处理 `tier=high`，低置信
  保持待确认。原型只改本地状态、不把建议混进已确认列表，也不演示重复提交的幂等返回。
- **大合影一键全班** → `POST /teacher/growth/media/:id/class-roster`：按**记录自身日期**取
  当日到场学生，写入该照片的确认点名；响应 `present / named`，`named` 是操作完成后的最终
  名单，客户端直接渲染，**不做本地并集**（本地算不出「已拒绝不复活」）。重复调用幂等；
  已拒绝行不复活。仅全班记录（`target_type=1`）呈现入口，个体记录不呈现（服务端会拒绝）；
  `is_group_photo` 是服务端分型事实，客户端不得硬编码人脸阈值。原型用 28 人班级名册模拟
  「全员到场」，生产 `named` 可能更少（当日请假）。
- **已读** → 成长记录不做已读；互动条只有点赞与评论数，契约也不需要 `read_count`。
- **编辑** → `PUT /teacher/growth/logs/:id`（字段可选更新，`date` 不在请求体内，媒体
  **全量替换**）。01 的编辑态只提交正文 / 标签 / 保留或新增的媒体 / 范围；评论与点赞
  不随编辑重置。编辑只用于纠错，不做追加；补内容就新增一条。
- **删除** → `DELETE /teacher/growth/logs/:id`，成功返回 `{}`；删除后进入 `deleted`
  终态。原型不区分「无权限」的具体错误码，只用 `expired` / `comments-blocked` 代表不可删。
- **`GET /teacher/growth/logs/:id/comments`** → `list[].id / user.nickname / user.relation / content / likes_count / liked / replies[] / created_at`，顶层 `total / root_total / has_more`。
- **计数口径**：详情 `comments_count` 是顶层数（101 为 2），评论包络 `total` 含回复（101 为 3）。所以互动条写 `2 条评论`，评论区标题写 `3 条（含 1 条回复）`；空态与标题都归零，不出现「0 条」旁边挂评论的矛盾。
- **`POST /teacher/growth/logs/:id/comments`** → 顶层评论与回复共用；回复带 `parent_id`。原型只在本地追加。
- **跨端同一列表**：老师端与家长端读写的是同一条成长记录的评论列表；老师在详情页发出的顶层评论 / 回复，家长端在对应记录的评论区看到同一份内容，家长的新评论也会回到这里。两端计数口径一致（标题含回复，互动条只数顶层）。
- **语音转文字**：与 01 写成长记录同一口径，生产需企业主体小程序接 WechatSI 插件（`startRecord / onStop / translate`）；原型只模拟录音与转写结果，不发起网络请求、不调用插件。
- **`POST | DELETE /teacher/growth/comments/:id/like`** → 返回 `{ liked, likes_count }`；原型用同一结果更新按钮。
- 关系码映射与 `teacher/src/utils/relation.js` 同口径（9 码；未知值原样透出）。
- 未使用：`GET /logs/:id/likes`、`class/present-students`、`achievements` / `grant`。

## 刻意不做 / 已知差异

1. **「评论无权限」是设计假设。** 契约没有「老师可见记录但不可见评论」的错误码；生产 `loadDetail` 用 `Promise.all([detail, comments])`，评论失败会连正文一起白屏。原型刻意把正文留住、局部报错，接入时要把两个请求解耦并约定评论错误码，否则这个状态做不出来。
2. **`expired` 只用于原型。** `GET /common/entitlements` 只返回可用模块，无法表达「到期只读」；「停写保读」需要后端补状态字段（见 mock 的 `prototype_only.expired_read_only`）。
3. **编辑原型不落库。** 跳 01 并预填，保存后只回 07，刷新即回到初始 mock。多图记录在 01 只画一个照片 tile，但计数显示真实 `media / 9`，这是原型简化。
4. **删除只走前端状态。** 点击确认后直接进入 `deleted`，不调 `DELETE`；到期 / 评论不可见时删除禁用是原型假设，没有真实权限错误码支撑。
5. **不做点赞名单。** `GET /logs/:id/likes` 有契约，但 mock 没有点赞列表，且该接口不区分家长 / 教师；为了不编造姓名与头像，原型不展开。
6. **`comment-sending` / `likes-loading` 不单独做深链。** 静态原型是同步渲染；生产需要发送中禁按钮、加载中骨架，这两点留给接入时补。
7. **评论分页不做。** mock 的 `has_more` 全为 `false`，页面没有「加载更多」；生产有游标分页，接入要补。
8. **建议处理只在本页会话内生效。** 确认 / 拒绝 / 全部确认高置信 / 一键全班只改本地
   `RECORDS`，刷新即回到初始建议或空态；06 的 `pending_suggestions_count` 是服务端字段，
   原型不跨页回写，处理后回到 06 仍显示原来的数字。原型的一键全班固定 28 人，不模拟
   当日请假（mock 出勤为 26 人）；生产必须用 `named`，不能把班级人数当点名结果。
9. **不展示 `user.student_name`。** 评论名 + 关系标签已足够（与生产一致），避免一屏两次出现孩子姓名。
10. 不做分享、授徽章；不在评论区做回复的回复（契约只允许一级）。
11. 新评论 / 新回复时间显示「刚刚」；历史评论按 `HH:mm`，与 mock 的当天时间一致。

## 设计取舍

- 画布 `#F4F0E7`、白卡 + 发丝边、**全部卡片无阴影**；只有 dock 用共享软阴影，背景随画布。
- **首屏顺序**：正文卡（照片压到 16:9）→ 家长评论卡 → 在园观察 / 相关孩子详情卡。390×844 下不滚动即可看到评论区标题与第一条家长留言全文（首条评论底边 767.5px，dock 顶边 773px）；观察卡仍完整保留，只是不再和正文挤在同一张卡里。
- **固定写入口**：dock 一行三个按钮——`写一句 · N` 主按钮 + `编辑` ghost + 赤陶色 `删除`；不再有页面内嵌 composer 卡，也避免删除把 dock 顶高、挤掉首屏第一条评论。到期两者（写 / 编辑）与删除禁用，评论无权限时 `写一句` 隐藏、`编辑` 保留、删除禁用。
- 写一句 sheet 沿用底部 sheet 语言：24px 顶圆角、遮罩、grip、44px 关闭键；输入框 16px 防 iOS 缩放，发送键 44px。卡片阴影仍为 0，只有 sheet 用一次性抬升阴影。
- 语音 mic 复用 01 的 `.mic-btn`：44px 本体命中、30px 视觉胶囊、录音时赤陶色，转写中禁用；录音条沿用 01 的红点 / 计时 / 提示 / 取消结构，转写中圆点转鼠尾草绿并停止脉冲。
- 照片 16:9（首屏让位给评论），说明用 `ref_desc`；不画假人脸，保留共享的 `photo-img--sage` 渐变占位。
- 照片预览面板沿用底部 sheet：大图同样用占位，不放大出不存在的人脸；上半预览、下半点名
  结果，避免老师在小图与名单之间来回滚动。状态色只用松绿（已确认）/ 万寿菊（待确认）。
  全班大合影不逐人建议，空态给「一键全班」；点名结果用姓名 chips 只读展示，不铺 28 行确认。
- 只有页标题 22px 衬线；正文、姓名、评论、按钮全部无衬线，头像首字也无衬线。
- 评论赞 / 回复是 44px 命中区的文本按钮；回复块用 `card-soft` 浅底与顶层评论分层。
- 到期横幅是白卡 + 赤陶左边线，标题 `terracotta-deep`、正文 `ink-soft-card`，实测对比均 ≥ 4.5:1；停写用「禁用 + 提高不透明度」而不是把整页变灰。
- 390×844、`--dsf 1`，无横向溢出。

## 验证

- `.claude/runs/teacher-dna/07-growth-detail/check.mjs`：**835 项 DOM 检查全部通过**，0 console error / 0 exception；覆盖全部状态直链（含 `no-permission` 别名与未知值回落）、画布 `rgb(244, 240, 231)`、390×844、无横向溢出、首屏评论可见与 dock 单行、卡片顺序、计数口径、页面无「已读」「追加」、写一句 sheet（打开 / 回复上下文 / 计数 / 120 截断 / 空白禁发 / X / 遮罩 / Escape / 焦点回归 / 主内容锁定）、语音转文字（录音 / 自动停止 / 转写 / 追加 / 计数与发送同步 / 取消 / 关闭清理 / 重开 idle / 回复上下文 / mic 44px 命中区 / 到期与无权限不显示）、顶层与回复发送后的计数同步、空态 CTA 转列表、到期禁写与删除禁用、无权限隐藏写入口与删除禁用、错误重试焦点、每个 toast、44px 命中区（`elementFromPoint` 中心十字 ±20px，避开 pill 圆角）、正文与弱文本对比度、卡片无阴影；照片面板（X / 遮罩 / Escape 关闭与焦点回归、单张隐藏翻页、方向键翻页、已确认 / 待确认 / 未标记三态）、建议逐条确认 / 拒绝 / 全部确认高置信 / 处理完「建议已处理」与焦点移动、全班大合影「一键全班（28 人）」入口 / 点击后 28 个姓名 chips / 隐藏逐人列表 / 个体记录不出现入口、编辑真实跳转 01、dock 三按钮（写一句 / 编辑 / 删除）且无追加入口、删除确认（打开 / 取消 / 遮罩 / Escape / 确认终态 / 返回 06）、`?id=101…108` 矩阵、未知 id 回落、`from=06` 返回 06，以及 `?state=photo*` 深链。
- 截图：`preview.png`（首屏含第一条家长评论与三按钮 dock）、`preview-comments.png`、`preview-comment-sheet.png`、`preview-comment-voice.png`、`preview-comments-empty.png`、`preview-comments-blocked.png`、`preview-expired.png`、`preview-error.png`、`preview-photo.png`、`preview-photo-suggestions.png`（三条待确认 + 全部确认高置信）、`preview-photo-suggestions-done.png`（全部已确认 + 建议已处理）、`preview-photo-class.png`（一键全班入口）、`preview-photo-class-done.png`（已点名 28 人 + 姓名 chips）、`preview-delete-confirm.png`、`preview-delete-done.png`；均为 390×844、dsf 1，逐张看过。
- **AI 视觉 / 设计评审**：T01b #136 夹具已合入 `cfac008`（`scripts/dna-review/` 在 HEAD）；本轮只做回归 check，未单独重跑本页视觉评审，不冒充通过。
