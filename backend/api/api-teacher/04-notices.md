# 模块 4：通知管理 API

> 园所开启通知审核时，提交发布和定时发送会返回状态 4（待审核）。该状态仅可用于列表筛选，不可作为写入参数。通过后按原定时间发送，已到期则立即发布。拒绝后退回草稿。关闭审核时直接按提交的发送时间处理，历史已发布通知继续可见。


> 对应开发计划：模块 4：通知管理
>
> 基础路径：`/api/v1/teacher`
>
> 认证：`Authorization: Bearer <token>`，用户角色为 `teacher`
>
> 以下 Response 均为 `data` 部分，省略外层 `{ "code": 0, "message": "success" }` 包装。

> ⚠️ **契约变更（notice-receipt，2026-12-01 / W2-2）**：
> - 列表 `status` 新增 `unconfirmed`（`status=2 AND need_confirm=true AND 目标范围内存在已读未确认家长`）；非法值返回 `400`（业务码 `40014`）。
> - 列表项新增 `confirmed_count` / `unconfirmed_count`；`need_confirm=false` 时两者恒为 0（`read_count` / `read_rate` 不变）。
> - 详情 `read_stats` 新增 `unconfirmed_count`；`confirmed_count` / `unconfirmed_count` 与 `read_count` 同口径：**目标范围内按家长去重**，目标范围外的脏日志不计入。
> - 老师端「待确认」= 已读未确认（`read_count - confirmed_count`）；家长端 `pending` = 全部未确认（含未读）。两端口径天然不同，不是 bug。
> - `GET /teacher/notices/:id/read-status` 补 `list` + `page` / `page_size`，`status` 支持 `unread | unconfirmed | confirmed | read`（默认 `unread`，`read` 含 `confirmed`）；四个计数为全量口径，不受 `status` / `page` / `page_size` 影响。
> - 多孩口径：同一家长多个孩子在目标范围内只计一人；回执名单每家长一行，取目标范围内最小 `student_id` 作代表。

> ⚠️ **契约变更（notice-multitarget，2026-10-09）**：
> - 发布/编辑入参新增 `class_ids`（班级目标集合，必填非空，均须为任教班）；单值 `class_id` **删除**——多目标下保留会歧义
> - 列表项/详情新增 `class_names`（目标班级名列表）作为「接收范围」展示字段
> - `read_count` / `total_count` / `read_rate` / `read_stats`：**形状不变，语义变**——分母统一为「目标范围去重家长数」（同一家长多孩只计一人），不再是单班学生数

> ⚠️ **契约变更（notice-v1-g7，2026-12-11 / #317）**：
> - `confirm_deadline` 已弃用；服务端不接收、不返回、不校验该字段，v1 不设确认截止。
> - `need_confirm` 默认 `false`；只有显式 `true` 才要求家长确认一次。
> - 新增 `POST /teacher/notices/preview`：发布前返回家长端卡片预览与按家长去重的接收人数。
> - `POST /teacher/notices/:id/remind` 只提醒未读家长；同一通知同一家长滚动 24 小时内不重复写站内消息，并发点击幂等。
> - `GET /teacher/notices/:id/read-status` 新增 `q`，按家长昵称或代表幼儿姓名搜索；四个计数仍为全量口径。
> - 存量 `DELETE /teacher/notices/:id` 与 `PUT /teacher/notices/:id/revoke` 仅保留兼容，v1 页面不暴露。

> ⚠️ **契约变更（notice-drafts-attachments，2026-10-29）**：
> - `POST` / `PUT` 新增**可选**入参 `status`（0 草稿 / 1 定时 / 2 发布）。`POST` 省略等价 2（保持旧调用兼容），`PUT` 省略表示保持当前状态；`PUT` 显式传 2 = 发布草稿 / 立即发布。`status=3` 只能由撤回接口产生。
> - 完整性：草稿（0）要求标题或正文至少一项非空，`class_ids` 可为空；定时（1）与发布（2）要求标题、正文、`class_ids` 均非空。
> - `scheduled_at` 必须是**带时区的 RFC3339**（如 `2026-11-01T09:00:00+08:00`）且晚于当前时间；缺失、无时区或已过期一律 400。
> - 附件：`file_type` 仅接受 `image`，单条通知最多 9 张，单张 `file_size` ≤ 20MB；不合法整单拒绝。创建/编辑按提交列表**整体替换**。
> - 可见性：草稿仅创建者可见（列表与详情）；`GET /teacher/notices` 不传 `status` 时不返回他人草稿，传 `status=0` 只返回自己的草稿。
> - 状态机：仅 0/1 可编辑；仅 2 可撤回；仅 0 可删除；家长确认只对 `status=2` 生效。
> - 响应字段落实：详情返回 `attachments` 与 `scheduled_at`；列表 `attachments_count` 为真实计数（此前恒为 0）。

