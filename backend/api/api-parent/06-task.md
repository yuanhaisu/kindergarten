# 家长端 API — 亲子任务

> 基础路径：`/api/v1/parent` | 鉴权：`Authorization: Bearer <token>`（角色 `parent`）
>
> A 切片：班级/个体任务、提交、老师回应、无积分。B 切片已补：补充回应（`responses[].supplements`）、家长反馈（`reaction`）、公开申请/取消与班级公开墙、补充回应未读与读标记（`POST /parent/tasks/:id/read`）。
>
> 所有任务接口必须带 `student_id` query；缺失或不属于当前家长时拒绝。

---

### GET `/parent/tasks`

> 当前孩子的任务列表

```json
// Query: ?student_id=27&page=1&page_size=20&scope=active

// Response
{
  "list": [
    {
      "id": 1,
      "title": "每日阅读10分钟",
      "description": "每天陪孩子阅读10分钟绘本",
      "intro": "任务详细介绍",
      "learning_link": "延续本周班级的春天主题",
      "frequency": "daily",
      "target_student_id": 0,
      "allow_public": false,
      "allow_late_submission": false,
      "recognition_ritual": "sticker",
      "star_scope": "task",
      "star_goal": 20,
      "start_date": "2026-03-19",
      "end_date": "2026-03-25",
      "status": 1,
      "checked_in_today": false,
      "submitted_current_period": false,
      "responded": false,
      "checkin_count": 2,
      "has_unread_supplement": false,
      "created_at": "2026-03-18T10:00:00Z"
    }
  ],
  "total": 5,
  "page": 1,
  "page_size": 20
}
```

- `target_student_id=0` 表示班级任务；`>0` 表示个体任务。
- `scope`：分段筛选，缺省 `active`；未知取值按 `active` 处理（参数拼错不报 400）。
  - `active`：有效进行中 = `status=1`、`start_date <= 今天`，且未有效结束；`allow_late_submission=false` 时要求 `end_date >= 今天`，为 `true` 时截止后仍有效，直到管理端将 `status` 置为 0。按创建时间倒序（默认行为）。
  - `checked`：当前孩子**已打卡过**的任务（不限日期/状态），按最近一次打卡时间倒序。
  - `all`：该班全部任务（含已结束与未开始），按 `end_date DESC, id DESC`。
- `status`：有效结束 = `status=0`，或 `allow_late_submission=false` 且业务日期（Asia/Shanghai）晚于 `end_date`；其余为 `1`。未开始的任务仍为 `1`，前端用 `start_date` 自行判断。
- `allow_late_submission`：截止后是否允许补交，**始终布尔**，默认 `false`。`status=0` 始终优先，不能因补交开关重新开放。
- `checkin_count` 是**当前孩子**的提交次数，不是全班累计。
- `submitted_current_period`：daily/weekly 按服务端统一周期口径判定；once 不按日期区间过滤，只要该任务存在一条当前孩子未删除提交即为 `true`（每任务每孩子最多一条，由提交状态行保证）。`allow_late_submission=true && status=1` 时 daily/weekly 锚点为当前业务日期；否则锚点为 `min(当前业务日期, end_date)`。与老师 `period_start/period_end`、`pending_period` 和周期汇总回应一致。
- `responded`：本周期那条提交已被主回应关闭（`response_id > 0`）。补充回应不改变 `response_id`，不影响该值；
  列表状态因此是「待完成 / 已提交 / 已回应」三态。
- `has_unread_supplement`：当前孩子在该任务下存在**补充回应**，且该家长还没有读过（无读标记，或补充回应的 `created_at >= last_read_at`）。用它显示任务列表红点；打开详情后调 `POST /parent/tasks/:id/read` 清除。
- `points` 已移除；任务不发放积分。

---

### GET `/parent/tasks/:id`

> 任务详情

