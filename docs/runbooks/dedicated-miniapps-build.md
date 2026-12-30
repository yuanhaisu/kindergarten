# 一园双端离线构建

适用[一园双端方案](../../openspec/changes/enable-dedicated-miniapp-pairs/design.md)及[登记接口](../../backend/api/dedicated-miniapps.md)。发行人用平台配对详情和园方已核准的公开品牌准备输入。工具读取本机文件，只生成两端待验收候选，不登入微信、不上传、不切流。共享包的两份 `src/dedicated.js` 保持空值。

## 准备

使用受控的 Node 24、Git 及三份锁定依赖。提前在 `shared-design-tokens/`、`teacher/`、`parent/` 分别按锁文件完成 `npm ci`，保留对应的 `node_modules/.package-lock.json`。构建时无需安装。固定源码提交，核对工作树中构建输入无待提交差异。临时目录须有空间，无法建立依赖目录链接的机器会复制本次依赖。建议使用隔离、无外网的构建环境。

在源码外分别准备受控登记目录和持久归档目录，示例使用 `D:/dmp/registry` 及 `D:/dmp/archive`。两者都要事先存在。所有园所与环境的配对保留在同一登记目录，核对 AppID 全局唯一。禁止把服务端凭据、微信开发者工具私有配置或真实业务数据放入输入。归档只供发行人写入，保留历次候选和异地存档的摘要。不要通过另建空归档绕过防覆盖检查。

### 核对品牌

以下为合成示例。每园在登记目录提供 `<环境>-<园ID>.brand.json` 和同前缀的 `.png`。登记、品牌及发行记录统一采用无 BOM 的 UTF-8 扁平 JSON。园所编号与修订号使用安全范围内的无符号十进制整数，禁止小数或指数写法。单份不超过 8 KiB，禁止多余字段、重复键、链接和空值。品牌名称须与该端登记名称一致，不能含网址、凭据、个人信息或控制字符。

```json
{
  "kindergarten_id": 17, "environment": "staging",
  "teacher_app_id": "wx0000000000000011", "parent_app_id": "wx0000000000000012",
  "teacher_name": "甲园老师", "parent_name": "甲园家长",
  "brand_version": "a1", "theme_version": "default-v1", "color": "#173220"
}
```

标志为核准的本地正方形 PNG，边长不超过 512 像素、文件不超过 128 KiB，8 位 RGB 或 RGBA、无交错，仅有 IHDR、IDAT、IEND。先清除原图元数据。不得使用幼儿照片。颜色只接受[品牌预设](../../server/internal/service/brand_theme.go)中的 `#F97316`、`#FF8A3D`、`#E8A23A`、`#C36540`、`#5C7359`、`#173220`、`#3B82F6`。默认套件沿用现有页面、组件和 Token。仅改共享应用名无法隔离登录和分享，每园复制代码会让隐私修复分叉。本方案在临时副本中注入本园公开配置和标志，不更改正式设计锁。

```powershell
$tool = 'scripts/dedicated-miniapps/cli.mjs'
$garden = @('--registry', 'D:/dmp/registry', '--environment', 'staging', '--garden', '17')
node $tool brand @garden
```

先核实园所、两端名称和 AppID、素材归属及版本，再独立保存批准摘要。工具按示例键序将 `logo_sha256` 追加到品牌对象末尾，用无缩进的 JSON.stringify 结果计算 UTF-8 SHA-256。文件重排不影响摘要。重新计算不构成品牌批准。

### 配对与版本

根据最新配对修订、当次两端发行计划和已批准的摘要准备 `staging-17.pair.json`。下例的占位串必须换成审批记录中的 64 位小写十六进制摘要。园 ID 和修订号均为安全正整数。AppID 必须是 wx 和 16 个小写十六进制字符。品牌及应用版本限 1 至 64 个 ASCII 字母、数字、中横线、下划线、点，首字符为字母或数字，不允许连续点或结尾点。

```json
{
  "kindergarten_id": 17, "environment": "staging", "revision": 1,
  "teacher_app_id": "wx0000000000000011", "parent_app_id": "wx0000000000000012",
  "teacher_name": "甲园老师", "parent_name": "甲园家长",
  "teacher_version": "1.0", "parent_version": "2.0",
  "brand_version": "a1", "brand_sha256": "<已核准摘要>"
}
```

## 构建与复验

从仓库根目录逐条执行，任何命令失败即停止。预检仅核对登记、品牌和申请参数。归档冲突、实际应用配置和包内容在构建时复查。

```powershell
$versions = @('--teacher', '1.0', '--parent', '2.0')
$store = @('--store', 'D:/dmp/archive')
node $tool preflight @garden @versions
node $tool build @garden @versions @store
node $tool verify @garden @versions @store --fingerprint '<独立保存的候选摘要>'
```

