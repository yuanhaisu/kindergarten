# 05. 家长管理

> 对应前端页面：`admin/pages/parents/index.vue`
>
> 基础路径：`/api/v1/admin`，需 `Authorization: Bearer <token>`，角色 `admin`。
>
> 状态：✅ 5 个接口已实现（2026-04-21）；#172 增补身份支持 3 个接口（2026-11-21）。

---

## GET `/admin/parents`

> 家长列表（对应前端 `getParents`）

列表与详情均要求 `parent:view`。专属园仅具查看权限时，详情电话也脱敏，列表和详情省略复核状态，隐藏号段不参与搜索和总数计算。另有 `parent:manage` 时，可按本园家长完整预录号搜索并从详情读取原号和复核版本。共享园延续原搜索和详情规则。见[专属园预录联系方式](./dedicated-contacts.md)。

```json
// Query: ?keyword=王&class_id=1&page=1&page_size=20

// Response
{
  "list": [
    {
      "id": 10,
      "nickname": "王小明爸爸",
      "avatar": "https://cdn.example.com/avatar/10.jpg",
      "phone": "138****8888",
      "gender": 1,
      "children": [
        {
          "student_id": 1,
          "student_name": "王小明",
          "class_name": "小一班",
          "relation": "father",
          "relation_label": "爸爸"
        }
      ],
      "status": 1,
      "status_label": "正常",
      "created_at": "2025-09-01T08:00:00Z"
    }
  ],
  "total": 520,
  "page": 1,
  "page_size": 20
}
```

---

## GET `/admin/parents/:id`

> 家长详情（对应前端 `getParent`）

```json
// Response
{
  "id": 10,
  "nickname": "王小明爸爸",
  "real_name": "王明",
  "avatar": "https://cdn.example.com/avatar/10.jpg",
  "phone": "13888888888",
  "gender": 1,
  "children": [
    {
      "student_id": 1,
      "student_name": "王小明",
      "student_avatar": "...",
      "class_id": 1,
      "class_name": "小一班",
      "relation": "father",
      "relation_label": "爸爸",
      "is_primary": true
    }
  ],
  "status": 1,
  "status_label": "正常",
  "last_login_at": "2026-03-19T07:30:00Z",
  "created_at": "2025-09-01T08:00:00Z"
}
```

---

## POST `/admin/parents`

> 添加家长（并绑定孩子；对应前端 `createParent`）

```json
// Request
{
  "real_name": "陈梅",
  "nickname": "赵小刚妈妈",
  "phone": "13700003333",
  "gender": 2,
  "student_bindings": [
    { "student_id": 301, "relation": "mother", "is_primary": true }
  ]
}

// Response
{
  "id": 521,
  "created_at": "2026-03-19T10:00:00Z"
}
```

---

## PUT `/admin/parents/:id`

> 编辑家长（对应前端 `updateParent`）

`nickname` 必须传字符串。专属园原样回传详情中的空昵称可只改本园幼儿关联。共享园传空、清空非空昵称、缺失或传 `null` 均返回 422。专属园无法确认账号仅归本园该角色时，昵称取本园档案姓名，尝试改名返回 409，关联同时回滚。

只更新昵称及本园幼儿关联。普通资料保存不写手机号，须保留并发完成的号码更正。更正预录号码单独走下方 `PUT /admin/parents/:id/phone`。

专属园保存前从家长详情读取 `contact.auth_version`，原样作为请求顶层的 `auth_version`。无预录且未改动的历史成员为 `0`，不能省略为无版本。共享园沿用原编辑方式。

- 对该接口原有支持的亲属关系，回传全部现有幼儿、关系及主要联系人选择且仅修改昵称时，兼容旧客户端省略版本。顺序无关。只要提供版本就必须与当前一致。专属园提交时在事务内再次核对家长管理权限。
- 有意移除幼儿（至少留一名）、变更亲属关系或主要联系人选择需提供当前版本，事务内重查 `parent:manage`。已复核的家长新增或恢复关联走下方单条新增接口。
- 未复核的有效档案允许一次更正一名误关联幼儿，或补齐缺少的首条。已有名单不可扩充。除当前版本外，替换项要传 `class_id`，同时核实 `student:view`、本园有效班级和在读状态。纠正后仍需按新版本复核，不能直接授予小程序访问权。
- 版本或关系冲突返回 409，失去权限返回 403。发生冲突请重读详情并由操作人重新核对，禁止替换版本号后自动重放。失败时昵称、关系与授权版本一起回滚。

```json
// Request
{
  "auth_version": 3,
  "nickname": "赵小刚妈妈",
  "student_bindings": [
    { "student_id": 301, "relation": "mother", "is_primary": true }
  ]
}

// Response
{
  "id": 521,
  "updated_at": "2026-03-19T10:30:00Z"
}
```

---

## POST `/admin/parents/:id/student-bindings`

专属园为已有家长新增一条本园监护关系。需同时具备本园 `parent:manage` 和 `student:view`，操作前从家长详情确认当前有效且已复核的预录、实际监护人与本班在读幼儿。共享园沿用原有规则，不使用此入口。不得凭同号、旧邀请或另一园的亲属关系自动关联。

| 请求字段 | 要求 |
| --- | --- |
| `auth_version` | 必填。打开家长详情时取得的 `contact.auth_version`，必须匹配当前授权版本 |
| `class_id`、`student_id` | 本园在读幼儿的当前班级、幼儿 ID，必填且均为正整数 |
| `relation` | 必须明确选择 `father`、`mother`、`grandfather`、`grandmother` 或 `other` |
| `is_primary` | 必填布尔值。仅指定本次新增关系，不改写其他监护人的选择 |

