## Context
园方曾直接展示手动开关，无法识别自然截止。
## Goals / Non-Goals
复用双端有效结束规则。保留统计区间选取、公开墙、任务编辑和提交权限规则。
## Decisions
返回 effective_status 供展示，status 继续用于编辑。按上海业务日先过滤再分页，统计按当前状态分类，活动中任一有效则整组进行中。
## Risks / Trade-offs
SQL 与业务判断可能漂移，用同一组 MySQL 数据核对列表、详情和统计。旧接口缺字段时回退原展示。
