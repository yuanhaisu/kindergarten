## ADDED Requirements

### Requirement: 园方亲子任务有效状态
园方 SHALL 按上海日期及手动开关统一列表、筛选、详情和统计，编辑 MUST 保留原始开关。

#### Scenario: 自然截止
- **WHEN** 已启用且不允许补交的任务过了截止日
- **THEN** 计入已结束，编辑仍为启用

#### Scenario: 截止日和补交
- **WHEN** 任务启用且在截止日当天或允许补交
- **THEN** 计入进行中

#### Scenario: 手动结束
- **WHEN** 允许补交的任务已手动结束
- **THEN** 计入已结束
