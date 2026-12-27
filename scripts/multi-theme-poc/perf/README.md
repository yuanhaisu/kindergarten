# 家长端真机性能复测

仅用于隔离测试。工具不发布版本、不发送图片、不修改业务源码。使用 Node 24、Python 3.11+ 和 Pillow（本轮 12.0.0）。在仓库根目录运行。测试自动化还需要 ADB、微信开发者工具和授权测试身份。

## 离线回放

```powershell
$perf = 'scripts/multi-theme-poc/perf'
python -B -O -m unittest discover -s $perf
node --test scripts/multi-theme-poc/*.test.mjs
python -B "$perf/report.py" _verify/p2-timing/b82 --batch 82
```

最后一条仅适用于保管历史 initial.json、tabs.jsonl 的机器。历史目录仅核对统计与 [华为观测快照](huawei.json) 一致，无法认证原始字节，禁止作配对输入。新目录使用同一回放命令并换成对应目录和批次。

## 新一对测试

1. 从同一基准准备原版和候选版的独立、干净工作树。分别在 shared-design-tokens 和 parent 下按锁文件 npm ci。保留已跟踪 Token 输出。核对批准来源、测试账号、园所、孩子、权限、网络、温度与缓存策略。每次取不同的 1–255 批号，跨工作树也不得复用旧码。示例用 83 和 84。

```powershell
node scripts/multi-theme-poc/perf/build.mjs 83
```

构建复制 parent 源码和共享组件到新目录。插入点缺失或重复即停。只用 test 模式，复核域名校验及测试接口。结果在 `_verify/p2-timing/b83/`，dist 为预览项目，binding.json 保存输入和输出摘要。目录中的 node_modules 是指向 parent 依赖的链接。不要沿链接清理。预览前确认有该包的上传授权。只预览该 dist，真实发布和生产构建禁止使用此副本。IDE 改写文件导致摘要不符时保留失败证据并换新批次重建。

2. 在各自工作树填写本地 `_verify/context.json`，值为核实过的匿名标识，禁止使用姓名、账号、口令或设备序列号。五项依次记录网络、合成数据和权限版本、微信基础库、缓存条件、同一设备的本地代号。另留温度、预览记录和异常审计。示意如下。

```json
{"network":"wifi-lab-A","fixture":"garden-A-child-1-parent-v1","baseLibrary":"3.x.y","cache":"warm","deviceAlias":"hw-A"}
```

3. 微信扫码，保持已登录的纯测试首页初态，等待出现双行色条。先核对 b83 属于本次构建。仅支持 LEM-AL00、1136×2690 和当前底栏坐标。核实窗口后按实际情况选择 `--window 00` 或 `--window 01`，默认沿用 01。采集期间不操作手机。以下用本机设置的 ANDROID_SERIAL 明确选机，参数为空时停止。

```powershell
python -B "$perf/capture.py" --serial $env:ANDROID_SERIAL --batch 83 --out _verify/run83 --context _verify/context.json --pss
python -B "$perf/report.py" _verify/run83 --batch 83
```

采集前后检查输入和输出。运行时仅凭双行批号、页号、序号和窗口校验，不能证明设备运行字节相同。前台检查与点击并非原子操作。截图只在内存中解码。只点首页和成长。11 轮往返，首轮单列。异常中断后保留现场，换新目录复测。可同时去掉两组的 --pss。开启时在同一计时构建切换前后各采 20 点前台宿主 PSS，核对 PID、Activity 和进程名。不得与无埋点原版内存直接比较。

4. 第二个工作树重复以上步骤，替换批号和目录。对比时指定原版采集目录的绝对路径，完整保管目录和独立摘要。工具不会自动更新基准。

```powershell
python -B "$perf/report.py" _verify/run84 --against $originalRun
```

## 判断规则

