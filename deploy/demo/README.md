# 桃园幼儿园精品演示 · 本机 V1

**销售先看[试讲手册](sales.md)。** 已运行时打开[平台工作台](http://127.0.0.1:30342/platform/login)或[园长后台](http://127.0.0.1:30342/login)。仅限本机虚构数据。手机验收由一园双端交付组在独立测试环境执行，进度和限制见[验收记录](../../docs/status/taoyuan-demo.md)。

## 重新生成内部回放

销售直接打开已交付的 `小满的纸筒实验.html`，按[三分钟试讲步骤](sales.md#内部离线试讲--小满的纸筒实验)练习。仅在素材、任务文案、服务规则或回放逻辑变更后重新生成。日常使用无须启动工作台、连接微信或访问数据库。

维护人员在仓库根目录用 PowerShell 7.2 以上运行以下命令。本机须有可用的 Docker Linux 容器引擎、已缓存的 `mysql:8.0`、Go 1.25 及本项目的 Go 依赖。生成器不下载镜像或依赖。

~~~powershell
$file = & ./deploy/demo/replay.ps1
Get-FileHash -LiteralPath $file -Algorithm SHA256
~~~

默认从 `_verify/demo-portrait-v1` 读取 `media/` 和 `brand.webp` 两项。未安装演示服务时也可用 `-Assets` 指向含这两项的批准素材副本。输入中无需包含账号、配置文件或身份资料。生成器通过单独进程新建临时库，执行正式迁移、开园、预录、准备和业务验证，不读取操作者原有数据库地址，不启动消息或定时任务。核验完本次容器已移除后，才在 `_verify/portrait-replay-<随机标识>/` 生成新版本。原图、成品、运行日志均留在受控电脑。

若提示失败，先保留上一版。核对 Go 工具链缓存、Docker 引擎、镜像、素材及磁盘空间。若进程被强制终止或引擎失联，恢复后只核对本次创建时间、`taoyuan-replay-` 随机名称、`io.taoyuan.replay.owner` 标签和完整容器 ID 均能确认的对象。归属不清时不要停止容器。禁止批量清理、重置在用数据库或重装样板来修复回放。

代码回归运行 `go test -count=1 ./internal/demo -run '^TestPortraitReplay'`（在 server 目录）。浏览器复验使用本机 Chrome、Node 和可解析的 `playwright-core`（已验证 1.66.1）。如模块保存在独立工具目录，可将当次终端的 `NODE_PATH` 指向该目录的 `node_modules`。回到仓库根目录运行 `node deploy/demo/check-replay.cjs "$file"`。只检查自己刚生成的文件。确认七种宽度全部通过，人工复查坡道图、试讲提示、已读与单题统计后再交给内部销售。离线回放核实的是业务服务结果，不能证明前端登录、授权中间件、真实照片分发或微信体验。

## 核对家庭可见照片

准备含 D13 的完整 V3.1 图包和园标，使用上节的本机离线环境。运行一次独立复测。

~~~powershell
pwsh -NoProfile -File deploy/demo/replay.ps1 -CheckPhotos
~~~

图包不在默认目录时加 `-Assets` 并指定包含 `media` 和 `brand.webp` 的文件夹。脚本按演示构建启动一次性测试库，使用合成资料。它会核对 7 位监护人的成长列表、详情和相册，确认 4 张合影在未点名、漏点、点全和撤销后都隐藏，另用 D04、D13 核对单人图。明确提示复测通过和临时库回收后才算完成。直接运行不带图包的普通 Go 单测会跳过这项检查。此动作不生成回放、不改常驻库，也不验证微信登录。

**旧版更新**　结束演示保护并确认本机无人操作。旧版已启动时先用原工作树按下文执行 Stop。确认本次更新无新迁移也无管理端变化后，在同一工作树更新代码并执行 Start。桃园启动前会用当前源码重新构建演示 API。构建失败会保留原程序并停止启动。Check 仅核对当前代码与数据，不能判断正在运行的旧进程是否已经更新。跨越含数据库或管理端变更的版本时按下文的升级步骤操作。

## 操作员每天怎么用

在本工作树根目录运行，保留 `-Template portrait -V1` 两个参数。平台账号为 `demo_ops`，园长账号为 `13900001000`。端口 30342 属于 V1，30322 属于历史样板。若已运行，跳过 Start。两种密码分开复制，粘贴后清空剪贴板，禁用剪贴板同步。首次登录园长端按页面完成隐私确认和改密。手动改密后使用自己的新密码，重装保留已改口令。每台机器各自生成，不在文档中分发密码。

~~~powershell
pwsh -NoProfile -File deploy/demo/demo.ps1 Start -Template portrait -V1
pwsh -NoProfile -File deploy/demo/demo.ps1 CopyOperator -Template portrait -V1
# 到园长登录页时再执行
pwsh -NoProfile -File deploy/demo/demo.ps1 CopyPrincipal -Template portrait -V1
~~~

1. 工作台点「重新检查」，核对园名、日期、6 班、18 位教职工、120 名幼儿和 178 位家长。196 条人员预录及 120 份主家长接送授权建立在专属渠道。名单通过不表示已绑定微信。对照园名、原始园标和本机预演标记，异常时先停演。
2. 点「准备今日数据」。检查 120 户首屏覆盖、待回应数和请假家庭的**姓名与日期**。准备与重查会逐户读取，结束锁定等操作后要重新检查。照片未经教师点名时可以为零。打不开图片或未完成真机验收时，只做内部预演。
3. 讲解前点「锁定内部试演」。打开试讲图册，使用左右键翻页。园长可查任务统计、课表、食谱和请假，现场操作会保留。平台账号、后台工具和未授权资料不对外展示。
4. 点「结束内部试演」，按需恢复**一个**已消耗的待办，再点「重新检查」。结束后退出两个账号。确认无人使用再停止服务。

~~~powershell
pwsh -NoProfile -File deploy/demo/demo.ps1 Stop -Template portrait -V1
~~~

## 首次建立和升级

新建或升级前，先停止本工作树所有使用同一管理端构建的演示服务。已有实例缺少加密登录文件时应恢复同一 Windows 账号保存的原文件，不要重建口令文件。首次开园失败时禁用复制，重试成功后恢复。

需要同一 Windows 账号、PowerShell 7.2+、Docker Desktop、Go 1.25+、Node.js 22 和 npm。演示专库与缓存分别绑定回环 34342、36342，API 18342，Web 30342。首次安装可能需要拉取依赖，应用运行时只用本机服务。不要借用其他会话的构建目录、浏览器配置、端口或测试数据。

1. 按[素材说明](assets.md)核对来源与范围。将私人包中的 `media/` 放到 `_verify/demo-portrait-v1/media/`，内容为 `class.png`、`parents.png`、`R1.png`、`D02.png` 到 `D13.png`。完整包有 15 个原件，生成 13 张人物头像和 13 张活动图。少 D13 的早期包会明确提示阿禾缺单人照。
2. 仅在本机授权范围使用原始园标 `_verify/demo-portrait-v1/brand.webp`。它经指纹比对后通过园所设置服务登记，使用现有琥珀色预设，属于内部预演。未放园标时可以从空库建立无标版本。已有品牌的实例丢失或替换原件会停用。不能拿本机 WebP 代替正式发行素材。
3. 原服务运行时先在工作台解除试演锁，停止服务。保留原数据卷和本机加密文件。首次安装或升级执行下列命令，逐条检查退出状态。日常演示跳过这些命令。

~~~powershell
pwsh -NoProfile -File deploy/demo/demo.ps1 Install -Template portrait -V1
pwsh -NoProfile -File deploy/demo/demo.ps1 Test -Template portrait -V1
pwsh -NoProfile -File deploy/demo/demo.ps1 Check -Template portrait -V1
pwsh -NoProfile -File deploy/demo/demo.ps1 Inventory -Template portrait -V1
pwsh -NoProfile -File deploy/demo/demo.ps1 Book -Template portrait -V1
~~~

Install 会迁移专库、首次开园及预录、准备内容并构建本机管理端和带 demo 标签的 API。已有本提交、同一管理端构建的受控机器可以添加 `-ReuseAdminBuild`。Test 使用本机事务回滚，需停用 Web/API 并保留容器运行。不要与 Start、其他维护或数据库验证并发。全量复核可能持续数分钟。Check 返回健康信息与 Checks 列表，非空时先排查。之后执行上面的 Start。

V1 的 `Check` 和 `Start` 启动前的只读检查逐户读取主家长的成长动态。请在会前单独运行，避免与正在进行的演练争用工作区锁。命令行只核对当前数据，仍需分别确认平台和园长登录页可用。若页面超时，连接恢复后等当前操作结束，点「重新检查」，核对最近操作和当日记录。若结果仍不明确，由维护人员运行上面的 V1 `Check`，结合操作前的 `Revision` 和实际记录确认是否已写入。不要凭超时判断写入失败。

为缩短只读检查耗时，脚本仅为上述 `check` 子进程在本机固定的 `utf8mb4` 连接上启用 [MySQL 驱动](https://pkg.go.dev/github.com/go-sql-driver/mysql@v1.9.2)的 `interpolateParams` 选项。检查结束即恢复原连接配置。安装、迁移、准备、API 和工作台请求仍使用原配置。无需手工修改连接串。

Inventory 在实例目录输出 `inventory.json`，使用稳定编号表达班级、教师、家庭和事件。Book 输出 `book.html`，可在本机断网使用，按人物或空间演练。两者均手动重新生成，未随现场数据自动更新。图册只用原稿和核验过的合成图，不能用它证明家庭已收到图片。内部素材、原始参考资料、审计和凭据一律不入 Git。

## 维护边界

| 目的 | 操作及保护 |
| --- | --- |
| 日常准备 | 上海时区，近 30 天按工作日和已发布假日准备。08:20 前不预填当日出勤，16:10 至 16:29 分批到离园时点。当天稍后或次日重跑，仅凭同批未改的到园、晨检和有效接送人补离园。旧记录缺凭据、手工操作、授权改变、请假等均保留现场状态。 |
| 内容续期 | 核心图文固定在六个已结束的教学日，不把旧照片改成今天。各班当月无公开班级动态时，按真实合成出勤、已结束教学日和月份最多补一条，全年 72 条候选。月初尚无已结束教学日时可按原日期看归档。每月补两班任务。已编辑内容不覆盖。 |
| 班级与膳食 | 小、中、大班各有 10 条活动模板。只填未启用同步、没有模板及微调历史的年级。不开日历同步。本周早饭、午饭和午点按在园日准备，查看演示用菜品及轮换，未导入授权营养资料时不宣称营养达标。既有周计划未按新日历变化时请园长人工核对。 |
| 场景恢复 | 仅在解除保护后按卡片确认。请假首轮优先小满，后续在六户间轮换，避开已有日期及同一孩子七天内的申请，最远 30 天且不越过当前学年，保留审批轨迹。本版过期未改、无附件的合成申请可在明确恢复时经家长业务服务撤回。旧版、已编辑及带附件示例保留。已回应任务新增下一份待回应，保留老师的旧回应。通知与地图任务各自独立。 |
| 更新样板内容 | 只更新原文完全一致、归属仍正确的旧图注，补充已核对的阿禾单人图。先停服换包、重新安装再重查。教师改稿、已确认名单、账号绑定和授权保持原样。 |
| 审计与异常 | 维护使用登录身份、专库标记、单园校验、行锁、版本校验和两小时试演锁。工作台显示最近五次操作，成功记录在 demo_runs，归属记录在 demo_items。冲突先重查，勿连点。诊断看实例目录的 api.err、api.log、web.err，不外发原始日志。 |
| 一园双端 | 本机只校验专属预录和应用配对状态，使用合成占位应用，不支持真实微信登录。正式专属渠道、品牌、应用审核、附件权限和发行路径执行[决策 001](../../docs/architecture/decisions/001-pairs-and-themes.md)。运行时拒绝真实密钥和凭据目录，不启动定时投递。 |

## 无损重建与回切

新建命名副本前先核对容器、卷、端口和目录。若已有同名目录但缺少数据库密钥，脚本会在复制素材前停止。恢复备存的原密钥，或另选未使用的名字。不要删除旧目录或用新密钥覆盖原文件。

仅用于确需清空试演进度、验证新安装或学年切换前排练的情况。先解除锁并停用原实例。选择一个**从未用过的** 2 到 20 位小写实例名，例如 `trial01`。新实例使用相同回环端口、独立数据库卷、独立缓存、独立加密口令，仅从默认 V1 目录读取已核对的素材。已有同名实例再次 Install 会原地升级。切换时使用全新浏览器配置，避免 Cookie 混用。

~~~powershell
pwsh -NoProfile -File deploy/demo/demo.ps1 Install -Template portrait -V1 -Instance trial01 -ReuseAdminBuild
pwsh -NoProfile -File deploy/demo/demo.ps1 Check -Template portrait -V1 -Instance trial01
pwsh -NoProfile -File deploy/demo/demo.ps1 Start -Template portrait -V1 -Instance trial01
# 登录时两个 Copy 动作也要带 -Instance trial01
# 试演结束后先解锁，再回到默认 V1
pwsh -NoProfile -File deploy/demo/demo.ps1 Stop -Template portrait -V1 -Instance trial01
pwsh -NoProfile -File deploy/demo/demo.ps1 Start -Template portrait -V1
~~~

同一时间仅运行一个 V1。不要删卷、删密钥、倒灌其他园数据或强制结束占用端口的进程。跨学年要先由园长维护学年、班级与供餐对象，过期授权按正式规则续期。制作其他园请用[新园指南](new-school.md)，独立实例名不能用来切换品牌。

## 其他历史模板

以下段落保留旧模板的使用方法。下方不带 V1 参数的端口、插画及身份仅用于历史回归。

Windows PowerShell 7.2+、Docker Desktop、Go、Node 和 npm。用同一个 Windows 账号，从独立工作树根目录执行。仅限本机虚构数据。不要复制真实幼儿资料、微信凭证、正式配置、照片或数据库备份。

## 首次安装及启动

```powershell
pwsh -NoProfile -File deploy/demo/demo.ps1 Install
pwsh -NoProfile -File deploy/demo/demo.ps1 Start
pwsh -NoProfile -File deploy/demo/demo.ps1 CopyOperator
```

[平台登录](http://127.0.0.1:30319/platform/login) 使用 `demo_ops`，最后一条命令只在本机复制初始密码。粘贴后清空剪贴板。园长登录 [园所后台](http://127.0.0.1:30319/login)，账号 `13900001000`，用 `CopyPrincipal` 复制初始密码，首次登录按现有流程改密。之后使用新密码，重装不重置密码。受控演示机应禁用剪贴板同步。

安装会在当前工作树执行 npm ci 及管理端构建。先停止本工作树服务再更新，不复用正在开发的管理端构建目录。端口占用时不要结束其他会话的服务。每个模板独立 MySQL 8、Redis、密钥及容器网络。

| 模板 | 班级 / 幼儿 / 教职工 / 家长 | Web / API / MySQL / Redis |
| --- | --- | --- |
| standard | 6 / 120 / 18 / 180 | 30319 / 18319 / 34319 / 36319 |
| link | 2 / 10 / 6 / 15 | 30320 / 18320 / 34320 / 36320 |

第二套可执行 `pwsh -NoProfile -File deploy/demo/demo.ps1 Install link -ReuseAdminBuild`，其他操作在动作后加 `link`。同域端口共享浏览器 Cookie，两套请使用独立浏览器配置文件。登录令牌、业务库和缓存相互独立。

## 每次演示

1. 打开平台运营看板，核对园所、日期、人数，点击「准备今日数据」。检查提示和场景状态。已有批次不会覆盖；当天已完成的待办点击「恢复此场景」单独补充。清理历史或修改园所不属于恢复范围。
2. 确认小程序连接演示服务、真实微信身份已用授权的测试账号绑定。林晓老师 13900002000，林小满妈妈 13900003000。这里的号码仅是虚构档案，不能收验证码，不得给这些号码发送短信。工作台检查数据库关系，不验证微信身份及网络。默认脚本只提供本机 Web 环境，使用占位 AppID，不支持真实微信登录。微信专用部署由正式交付流程准备隔离应用和受控素材，本机演示接口和静态素材禁止公网映射。
3. 「开始演示」后，维护任务锁定两小时，业务操作继续。老师审批小满的请假，家长核对结果。园长审核自然角通知，家长确认后老师查看回执。家长提交寻找叶片任务，老师回应。中一班的成长记录展示本地绘制的插图。
4. 点击「结束演示」，复核现场结果。超时后点击「重新检查」。网络中断时先重新检查，服务端按版本拒绝过期操作。冲突时勿重复提交。
5. `pwsh -NoProfile -File deploy/demo/demo.ps1 Stop` 停止当前模板服务并保留数据卷。下次只需 Start。

## 维护和边界

- `Check` 只读，`Test` 针对专用库模拟跨园、跨日、恢复、冲突和回滚，在空闲时执行。测试外层事务回滚，MySQL 自增序号可能有空隙。安装时使用专库标记校验、迁移、平台开园、seedbase 和首次准备。更新先备份 Docker 数据卷和本机密钥，停止后重跑 Install。演示专表由首次建卷的 init.sql 创建，旧卷不自动重放该文件。不要删除 _verify/demo-模板名 目录，含本机 DPAPI 加密的密钥和进程记录。正式构建不使用 demo 标签，管理端开关默认关闭。
- 生成器位于 server/internal/demo。Initialize 调用平台开园，Roster 固定身份和班级；业务样本按专库事务批量写入，周食谱使用膳食服务。现有审批、阅读及提交使用各端原有接口。维护动作由 demo_workspace 行锁及 revision 串行化。demo_items 记录园所、场景记录或日批次，demo_runs 记录成功写入及操作者。日批次按日整体去重，不支持逐行撤销或修补已手工删除的明细。错误排查查看本机 api.log、api.err，勿外发。
- 上海时区回填近 30 个自然日中的周一到周五，跳过已发布假日。园历应先登记；暂不推断调休补课及寒暑假。每个日期首次生成时按当时时间判断离园，未到离园时间不会预填，当天后续可由业务端登记。当前周食谱为示例，未测营养项留空。无自动清库、定时补写或真实外部通知。跨学年需维护班级、学年及供餐对象；初始化赠送演示模块一年，到期通过平台续期。
- 封闭环境运行，严禁端口公网映射。地址和账号校验、专库标记、专用凭证及编译标签共同限制写入。旧 seedgrowthfeed 的 -reset 已停用，禁止用正文前缀或学号推断归属。正式初始化仍用原来的 migrate 和 seedbase。
- 新模块应明确稳定身份、补数键、完成条件及恢复规则，验证重复生成、人工数据保护、假日和失败回滚。插图由 art.go 生成，按身份固定编号，不依赖第三方图片服务。

## 演示专用接口

平台认证后 POST /api/v1/platform/demo，JSON 包含 action 和 revision。check 获取当前版本，prepare 准备，start 和 end 控制演示，leave、notice、task 恢复指定待办。返回标准响应，data 中包含 Revision、Until、Checks、History、人员计数、Attendance 与三类待办标志。仅初始化时登记的平台账号允许维护。未登录拒绝，目标不匹配返回 403，版本冲突或演示中维护返回 409。GET /demo-art/编号.png 仅返回本地合成插画。

## 桃园本机样板

首次运行用单独的工作树。执行下列命令时保持同一 Windows 账号。安装完成后再运行 Test，数据库健康只表示空库已就绪。

~~~powershell
pwsh -NoProfile -File deploy/demo/demo.ps1 Install taoyuan
pwsh -NoProfile -File deploy/demo/demo.ps1 Test taoyuan
pwsh -NoProfile -File deploy/demo/demo.ps1 Start taoyuan
pwsh -NoProfile -File deploy/demo/demo.ps1 CopyOperator taoyuan
~~~

[工作台](http://127.0.0.1:30321/platform/login) 使用 demo_ops。API、MySQL、Redis 的本机端口为 18321、34321、36321。独立浏览器配置避免其他本地模板的 Cookie 干扰。之后用 Check、Stop 或 Start 加 taoyuan 管理。禁止使用真实幼儿资料。

1. 小满妈妈（虚构档案 13900003000）看中一班的七日成长记录。首次准备从过去 29 天选择最近七个有出勤的有效在园日，不含当天。插画是班级通用内容。个人记录为纯文字。
2. 园长审核「绘本地图分享日」，家长确认通知。小满妈妈提交「画一张家里的地图」，林晓老师回应。只描述路标，不用真实住址或照片。
3. 小宇妈妈（虚构档案 13900003002）的整天事假由林晓处理。小宇家庭不能查看小满个人故事。本机工作台不提供微信登录，实际跨端操作需要专用测试绑定。
4. 维护内容时修改 server/internal/demo/taoyuan.json。title、observation、question 用于成长记录，其余字段供讲解和离线样板使用。修改后重新构建。首次生成的 story/v1/01 至 07 保留原日期和正文。重跑不会覆盖历史或自动修补手删数据，需要全新故事时单独设计新版本和迁移。恢复待办仅追加业务示例，不能清空历史。

### 桃园两班试演

在桃园已安装的工作树更新演示程序和管理端后，先 Check 确认没有进行中的演示，再点一次「准备今日数据」。同月重复准备不会覆盖原有回应、重新点名或重做已撤回的提交。新月重新准备会追加两项当月任务。开始演示后维护锁生效，业务端仍可回应。不要在他人演示期间重装或停服。

- 中一班林晓和小一班周蕾各有三个已结束教学周的观察。教学周选择仅在首次生成时进行，从前 29 个自然日里选每周两名幼儿共同在园、无待批或已批事假等请假且无已发布假日的工作日，要求已入园。缺少三周时整批回滚。稿件在 server/internal/demo/rehearsal_growth.json；已入库的历史不随改稿变动。重新准备不覆盖人工编辑。
- 先在园长端「数据统计」按班查看当月待回应。中一班周小宇家长已提交「怎样让纸筒慢下来？」，小一班李小宇家长的「给玩具找个家」已得到回应。老师在亲子任务详情找到周小宇，逐条回应。家长核对本人的提交，园长刷新后中一班待回应减少一条，小一班不变。平台只数两条指定提交，园长统计包含其他任务。月初不承诺有超时样本。历史地图任务仍可独立恢复，不会重置两班试演。
- 成长记录中的两张图是本机绘制的虚构插图。林老师先核对最早一次坡道活动中周小宇垫高坡道、许知夏比画落点的两条个人观察。在老师端编辑对应记录，核对出镜名单后保存。教师没有确认时，家长只有文字，平台显示 0/2。刷新后按两个主要家长实际能读取的详情统计图片。此计数不验证微信登录、下载或缓存。仅用于演示的静态 /demo-art/ 不做鉴权，不能放真实照片。请使用测试身份，切勿改数据库模拟确认。
- 仍是「阳光食谱」默认名称的本周已登记计划会在准备时一次性改为桃园，重名时跳过，保留自定义名称和菜品。成长日志、插图、月度任务登记在 demo_items 的 rehab/v1/ 下。若提示异常，先核对当前版本及对应登记，不要删行、清库或为通过检查修改权限。

## 桃园 V3.2 写实样本

在桃园专用工作树运行，保留 taoyuan 原库。portrait 使用独立的 sunflower-portrait 容器和本机端口，Web 30322、API 18322、MySQL 34322、Redis 36322。不要和本工作树其他模板同时重建 admin/.output。

本机已安装时直接使用平台和园所入口。首次在新工作树安装时，将 V3.1 私有资产包中的 class.png、parents.png、R1.png 和 D02.png 到 D12.png 放在 _verify/demo-portrait/media/。只需这 14 个文件。不得放入照片墙、原始园所资料、真实人物照片或凭证。原图不入 Git。程序按 portrait_hashes.json 核对原件，启动时生成 13 个独立头像和 12 张活动图。图片通过本机演示静态路由提供，直接访问 URL 不要求身份，不能将其当作私有文件服务或向公网转发。

从工作树根目录按需执行，Install 仅首次安装或停服更新时使用，两个 Copy 命令分别在对应的登录页使用，粘贴后清空剪贴板。账号已修改密码时使用修改后的密码。

```powershell
pwsh -NoProfile -File deploy/demo/demo.ps1 Install -Template portrait
pwsh -NoProfile -File deploy/demo/demo.ps1 Test -Template portrait
pwsh -NoProfile -File deploy/demo/demo.ps1 Start -Template portrait
pwsh -NoProfile -File deploy/demo/demo.ps1 CopyOperator -Template portrait
pwsh -NoProfile -File deploy/demo/demo.ps1 CopyPrincipal -Template portrait
pwsh -NoProfile -File deploy/demo/demo.ps1 Check -Template portrait
pwsh -NoProfile -File deploy/demo/demo.ps1 Stop -Template portrait
```

### 现场演示顺序

1. [平台工作台](http://127.0.0.1:30322/platform/login) 使用 demo_ops 检查教学样本和本月待回应数量。展开演示身份核对老师与家庭。演示前后使用开始、结束按钮。平台只展示准备状态。
2. [园所后台](http://127.0.0.1:30322/login) 使用园长 13900001000 查看亲子任务统计。首轮中一班的小满爸爸有一条待回应，小一班已有回应。园长看统计，无需读取家庭私密内容。
3. 中一班以林、周、何三位老师的身份发布模拟记录。D01 至 D12 顺序对应写实图。D01、D03、D04、D05、D06、D07、D08、D09 各有一位幼儿。D02、D10、D11、D12 有多名幼儿，需完整点名。所有出镜标记初始为空，教师在成长编辑中逐张核对后，家长成长流只展示符合单人照规则的图片。不得为展示合影而漏选幼儿。班级动态 C1 至 C3 仅含文字。
4. 老师回应「怎样让纸筒慢下来？」后园长刷新统计。仅在只有两份示例提交时，回应率从 50% 变为 100%。现场操作会保留，Test 使用回滚事务。小程序实操另需专用测试微信绑定及可达的测试环境，本机地址只供电脑演示。
5. 数据按最近六个已结束且共同出勤的教学日生成。重复准备保留原记录及人工编辑，不自动覆盖删除项。新月份另补家庭任务。问题排查先核对 demo_items 中 portrait/v1/ 下的 15 个登记及活动作者。图片与记录均为虚构演示，四个概念空间未由园方确认。

### M1 家庭内容检查

portrait 模板从成长服务逐一读取标准六班演示名单中每名幼儿的主家长首页，取默认最近 20 条。班级表按幼儿统计，核心表按单个家庭统计，照片仅计接口下发且有图址的图片。未绑定、重复主家长或身份解析失败显示未核验。只有部分家庭能看到内容时先核对班级发布范围和出镜确认，不得漏选合影中的其他幼儿。核验逐户查库，耗时随名单与服务延时增加。

GrowthReady 表示样本登记，Coverage 为家长实际读取结果，VisibleImages 为六户核心家庭首屏照片数量合计。Checks 沿用维护检查。Coverage.Gaps 为空仍需另验手机与实际加载。锁定内部试演仅用于暂停维护，不代表销售放行。未连接共享站点，不上传家庭内容。
