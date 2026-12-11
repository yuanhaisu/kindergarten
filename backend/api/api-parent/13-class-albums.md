# 家长端 API — 班级相册

> 基础路径：`/api/v1/parent` | 鉴权：`Authorization: Bearer <token>`（角色 `parent`）
>
> Response 均为 `data` 部分，省略外层 `{ "code": 0, "message": "success" }` 包装。
>
> 对应 OpenSpec `class-album-parent-sharing`（Phase 1）与 `class-album-classwide`
> （Phase 2-A，`scope=mine|all`）。G1 起由 #88/#291 supersede 旧 opt-out 与园所开关语义。
> 编号说明：任务允许「项目现有编号的下一个」，`12` 已被 `12-health.md` 占用，故本文件为 `13`。

---

## 可见性口径

| 维度 | 规则 | 依据 |
| --- | --- | --- |
| 相册状态 | 只返回 `status=published` 且未软删的相册；`draft` / `unpublished` / 已软删一律不可见 | design D3 / spec「只展示已发布相册」 |
| 班级与园所 | 当前孩子当前班级的全部已发布相册，加上同园内通过相册级或照片级参与关联明确包含当前孩子的历史班级相册；跨园、未关联其它班级与不存在同样返回 404 | H12：转班历史按资源关联可见 |
| 严格当前孩子 | `student_id` 显式非法 / 0 / 越权 / 转园 / 解绑 / 退学 / 毕业超窗均失败关闭，绝不回退首孩；单孩家庭可省略，多孩家庭省略返回 422 | #290 / H12 |
| scope | `mine`（缺省）按「我的孩子」过滤；`all` 对当前班级不做 my-child 过滤，对转班后的历史班级仍只返回包含当前孩子的照片；其它值 422 | classwide design D2 / H12 |
| 我的孩子 | `scope=mine` 时，照片有 `album_photo_students` 就要求当前孩子在其中；照片没有逐张关联时，当前孩子在该相册 `album_students`（相册级参与者）中才可见 | design D4 第 2–3 步 |
| 班内共享 | G1 起班内共享常开；旧 `allow_class_share=false` 视为开启，不再整张隐藏照片 | #88 / #291，supersede ADR-0003/#133 |
| 多孩 | 所有过滤以**当前孩子**为准；未传时仅单孩家庭自动解析 | H12 |
| 留存 | 毕业（`status=2`）后保留 90 天只读；超过 90 天或 `status_changed_at` 为空视为已过期；退学/转园（`status=3`）立即失去访问 | design D8 |

> 家长端**不返回**照片关联的其他幼儿（姓名/头像/id），避免把班里其他孩子的身份
> 发给每一位家长。需要参与者信息的是老师端契约 `api-teacher/10-album.md`。
>
> Phase 1 的「导出」定义为逐张保存原图（小程序预览/保存能力），本契约不禁用图片 URL，
> 但**不做打包导出**。不提供家长上传、相册内点赞评论等写操作。

---

## 接口清单

- `GET /parent/class-albums` — 已发布相册列表（分页）
- `GET /parent/class-albums/:id` — 相册详情（可见照片）

---

## GET `/parent/class-albums`

> 当前孩子所在班级的已发布相册，加上同园内通过相册级或照片级参与关联明确包含当前孩子的历史班级相册，按 `album_date DESC, id DESC` 排序。
> 只返回相册元信息与可见张数，**不返回全量照片**。

```json
// Query: ?page=1&page_size=20&student_id=27&scope=mine
// student_id 可省略仅限单孩家庭；多孩家庭省略返回 422。scope 省略时为 mine。

// Response
{
  "list": [
    {
      "id": 12,
      "title": "秋日郊游",
      "category": "activity",
      "category_label": "活动",
      "album_date": "2026-10-25",
      "photo_count": 12,
      "visible_photo_count": 5,
      "cover_urls": [
        "https://cdn.example.com/album/1.jpg",
        "https://cdn.example.com/album/3.jpg",
        "https://cdn.example.com/album/6.jpg"
      ]
    }
  ],
  "total": 1,
  "page": 1,
  "page_size": 20,
  "classwide_enabled": true
}
```

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | uint64 | 相册 ID（详情接口用） |
| `title` | string | 相册标题 |
| `category` | string | `activity` / `daily` / `work` / `festival` |
| `category_label` | string | 分类中文标签，由服务端映射，端上不自行转换 |
| `album_date` | string | 相册日期 `YYYY-MM-DD`（上海时区） |
| `photo_count` | int | 相册总照片数（老师端写入时的冗余值） |
| `visible_photo_count` | int | 当前 `scope` 下可见的照片数（由详情同一套过滤聚合） |
| `cover_urls` | string[] | 封面短期签名绝对 URL，最多 3 个，**只取当前 `scope` 可见照片的前 3 张**；无可见照片时为 `[]` |
| `total` | int64 | 符合条件的相册总数 |
| `page` / `page_size` | int | 分页回显；`page_size` 上限 50 |
| `classwide_enabled` | bool | 兼容字段，G1 起恒为 `true`；旧园所 `false` 视为开启 |

