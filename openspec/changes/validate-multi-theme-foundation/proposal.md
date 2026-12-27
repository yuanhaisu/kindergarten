# 家长端多主题基础能力验证

试点维持单包隔离范围。独立发行由双端专项承担，见[决策 001](../../../docs/architecture/decisions/001-pairs-and-themes.md)。试点结果不替代发行验收。

## Why

园所想让同一份幼儿动态呈现不同品牌体验。现有公开品牌缓存不能证明完整套件生效，构建证据也无法单独证明页面使用了指定展示组件。需要在扩大投入前用隔离样本验证显示、授权、切换和取证的一致性。

## What Changes

- P1 只提交计划。后续获准后，在同一 parent 测试构建中以相同数据验证首页及成长页两种呈现，保留原业务入口。
- 通过本地受控配置验证兼容、资产及切换安全。隔离试点证据并关联实际渲染结果，现有正式规则继续执行。
- 不涉及 teacher、admin（平台及园长）、服务端接口、数据迁移、商业套件授权、正式配置发布、演示实例操作及独立 AppID。
- 无新增业务枚举、生产配置或接口字段。试验名称见[候选架构](../../../docs/architecture/multi-theme/architecture.md)。经典批准依据和绝对性能预算待 P2 核实，缺失时不得认定回归通过。

## Capabilities

### New Capabilities

- `design-kit`: 同一业务状态在不同展示结构中的操作与内容一致性。
- `brand-profile`: 限定可覆盖品牌内容并验证资源使用范围。
- `experience-runtime`: 安全切换、上下文隔离和兼容回退。
- `design-evidence`: 隔离试点证据并验证实际生效体验。

### Modified Capabilities

无。试验不替换现有 design-baseline-governance。

## Impact

后续触及 parent 试点页面、Token 消费、体验配置及试验取证工具。P1 不触及运行代码、正式证据、依赖或发布。
