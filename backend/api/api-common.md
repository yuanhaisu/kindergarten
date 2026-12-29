# 养成星球 · API 接口文档 — 公共接口

> 三端（老师端、家长端、管理后台）共用的公共接口。
>
> 基础路径：`/api/v1`
>
> 鉴权：除 `auth` 开头的接口外，均需携带 `Authorization: Bearer <token>`

---

## 通用约定

### 令牌与会话失效（#182 / #183）

- **信任域隔离**：园所接口只接受园所信任域的凭证。平台凭证（`scope=platform`）用另一把
  签名密钥，调用园所接口验签失败，一律 `401`（`40100`），**不是 `403`**；反过来，
  园所凭证调用 `/platform/*` 同样是 `401`。
- **账号级失效（epoch）**：自助改密、管理员重置密码、管理员被删除、既有账号被复用为
  管理员（创建管理员 / 平台开通 / `setadmin` 覆盖既有账号口令）时，服务端先推进该账号的
  失效时间。此前签发的 access 与 refresh 一律 `401`，必须重新登录。epoch 是秒级精度：
  与失效动作落在**同一秒**内签发的旧凭证仍可能被放行（最多不到 1 秒）。
- **解绑微信不推进 epoch**：解绑只删除该条 `user_identities`，该微信的续期随之失效；
  已签发的 access 在剩余 TTL（默认 ≤15 分钟）内仍可用。要立即终止访问，请重置口令或
  删除管理员。
- **小程序续期与切园**均核对签发时的身份行 ID，新签发的 refresh 还会核对 OpenID 指纹。
  旧共享 refresh 有身份行 ID 但缺少指纹时，首次续期成功后自动升级。缺少身份行 ID 或解绑后重新绑定均需重新登录。管理端不受影响。
- **失败关闭**：Redis（吊销名单 / epoch）不可用时，受保护接口与续期端点返回
  `503`（`50300`），不会把「读不到」当成「未失效」。

### 请求格式
- `Content-Type: application/json`
- 分页参数：`?page=1&page_size=20`
- 时间格式：`2006-01-02T15:04:05Z07:00`（RFC 3339）
- 日期格式：`2006-01-02`

### 统一响应结构

```json
{
  "code": 0,
  "message": "success",
  "data": {}
}
```

错误响应：
```json
{
  "code": 40001,
  "message": "验证码错误或已过期",
  "data": null
}
```

### 分页响应结构

```json
{
  "code": 0,
  "message": "success",
  "data": {
    "list": [],
    "total": 100,
    "page": 1,
    "page_size": 20
  }
}
```

> 以下接口示例中，仅展示 `data` 部分内容，省略外层 `code` / `message` 包装。

---

## 1. 认证

> ⛔ **v1 关闭的端点**：`POST /auth/sms/send` 与 `POST /auth/login/sms` 在 v1 固定返回
> `403`（`code=40300`），不发送验证码、不签发任何 token。真实短信 + 频控 + 角色校验
> 落地前不要接入。
>
> 🔶 **[GAP] 授权接送人短信校验**：`POST /parent/pickup/authorized-persons` 仍接收
> `sms_code` 字段，但 v1 **不校验**（短信通道关闭期间无法下发也无法验证）；
> `scene=authorization` 仅作为将来恢复短信切片时的场景码保留。恢复前提见 #162。

> 登录与刷新响应包含 `consent_required` 与 `current_policy_version`（增量字段，旧客户端忽略）。
> `consent_required=true` 时，客户端 MUST 先调用 `POST /common/consent` 完成同意，再访问业务接口；
> 服务端在 `[consent] enforce=true` 时会对未同意的业务请求返回 `403` + `code=40301`。

### POST `/auth/sms/send` — v1 不可用

> ⛔ 短信通道在 v1 关闭，该端点固定返回 `403`，不会发送验证码；请求格式仅作将来恢复时的参考。

```json
// Request（v1 仍会被拒绝）
{
  "phone": "13800001234",
  "scene": "login"            // login=登录 | bind=绑定手机号 | authorization=添加授权接送人
}

// Response（v1 固定为 403）
{
  "code": 40300,
  "message": "短信功能在 v1 未开放",
  "data": null
}
```

---

### POST `/auth/login/sms` — v1 不可用

> ⛔ 手机号 + 验证码登录在 v1 关闭，该端点固定返回 `403`，**不签发 `token` / `refresh_token`**；
> 任何 `role`（teacher / parent / admin）结果相同。恢复前必须先补齐真实短信、频控与角色校验。

```json
// Request（v1 仍会被拒绝）
{
  "phone": "13800001234",
  "code": "123456",
  "role": "teacher"           // teacher | parent | admin
}

// Response（v1 固定为 403）
{
  "code": 40300,
  "message": "短信功能在 v1 未开放",
  "data": null
}
```

---

### POST `/auth/login/wechat` — 小程序登录（#175）

> 登录以 `app_id` 为入口：服务端先查客户端注册表，再用该客户端角色对应的
> 微信凭据调用 `code2session`。授权角色只来自注册表，请求体里的 `role`
> 仅用于一致性校验，不能改变授权范围。

