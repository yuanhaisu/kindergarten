## Why
切园验收记录绑定了当时的会话测试桩、验证器和跨端设计锁。后续演进需要保留采集时的全部输入，又能精确识别未经审核的新差异，避免将老师端改动误报成家长切园回归。
## What Changes
新增独立修订记录与双重校验，不修改 A12 清单及原始证据。
## Capabilities
### New Capabilities
- `a12-source-revisions` 历史与现行输入校验。
### Modified Capabilities
无。
## Impact
家长端离线测试及常规设计同步，不改变运行逻辑与正式 DNA 条件。
