# 后续获准实施任务

P1 只交付提案。以下各组逐组留证，失败停止进入下一组。[P] 可在本组内独立开展。

## 1. 测试基准及证据

- [x] 1.1 [P] 按 docs/tests/TEST_CATALOG.md 规则在 [MT 分册](../../../docs/tests/TEST_CATALOG-MT.md)补录（A12 已固定主目录文件哈希） TC-MT-0001、TC-MT-0002、TC-MT-0003、TC-MT-0004、TC-MT-0005、TC-MT-0006、TC-MT-0007、TC-MT-0008、TC-MT-0009、TC-MT-0010、TC-MT-0011 并回填正式编号。
- [ ] 1.2 [P] 运行 npm run design:baseline 核实经典批准来源与现有依赖。固定隔离设备、构建和数据，采集双重性能预算基准。
- [x] 1.3 独立试验清单关联真实组件、配置、资源和截图。增加依赖变更、互换证据与意外回退负例。
- [x] 1.4 验证 parent 中 npm run build:mp-weixin，对照 design-evidence 逐场景核验隔离夹具样本，保留正式锁。

## 2. Token 与本地配置

- [ ] 2.1 [P] 验证样式隔离及语义映射，核对长园名、对比度和缺图样本。
- [ ] 2.2 [P] 注册静态组件和本地配置，验证授权、越界覆盖、撤销失效、兼容及默认回退。
- [ ] 2.3 复用会话版本和园所清理机制，实作快照、安全切换及在途操作保护。
- [ ] 2.4 验证 parent 中 npm run build:mp-weixin，逐条核验 brand-profile 及 experience-runtime，覆盖旧请求迟到和上传中更新。

## 3. parent 端页面

- [ ] 3.1 保留首页及成长唯一控制入口，复核经典交互及绑定、分页、点赞。
- [ ] 3.2 加入自然首页及时间轴，复用业务集合和权限。
- [ ] 3.3 验证 parent 中 npm run build:mp-weixin，用真实点击和输入逐条验证 design-kit，检查 switchTab、详情返回与缓存页，不用 MCP 导航替代。

## 4. 综合测试

- [ ] 4.1 同构建完成三对照、D/E 与压力样本。A/B/C 各固定变更前后受控构建做差分，分别留存证据，按 validation.md 记录开销。测试写入留审计并复位。
- [ ] 4.2 验证 parent 中 npm run build:mp-weixin，按最终构建重验四份规格全部场景及适用设计、真机门禁，记录未验证项，结束本任务遗留 watcher。未逐项通过不得归档。
