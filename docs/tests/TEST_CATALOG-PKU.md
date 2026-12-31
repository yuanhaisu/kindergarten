# PKU 接送测试分册

按[主目录](TEST_CATALOG.md)的编号规则登记接送增量用例，沿用 [MT 分册](TEST_CATALOG-MT.md)的做法保留 A12 历史证据绑定的主目录。

| ID | 场景 | 优先级 | 本地验证 |
| --- | --- | --- | --- |
| TC-NEW-PKU-0112 | 园方实时滞留摘要沿用名单权限。缺少接送查看权限时不轮询，收到 HTTP 403 时关闭侧栏徽标和告警。 | P0 | [管理端状态测试](../../admin/tests/unit/pickupAlert.test.ts)通过。另用实际 Go 权限中间件、隔离 MySQL 和 Chrome 验证摘要请求的 403 响应，见[实测记录](../design-changes/2026-12-31-admin-pickup-live-summary.md)。 |
