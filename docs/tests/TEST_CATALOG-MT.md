# MT 多主题家长端试点

按[主目录](TEST_CATALOG.md)编号规则登记 MT（多主题）分册。主目录文件哈希被 [A12 历史证据校验](../../parent/tests/a12-evidence-bundle.test.mjs)绑定，保留原件。这里只登记新增试点用例，状态见[工作交接](../status/multi-theme.md)。

[测试规格](../../openspec/changes/validate-multi-theme-foundation/specs) · [验证口径](../architecture/multi-theme/validation.md)。离线夹具仅验证规则，不计入正式交互和视觉验收。

| ID | 场景 | 优先级 | 类型 | 状态 |
| --- | --- | --- | --- | --- |
| TC-MT-0001 | 首页必显内容、权限与真实点击到达一致 | P0 | E2E | 🔲 |
| TC-MT-0002 | 成长分页和点赞去重一致 | P0 | E2E | 🔲 |
| TC-MT-0003 | 拒绝脚本和未知组件，只应用允许的覆盖 | P0 | Unit | 🚧 离线模型 |
| TC-MT-0004 | 拒绝越权素材，撤销立即失效及拒绝重用 | P0 | Unit | 🚧 离线模型 |
| TC-MT-0005 | 长标题、浅色和缺图下操作可达 | P1 | UI | 🚧 离线模型及模拟器缺图回退 |
| TC-MT-0006 | 上传和表单中推迟更新，安全切换不混版 | P0 | Unit / E2E | 🚧 离线模型 |
| TC-MT-0007 | 切孩、切园、退出丢弃旧响应 | P0 | Unit / E2E | 🚧 离线模型 |
| TC-MT-0008 | 兼容、断网回退与权限撤销 | P0 | Unit / E2E | 🚧 离线模型 |
| TC-MT-0009 | 同名目标、换图与错误回退 | P0 | Unit / 取证 | 🚧 离线及模拟器样本 |
| TC-MT-0010 | 构建依赖变更与影响归属 | P0 | Unit / 构建 | 🚧 离线夹具及隔离构建 |
| TC-MT-0011 | 排除纯换色，验证首页结构及成长时间轴 | P1 | UI | 🔲 |
