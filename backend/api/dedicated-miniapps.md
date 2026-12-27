# 一园双端接口增量 · DMP 1

[业务与验收](../../openspec/changes/enable-dedicated-miniapp-pairs/specs/dedicated-miniapp-pairs/spec.md) · [通用响应](api-common.md) · [平台开通](api-platform/02-kindergartens.md)。基准路径 /api/v1。此处定义专属通道的接口增量，实施及可用状态以[验收记录](../../docs/tests/TEST_CATALOG-DMP.md)为准。共享通道沿用原接口，不能在专属失败时回落到共享。

## 读写权限和响应

| 请求 | 调用身份、用途 | data 的字段 |
| --- | --- | --- |
| POST /platform/kindergartens | 有效平台账号，按既有流程新开园 | 请求可加 app_channel=dedicated，省略沿用 shared。禁止借登记改造已有共享园。仍返回原开通结果 |
| GET /platform/kindergartens | 平台分页筛选 | 每行新增 app_channel、pair_registered、business_open 三个值，表示通道、双端是否齐备、园所是否已经放行业务。禁止逐行带出应用、证据和凭据 |
| GET /platform/kindergartens/:id/miniapps | 平台核对该园当前配对 | revision、business_open、teacher、parent。未登记时 revision=0、business_open=false、两端 null |
| PUT /platform/kindergartens/:id/miniapps | 平台初次原子登记 | 返回最新平台配对详情。重复登记不得覆盖，冲突后重新读取 |
| POST /platform/kindergartens/:id/miniapps/actions | 平台变更当前配对 | 成功返回最新平台配对详情。操作者来自平台登录态 |
| GET /admin/kindergarten/miniapps | 园所后台 system:kindergarten，本园只读 | teacher 和 parent 各仅含 name、available，未登记时名称为空、不可用。园所取自授权上下文，拒绝外部园所参数 |
| GET /teacher/tasks/:id/share-card | 已授权且能读该任务的老师 | 专属场景返回 parent_app_id 和同园目标路径，目标无效时不给入口。跨应用预览仅用通用文案和任务标识，不传姓名、幼儿 ID、要求、凭据或私有图片 |
| GET /public/miniapps/parent-target | 老师包内匿名中转，按 public 路由限流。查询参数为 app_id、release_version、kindergarten_id，三者与有效来源及发行清单比对 | 仅返回同园 parent_app_id。两端不齐、停用或版本不符统一拒绝，不查询任务或个人资料。目标端自行登录与校验任务权限 |

平台应用详情 teacher 和 parent 按键确定角色。各端只有 app_id、name、verified_at（RFC3339 或 null）、verified、review_ref、release_version、brand_version、build_sha256、suspended、rollback_version。空版本表示尚未登记该证据，不从品牌或版本推断开放。平台也无权读取密钥、文件位置或微信临时令牌。

## 登记与变更

共享应用只供既有测试环境与 staging 使用。配置 `[clients] environment=production` 时只接受专属应用及 release 渠道。启动前必须移除所有共享 AppID 和密钥配置，含旧单对配置及环境变量，并核实共享应用已停用。发现遗留共享配置或启用的共享行时拒绝启动，保留数据库原状。生产环境不接受共享登录、续期或旧共享访问凭证。

JSON 对象拒绝未知字段。revision 为本次读取的非负整数，reason 为必填的操作说明（去除首尾空白后 1–160 个字符，禁止敏感资料）。登记示意如下，示例不是真实应用。

```json
{
  "revision": 0,
  "reason": "初次登记两端",
  "teacher": {"app_id": "wx0000000000000001", "name": "甲园老师"},
  "parent": {"app_id": "wx0000000000000002", "name": "甲园家长"}
}
```

应用名去除首尾空白后按 Unicode 码点计 1–64 个字符，保存修剪后的原文。登记名与品牌、发行证据中的对应名称必须逐字一致。禁止控制字符、格式字符、私用或未分配字符、替换字符、尖括号、正反斜杠、http: 或 https:、AppID 及凭据、链接、个人资料等敏感内容。登记前服务端还会检查兼容字符和分隔符变体。例「甲园·老师」可用，「甲园/老师」返回 422 且不占用任何一端。历史异常记录须保留归属及证据，按实际审核材料人工核实，禁止删除重登或转派。

AppID 格式为 wx 加 16 位小写十六进制字符，两个值必须不同，历史占用不释放。登记后两端业务关闭。验收只能在数据及微信应用均隔离的测试环境开展，普通请求无预览开关。

变更只接受 revision（正整数）、reason、action 和下表对应参数。非目标字段禁止提交。role 取 teacher 或 parent。

