## ADDED Requirements

### Requirement: 园方壳层可读取实时滞留摘要

The kindergarten admin shell SHALL be able to request only summary information for the current overdue indicator. The live indicator SHALL count the same students as the detailed overdue list for the same scope and time.

#### Scenario: 管理员读取滞留摘要或打开名单

- **WHEN** 有接送查看权限的管理员停留在园方壳层，或进入接送页查看滞留名单
- **THEN** 壳层可请求实时摘要，接送页仍可读取完整班级名单（TC-NEW-PKU-091）

#### Scenario: 已超时学生被接走

- **WHEN** 仍在园的超时学生随后被接走
- **THEN** 刷新后的实时摘要和名单均移出该学生，每日累计仍计一次（TC-NEW-PKU-091、TC-NEW-PKU-111）

#### Scenario: 接送查看权限不足

- **WHEN** 无接送查看权限的管理员访问实时摘要
- **THEN** 服务端沿用完整名单的权限限制，壳层关闭滞留信号（TC-NEW-PKU-0112）
