# 模块 3：首页工作台 API

> 对应开发计划：模块 3：首页工作台
>
> 基础路径：`/api/v1/teacher`
>
> 认证：`Authorization: Bearer <token>`，用户角色为 `teacher`
>
> 以下 Response 均为 `data` 部分，省略外层 `{ "code": 0, "message": "success" }` 包装。

## 接口清单

- `GET /teacher/home/overview`
- `GET /teacher/home/todos`
- `PUT /teacher/home/todos/:id/action`

---

## 1. 首页

### GET `/teacher/home/overview`

> 首页概览数据（今日班级概况卡片）

```json
// Response
{
  "date": "2026-03-19",
  "weekday": "星期四",
  "teacher_name": "李老师",
  "teacher_avatar": "https://cdn.example.com/avatar/1.jpg",
  "class_name": "小一班",
  "class_info": {
    "id": 1,
    "name": "小一班",
    "title": "head",
    "title_label": "主班老师"
  },
  "attendance": {
    "present": 28,
    "leave": 2
  },
  "pending_approvals": 3,
  "unread_notices": 5,
  "todo_count": 3
}
```

- `teacher_name` / `teacher_avatar`：当前老师展示资料；为空时客户端使用中性「老师」兜底。
- `class_name` / `class_info.title_label`：当前班级与职务；为空时客户端不得编造班级名或「主班老师」。
- `pending_approvals`：仅请假审批数量；工作台「待处理」总数以 `GET /teacher/home/todos` 返回条数为准。
- `todo_count`：服务端给出的待处理总数参考值；客户端 sheet 仍以实际 todos 列表渲染。
- `unread_notices`：需关注的已发布通知**条数**，不是家长人数，不得用于「待确认家长」文案。

---

### GET `/teacher/home/todos`

> 待办事项列表

```json
// Query: ?page=1&page_size=10

// Response
{
  "list": [
    {
      "id": 1,
      "type": "leave_approval",
      "type_name": "请假审批",
      "title": "王小明妈妈提交的请假申请",
      "description": "感冒发烧，请假3天（3月19日-3月21日）",
      "reference_id": 101,
      "actions": ["approve", "reject"],
      "priority": "high",
      "created_at": "2026-03-19T07:30:00Z"
    },
    {
      "id": "notice-unread-remind",
      "type": "notice_unread_remind",
      "type_name": "通知提醒",
      "title": "班级通知未读提醒",
      "description": "还有2条通知需要关注，可转发到微信群提醒家长查看",
      "reference_id": null,
      "actions": ["share"],
      "priority": "normal",
      "created_at": "2026-03-19T09:00:00Z"
    },
    {
      "id": 3,
      "type": "growth_pending",
      "title": "今日成长记录待提交",
      "description": "还未上传今日班级活动照片和记录",
      "reference_id": null,
      "actions": ["go_record"],
      "priority": "normal",
      "created_at": "2026-03-19T10:00:00Z"
    }
  ],
  "total": 3
}
```

- `type_name` 为服务端中文标签；客户端优先使用，缺失时按 `type` 映射。
- 通知未读提醒当前是**班级级聚合项**，`reference_id` 为 `null`，动作为客户端原生转发 `share`；不得虚构单条通知 ID 或家长人数。
- 若后续服务端返回具体通知 `reference_id` 与 `remind` 动作，客户端才可进入该通知回执页。

---

### PUT `/teacher/home/todos/:id/action`

> 处理待办事项（快捷操作）

```json
// Request
{
  "action": "approve",          // approve | reject | go_record；share 由客户端原生转发，不调用本接口
  "remark": "注意休息"           // 可选，审批备注；reject 时必填
}

// Response
{
  "id": 1,
  "status": "done",
  "message": "已同意请假申请"
}
```