```json
// Request
{
  "app_id": "wxdf989efff8796c53",      // 必填：小程序 AppID
  "code": "0b3Khv000aXCfR1xxx000",     // 必填：wx.login 的 code
  "role": "parent",                    // 可选：与客户端角色不一致时 422
  "invite_code": "T8K2..."             // 可选：仅老师端客户端可携带（绑定属于 #168）
}

// Response（登录响应）
{
  "token": "eyJhbGciOiJIUzI1NiIs...",
  "refresh_token": "…",
  "expires_at": "2026-11-21T12:00:00Z",
  "consent_required": true,
  "current_policy_version": "v2",
  "user": {
    "id": 100,
    "phone": "",                       // 待绑定账号为空
    "nickname": "",
    "avatar": "",
    "gender": 0,
    "must_change_password": false,
    "roles": []                        // 只含当前客户端角色族；待绑定账号为空
  }
}
```

- **身份**：按 `(app_id, open_id)` 查 `user_identities`；没有身份时创建「待绑定账号 +
  身份」（手机号为空、无角色、不加入任何园所）。同一身份再次登录复用同一账号。
- **角色裁剪**：`user.roles` 与 token `roles` 都是「当前客户端角色族 ∩ 当前会话园所」
  的角色，且 `user.roles[].kindergarten_id` 与 token 的 `kindergarten_id` 一致（会话始终单园）。
  同一账号同时是家长与老师时，家长端只出 `parent`、老师端只出 `teacher`；
  多园账号的完整成员关系走 `GET /common/user/kindergartens`，不混在 `roles` 里。
- **待绑定限制**：待绑定 token（`app_id` 存在且角色为空）只能访问
  `GET|PUT /common/user/profile`、`GET|POST /common/consent`、
  `POST /auth/logout`、`GET /common/user/kindergartens`、
  `POST /common/user/bind-parent-phone`（#167）与 `POST /common/user/bind-invite`（#168）；
  其余业务接口（含 `PUT /common/user/avatar`）返回
  `403` + `code=40302`（客户端应跳转绑定页，而不是提示无权限）。
- **错误**：缺 `app_id` / 角色与客户端不一致 / 家长端携带 `invite_code` → `422`（`42200`）；
  客户端未注册或已停用 → `403`（`40300`）；`code` 无效 → `400`（`40002`）。
- 共享小程序登录遇到微信身份冲突时返回 `409`（`40900`），例如同一应用下的 OpenID 仅按数据库排序规则等价、原始字节不同。客户端应提示联系园所管理员人工核实，禁止自动合并或抢占已有身份。
- `must_change_password` 只对管理端密码登录生效，小程序登录恒为 `false`。
- **首登强制改密门禁**：管理端（`admin_web`）账号在 `must_change_password=true` 期间，
  服务端只放行 `GET|POST /common/consent`、`GET /common/user/profile`、
  `PUT /common/user/password`、`POST /auth/logout`。其余业务接口（含 `/admin/*`、
  upload、messages、`PUT /common/user/profile`）返回 `403` + `code=40303`。
  客户端收到 40303 应跳转改密页，**不得当作登出**（不要清 token / 不要跳登录页）。
  改密成功后 `must_change_password` 立即为 `false`，同一 access 的下一个请求即放行；
  改密前签发的 refresh 仍可续期（`200`），但续出的新 access 同样返回 40303；
  改密后旧 refresh 因密码指纹不匹配返回 `401`。
- `must_change_password` 门禁只作用于管理端凭证；小程序（带 `app_id`）与平台
  （`scope=platform`）凭证不受影响。

---

### POST `/common/user/bind-invite` — 老师邀请码绑定（#168）

> 调用方必须持有老师端「待绑定 token」（`/auth/login/wechat` 返回、`roles` 为空）。
> 绑定后待绑定账号并入园所预创建的教师账号，响应是**该教师账号**的新登录结果，
> 客户端直接替换本地 token / refresh_token / user。

```json
// Request
{
  "invite_code": "T8K2..."                  // 必填：园所发放的老师邀请码
}

// Response（与 /auth/login/wechat 相同的登录响应）
{
  "token": "eyJhbGciOiJIUzI1NiIs...",
  "refresh_token": "…",
  "expires_at": "2026-11-21T12:00:00Z",
  "consent_required": true,
  "current_policy_version": "v2",
  "user": {
    "id": 88,                               // 园所预创建教师账号
    "phone": "138****1234",
    "nickname": "李老师",
    "avatar": "",
    "gender": 0,
    "must_change_password": false,
    "roles": [
      {
        "role": "teacher",
        "kindergarten_id": 4,
        "kindergarten_name": "示例幼儿园",
        "class_id": 12,
        "class_name": "小一班",
        "title": "主班"
      }
    ]
  }
}
```

- **身份与账号**：客户端身份 `(app_id, open_id)` 移到邀请记录指向的预创建账号；
  待绑定账号硬删除。预创建账号的角色、带班、教师档案、幼儿关系原样保留。
