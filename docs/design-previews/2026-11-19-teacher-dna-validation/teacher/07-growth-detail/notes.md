# 07 成长记录详情 · 原型说明

## 这一页验证什么

在 390×844 的一屏里验证「**老师看一条成长记录 → 回应家长 → 编辑 / 追加**」：正文、照片、标签、在园观察、相关孩子按契约投影；家长评论能点赞、回复、补一条；页尾的编辑 / 追加入口始终可达。

不验证：照片大图、删除记录、点赞名单、徽章授予、AI 识别建议处理、评论分页。

## 状态（`?state=`）

| 状态 | 文件 | 说明 |
| --- | --- | --- |
| `default`（默认） | `preview.png`、`preview-comments.png` | 记录 101：正文 + 照片 + 观察 + 2 条顶层评论（3 条含 1 条回复）；`preview-comments.png` 是滚到评论区的同一状态 |
| `comments-empty` | `preview-comments-empty.png` | 记录 104：7 个点赞、0 条评论；空态卡 + `写第一条评论`，发一条后变列表 |
| `comments-blocked`（别名 `no-permission`） | `preview-comments-blocked.png` | 正文仍可读；评论区换成 `评论暂不可见`，评论列表不渲染、写评论栏隐藏 |
| `expired` | `preview-expired.png` | 顶部 `成长记录授权已到期`；dock 变 `只读`，编辑 / 追加禁用，写评论栏换成只读说明；历史评论仍可读，赞 / 回复禁用 |
| `error` | `preview-error.png` | 记录与评论整体失败：隐藏正文、评论区与 dock，只留错误卡 + `重试` |
| `deleted` | —（只做 DOM） | 终态：`这条记录已被删除` + `返回成长记录`，dock 隐藏 |

未知 `?state=` 回落到 `default`。

## 交互

1. **照片** → toast；不做大图。
2. **在园观察** → 展开 / 收起；进餐、午睡时长与质量、上下午情绪都来自详情字段。
3. **评论赞** → 就地切换 `赞 3 ↔ 赞 4`，同步 `aria-pressed`；不做乐观并发，等价于以服务端返回的 `liked / likes_count` 收口。
4. **回复** → 评论栏出现 `回复 乐乐妈妈`，取消可退出；输入非空才启用 `发送`。
5. **发回复** → 追加到该顶层评论的一级回复，计数 `4 条（含 2 条回复）`；**发顶层评论** → 追加到列表末尾，计数 `5 条（含 2 条回复）`，互动条 `2 → 3 条评论`。
6. **空态 CTA** → 焦点落到输入框；发出第一条后空态消失、列表出现。
7. **编辑 / 追加** → toast 指向生产路由 `pages/growth/create?id=<id>`；两者无独立接口，也不在此页内编辑。
8. **返回 / 更多 / 重新加载评论 / 联系园长 / 返回成长记录** → toast，不跳转。
9. **错误重试** → 回到 `default`，焦点落到 `编辑`，避免原按钮消失后焦点掉回 body。
10. 状态切换都会把 `main.scrollTop` 归零。

## API 对齐

生产页 `teacher/src/pages/growth/detail.vue`；契约 `backend/api/api-teacher/06-growth.md`。

- **`GET /teacher/growth/logs/:id`** → 正文、`performance_tags`、`media[].ref_desc`（照片说明）、`target_type`（2 个体 / 1 全班，页上为 `个体记录`）、`related_students[].name`、`likes_count`、`comments_count`、`creator.nickname`、`created_at`，以及 `breakfast_rating / lunch_rating / dinner_rating / nap_duration / sleep_quality / morning_mood / afternoon_mood`。评分文案取创建页口径：餐 3 好 / 2 一般 / 1 不好，睡眠质量 3 很好 / 2 一般 / 1 不好。
- **`GET /teacher/growth/logs/:id/comments`** → `list[].id / user.nickname / user.relation / content / likes_count / liked / replies[] / created_at`，顶层 `total / root_total / has_more`。
- **计数口径**：详情 `comments_count` 是顶层数（101 为 2），评论包络 `total` 含回复（101 为 3）。所以互动条写 `2 条评论`，评论区标题写 `3 条（含 1 条回复）`；空态与标题都归零，不出现「0 条」旁边挂评论的矛盾。
- **`POST /teacher/growth/logs/:id/comments`** → 顶层评论与回复共用；回复带 `parent_id`。原型只在本地追加。
- **`POST | DELETE /teacher/growth/comments/:id/like`** → 返回 `{ liked, likes_count }`；原型用同一结果更新按钮。
- 关系码映射与 `teacher/src/utils/relation.js` 同口径（9 码；未知值原样透出）。
- 未使用：`GET /logs/:id/likes`、`tagging-status`、`suggestions/confirm-high`、`media/:id/students/:sid`、`class/present-students`、`achievements` / `grant`。

