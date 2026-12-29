# 家长端 API — 接送

> 基础路径：`/api/v1/parent` | 鉴权：`Authorization: Bearer <token>`（角色 `parent`）
>
> Response 均为 `data` 部分，省略外层 `{ "code": 0, "message": "success" }` 包装。

---

## 关系枚举（`relation` / `pickup_relation`）

接送关系统一为 **9 个稳定代码**，中文标签由前端映射；服务端不返回 `relation_label`。

| code | 中文标签 |
| --- | --- |
| `father` | 爸爸 |
| `mother` | 妈妈 |
| `grandfather` | 爷爷 |
| `grandmother` | 奶奶 |
| `maternal_grandfather` | 外公 |
| `maternal_grandmother` | 外婆 |
| `uncle` | 叔叔 |
| `aunt` | 阿姨 |
| `other` | 其他 |

- 旧 5 个 code（`father` / `mother` / `grandfather` / `grandmother` / `other`）继续有效，新增 4 个。
- 写接口（添加 / 编辑授权接送人）接受上表 9 个中文标签作为过渡兼容，并**归一化为代码落库**；
  存量历史数据若已是中文，读取时**原样返回**，前端映射需同时兼容 code 与中文标签。
- 不在上表内的值一律拒绝（校验错）。

---

## 孩子上下文（`student_id`）

本模块所有端点都以「某个孩子」为作用域，`student_id` 统一走 query：

- 传了 `student_id`：必须是当前家长已绑定的孩子；不属于该家长 → `403`。
- 未传：仅当家长只绑定 **1 个孩子**时自动取该孩子；绑定多个孩子时返回 `422`
  （提示显式指定 `student_id`），**不回退到第一个孩子**。
- `DELETE /parent/pickup/authorized-persons/:id` 例外：**必须**显式传 `student_id`
  （缺失即 `422`），避免误删其他孩子的授权人。

---

### POST `/parent/pickup/designate`

> 指定今日接走人（本次契约变更新增）
>
> 指定结果覆盖该孩当日此前的指定，并使该孩当日已生成的接送凭证全部失效。
> 被指定人必须是该孩**已审核通过且有效**（未撤销、未过期）的授权接送人。

```json
// Query: ?student_id=1        // 缺省规则见「孩子上下文」
// Body
{
  "authorization_id": 3
}

// Response
{
  "student_id": 1,
  "authorization_id": 3,
  "person": {
    "name": "奶奶（张三）",
    "relation": "grandmother",
    "avatar": "https://cdn.example.com/pickup/person/3.jpg"
  },
  "designated_at": "2026-03-19T08:00:00Z"
}
```

**错误**：被指定人未审核通过 / 已撤销 / 已过期 / 不属于该孩 → `40300`；当日已接走（终态）→ `40900`「今日接送已完成，不能更改接走人」

---

### GET `/parent/pickup/designation`

> 只读查「今日接走人」指定（本次新增，供授权人列表展示当前指定）
>
> 与 `GET /pickup/qrcode` 的区别：本端点**无副作用**，不会按需生成凭证。
> 未指定时 `designated` 为 `false`（不是错误）。
> 指定人后来被撤销 / 过期 / 删除时，`designated` 仍为 `true`，但 `state=auth_invalid`、`valid=false`。

```json
// Query: ?student_id=1

// Response — 已指定且仍有效
{
  "student_id": 1,
  "designated": true,
  "state": "active",
  "valid": true,
  "authorization_id": 3,
  "person": {
    "id": 3,
    "name": "奶奶（张三）",
    "relation": "grandmother",
    "avatar": "https://cdn.example.com/pickup/person/3.jpg"
  }
}

// Response — 已指定但授权已失效（撤销 / 过期 / 删除）
{
  "student_id": 1,
  "designated": true,
  "state": "auth_invalid",
  "valid": false,
  "authorization_id": 3,
  "person": {
    "id": 3,
    "name": "",
    "relation": "",
    "avatar": ""
  }
}

// Response — 未指定
{
  "student_id": 1,
  "designated": false,
  "state": "none",
  "valid": false,
  "person": null
}
```

**字段说明**：

- `state`：`none` 未指定 / `active` 已指定且授权有效 / `auth_invalid` 已指定但授权已失效
- `valid`：等价于 `state == "active"`
- `designated`：兼容字段，仅表示「当日是否存在指定」，不代表授权仍有效