| 检查 | 处理 |
| --- | --- |
| 环境 | staging 对应 test-api 和 test-www，production 对应 api 和 www，均为 nurtureplanet.cn 下的 HTTPS 主机。双端启用域名校验。家长端静态协议元数据保留官网 canonical，运行时全文链接按当前环境。微信后台合法域名和运行时第三方请求另验 |
| 身份 | 不读取未跟踪文件和本机 .env。编译时校验 AppID、角色、版本及环境。老师端只允许跳转至同园家长端，家长端没有跨应用白名单。实际启动 AppID、成员关系和业务授权仍由登录及服务端校验 |
| 静态文件 | 对照固定提交中该端 `src/static/` 的全量路径和原始字节，另核本次批准的园标。编译器可能漏复制文件。仅对本次新建的待归档副本补入缺项，并在标准错误流记录 `dedicated-static-restored`、端、提交和相对路径。多余文件、已有文件内容冲突、链接或补入失败均停止。全量校验通过后才计算包指纹 |
| 产物 | 输出中的 directory 下只有 teacher、parent 两个微信项目和 candidate.json。每个项目按相对路径排序，逐行拼接文件原始字节 SHA-256、两个空格、斜杠分隔的相对路径和 LF，最后对整个 UTF-8 清单取 SHA-256。candidate_sha256 对候选清单的固定键序紧凑 JSON 取摘要，另行保管。复验时提供该值才能检出包和本地清单同时被替换 |
| 重建 | 源码和工具链相同、输入相同时，隔离复编的两端摘要须一致。重建比对使用独立验证目录，禁止用其替代持久归档。已归档的版本组合不得覆盖。单端更新时旧端同版本须逐字节一致，变化则为该端另选版本 |
| 中断 | 同园构建互斥，双端全通过后一起归档。出现隐藏锁目录或 .pending- 前缀目录时先核实没有对应进程并保留失败记录，只处理确认属于本次中断的临时目录。不得删除已归档版本 |

仅将单端项目的工作副本交给后续验收。不得在归档目录直接打开开发者工具。发布前独立复核设计、同构建正式 DNA 证据、微信审核、实际发布、真机以及新旧双端四组兼容记录。候选清单不含 review_ref、published_at 或兼容结论，不可直接挂入服务端发行目录。

## 升级前与实发后分开核对

以下命令只读核对本地归档和发行负责人独立保管的证据。`.pair.json` 和 `@versions` 填本次目标版本。每项候选摘要取自存档时的独立记录。按服务端发行索引使用同一环境的扁平 JSON，由负责人分别提供实发证明和兼容记录。

```powershell
$proof = @('--evidence', 'D:/dmp/evidence/staging', '--fingerprint', '<本次候选摘要>')
```

### 选择升级起点

计划起点的双端同属一份候选时，使用单一候选摘要。两端分步升级期间，复核已启用计划也使用该计划起点的候选摘要。

```powershell
node $tool upgrade-check @garden @versions @store @proof --previous '<现行候选摘要>'
```