- **一人一账号**：同一自然人（同手机号）此前已是家长时，绑定落在同一个 `users` 行上，
  家长角色/家长档案/家长端身份全部保留；响应与 token 只携带 `teacher` 角色族。
- **邀请码**：必须处于 `pending` 且未过期；园所通道必须与客户端作用域匹配
  （共用老师端不能绑定专属园所）。身份合并与邀请消费在同一事务内完成。成功后邀请记录 `status=used`、`user_id` 指向预创建账号。
- **租户隔离**：邀请码所属园所即绑定后的园所；请求体不能指定园所。
- **限流**：`app_id` + IP + 邀请码，20 次/分钟；Redis 不可用时失败开放并告警。
- **错误**：
  - 邀请码不存在 / 过期 / 非 `pending` → `400`（`40020`）
  - 邀请码已被使用 → `400`（`40021`）
  - 客户端不是老师端 → `403`（`40300`）
  - 客户端作用域与园所通道不匹配 → `403`（`40300`）
  - 预创建账号在同一老师端已绑定其他微信 → `409`（`40900`）
  - 缺少/无效待绑定 token，或签发时原身份已失效 → `401`（`40100`），需重新登录
  - 超过限流 → `429`（`42900`）

---

### POST `/common/user/bind-parent-phone` — 家长绑定手机号（#167）

> 家长端小程序专用。用微信手机号授权（`wx.getPhoneNumber` 的 `code`）换出手机号，
> 把当前「待绑定账号」的客户端身份并入**园所预创建**的家长账号；**绝不新建家长账号**。
> 目标园所只用于校验「该园已录入此手机号」和「绑定后的初始落点」，不是角色边界——
> 该账号在其他共用园所已有的成员关系继续生效，并在响应 `kindergartens` 中一次返回
> （不依赖成员切换接口 #169）。
>
> 待绑定 token 可访问本端点（见登录一节的白名单）；已绑定 token 重复调用用于幂等重试。

```json
// Request
{
  "wx_phone_code": "e31a2b...",        // 必填：wx.getPhoneNumber 返回的一次性 code
  "public_code": "kg1001",             // 可选：园所入口码；不传则按手机号在全部共用园所中查找
  "kindergarten_id": 4                 // 可选：public_code 的等价兜底；两者都传时 public_code 优先
}

// Response（200）
{
  "token": "eyJhbGciOiJIUzI1NiIs...",   // 新会话凭证，立即具备家长角色
  "refresh_token": "…",
  "expires_at": "2026-11-21T12:00:00Z",
  "user": {
    "id": 100,
    "phone": "138****1234",             // 脱敏返回
    "nickname": "张妈妈",
    "avatar": "",
    "gender": 0,
    "must_change_password": false,
    "roles": [
      { "role": "parent", "kindergarten_id": 4, "kindergarten_name": "阳光幼儿园" },
      { "role": "parent", "kindergarten_id": 7, "kindergarten_name": "月亮幼儿园" }
    ]
  },
  "consent_required": true,
  "current_policy_version": "v2",
  "kindergartens": [
    { "kindergarten_id": 4, "kindergarten_name": "阳光幼儿园" },
    { "kindergarten_id": 7, "kindergarten_name": "月亮幼儿园" }
  ]
}
```

- **绑定方向**：`待绑定账号 → 预创建账号`。保留预创建账号的手机号、角色、孩子与家长档案，
  只把客户端身份 `(app_id, open_id)` 挂过去；待绑定账号**硬删除**（不留软删行占用唯一键）。
- **已录入校验**：手机号必须已由某园所录入（预创建家长账号存在），否则返回 `40031`，
  不会创建账号。家长账号永远由园所先录入。
- **无 scene**：不带 `public_code` / `kindergarten_id` 时，按手机号在全部共用园所中查找；
  找到即绑定，`kindergarten_id` 取最小园所 ID，`kindergartens` 列出全部共用成员关系。
- **目标园校验顺序**：入口码无效 → `404`；客户端与园所通道不匹配（见 #177 通道矩阵）→
  `40033`；手机号未被该园录入 → `40031`。入口码与通道先于手机号判定，避免用伪造入口码
  探测手机号是否已录入。
- **家长档案**：绑定后保证预创建账号在落点园所有一条家长档案（缺则补，已有则不动）。
- **幂等重试**只适用于同一微信身份和同一预创建账号。成功返回 `200`，账号、档案、身份都不重复创建。请求不能转移已绑定的账号。
- **限流**：按 `app_id + IP + 手机号`，20 次/分钟；Redis 故障失败开放并告警。
- **错误**：

| HTTP | code | 场景 |
| --- | --- | --- |
| 400 | 40030 | `wx_phone_code` 无效或已使用 |
| 400 | 40031 | 园所尚未录入该家长手机号（目标园未录入，或无 scene 时全部共用园所都未命中） |
| 400 | 40032 | 该手机号已绑定其他微信（同一客户端一个账号只允许一个微信） |
| 400 | 40033 | 当前小程序不支持该园所（客户端通道与园所通道不匹配） |
| 401 | 40100 | token 缺失/无效、原身份已失效或绑定归属不符，需重新走小程序登录 |
| 403 | — | 客户端未注册/已停用，或当前小程序不是家长端 |
| 404 | — | `public_code` / `kindergarten_id` 找不到园所 |
| 429 | — | 绑定请求过于频繁 |

