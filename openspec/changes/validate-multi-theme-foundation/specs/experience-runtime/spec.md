## Purpose

保障家长端在更新视觉配置、切换孩子或园所时的业务连续性和身份隔离。网络异常或客户端能力不足时仍能在合法范围内继续操作。

## ADDED Requirements

### Requirement: 保护在途业务
The parent client SHALL activate validated visual revisions atomically at a safe boundary.

#### Scenario: 保护在途业务 TC-NEW-MT-0006
- **WHEN** 上传或表单编辑中收到新布局，完成操作后安全重载并返回缓存标签页
- **THEN** 进行中保留输入与原快照，安全重载后各页统一生效且提交无重复

### Requirement: 隔离上下文
The parent client SHALL discard stale results after context changes.

#### Scenario: 隔离上下文 TC-NEW-MT-0007
- **WHEN** 同园换孩、跨园或退出后旧请求和预览资源迟到
- **THEN** 原孩子内容及预览不回填，同园保留品牌，跨园和退出清除原私有体验

### Requirement: 兼容及回退
The parent client SHALL retain authorized workflows through compatible fallback.

#### Scenario: 兼容及回退 TC-NEW-MT-0008
- **WHEN** 旧客户端不支持新配置或品牌接口失败
- **THEN** 选择已批准兼容体验或安全默认，授权任务可继续，权限撤销时立即阻断受限访问
