# Design

## Context

园方侧栏和紧急告警共享 `pickupAlert`。它们只读取现有名单响应中的实时人数。每日累计统计包含已经接走的超时学生，适用于独立统计卡。

## Decisions

- 在现有实时接口显式请求 `summary_only=true` 时，在同一个仓储查询返回后提前投影 `date` 和 `overdue_total`。`date` 说明日期范围，`overdue_total` 供园方侧栏徽标和紧急告警使用。两者均沿用完整响应，具体形状以 API 文档为准。
- 继续通过相同的查询实现园所、在读、班级、日期与当日最后交接约束。完整名单继续执行原有分组和序列化。
- 保持现状可避免引入兼容分支，但高频轮询仍传输学生资料。仅在 handler 裁剪也能减小传输，仍会组装整份名单。服务层提前返回能同时减少应用层分组与传输成本，并共用同一条查询。

### 跨端触点清单

- Go service 与 handler 增加查询参数和响应投影。domain、repository、router 与 Casbin policy 沿用现有结构。
- `backend/api/api-admin/08-pickup.md` 记录可选接口契约。园方 `admin/api/pickup.ts` 和 `admin/stores/pickupAlert.ts` 发起摘要请求。
- 园方 `admin/pages/pickup/index.vue` 保留完整名单调用。壳层模板、设计 Token 和小程序继续沿用现有实现。

## Risks / Trade-offs

摘要仍读取同一个实时查询的行，数据库成本与完整名单相同。对大名单分别核对压缩载荷、慢网、失败恢复和权限响应。分别升级或回退任一端均可读取实时人数，旧服务忽略额外查询参数。
