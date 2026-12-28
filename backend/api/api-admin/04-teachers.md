# 04. 老师管理

> 对应前端页面：`admin/pages/teachers/index.vue`
>
> 基础路径：`/api/v1/admin`，需 `Authorization: Bearer <token>`，角色 `admin`。
>
> 状态：✅ 6 个接口已在 `server` 实现（老师 ID 为 `users.id`，档案表 `teacher_profiles`）。

---

## GET `/admin/teachers`

> 老师列表（对应前端 `getTeachers`）

仅有 `teacher:view` 时，`keyword` 匹配昵称和列表可见的手机号掩码。隐藏号段不参与名单筛选和总数计算。同时具备 `teacher:manage` 时，可按本园老师的完整号码检索。专属园仅匹配老师名册预录号码，共享园匹配账号号码。列表始终返回掩码。

```json
// Query: ?keyword=李&class_id=&status=1&page=1&page_size=20

// Response
{
  "list": [
    {
      "id": 1,
      "nickname": "李老师",
      "avatar": "https://cdn.example.com/avatar/1.jpg",
      "phone": "138****1234",
      "gender": 2,
      "classes": [
        { "class_id": 1, "class_name": "小一班", "title": "head", "title_label": "主班老师" }
      ],
      "status": 1,
      "status_label": "在职",
      "join_date": "2020-09-01",
      "created_at": "2020-09-01T08:00:00Z"
    }
  ],
  "total": 35,
  "page": 1,
  "page_size": 20
}
```

---

## GET `/admin/teachers/:id`

> 老师详情（对应前端 `getTeacher`）

列表与详情均要求 `teacher:view`。列表手机号始终脱敏。只有查看权限时，详情手机号也脱敏，省略身份证号、教师资格证号和专属联系方式复核状态。以下示例为同时拥有 `teacher:manage` 的管理人员视图。专属园联系方式来源和变更规则见[预录联系方式](./dedicated-contacts.md)。

```json
// Response
{
  "id": 1,
  "nickname": "李老师",
  "real_name": "李明明",
  "avatar": "https://cdn.example.com/avatar/1.jpg",
  "phone": "13812341234",
  "gender": 2,
  "id_card_number": "310101198801010001",
  "education": "本科",
  "major": "学前教育",
  "certificate_no": "教师资格证20180001",
  "classes": [
    { "class_id": 1, "class_name": "小一班", "title": "head", "title_label": "主班老师" }
  ],
  "status": 1,
  "status_label": "在职",
  "join_date": "2020-09-01",
  "stats": {
    "total_growth_logs": 580,
    "total_notices": 120,
    "avg_parent_satisfaction": 4.8
  },
  "created_at": "2020-09-01T08:00:00Z"
}
```

---

## POST `/admin/teachers`

> 添加老师（对应前端 `createTeacher`）

创建要求 `teacher:manage`，响应还包含 `invite_code` 和 `expires_at`。需要复核时这两项为空，前端不得构造邀请链接。

```json
// Request
{
  "real_name": "赵红",
  "nickname": "赵老师",
  "phone": "13700002222",
  "gender": 2,
  "education": "本科",
  "major": "学前教育",
  "certificate_no": "教师资格证20260001",
  "join_date": "2026-03-01",
  "class_assignments": [
    { "class_id": 3, "title": "assistant" }
  ]
}

// Response
{
  "id": 36,
  "created_at": "2026-03-19T10:00:00Z"
}
```

---

## 老师绑定邀请

下列接口在共享园和专属园均要求 `teacher:manage`。`teacher:view` 不能访问邀请，即使是 GET 请求。邀请是绑定凭据，响应采用 `Cache-Control: private, no-store`，不得写入持久缓存、分析事件或日志。

| 方法与路径 | 行为 |
| --- | --- |
| GET `/admin/teachers/:id/invitation` | 返回可用邀请的 `token`、`status`、`expires_at`、`created_at`。无有效邀请时返回 `{"invitation": null}` |
| POST `/admin/teachers/:id/invitation` | 校验后重新签发，旧邀请失效 |
| GET `/admin/teachers/:id/invitation/qrcode` | 返回绑定码 PNG。必要时可签发新邀请，须满足当前园所和客户端条件 |

仅管理人员可见复制、重新生成和展示二维码入口。复核或身份冲突按[预录联系方式](./dedicated-contacts.md)处理。

园方解绑老师微信身份时，同一事务内撤销该老师在本园的待用邀请，保留已使用记录。共享账号涉及其他园所时，园方无法直接解绑，须交平台核查。

## PUT `/admin/teachers/:id`

> 编辑老师（对应前端 `updateTeacher`）

专属园提交带班变更时按本园当前档案核实在职状态。离职老师不能换班、增班或更改带班职务，申请被拒时返回 HTTP 409，本次其他资料也不保存。原样回显已有带班关系不视为变更。

共享园按以下规则保存，要求 `teacher:manage`。

- 普通编辑只提交 `nickname`、`gender`、`education` 和 `class_assignments` 中需要保存的字段。不要回传未改动的号码。旧版表单只带 `phone` 且与当前号码相同时按未修改处理。
- 确认需要更正时，同时提交 `original_phone`（本次打开详情时取得的原号）和 `phone`（新号）。不能用列表掩码或在提交前重新读取的号码替代编辑基准。新号格式无效返回 HTTP 400、业务码 40040。
- 仅允许更正只有本园老师角色且没有客户端绑定的账号。同园兼任家长时，解绑和更正均须同时具备 `parent:manage` 和 `teacher:manage`。请先在对应角色的支持入口解除旧绑定，再走[家长身份支持流程](./05-parents.md#put-adminparentsidphone)更正号码。跨园、涉及管理员或其他角色时，园方不能直接更正共享登录号码。
- 未提供基准却要求换号、原号已过期、账号需复核、尚有绑定或新号被占用均返回 HTTP 409、业务码 40900。保留编辑内容并展示服务端提示，过期时重新打开详情核对，不自动重试改号。
- 账号、学历、带班和操作日志在同一事务中保存。更正时按原号条件更新，日志 `teachers/update` 记录脱敏前后号码，任一步失败均不保留本次修改。

```json
// Request
{
  "nickname": "赵老师",
  "education": "硕士",
  "class_assignments": [
    { "class_id": 3, "title": "head" }
  ]
}

// Response
{
  "id": 36,
  "updated_at": "2026-03-19T10:30:00Z"
}
```

---

## DELETE `/admin/teachers/:id`

> 删除老师（将同时解除班级关联；对应前端 `deleteTeacher`）

```json
// Response
{}
```

---

## PUT `/admin/teachers/:id/status`

> 修改老师状态（离职 / 复职；对应前端 `updateTeacherStatus`）

```json
// Request
{
  "status": 2,                  // 1=在职 2=离职
  "reason": "个人原因"
}

// Response
{
  "id": 1,
  "status": 2,
  "status_label": "离职",
  "updated_at": "2026-03-19T10:00:00Z"
}
```

> **专属园**的离职操作撤销本园老师身份与未用邀请，原访问令牌和刷新令牌失效。复职需重新复核，不自动恢复旧会话或绑定。其他园所和同园家长身份不随本次操作撤销。详见[专属名册及更正](./dedicated-contacts.md)。
>
> **共享园**保留原有账号会话规则。档案状态变更本身不吊销全局账号令牌。离职时本园未使用的老师邀请失效。账号级会话失效规则见[管理员管理](./16-admins.md)。
