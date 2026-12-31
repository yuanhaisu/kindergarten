# 一园双端部署配置

本页只说明部署输入与离线核对。首次切换前须核实应用归属、实际审核和发行记录、凭据责任人、数据隔离、备份恢复及兼容回退目标。保留[部署手册](../../docs/runbook/deployment.md)的审批、迁移、监控和正式验收要求。

## 配置选择

发布工作流传入独立脚本、静态包和构建摘要。受控主机须预先安装与候选版本匹配的 Compose 文件和已渲染的 `app.ini`。两者分别声明目标，API 与预检程序核对一致性。不能用 Gin 的 `release` 模式推断小程序环境。

| 用途 | 脚本参数 | Compose 主文件来源 | API 固定的 KINDERGARTEN_MINIAPP_PROFILE | CLIENTS_ENVIRONMENT | WECHAT_CODE_ENV_VERSION |
| --- | --- | --- | --- | --- | --- |
| 生产专属 | prod | docker-compose.prod.yml | production | production | release |
| 预发专属 | staging | docker-compose.staging.yml 加下述专属文件 | staging | staging | trial 或 develop |
| 原共享预发 | staging | docker-compose.staging.yml | shared-staging | 空 | 沿用原值，缺省 release |

主文件安装为 `docker-compose.yml`。默认使用该文件和同目录的 `.env`。日常发布、回滚均不带历史本地构建覆盖文件 `docker-compose.local.yml`。如需在隔离的专属预发实例启用专属挂载，将 `docker-compose.staging-dedicated.yml` 放在主文件旁，在该实例受控的 `deploy.env` 显式设置以下值，手工核对时导出相同的选择。生产与共享预发均不设置此项。不要将专属预发叠加到正在使用的共享测试数据上。

```sh
COMPOSE_FILE=docker-compose.yml:docker-compose.staging-dedicated.yml
```

专属环境离线渲染 [app.ini.tmpl](app.ini.tmpl) 时，除上表两项外，再向 `envsubst` 提供以下容器内固定路径。所有共享微信变量及旧版单对键均须清空。原共享预发保留原有两端微信配置，两个路径均留空。实际凭据不写入仓库、发布参数、构建包或审计材料。禁止将渲染文件或完整 Compose 展开结果打印到日志。

```sh
export CLIENTS_DEDICATED_DIRECTORY=/run/kindergarten/credentials
export CLIENTS_RELEASE_DIRECTORY=/run/kindergarten/releases
```

## 镜像摘要与旧站升级