## 接口清单

- `GET /teacher/notices`
- `GET /teacher/notices/:id`
- `POST /teacher/notices`
- `POST /teacher/notices/preview`
- `PUT /teacher/notices/:id`
- `DELETE /teacher/notices/:id`
- `PUT /teacher/notices/:id/revoke`
- `POST /teacher/notices/:id/remind`
- `GET /teacher/notices/:id/read-status`
- `GET /teacher/notices/templates`
- `POST /teacher/notices/templates`
- `PUT /teacher/notices/templates/:id`
- `DELETE /teacher/notices/templates/:id`

---

## 2. 通知管理

### GET `/teacher/notices`

> 通知列表

```json
// Query: ?status=2&category=homework&page=1&page_size=20
// status: 0=草稿 1=定时待发 2=已发布 3=已撤回 4=待审核 unconfirmed=已读未确认，不传查全部
//   unconfirmed 口径：status=2 且 need_confirm=true 且目标范围内存在「已读未确认」家长
// category: homework / bring / activity / health / other，不传查全部
// 可见性：草稿仅创建者可见——不传 status 时排除他人草稿；传 status=0 时只返回自己的草稿
// attachments_count: 该通知实际附件条数
// confirmed_count / unconfirmed_count: 目标范围去重家长数；need_confirm=false 时恒为 0；
//   unconfirmed_count = read_count - confirmed_count（已读未确认，不含未读家长）

// Response
{
  "list": [
    {
      "id": 1,
      "category": "homework",
      "category_label": "作业",
      "title": "周末作业通知",
      "content": "各位家长您好，本周作业如下：1. 复习本周学过的儿歌...",
      "class_names": ["小一班", "小二班"],
      "need_confirm": true,
      "status": 2,
      "status_label": "已发布",
      "read_count": 25,
      "total_count": 30,
      "read_rate": "83%",
      "confirmed_count": 20,
      "unconfirmed_count": 5,
      "attachments_count": 2,
      "published_at": "2026-03-19T09:00:00Z",
      "created_at": "2026-03-19T08:50:00Z"
    }
  ],
  "total": 6,
  "page": 1,
  "page_size": 20,
  "stats": {
    "total_count": 6,
    "published_count": 3,
    "avg_read_rate": "56%"
  }
}
```

> `stats` 基于老师可见的**完整通知集**，不随 `status` / `category` / `page` / `page_size` 变化；
> `avg_read_rate` 只平均已发布且目标家长数大于 0 的通知，撤回通知不参与。无符合条件通知时为 `null`。

---

### GET `/teacher/notices/:id`

> 通知详情（含已读统计）。草稿仅创建者可读，其他老师得到 404。
>
> 专属园详情返回布尔字段 `can_edit`。当前老师是原作者且通知为草稿（0）或定时待发（1）时才为 `true`。同班其他老师仍可查看目标班内的定时通知。共享园沿用原权限，不返回该字段。
>
> 当前老师有编辑权时，详情还返回 `class_ids` 数字数组，按班级编号升序列出保存时的接收范围。未指定班级的草稿返回 `[]`。只读详情省略此字段。`class_names` 仅用于展示。恢复选择按编号逐个比对当前任教名单，同名或更名不改变原目标。旧服务未返回编号、名单读取失败或不能完整匹配时，保留本地输入，重试核对后再保存或发布。提交时仍由服务端核验班级和编辑权限。

