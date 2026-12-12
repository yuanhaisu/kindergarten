# 老师端保健 API — 入园晨检

> 基础路径：`/api/v1/doctor` | 鉴权：`Authorization: Bearer <token>`（老师端小程序角色 `teacher`）
>
> `doctor` 角色只用于管理后台权限模型；小程序端不签发该角色。
> Response 均为 `data` 部分，省略外层 `{ "code": 0, "message": "success" }` 包装。

---

### GET `/doctor/health/queue`

> 当日晨检队列（待检 + 已完成）。队列由「送入登记」自动生成。

```json
// Query: ?date=2026-10-18&class_id=3
// class_id 可选；date 缺省时前端必须显式传值

// Response
{
  "list": [
    {
      "id": 101,
      "pickup_record_id": 5001,
      "student_id": 1,
      "student_name": "王小明",
      "class_name": "小一班",
      "class_id": 3,
      "check_status": 0,
      "overall_status": 0,
      "pickup_time": "07:32",
      "avatar": "https://cdn.example.com/avatar/s1.jpg"
    }
  ],
  "policy": {
    "temperature_required": false,
    "fever_threshold": 37.3
  }
}
```

`check_status`：`0` 待检 / `1` 已完成 / `2` 已跳过
`overall_status`：`0` 健康 / `1` 需观察 / `2` 劝返就医
`policy`：当前园所的体温策略。`temperature_required=true` 时提交必须带体温（`skip` 豁免）；`fever_threshold` 用于发烧判定与前端提示。

队列以当日 `pickup_records.type=1`（送入）为事实源，`LEFT JOIN morning_health_checks`。尚无晨检行的队列项返回 `id=0`，提交时由服务端按 `pickup_record_id` 前向创建；客户端不得自行伪造 `id` 或接送记录。接走记录、跨园关联、软删及班级/幼儿关联不一致的脏数据不进入队列。

---

### GET `/doctor/health/check/:id`

> 单条晨检详情（含已关联的照片）

```json
// Response
{
  "id": 101,
  "pickup_record_id": 5001,
  "student_id": 1,
  "student_name": "王小明",
  "class_name": "小一班",
  "check_status": 1,
  "temperature": 37.6,
  "throat_status": 1,
  "hand_status": 0,
  "mouth_status": 0,
  "eye_status": 0,
  "skin_status": 0,
  "overall_status": 1,
  "is_isolated": false,
  "symptom_tags": "fever,red_throat",
  "remark": "喉咙略红，提醒多喝水",
  "media": [
    {
      "id": 11,
      "file_url": "https://cdn.example.com/health/throat.jpg", // 1 小时签名 URL
      "thumb_url": "https://cdn.example.com/health/throat.jpg?x-oss-process=image/resize,w_200",
      "category": "throat"
    }
  ]
}
```

检查项取值：喉咙 `0–2`、手部 `0–3`、口腔 `0–3`、眼睛 `0–2`、皮肤 `0–3`（`0` 正常）。
`symptom_tags` 由服务端派生，客户端只读。

---

### PUT `/doctor/health/check/:id`

> 提交晨检结论。已完成的记录不可再次提交。

```json
// Request（未提交的字段保持原值）
{
  "temperature": 37.6,
  "throat_status": 1,
  "hand_status": 0,
  "mouth_status": 0,
  "eye_status": 0,
  "skin_status": 0,
  "overall_status": 1,
  "is_isolated": false,
  "remark": "喉咙略红，提醒多喝水",
  "skip": false
}
```

```json
// Response：详情字段同上，另加通知投递结果
{
  "id": 101,
  "...": "（同 GET 详情的字段）",
  "notified_count": 2,
  "notify_failed_count": 0
}
```

说明：

- `symptom_tags` **不再是请求字段**：服务端按体温与五项检查值派生；客户端传了也会被忽略。
- 检查项越界返回 `422`，晨检记录保持原状态。
- 园所要求全员测温时，未录体温返回 `422`（「本园要求全员测温，请先录入体温」）；`skip=true` 豁免。
- `overall_status` 为 `1`（需观察）或 `2`（劝返）时，系统向该生全部已绑定家长投递站内消息；
  同一记录对同一家长至多一条。投递失败不回滚结论，通过 `notify_failed_count` 暴露。
- `skip = true` 表示标记为未到园，不触发家长通知。

---

### POST `/doctor/health/check/ensure`

> 为队列中 `id=0` 的送入项前向创建 pending 晨检行，供“先传异常照片、后提交结论”使用。按 `pickup_record_id` 幂等，重复调用返回同一 `check_id`，不创建或修改接送记录。

```json
// Request
{
  "date": "2026-10-18",
  "pickup_record_id": 5001
}

// Response
{
  "id": 101,
  "pickup_record_id": 5001,
  "check_status": 0
}
```

- 送入项不存在、跨园或脏关联 → `404`；晨检行与队列事实冲突 → `409`。

---

