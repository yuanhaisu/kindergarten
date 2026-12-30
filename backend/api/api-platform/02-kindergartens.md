# 02. 园所与开通

> 对应前端页面：`admin/pages/platform/kindergartens/index.vue`
>
> 基础路径：`/api/v1/platform`

---

## GET `/platform/kindergartens`

> 园所列表（跨园，不受单一园所范围过滤）

```json
// GET /platform/kindergartens?page=1&page_size=20&keyword=阳光&status=active

// Response
{
  "list": [
    {
      "id": 4,
      "name": "阳光幼儿园",
      "principal": "王园长",
      "status": "active",
      "student_count": 180,
      "public_code": "ab12cd34ef",
      "active_plan_name": "旗舰版",
      "soonest_expire_at": "2027-06-30T23:59:59+08:00",
      "created_at": "2026-11-06T10:00:00+08:00",
      "tier_max_students": 150,
      "over_limit": true
    }
  ],
  "total": 1,
  "page": 1,
  "page_size": 20
}
```

> `keyword` 匹配园所名称或园长姓名；`status` 取 `active` / `suspended`，省略表示全部。
> `student_count` 为当前在园幼儿数，用于判断档位是否超限。
> `public_code` 为园所公开入口码（10 位 Crockford base32 小写），可安全展示给家长端入口。
> `soonest_expire_at` 取该园所有在期授权中最早的到期日；无授权时为 `null`。
> `tier_max_students` 来自最近一张生效订单的快照（0 = 无上限）；`over_limit` 为
> `student_count > tier_max_students`，只作升级线索，不阻断园所业务。

---

## POST `/platform/kindergartens`

> 开通园所，同时创建该园第一个园长管理员账号。可传 `app_channel`，省略时使用共享通道 `shared`。只有配置了专属凭据与发行服务的环境才能创建 `dedicated` 园所，否则返回 `403`。无权通过开园请求指定应用、密钥或已发布状态。请求仅接受单个 JSON 对象，最多 4096 字节。查询参数、未知字段、重复或大小写不符的字段、`null` 和显式空通道均返回 `422`，不创建园所。
>
> 专属园创建时双端均关闭。后续按[双端应用管理](../dedicated-miniapps.md)原子登记、逐端核验凭据及发行版本，再由平台显式开放。不能把既有共享园改成专属园。
>
> 平台后台的表单绑定打开时的登录。登记、停用、发行和回退操作遇到账号切换时停止，操作者需重新打开页面核对账号和园所。旧请求返回时不得覆盖新的登录或续期结果。服务器仍按请求时的有效平台账号核验并记录操作。

```json
// Request
{
  "name": "阳光幼儿园",
  "principal": "王园长",
  "phone": "13800001234",
  "address": "杭州市西湖区",
  "admin_password": "<初始密码，至少 8 位，含大写、小写、数字>"
}

// Response
{
  "kindergarten_id": 7,
  "admin_phone": "13800001234",
  "must_change_password": true,
  "trial_expires_at": "2026-12-06T10:00:00+08:00",
  "public_code": "ab12cd34ef"
}
```

> `admin_password` 为园长初始口令，**必填**：由开通操作人填写并交付园长。
> 口令至少 8 位，且须同时包含大写字母、小写字母和数字；不合规返回 `422`。
> 手机号须匹配 `^1[3-9]\d{9}$`，不合规返回 `422`。
> 开通即发放 30 天全功能试用（来源 `trial`）。
> 手机号已有家长/老师账号时**复用同一账号**（不新建 user，昵称/头像/性别与各端档案保持原样），
> 只补 admin 角色、管理端口令并把 `must_change_password` 置为 `true`。
> 同一手机号已在任一园所担任管理员时返回 `409`（v1 一手机号一 admin），园所不被创建。
> `public_code` 为开通时生成的公开入口码，与园所同事务落库。共享园沿用原家长入口。专属园必须先完成配对和业务开放，公开码不能单独证明应用身份。
> `admin_password` 必填，由平台运营在开通时设置：至少 8 位，且同时包含大写字母、小写字母和数字；
> 强度不足返回 `422`。园长用该口令首次登录后必须改密（响应中 `must_change_password=true`）；
> 改密前管理端业务接口返回 `403` + `code=40303`，语义与豁免端点见 `api-common.md` §1。

---

## GET `/platform/kindergartens/:id`

> 园所详情：基本信息 + 当前授权 + 最近订单

```json
// Response
{
  "id": 7,
  "name": "阳光幼儿园",
  "principal": "王园长",
  "status": "active",
  "student_count": 180,
  "public_code": "ab12cd34ef",
  "entitlements": [
    {
      "module_code": "growth",
      "module_name": "成长记录",
      "source": "trial",
      "starts_at": "2026-11-06T10:00:00+08:00",
      "expires_at": "2026-12-06T10:00:00+08:00",
      "state": "active"
    }
  ],
  "recent_orders": [
    { "id": 12, "order_no": "ORD202611061000001234567891234", "amount_due_cents": 150000, "status": "unpaid" }
  ]
}
```

> `state` 取值：`active` 在期 / `grace` 宽限期 / `expired` 已降级。

---

## PATCH `/platform/kindergartens/:id/status`

> 启用或停用园所

```json
// Request
{ "status": "suspended" }

// Response
{ "updated_at": "2026-11-06T10:30:00+08:00" }
```

> 停用后该园全部园所端会话立即不可用；重新启用后数据与授权保持不变。