---

### POST `/auth/login/password`

> 账号密码登录（管理后台专用）

```json
// Request
{
  "phone": "13800001234",
  "password": "Abc123456"
}

// Response（登录响应）
{
  "token": "eyJhbGciOiJIUzI1NiIs...",
  "refresh_token": "eyJhbGciOiJIUzI1NiIs...",
  "expires_at": "2026-03-20T12:00:00Z",
  "consent_required": true,
  "current_policy_version": "v2",
  "user": {
    "id": 100,
    "phone": "138****1234",
    "nickname": "张园长",
    "avatar": "https://cdn.example.com/avatar/100.jpg",
    "gender": 2,
    "roles": [
      {
        "role": "admin",
        "kindergarten_id": 1,
        "kindergarten_name": "阳光幼儿园",
        "admin_role": "系统管理员"
      }
    ]
  }
}
```

---

### POST `/auth/refresh`

> 刷新 token

```json
// Request
{
  "refresh_token": "eyJhbGciOiJIUzI1NiIs..."
}

// Response
{
  "token": "eyJhbGciOiJIUzI1NiIs...(new)",
  "refresh_token": "eyJhbGciOiJIUzI1NiIs...(new)",
  "expires_at": "2026-03-21T12:00:00Z",
  "consent_required": true,
  "current_policy_version": "v2"
}
```

- 管理端账号在 `must_change_password=true` 时仍可续期（`200`），但新 access 仍受
  40303 门禁；续期不会清除该标记，只有 `PUT /common/user/password` 会。
- **轮换**：refresh token 是不透明字符串（服务端 Redis 中的 jti），每次续期都换发新的，
  旧值立即失效、不能重放；并发用同一个 refresh 续期只有一个成功。
- **401（`40100`）**：refresh 不存在 / 已被消费 / 已吊销 / 已过期；账号已改密、被管理员
  重置密码或管理员被删除（签发时间早于账号级失效时间）；身份已解绑。改密前签发的
  refresh 同样返回 401，客户端应清理会话并重新登录，不要重试。
- **先消费再校验**：服务端先 `GETDEL` 消费 refresh，再校验 epoch 等条件。因此校验
  失败时这次 refresh 已被烧掉，**重试同一个 refresh 也只会得到 401**；客户端应清理本地
  会话并重新登录，而不是重试。
- **503（`50300`）**：会话存储（Redis）或账号级失效存储不可用，失败关闭；客户端可稍后重试。
- 缺 `refresh_token` / 格式不合法 → `422`（`42200`）。

---

### GET `/common/user/kindergartens`

> 我的园所（#169）：只返回「当前客户端角色族 ∩ 园所通道」过滤后的成员园，供客户端展示与切换；不提供跨租户园所目录。

```json
// Response
[
  { "kindergarten_id": 4, "name": "阳光幼儿园", "role": "parent", "public_code": "k3m9x2qa7t" },
  { "kindergarten_id": 7, "name": "星光幼儿园", "role": "parent", "public_code": "p8w2n5re4c" }
]
```

- `public_code` 是园所公开入口码（#176），家长端用它把扫码 scene `kg_<public_code>` 匹配到成员园；未分配时为空串。
- 家长端客户端只返回本人的 `parent` 园；老师端只返回 `teacher` 园。
- 共用（shared）客户端不返回 `app_channel=dedicated/group` 的园；专属客户端只返回自己 scope 的园。
- 管理端凭证（无 `app_id`）→ `403`（`40300`）；`app_id` 指向的客户端未注册或已停用 → `403`。
- 待绑定 token 在白名单内：返回空数组，不报错。

---

### POST `/auth/switch-kindergarten`

> 切换园所（#169）：仅 `parent` / `teacher` 小程序客户端。校验目标园在过滤后的成员列表内，重新签发绑定目标园的 access + refresh，并原子消费旧 refresh。

```json
// Request（Authorization: Bearer <当前 access token>）
{
  "kindergarten_id": 7,
  "refresh_token": "<当前 refresh token>"
}

// Response：与登录响应同形
{
  "token": "eyJhbGciOiJIUzI1NiIs...(new)",
  "refresh_token": "eyJhbGciOiJIUzI1NiIs...(new)",
  "expires_at": "2026-11-21T12:00:00Z",
  "consent_required": false,
  "current_policy_version": "v2",
  "user": { "id": 100, "roles": [{ "role": "parent", "kindergarten_id": 7 }] }
}
```