```json
// Query: ?student_id=27

// Response
{
  "id": 1,
  "title": "每日阅读10分钟",
  "description": "每天陪孩子阅读10分钟绘本",
  "intro": "任务详细介绍",
  "requirements": ["每天阅读10分钟", "上传一张阅读照片"],
  "learning_link": "延续本周班级的春天主题",
  "frequency": "daily",
  "target_student_id": 0,
  "allow_public": false,
  "allow_late_submission": false,
  "recognition_ritual": "sticker",
  "star_scope": "task",
  "star_goal": 20,
  "start_date": "2026-03-19",
  "end_date": "2026-03-25",
  "status": 1,
  "checked_in_today": false,
  "has_unread_supplement": false,
  "current_checkin": {
    "id": 1,
    "date": "2026-03-19",
    "content": "今天和爸爸一起读了《小王子》第三章",
    "media_url": "https://cdn.example.com/task/checkin/1.jpg", // 1 小时签名 URL
    "public_status": "pending",
    "public_visible": false,
    "created_at": "2026-03-19T20:30:00Z"
  },
  "responses": [
    {
      "id": 10,
      "ritual": "voice",
      "sticker_key": "",
      "content": "今天读得真认真",
      "media_url": "https://cdn.example.com/task/voice/10.mp3", // 1 小时签名 URL
      "response_type": "single",
      "teacher": { "nickname": "王老师" },
      "my_reaction": "",
      "supplements": [
        {
          "id": 12,
          "checkin_id": 1,
          "ritual": "sticker",
          "sticker_key": "flower",
          "content": "单独夸一句",
          "media_url": "",
          "teacher": { "nickname": "李老师" },
          "my_reaction": "received",
          "created_at": "2026-03-19T20:40:00Z"
        }
      ],
      "created_at": "2026-03-19T20:30:00Z"
    }
  ],
  "created_at": "2026-03-18T10:00:00Z"
}
```

- `requirements` 是数组，不再返回 JSON 字符串。
- `status`：与列表同口径，`0` 表示有效结束，`1` 表示未有效结束。
- **已结束/未开始的任务详情同样返回 200**：家长要在「全部」里回看老师和自己的记录。可见范围仍按班级/个体孩子归属、园所与软删收敛；跨班、别人的个体任务、已删除任务仍是 **404**。
- `current_checkin`：当前孩子在该任务下**最近一次**提交（按提交时间倒序，最近一条）；没有提交时为 `null`。
  - `public_status` / `public_visible` 与 `checkin-history` 同口径，由服务端计算，客户端不要自己拼条件。
  - `created_at` 是该条提交的时间（无日期以外的时刻）；详情页「我的提交」显示它。
  - 不返回 `public_requested_at`：`task_check_ins` 只存 `is_public_requested` 布尔值，没有申请时间列；是否申请过由 `public_status` 表达。
- `teacher`：回应老师的展示信息，与本条回应同批返回（一次批量查询，无 N+1）。老师账号已删除时 `nickname` 为空串，前端回退「老师的回应」。
- `responses` 返回当前孩子提交关联的**主回应**；`supplements` 是老师在主回应之后对**本孩子的这条提交**追加的个别补充，按创建时间升序，条数不限。
- 补充回应只包含当前孩子提交上的那些：一条周期汇总回应可能给多个孩子各补一条，跨孩子的补充不会出现在这里。
- `response_type`：`single`（逐条回应，只覆盖一条提交）/ `period`（周期汇总回应，一次覆盖一个周期内多条提交）。
  两者都算「主回应」；**补充回应固定为 `single` 且只出现在 `supplements` 里**，不是主回应，也不计入主回应指标。
- `my_reaction`：当前家长账号对该条回应的反馈，未反馈时为空串；主回应与补充回应各自一个。
- `has_unread_supplement`：与列表同口径，按**当前孩子 + 当前家长**计算；打开详情后由前端调用 `POST /parent/tasks/:id/read` 清除。
- `points`、`streak_days`、`my_completion_rate` 已移除。

---

### POST `/parent/tasks/:id/read`

> 清除当前孩子在该任务下的补充回应未读标记

```json
// Query: ?student_id=27

// Response（HTTP 200）
{ "last_read_at": "2026-03-19T21:00:00Z" }
```

- 未读判定：该孩子在该任务下存在补充回应，且 `last_read_at IS NULL OR 补充回应.created_at >= last_read_at`；用 `>=` 避免「同一秒内补充又打开」漏判。
- 读标记按 `(task_id, user_id, student_id)` 唯一：同一孩子的父母各自一行，多孩各自一行，互不影响；用 upsert 写入，并发读不会 500。
- `student_id` 必带且必须属于当前家长 → 缺失/非法 **422**，未绑定 **403**；任务不存在、已删除或不属于该孩子 **404**。读标记只对**进行中**任务开放：已结束/未开始的任务即使详情可读，本接口仍返回 **404**（不写已结束任务的读标记）。
- 打开任务详情时调用；不改变消息的已读状态（消息红点仍由 `/common/messages/*` 维护）。

---

### POST `/parent/tasks/:id/checkin`

> 提交互动记录

```json
// Query: ?student_id=27
// Request
{
  "content": "今天和爸爸一起读了《小王子》第三章",
  "media_file_id": 1001
}

// Response（HTTP 201）
{
  "id": 1,
  "message": "已提交，等待老师回应",
  "created_at": "2026-03-19T20:30:00Z"
}
```