> `cover_urls` 不从相册原始照片取：老师端语义是「相册前 3 张」，家长端若照搬，
> 会把当前 scope 下不可见的孩子照片当封面返回，等同绕过照片级过滤。

---

## GET `/parent/class-albums/:id`

> 相册详情。照片按老师创建时的 `sort_num, id` 顺序返回，过滤只删减、不改变相对顺序。

```json
// Query: ?student_id=27&scope=mine
// scope 缺省 mine；student_id 遵循同样的严格当前孩子解析。

// Response
{
  "id": 12,
  "title": "秋日郊游",
  "category": "activity",
  "category_label": "活动",
  "album_date": "2026-10-25",
  "photo_count": 12,
  "visible_photo_count": 5,
  "photos": [
    {
      "id": 101,
      "file_url": "https://cdn.example.com/album/1.jpg",
      "thumb_url": "https://cdn.example.com/album/1_thumb.jpg",
      "width": 1200,
      "height": 900
    }
  ]
}
```

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `photos[].id` | uint64 | 照片 ID |
| `photos[].file_url` | string | 原图 URL（短期签名，1 小时有效；逐张保存用） |
| `photos[].thumb_url` | string | 缩略图 URL（短期签名），可能为空串 |
| `photos[].width` / `height` | int | 原始像素尺寸，0 表示未知 |

> 媒体 URL 以 `id` 为媒体身份，过期后重新拉取；语义见 `api-common.md` §2。
> 详情不返回 `file_id`、`students` 等老师端字段。

---

## 错误

| 场景 | HTTP | 说明 |
| --- | --- | --- |
| 未登录 / token 失效 | 401 | 统一鉴权中间件 |
| 家长未绑定任何孩子 | 403 | `未绑定孩子信息,请联系管理员`（既有家长上下文口径） |
| `student_id` 非法 / 0 / 多孩省略 | 422 | 不回退首孩；前端清空媒体并提供选择孩子入口 |
| 孩子越权 / 已解绑 / 转园 / 退学 / 毕业超窗 | 403 | 不返回媒体；前端失败关闭 |
| `scope` 不是 `mine` / `all` | 422 | 不静默降级为 mine，避免端上误以为已切到全班 |
| 相册不存在、草稿、已下架、已软删、跨园、未关联其它班级 | 404 | 统一 `相册不存在`，不区分「无权」与「不存在」 |
| 留窗外（毕业 >90 天 / 无 `status_changed_at` / 退学/转园） | 403 | 严格媒体 resolver 拒绝；不暴露历史相册 |

---

## 留存窗口（design D8）

| 孩子状态 | `status_changed_at` | 访问 |
| --- | --- | --- |
| 0 待入学 / 1 在读 | 不适用 | 正常 |
| 2 毕业 | 距今 ≤ 90 天 | 只读可访问（列表 + 详情 + 逐张保存） |
| 2 毕业 | 距今 > 90 天 | 403；不返回历史相册 |
| 2 毕业 | 空（迁移前历史数据） | 403；不返回历史相册，不用 `updated_at` 猜 |
| 3 退学/转园 | 任意 | 立即 403 |

---

## 实现与性能约束

- 列表最多 5 条查询（`Count` / 相册 / 照片 / 照片级关联 / 相册级参与者；无照片时跳过关联查询），与相册数量和照片数量无关；不得逐相册查详情聚合 `visible_photo_count`。
- 详情最多 4 条查询（相册 / 照片 / 照片级关联 / 相册级参与者）。
- 可见性判断逻辑在 `server/internal/service/parent_album_service.go`；
  测试见 `server/internal/service/parent_class_album_test.go`
  （TC-NEW-PCA-0001–0010、TC-NEW-CAW-0003–0007/0011，以及 H12 转班历史守卫）。
