# PKU 接送测试分册

按[主目录](TEST_CATALOG.md)的编号规则登记接送增量用例，沿用 [MT 分册](TEST_CATALOG-MT.md)的做法保留 A12 历史证据绑定的主目录。

| ID | 场景 | 优先级 | 本地验证 |
| --- | --- | --- | --- |
| TC-NEW-PKU-0112 | 园方实时滞留摘要沿用名单权限。缺少接送查看权限时不轮询，收到 HTTP 403 时关闭侧栏徽标和告警。 | P0 | [管理端状态测试](../../admin/tests/unit/pickupAlert.test.ts)通过。另用实际 Go 权限中间件、隔离 MySQL 和 Chrome 验证摘要请求的 403 响应，见[实测记录](../design-changes/2026-12-31-admin-pickup-live-summary.md)。 |

## 园方滞留提醒

对应 [#415](https://github.com/yuanhaisu/kindergarten/issues/415) 和 [提醒规格](../../openspec/changes/restore-admin-overdue-reminder/specs/pickup-custody/spec.md)。下表记录合成用例，浏览器、管理端构建及隔离数据库的证据范围见[设计决策](../design-changes/2027-01-02-admin-overdue-reminder.md)。

| ID | 场景 | 优先级 | 本地验证 |
| --- | --- | --- | --- |
| TC-NEW-PKU-0113 | 完整名单按原序翻页，切日重置。清空日期后按北京时间当天更新名单和概览，同日保留有效页，名单缩短时限制末页，留空跨日回到第一页，迟到响应不能覆盖新数据。 | P1 | [组件测试](../../admin/tests/components/pickupOverduePagination.test.ts)通过。 |
| TC-NEW-PKU-0114 | 当日末页只向选中行对应的学生家长发送，单人 POST 只传学生编号。 | P1 | [页面](../../admin/tests/components/pickupOverduePagination.test.ts)与[请求](../../admin/tests/unit/useHttp.test.ts)定向测试通过。 |
| TC-NEW-PKU-0115 | 权限未确认、仅可查看、非当日或日期不符时不可提醒。确认后重新读取权限，撤权或核验失败不提交。读取失败可重试，不能提示零人，批量入口禁用。 | P1 | 组件测试通过。 |
| TC-NEW-PKU-0116 | 确认取消、重复点击、提醒在途时经侧栏离开再返回、名单切换、权限撤销、登录变更及北京时间跨日时不重复或错发，旧回执不带入新名单。 | P1 | 组件测试通过。 |
| TC-NEW-PKU-0117 | 按服务端确认的正整数条数提示已发送的站内提醒。 | P1 | 组件测试通过。 |
| TC-NEW-PKU-0118 | 零条、回执不符或失败不报成功，401 后不自动重放。 | P1 | 组件及请求定向测试通过。 |
| TC-NEW-PKU-0119 | 发送后的迟到反馈不进入新日期的名单。 | P1 | 组件测试通过。 |
