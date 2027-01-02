# 多主题工作交接

跨专项先查[决策 001](../architecture/decisions/001-pairs-and-themes.md)及[协作表](workstreams.md)。共享包实验仅验证家长端展示，生产采用每园独立双端。b85 首组已独立回放，保留为历史诊断 1/3。其余真机后置，1.2 尚未达到，P3 未开始。

## 2026-12-28 · 第 2 组拆分提请确认

- **待主交付决定**。是否采纳[2A 可选隔离展示和 2B 原顺序接入准备](../../openspec/changes/validate-multi-theme-foundation/design.md#阶段准入)？请在本 PR 或双方可见的交接记录注明采纳、暂缓或拒绝及适用修订。本次未申请开工。采纳也不自动授权实施、占用 IDE 或接入页面。未确认时按原顺序执行。
- **交接范围**。分支 `codex/theme-phase-split`，起点 main `035bd32b`，最新提交以 PR 头为准。沿用 #358、#359 与 [DMP 1](../../backend/api/dedicated-miniapps.md) 的边界。#360、#362、#363 提供[历史证据和差距](../architecture/multi-theme/offline-report.md)，不授予准入。此次仅改 [OpenSpec 计划及证据规格](../../openspec/changes/validate-multi-theme-foundation/tasks.md)、[MT 分册](../tests/TEST_CATALOG-MT.md)和本页。原勾选不变，2.0 和 TC-MT-0020–0023 待核。
- **后续条件**。若启用 2A，主交付先核对两页输入与成本口径，单独登记实施范围，提供加入实验前后的受控实编对照。出现发行混入或公共影响立即停下交接。2B 仍等 1.2 和适配、身份与共享变更前置，用受控 parent 工程验证实际实现，页面接入仍归第 3 组。首发默认套件及本园品牌按 C/D 独立推进。本批不改运行代码，不占用构建、真机、微信开发者工具、预览、staging 或部署资源。

## 2026-12-27 · B 专项交还与集成请求

- 基于 #358、#359 的 main `2b11a002`，[DMP 1](../../backend/api/dedicated-miniapps.md) 为专属接口约定。主交付统一合并。实验不能替代 DMP 25 项、正式视觉与真机门禁。
- [#360](https://github.com/yuanhaisu/kindergarten/pull/360) · codex/theme-series-provenance · 源码 f28ccf16，同步主线 d161e8b3。仅限 scripts/multi-theme-poc/perf。新采集逐次预览独立登记。[b85 原组](../architecture/multi-theme/performance.md)保留，不补签、不拼接。旧组通过独立回放，真实新预览与连续三组尚未测。
- [#362](https://github.com/yuanhaisu/kindergarten/pull/362) · codex/theme-budget-diagnostics · 413c78cb。仅限 scripts/multi-theme-poc/budget 三个文件。六项合成算例及错配测试。未确认真实绝对目标。与 #360 可独立集成。
- codex/theme-offline-foundation · 最新提交按本分支 PR 的 head 核对。写入 scripts/multi-theme-poc/offline 及相邻离线测试、docs/architecture/multi-theme 试验记录、本页和 MT 分册。夹具 v1、证据 v2。见[设计、接口、风险及验收次序](../architecture/multi-theme/offline-report.md)和[复现方法](../../scripts/multi-theme-poc/offline/README.md)。仅实验，未接入四端。依赖两个工具 PR 的结果说明，运行不依赖其代码。
- **资源明确交还**。本次不占用华为、微信开发者工具实例、预览、staging 数据或部署窗口。未切包、联网操作业务、修改数据、恢复手机或干预其他会话。旧预览可比性不再作为保留资源的理由。请主交付在[协作表](workstreams.md)登记交还，重用前核实其他会话及实际现场。
- **待主交付协调**。讨论 2A 隔离编译与 2B 真实接入的依赖拆分，保持现有顺序直到另有批准。同步确认性能口径及独立构建证据。当前无共享组件、全局 Token、构建脚本、页面入口、登录、权限、发行、锁或 A12 变更。

P0 [V3.1 候选](../architecture/multi-theme/README.md)及 P1 [首期提案](../../openspec/changes/validate-multi-theme-foundation/proposal.md)随 [#351](https://github.com/yuanhaisu/kindergarten/pull/351) 合入。P2 隔离试验基于 f0065fa2，分支 codex/multi-theme-poc，工作树 kindergarten-theme-poc。按[任务清单](../../openspec/changes/validate-multi-theme-foundation/tasks.md)区分实验与正式结果。

## P2 已测与复验

[MT 测试分册](../tests/TEST_CATALOG-MT.md)首批登记 11 条，后续用例在同一分册追加。A12 历史证据已绑定原测试目录文件哈希，保留原目录及校验。

- 家长端在 parent 运行 `npm run build:mp-weixin` 成功。对照产物 299 个文件，共 1,910,341 字节，不能换算为微信包体或设备性能。
- 仓库根目录使用 Node 24 运行 `node --test scripts/multi-theme-poc/*.test.mjs`。TC-MT-0009/0010 用现有四枚图标 PNG 代替截图，独立固定期望摘要，覆盖换图后重算摘要、错组件或状态、异常回退、缺失或重复记录。变更、增删、重命名及公共影响分析只覆盖声明的样本输入（图标及 tokens.json），没有接管正式构建指纹。
- TC-MT-0003 至 0008 用内存 uni 存储及受控配置复用家长端会话、幼儿选择、颜色归一与清理函数。验证非法输入、素材撤销、白字对比度降级、在途暂缓、旧响应丢弃、过期及兼容回退。同园每次换孩必须通知 studentChanged 才能识别 A→B→A。offlineCandidate 仅供下次会话评估，渲染只读当前快照。脚本不写业务数据，不能证明页面排版、真实上传、服务端权限或跨页切换。
- 组件实验在 parent 的 uni 工具链下设置独立的 `UNI_INPUT_DIR` 和 `UNI_OUTPUT_DIR`，执行 `uni build -p mp-weixin`，用已授权测试 AppID 打开独立项目。复建单页样本，页根动态 style 绑定 `--brand`，scoped 子组件 `.tile` 取 `color:var(--brand,#000000)`，外部同名元素设蓝色，按钮 tap 切换变量。用 miniprogram-automator 0.13.0 先取 `page.$('[u-i]')` 再取子节点 `$('.tile')`，两次真实 tap 前后读取 color。微信开发者工具模拟器实测 Classic rgb(249,115,22) → Forest rgb(57,125,84) → 原色，外部始终 rgb(0,0,255)。另在[双组件样本](../../scripts/multi-theme-poc/probe)连续 tap 20 次，两态颜色正确、外部始终蓝色。从自动化查询按钮到读回文字及颜色，中位 78.5 ms、P95 103 ms、峰值 104 ms。仅为模拟器自动化往返，不能计入性能预算。

## 复建独立探针

1. 复制 `scripts/multi-theme-poc/probe/` 内容到忽略目录 `_verify/probe2/src`，仅在本地放入已授权测试项目的 uni-app manifest.json。将 parent/src/static/icons/dna 下 muted/icon-home.png 与 pine/icon-home.png 分别复制为该样本 static/classic.png 和 static/forest.png。
2. 使用上方 uni 命令，输入该 src、输出 `_verify/probe2/dist`，使用绝对路径。微信开发者工具仅打开这个编译输出，启用本机自动化端口 9718，确保初态 Classic。把 miniprogram-automator 0.13.0 安装在 `_verify/dna-tools`。
3. 从根目录执行 `node scripts/multi-theme-poc/capture.mjs _verify/probe2/dist _verify/probe2-capture`，输出目录必须全新。按组件路径、文字、资源与颜色检查切换前后，绑定 PNG 原始摘要并测试互换后重新计算摘要的反例。产物只存在本机，不随代码提交。
4. 本轮独立样本实测 ClassicHome → ForestHome → ClassicHome，两个组件、颜色、资源及三张截图与本地清单匹配（381×823，仅用于隔离实验，不满足 390×844 正式标准），交换图像并重算摘要仍被拒绝。任务 1.3 只覆盖该样本，4.2 正式业务页面尚未验证。
5. 独立样本只有 pages/probe/index，不是真实 01-home。页号、状态、版本和修订为合成输入。构建摘要只验证指定本地产物稳定，无法独立证明运行端与编译目录字节一致。独立参考记录须由采集方保管，不能防范记录和清单一起被替换。

## P2-B 工程实验（基于 #352 合入点 046c62fa）

本轮仅改 [本地试验](../../scripts/multi-theme-poc)，不将实验分支接入应用。停用时关闭独立样本，丢弃本地试验产物即可。不得上传、预览分发或运行对照构建。以下结果不完成任务 1.2，不进入第 2 组。未改设计锁、业务入口和正式门禁。

### B1 编译目录差分

在干净工作树用 Node 24.22.0、parent 锁文件安装依赖，保留已提交的 Token 产物。从仓库根目录执行 `node scripts/multi-theme-poc/benchmark.mjs`。每次在新建的 `_verify/size-*/` 内使用同一份源码副本和同一 parent 依赖目录，按 shared-ui 的分发规则补齐组件。只编译 production 模式 mp-weixin，不执行上传和后处理。结果写入 report.json，记录版本、锁、输入、路由、分包、各文件大小与摘要。原始差异完整保留，归一化只处理 WXSS 中约定格式的生成日期注释。不同源码目录可能产生不同 scoped 标识，跨批次不能直接比较摘要。

| 同一批次 | 文件字节数 | 较上组变化 |
| --- | ---: | --- |
| A1/A2 原版两次 | 1,910,341 | 文件集及原始摘要一致 |
| B 加静态注册表、读取选择和默认解析 | 1,910,737 | JS +396 |
| C 再在副本首页注册两个 probe 组件和两份图标 | 1,914,456 | JS +645，JSON +184，WXML +500，WXSS +102，静态资源 +2,288 |

本批次无分包，页面入口一致。B 未包含配置校验、网络、会话及缓存。C 图标为已有资源另存两份，不能据此估算完整主题。对照只测编译成本，与验证计划的三组产品体验对照分开。微信压缩包大小、余量、运行耗时与内存尚无结论。

### B2 状态模型

运行 `node --test scripts/multi-theme-poc/*.test.mjs`。TC-MT-0004/0006/0007/0008 追加三请求六种完成顺序、旧请求迟到、跨园回切、权限与资源失效、多个操作重叠及重复释放。默认及额外种子 314159、0、42、3746812291 各 1,000 步通过。失败输出种子、步号及末 30 次事件。PowerShell 设置 `$env:KIT_SEED='42'` 后重跑 runtime.test.mjs 可复现。随机序列覆盖发起、返回、挂起、释放、切园及激活，真实上传与换孩通知接线仍待验。

### B3/B4 重建与取证

1. 在全新 `_verify/lab3/src` 仅放本机授权测试用 manifest.json。设置独立项目名、启用 urlCheck。按上文安装本地 automator。每次重新编译都换新目录并重新 prepare。
2. 根目录运行 `node scripts/multi-theme-poc/lab-build.mjs prepare _verify/lab3`。使用 parent 的 uni 编译器和绝对路径，输入该 src、输出同级 dist，例如在 PowerShell 子进程执行以下命令，结束后退出该子进程，避免环境变量影响后续构建。

```powershell
$env:UNI_INPUT_DIR = (Resolve-Path _verify/lab3/src).Path
$env:UNI_OUTPUT_DIR = Join-Path $PWD '_verify/lab3/dist'
Push-Location parent
try { & ./node_modules/.bin/uni.cmd build -p mp-weixin } finally { Pop-Location }
```

3. 成功后运行 `node scripts/multi-theme-poc/lab-build.mjs seal _verify/lab3`，只在开发者工具用 auto 打开该 dist，端口 9718。初态运行 `node scripts/multi-theme-poc/lab-capture.mjs _verify/lab3 capture1`。超时仅限次重试截图，异常中断后重回初态，换新输出目录。完成后仅关闭该样本。

本机 capture1 产物摘要前缀 eb6041ac993f。真实 tap 从 ClassicHome 切到 ForestHome，在第二个 Tab 切回后返回。校验父页变量、嵌套变量、scoped 同名样式、DnaCard 插槽、子组件计数重置、遮罩颜色及关闭、缓存页访问次数和列表 80→120→80 行（抽首、中、尾，未测滚动流畅度）。故意缺少一张图，实测 @error 切换至 forest.png 且 @load 成功。清单 fallback 表示套件回退，图片回退另计入 profile。三态原图均为 381×823，仅作试验，未达到正式 390×844 要求。首次用标签查询组件失败，改为查询全部 [u-i] 并核对组件路径。早期截图超时未纳入结果。

采集前后复核输入和产物，排除 IDE 会改写的两个 project 配置。核对运行标记、路由、组件、颜色、资源及截图。离线拒绝过期标记和增删改名，现场拒绝两张图互换并重算摘要。需独立保管 reference.json。随机标记只识别不同准备批次，无法证明同一输入二次编译的运行字节，也不能防止参考和清单共同被换。实验仍使用合成页号、修订和版本，不构成真实页面、真机或正式 DNA 验收。

## P2-C 华为单会话与复测工具

[复测说明](../../scripts/multi-theme-poc/perf/README.md) · [匿名数值快照](../../scripts/multi-theme-poc/perf/huawei.json) · TC-MT-0012/0013

家长端 4be2d99b 与主线 f76060be 对应应用输入一致。华为 LEM-AL00，Android 12、微信 8.0.81。分开保管两类观测，均未覆盖正式业务验收。

- 原版测试预览 1,781,445 字节。切换前后微信宿主 PSS 中位数 595.94 和 663.03 MiB，成长页 664.20 MiB，短滚动返回静置 643.83 MiB。每组 20 点。同会话变化无法归因于主题。
- b81 启动时钟未传到页面，没有有效耗时。b82 用共享模块传递，预览 1,819,594 字节。首次从 JS 启动埋点至首页布局锚点 440 ms，后十轮底栏事件到布局锚点中位数首页 105.5、成长 150 ms。23 条顺序完整，页面切换无读码重试。不能由此推断真实冷启动或可操作时间。
- 新工具在独立工作树本地编译了 b83，复算历史两类观测，离线校验异常与比较规则。b83 未上传，工程化采集器尚未重新上机。保留旧工作树下本机证据，禁止提交原图、个人数据、二维码或原始记录。
- 下一次同机对照须重采受控原版与候选。历史批次没有成对环境记录，不能作配对分母。绝对门槛、其他设备、长列表、弱网及真实主题增量仍待验证。任务 1.2 保持未完成。

## P2-D 预算与现场复验

[预算候选与 P3 准入](../architecture/multi-theme/performance.md)区分了华为历史调查线与待确认的正式目标。新增仅观察模式，设备前台与宿主 PID 逐次复核。模拟设备完成 b83 双行计时、切换、两组 PSS、摘要回放与拒绝配对反例。b83 已获授权生成预览，预览总计 1,784,614 字节。现场返回多条 Activity，旧检查在点按前停止。已改为核对唯一前台记录、活动标识和宿主 PID。另一次因前台不符中止。第三次因热恢复首页序号为 2 而拒绝按启动处理。前三次均无有效样本。第四次用明确的恢复序号完成 [b83 观察复验](../architecture/multi-theme/performance.md)，保留两个方向超调查线的发现。仅观察，不能计入受控配对或关闭 1.2。继续前核对预览授权、测试身份与受控环境，按[复测说明](../../scripts/multi-theme-poc/perf/README.md)执行。

## P2-E 原版成长分段

[华为 b84 分段诊断](../architecture/multi-theme/performance.md)完成 11 轮往返。首次成长 283 ms，未复现 b83 的 954 ms。热态权益与并发请求占点击总耗时 70.4%。首页与成长仍超调查线。下一步做受控原版复测，观察数据不作为配对基线，1.2 保持开放。

## P2-F 受控复测准备

[多会话诊断](../architecture/multi-theme/performance.md)已完成 b85 本地构建、模拟器编码检查和华为只读预检。三会话汇总需同包、独立宿主及一致的运行条件，旧观察记录不补录。后台数据版本未确认，1.2 仍开放。

## 尚未放行

`npm run design:baseline` 历史核对中 01-home 和 11-growth 均为“锁内源码相同”。[家长端历史锁](../design-previews/2026-11-13-parent-dna-opendesign/parent-dna.lock.json)于 2026-12-22 记录 #325 / #344 负责人批准登记 accepted。registry 未见独立 approved，首页候选 parent-daily-1217。历史批准不能替代当前构建证据。新工作树最初缺构建会话。已在同基准的[独立验证树重新生成双端测试构建并登记指纹](../architecture/multi-theme/offline-report.md#复建及正式证据差距)，当前回放停在 01-home 的 stale。新构建需新证据。红米 8A 尚无本试点性能样本。设备、数据与构建需固定后测量相对与绝对预算。首组仍有缺口，端侧接入、真机及正式视觉验收均未完成。未开始 P3。

继续前查[上线冻结](release-readiness.md)及[分支约定](../knowledge/git-delivery.md)。上线会话维护业务与发布，演示会话维护环境、素材和数据，多主题会话负责设计、配置和渲染。每个独立任务从届时主线另建工作树。

P3 经典无损适配 → P4 自然首页及成长时间轴 → P5 双体验综合检验 → P6 [五项实验](../architecture/multi-theme/validation.md)及成本决策。通过后才评估 P7 高级品牌后台与套件发布、P8 演示接入。P9 保留集团能力，独立发行与首发基础品牌由双端专项负责。
