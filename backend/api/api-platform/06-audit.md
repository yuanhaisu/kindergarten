# 06. 平台操作审计

> 对应前端页面：平台操作日志页（前端切片 T9 落地）
>
> 基础路径：`/api/v1/platform`

---

## GET `/platform/logs`

> 查询平台操作记录，按时间范围、操作账号、模块与目标园所过滤

```json
// GET /platform/logs?page=1&page_size=20&operator=ops&module=order&kindergarten_id=7&from=2026-11-01T00:00:00%2B08:00&to=2026-12-01T00:00:00%2B08:00

// Response
{
  "list": [
    {
      "id": 1024,
      "operator": "ops",
      "module": "order",
      "action": "confirm",
      "target_type": "order",
      "target_id": 12,
      "kindergarten_id": 7,
      "detail": "ORD202611061000001234567891234",
      "ip": "203.0.113.10",
      "request_id": "7f3c0f0e-6f1a-4c39-9f3e-6a2d8b5c1e44",
      "created_at": "2026-11-06T10:00:00+08:00",
      "updated_at": "2026-11-06T10:00:00+08:00"
    }
  ],
  "total": 1,
  "page": 1,
  "page_size": 20
}
```

### 查询参数

| 参数 | 类型 | 说明 |
|---|---|---|
| `page` / `page_size` | int | 分页，默认 `1` / `20`，`page_size` 上限 100 |
| `from` / `to` | RFC 3339 | 时间区间，**左闭右开** `[from, to)`；格式不合法返回 `422` |
| `operator` | string | 平台账号用户名，精确匹配 |
| `module` | string | 模块，精确匹配：`kindergarten` / `order` / `payment` / `plan` / `distributor` / `account` / `support` / `miniapps` |
| `kindergarten_id` | uint64 | 目标园所 ID，精确匹配 |

> 过滤条件之间是「且」关系，省略即不限制。`kindergarten_id` 只能过滤出记录本身
> 携带的园所：套餐、分销商与平台账号类记录的 `kindergarten_id` 为 `0`，
> 用园所过滤时不会返回。

### 响应字段

| 字段 | 类型 | 说明 |
|---|---|---|
| `operator` | string | 操作账号用户名 |
| `module` | string | 操作模块 |
| `action` | string | 操作动作，如 `onboard` / `update_status` / `confirm` / `cancel` / `record` / `unbind_identity` / `correct_phone` |
| `target_type` / `target_id` | string / uint64 | 操作对象类型与 ID |
| `kindergarten_id` | uint64 | 目标园所；非园所类操作为 `0` |
| `detail` | string | 可读摘要（订单号、变更前后状态、金额等） |
| `ip` | string | 操作来源 IP。取自 `ClientIP`，只有可信代理（`[server] trusted_proxies`）转发的 `X-Forwarded-For` 才会被采信 |
| `request_id` | string | 请求链路标识，与响应头 `X-Request-ID` 及后端请求日志一致 |
| `created_at` | RFC 3339 | 操作时间 |

> 除 `miniapps` 外，以下业务模块只记录成功操作，业务失败时事务回滚，日志没有顶层 `result` 字段。
>
> **双端应用操作**按 `module=miniapps` 查询。目标为园所。操作包括 `register`、`open`、`close` 及带端别后缀的 `verify/teacher`、`release/parent`、`suspend/teacher`、`resume/parent`、`rollback/teacher` 等。成功审计与业务同事务，业务冲突等失败在回滚后单独记录。请求解析、鉴权和前置参数校验拒绝的请求不保证产生业务审计。失败审计写入异常返回服务不可用。
>
> `detail` 中的 JSON 包含 `result`（`success` 或 `failed`）、配对修订号 `revision` 及 `reason`（受控原因分类或操作名）。不记录自由输入说明、应用密钥或凭据指纹。
>
> 成功时记录提交后的修订号。超时、修订冲突等未提交变更的失败记录请求携带的修订号。若微信在 `verify` 或 `resume` 时明确拒绝当前已核验凭据，且服务端[确认并提交撤权](../dedicated-miniapps.md#登记与变更)，失败审计与撤权在同一事务中提交。此时仍返回 503，`result` 为 `failed`，`revision` 记录撤权后的新修订号。收到 503 后应重新读取配对详情。
>
> **强一致操作**（开通园所、启停园所、确认/取消订单、登记收款与退款、平台账号的新建/停用/重置密码）
> 的审计与业务写入同一数据库事务：审计写入失败时业务操作一并回滚并返回错误。
> **best-effort 操作**（套餐与分销商目录变更）的审计失败只记服务端错误日志，不阻断业务。
>
> **保留策略：平台审计至少保留 3 年，本期不自动清理。** 不做 TTL、不做定时删除；
> 未来的清理能力必须以独立 change 引入，并先满足 3 年保留期与合同/法规要求。