- `refresh_token` 和 access 必须属于同一账号、同一客户端及同一微信身份。切园前精确核对 access 中的 OpenID 和已签发的身份行 ID。身份不一致返回 `401`（`40100`），该次拒绝不消费原园 refresh。
- 目标园不在成员过滤结果内（角色族/通道不匹配或非成员）→ `403`（`40300`），该次拒绝不消费原园 refresh。access 与 refresh 的当前园所必须一致。
- 家长端和教师端在切园、重新登录或退出后拒绝上一个会话的在途响应，本地错误码为 `SESSION_CHANGED`。同园正常续期仍可重试一次。网络中断不能保证旧 refresh 尚未消费。
- 管理端 token（无 `app_id`）→ `403`；待绑定 token → `403` + `code=40302`。
- 旧 refresh 一次性消费（GETDEL）：并发「切换 + 续期」只有一个成功，另一个 `401`；成功后旧 refresh 不能重放。
- 响应中的 `roles` 与 token 一致，只含目标园所在客户端的角色族。

---

### POST `/auth/logout`

> 退出登录：吊销当前 access token；`refresh_token` 可选，携带时一并吊销该 refresh 会话。

```json
// Request
{
  "refresh_token": "<登录返回的 refresh_token>"  // 可选；不带则只吊销 access token
}

// Response
{}
```

---

## 2. 文件上传

园方公告封面、附件用 `biz_type=announcement`，通知附件用 `biz_type=notice`，两者不可互换。专属园引用文件须符合[专属园私有文件访问](dedicated-media.md)的来源与授权要求。

> **授权写入门禁**：`biz_type=growth / album / diet / growth_report` 分别映射同名 premium 模块。
> 服务端在写 OSS 与 `files` 前执行写授权校验；未开通或已过宽限期返回 **HTTP 403 / `code=40300`**，
> 且不产生 OSS 对象或 `files` 记录。批量上传在首个文件写入前预检，拒绝时整批零写入。
> 其余 `biz_type` 归 base，不受 premium 授权影响；授权强制开关关闭时按 D11 只记录并放行。

### POST `/common/upload`

> 通用文件上传（单个文件）

```
Content-Type: multipart/form-data
字段: file       — 文件（必填）
字段: biz_type   — 业务类型（必填）：notice / announcement / avatar / leave / task / health / face / pickup / logo / growth / album / diet / growth_report
```

```json
// Response
{
  "id": 1001,
  "file_url": "https://cdn.example.com/uploads/2026/03/19/abc123.jpg",
  "thumb_url": "https://cdn.example.com/uploads/2026/03/19/abc123_thumb.jpg",
  "file_name": "photo.jpg",
  "file_size": 1024000,
  "file_type": "image",
  "duration": 0
}
```

> **媒体 URL 语义**：`file_url` / `thumb_url` 为**短期签名 URL**（默认 1 小时有效），
> 不是长期公开地址。客户端应以 `id` / `file_id` 作为媒体身份；URL 过期后重新拉取。
> 数据库内部保存 object key，响应层统一签名。

```json
// HTTP 403（premium 模块未开通或已过宽限期；OSS 与 files 均零写入）
{
  "code": 40300,
  "message": "该功能未开通或已到期，暂不可上传文件",
  "data": null
}
```

---

### POST `/common/upload/batch`

> 批量上传文件（最多 20 个）

```
Content-Type: multipart/form-data
字段: files[]    — 文件数组（必填）
字段: biz_type   — 业务类型（必填，取值同单文件上传）
```

```json
// Response
{
  "files": [
    {
      "id": 1001,
      "file_url": "https://cdn.example.com/uploads/2026/03/19/abc123.jpg",
      "thumb_url": "https://cdn.example.com/uploads/2026/03/19/abc123_thumb.jpg",
      "file_name": "IMG_001.jpg",
      "file_size": 1024000,
      "file_type": "image",
      "duration": 0
    },
    {
      "id": 1002,
      "file_url": "https://cdn.example.com/uploads/2026/03/19/def456.mp4",
      "thumb_url": "https://cdn.example.com/uploads/2026/03/19/def456_thumb.jpg",
      "file_name": "VID_001.mp4",
      "file_size": 5120000,
      "file_type": "video",
      "duration": 15
    }
  ],
  "success_count": 2,
  "fail_count": 0
}
```

---

## 3. 用户信息

### GET `/common/user/profile`

> 获取当前登录用户信息

```json
// Response
{
  "id": 1,
  "phone": "138****1234",
  "nickname": "李老师",
  "avatar": "https://cdn.example.com/avatar/1.jpg",
  "gender": 1,
  "must_change_password": false,
  "roles": [
    {
      "role": "teacher",
      "kindergarten_id": 1,
      "kindergarten_name": "阳光幼儿园",
      "class_id": 1,
      "class_name": "小一班",
      "title": "head",
      "title_label": "主班老师"
    },
    {
      "role": "admin",
      "kindergarten_id": 1,
      "kindergarten_name": "阳光幼儿园",
      "admin_role": "园所管理员",
      "permissions": ["dashboard:view", "student:view", "student:manage"]
    }
  ],
  "created_at": "2025-09-01T08:00:00Z"
}
```

**字段说明**：

- `roles[]` 只含当前会话园所（token 的 `kindergarten_id`）的角色条目；字段随 `role` 取值不同。
  多园账号想拿全部成员关系，调 `GET /common/user/kindergartens`，不要期望 `roles` 里有多园。