- `media_file_id` 可选；通过 `/common/upload`（`biz_type=task`）上传后获得。
- 频率：每日任务当天一次；每周任务滚动 7 天内一次；一次性任务周期内一次。提交 `date` 使用同一周期锚点（once 保留首次提交日期）。
- 未开始、已有效结束、跨班/非目标孩子、重复提交都会被拒绝；`allow_late_submission=true` 且 `status=1` 时，`end_date` 后仍可提交。管理端将 `status` 置为 0 后一律拒绝。
- 不写积分流水、不返回 `points_earned`。

---

### GET `/parent/tasks/:id/checkin-history`

> 当前孩子在该任务下的提交历史

```json
// Query: ?student_id=27&page=1&page_size=20

// Response
{
  "list": [
    {
      "id": 1,
      "date": "2026-03-19",
      "content": "今天和爸爸一起读了《小王子》第三章",
      "media_url": "https://cdn.example.com/task/checkin/1.jpg", // 1 小时签名 URL
      "response_id": 10,
      "student_name": "王小明",
      "is_public_requested": false,
      "public_scope_confirmed": false,
      "public_approved_at": null,
      "public_revoked_at": null,
      "public_visible": false,
      "created_at": "2026-03-19T20:30:00Z"
    }
  ],
  "total": 1
}
```

- `public_*` 是该条提交当前的公开状态；`public_visible` 是**服务端算好的结果**（等价于公开墙会不会返回它），客户端不要自己拼条件。
- 只有本家庭能拿到这些字段：`checkin-history` 按 `student_id` 收窄。
- **C5-T2 历史底座（#279，HTTP 未实现）**：当前提交已具备 `version` / `withdrawn_at`，服务端以 `task_checkin_revisions` 按 `(check_in_id, version)` 追加保存 `submitted` / `modified` / `withdrawn` / `resubmitted`。本端点仍返回“提交行历史”，不是版本历史；`GET /parent/tasks/checkins/:checkin_id/history` 由后续切片实现，当前不得按本响应推断版本历史。

---

### POST `/parent/tasks/responses/:response_id/reaction`

> 家长对老师回应的反馈

```json
// Query: ?student_id=27
// Request
{ "reaction": "child_happy" }

// Response（HTTP 200）
{ "response_id": 10, "reaction": "child_happy" }
```

- `reaction`：`child_happy`（孩子很开心，孩子感知质量信号）/ `received`（收到了）/ `thanks`（谢谢老师）。其它取值 → 422。
- 按 `(回应, 家长)` 保存：同一家长再次提交是**更新**自己那一行（200），不会新增；同一回应可被多个家庭分别反馈，互不覆盖。
- 只允许对「与自己孩子提交相关」的回应反馈：主回应按提交的 `response_id` 判定，补充回应按 `task_response_supplements` 关系判定；**同一孩子的另一位家长也算**（有绑定关系即可，不要求是他本人提交的）。与该回应无任何关系的账号 → 403。
- `student_id` 必带（与其它家长端任务接口一致），但反馈记在**家长**维度，不受该参数限制——一条周期汇总回应可能同时覆盖同一家长两个孩子的提交；同一条回应允许父母双方各反馈一次。
- 补充回应的反馈单独存在，不进入主回应的 `feedback_coverage` / `child_happy_rate` / `ack_rate` 指标。
- 反馈是「给老师的确认」，不是评分或排名，契约不提供家长维度排序。
- 与任务删除并发时可能返回 **503**「操作冲突，请稍后重试」（行锁等待超时/死锁），可重试。

---

### POST `/parent/tasks/checkins/:checkin_id/public-request`

> 家长申请把自己的这条提交公开到班级墙（**申请不等于公开**，必须老师审核通过）

```json
// Query: ?student_id=27

// Response（HTTP 200）
{
  "checkin_id": 1,
  "task_id": 1,
  "is_public_requested": true,
  "public_scope_confirmed": false,
  "public_approved_at": null,
  "public_approved_by": 0,
  "public_revoked_at": null,
  "public_status": "pending",
  "public_visible": false
}
```

- 允许条件：任务 `allow_public=true`、**不是**个体任务（`target_student_id=0`）、任务已开始未结束且 `status=1`、提交属于 `student_id` 这个孩子且未被删除，且该任务仍属于该孩子当前班级（转班后就不能再申请原班级任务的公开）。
- **一键完成（无文字、无媒体）不能申请公开** → **422**「这条记录没有文字、照片或语音，不能申请公开；请先补充内容」。
  判据：`content` 去空白后为空 **且** `media_file_id=0` **且** `media_url` 为空。三者任一有值即可申请；
  `media_url` 可能由服务端读取时生成，不能只看它。
