# 项目知识与交接

多会话并行、分支隔离、提交与推送按[Git 交付约定](docs/knowledge/git-delivery.md)执行。

一园双端与主题专项开工先核对[协作表](docs/status/workstreams.md)和[发行与主题决策](docs/architecture/decisions/001-pairs-and-themes.md)。同一入口只由一方写入，专项交付 PR，主交付按依赖集成。

开发和验收前先看[上线准备状态](docs/status/release-readiness.md)，确认冻结范围、目标版本及已有 Issue、PR。新发现按[缺陷分级](docs/knowledge/defect-management.md)登记，按[发布规则](docs/knowledge/release-management.md)决定是否进入本轮。不得以修复为由顺带扩大范围。

按当前任务选读，避免全量加载文档和历史日志。跨主题时查[知识索引](docs/knowledge/README.md)。

| 任务 | 优先读取 |
| --- | --- |
| 接续 #325 / #326 或查询双端验收进度 | [当前进度、证据及下一步](docs/status/miniapp-acceptance.md) |
| 小程序开发、登录、接口或文件异常 | [小程序调试](docs/knowledge/wechat-debugging.md)，涉及 UI 再按下节执行 |
| 工具窗口、截图、磁盘或保存配额 | [开发者工具排障](docs/knowledge/wechat-devtools.md) |
| 批量取证、视觉调用、续跑 | [用量控制](docs/knowledge/automation-cost.md) |
| 真机预检、双端联动 | [真机清单](docs/tests/miniapp-device.md)及当前授权范围 |
| 复发问题或不确定的历史结论 | [常见误判](docs/knowledge/pitfalls.md) |

复杂任务结束或中断前，按[维护流程](docs/knowledge/README.md)判断是否有可复用经验。验收状态变化时同步进度和证据来源。历史记录不授予新的外发、清理或业务操作权限。

## 前端设计与验收

四端界面迭代先读[设计基线治理](docs/design/governance.md)，运行 `npm run design:baseline`，按对象查最新批准记录、候选与证据归属。不得只因旧稿差异、构建过期或个人偏好回退优化。发现明确回归要提供复现和影响。候选不能替代批准，增量复查不能豁免正式门禁。收尾追加设计决策，保留原记录。

PR 前运行 `npm run design:pr` 看本次影响与历史差异。实现变化提示需复核，禁止批量改锁消除提示。小程序正式发布前在受控证据机器运行 `npm run design:release`，失败停止发布，保留真机验收要求。

微信小程序 DNA 复核先读[双端排障手册](docs/runbooks/wechat-dna.md)和[命令说明](scripts/dna-run/README.md)。先做离线清点和语义回放，再按缺口取证。区分模拟器、正式门禁和真机结果。外部视觉评审只发送已授权且核对过的测试图，严禁上传真实幼儿数据或凭证。

先读[设计手册第 1、2、7 节](docs/open-design-impeccable-playbook.md)，按风险选择流程。明确用户任务、现状证据和成功标准，优先复用对应端 Design DNA、共享组件和 Token。方向明确时直接改真实代码。视觉审查或打磨按需使用 Impeccable，若技能列表未加载，读取 `.claude/skills/impeccable/SKILL.md` 并使用同目录脚本。行为或契约变更走 OpenSpec。

L2/L3 变更按手册做对抗性审查，比较现状、更小改动和拟交付方案。常规打磨最多两轮。保留所有适用的强制检查，交付时说明实测结果、未验证项和剩余风险。

### OpenDesign 按需启动

在本项目中，实际使用 OpenDesign 制作原型、调用 API 或打开工作台之前，先在项目根目录运行 `npm run design:open`。成功后使用输出的本地地址。启动失败时检查报错，保留已有进程，不要强制释放端口。

Windows 沙箱可能无法访问宿主机端口和同级目录。遇到这种限制时，按权限流程在宿主机运行 `npm.cmd run design:open`。

仅讨论工具、阅读文档、使用 Impeccable 或进行普通开发时无需启动。设计流程见 [项目手册](docs/open-design-impeccable-playbook.md)。