- `must_change_password` 供管理端硬刷新后判断首登改密是否仍未完成（#199）：门禁期间本接口
  被豁免，客户端据此跳改密页而不是业务页。与登录响应同一口径，小程序凭证恒为 `false`。
- `role: "admin"` 的条目承载管理端角色信息：
  - `admin_role`：管理端角色标记/名称（超管账号为 `super_admin` 标记）。
  - `permissions`：该账号在对应园所的权限码集合，供管理端渲染菜单与拦截路由使用；**超管为通配时返回 `["*"]`**。权限码目录见 `api-admin/17-roles.md` 的 `GET /admin/permissions`。
- 其他角色的条目不含 `admin_role` / `permissions`。

---

### PUT `/common/user/profile`

> 更新个人信息

```json
// Request
{
  "nickname": "李老师",
  "gender": 1
}

// Response
{
  "id": 1,
  "phone": "138****1234",
  "nickname": "李老师",
  "avatar": "https://cdn.example.com/avatar/1.jpg",
  "gender": 1
}
```

---

### PUT `/common/user/avatar`

> 更新头像

```json
// Request
{
  "avatar": "https://cdn.example.com/uploads/2026/03/19/new_avatar.jpg"
}

// Response
{
  "avatar": "https://cdn.example.com/uploads/2026/03/19/new_avatar.jpg"
}
```

---

## 4. 消息

> 以下接口均显式经过隐私同意门禁。未同意时返回 HTTP `403` / `40301`，响应
> `data` 为 `null`，不得包含任何消息标题、摘要或正文。
>
> **孩子作用域**：`kindergarten_id` 始终取当前令牌的园所，不接受客户端覆盖。家长端
> 还必须传 `student_id`，且该孩子必须属于当前家长与当前园所；显式非法或越权 ID
> 不得回退到默认孩子。单孩家庭省略时由后端解析唯一孩子，多孩家庭省略返回 `40001`。
> 列表、详情、未读数、单条已读、全部已读使用同一作用域。
>
> 每条消息显式返回：
>
> - `context`：`global | child | unknown`。`global` 仅表示该园所真正面向所有孩子的消息；
> - `kindergarten_id`：权威园所 ID；无法可靠派生的旧消息为 `0`；
> - `student_id`：孩子消息的孩子 ID；`global/unknown` 为 `0`；
> - `context_source`：`explicit | pickup | health_check | task | album | unknown`。
>
> `type=system` 不表示全局。晨检消息即使类型为 `system`，也因其权威关联到某个孩子而
> 必须为 `child`。旧消息默认 `unknown`，只在能通过业务记录唯一确定园所与孩子时回填；
> 无法可靠派生的消息不进入任何孩子收件箱，也不可通过详情接口读取。
>
> **写入与回填**：新消息必须由服务端在写入时携带权威上下文，`explicit` 只用于可信的
> 服务端生产者（园所级广播，或按孩子权威关联的通知提醒），不得由客户端指定。`00020` 迁移按接送记录、晨检记录、任务/主回应
> 与相册参与关系回填 child；滞留提醒按固定标题 + 学生记录回填。任务与相册还要求深链
> 中的孩子与业务记录、收件家长绑定关系一致。迁移 Down 删除四个上下文字段与查询索引；
> Up/Down/Up 必须可重复，无法派生的行保持 `unknown`。

### GET `/common/messages`

> 当前孩子与真正全局消息的列表。`unknown` 永远排除。

```json
// Query: ?student_id=12&type=notice&is_read=false&page=1&page_size=20
// student_id: 家长端必填（单孩家庭可省略）；kindergarten_id 取令牌，不接受 query 覆盖
// type 可选值: notice / leave / pickup / growth / album / task / system，不传则查全部

// Response
{
  "context": { "kindergarten_id": 7, "current_student_id": 12 },
  "list": [
    {
      "id": 1,
      "type": "leave",
      "context": "child",
      "kindergarten_id": 7,
      "student_id": 12,
      "context_source": "explicit",
      "title": "请假申请已通过",
      "content": "王小明的请假申请（3月19日-3月21日）已被李老师批准",
      "reference_id": 101,
      "action_path": "",
      "is_read": false,
      "created_at": "2026-03-19T07:35:00Z",
      "read_at": null
    },
    {
      "id": 2,
      "type": "pickup",
      "context": "global",
      "kindergarten_id": 7,
      "student_id": 0,
      "context_source": "explicit",
      "title": "园所通知",
      "content": "本周五下午举行家长会",
      "reference_id": 0,
      "action_path": "",
      "is_read": true,
      "created_at": "2026-03-18T17:30:25Z",
      "read_at": "2026-03-18T17:31:00Z"
    }
  ],
  "total": 45,
  "page": 1,
  "page_size": 20
}
```

**字段说明（消息列表）**：

- `action_path`：站内跳转路径，**只允许内部 `/pages/` 开头的路径**；空串表示没有附加跳转，
  但仍必须打开消息详情。任务发布与主回应消息形如
  `/pages/tasks/detail?id=<task_id>&student_id=<student_id>`；班级相册发布消息形如
  `/pages/album/detail?id=<album_id>&student_id=<student_id>`。客户端必须先按当前孩子与
  绑定关系校验再跳转；非 `/pages/` 开头的路径一律忽略，不得当外链打开。深链是详情关闭后的
  附加动作，不能替代正文阅读。