- 缺完成标记、摘要变动、同批或同包、设备或控制条件不一致、重试、缺样、错序、进程变化均拒绝配对。环境标签由执行人确认。摘要只用于发现意外错配，不能防止记录和摘要一起被替换。
- 时间单位毫秒，设备 Date.now 为墙钟。launchToAnchor 仅一次，从 App.onLaunch 到数据成功后 Vue nextTick、微信 nextTick、独立布局锚点回调。data_ms 与 render_ms 均从页面 onShow 开始，tap_ms 从底栏事件处理开始。启动间隔超出 16 位时后续 show_ms 为空。点击后的固定等待不计入页面时间。P95 按最近秩，10 点时等于最大值。
- 对后十轮各方向 render_ms 中位数和 P95 增幅超过 10%，或任一阶段宿主 PSS 中位数增幅超过 15%，退出 2 提示调查。其他数据错误非零退出。退出 0 仅说明未触发相对预警。阈值借用[候选预算](../../../docs/architecture/multi-theme/validation.md)作为工程预警，须单独审批绝对预算。
- 微信预览总大小另存，不能当作主包或编译目录大小。页面往返不等同于主题缓存切换，不能套用 200 ms 预算。真实冷启、首次可操作、完整渲染、弱网、跨园、长列表、多设备和重复会话仍须专项验证。工具不授予正式放行。

## 仅验证现场采集器

在已核实的纯测试首页，若无法固定网络、基础库、缓存或测试数据版本，使用独立观察模式。它和 --context 互斥，拒绝成对比较。两种模式在每次点击前后都核对同一窗口、Activity 标识与宿主 PID。每次执行只接受指定的 AppBrandUI00 或 AppBrandUI01，必须与唯一前台活动及 appbrand0 宿主匹配。窗口变更或读码失败即停止，保留失败目录，不自动切换窗口或重试。不要用观察模式绕过测试身份检查。

```powershell
python -B "$perf/capture.py" --serial $env:ANDROID_SERIAL --batch 83 --out _verify/observe83 --observe --pss
python -B "$perf/report.py" _verify/observe83 --batch 83
```

复核 [P2-D 预算候选与准入](../../../docs/architecture/multi-theme/performance.md)。观察结果带 observationOnly 标记。对比命令对该样本应报错。

热恢复后若已独立核实当前为测试首页和真实起始序号 N，可在 --observe 下增加 `--resume-seq N`（2 至 233）。新目录采集，保留 N 至 N+22 原始序号。首条必须为首页且没有底栏点击，后续严格交替。恢复报告不生成 launch 指标。禁止猜号、补点或把恢复当冷启。受控模式仍只允许从序号 1 开始。

## P2-E 成长页分段诊断

仅对隔离构建启用 `node scripts/multi-theme-poc/perf/build.mjs 84 --growth`。批号仅示例，禁止覆盖旧目录或复用历史批号。首页保留两行，成长页输出六行。按上文核对 binding 和预览授权。初始页示例使用以下命令。

```powershell
python -B "$perf/capture.py" --serial $env:ANDROID_SERIAL --batch 84 --out _verify/growth84 --observe
python -B "$perf/report.py" _verify/growth84 --batch 84
```

报告 growthStagesMs 的 path 按每条实际记录先求差，再对各段汇总。first 是本次首次进入成长，mean、median、p95 和 peak 只统计后十次。同一条的各段总和等于 tap_ms。比较首次额外耗时可减去后十次的均值，分位数不具有可加性。

| 区间 | 解释 |
| --- | --- |
| tabToShow | 原生底栏 JS 事件至 onShow |
| setupLogin | 同步底栏、初始化和等待 ensureLogin |
| rights | 等待 loadEntitlements(true) 及 finally。可能沿用缓存，不能由耗时判断成功 |
| prepare | 权益判断、当前幼儿和旧快照处理 |
| parallel | 发起并行调用前至较晚的 Promise 完成回调 |
| join | 较晚完成回调至 Promise.all 返回 |
| apply | 回填概览、保护点赞状态、映射列表至业务成功 |
| vue | 成功埋点至 Vue nextTick，包含后续同步收尾 |
| wx | Vue 回调至 wx.nextTick |
| anchor | 发起独立锚点布局查询至回调 |

overlapping 中 overview 与 feed 从同一并行起点分别计时，包含服务、网络、重试及端侧调度，不得相加。六行入口点来自 loadData 首屏成功路径，不覆盖分页、失败、锁定或媒体解码。回调不代表真实绘制或用户首次可交互。时间仍取 Date.now。拒绝顺序异常、跨批串行、缺失扩展和不同埋点模式配对。保留双行协议兼容，扩展模式会增加调度和视图开销。

