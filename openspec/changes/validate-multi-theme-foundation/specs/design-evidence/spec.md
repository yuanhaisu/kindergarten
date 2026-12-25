## Purpose

让评审人员能够区分相同构建下的不同套件和同名页面，复核实际生效的展示与资产，发现错误回退、证据混用以及新增构建依赖遗漏。

## ADDED Requirements

### Requirement: 实际体验绑定
The evidence validator SHALL verify actual presentations and assets separately for each kit.

#### Scenario: 实际体验绑定 TC-NEW-MT-0009
- **WHEN** 同一构建为两套同名页面采集证据并尝试互换截图或伪装意外回退
- **THEN** 原始匹配记录独立可验，错配或意外回退失败，预期回退须核对真实结果

### Requirement: 构建依赖完整
The evidence validator SHALL detect changes to all effective build inputs.

#### Scenario: 构建依赖完整 TC-NEW-MT-0010
- **WHEN** 单独修改套件输入或公共依赖并重用旧构建证据
- **THEN** 旧构建不能认定为当前构建，局部影响与所有公共消费者分别列出，原锁保持不变