```json
// Response
{
  "id": 1,
  "category": "homework",
  "category_label": "作业",
  "title": "周末作业通知",
  "content": "各位家长您好，本周作业如下：1. 复习本周学过的儿歌；2. 完成手工制作《我的家》...",
  "class_names": ["小一班", "小二班"],
  "need_confirm": true,
  "status": 2,
  "can_edit": false,              // 仅专属园返回
  "scheduled_at": null,
  "published_at": "2026-03-19T09:00:00Z",
  "attachments": [
    {
      "id": 10,
      "file_url": "https://cdn.example.com/uploads/notice/1.jpg", // 1 小时签名 URL
      "file_type": "image",
      "file_name": "活动照片1.jpg",
      "file_size": 512000
    }
  ],
  "read_stats": {
    "read_count": 25,
    "unread_count": 5,
    "confirmed_count": 20,
    "unconfirmed_count": 5,       // 已读未确认（need_confirm=false 时为 0）
    "total_count": 30,            // 分母=目标范围去重家长数（多孩只计一人）；形状不变，口径已变
    "read_rate": "83%"
  },
  "creator": {
    "id": 1,
    "nickname": "李老师",
    "avatar": "https://cdn.example.com/avatar/1.jpg"
  },
  "created_at": "2026-03-19T08:50:00Z"
}
```

> `read_stats` 的 `read_count` / `confirmed_count` / `unconfirmed_count` / `total_count` 均为**目标范围去重家长数**；
> 目标范围外的脏日志（无关班、非本园）不计入。`need_confirm=false` 时 `confirmed_count` / `unconfirmed_count` 恒为 0。

---

### POST `/teacher/notices`

> 创建 / 发布通知

```json
// Request
{
  "category": "homework",
  "title": "周末作业通知",
  "content": "各位家长您好，本周作业如下...",
  "class_ids": [1, 2],            // 接收班级；status=0 草稿可为空，status=1/2 必填非空；均须为任教班级，否则拒绝
  "status": 2,                    // 可选：0 草稿 / 1 定时待发 / 2 立即发布；省略等价 2
  "attachments": [
    {
      "file_url": "https://cdn.example.com/uploads/notice/1.jpg", // 1 小时签名 URL
      "file_type": "image",       // 仅 image；最多 9 张；单张 file_size ≤ 20971520
      "file_name": "活动照片1.jpg",
      "file_size": 512000
    }
  ],
  "need_confirm": true,
  "scheduled_at": null,           // status=1 必填：带时区 RFC3339 且晚于当前时间；其余状态忽略
  "template_id": null             // 使用的模板 ID，可选
}

// 状态与完整性
// status=0 草稿：标题或正文至少一项非空；class_ids 可为空
// status=1 定时：标题、正文、class_ids 均非空；scheduled_at 必须是 `2026-11-01T09:00:00+08:00` 形式
// status=2 发布：标题、正文、class_ids 均非空
// need_confirm 默认 false；显式 true 时要求家长确认一次，不设确认截止。
// 附件校验先于落库：非 image / 超过 9 张 / 单张超 20MB → 400，整单不保存

// Response
{
  "id": 1,
  "status": 2,
  "status_label": "已发布",
  "created_at": "2026-03-19T09:00:00Z"
}
```

---

> `need_confirm` 默认 `false`。v1 不设确认截止；家长确认只执行一次。

### PUT `/teacher/notices/:id`

> 编辑通知（仅草稿 / 定时待发状态可编辑；已发布/已撤回返回业务错误）
>
> 专属园仅允许原作者编辑。其他老师修改可见的定时通知（包括退回草稿）返回 403，原内容、接收范围和定时投递保持不变。他人草稿仍返回 404。作者再次提交发布或定时时，继续按园所设置审核。
>
> 专属园任职信息变动使旧会话过期后，原作者须重新登录。只有同一园、同一老师身份和联系记录仍有编辑权，才可保留该通知当前关联的本人原图。提交详情返回的 `file_url` 即可，服务端重新核实来源并按原文件保存。新增图片仍须由本人在当前授权下上传。更新只认路径中的通知编号，创建不得沿用其他通知的历史授权。
>
> `status` 省略 = 保持当前状态；显式传 2 = 发布草稿 / 立即发布（校验完整性并写 `published_at`）；显式传 0/1 可把草稿与定时互相切换。`attachments` 按提交列表整体替换（不传即清空）。