| action | 参数 | 条件与效果 |
| --- | --- | --- |
| verify | role | 按当前端的受控配置核验凭据。新版本校验成功后才切换，失败不沿用已作废的授权。终端和平台均不能指定密钥或路径 |
| release | role、release_version | 从受控发行清单核对该端审核、实际版本、构建、配对、品牌、环境、目标端和适用的兼容证据。版本是清单索引，禁止任意 URL。不得用前端布尔值证明审核 |
| open | 无 | 仅在同园两端都已通过核验、未停用、发行证据完整兼容且园所在营时开放 |
| close | 无 | 关闭本园并失效旧会话。首发无旧版时使用，保留数据和审计 |
| suspend | role | 紧急停用单端及依赖链路，失效该端旧会话，另一端独立业务保留 |
| resume | role | 重新核验单端，仍须重新登录，不改变园所开放状态 |
| rollback | role、release_version | 只允许同园同角色可回退版本，再验其与在用版本兼容性。无旧版时拒绝并提示关闭入口 |

release_version 只允许 1–64 个 ASCII 字母、数字、中横线、下划线和点，以字母或数字开头，不允许连续点或末尾点。见[受控发行证据](miniapp-release-evidence.md)。一次成功只推进一次修订，冲突或超时先 GET 核实，禁止自动重放变更。平台操作记录目标、操作者、时间、原因和结果，不记请求原文。平台日志遵守原权限。外部核验后事务内重新比较期望修订、在营状态及有效配置。

verify 或 resume 返回 503 时应重新读取详情。微信明确拒绝当前已核验凭据，且锁内修订、应用、版本和指纹均未变时，服务端将本端 verified_at 置空、verified 置为 false，撤销旧授权并将 revision 加一。此时操作结果仍为失败。园所开放状态和另一端独立业务不变。须使用更高版本的新凭据重新核验，恢复后需重新登录。临时超时、尚未采信的候选凭据被拒或过期响应均不撤销新授权。文件缺失或与已核验快照不符时仍拒绝访问。

## 双端身份与资源边界

- POST /auth/login/wechat 的 app_id 取自当前小程序运行环境，role 与当前端一致。专属包同时传 kindergarten_id、release_version，供服务器与登记、兼容版本核对。使用本 AppID 换码，按 AppID 与 OpenID 精确匹配，不折叠大小写，不在异常时试另一应用。请求声明不能授予权限。登录及绑定沿用原包络，待绑定账号仍限绑定白名单。
- POST /common/user/bind-invite 只消费同园老师邀请。POST /common/user/bind-parent-phone 按本应用换取手机号，限本园唯一、有效、经核实的家长预录。传入的场景码不能覆盖园所。两端只绑定当前待绑定身份，不转移账号的其他身份或业务关系。重复提交只返回同一合法结果。被占用、号码回收或历史角色不清时转人工复核，不提供候选。
- 老师、家长、学生导入及园方纠错沿用原表单的 phone 字段，专属通道语义为本园本角色预录联系方式。新账号不占全局登录手机号。编辑、换号、解除、重新任职均须复核本园关系并失效旧授权。多孩只复用同园已核对的家长，禁止仅据同号继承同意。历史多园账号按本园实际角色及应用过滤查询和解绑。
- /auth/refresh、受保护请求和后台任务校验应用及成员持久版本。原通用文档关于解绑后 access 残余期仅适用于共享场景。专属停用、解绑、撤销后拒绝旧会话，重新启用也无效。GET /common/user/kindergartens 只返回当前园，POST /auth/switch-kindergarten 拒绝专属端。家长仍能选择本园已授权孩子。
- 目标端由服务端解析。小程序先核对本包目标白名单，落地重新检查用户及资源。延迟任务复核发送园、接收关系和应用版本，撤权取消，不换园重发。已下载副本不能远程收回。
- 多孩家庭打开任务时先按当前孩子核验。无权时只提示重新选择本园孩子，不泄露任务内容、目标名单或其他园信息。由监护人在其合法孩子列表中主动切换，再按新上下文重新请求。不得从匿名参数推断孩子，也不得静默回退到首个孩子。共享端原分享约定不变。

## 失败与重试

| HTTP / code | 处理 |
| --- | --- |
| 401 / 40100 | 错信任域、过期或已失效会话。清理当前作用域后重新登录，不循环续期 |
| 403 / 40300 | 无权限、业务未开放、应用停用或通道不符。不得改向别园 |
| 404 / 40400 | 对象不存在或不在资源范围，不返回其他园资料 |
| 409 / 40900 | 旧修订、归属冲突、未满足前置条件或需人工复核。重新读取，不自动抢占 |
| 422 / 42200 | 请求缺项、格式不合规、未知字段。错误消息不反射输入 |
| 503 / 50300 | 授权源、微信或受控配置暂不可用。拒绝放行，读操作可稍后重试，写操作先核对结果 |

保留公共登录、绑定已有的专用错误码。所有路径均禁止记录密钥、临时令牌、微信请求地址、完整登录码、手机号或原始凭证响应。