## 刻意不做 / 已知差异

1. **「评论无权限」是设计假设。** 契约没有「老师可见记录但不可见评论」的错误码；生产 `loadDetail` 用 `Promise.all([detail, comments])`，评论失败会连正文一起白屏。原型刻意把正文留住、局部报错，接入时要把两个请求解耦并约定评论错误码，否则这个状态做不出来。
2. **`expired` 只用于原型。** `GET /common/entitlements` 只返回可用模块，无法表达「到期只读」；「停写保读」需要后端补状态字段（见 mock 的 `prototype_only.expired_read_only`）。
3. **编辑与追加没有独立能力。** 生产 `goEdit()` 统一跳 `create?id=`，无 append 路由；日期不可改、媒体是整组替换（`PUT`）。原型两个按钮都只 toast，不演示表单。
4. **删除只做终态展示。** 生产没有删除入口，契约也没有教师删除评论的接口；`deleted` 只模拟「打开后记录已被别人删掉」。
5. **不展示家长已读回执。** 详情契约没有已读字段；mock 的 `18 / 28` 只是 `prototype_only`，不写进页面。
6. **不做点赞名单。** `GET /logs/:id/likes` 有契约，但 mock 没有点赞列表，且该接口不区分家长 / 教师；为了不编造姓名与头像，原型不展开。
7. **`comment-sending` / `likes-loading` 不单独做深链。** 静态原型是同步渲染；生产需要发送中禁按钮、加载中骨架，这两点留给接入时补。
8. **评论分页不做。** mock 的 `has_more` 全为 `false`，页面没有「加载更多」；生产有游标分页，接入要补。
9. **AI 低置信建议不展示。** 104 的 `student_suggestions`（淘淘 / 多多）留给列表页的待确认入口；本页不弹确认 / 拒绝。
10. **不展示 `user.student_name`。** 评论名 + 关系标签已足够（与生产一致），避免一屏两次出现孩子姓名。
11. 不做分享、授徽章；不在评论区做回复的回复（契约只允许一级）。
12. 新评论 / 新回复时间显示「刚刚」；历史评论按 `HH:mm`，与 mock 的当天时间一致。

## 设计取舍

- 画布 `#F4F0E7`、白卡 + 发丝边、**全部卡片无阴影**；只有 dock 用共享软阴影，背景随画布。
- 照片 16:10，说明用 `ref_desc`；不画假人脸，保留共享的 `photo-img--sage` 渐变占位。
- 只有页标题 22px 衬线；正文、姓名、评论、按钮全部无衬线，头像首字也无衬线。
- 评论赞 / 回复是 44px 命中区的文本按钮；回复块用 `card-soft` 浅底与顶层评论分层。
- 到期横幅是白卡 + 赤陶左边线，标题 `terracotta-deep`、正文 `ink-soft-card`，实测对比均 ≥ 4.5:1；停写用「禁用 + 提高不透明度」而不是把整页变灰。
- 390×844、`--dsf 1`，无横向溢出。

## 验证

- `.claude/runs/teacher-dna/07-growth-detail/check.mjs`：**286 项 DOM 检查全部通过**，0 console error / 0 exception；覆盖六态直链（含 `no-permission` 别名与未知值回落）、画布 `rgb(244, 240, 231)`、390×844、无横向溢出、计数口径、赞 / 回复 / 发评论 / 空态转列表、编辑与追加 toast、错误重试焦点、每个 toast、44px 命中区（`elementFromPoint` 四角 ±20px）、正文与弱文本对比度、卡片无阴影。
- 截图：`preview.png`（首屏）、`preview-comments.png`（评论区）、`preview-comments-empty.png`、`preview-comments-blocked.png`、`preview-expired.png`、`preview-error.png`；均为 390×844、dsf 1，逐张看过。
- **AI 视觉 / 设计评审 pending #136**：本 worktree 未接 `mcp-vision`，impeccable 评审由 T01b 的评审夹具统一跑；不在这里伪造通过结论。