合规单端回退完成后，如果现行老师端和家长端来自不同候选，先读取平台详情，把两端实际版本、实际包指纹、AppID 和当前修订整理到登记目录同前缀的 `.live.json`。格式见[回退前只读核对](#回退前只读核对)。两端摘要分别从各自使用的原归档取值，例如回退到旧老师端、保留新家长端时，提供旧候选和新候选各自的摘要。工具逐端比对快照和原归档，来源候选的修订不得晚于快照或目标候选。整个过程沿用原件即可。

```powershell
$previous = @('--previous-teacher', '<老师端原候选摘要>', '--previous-parent', '<家长端原候选摘要>')
node $tool upgrade-check @garden @versions @store @proof @previous
```

两项端摘要须一起提供，与 `--previous` 二选一。新计划须在上一计划结束后开始。保存混合计划开始前的只读快照和两项摘要。复核同一已启用计划时，在核验副本中使用该起点快照和原两项摘要。每步推进前另从平台读取实际现行版本和最新修订，确认仍按原计划及其待完成端操作，由平台再次校验计划和操作。第一端更新后的过渡状态和目标版本都不能填入计划起点快照。

每端须有其使用的旧包及品牌实发记录。每个变更端的 `upgrade-<新包指纹>.json` 均须绑定同一园所、环境和 teacher_before、teacher_after、parent_before、parent_after 四个包指纹。逐组核对 `compat-<老师指纹>-<家长指纹>.json` 的归属、指纹、compatible、checked_at 和 evidence_ref。双端更新核四组。单端更新时未改端的前后指纹相同，只核两组。任一缺失、失败、错配均停止升级，保留现行版本。输出 `upgrade-check-only` 仅说明有对应的兼容证据，新包可以尚未实发。

### 审核实发后

```powershell
node $tool publication-check @garden @versions @store @proof
```

核对双端 `<AppID>.<版本>.json`、`brand-<园ID>-<品牌版本>.json` 和当前组合的兼容记录。每端须有匹配包指纹、配对、环境、名称、品牌和版本的审核引用与实际发布时间。仅一端实发时检查失败，首发园保持关闭。输出 `publication-check-only` 不能代替升级前的全组合检查、微信审核或平台开放事务。

核对旧版本时须保留同园同端的全部归档和对应 Git 提交。复验、发行检查及回退预检读取各候选自身 `source_commit` 下的静态清单。本地缺少原始提交时停止，须先取回受控源码。即使包与摘要彼此匹配，缺件包也不能交付。保留失败证据，禁止补写旧归档、重新签发其清单或用当前源码代替旧提交。同一端同一版本出现不同包指纹时停止核验，按独立记录核查归档来源。时间须是过去或当前的真实日历时间，不能用自动进位后的日期补证。

## 回退前只读核对

按平台详情把现行配对和两端可回退版本整理到同前缀的 `.live.json`。保留现行版本对应的配对与品牌输入。live 文件包含 kindergarten_id、environment、revision，另有 teacher 和 parent 两组字段，每组依次为端名前缀加 `_app_id`、`_version`、`_build_sha256`、`_rollback_version`。无旧版时对应回退值为空字符串。只读证据目录应来自该环境的发行负责人，使用服务端登记的品牌、微信实发与兼容记录。

```powershell
node $tool rollback-check @garden @versions @store --role teacher --target 0.9 --evidence 'D:/dmp/evidence/staging'
```

工具先核对现行两端的版本和归档指纹，再核对同园同端的回退包、保留端及目标组合的外部证据。缺失、错配或不兼容则停止。输出 rollback-check-only 后仍须核实微信可服务性并通过平台按最新修订操作。首发没有旧版时工具报错并提示关闭该园入口。负责人须在平台按预案关闭该园业务，停止新增写入，保留配对、数据及审计，禁止切换到共享应用或回退到只支持共享的服务。其他园所独立处理。

## 本地合成回归

专属构建在临时副本中为每个业务页接入身份失效处理。微信替换页面栈失败时，栈内业务页不应继续显示旧资料、接送码、正文或照片。允许重新登录，原登录、政策与同意页面仍应可用。验证时分别检查前台、非栈顶页面和迟到响应。正常切换同园孩子与取消切换要分别复核，不能把切换当作退出。新增认证路由、页面结构或分包须一起检查覆盖范围。共享包不经过这一步。

运行 `node --test scripts/dedicated-miniapps/*.test.mjs` 检查构建、路由和发行工具。预装依赖后可另设 `DMP_COMPILE=1`，在临时目录用合成园所执行两次真实编译并比对两端指纹。

TC-DMP-0022 至 0025 的编译包回放仅使用本机可信源码编译的 staging 合成包。此测试会加载已复验的包内 JS，禁止对外来包或真实园运行。在独立回放目录准备下列资料，禁止把测试目录挂载给服务端。

- `registry/` 放两园的公开合成品牌和 PNG。甲园 17 用示例 AppID，乙园 18 用同格式、分别以 21 和 22 结尾的合成 AppID。甲园前后保持同一品牌。
- `archive/` 放本次构建归档的完整副本。将独立保存的三份 build 命令 JSON 输出依次命名为 `before.json`（甲园旧双端）、`after.json`（甲园新双端）和 `control.json`（乙园对照），放在回放目录根部。
- 两组混合版本独立编译时，再放入相应的归档及 `old-new.json`、`new-old.json`（老师在前）。程序复验两份混合归档，并要求单端指纹与对应原包一致。两份均未提供时直接组合已验过的单端包。
- 复验任一端回退后再开启升级时，加入第三个双端版本的归档和 `next.json`。该回放中主园只放 `before`、`after`、`next` 三份归档。程序分别模拟老师端或家长端单独回退，从两份原候选取在用单端，再核验通往 `next` 的四组兼容结果。

```powershell
$env:DMP_UPGRADE_REPLAY = 'D:/dmp/synthetic-replay'
try {
  node --test scripts/dedicated-miniapps/*.test.mjs
} finally {
  Remove-Item Env:DMP_UPGRADE_REPLAY
}
```

按输出分别记录归档来源提交和指纹、临时合成证据的拒绝与回退结果、四组编译入口及乙园对照。入口回放使用微信环境、登录和名单替身，检查同园任务目标、错园拒绝与选孩落地。无旧版只验证工具拒绝及关闭提示。业务写入、回执、撤权、实际关闭、微信实发、正式设计与真机仍须分别验证。
