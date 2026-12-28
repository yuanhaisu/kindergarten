## Purpose

让评审人员能够区分相同构建下的不同套件和同名页面，复核实际生效的展示与资产，发现错误回退、证据混用以及新增构建依赖遗漏。

## ADDED Requirements

### Requirement: 实际体验绑定
The evidence validator SHALL verify actual presentations and assets separately for each kit.

#### Scenario: 实际体验绑定 TC-MT-0009
- **WHEN** 同一构建为两套同名页面采集证据并尝试互换截图或伪装意外回退
- **THEN** 原始匹配记录独立可验，错配或意外回退失败，预期回退须核对真实结果

### Requirement: 构建依赖完整
The evidence validator SHALL detect changes to all effective build inputs.

#### Scenario: 构建依赖完整 TC-MT-0010
- **WHEN** 单独修改套件输入或公共依赖并重用旧构建证据
- **THEN** 旧构建不能认定为当前构建，局部影响与所有公共消费者分别列出，原锁保持不变

### Requirement: 隔离证据适用范围
The pilot reviewer SHALL accept isolated presentation evidence only for the authorized experiment and SHALL reject its use as integration or release evidence.

#### Scenario: 原路径与例外准入 TC-MT-0020
- **WHEN** 性能基线仍待验，且提前实验所需的修订合入、主交付拆分确认、本批实施授权、既有任务依据或两页输入有任一缺失
- **THEN** 不得开启 2A，单凭合并、CI 或历史探针通过均无效。2B 仍等原路径条件齐备，届时无需补做 2A

#### Scenario: 有效实验只证明隔离展示 TC-MT-0021
- **WHEN** 本版与本批均已明确获准，隔离证明完整，实际运行批次与封存构建一致，两页实际展示、必显项、操作意图和独立期望一致
- **THEN** 只接受对应样本的展示结论。不得据此完成 1.2、2B、业务交互、正式设计、专属应用或真机验收

#### Scenario: 发行依赖混入或隔离无法证明 TC-MT-0022
- **WHEN** 关闭展示开关后发行包仍可引入实验素材、公共依赖被改写，或缺少仅差实验输入的两份实际构建对照
- **THEN** 不接受隔离结论。缺对照时实验待证。实际混入、公共写入或默认体验回归须立即停止并交主交付复核，影响消除并复验前不得放行受影响交付

#### Scenario: 证据失效及撤回 TC-MT-0023
- **WHEN** 相同输入重编后误用旧窗口或旧运行标记，输入、操作范围或组件变化后沿用旧记录，或拆分确认、实施授权任一撤回后继续提交实验结论
- **THEN** 拒绝沿用，保留原始证据和失败原因。恢复有效条件并重验前不得采信，已排除公共影响的实验可独立退出
