## Purpose

为家长端提供面向同一份业务数据的不同首页和成长展示方式，确保布局调整后，家长仍能发现必读消息、完成相同操作并获得一致结果。

## ADDED Requirements

### Requirement: 首页内容一致
The parent client SHALL preserve mandatory items and available actions across layouts.

#### Scenario: 首页内容一致 TC-NEW-MT-0001
- **WHEN** 同一身份在同一构建对照两个首页并真实点击待办
- **THEN** 两页显示相同必需项目、允许操作及到达目标，未授权入口均不可操作

### Requirement: 成长展示一致
The parent client SHALL preserve growth record access and submission results across presentations.

#### Scenario: 成长展示一致 TC-NEW-MT-0002
- **WHEN** 相同测试数据分别以信息流及时间轴翻页并连点同一记录点赞
- **THEN** 记录无漏项、无重复、权限一致，单次在途仅提交一次且结果以服务端为准

### Requirement: 实质展示差异
The parent client SHALL offer structurally distinct home and growth presentations for the full kit comparison.

#### Scenario: 排除纯换色 TC-NEW-MT-0011
- **WHEN** 同一数据下遮去园名与标志，忽略主色差异
- **THEN** 两套首页的内容分组或信息层次有实质差异，成长内容分别以信息流及时间轴呈现，仅改颜色与标志不能通过