---

### GET `/parent/pickup/qrcode`

> 获取接送二维码（绑「学生 + 今日接走人」）
>
> 本端点返回当日状态机，**不因未指定 / 授权失效 / 已接走而报 4xx**；除此以外，4xx 只留给越权、参数错误与日末发码窗口关闭：
> 只有 `state=active` 时 `qr_code` 非空；`student` 始终返回；`person` 仅在 `active` 时非空。
> 凭证当日过期、一次有效；同一接走人刷新**复用同一张码**，换指定人则旧码立即失效。
>
> 状态判定顺序：当日最后一条记录为接走 → `verified`（不再发新码）；否则无指定 → `not_designated`；
> 指定人已不在有效授权集合 → `auth_invalid`；其余 → `active`。

```json
// Query: ?student_id=1

// Response — 可出示（active）
{
  "state": "active",
  "state_label": "可出示",
  "qr_code": "a3f9c2e81b0d4f6a7c5e9d2b8a4f1c6e",
  "student": {
    "id": 1,
    "name": "王小明",
    "photo": "https://cdn.example.com/student/1.jpg"
  },
  "person": {
    "name": "奶奶（张三）",
    "relation": "grandmother",
    "photo": "https://cdn.example.com/pickup/person/3.jpg"
  },
  "expire_at": "2026-03-19T23:59:59+08:00"
}

// Response — 未指定今日接走人（not_designated）
{
  "state": "not_designated",
  "state_label": "未指定接走人",
  "qr_code": null,
  "student": { "...": "同上" },
  "person": null,
  "expire_at": null
}

// Response — 指定人授权已失效（auth_invalid）
{
  "state": "auth_invalid",
  "state_label": "接走人授权已失效",
  "qr_code": null,
  "student": { "...": "同上" },
  "person": null,
  "expire_at": null
}

// Response — 今日已完成接走（verified）
{
  "state": "verified",
  "state_label": "已核验",
  "qr_code": null,
  "student": { "...": "同上" },
  "person": null,
  "expire_at": null
}
```

**字段说明**：

- `state`：`not_designated` / `auth_invalid` / `active` / `verified`
- `state_label`：`未指定接走人` / `接走人授权已失效` / `可出示` / `已核验`
- `qr_code`：纯随机串，**不内嵌学生标识等可枚举数据**；非 `active` 时为 `null`
- `student.photo` / `person.photo`：供老师侧人证对照（码上带名字方案）
- 响应**不含** `qr_image_url`（二维码图片由前端本地渲染）
- 日末 `23:59:59` 后发码窗口关闭：返回 `40900`「今日接送码已停止签发，请明天再试」，不得返回已过期的 `active` 凭证。

---

### GET `/parent/pickup/records`

> 接送记录（分页）
>
> **按当前孩子隔离**：只返回该孩子的记录，不混入其他孩子。`student_id` 缺省规则见「孩子上下文」。

**Query 参数**：

- `student_id`（可选）：指定孩子，须为当前家长已绑定的孩子；缺省规则见「孩子上下文」
- `page`（可选）：默认 1
- `page_size`（可选）：默认 20，最大 50

```json
// Request: ?student_id=1&page=1&page_size=20

// Response
{
  "list": [
    {
      "id": 301,
      "date": "2026-03-19",
      "type": 2,
      "type_label": "接走",
      "pickup_name": "爸爸（王明）",
      "pickup_relation": "father",
      "recorded_at": "2026-03-19T17:30:25Z",
      "is_abnormal": false
    },
    {
      "id": 300,
      "date": "2026-03-19",
      "type": 1,
      "type_label": "入园",
      "pickup_name": "妈妈（李丽）",
      "pickup_relation": "mother",
      "recorded_at": "2026-03-19T07:52:18Z",
      "is_abnormal": false
    }
  ],
  "total": 88,
  "page": 1,
  "page_size": 20
}
```

---

### GET `/parent/pickup/today`

> 今日接送状态聚合（本次契约变更新增）
>
> `state` 只由**当日最后一条接送记录的方向**决定，不依赖其他数据；
> `in_park_minutes` 只在「当日有送入且有接走」时计算，只有接走（脏数据）时为 `null`。

**Query**：`student_id`（可选；规则见「孩子上下文」）

