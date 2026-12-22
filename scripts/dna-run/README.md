# 微信小程序 DNA 日常复核

接续任务先查[验收进度](../../docs/status/miniapp-acceptance.md)。按需查阅[窗口与截图](../../docs/knowledge/wechat-devtools.md)、[用量控制](../../docs/knowledge/automation-cost.md)、[语义回放](../../docs/runbooks/wechat-dna.md)和[真机清单](../../docs/tests/miniapp-device.md)。

从仓库根目录运行。报告写入本机 `_verify/dna-run/runs/<批次名>/index.html`，同目录 `status.json` 记录各页来源、结果与采集时间。截图可能包含测试数据，请只在本地查看。输出不写入验收锁，也不授予 accepted。

## 常用命令

老师端单独复测成长发布成功页、编辑选中态和通知列表时，先按下方环境要求登录微信开发者工具测试项目，保存手头草稿。在仓库根目录运行 `node scripts/dna-run/teacher-interactions.mjs`。测试班需有足够滚动的通知，第一条带照片的成长记录应可编辑且未填写午睡时长。脚本滚动至列表末尾、点选并取消「1 小时」，不保存编辑。成长发布仅在请求已拦截并通过探针后模拟，结束时返回首页。

在 `_verify/dna-run/teacher-interactions/<时间>/` 查看原图与 `results.json`，核对安全区距离、选项颜色和截图哈希。中断批次可能仅有图片。该脚本不发送截图、不改验收锁，不替代正式视觉评审。离线边界用例可运行 `node --test scripts/dna-run/teacher-interactions.test.mjs`。

用 `node scripts/dna-run/captures.mjs` 核对本次构建的原始截图及交互记录。结果写入 `_verify/dna-run/captures.json`，按端、目标及状态区分缺失、无效、交互不匹配和已采集。已采集仅用于安排补测，正式通过情况仍以最终门禁为准。

家长端有些页面和独立状态共用同一个目录，例如 `21-tasks` 的空态和 `21-tasks:empty`。首次采集保留 `shot.png`、`capture.json`、`interaction.json`。若首次交互属于独立状态，页面必须另行执行交互，分别保存 `page-second-shot.png`、`page-repeat.json`、`page-repeat-interaction.json`。不要改写首次交互的目标或复制截图冒充复测。

清点会核对两次交互的目标、状态、路由、构建、截图指纹、测量数据和时间顺序。缺少第二次记录时只计独立状态。复测材料损坏时保留首次结果，检查失败的文件再决定是否补采。只从固定文件名读取第二张图，不跟随元数据里的路径。该检查不会生成正式清单或修改 DNA 锁。

从仓库根目录执行 `node scripts/dna-run/test-build.mjs teacher` 或 `node scripts/dna-run/test-build.mjs parent`。脚本只为构建子进程传入对应的 `.env.test` 配置，调用原有正式构建会话并检查产物中的测试域名、AppID 与域名校验开关。仅核对已构建产物时追加 `--check-only`。

正式构建完成后运行 `node scripts/dna-run/stamp.mjs parent` 或 `node scripts/dna-run/stamp.mjs teacher`，逐项调用项目原有的指纹校验和登记函数。已有指纹全部一致时跳过写入，支持中断后续跑。等待最后一项完成再连接开发者工具，避免构建目录的变更打断截图。该命令只登记构建指纹，不写验收结论。

老师端任务异常恢复可运行 `node scripts/dna-run/task-recovery.mjs`。先连接 9432 端口的测试项目并登录，确认任务列表有可打开的记录和待回应任务。脚本仅为筛选、详情、班级名单的 GET 请求模拟 503，恢复请求后点击重试，核对旧行已清空、筛选保留、详情可见、草稿未丢失。不会点击发布。调试图保存在本机 `_verify/dna-run/retest-*.png`，不计入正式验收。

先运行 `npm run design:review:plan`，离线检查两端构建、已登记的原始文件及 H1 字号。完整清单在 `_verify/dna-run/plan.json`。按端合并修改后再构建，减少同一批截图反复失效。清单中的 recorded 只表示同一构建的文件检查通过。pending 尚待取证，stale 需在有效构建上重新取证，missing 和 damaged 需核实缺失或损坏的文件。H1 按 390px 预估，最终以微信计算样式为准。

### 当前会话模型逐图复评

1. 核对测试构建和原图 SHA-256，在当前会话查看每张原图。检查目标状态、关键文字、主要操作、导航、安全区与反馈。分开说明画面观察和实际交互，无法判断时保留待复核。
2. 为每个对象和状态在证据目录单独保存 UTF-8 JSON。按 `scripts/design-evidence-schema.json` 的 `visualReview` 填写除 uri、sha256 之外的字段。source 固定为 `current-session`，model 记录实际可知的模型或会话标识，generatedAt 使用实际评审时间。targetId、state、buildSha256、screenshotSha256 分别绑定对象、状态、构建和原图。summary 写可见依据，不抄录个人信息。发现阻断时保存 FAIL 及 blocking 明细，禁止脚本默认通过。
3. 完整保留原始记录，计算文件 SHA-256。在清单 visualReview 中加入证据根目录相对路径 uri 与文件 sha256。多状态逐项登记，主记录同步对应主图。只有明确 PASS 且 blocking 为空才可进入候选。原图变化必须重新评审。历史 mcpVision 保留原来源，同一条记录不能同时使用两个字段。
4. 运行语义回放和正式门禁。评审者与实现者可能是同一会话，文件校验不能证明独立性。新记录无需外部凭证，旧客户端和发送参数均已停用。