```json
// Request
{
  "category": "homework",
  "title": "周末作业通知（修改版）",
  "content": "各位家长您好，本周作业更新如下...",
  "class_ids": [1, 2],            // status=0 可为空（草稿可先不选班），status=1/2 必填非空
  "status": 2,                    // 可选：0 草稿 / 1 定时待发 / 2 发布；省略保持当前状态
  "attachments": [
    {
      "file_url": "https://cdn.example.com/uploads/notice/1.jpg", // 1 小时签名 URL
      "file_type": "image",
      "file_name": "活动照片1.jpg",
      "file_size": 512000
    }
  ],
  "need_confirm": true,
  "scheduled_at": null            // status=1 必填：带时区 RFC3339 且晚于当前时间
}

// 完整性：status=0 要求标题或正文至少一项非空；status=1/2 要求标题、正文、class_ids 均非空；need_confirm 默认 false，不设确认截止。
// 发布失败（如正文为空）返回 400 且草稿内容不变。

// Response
{
  "id": 1,
  "status": 0,
  "updated_at": "2026-03-19T09:10:00Z"
}
```

---

### POST `/teacher/notices/preview`

> 发布前预览家长端卡片；不创建通知。接收人数与发布后的 `read_stats.total_count` 同口径，按家长账号去重。

```json
// Request：新建预览同 POST /teacher/notices，status 省略时按 2 校验
// 专属端编辑预览另传数字字段 notice_id，取自待编辑的原通知
{
  "category": "activity",
  "title": "秋季运动会",
  "content": "请家长按安排到场。",
  "class_ids": [1, 2],
  "need_confirm": false,
  "attachments": []
}

// Response
{
  "title": "秋季运动会",
  "content": "请家长按安排到场。",
  "category": "activity",
  "category_label": "活动",
  "class_names": ["小一班", "小二班"],
  "class_count": 2,
  "recipient_count": 27,
  "need_confirm": false,
  "attachments": []
}
```

> 专属端传 `notice_id` 时按编辑权限核验原通知。不可见返回 404，可见但无权编辑的定时通知返回 403，已发布等不可编辑状态返回 40012。仅可按上方更新规则保留原图，预览签发前再次校验。缺少编号时按新建处理。无法证明来源或关联的附件返回 40014。
>
> 同一家长多个孩子在目标范围内只计一人；预览不写 `notices` / `notice_targets` / 附件。
> `status` 与 `scheduled_at` 校验和 `POST /teacher/notices` 完全一致：省略 `status` 才按发布校验；
> 非法状态、定时通知缺少/使用过期 `scheduled_at` 均返回相同的 `400` / `40014`。

---

### DELETE `/teacher/notices/:id`

> 删除通知（仅草稿可删除；非草稿返回 400 业务错误，需先撤回/等待发送）。
>
> **Legacy compatibility only**：v1 页面不暴露删除入口。

```json
// Response
{}
```

---

### PUT `/teacher/notices/:id/revoke`

> 撤回已发布的通知（仅 `status=2` 可撤回；草稿/定时返回 400 业务错误）。
>
> **Legacy compatibility only**：v1 页面不暴露撤回入口；存量撤回通知只读展示。

```json
// Request
{}

// Response
{
  "id": 1,
  "status": 3,
  "status_label": "已撤回"
}
```

---

### POST `/teacher/notices/:id/remind`

> 一键提醒未读家长。只写站内消息，不承诺微信订阅消息；已读未确认/已确认家长不在提醒范围。
>
> 专属园按整条通知的目标范围核验。家长端停用或老师不能覆盖所有目标班级时返回 403，不部分发送，也不占用 24 小时去重窗口。核验服务暂不可用时返回 503。
>
> 同一通知同一家长以 `notice_reminders.(notice_id,user_id)` 唯一键实现滚动 24 小时去重；重复或并发点击不会重复写消息。提醒不改变已读/已确认统计。

```json
// Request
{}

// Response
{
  "notice_id": 1,
  "reminded_count": 5,
  "skipped_count": 0,
  "unread_count": 5,
  "message": "已向5位未读家长发送提醒"
}
```

> `skipped_count` 表示本次因 24 小时窗口已存在而跳过的未读家长数；`unread_count` 是提醒后的当前未读家长数。

---

### GET `/teacher/notices/:id/read-status`

> 已读 / 未读 / 已确认 / 待确认家长名单（每家长一行，多孩去重）

