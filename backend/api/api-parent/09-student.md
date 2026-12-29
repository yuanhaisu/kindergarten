# 家长端 API — 学生信息

> 基础路径：`/api/v1/parent` | 鉴权：`Authorization: Bearer <token>`（角色 `parent`）
>
> Response 均为 `data` 部分，省略外层 `{ "code": 0, "message": "success" }` 包装。

---

### GET `/parent/student/profile`

> 获取当前孩子的档案。`student_id` 是孩子上下文的唯一权威来源，服务端不得回退到首孩。

```json
// Query: ?student_id=1

// Response
{
  "id": 1,
  "name": "王小明",
  "avatar": "https://cdn.example.com/avatar/s1.jpg",
  "gender": 1,
  "birthday": "2021-09-15",
  "age": "4岁",
  "student_no": "2025001",
  "health_note": "对花生过敏",
  "class_name": "小一班",
  "enroll_date": "2025-09-01",
  "contacts_status": "ok",
  "parents": [
    {
      "id": 10,
      "name": "王明",
      "nickname": "王明",
      "relation": "father",
      "relation_label": "爸爸",
      "is_primary": true,
      "avatar": "https://cdn.example.com/avatar/p1.jpg",
      "phone": "138****6721"
    },
    {
      "id": 11,
      "name": "李丽",
      "nickname": "李丽",
      "relation": "mother",
      "relation_label": "妈妈",
      "is_primary": false,
      "avatar": "",
      "phone": ""
    }
  ]
}
```

- `student_id` 为非法格式或 `0` → `422`（`42200`）。
- 未传 `student_id` 时，仅当家长在当前园所恰好绑定 1 个可见孩子时自动解析；绑定多个孩子时必须显式选择，返回 `422`（`42200`），不得回退首孩。
- `student_id` 不属于当前家长、不属于当前园所、孩子已软删或绑定关系已失效 → `403`（`40300`），`data` 为 `null`。
- `parents` 只展示当前孩子已有的真实家长/监护人关系；无数据返回 `[]`。`phone` 为服务端脱敏后的真实手机号，未填写时为空字符串；不提供紧急联系人维护能力。
- `contacts_status=ok` 表示联系人查询成功；查询失败时返回 `contacts_status=unavailable`、`parents=[]`，档案其余字段仍可读，前端展示中性不可用与重试。

---

### PUT `/parent/student/profile`

> 更新当前孩子的有限档案字段。写操作必须以服务端解析并校验后的孩子为准。

```json
// Request（student_id 也可放在 query；两者同时出现时必须一致）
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

- `student_id` 可来自 body 或 query；两者同时提供且不一致 → `422`（`42200`）。两者都未提供时按 GET 的单孩自动解析规则处理，多孩必须显式选择。
- 非法格式、`0`、多孩缺省 → `422`（`42200`）；跨孩子、未绑定、不可见或写后记录不可读 → `403`（`40300`），`data` 为 `null`。
- `avatar`、`health_note`、`address` 必须为字符串，显式 `null` → `422`（`42200`）。`avatar` 请求值最多 8192 字节，规范化后最多 500 字符。`health_note`、`address` 分别最多 500、256 字符。`health_note` 空字符串表示清空，不得写成占位文本。
- 专属园中，同一孩子的有效监护人均可回传 GET 返回的原头像签名地址。保存时，图片必须仍是该孩子的当前头像，且来自本园家长端、用途为 `avatar`、未删除。其他孩子的头像、未关联的上传和已被替换的旧图均按新图校验。新增或更换私有头像须由当前监护人以本园有效身份上传。校验失败返回 `422`（`42200`），本次提交的备注等字段也不写入。
- 紧急联系人只读；本接口不接受联系人维护字段。

兼容策略（ADR-0009 安全例外）：始终携带合法 `student_id` 的既有客户端行为不变；单孩客户端省略 `student_id` 仍可自动解析。多孩客户端省略 `student_id` 时立即失败关闭（`422`），不再提供可能串孩的首孩回退兼容窗口。该例外由 #290 H12/G12、#302/G12 与 #307 批准，仅适用于孩子上下文安全歧义；不删除路由或响应字段，也不新增最低客户端版本要求。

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
- 同园多个有效幼儿对应同一学号时返回 `409`（`40902`），提示联系园所核对，不自动选择。重新绑定已解除的关系会复用原关系行和创建时间，关系为 `other`，不自动恢复主要监护人标记。

---

### DELETE `/parent/students/:id`

> 解除孩子绑定

路径参数 `:id` 使用幼儿 ID（绑定响应中的 `student.id`）。仅解除当前园所、当前家长与该幼儿的有效关系。关系不存在或已解除时返回 404。旧调用方若传家庭关联行 ID，升级前需同步改用幼儿 ID。

```json
// Response
{}
```
