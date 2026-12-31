# task-activity-editor Specification

## Purpose

让园方从分页任务列表打开完整的多班活动编辑状态，保留原选中任务的表单初值与整组编辑约束。一次读取覆盖当前园所活动的全部有效成员，保留原任务查看权限与既有编辑规则。

## Requirements

### Requirement: 园方读取活动编辑状态
The system SHALL load the selected class task and the complete activity edit state in one request within the authenticated kindergarten under the existing task view permission.

#### Scenario: 列表只展示部分班级（TC-NEW-TSK-0219）
- **WHEN** 园方在任务分页中打开多班活动编辑
- **THEN** 表单初值取当前行选中的班级任务，班级、状态、公开及是否已有有效提交按整组确定

#### Scenario: 选中任务不可用（TC-NEW-TSK-0219）
- **WHEN** 选中任务已删除、属于其他活动或属于其他园所
- **THEN** 接口返回 404，客户端显示现有加载失败反馈

#### Scenario: 弱网或响应乱序（TC-NEW-TSK-0219）
- **WHEN** 活动读取失败或旧响应在用户选择另一行后到达
- **THEN** 客户端不打开错误的弹窗，失败后允许用户重新触发读取