```json
// Query: ?status=unread&q=乐乐&page=1&page_size=50
// status: unread=未读（无读记录，默认） / unconfirmed=已读未确认 / confirmed=已确认 / read=已读（含已确认）
//         非法值返回 400（业务码 40014）
// q: 可选，按家长昵称或代表幼儿姓名模糊搜索；不改变四个全量计数
// page / page_size: 名单分页，默认 1 / 20，page_size 上限 100

// Response
{
  "notice_id": 1,
  "list": [
    {
      "user_id": 10,
      "parent_name": "王小明妈妈",
      "avatar": "https://cdn.example.com/avatar/10.jpg",
      "student_name": "王小明",
      "relation": "mother",
      "is_read": true,
      "read_at": "2026-03-19T09:15:00Z",
      "is_confirmed": true,
      "confirmed_at": "2026-03-19T09:16:00Z"
    },
    {
      "user_id": 11,
      "parent_name": "李小花爸爸",
      "avatar": "https://cdn.example.com/avatar/11.jpg",
      "student_name": "李小花",
      "relation": "father",
      "is_read": false,
      "read_at": null,
      "is_confirmed": false,
      "confirmed_at": null
    }
  ],
  "total": 30,                 // 筛选后的名单行数（每家长一行）
  "page": 1,
  "page_size": 50,
  "read_count": 25,            // 以下计数为全量口径，不受 status / page / page_size 影响
  "unread_count": 5,
  "confirmed_count": 20,
  "unconfirmed_count": 5,      // 已读未确认 = read_count - confirmed_count
  "total_count": 30            // 目标范围去重家长数（分母）
}
```

> **计数口径**：`read_count` / `unread_count` / `confirmed_count` / `unconfirmed_count` / `total_count`
> 都是目标范围内按家长去重（`COUNT(DISTINCT user_id)`）的全量统计，切换 `status` 或翻页不改变它们。
> `need_confirm=false` 的通知 `confirmed_count` / `unconfirmed_count` 恒为 0，此时 `status=confirmed|unconfirmed` 返回空名单。
>
> **多孩口径**：同一家长多个孩子在目标范围内时名单只出一行，`student_name` / `relation` 取目标范围内**最小 `student_id`** 的幼儿作代表；
> `total` 因此等于去重家长数，不会超过 `total_count`。
>
> **状态口径**：`unconfirmed` 只包含「已读但未确认」的家长，不含未读家长；`read` 包含已确认的家长。
> 老师端「待确认」与家长端 `pending`（全部未确认，含未读）不是同一个数，属预期差异。
>
> 通知不存在或不在任教范围内返回 `404`。

---

### GET `/teacher/notices/templates`

> 通知模板列表

```json
// Query: ?category=homework&page=1&page_size=20

// Response
{
  "list": [
    {
      "id": 1,
      "category": "homework",
      "category_label": "作业",
      "title": "周末作业通知",
      "content": "各位家长您好，本周作业如下：1. 复习本周学过的儿歌；2. 完成手工制作《我的家》；3. 请家长和孩子一起阅读绘本30分钟。请于下周一前完成，感谢配合！",
      "usage_count": 12,
      "created_at": "2026-01-15T10:00:00Z"
    },
    {
      "id": 2,
      "category": "activity",
      "category_label": "活动",
      "title": "春季出游通知",
      "content": "各位家长您好，我们将于3月25日组织春季出游活动...",
      "usage_count": 3,
      "created_at": "2026-02-20T14:00:00Z"
    }
  ],
  "total": 8
}
```

---

### POST `/teacher/notices/templates`

> 创建通知模板

```json
// Request
{
  "category": "homework",
  "title": "每日作业通知",
  "content": "各位家长您好，今日作业如下：..."
}

// Response
{
  "id": 3,
  "created_at": "2026-03-19T10:00:00Z"
}
```

---

### PUT `/teacher/notices/templates/:id`

> 编辑模板

```json
// Request
{
  "category": "homework",
  "title": "每日作业通知（更新版）",
  "content": "各位家长您好，今日作业更新如下：..."
}

// Response
{
  "id": 3,
  "updated_at": "2026-03-19T10:30:00Z"
}
```

---

### DELETE `/teacher/notices/templates/:id`

> 删除模板

```json
// Response
{}
```