```json
// Request: ?student_id=1

// Response — 在园中
{
  "date": "2026-03-19",
  "student_id": 1,
  "state": "in_park",
  "state_label": "在园中",
  "timeline": [
    {
      "id": 300,
      "type": 1,
      "type_label": "送入",
      "method": 1,
      "method_label": "扫码",
      "pickup_name": "",
      "pickup_relation": "",
      "is_abnormal": false,
      "recorded_at": "2026-03-19T07:52:18+08:00"
    }
  ],
  "first_drop_at": "2026-03-19T07:52:18+08:00",
  "last_pickup_at": null,
  "in_park_minutes": null,
  "pickup_deadline": "16:00"
}
```

**字段说明**：

- `state`：`not_arrived` 当日无记录 / `in_park` 最后一条为送入 / `picked_up` 最后一条为接走
- `state_label`：`未入园` / `在园中` / `已接走`
- `timeline`：当日全部记录按 `recorded_at` 升序；`type` 1 送入 / 2 接走，`method` 1 扫码 / 2 手动
- `first_drop_at` / `last_pickup_at`：当日首次送入 / 最后接走时刻，缺失为 `null`
- `in_park_minutes`：首次送入 → 最后接走之间的整分钟数；任一缺失时为 `null`
- `pickup_deadline`：取班级接送截止时间（`HH:mm`）；班级未配置或值非法时回退 `"16:00"`

---

### GET `/parent/pickup/authorized-persons`

> 授权接送人列表（分页）
>
> **按当前孩子隔离**：授权记录挂在具体学生下（`student_id` 是授权记录自身的归属孩子），
> 列表只返回该孩子的授权人，不是家庭级名单；`student_id` 缺省规则见「孩子上下文」。
>
> **本次契约变更**：响应字段改为与实现一致 ——
> 移除 `id_card_tail`（不暴露证件号）、`status_label`（语义并入 `review_status_label`）；
> `phone` 为脱敏值；补 `review_status` / `review_status_label` 与分页字段；
> 新增 `valid` 过滤参数。

**Query 参数**：

- `student_id`（可选）：指定孩子，须为当前家长已绑定的孩子；缺省规则见「孩子上下文」
- `valid`（可选）：传 `1` 时只返回「有效授权人」
  （`status=1` 且 `review_status=1` 且 `allow_pickup=true` 且 `expire_at` 为空或 `>= 当前时间`）；
  不传时返回全部未软删记录（含待审核 / 已拒绝 / 已撤销 / 已过期）
- `page`（可选）：默认 1
- `page_size`（可选）：默认 20，最大 50

```json
// Request: ?student_id=1&page=1&page_size=20

// Response
{
  "list": [
    {
      "id": 1,
      "student_id": 1,
      "student_name": "王小明",
      "class_name": "小一班",
      "name": "爸爸（王明）",
      "relation": "father",
      "phone": "138****8888",
      "avatar": "https://cdn.example.com/pickup/person/1.jpg",
      "auth_type": "permanent",
      "auth_type_label": "长期授权",
      "allow_pickup": true,
      "allow_view_record": true,
      "allow_view_status": false,
      "allow_growth_view": false,
      "notify_on_pickup": true,
      "status": 1,
      "review_status": 1,
      "review_status_label": "已通过"
    }
  ],
  "total": 3,
  "page": 1,
  "page_size": 20
}
```

**字段说明**：

- `phone`：脱敏后返回，不返回完整号码
- **不返回**证件号相关字段
- `relation`：关系代码，取值见「关系枚举」；前端按 code 映射中文标签
- `student_id` / `student_name`：该授权人所属的孩子（授权是孩子级，不是家庭级）
- `review_status`：`0` 待审核 / `1` 已通过 / `2` 已拒绝（来源 `domain.PickupAuthorization.ReviewStatus`）
- `status`：`1` 有效 / `0` 已撤销（与 `review_status` 是两套独立状态）
- 「有效授权人」判定口径 = `status = 1` **且** `review_status = 1` **且** `allow_pickup = true` **且未过期**
  （`expire_at` 为空或 `>= 当前时间`），且记录未软删；与老师端选人列表、后端二次校验同一口径

---

### POST `/parent/pickup/authorized-persons`

