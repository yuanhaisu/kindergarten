# 家长端 API — 学生信息

> 基础路径：`/api/v1/parent` | 鉴权：`Authorization: Bearer <token>`（角色 `parent`）
>
> Response 均为 `data` 部分，省略外层 `{ "code": 0, "message": "success" }` 包装。

---

### GET `/parent/student/profile`

> 获取孩子信息

```json
// Query: ?student_id=1

// Response
{
  "id": 1,
  "name": "王小明",
  "avatar": "https://cdn.example.com/avatar/s1.jpg",
  "gender": 1,
  "birthday": "2021-09-15",
  "age": "4岁半",
  "student_no": "2025001",
  "health_note": "对花生过敏",
  "class_name": "小一班",
  "enroll_date": "2025-09-01",
  "parents": [
    { "name": "王明", "relation": "father", "relation_label": "爸爸", "is_primary": true },
    { "name": "李丽", "relation": "mother", "relation_label": "妈妈", "is_primary": false }
  ]
}
```

---

### PUT `/parent/student/profile`

> 更新孩子信息（家长可修改有限字段）

```json
// Request
{
  "student_id": 1,
  "avatar": "https://cdn.example.com/uploads/student_new.jpg",
  "health_note": "对花生和虾过敏"
}

// Response
{
  "id": 1,
  "avatar": "https://cdn.example.com/uploads/student_new.jpg",
  "health_note": "对花生和虾过敏",
  "updated_at": "2026-03-19T10:00:00Z"
}
```

---

### GET `/parent/students`

> 家长绑定的孩子列表（多孩）

> - 零孩子返回 `{"list": []}`（200），不返回 403；家长角色存在即可调用，用于首登后判断是否需要去绑孩子。
> - 无家长角色返回 `403`（`40300`，`未绑定家长身份,请联系管理员`），用于区分陈旧家长身份与零孩子家长。
> - 家长角色或孩子关系查询失败返回 `500`（`50000`，`获取孩子信息失败`），属于可重试的基础设施错误，不得当作手机号绑定门禁。
> - `relation` 按每个孩子的关系返回；`is_current` 仅在存在孩子时为 `true`。

```json
// Response
{
  "list": [
    {
      "id": 1,
      "name": "王小明",
      "avatar": "https://cdn.example.com/avatar/s1.jpg",
      "gender": 1,
      "class_name": "小一班",
      "relation": "father",
      "is_current": true
    },
    {
      "id": 5,
      "name": "王小花",
      "avatar": "https://cdn.example.com/avatar/s5.jpg",
      "gender": 2,
      "class_name": "大二班",
      "relation": "father",
      "is_current": false
    }
  ]
}
```

---

### POST `/parent/students/bind`

> 绑定孩子（通过学号；扫码结果也按学号提交）

```json
// Request
{
  "student_no": "2025001"
}

// Response
{
  "student": {
    "id": 3,
    "name": "王小华",
    "avatar": "https://cdn.example.com/avatar/s3.jpg",
    "class_name": "小二班",
    "relation": "other"
  },
  "created_at": "2026-03-20T10:00:00Z"
}
```

- 学号格式：`^[A-Za-z0-9_-]{1,32}$`；服务端 trim 后校验。
- 仅家长角色可调用；不要求账号已有孩子（刚绑完手机号、尚无孩子关系的家长可以直接加绑）。
- 同一孩子已绑定 → `409`（`40900`）；学号不存在 → `404`（`40400`）；为空或格式错误 → `422`（`42200`）。

---

### DELETE `/parent/students/:id`

> 解除孩子绑定

```json
// Response
{}
```
