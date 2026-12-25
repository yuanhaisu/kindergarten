## Purpose

限制园所品牌配置的可用资源和覆盖范围，即便输入缺失、颜色不合适或图片授权发生变化，家长仍可安全识别园所并访问获准业务。

## ADDED Requirements

### Requirement: 受控覆盖
The parent client SHALL apply only registered and authorized brand overrides.

#### Scenario: 受控覆盖 TC-NEW-MT-0003
- **WHEN** 提交合法标志和颜色并夹带脚本或未知展示组件
- **THEN** 拒绝非法配置，不执行脚本，移除非法项后只应用授权覆盖

### Requirement: 受限素材
The parent client SHALL exclude private or revoked assets from public brand surfaces.

#### Scenario: 受限素材 TC-NEW-MT-0004
- **WHEN** 公开封面引用跨园资产、受限幼儿照片或已经撤销的图片
- **THEN** 拒绝引用，收到撤销后立即清除当前展示与对应缓存，再次应用同一本地引用仍被拒绝

### Requirement: 输入降级
The parent client SHALL keep essential actions readable and usable with incomplete assets.

#### Scenario: 输入降级 TC-NEW-MT-0005
- **WHEN** 超长园名、极浅主色和缺失封面同时出现
- **THEN** 标题不得遮挡关键操作，文字可读，使用合法默认色及占位展示