发布任务从 [Buildx 构建元数据](https://docs.docker.com/reference/cli/docker/buildx/build/#metadata-file)提取推送结果的 `containerimage.digest`，通过[同一构建输出](https://docs.github.com/en/actions/how-tos/write-workflows/choose-what-workflows-do/pass-job-outputs)交给预发与生产。核对工作流摘要页上的仓库、完整 `sha256:` 加 64 位小写十六进制摘要、提交与对应静态包。版本标签只标识发行批次。禁止按当前标签反查补录、用本机 Image ID 代替发行摘要，或用另一次构建覆盖旧记录。

1. 核对主机上 `ACR_REGISTRY` 和 `ACR_NAMESPACE` 指向已批准的镜像仓库。更新主文件及适用的专属叠加文件，移除旧 `IMAGE_TAG`。不要在 `.env` 或 `deploy.env` 留默认 `IMAGE_DIGEST`。预发的 MySQL、Redis 须预先就绪。全新预发使用独立空卷，先按[预发初始化 §7.1](../../docs/runbook/staging-initialization.md)核准触发器日志策略、建立四项 DML 应用账号并核对授权。旧卷只核验，不能靠替换模板修改账号。主机需支持 Compose JSON 配置查询、`run` 与 `up` 的 `--pull`、`jq`、`flock`、`cmp` 与 GNU `mv -T`。按环境独占部署窗口，不要在运行中更新主机配置。
2. 手动部署沿用同一审批、快照和验收流程。核准摘要后执行 `bash deploy/scripts/deploy.sh <prod|staging> <tag> <admin-tar> <sha256:digest> [website-tar]`。原可选官网包参数移至第五位，官网发布仍按独立手册审批。手工使用 Compose 时须在独立 shell 导出此次操作核准的 `IMAGE_DIGEST` 和对应的 `COMPOSE_FILE`，用完退出。不要直接打印展开配置。预检按[固定摘要](https://docs.docker.com/reference/cli/docker/image/pull/#pull-an-image-by-digest-immutable-identifier)取本地或仓库镜像，之后迁移、种子、启动均禁止重新拉取。旧模板、服务镜像不一致、缺程序或缺镜像时停止。
3. 每个环境在其部署根目录维护 `.current_tag` 和独立的 `.release-images/<tag>`。后者仅一行 `<prod|staging> <tag> sha256:<64位小写十六进制>`，以 LF 结束。部署成功后脚本写入，禁止覆盖同名版本的不同摘要。手动回滚须同时核对原版本与目标版本的记录和镜像预检。已有站点自动部署和手动回滚都会比对原 API 容器实际使用的镜像与当前记录，自动恢复旧版时再次核对原记录和预检。分段后交接或回滚已停故障源时，须按[部署手册 §1.3](../../docs/runbook/deployment.md)核实唯一的停服容器并在本次受限 `deploy.env` 中指认 `CONFIRMED_STOPPED_API_ID`，完成后即移除。默认仍须源容器正在运行。记录不证明数据库、协议和小程序业务兼容，须另行核对。
4. **已有站点缺记录时先停止升级。** 在维护窗口备份现状，逐一核实当前及所需回滚版本的原始构建推送证据、实际运行或归档镜像、环境与静态包。用相同摘要和新模板在隔离环境复验预检、专属能力、数据库兼容性和恢复流程。核验通过且获准后，运维人员才可在该环境单独补录对应记录，目录权限 0700，文件 0600，独占新建并留审计。不能查证、旧镜像缺预检、缺可用兼容回退目标时，保持隔离，另行安排有恢复点的前向切换。禁止删除 `.current_tag` 或改用旧脚本冒充首发。

## 目录和权限

按目标分别预置 `/etc/kindergarten/prod/` 或 `/etc/kindergarten/staging/`。不得跨环境复用目录、密钥或发行记录。只挂载所需文件或目录，禁用自动建目录。密钥轮换在主机受控目录内逐文件原子替换，保留原有目录挂载，不切换到共享凭据。

| 主机相对路径 | 用途 | 权限 |
| --- | --- | --- |
| app.ini | API、seedbase 读取 DML 配置，migrate 单独注入 DDL 账号 | 0600，只读挂载 |
| credentials/ | 每个应用独立的 `<AppID>.json`，仅含 app_id、role、正整数 version、secret | 目录 0500 或 0700，文件 0400 或 0600 |
| releases/ | [品牌、审核发行及兼容证据](../../backend/api/miniapp-release-evidence.md) | 目录 0500 或 0700，文件 0400 或 0600 |

两个目录须为独立真实目录，只给 API 与使用相同挂载的预检程序只读访问。预检检查 Linux 实际挂载权限、目录权限和可访问性。迁移、种子和账号初始化均不需要这两个目录。配置缺失、旧镜像无预检程序、环境或小程序码版本不符、专属配置混入共享凭据时停止。纠正原因后再核对。禁止以空目录代替真实核验材料。

## 专属图片存储

上线前单独核对 API 实例的 [RAM 授权模板](miniapp-objects.ram.json.tmpl)。只在独立生产资源中将两个 `${OSS_BUCKET}` 替换成同一个已核实的私有桶名，禁止通配桶名。本模板是实例角色的权限策略，不能用作公开访问策略。检查并排除角色其他策略或桶策略授予的额外权限。服务器应使用该角色的短期凭据，不能借用测试或运维身份。若运行版本尚未接入实例角色或存储预检，停止生产放行。

- `uploads/*` 供园标和已有普通对象使用。`private/uploads/*` 供专属双端和园方非园标文件使用。两者都只允许经 HTTPS 读取与上传。不要授予列桶、删除或修改访问控制权限。
- 应用先校验园所、角色、具体资源与当时的有效授权，再签发短期链接。目录权限本身无法区分园所。不得把链接、临时令牌或原图写入日志、工单和公开材料。
- 离线检查只核对模板与路径。实际放行前用隔离对象核对允许的上传、读取和缩略图，确认匿名、跨园、非目标路径和过期访问均拒绝，记录有效期。已下载副本不能远程收回。按负责人批准的方式处置合成对象，禁止为清理临时扩大服务身份的权限。

权限语法参考阿里云的[指定目录授权](https://help.aliyun.com/zh/ram/obtain-data-from-an-object-in-oss)和 [HTTPS 条件说明](https://help.aliyun.com/zh/oss/how-do-i-configure-an-https-request-and-an-ssl-certificate)。

## 放行边界

- `DEPLOY_VALIDATE_ONLY=1` 仅检查部署变量及 Compose 文件选择。手动执行迁移前按[部署手册 §7](../../docs/runbook/deployment.md#7-常用命令)使用 `DEPLOY_VALIDATE_ONLY=compose` 及已核准的摘要，校验实际渲染的通道、镜像和只读配置挂载。两个模式都不会启动服务。
- 首次部署会核对同一 Compose 项目和同名 API 容器。已有实例缺记录时停止。自动部署先核对旧摘要的预检能力，再显式运行 `deploy-up`，不会采信旧模板中直接升级的默认命令。旧站首次切换与分段操作按[部署手册 §1.2–1.3](../../docs/runbook/deployment.md)执行。正常部署在迁移前、手动回滚在切静态文件前、自动回滚在尝试启动旧版前，用目标镜像的 `/app/kindergarten-check-miniapps` 校验配置。默认检查只读配置及挂载，不连数据库、不启动后台任务、不访问微信。
- 共享和专属预发在候选写入前额外执行 `kindergarten-check-miniapps staging --verify-database`。它从 API 的配置只读连接 `mysql:3306/kindergarten`，确认当前账号为 `kg_app`、未激活角色、授权仅限本库增删改查。连接失败、实际使用迁移账号、旧卷仍有整库授权或结果不明确时停止。部署前核对维护窗口内配置和授权不再变更。不要给生产或回滚命令追加该参数。
- 专属目录可以先于应用登记就绪。预检不逐个打开应用文件，损坏的单园记录由服务端逐应用拒绝。生产仍需查验未启用共享应用、密钥版本、审核发布、兼容矩阵和园所开放状态。旧版不具备专属能力时禁止回滚，保留隔离与审计。
- 离线回归在仓库根目录执行 `python -I deploy/scripts/tests/miniapp_compose.py` 和 `bash deploy/scripts/tests/run.sh`，在 server 下执行 `go test ./internal/config ./cmd/checkminiapps ./cmd/migrate`。前者仅解析临时合成环境，脚本测试替换所有外部调用。通过不等同真实主机、真实微信或真机验收。
