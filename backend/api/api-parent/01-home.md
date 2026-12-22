# 家长端 API — 首页

> 基础路径：`/api/v1/parent` | 鉴权：`Authorization: Bearer <token>`（角色 `parent`）
>
> Response 均为 `data` 部分，省略外层 `{ "code": 0, "message": "success" }` 包装。

---

### GET `/parent/home/overview`

> 首页概览（当前孩子的今日动态）

```json
// Response
{
  "date": "2026-03-19",
  "weekday": "星期四",
  "current_student": {
    "id": 1,
    "name": "王小明",
    "avatar": "https://cdn.example.com/avatar/s1.jpg",
    "class_name": "小一班",
    "class_id": 1
  },
  "students": [
    { "id": 1, "name": "王小明", "avatar": "...", "class_name": "小一班", "relation": "mother", "relation_label": "妈妈" },
    { "id": 5, "name": "王小花", "avatar": "...", "class_name": "大二班", "relation": "father", "relation_label": "爸爸" }
  ],
  "today_summary": {
    "attendance_status": "present",
    "attendance_label": "已入园",
    "arrive_time": "07:52",
    "meal_rating": 3,
    "meal_label": "很好",
    "nap_duration": 120,
    "sleep_quality": 3,
    "sleep_label": "很好",
    "mood_rating": 3,
    "mood_label": "很好",
    "performance_tag": "小小艺术家",
    "new_growth_count": 2,
    "new_notice_count": 1,
    "pending_tasks": 3,
    "pending_confirm_count": 2,
    "today_task": {
      "id": 12,
      "title": "收集十片叶子",
      "description": "和乐乐一起收集十片不同形状的叶子，说说它们像什么。",
      "learning_link": "https://example.com/learning/leaf",
      "status": 1,
      "end_date": "2026-11-23",
      "submitted_current_period": false,
      "withdrawn_current_period": false,
      "responded": false,
      "submitted_at": null
    },
    "points_today": 10,
    "leave_status": null
  }
}
```

> `pending_confirm_count` 与通知列表 `pending=true` 的 `total` 同口径：家庭级全量、
> 按通知去重（多孩只计 1）、不限「今日」。查询失败时降级为 `0`，不影响整个 overview。

> `today_task` 是「今晚一件事」卡片的数据源，对象或 `null`：
> - 只考虑当前孩子可见的进行中任务（班级任务或 `target_student_id=当前孩子`，
>   已开始、未手动结束且未过期或允许补交）。
> - `withdrawn_current_period` 仅在选中任务的本期记录已撤回时为 true。此时未提交、无当前回应，仍计入待办。字段缺失沿用原展示，不能据此授予重交权限。
> - 选择规则：**未提交优先**，按 `created_at DESC, id DESC` 取最新；全部已提交时取最新已提交；
>   无进行中任务时为 `null`。
> - `submitted_current_period` / `submitted_at` / `responded` 与任务列表同口径：
>   `submitted_at` 为当前周期打卡记录的创建时间（RFC3339），未提交时为 `null`；
>   `responded` 表示当前周期打卡已被老师主回应关闭（补充回应不改变该值）。
> - `status` 与任务列表一致（进行中为 `1`）；`end_date` 为 `YYYY-MM-DD`。
> - 查询失败时降级为 `null`，且 `pending_tasks` 一并降级为 `0`，不影响整个 overview。

> `students[].relation` 是家长与该孩子的关系码（`father` / `mother` / `grandfather` /
> `grandmother` / `other`），前端按码映射称呼；`relation_label` 是服务端映射好的文案，
> 关系缺失或未配置时为「家长」。

---

### PUT `/parent/home/switch-student`

> 切换当前孩子（多孩家庭）

```json
// Request
{
  "student_id": 5
}

// Response
{
  "current_student": {
    "id": 5,
    "name": "王小花",
    "avatar": "https://cdn.example.com/avatar/s5.jpg",
    "class_name": "大二班",
    "class_id": 3
  }
}
```

---

### GET `/parent/home/announcements`

> 首页公告轮播

```json
// Query: ?limit=5

// Response
{
  "list": [
    {
      "id": 1,
      "title": "春季学期家长开放日通知",
      "cover_url": "https://cdn.example.com/banner/1.jpg",
      "is_important": true,
      "published_at": "2026-03-18T10:00:00Z"
    }
  ]
}
```

---

### GET `/parent/home/feeds`

> 首页动态流（成长记录 + 通知混合流）
>
> `student_id` 决定成长记录部分取哪个孩子：不传时按当前孩子（首个绑定的孩子）处理，
> 与 overview 的 `current_student` 一致。通知部分不按孩子过滤，始终按家长绑定孩子的班级集下发。
>
> 成长条目的数据键是 `growth`（历史文档误写为 `growth_log`，两端客户端均未消费过该键，
> 故以实现为准修正文档，不保留兼容键）。

```json
// Query: ?page=1&page_size=10&student_id=1

// Response
{
  "list": [
    {
      "id": 1,
      "type": "growth",
      "growth": {
        "id": 1,
        "content": "今天的美术课主题是《我心中的春天》...",
        "media_preview": [
          { "thumb_url": "https://cdn.example.com/thumb/1.jpg", "type": "image" },
          { "thumb_url": "https://cdn.example.com/thumb/2.jpg", "type": "image" }
        ],
        "media_count": 6,
        "likes_count": 28,
        "comments_count": 12,
        "is_liked": true,
        "creator": { "id": 1, "nickname": "李老师", "avatar": "..." },
        "date": "2026-03-19"
      },
      "created_at": "2026-03-19T11:30:00Z"
    },
    {
      "id": 2,
      "type": "notice",
      "notice": {
        "id": 201,
        "category": "homework",
        "title": "周末作业通知",
        "content_preview": "各位家长您好，本周作业如下...",
        "need_confirm": true,
        "is_read": false,
        "is_confirmed": false,
        "creator": { "id": 1, "nickname": "李老师", "avatar": "..." }
      },
      "created_at": "2026-03-19T09:00:00Z"
    }
  ],
  "total": 56,
  "page": 1,
  "page_size": 10
}
```

> 通知确认不设截止；`need_confirm` 默认 `false`，详见 `02-notice.md`。

---

## 变更记录

| 日期 | 变更 |
|------|------|
| 2026-12-02 | `today_summary.today_task` 新增（W2-3 家长通知 UI）：今晚一件事卡片数据源，对象或 `null`，含提交/回应态与截止日期。 |