### POST `/doctor/health/checks/batch`

> 老师晨检“全班正常 → 点异常 → 提交”的批量入口。批量对象是当前日期的送入队列；`class_id` 可选，缺省时为当日全部班级。全班正常只覆盖待检项，已完成异常、已跳过或脏数据不会被覆盖。逐人执行，单条失败不阻断其余项。

```json
// Request
{
  "date": "2026-10-18",
  "class_id": 3,
  "idempotency_key": "c69f...",
  "items": [
    { "pickup_record_id": 5001, "overall_status": 0 },
    {
      "pickup_record_id": 5002,
      "overall_status": 1,
      "temperature": 37.6,
      "throat_status": 2,
      "hand_status": 0,
      "mouth_status": 0,
      "eye_status": 0,
      "skin_status": 0,
      "is_isolated": false,
      "remark": "喉咙红肿，建议多喝水"
    }
  ]
}
```

```json
// Response：即使部分失败仍为 200，逐人结果如实返回
{
  "idempotency_key": "c69f...",
  "deduplicated": false,
  "results": [
    {
      "pickup_record_id": 5001,
      "check_id": 101,
      "success": true,
      "overall_status": 0,
      "notified_count": 0,
      "notify_failed_count": 0
    },
    {
      "pickup_record_id": 5002,
      "check_id": 102,
      "success": true,
      "overall_status": 1,
      "notified_count": 2,
      "notify_failed_count": 0
    }
  ],
  "success_count": 2,
  "failure_count": 0,
  "failed_pickup_record_ids": []
}
```

失败项形如 `{"pickup_record_id":5003,"check_id":0,"success":false,"error_code":"HEALTH_CHECK_TEMPERATURE_REQUIRED","message":"..."}`。

幂等与重试：

- `idempotency_key` 必填，1–64 字符；同一 `(kindergarten_id, operator_id, idempotency_key)` 相同内容重复提交返回首次结果并置 `deduplicated=true`，不重复写晨检或通知。
- 同键不同内容 → `409 HEALTH_CHECK_BATCH_KEY_CONFLICT`；`items` 为空、超过 200 条或 `pickup_record_id` 重复 → `422`。
- 同键并发：两个请求同键但内容不同时，后到者返回上述 `409`。此时同键的另一次请求可能已经完成逐人写入并向家长投递通知，只是本请求看不到结果。客户端收到 `409` 不得换新键重放同一批，应先重新拉取队列/已完成列表核对，再决定是否提交差异项。
- 部分失败后，客户端只把 `failed_pickup_record_ids` 对应项放入新请求，并生成**新的** `idempotency_key`；原键重放只返回首次失败结果。
- 已完成且结论相同的项返回 `success=true, already_completed=true`；已完成但结论不同返回 `HEALTH_CHECK_ALREADY_COMPLETED`，保留原结论。
- 异常结论 `1/2` 的家长触达规则与单条提交一致；通知失败计入该项 `notify_failed_count`，不回滚晨检结论。
- 批量入口不支持 `skip=true`；未到园仍走单条 `PUT /doctor/health/check/:id`。
- 任何结论都不得创建、修改或伪造 `pickup_records`；无 pickup 的学生不在队列中，提交其 `pickup_record_id` 返回逐人失败 `HEALTH_CHECK_QUEUE_ITEM_NOT_FOUND`。

---

### POST `/doctor/health/check/:id/media`

> 为异常部位关联照片。文件必须先经统一上传通道上传。

```json
// 1) 先上传
// POST /api/v1/common/upload   (multipart: file, biz_type=health)
// Response: { "id": 9001, "file_url": "...", "thumb_url": "...", ... }

// 2) 再关联
// POST /api/v1/doctor/health/check/101/media
{
  "file_id": 9001,
  "category": "throat",
  "ref_desc": "咽部红肿"
}
```

```json
// Response
{
  "id": 11,
  "file_url": "https://cdn.example.com/health/throat.jpg",
  "thumb_url": "https://cdn.example.com/health/throat.jpg?x-oss-process=image/resize,w_200",
  "category": "throat"
}
```

- `category` 必须是 `throat` / `hand` / `mouth` / `eye` / `skin` 之一。
- `file_id` 必须是当前老师用户上传、`biz_type=health` 的文件。
- 晨检记录必须属于当前园所，否则返回 `404`。

---

### GET `/doctor/health/today/stats`

> 当日晨检统计（分班 + 症状分布），总人数/待检口径与 `/doctor/health/queue` 一致（当日送入队列）

```json
// Query: ?date=2026-10-18

// Response
{
  "date": "2026-10-18",
  "by_class": [
    {
      "class_id": 3,
      "class_name": "小一班",
      "total": 25,
      "pending": 2,
      "completed": 23,
      "healthy": 20,
      "observe": 2,
      "reject": 1
    }
  ],
  "symptoms": [
    { "tag": "hand_blister", "count": 2 }
  ],
  "total_students": 120
}
```