## P2-F 同一诊断包的独立会话

仅使用已确认的纯测试环境。每次新构建用新批号，三次独立启动复用同一份未修改的预览包。开始前确认测试园所、孩子、账号、权限及数据保持不变，固定网络、缓存预置、充电状态和预览入口。手工审计未覆盖的条件。此处只测预热缓存下重新进入小程序。宿主 PID 不同不证明无缓存冷启。不要为此清数据或强停微信。

在 _verify/series-context.json 记录 network、fixture、cache、deviceAlias 四项匿名标签，不填 baseLibrary。没有后端版本时 fixture 记录本次冻结窗口代号和限制，不代填版本。实际基础库由首页色条读取。构建需单独核实微信预览上传授权。

**历史边界**　b85-r2-1 保留为第一组诊断 1/3，另两组已后置。用 `report.py` 单独回放原目录，不补填场次或重算封存。相同本地构建曾产生两个不同的微信预览总量。旧组缺少采集时独立登记的预览参考，不进入新汇总。将来换包或重新预览时，需从该次预览重新采集完整三组。

**每次预览登记一次**　以下 86 只是示例。获得独立授权后，由操作人将一次官方预览的原始 `--info-output` 存在该构建下新建的独立目录 `preview-01/info.json`。登记前核对来源、批号、编译目录与预览记录。再次预览换用新目录，即使体积、构建摘要和批号都没变。不要合入仓库或发送原始凭据、预览码和设备数据。先按协作表登记独占时间和数据版本。

~~~powershell
$perf = 'scripts/multi-theme-poc/perf'
node "$perf/build.mjs" 86 --growth --runtime
$ref = '_verify/p2-timing/b86/preview-01'
# 登记已授权完成的该次预览，脚本自身不上传、不读取二维码
python -B "$perf/preview.py" --batch 86 --preview-ref $ref
# 每次重新进入纯测试首页第 1 态后单独执行，更换输出目录，禁止循环点击
python -B "$perf/capture.py" --serial $env:ANDROID_SERIAL --batch 86 --out _verify/b86-1 --series --preview-ref $ref --window 00 --context _verify/series-context.json
python -B "$perf/report.py" _verify/b86-1 --batch 86
# 三次均完成后
python -B "$perf/series.py" --preview-ref $ref _verify/b86-1 _verify/b86-2 _verify/b86-3
~~~

登记工具要求 `size.total` 为正整数，且与 `size.packages` 中唯一的 `TOTAL` 明细精确匹配。每个目录仅生成一次 `reference.json`，记录随机场次 ID、登记时间、构建绑定摘要、预览总字节及原始信息摘要。与 `info.json` 一同独立保管。参考目录与任一会话目录不得重合或相互嵌套，检查以解析后的实际路径为准。

采集前后检查参考，每个成功会话的 `complete.json` 记录该绑定和实际选择的窗口。采集器写入设备报告、首帧、切换计时、可选的两组 PSS 及各项元数据时，在内存中按实际写入的字节（含换行）分别计算摘要。复核构建、窗口与参考后，再逐个比对磁盘文件。缺失、被同结构样本覆盖或仅改换行都会中止采集，不生成 `seal.txt`。保留失败目录，另建目录重测。

汇总强制核对独立参考及各会话原始封存。场次参考须早于采集。未登记、相同体积但场次不同、改动参考或事后登记均不得汇总。执行人仍须确认实际扫描同一预览，工具不能从设备证明预览字节，也不能防止外部参考和记录一起被篡改。

首页四行，成长七行。每次读取核对当前页结构，首页还核对基础库三段版本。对结构的 32 位校验只能发现部分差异，无法识别所有同构变化或替代后台版本。每次 11 轮往返，开始和结束采集电量百分比、温度（0.1°C）和充电状态。温度和电量仅供复核，充电状态只核对两端采样点。会话时间为主机采集窗口，不是小程序启动时刻。可选 --pss 需三次一致。

汇总至少三次，拒绝重复 PID、时间重叠、相同整组切换计时、重试、条件变化或旧观察记录。逐会话单列首轮，池化其余每方向至少 30 个原始点。权益和并发段占比按总时长计算。仅供诊断，禁止拿这种记录做 --against 对照。若无法确认后台版本，保留限制，不能关闭 1.2。
