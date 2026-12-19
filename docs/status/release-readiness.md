# 四端上线准备

## 当前决策

**暂缓上线。** 当前仅处理已确认的统计修复和[上线前限定修复里程碑](https://github.com/yuanhaisu/kindergarten/milestone/1)。暂停全面改版和新增功能。后续发现的问题先按[缺陷管理](../knowledge/defect-management.md)分级，按[发布规则](../knowledge/release-management.md)处理。

| 项目 | 责任范围与状态 | 下一步 |
| --- | --- | --- |
| [园方撤回统计 #340](https://github.com/yuanhaisu/kindergarten/pull/340) | 后端。测试站已复验，合入 `854c63d4` | [主线 CI](https://github.com/yuanhaisu/kindergarten/actions/runs/50482481327) |
| [撤回状态 #341](https://github.com/yuanhaisu/kindergarten/issues/341) | 家长端 P1。已确认 | 核对首页、任务列表及详情的重交条件，保留历史 |
| [通知列表 #342](https://github.com/yuanhaisu/kindergarten/issues/342) | 家长端 P2。本轮限定例外 | 核对顶部安全区、长列表滚动与返回 |

项目负责人负责范围、例外及最终放行。每项由承接会话在开发前登记实际经办人和分支。不得顺带修改共享组件或扩大到其他页面。确需调整共享依赖时先列出影响面和补验计划，再由负责人决定是否纳入本轮。

## 验收证据

- 主线基准 `65d7523b` 的 [CI](https://github.com/yuanhaisu/kindergarten/actions/runs/50428409119) 通过。统计修复 `a1b0064d` 的隔离库测试 39 项通过。园方看板、任务详情与老师队列一致，家长撤回历史及旧回应保留。测试站只更新 API，未变更数据库。平台授权在部署前核对，部署后复验园方及华为双端。详见 [#340](https://github.com/yuanhaisu/kindergarten/pull/340)。
- [双端上次设计验收](miniapp-acceptance.md)仅适用于已记录构建。仅改后端不重写小程序设计锁。家长端改动后按[设计治理](../design/governance.md)重新评估候选和证据，不能沿用旧包结论放行新包。
- [首页契约](../product/prd/pages/parent-01-home.md)按本期是否提交、是否回应区分三态。未提交和撤回后待重交无法仅凭现有字段区分。若要单列撤回，须先确认产品口径并走 OpenSpec，禁止根据版本号推断编辑或额外请求任务列表。
- 历史版本、复现和处理过程保留在原记录。只公开脱敏结论，本地原始验收材料不随代码上传。

## 尚待验证

- [ ] 限定批次修复、测试、PR 与目标提交 CI，记录最终候选及构建指纹。
- [ ] 目标构建正式设计门禁、双端真机及四端关键流程复验，含授权边界。
- [ ] iOS 兼容、弱网恢复、双设备实际消息送达。
- [ ] 生产配置隔离、恢复备份、回滚演练、监控及发布窗口确认。

以上待办不构成部署或发布授权。每次复验追加提交、环境、结果及证据索引，同时更新当前状态。

## 限定修复实施记录

Codex 在 `codex/parent-release-fixes` 从 `468e3922` 承接 #341、#342。范围与回退见[设计记录](../../openspec/changes/fix-parent-task-and-notice/design.md)。#341 已在本机独立 MySQL 8 验证本期事件、撤回历史、切换孩子和多任务选择，Go 构建通过。家长端首页和任务相关 86 项测试通过。尚未在测试站和新包真机复验，不作为放行依据。
