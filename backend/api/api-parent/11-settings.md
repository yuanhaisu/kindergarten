# 家长端 API — 设置

> 基础路径：`/api/v1/parent` | 鉴权：`Authorization: Bearer <token>`（角色 `parent`）
>
> Response 均为 `data` 部分，省略外层 `{ "code": 0, "message": "success" }` 包装。
>
> 设置按 **`(当前用户, 当前园所)`** 独立存储：家长 A 的开关不影响家长 B；同一家长在
> 不同园所可以有不同的设置口径。没有记录时按下方默认值返回（不创建记录）。

---

### GET `/parent/settings`

> 获取设置项。9 个键始终全部返回布尔值，不会返回 `null`。
> 返回的是**新键**：`allow_class_share` / `allow_external_share`；旧键 `allow_growth_share` 不再返回。

```json
// Response（默认值）
{
  "notification": {
    "notice_push": true,
    "leave_push": true,
    "pickup_push": true,
    "growth_push": true,
    "task_push": false,
    "announcement_push": true
  },
  "privacy": {
    "show_phone_to_teacher": true,
    "allow_class_share": false,
    "allow_external_share": false
  }
}
```

#### 字段与默认值

| 分组 | 键 | 含义 | 默认值 |
| --- | --- | --- | --- |
| `notification` | `notice_push` | 通知推送 | `true` |
| `notification` | `leave_push` | 请假通知 | `true` |
| `notification` | `pickup_push` | 接送通知 | `true` |
| `notification` | `growth_push` | 成长记录通知 | `true` |
| `notification` | `task_push` | 任务提醒 | `false` |
| `notification` | `announcement_push` | 公告通知 | `true` |
| `privacy` | `show_phone_to_teacher` | 向老师展示手机号 | `true` |
| `privacy` | `allow_class_share` | 旧兼容值，不授予照片访问权 | `false` |
| `privacy` | `allow_external_share` | 园外分享（Phase 1 未接入展示路径） | `false` |

> `task_push` 默认关，以原型 `parent/25-settings` 为准；其余默认开。
> `allow_external_share` 只在数据模型/契约中存在，Phase 1 设置页**不呈现**该开关，
> 避免家长以为已经生效。已有 `parent_settings` 行由迁移 SQL 把旧
> `allow_growth_share` 的值写入 `allow_class_share`；读取端只看新键，不再运行时兜底，
> 以免把迁移后显式关闭的班内共享翻回开启。

---

### PUT `/parent/settings`

> 更新设置。支持**部分更新**：只传要改的分组/键，未出现的键保持原值。
> 同一值重复写入幂等，不报错、不产生额外记录。空对象是空操作。

```json
// Request（完整写入）
{
  "notification": {
    "notice_push": true,
    "leave_push": true,
    "pickup_push": true,
    "growth_push": false,
    "task_push": true,
    "announcement_push": true
  },
  "privacy": {
    "show_phone_to_teacher": false,
    "allow_class_share": true,
    "allow_external_share": false
  }
}
```

```json
// Request（部分更新：只改任务提醒）
{
  "notification": { "task_push": true }
}
```

```json
// Response
{
  "updated_at": "2026-03-19T10:00:00Z"
}
```

#### 旧键兼容

- 写入仍接受旧键 `privacy.allow_growth_share`（布尔），语义映射到 `allow_class_share`；
  不接受它开启 `allow_external_share`。兼容保留一个版本用于回滚。
- 同一请求里新旧键同时出现时**以新键为准**（`allow_class_share` 覆盖
  `allow_growth_share`），不依赖对象键的遍历顺序。
- 服务端仍把班内共享值同步写入旧列 `allow_growth_share`，回滚到旧代码时看到同一口径；
  读取响应永远只给新键。
- 旧键被删除一个版本后，再传 `allow_growth_share` 会按「未知设置项」拒绝。

#### 校验

- 每个键的值必须是布尔（`true` / `false`）。字符串、数字、`null` 等一律拒绝，不落库。
- 普通设置只接受 `notification` / `privacy` 两个分组；未知分组、未知键一律拒绝，避免拼错字段名后
  「保存成功但值没变」。
- 分组值回传 `null` 视为该分组不更新（兼容前端尚未渲染的分组）。
- 校验失败返回统一错误包络（`code` 非 0），设置保持原值。

---

## 设计依赖（2026-11 第二轮评审，未实现）

- **29「免打扰时段」**：设计保留 2 个通知总开关（接收园所通知 / 接收老师消息）+ 免打扰时段；当前契约没有免打扰字段，移植前需新增（开关 + 起止时间），本批不动后端。
- **`show_phone_to_teacher` 保留**：29 继续以可见开关呈现，默认 `true`。
- 现有 6 个 `*_push` 键不变；设计里的 2 个总开关如何映射到细分键由移植时决定，本文件不改契约。

## 逐孩班内共享

GET 响应增加 `class_share` 数组。每项仅返回在读绑定孩子的 `student_id`、`name`、本人决定 `allowed`、所有监护人是否均同意 `effective` 和不透明版本 `revision`。缺项不代表同意。旧设置不迁移为授权。

PUT 只提交 `{"class_share":{"student_id":7,"allowed":true,"revision":"从最近一次 GET 获取"}}`。撤回传 false。不得混入普通设置。仅接受当前园所本人仍有效的绑定。并发更新时，旧版本写入拒绝并重新读取。决定按监护人绑定记录追加，保留政策版本及时间。不影响通知、请假或其他孩子。