成功返回通用成功响应，刷新名册与该家长详情。不得携带昵称、手机号或整份历史关系列表覆盖服务端现状。写入时在事务内重新核对本园操作人及所需的两项权限。新增、推进该成员授权版本和登记操作审计在同一事务内完成。既有关系及其授权记录不变，重新建立的关系不得继承曾经的相册同意。无权返回 403。版本过时、已关联、状态不合或班级变动时不写入，要求重新读取后由操作人核对。错误或结果不明时不自动重放，不能回退到替换列表的接口。

---

## PUT `/admin/parents/:id/status`

> 修改家长状态（禁用 / 恢复；对应前端 `updateParentStatus`）

```json
// Request
{
  "status": 2,                  // 1=正常 2=禁用
  "reason": "信息虚假"
}

// Response
{
  "id": 10,
  "status": 2,
  "status_label": "禁用",
  "updated_at": "2026-03-19T10:00:00Z"
}
```

> **共享园**的家长档案状态变更本身不吊销全局账号访问或刷新令牌。账号级失效规则见[管理员管理](./16-admins.md)。
>
> **专属园**禁用家长后本园家长端旧访问和刷新令牌均失效。恢复后需重新复核，旧会话不得恢复，其他园和角色不受影响。见[专属通道契约](../dedicated-miniapps.md)及[名册复核](./dedicated-contacts.md)。

---

## GET `/admin/parents/:id/support`

> 家长账号支持视图（#172）。用于「家长绑错了微信 / 手机号录错了」的排障入口：
> 展示手机号、客户端身份（open_id 只回掩码）与本园成员关系。
>
> 只能看到**本园**的成员关系；目标账号不属于本园时与不存在同样返回 `404`。
> 权限码：`parent:manage`。

```json
// Response
{
  "user_id": 10,
  "nickname": "王小明爸爸",
  "phone": "13888888888",
  "identities": [
    {
      "id": 51,
      "app_id": "wxdf989efff8796c53",
      "open_id_masked": "oAbc****wxyz",
      "created_at": "2026-09-01T08:00:00Z"
    }
  ],
  "memberships": [
    {
      "kindergarten_id": 4,
      "kindergarten_name": "阳光幼儿园",
      "role": "parent",
      "class_id": 1,
      "class_name": "小一班",
      "title": "",
      "title_label": ""
    }
  ]
}
```

---

## DELETE `/admin/parents/:id/identities/:identity_id`

> 解绑客户端身份（#172）。只**物理删除**这一条 `user_identities`（释放
> `(app_id, open_id)` 唯一键），账号、角色、孩子关联、积分与档案全部保留。
> 共享通道解绑后该微信的续期立即失效，已签发的访问凭证在剩余 TTL（默认 ≤15 分钟）内仍可用。专属通道解绑后本园本端旧访问和刷新令牌均失效，须重新复核及绑定，详见[专属通道契约](../dedicated-miniapps.md)。
>
> 审计与解绑同事务：`operation_logs`，`module=parents`、`action=unbind_identity`、
> `target_type=user_identity`，detail 中的 openid 只留掩码。
> 权限码：`parent:manage`。

```json
// Response
{
  "user_id": 10,
  "unbound_identity_id": 51,
  "identities": []
}
```

错误：

| HTTP | 场景 |
|---|---|
| 404 | 账号不存在、不属于本园，或身份不存在 / 不属于该账号 |
| 422 | 路径参数非法 |

---

## PUT `/admin/parents/:id/phone`

> 更正预创建账号的手机号（#172）。顺序是硬性的：
>
> 1. 先解绑错误身份（`DELETE /admin/parents/:id/identities/:identity_id`）
> 2. 再改手机号
> 3. 由正确家长用新手机号重新绑定
>
> 账号上仍有客户端身份时拒绝（`409`）——否则录错号对应的微信会随着新号继续拥有访问权。
> 新号不得被其他活跃账号占用（`users.phone_active` 唯一索引，软删账号不占号）；
> 并发冲突由唯一索引最终裁决，同样返回 `409`。**不会静默删号或合并账号。**
> 手机号更新与审计同事务：`operation_logs`，`module=parents`、`action=correct_phone`、
> `target_type=user`。权限码：`parent:manage`。
>
> 若共享账号同时在本园任教，更正及解绑还需 `teacher:manage`。跨园、涉及管理员或其他角色时，园方不可直接更正共享登录号码。更正后未使用的原邀请同时作废，已使用记录保留。专属号码遵循[本园名册规则](dedicated-contacts.md)。

```json
// Request
{
  "phone": "13900001111"
}

// Response（与支持视图同构，phone 已更新）
{
  "user_id": 10,
  "nickname": "王小明爸爸",
  "phone": "13900001111",
  "identities": [],
  "memberships": [
    {
      "kindergarten_id": 4,
      "kindergarten_name": "阳光幼儿园",
      "role": "parent",
      "class_id": 1,
      "class_name": "小一班"
    }
  ]
}
```

错误：

| HTTP | 场景 |
|---|---|
| 409 | 账号上仍有微信身份，需先解绑（`SUPPORT_IDENTITY_REMAINS`） |
| 409 | 新手机号已被其他活跃账号占用（`SUPPORT_PHONE_CONFLICT`） |
| 422 | 手机号格式不正确 |
| 404 | 账号不存在或不属于本园 |