- `reference_id`：关联业务对象 id。任务发布消息为 `task_id`，主回应消息为 `response_id`，
  班级相册发布消息为 `album_id`，晨检消息为 `morning_health_check_id`。

---

### GET `/common/messages/:id`

> 读取当前作用域内的消息详情。`unknown`、别的孩子、别的园所或非本人消息统一返回
> HTTP `404` / `40400`，不泄露其存在。读取详情不会自动标记已读。

```json
// Query: ?student_id=12
// Response: 与列表元素形状一致，content 为完整正文
```

---

### GET `/common/messages/unread-count`

> 当前孩子未读与真正全局未读分开计数；`unknown` 不计入。

```json
// Query: ?student_id=12
// Response
{
  "context": { "kindergarten_id": 7, "current_student_id": 12 },
  "total": 8,
  "global_unread": 2,
  "child_unread": 6,
  "by_type": {
    "notice": 2,
    "leave": 1,
    "pickup": 0,
    "growth": 1,
    "album": 1,
    "task": 1,
    "system": 2
  },
  "global_by_type": { "notice": 2, "system": 0 },
  "child_by_type": { "leave": 1, "growth": 1, "album": 1, "task": 1, "system": 2 }
}
```

`total = global_unread + child_unread`。`by_type` 保持为当前作用域内各类型总数，
`global_by_type` 与 `child_by_type` 只包含非零类型。

---

### PUT `/common/messages/:id/read`

> 标记当前作用域内的单条消息已读。查询参数与列表一致；跨作用域消息返回 `40400`。

```json
// Query: ?student_id=12
// Request
{}

// Response
{
  "id": 1,
  "is_read": true,
  "read_at": "2026-03-19T10:00:00Z"
}
```

---

### PUT `/common/messages/read-all`

> 将当前孩子与真正全局的未读消息标记为已读，绝不影响另一个孩子的未读。

```json
// Query: ?student_id=12
// Request
{
  "type": "notice",   // 可选，指定只标记某类型
  "scope": "all"      // 可选: all（默认，global+当前孩子）/ global / child
}

// Response
{
  "marked_count": 5,
  "global_marked_count": 2,
  "child_marked_count": 3,
  "context": { "kindergarten_id": 7, "current_student_id": 12 }
}
```

---

## 5. 隐私政策同意

> 三端通用。记录用户对当前隐私政策版本的同意。客户端 MUST 在请求头带
> `terminal_from: parent | teacher | admin`。服务端先校验该端是否出现在令牌角色中；
> 当待绑定账号 `roles=[]` 时，仅允许用令牌携带的 `app_id + client_scope_*` 回查
> 启用中的客户端，且客户端角色必须与 `terminal_from` 一致。已知来源端与令牌角色不符
> （包括管理端凭证自称家长/老师），以及带 `app_id` 但客户端未注册、已停用或作用域
> 不匹配均失败关闭并返回 `40031`。`roles=[]` 且 `app_id` 为空的凭证会在 handler 前由
> 认证链的 `CasbinRBAC` 以 HTTP `403` / `40300` 拒绝；有 `app_id` 但缺少或未知
> `client_scope_*` 的凭证返回 `40031`。客户端注册表查询故障属于瞬时基础设施错误，返回
> HTTP `500` / `50000`，客户端可重试，不得按终端 `40031` 处理。
> 旧客户端未带该头时，服务端仍回退为按令牌角色推导（兼容期行为）。
> 同一用户同一版本重复提交幂等，返回首次同意时间。

### GET `/common/consent`

```json
// Response
{
  "policy_version": "v2",
  "consented": false,
  "consented_at": null
}
```

### POST `/common/consent`

```json
// Request
{
  "policy_version": "v2"
}

// Response
{
  "policy_version": "v2",
  "consented": true,
  "consented_at": "2026-11-09T10:00:00+08:00"
}
```

| code | HTTP | 含义 |
| --- | --- | --- |
| 40030 | 400 | 政策版本已更新，客户端需刷新后重试 |
| 40031 | 400 | 无法识别账号来源端（终端错误） |
| 40300 | 403 | 认证链拒绝无 `app_id` 的 `roles=[]` 凭证 |
| 40301 | 403 | 未同意当前政策，业务接口被拦截；客户端应跳转同意页 |
| 50000 | 500 | 客户端注册表暂时不可用，客户端可重试 |

> 当前政策版本为 `v2`，与官网 `website/content/site.ts` 的 `policyVersion` 一致。首次正式上线的北京时间日期单独登记，绝不作为版本号。保留 v1 历史记录，用户需确认新版本。班内照片共享另按孩子及绑定监护人决定。

---

## 6. 园所公开品牌（无需登录）

