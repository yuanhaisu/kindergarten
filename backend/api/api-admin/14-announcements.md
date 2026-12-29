# 14. 园所公告

> 对应前端页面：`admin/pages/announcements/index.vue`
>
> 基础路径：`/api/v1/admin`，需 `Authorization: Bearer <token>`，角色 `admin`。
>
> 状态：✅ 6 个接口已实现（`Announcement` / `AnnouncementAttachment` + admin 路由）。

---

## GET `/admin/announcements`

> 全园公告列表（对应前端 `getAnnouncements`）

专属园返回 `cover_upload_required=true`，包括列表为空时。共享园返回 `false`，可继续使用原有封面地址。该字段仅用于选择编辑方式，服务端仍按本次请求的园所和权限核验每个引用。

```json
// Query: ?status=&page=1&page_size=20

// Response
{
  "cover_upload_required": true, // 本园若使用封面，须先按 announcement 上传。无封面仍可发布
  "list": [
    {
      "id": 1,
      "title": "春季学期家长开放日通知",
      "content_preview": "各位家长您好，我园定于4月5日举办春季学期家长开放日...",
      "cover_url": "https://cdn.example.com/banner/1.jpg", // 1 小时签名 URL
      "is_important": true,
      "is_top": true,
      "target_roles": ["parent", "teacher"],
      "status": 2,
      "status_label": "已发布",
      "view_count": 350,
      "creator": { "nickname": "张园长" },
      "published_at": "2026-03-18T10:00:00Z",
      "created_at": "2026-03-18T09:30:00Z"
    }
  ],
  "total": 25,
  "page": 1,
  "page_size": 20
}
```

---

## GET `/admin/announcements/:id`

> 公告详情（对应前端 `getAnnouncement`）

```json
// Response
{
  "id": 1,
  "title": "春季学期家长开放日通知",
  "content": "各位家长您好，我园定于4月5日举办春季学期家长开放日活动...",
  "cover_url": "https://cdn.example.com/banner/1.jpg", // 1 小时签名 URL
  "is_important": true,
  "is_top": true,
  "target_roles": ["parent", "teacher"],
  "status": 2,
  "published_at": "2026-03-18T10:00:00Z",
  "attachments": [
    { "file_url": "https://cdn.example.com/files/schedule.pdf", "file_name": "活动日程.pdf", "file_size": 256000 } // URL 为 1 小时签名地址
  ],
  "view_count": 350,
  "creator": { "id": 100, "nickname": "张园长", "avatar": "..." },
  "created_at": "2026-03-18T09:30:00Z"
}
```

---

专属园新增封面或附件先由当前编辑者调用 `POST /common/upload`，传 `biz_type=announcement`，用返回的 `file_url` 填入对应字段。通知使用的 `notice` 不能替代该用途。有管理权限的其他编辑者可以原样保留同一公告的已有封面和附件，也可以清空。不得借此复制他人文件到另一条公告，或交换封面与附件。详见[专属园私有文件访问](../dedicated-media.md)。

## POST `/admin/announcements`

> 发布公告（对应前端 `createAnnouncement`）

```json
// Request
{
  "title": "春季学期家长开放日通知",
  "content": "各位家长您好，我园定于4月5日举办春季学期家长开放日活动...",
  "cover_url": "https://cdn.example.com/banner/1.jpg", // 1 小时签名 URL
  "is_important": true,
  "is_top": true,
  "target_roles": ["parent", "teacher"],
  "scheduled_at": null,
  "attachments": [
    { "file_url": "https://cdn.example.com/files/schedule.pdf", "file_name": "活动日程.pdf", "file_size": 256000 } // URL 为 1 小时签名地址
  ]
}

// Response
{
  "id": 1,
  "status": 2,
  "published_at": "2026-03-18T10:00:00Z"
}
```

---

## PUT `/admin/announcements/:id`

> 编辑公告（对应前端 `updateAnnouncement`）

```json
// Request
{
  "title": "春季学期家长开放日通知（更新版）",
  "content": "各位家长您好...",
  "is_top": true
}

// Response
{
  "id": 1,
  "updated_at": "2026-03-19T10:00:00Z"
}
```

---

## DELETE `/admin/announcements/:id`

> 删除公告（对应前端 `deleteAnnouncement`）

```json
// Response
{}
```

---

## PUT `/admin/announcements/:id/top`

> 置顶 / 取消置顶（对应前端 `setAnnouncementTop`）

```json
// Request
{
  "is_top": true
}

// Response
{
  "id": 1,
  "is_top": true,
  "updated_at": "2026-03-19T10:00:00Z"
}
```
