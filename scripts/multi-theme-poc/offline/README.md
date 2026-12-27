# 家长端离线标本及证据复现

[设计交接卡](../../../docs/architecture/multi-theme/offline-brief.md) · [范围、测量及缺口](../../../docs/architecture/multi-theme/offline-report.md) · [主交付接口](../../../backend/api/dedicated-miniapps.md)

仅供 P2 第 1 组检查夹具。没有业务请求、登录、真实 AppID 或小程序入口。只用仓库中的虚构人物、手绘矢量图、两个公开测试 PNG 和八个已有入口图标。不得放入园所原图、业务响应、访问令牌或线上地址。

## 复现

在全新的独立工作树根目录用 Node 24 和锁定依赖。根依赖中的 pngjs 用于完整解码，parent 和 shared-design-tokens 依赖用于既有工程检查。截图使用项目 [CDP 驱动](../../../docs/design-previews/2026-11-13-parent-dna-opendesign/_shared/lib/cdp.mjs) 支持的本机 Chrome。先执行以下命令。

~~~powershell
npm.cmd ci --ignore-scripts --no-audit --no-fund
npm.cmd ci --prefix shared-design-tokens
npm.cmd ci --prefix parent
npm.cmd run design:baseline
node --test scripts/multi-theme-poc/*.test.mjs scripts/dna-run/knowledge.test.mjs
$lab = 'scripts/multi-theme-poc/offline'
New-Item -ItemType Directory -Force _verify | Out-Null
node "$lab/impact.mjs" > _verify/impact-before.json
node "$lab/impact.mjs" --against _verify/impact-before.json
node "$lab/export.mjs" browse
~~~

以上重定向使用 PowerShell 7 的 UTF-8 输出。旧版请显式保存为 UTF-8 无 BOM。快照取新名字，前后比较时不要覆盖旧文件。第一份报告包含 parent 顶层路由的静态引用、依赖反查、两页样式和 Token 定义。第二份列出变更文件的新旧消费者并集、直接关联页面、Token 与构建工具差异。只用静态规则，动态资源、原生样式和间接注入必须复核。即使直接影响为空，输入变了也要重建。此快照不替代正式构建指纹。

用浏览器打开 `_verify/themes-browse/site/index.html`。选择页面、样本，或勾选遮住品牌。选标题可以单独打开。成长筛选和图片预览在本页生效，其他点击只显示意图。切换样本会重建框架。导出和截图都要求全新目录名，不覆盖已有证据。运行测试时不需要启动微信开发者工具、服务器或 OpenDesign。

~~~powershell
node "$lab/capture.mjs" probe --smoke
node "$lab/capture.mjs" first
# 把本次标准输出末尾 reference 的 64 位摘要单独保管
node "$lab/capture.mjs" second
# 另存第二次 reference，将两条独立记录作为下面的参数
$first = Read-Host '第一份独立摘要'
$second = Read-Host '第二份独立摘要'
node "$lab/regression.mjs" first $first
node "$lab/regression.mjs" first $first second $second
~~~

- smoke 只检查十帧，不能作为完整证据。每次全量在 `_verify/themes-名称` 生成独立站点、shots 与 manifest.json。失败查日志及可能生成的 failed.json，修好后另取新名。不得补图、改清单或从待核文件重新计算期望摘要。
- 每轮新浏览器配置，阻断页面外部请求。按 390×844、320×700、430×932 CSS 像素原尺寸截图，比例 1。核对 PNG 尺寸和解码、目标数量、工具与素材指纹、页面组件、身份与正文、动作与角标、记录归属、静态文字对比度与按钮位置。390 宽检查所有状态的预定点击，另外两档检查 BP-01、BP-12 和组合压力项。可点击性使用本机浏览器鼠标事件，不代表微信触控。
- 只比较已独立固定的两次完整采集。回放当前轮须匹配当前代码与输入。旧轮仅作历史参考。比较环境、内容与点击轨迹，原图摘要不同时解码逐像素比较 RGBA。不同输入、不同渲染环境、不同结果或复用同一轮会失败。不缩放、不设差异容忍值。计时仅用于排查采集环境，剔除 ready 后比较语义。更换系统、浏览器或字体要重审，平台标签不能证明字体相同。
- 独立摘要检测意外改动，不能防止清单和受信参考一起被换。合成标本也无法证明生产数据、实际授权、操作落地或真实构建渲染。只提交工具和脱敏索引，原图、清单及授权记录留本机。检查结束只清理本次临时浏览器配置，不结束用户浏览器。

## 文件职责

| 文件 | 职责 |
| --- | --- |
| brand.mjs、drawings.mjs | 从共享定义导出局部别名，筛查颜色、素材角色与比例，绘制虚构标志和园景 |
| specimens.mjs、views.mjs、specimen.css | 同一组虚构输入、动作和必显字段，经典与自然两套 HTML 展示 |
| gallery.js、intent.js | 本地对照、遮盖品牌、筛选、照片预览和意图反馈 |
| export.mjs、capture.mjs、inspect.mjs | 封闭站点生成、自检、截图和点击取样 |
| proof.mjs、regression.mjs | 单轮完整性、内容与点击判据，跨轮逐像素复核 |
| impact.mjs、contexts.mjs | 源码影响范围与上下文序列的独立检查。后者只在测试中接收虚构参考和观测 |
