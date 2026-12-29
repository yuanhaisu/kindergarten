# 家长端 API — 请假

> 基础路径：`/api/v1/parent` | 鉴权：`Authorization: Bearer <token>`（角色 `parent`）
>
> Response 均为 `data` 部分，省略外层 `{ "code": 0, "message": "success" }` 包装。
>
> `status_label` 全端统一：`0 待审批` / `1 已同意` / `2 已拒绝` / `3 已取消`。
> 请假类型 `leave_type`：`sick 病假` / `personal 事假` / `other 其他`。

---

### 选择孩子与查询范围

- 五个接口均先解析 URL 查询参数 `student_id`，再处理请求体。客户端应在列表、详情、创建、修改和撤销时均显式指定当前孩子。编号须为单个正整数，格式错误或重复传入返回 422。
- 专属端有多个孩子时必须明确选择，包括有同胞只享有相册保留期的情况。省略查询参数返回 422，仅在 JSON 中传编号也无效。只能选择本园当前仍有效的在读孩子，无权选择返回 403。创建时还须在请求体传相同的 `student_id`，选中了另一个合法孩子也会返回 403。
- 专属端列表及统计同时限定本园、当前申请人和所选在读孩子。用甲的上下文查询、修改或撤销乙的申请返回 404，不修改原单。共享端沿用本园申请人范围，查询参数用于解析当前上下文，列表和统计仍覆盖该申请人的本园请假。
- 例如，同一申请人为两个在读孩子各提交一单，专属端分别选中两个孩子时 `stats.all` 均为 1，共享端该申请人的全园合计为 2。

### GET `/parent/leaves`

> 请假记录列表

```json
// Query: ?student_id=1&status=&page=1&page_size=20
// status: pending / approved / rejected / canceled

// Response
{
  "list": [
    {
      "id": 101,
      "student": { "id": 1, "name": "王小明", "avatar": "..." },
      "leave_type": "sick",
      "leave_type_label": "病假",
      "reason": "感冒发烧，身体不适",
      "start_date": "2026-03-19",
      "end_date": "2026-03-21",
      "days": 3,
      "status": 1,
      "status_label": "已同意",
      "reviewer": { "nickname": "李老师" },
      "reviewed_at": "2026-03-19T08:00:00Z",
      "created_at": "2026-03-19T07:30:00Z"
    }
  ],
  "stats": { "all": 6, "pending": 1, "approved": 2 },
  "total": 5,
  "page": 1,
  "page_size": 20
}
```

> `stats` 统计上述范围内的全部申请，不受分页或 `status` 筛选影响。`total` 跟随筛选变化。`reviewer` 无审批时为 `null`，`leave_type` 缺省为 `other`。

---

### GET `/parent/leaves/:id`

> 请假详情，示例 `GET /parent/leaves/101?student_id=1`。

```json
// Response
{
  "id": 101,
  "student": {
    "id": 1,
    "name": "王小明",
    "avatar": "https://cdn.example.com/avatar/s1.jpg",
    "class_name": "小一班"
  },
  "leave_type": "sick",
  "leave_type_label": "病假",
  "reason": "感冒发烧，身体不适",
  "start_date": "2026-03-19",
  "end_date": "2026-03-21",
  "days": 3,
  "attachments": [
    {
      "id": 1,
      "file_url": "https://cdn.example.com/uploads/leave/diagnosis.jpg", // 1 小时签名 URL
      "file_type": "image",
      "file_name": "diagnosis.jpg",
      "file_size": 512000
    }
  ],
  "emergency_contact": {
    "name": "爸爸（王明）",
    "phone": "138****8888"
  },
  "status": 1,
  "status_label": "已同意",
  "reviewer": {
    "id": 1,
    "nickname": "李老师",
    "avatar": "https://cdn.example.com/avatar/1.jpg"
  },
  "reviewed_at": "2026-03-19T08:00:00Z",
  "review_remark": "注意休息，祝早日康复",
  "created_at": "2026-03-19T07:30:00Z"
}
```

> `attachments` 按上传顺序返回（`sort_num, id` 升序），最多 3 张；无附件时为 `[]`。
> `emergency_contact` 选填，未填写时为 `null`；`reviewer` 无审批时为 `null`。

---

### POST `/parent/leaves`

> 提交请假申请，示例 `POST /parent/leaves?student_id=1`。

```json
// Request
{
  "student_id": 1,
  "leave_type": "sick",          // 可选：sick / personal / other，缺省 other
  "reason": "感冒发烧，身体不适",
  "start_date": "2026-03-19",
  "end_date": "2026-03-21",
  "attachments": [
    {
      "file_url": "https://cdn.example.com/uploads/leave/diagnosis.jpg", // 1 小时签名 URL
      "file_type": "image",
      "file_name": "diagnosis.jpg",
      "file_size": 512000
    }
  ],
  "emergency_contact": {         // 选填
    "name": "爸爸（王明）",
    "phone": "13888888888"
  }
}

// Response
{
  "id": 101,
  "status": 0,
  "status_label": "待审批",
  "created_at": "2026-03-19T07:30:00Z"
}
```

> `attachments` 最多 3 张、仅图片（`file_type=image`）、单张不超过 20MB；任一不满足返回参数错误（422）且整单不创建。

---

### PUT `/parent/leaves/:id`

> 修改请假申请，示例 `PUT /parent/leaves/101?student_id=1`。仅待审批状态可修改。申请所属孩子由原单确定，修改字段为原因、起止日期和天数。修改不替换附件。

```json
// Request
{
  "reason": "感冒发烧，高烧不退",
  "end_date": "2026-03-22"
}

// Response
{
  "id": 101
}
```

---

### PUT `/parent/leaves/:id/cancel`

> 撤销请假申请，示例 `PUT /parent/leaves/101/cancel?student_id=1`。仅待审批状态可撤销，已同意、已拒绝或已取消返回 40048，状态不变。

```json
// Request
{}

// Response
{
  "id": 101,
  "status": 3,
  "status_label": "已取消"
}
```