> 家长端/老师端在未登录的启动页（扫码落地）按 `public_code` 取园所品牌。
> **鉴权：无**（不经过 `AuthJWT` / 园所门禁 / Casbin），也不需要 `Authorization` 头。
> 响应只含公开字段，地址、电话、园长、证照、容量、简介等一律不下发。
> 限流：IP 维度固定窗口 300 次/分钟；Redis 不可用时**失败开放**（公开只读数据，
> 不能让缓存抖动放大成启动页 503），超限仍返回 `429`（`code=42900`）。

### GET `/public/kindergartens/:public_code`

```json
// Request（仅路径参数）
// GET /api/v1/public/kindergartens/scantest01

// Response
{
  "public_code": "scantest01",
  "name": "阳光幼儿园",
  "logo_url": "https://bucket.oss-cn-hangzhou.aliyuncs.com/logo/kg-1.png?Expires=...&Signature=...",
  "brand_color": "#F97316"
}
```

**字段说明**：

- `public_code`：园所公开码（`kindergartens.public_code`），扫码落地用它定位园所；不是连续 id。
- `name`：园所对外名称。
- `logo_url`：logo 的可访问 URL。存私有 OSS 时是**短期签名 URL**（有效期 10 分钟），
  客户端不要长期缓存；非 OSS 引用原样返回。
- `brand_color`：园所主题色，已在服务端归一化：命中预置色板或与白色对比度 ≥ 3:1 的
  合法十六进制色；否则回退默认值 `#F97316`。客户端可直接用于运行时品牌变量。

**响应头**：`Cache-Control: public, max-age=60`（显著短于 logo 签名有效期）。

| code | HTTP | 含义 |
| --- | --- | --- |
| 40400 | 404 | 园所不存在或已软删（两者返回一致，避免探测园所是否存在） |
| 50000 | 500 | 查询园所失败 |
| 42900 | 429 | 触发 IP 限流 |

---

## 8.1 自助改密

### PUT `/common/user/password`

> 修改当前账号密码。平台方开通园所时创建的园长账号，登录响应中
> `user.must_change_password` 为 `true`，改密成功后清零。

```json
// Request
{
  "old_password": "初始密码",
  "new_password": "新密码（含大写、小写与数字，至少 8 位）"
}

// Response
{
  "must_change_password": false
}
```

> 原密码错误返回 422；新密码不满足强度要求返回 422。
>
> 该端点属于首登强制改密门禁的豁免列表：`must_change_password=true` 时仍可调用。
> **改密成功会推进账号级失效时间（#182）**：包括本次调用所用 access 在内的所有旧
> access / refresh 立即 `401`，客户端必须用新口令重新登录。失效时间写入失败时返回
> `503`（`50300`）且**口令不变**，调用方可稍后重试。
> 其余业务接口在改密前返回 `403` + `code=40303`（客户端应跳转改密页，
> 不得当作登出）。

---

## 9. 功能授权

### GET `/common/entitlements`

> 读取当前园所的功能模块授权。两端小程序在启动时调用，用于区分「未购买」与「到期只读」，并保留历史入口。

```json
// Response
{
  "modules": ["base", "growth", "album", "diet"],
  "expires_at": "2026-12-01T00:00:00Z",
  "module_states": {
    "base": {
      "state": "active",
      "expires_at": null,
      "grace_until": null,
      "read_only": false
    },
    "growth": {
      "state": "active",
      "expires_at": "2027-01-31T00:00:00Z",
      "grace_until": "2027-02-15T00:00:00Z",
      "read_only": false
    },
    "album": {
      "state": "grace",
      "expires_at": "2026-12-01T00:00:00Z",
      "grace_until": "2026-12-16T00:00:00Z",
      "read_only": false
    },
    "diet": {
      "state": "expired",
      "expires_at": "2026-11-01T00:00:00Z",
      "grace_until": "2026-11-16T00:00:00Z",
      "read_only": true
    },
    "growth_report": {
      "state": "unpurchased",
      "expires_at": null,
      "grace_until": null,
      "read_only": true
    }
  }
}
```

> `modules` 返回所有已购买且可读的模块（`active` / `grace` / `expired`）；`expired` 仍保留入口供查看历史，`unpurchased` 不进入 `modules`。
>
> `module_states` 覆盖全部已注册模块，逐项返回 `state` / `expires_at` / `grace_until` / `read_only`：
> - `active`：服务期内，可读写；
> - `grace`：已过服务期但未过 15 天宽限期，可读写；
> - `expired`：已过宽限期，只可读，写操作由服务端拒绝；
> - `unpurchased`：未购买，读写均不可用。
>
> 已购买模块的 `grace_until = expires_at + 15 天`，`active` 也返回该值，供客户端在本地时钟越过边界时降级；未购买模块的两个时间字段为 `null`。
>
> 顶层 `expires_at` 取在期或宽限期模块中最早的到期日；若全部已过宽限期，则取最早的过期到期日，仅用于展示提醒。
>
> 服务端缓存原始授权窗口，并按每次请求时刻重算状态；授权变更会失效缓存。客户端仍须按模块时间本地禁用写入口，并在进入写页面时强制刷新授权，不能只依赖 10 分钟缓存。客户端隐藏或禁用入口**不能替代**服务端校验。
