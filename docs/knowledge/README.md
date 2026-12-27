# 项目知识索引

从[项目入口](../../AGENTS.md)进入。只读与任务相关的一行。当前覆盖微信小程序双端及项目协作，按实际积累扩展。

| 要解决的问题 | 先读 | 需要时再查 |
| --- | --- | --- |
| 一园双端与主题并行交付 | [协作表](../status/workstreams.md) | [决策 001](../architecture/decisions/001-pairs-and-themes.md) |
| 多主题与园所品牌 | [阶段与交接](../status/multi-theme.md) | [候选架构](../architecture/multi-theme/README.md) |
| 多会话分支、提交和公开推送 | [Git 交付约定](git-delivery.md) | [项目入口](../../AGENTS.md) |
| 新问题分级、复现与排期 | [缺陷管理](defect-management.md) | [上线准备状态](../status/release-readiness.md) |
| 版本冻结、验收和回滚 | [发布管理](release-management.md) | [设计基线](../design/governance.md) |
| 上一轮做到哪里、还有什么没验 | [验收进度](../status/miniapp-acceptance.md) | [阶段复盘](../retrospectives/2026-12-16-dna-325-326.md) |
| 小程序接口、角色、文件、政策页 | [调试路径](wechat-debugging.md) | [常见误判](pitfalls.md) |
| 窗口、截图、磁盘、配额 | [开发者工具](wechat-devtools.md) | [脚本说明](../../scripts/dna-run/README.md) |
| 页面实现和设计复核 | [设计手册](../open-design-impeccable-playbook.md) | [DNA 取证与 UI 回归](../runbooks/wechat-dna.md) |
| 批次、续跑和视觉费用 | [用量控制](automation-cost.md) | [视觉预算脚本](../../scripts/dna-run/vision-budget.mjs) |
| 单机与双机验证 | [真机清单](../tests/miniapp-device.md) | [设备预检脚本](../../scripts/dna-run/device-preflight.ps1) |
| 业务与契约 | [领域说明](../agents/domain.md) | [OpenSpec 使用](../openspec-usage.md) |
| 协作和交接 | [任务跟踪](../agents/issue-tracker.md) · [交接脱敏](../handoffs/README.md) | [并行开发](../agents/parallel-development.md) · [工作树](../agents/worktree-lifecycle.md) |

## 维护流程

复杂任务收尾或中断时检查以下几项。没有新增事实时无需写一份重复总结。

1. **进度变化**。在对应进度页更新核验日期、范围、构建标识、结果、证据位置、阻塞与下一步。记录未执行项。过往里程碑放复盘，进度页只保留最新可核实状态。一次失败的重跑不能抹掉历史通过，也不能沿用历史通过代替本次结果。
2. **问题复现**。在对应主题补充“触发条件 → 检查依据 → 修复 → 验证方法”。推测写明待验证。只有跨主题的误判才进入[常见误判](pitfalls.md)，用链接指向解决步骤。
3. **重复操作或成本明显增加**。先查现有脚本。把可重复部分提炼为参数化命令，给出只读或离线用法，补充成功和失败测试。用量规则集中维护在[用量控制](automation-cost.md)。
4. **经验失效**。用当前代码、配置和实测结果更正原文，同步索引与引用。只在新增任务类别时调整根目录入口。项目必需步骤应能从仓库查到，不依赖本机技能、聊天记录或临时脚本。
5. **交付检查**。按[脱敏约定](../handoffs/README.md)检查，避免复制账号、凭证、私人路径、个人数据和原始响应。运行 `node --test scripts/dna-run/knowledge.test.mjs` 验证入口与链接。涉及工具变更再运行 `npm run design:review:test`。说明未验证项。

维护由执行任务的会话在收尾时完成。链接测试不会自动更新状态或验证历史结论。
