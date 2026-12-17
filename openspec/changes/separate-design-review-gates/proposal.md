## Why
已验收版本的源码或工具依赖变化会导致开发 PR 失败。指纹反映版本差异，设计质量需要另行核对。

## What Changes
日常自动化继续检查组件、Token、清单、测试和构建。PR 区分本次影响与历史指纹差异，小程序正式发布前单独核对原始证据。

## Capabilities
### New Capabilities
- design-review: 分阶段检查设计与证据

### Modified Capabilities
无。

## Impact
设计 CI、两端本地发布前检查和交接。无业务 API、验收锁、历史截图或发布权限变化。