```powershell
# 仅读取登录状态、构建指纹和截图尺寸
npm run design:review -- --preflight

# 第四轮默认七个场景，逐端执行相关测试并采集
npm run design:review -- --live --run review-01 --tests related

# 中断后续跑同一批次，自动恢复原页面清单
npm run design:review -- --live --run review-01 --resume --tests related

# 仅复核本次涉及的页面。省略批次名时自动生成新目录
npm run design:review -- --live --pages teacher:06,parent:11 --tests related

# 第五轮通知和成长详情。07 从列表选择首条带照片的记录，检查预览开关和返回
npm run design:review -- --live --pages teacher:03,teacher:03a,teacher:03b,teacher:07 --tests related

# 从旧批次读取原始 PNG 与同名 JSON，不连接模拟器，不修改旧文件
npm run design:review -- --from _verify/dna-run/runs/review-01

# 本工具的离线单元测试
npm run design:review:test
```

`--tests` 默认 none。related 按所选模块的测试文件名前缀选择，all 执行所选端的全部 *.test.mjs。共用组件、接口、导航或设计令牌变更后建议使用 all。测试日志保留在批次目录。续跑时显式选择的测试会重新执行。

## 环境

- 使用 Node.js 22 或更新版本，安装两端项目依赖及仓库的 design-dna 技能。配色工具位于 `.agents/skills/design-dna/scripts`，该目录需要安装自身依赖 sharp。
- 实时采集使用 miniprogram-automator 0.13.0。已有第四轮环境可直接复用。新环境可在根目录执行 `npm install --prefix _verify/dna-tools miniprogram-automator@0.13.0`。
- 使用测试环境构建。源码、设计或产物变化时，先执行 `node --env-file=teacher/.env.test scripts/design-build-session.mjs --surface teacher`。家长端将两处 teacher 改为 parent。每端使用对应的 dist/build/mp-weixin 目录。
- 在微信开发者工具中使用测试账号，打开与构建一致的项目，保留合法域名校验。用开发者工具 CLI 的 auto --project 参数指定项目绝对路径，--auto-port 指定老师端 9432、家长端 9460。两个窗口均保持最大化，机型 iPhone 12/13 (Pro)，缩放 100%。预检同时核对逻辑尺寸和 PNG 的 390 × 844 原始像素。
- 预检调用测试服只读接口检查登录，不输出凭证。实时模式遇到 HTTP 401 时允许小程序通过首页自动刷新一次。仍失败时请重新登录对应测试账号。实时采集会切换页面，请先保存手头的表单。

## 覆盖和边界

默认老师端 01 成长记录新建、06 成长列表、03 通知新建、03b 模板、03a 通知预览，家长端 11 成长列表、15 班级相册。预览只填写示例文字并点击预览和返回，不触发发布。列表需要已有测试数据。另支持老师端 02 首页、08 通知列表、09 任务列表、10a 新建任务和家长端 21 任务列表、29 设置。新增场景时在 core.mjs 注册就绪标志和模块，复杂操作在 live.mjs 中单独实现。

- 每张图校验原始尺寸、构建时间与源码指纹、路由、错误计数和 SHA-256。每页独立保存，超时最多重试三次。续跑只复用同一批次校验通过的文件。账号、测试数据或页面状态变化请新建批次。
- 历史复核只接受与当前本地构建一致的截图。第四轮旧版家长端元数据缺少单页设计指纹时，使用构建级设计指纹和当前参考图。历史结果不代表本次实时状态。
- 参考图、原图或配色脚本内容变化会使相应缓存失效。配色只用于筛查，需结合内容、布局及交互人工判断。工具执行成功返回 0，即使配色存在差异。预检、测试、采集或分析失败返回非零。
- 除老师端 07 的详情跳转与照片预览外，其他详情跳转、图片保存、下载域名、读屏与真机行为需另验。正式验收仍使用已有的 design:parent-dna:final:check 和 design:teacher-dna:final:check。

## 只读比较

双端测试构建完成并登记对象后运行 `npm run design:compare`。结果写入本机 `_verify/dna-run/compare.json`。正式校验存在问题时仍返回非零。此命令不发送图片、不修改锁、不代替 `npm run design:release`。

可选环境变量 `DESIGN_PREVIOUS_ROOT` 指向冻结目录，下面分别保存 teacher/design-build.json 和 parent/design-build.json。每个对象的 delta 只比较六项构建指纹，用于排查影响。unbound 列出旧依赖摘要未覆盖的显式 .mjs 工具依赖，须另行复核。未提供旧构建时省略 delta。

状态 review 需要核对差异，recapture 需要补拍或修复交互证据，candidate 只代表历史绑定检查和当前截图、交互对照满足复查条件。仍需核对独立评审异议、批准记录以及真机结果。补拍后重新执行，不混用其他构建的原图。
