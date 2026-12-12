# 家长端 API — 通知

> 基础路径：`/api/v1/parent` | 鉴权：`Authorization: Bearer <token>`（角色 `parent`）
>
> Response 均为 `data` 部分，省略外层 `{ "code": 0, "message": "success" }` 包装。

---

### GET `/parent/notices`

> 通知列表

```json
// Query: ?category=homework&is_read=false&pending=true&page=1&page_size=20
// category: homework / bring / activity / health / task / other
// is_read: true=只看已读，false=只看未读，缺省/非法值=不过滤
// pending: true=只看待确认，false=只看无需确认或已确认，缺省/非法值=不过滤
// pending=true 口径：need_confirm=true 且当前家长未确认且通知已发布（status=2）且目标班命中

// Response
{
  "list": [
    {
      "id": 201,
      "category": "homework",
      "category_label": "作业",
      "title": "周末作业通知",
      "content_preview": "各位家长您好，本周作业如下：1. 复习本周学过的儿歌...",
      "need_confirm": true,
      "is_read": false,
      "is_confirmed": false,
      "attachments_count": 2,
      "creator": {
        "nickname": "李老师",
        "avatar": "...",
        "role": "head",
        "role_label": "主班老师",
        "class_name": "小一班"
      },
      "published_at": "2026-03-19T09:00:00Z"
    }
  ],
  "total": 24,
  "pending_count": 3,
  "unread_count": 8,
  "page": 1,
  "page_size": 20
}
```

> `pending_count` / `unread_count` 是**家庭级全量**计数：按通知去重（多孩同一通知只计 1），
> 不受 `category` / `is_read` / `pending` / `page` / `page_size` 影响，便于客户端直接渲染角标。
> `unread_count` 与 `is_read=false` 的 `total` 同口径；`pending_count` 与 `pending=true` 的 `total` 同口径。
> 列表的 `total` 是**筛选后**的总数。
>
> `creator` 的 `role` 是教师职务枚举（`head` / `assistant` / `nursery`），`role_label` 是服务端映射好的文案；
> `class_name` 取该通知目标班级与作者任教班级的交集，多班时按 `class_id` 升序取第一条。
> 作者不是目标班的任课教师（如管理员发布）时，`role` / `role_label` / `class_name` 均为空串。
> 库里存了枚举外的历史职务码时，`role` / `role_label` 返回空串（不原样透传），`class_name` 仍按交集返回。

---

### GET `/parent/notices/:id`

> 通知详情

```json
// Response
{
  "id": 201,
  "category": "homework",
  "category_label": "作业",
  "title": "周末作业通知",
  "content": "各位家长您好，本周作业如下：1. 复习本周学过的儿歌；2. 完成手工制作《我的家》；3. 请家长和孩子一起阅读绘本30分钟。请于下周一前完成，感谢配合！",
  "need_confirm": true,
  "status": 2,
  "is_read": true,
  "read_at": "2026-03-19T09:15:00Z",
  "is_confirmed": false,
  "confirmed_at": null,
  "attachments": [
    {
      "id": 10,
      "file_url": "https://cdn.example.com/uploads/notice/1.jpg", // 1 小时签名 URL
      "file_type": "image",
      "file_name": "活动照片1.jpg",
      "file_size": 512000
    }
  ],
  "creator": {
    "id": 1,
    "nickname": "李老师",
    "avatar": "https://cdn.example.com/avatar/1.jpg",
    "role": "head",
    "role_label": "主班老师",
    "class_name": "小一班"
  },
  "published_at": "2026-03-19T09:00:00Z"
}
```

> 详情是**只读**接口：不会写入已读状态。`is_read` / `read_at` 反映此前的
> `PUT /parent/notices/:id/read` 或确认接口隐含写入的结果；两者都没发生过时保持 `false` / `null`。

---

> 列表只返回已发布通知（`status=2`）。详情可返回存量已撤回通知（`status=3`）供只读查看；
> 已撤回详情不写已读、不提供确认，客户端显示「已撤回 · 以下为撤回前内容」。
> v1 不设确认截止，`need_confirm` 默认 `false`。

### PUT `/parent/notices/:id/read`

> 标记通知已读（`PUT /:id/read` 是独立的已读入口；确认接口也会在确认时隐含写读）

```json
// Request
{}

// Response
{
  "id": 201
}
```

> 通知不存在、非本园或不在当前家长孩子的目标班级内时返回 `404`（不写读记录）。
> 可见性/状态校验与写记录在同一事务的 `notice` 行锁内完成；撤回先提交时返回 `404`，不得落读记录。
> 重复调用幂等：已读记录保留首次 `read_at`，不会被刷新。

### PUT `/parent/notices/:id/confirm`

> 确认通知

```json
// Request
{}

// Response
{
  "id": 201,
  "is_confirmed": true,
  "confirmed_at": "2026-03-19T09:20:00Z"
}
```

> `need_confirm=false` 的通知不展示确认入口。v1 不设确认截止，确认只执行一次。
>
> 服务端行为补充：
> - `need_confirm=false` 的通知不可确认，返回 `400`（业务码 `40013`，`该通知当前不可确认`），且不写入任何读/确认记录。
> - 通知不存在、不在目标范围、非本园或非 `status=2` 时返回 `404` / `400`，同样不写入任何记录。
> - 可见性、`status`、`need_confirm` 校验与写记录在同一事务的 `notice` 行锁内完成；撤回先提交时拒绝确认。
> - 确认隐含已读：没有读记录时同时写入 `read_at` 与 `confirmed_at`；已有读记录时保留首次 `read_at`。
> - 确认成功后，在同一事务内将该家长 `type=notice` 且 `reference_id` 等于此通知的未读站内消息标为已读；已读消息保留首次 `read_at`。
> - 重复确认幂等：返回首次写入的 `confirmed_at`，不刷新 `read_at` / `confirmed_at`；并发重复确认同样只保留一行与同一首次时间。
> - 写库失败如实返回 `500`，不得伪装成确认成功。
