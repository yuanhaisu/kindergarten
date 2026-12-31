# 01. 数据看板 (Dashboard)

> 对应前端页面：`admin/pages/index.vue`
>
> 基础路径：`/api/v1/admin`，需 `Authorization: Bearer <token>`，角色 `admin`。
>
> 下列路径以 `/api/v1` 为前缀，园所取自当前登录身份。看板指标独立加载，缺权时不展示，请求失败不可当作零。

## GET `/admin/dashboard/notice-read-rate`

需要 `notice:view`。按上海时间本月的发布时间筛选当前已发布、未删除通知。每条通知在目标班级家长中去重，再将各通知已读人数之和除以应读人数之和。返回数据示例为 `{"read_rate":"33.3%"}`。应读人数为零时返回 `null`，无人已读但有应读对象时返回 `"0.0%"`。

## GET `/admin/dashboard/leave-reasons`

需要 `attendance:view`。查询参数 `period` 可选 `7d` 或默认 `30d`。按上海时间从今天向前计入指定天数，包含今天。只统计开始日在范围内的已批准申请，每单一次。返回数据示例为 `{"total":3,"reasons":[{"name":"病假","value":2},{"name":"其他","value":1}]}`。仅返回非零的病假、事假、其他分类，无记录时返回空数组。不返回原因原文。

---

## GET `/admin/dashboard/overview`

> 首页使用概览中的学生数和今日出勤。另两张卡片分别使用本月通知已读率和 `GET /admin/tasks/stats?view=pending_count` 默认北京时间自然月的 `pending_count`，后者需要 `task:view`。

```json
// Response
{
  "kindergarten": {
    "id": 1,
    "name": "阳光幼儿园"
  },
  "realtime": {
    "present_count": 280,
    "leave_count": 12,
    "total_student_count": 300,
    "attendance_rate": "93.3%",
    "picked_up_count": 45,
    "not_picked_up_count": 235
  },
  "today": {
    "new_notices": 5,
    "pending_leaves": 3,
    "growth_logs": 12,
    "new_tasks": 2
  },
  "this_month": {
    "avg_attendance_rate": "95.2%",
    "total_growth_logs": 320,
    "total_points_awarded": 15800,
    "new_students": 3,
    "new_parents": 5
  }
}
```

---

## GET `/admin/dashboard/attendance-trend`

> 出勤趋势图（对应前端 `getAttendanceTrend`，近 30 日出勤趋势图）

```json
// Query: ?period=30d
// period: 7d / 30d / 12m

// Response
{
  "period": "30d",
  "data": [
    { "date": "2026-02-18", "present": 278, "leave": 15, "absent": 7, "rate": "92.7%" },
    { "date": "2026-02-19", "present": 285, "leave": 10, "absent": 5, "rate": "95.0%" },
    { "date": "2026-03-19", "present": 280, "leave": 12, "absent": 8, "rate": "93.3%" }
  ]
}
```

---

## GET `/admin/dashboard/class-ranking`

> 班级出勤率排行（对应前端 `getClassRanking`）

```json
// Response
{
  "list": [
    { "class_id": 1, "class_name": "小一班", "present": 28, "total": 30, "rate": "93.3%" },
    { "class_id": 2, "class_name": "小二班", "present": 29, "total": 30, "rate": "96.7%" },
    { "class_id": 3, "class_name": "中一班", "present": 32, "total": 35, "rate": "91.4%" }
  ]
}
```

---

## GET `/admin/dashboard/growth-stats`

> 成长记录统计（对应前端 `getGrowthStats`，与 [`09-growth.md`](./09-growth.md) 的 `/admin/growth/stats` 可共享实现）

```json
// Query: ?period=30d

// Response
{
  "period": "30d",
  "total_logs": 320,
  "total_media": 2800,
  "total_likes": 4500,
  "total_comments": 1200,
  "daily_avg_logs": 10.7,
  "top_classes": [
    { "class_name": "小一班", "logs_count": 68, "teacher_name": "李老师" },
    { "class_name": "中二班", "logs_count": 55, "teacher_name": "王老师" }
  ]
}
```
