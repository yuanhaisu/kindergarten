# 多主题工作交接

P0 [V3.1 候选](../architecture/multi-theme/README.md)及 P1 [首期提案](../../openspec/changes/validate-multi-theme-foundation/proposal.md)随 [#351](https://github.com/yuanhaisu/kindergarten/pull/351) 合入。P2 隔离试验基于 f0065fa2，分支 codex/multi-theme-poc，工作树 kindergarten-theme-poc。按[任务清单](../../openspec/changes/validate-multi-theme-foundation/tasks.md)区分实验与正式结果。

## P2 已测与复验

[MT 测试分册](../tests/TEST_CATALOG-MT.md)登记 11 条用例。A12 历史证据已绑定原测试目录文件哈希，新增条目单独登记，保留原目录及校验。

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

## 尚未放行

`npm run design:baseline` 中 01-home 和 11-growth 均为“锁内源码相同”。[家长端历史锁](../design-previews/2026-11-13-parent-dna-opendesign/parent-dna.lock.json)于 2026-12-22 记录 #325 / #344 负责人批准登记 accepted。registry 未见独立 approved，首页候选 parent-daily-1217。历史批准不能替代当前构建证据。DNA 回放缺 design-build-session.json。设备只读预检为 LEM-AL00，未进微信，红米 8A 未测。需补受控构建证据，固定设备、数据及构建测量相对与绝对预算。首组仍有缺口，独立探针不等于已完成端侧接入、真机或正式视觉验收。未开始 P3。

继续前查[上线冻结](release-readiness.md)及[分支约定](../knowledge/git-delivery.md)。上线会话维护业务与发布，演示会话维护环境、素材和数据，多主题会话负责设计、配置和渲染。每个独立任务从届时主线另建工作树。

P3 经典无损适配 → P4 自然首页及成长时间轴 → P5 双体验综合检验 → P6 [五项实验](../architecture/multi-theme/validation.md)及成本决策。通过后才评估 P7 品牌后台与发布、P8 演示接入。P9 集团与独立发行按客户需求单独立项。