> 添加授权接送人
>
> 授权人挂在该孩子下：`student_id` 走 **query**（与列表接口一致），body 中的同名字段被忽略。
> `relation` 必须是「关系枚举」中的 9 个 code（过渡期也接受 9 个中文标签，服务端归一化为 code）；
> 未知值返回校验错。
> `expire_at` 为可选 RFC3339 时间，省略或 `null` 表示长期有效；非法值返回校验错。
>
> 🔶 **[GAP] `sms_code`**：v1 短信通道关闭（`POST /auth/sms/send` 固定 403，见 #162），
> 本接口**仍接收** `sms_code` 但**不校验**，缺失也不报错。短信场景码 `authorization`
> 与强制校验另立切片，恢复前不得依赖该字段。

```json
// Request: ?student_id=1
{
  "name": "爷爷（王建国）",
  "relation": "grandfather",
  "phone": "13600005555",
  "sms_code": "123456",
  "id_card_number": "3101...",
  "avatar": "https://cdn.example.com/uploads/pickup/person_new.jpg",
  "auth_type": "permanent",
  "expire_at": "2027-03-19T00:00:00+08:00",
  "allow_pickup": true,
  "allow_view_record": true,
  "allow_view_status": false,
  "allow_growth_view": false,
  "notify_on_pickup": true
}

// Response
{
  "id": 4,
  "status": 0,
  "status_label": "待审核",
  "review_status": 0,
  "review_status_label": "待审核",
  "created_at": "2026-03-19T10:00:00Z"
}
```

**字段说明**：

- 新记录一律 `review_status = 0`（待审核）
- `phone` 创建时必填、编辑时可留空；提交值必须匹配 `^1[3-9]\d{9}$`，掩码手机号不可提交，非法格式返回校验错
- 响应里的 `status` / `status_label` 是 `review_status` 的**兼容别名**（同名不同义）：
  创建响应 `status` 表示审核状态，而列表项 `status` 表示有效性（1 有效 / 0 已撤销）。
  新代码请读取 `review_status` / `review_status_label`
- `expire_at`：若提交必须是合法 RFC3339，且会原样落库；非法值返回校验错

---

### PUT `/parent/pickup/authorized-persons/:id`

> 编辑授权接送人（部分更新）
>
> `relation` 如提交，校验规则同添加接口（9 个 code，过渡期兼容 9 个中文标签并归一化）。
> `phone` 如提交必须匹配 `^1[3-9]\d{9}$`，留空表示不修改；掩码或非法格式返回校验错。
> `expire_at` 如提交必须是合法 RFC3339，非法值返回校验错。
>
> **重新审核规则**：实质字段（`name` / `phone` / `relation` / `avatar` / `expire_at`）
> 任一发生变更 → 重置 `review_status=0`（待审核）、`audited_at=null`、`audit_remark=""`；
> 仅修改 `allow_*` / `notify_on_pickup` / `auth_type` 不触发重审。
> 专属家长端回传当前授权人已有的同一张照片时，核验来源后保留原图，不要求编辑人是上传人。其他监护人不能借此把未关联的照片挂到该授权人名下。更换照片仍须使用本人在当前园所和身份下上传的接送照片，并重新审核。
>
> **今日指定联动**：若该授权人是该孩的今日指定人，且编辑后变为待审核 / 已撤销 / 已过期 / `allow_pickup=false`，
> 则在同一事务内清除今日指定并使该孩当日已生成的接送凭证全部失效。

```json
// Request
{
  "name": "二姨（陈梅）",
  "relation": "aunt",
  "phone": "13700003333",
  "avatar": "https://cdn.example.com/uploads/pickup/person_new.jpg",
  "expire_at": "2027-01-01T00:00:00+08:00"
}

// Response
{
  "id": 4,
  "updated_at": "2026-03-19T10:30:00Z",
  "review_status": 0,
  "review_status_label": "待审核"
}
```

**字段说明**：`review_status` / `review_status_label` 为本次新增，返回编辑后的审核状态；
无任何字段变化时返回当前状态（不触发重审）。

---

### DELETE `/parent/pickup/authorized-persons/:id`

> 删除授权接送人（软删除）
>
> **必须显式传 `student_id`**（缺失 → `422`）。
> 若被删者正是该孩的今日指定人，在同一事务内级联：硬删当日指定行
> （`(student_id, date)` 唯一键不含 `deleted_at`，软删会挡住当日重新指定）
> + 失效该孩全部有效接送凭证；非今日指定则不影响指定与凭证。
> 重复删除同一条记录返回 `404`。

```json
// Request: ?student_id=1

// Response
{}
```