- 不满足 → **422**；提交不属于当前孩子（跨家庭）→ **403**；提交或任务不存在 → **404**；行锁等待超时/死锁 → **503**（可重试）。
- 申请时**清空**旧批准与旧确认：`public_scope_confirmed=false`、`public_approved_at=null`、`public_approved_by=0`、`public_revoked_at=null`。所以「撤回/取消后再次申请」必然回到待审核，不能沿用旧批准。
- 已处于「已批准且未撤回」状态时重复调用是**幂等空操作**：不会把已公开的内容打回待审核（`public_status=approved`）。
- 待审核期间重复调用同样幂等，返回同一状态。

---

### DELETE `/parent/tasks/checkins/:checkin_id/public-request`

> 家长取消公开申请（也用于撤下已公开的内容）

```json
// Query: ?student_id=27

// Response（HTTP 200）
{
  "checkin_id": 1,
  "task_id": 1,
  "is_public_requested": false,
  "public_scope_confirmed": false,
  "public_approved_at": null,
  "public_approved_by": 0,
  "public_revoked_at": "2026-03-19T21:00:00Z",
  "public_status": "revoked",
  "public_visible": false
}
```

- 取消后 `public_scope_confirmed`、`public_approved_at`、`public_approved_by` 同时清空，并写 `public_revoked_at`；公开墙下一次读取即不可见（实时过滤，无缓存）。
- **撤回永远可用**：任务关掉公开开关、已结束、甚至孩子已经转班，家长仍必须能撤下自己的内容；这些条件只约束「申请」，不约束「取消」。
- 从未申请过时调用是**幂等空操作**：不改写 `public_revoked_at`（不会凭空产生一条「撤回」记录），`public_status` 返回 `none`。
- 跨家庭 → **403**；提交或任务不存在 → **404**；行锁等待超时/死锁 → **503**（可重试）。

> `public_status` 是**审核状态**：`none`（未申请）/ `pending`（已申请待审核）/ `approved`（已批准且未撤回）/ `revoked`（已取消或撤回）。它不等于「此刻在墙上」——任务结束、关闭公开、孩子转班或学生记录删除后仍可能是 `approved`，但 `public_visible=false`。是否真的会出现在公开墙，**只以 `public_visible` 为准**。

---

### GET `/parent/tasks/public-wall`

> 本班公开墙：只有**老师审核通过**的提交才会出现

```json
// Query: ?student_id=27&page=1&page_size=20

// Response
{
  "list": [
    {
      "checkin_id": 42,
      "task_id": 1,
      "task_title": "本周亲子共读",
      "student": { "id": 28, "name": "李小雨", "avatar": "..." },
      "date": "2026-03-20",
      "content": "今天读了《小熊很忙》",
      "media_url": "https://cdn.example.com/task/checkin/42.jpg",
      "created_at": "2026-03-20T19:30:00Z"
    }
  ],
  "total": 3,
  "page": 1,
  "page_size": 20
}
```

- 返回条件（逐条实时过滤，缺一不可）：`task.allow_public=true`、任务未删除、`task.status=1`、`task.end_date >= 今天`、`task.class_id = 当前孩子班级`、`is_public_requested`、`public_scope_confirmed`、`public_approved_at IS NOT NULL`、`public_revoked_at IS NULL`；另加一条安全补强：**提交者孩子当前所在班级必须等于任务班级**——孩子转班后原班级墙不再展示他的内容，管理员把任务改派到别的班时原班孩子的内容也不会漏到新班。
- 只返回**本班**内容，跨班不可见；任务结束后立即不展示。
- 每条只包含**提交者孩子**的内容与姓名，不返回其他孩子、家长联系方式或家庭信息；不做集体合照墙。
- 排序：`created_at DESC`（最新的在前）。
- `student_id` 必带（与其它家长端任务接口一致）：它决定「本班」是哪一班。

---

## 说明

- 公开申请/审核、班级墙见上方三个端点；补充回应未读与读标记见 `POST /parent/tasks/:id/read`。
- 公开内容默认私密：家长申请、老师确认「内容中只有提交者孩子」后才可见；取消/撤回后立即消失。
- 积分、排行榜、任务奖励在本功能中不实现。

## 设计依赖（2026-11 第二轮评审，未实现）

- **21 / 22 / 24「任务积分」提案**：设计需要任务列表 / 详情的 `points`（任务奖励分值）与 `streak`（本周打卡进度，如「本周 2 / 3 天」），并让任务打卡成为积分来源。当前契约**明确移除** `points` / `streak_days` / `my_completion_rate`，且打卡不写积分流水。移植前先改契约，不要把 V2 提案当现状；本批不动后端。
