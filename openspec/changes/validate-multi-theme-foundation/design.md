# 家长端隔离验证设计

## Context

首页已有 loadSeq，成长页有分页保护和点赞去重。请求层已有会话版本，当前孩子按本地选择。现有证据目标按类型和 ID 去重，源码指纹覆盖端侧 src、共享 UI 和生成样式。P1 仅规划，以下为后续验证。

## Goals / Non-Goals

同一构建、测试账号和数据下证明展示差异、操作等价和错误可检测。仅用本地受控样本，不迁移数据、不执行正式发布。试点只验证本地拒绝撤销资源，正式重发须由 P7 服务端拦截。

## Decisions

复制页面会复制权限和生命周期，纯换色无法检验结构差异。保留控制入口，由业务能力决定必显集合及操作，展示层只管排列和局部交互。复用既有会话版本和幼儿选择，避免重复身份状态。独立试验清单避免同名目标冲突，运行证据绑定实际组件、配置及资产摘要，不能靠目录名称推断套件。

```text
session -> scope -> validated local profile -> pending
                    |                          |
                    v                          v
               safe default             safe boundary
                    |                          |
                    +------> active snapshot <-+
                              |
scope revoked ----------------+--> clear private views
```

## 跨端触点清单

| 触点 | 后续试点安排 |
| --- | --- |
| Go domain / repository / service / handler | 各层均不改，使用隔离测试库或本地模拟响应，点赞请求逐次记录，每轮独立复位，禁止写共享环境，无新增表字段 |
| Casbin policy / router.go | 均不改，无新接口或权限 |
| backend/api/ 契约 | 不改，无响应字段变化 |
| parent/src/pages/index/index.vue | 会改，抽离首页展示，保留绑定、切换和请求保护 |
| parent/src/pages/growth/index.vue | 会改，信息流及时间轴共用刷新、分页、预览和点赞 |
| teacher / admin 页面 | 不改，仅 parent 试点 |
| design token | 会改，试验语义映射复用现有值，禁止硬编码及全量改锁 |
| 套件注册、解析与测试取证 | 会改，增加本地快照和隔离证据检查，覆盖真实构建依赖 |

家长端四个 tab 为 index、growth、pickup、profile，切入使用 uni.switchTab，普通详情使用 uni.navigateTo。老师端无 tabBar，不增加 switchTab。保留 onShow 刷新并验证返回页。

## Risks / Trade-offs

- 旧数据迟到 → 按会话、园所、幼儿和请求代次丢弃过期结果。
- 包体或取证成本增长 → 固定基准测量，超过核准预算暂停扩展。
- 回退伪装正常成功 → 区分声明、解析及实际展示，异常回退独立核验。

## Migration Plan

试验失败停止扩围，恢复兼容且授权有效的经典配置并复验。若构建本身不可用，回到原受控测试构建。保留失败证据，不改正式锁。
