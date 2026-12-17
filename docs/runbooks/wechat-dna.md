# 微信小程序双端 DNA 复核与排障

适用 #325 家长端、#326 老师端。下列命令在仓库根目录执行，Windows 使用 PowerShell 7。验收范围和状态以两端 lock 与状态矩阵为准。详细命令见[复核脚本](../../scripts/dna-run/README.md)。

## 从上次结果继续

下方清点命令会先执行[四端基线分析](../design/governance.md)。`_verify/dna-run/baselines.json` 说明相对哪个版本发生了什么变化。`plan.json` 说明当前构建的证据缺口。先区分这两项，再决定是否需要改界面。

1. 先查 `npm run design:review:plan`。按端、页面、状态找缺口。recorded 只说明当前构建和已登记文件匹配。缺本地证据时先确认 DESIGN_EVIDENCE_ROOT，默认在 node_modules/.cache/design-evidence，重装依赖前备份。
2. 执行 `node scripts/dna-run/replay.mjs`。逐项校验锁中清单哈希、当前构建与时间、截图和快照哈希、参考图关联及现行语义规则，统计写入 `_verify/dna-run/replay.json`。只回放 v1 页面及独立状态，不涵盖 guard、老师端功能基线、视觉模型或真机。
3. 有改动时先按端合并修复和跑相关测试。构建目录被占用出现 EPERM 时先正常关闭对应项目。按 README 执行 test-build 与 stamp，等全部指纹登记完成再连接。新构建需要新证据。不要为重读已有证据重建。
4. 每次打开后先预检，再采一个状态，核实尺寸、就绪标志、登录和交互，最后扩大批次。用相同批次名和 `--resume` 恢复中断。账号、测试数据、提示词或状态变化时重新核对。
5. 家长端单项文件以目标 ID 命名，冒号替换成短横线。运行 `node scripts/dna-run/replay.mjs <单项目录>` 试合并，追加新文件名如 `review-01.json` 才生成本地 `_verify/dna-run/bundles/` 下的候选清单。不会覆盖已有文件。31-profile 保持独立。合并仅检查同构建、状态、语义、文件和 checkpoint 等，不更新锁或登记 accepted。
6. 正式登记仍走原同步工具及两端 final 检查。对照 `node scripts/design-final-gate.mjs evidence` 和原始日志。分开记录功能基线、视觉验收、真机结果和外部依赖。

## 窗口与截图

先查[工具窗口、原图与配额](../knowledge/wechat-devtools.md)。登录、域名、下载与政策页问题查[小程序调试](../knowledge/wechat-debugging.md)。

## 控制用量

批量采集与外部评审前先读[用量控制](../knowledge/automation-cost.md)。默认离线预估。恢复任务先核对[进度与构建](../status/miniapp-acceptance.md)。

## UI 与场景回归

- 用微信计算样式检查字号、背景、阴影和四角半径。390 宽下按 rpx 换算的静态提示仅用于定位。原生 disabled 外观、加载反馈和重复点击保护分开检查。
- 对日期、星期和间距的视觉疑点，保留原图并用实际边界复核。相册遮罩要检查底层透出、错误时隐藏操作、刷新中隐藏旧图、恢复后可关闭。
- [家长端场景函数](../../scripts/dna-run/parent-scenes.mjs)供隔离的模拟器测试调用。03 预置模拟绑定 40900 后调用 checkBound，检查重新填写后计数归零。16 用合成相册和本地图片，传入当前 WXML 的 dna-button 作用域选择器，respond 分别返回空照片、延迟约 13.5 秒的有效照片及正常照片。capture 接收选择器数组。调用方在 finally 恢复请求 mock、缓存和页面。禁止真实提交。
- 老师端任务恢复用 task-recovery.mjs。家长端授权 07a 分别验证提交中的禁用、重复点击与完成反馈。模拟故障和真实读写联动单独记录。

参见[本轮复盘](../retrospectives/2026-12-16-dna-325-326.md)及[真机清单](../tests/miniapp-device.md)。
