# Staging 初始化 Runbook（平台账号 / 测试园所 / 迁移账号）

> 适用：全新 staging，或需要幂等重置平台管理员、测试园所租户管理员与迁移账号时。
> 部署、证书、Nginx 与 Basic Auth 不在这里重复，见 [deployment.md](deployment.md) §1.0 / §1.1；
> 环境现状见 `docs/handoffs/2026-11-15-staging-bootstrap.md`。
>
> 本文所有口令只通过交互式 `read -rsp` 或环境变量传递，不进入命令行参数、shell 历史、文档、ticket 或聊天。
> 证据只记录非敏感 ID/状态：平台账号 id、`kindergarten_id`、`must_change_password`、migrate status 结果。

## 0. 约定

- **执行位置**：命令在 staging 服务器（`<staging-public-ip>`）上执行，使用工作流中该实例的受控部署账号 `ECS_USER`。由主机管理员准备专属目录，核对该账号可读取自身 0600 的 `deploy.env`、写入该环境的发布目录、执行 Docker 命令。勿为此放宽文件权限或另开 root SSH。
  非交互式执行（无 TTY）时，`read -rsp` 不可用，改用环境变量把口令注入远端 shell，同样不要写进命令行明文。
- **接口入口** 只从已核对的目标预发主机访问本机绑定的 API。共享和专属预发的外部域名、证书与访问限制单独按部署手册验证。不得拿共享测试域名初始化专属环境。
- **手机号分工（不得混用）**：
  - 平台管理员：用户名（不是手机号），下文默认 `ops`；
  - 测试园所租户管理员：`<tenant-admin-phone>`，专用；
  - 测试数据（幼儿 / 家长 / 教师）：另一组手机号。
- **`setadmin` 边界**：只用于上表的专用测试租户账号。对已有教师 / 家长手机号执行会重置其口令并追加 admin 角色。
- **手机号复用** 已有园所管理员角色会拒绝重复开通。已有非管理员可能复用用户、重置口令、要求首次改密并使旧会话失效。请提前核对全新专用测试号，不得依赖接口自动拦截。
- 步骤 2–6 建议在同一个 shell 会话执行；中途断开后需要重新执行步骤 3 获取平台 token。

日常使用 `docker-compose.yml` 和同目录 `.env`。旧的本地构建覆盖文件只用于隔离实验。全新实例按[部署手册](deployment.md) §1.0 先准备相互独立的预发实例和数据，使用当次已核准的候选镜像摘要。已有实例按[双端部署配置](../../deploy/config/miniapps.md#镜像摘要与旧站升级)核对本环境成功部署记录和原构建输出，不得把现有共享预发改接到专属环境。

在该账号的独立 Bash 中核对 `id -un`，导出核准的 `COMPOSE_FILE` 和 `IMAGE_DIGEST`，核对镜像和挂载。首次在 MySQL 与 Redis 健康后执行 §7.1–7.3，镜像预检完成后再做 §7.4，按部署手册部署并核对版本和链接后才开始 §1–6。环境或目标园不符均须停止。

```bash
set +x
cd /opt/kindergarten/staging || exit 1
[[ "${IMAGE_DIGEST:-}" =~ ^sha256:[0-9a-f]{64}$ ]] || exit 1
case "${COMPOSE_FILE:-}" in
  docker-compose.yml) CHANNEL=shared; PROFILE=shared-staging ;;
  docker-compose.yml:docker-compose.staging-dedicated.yml) CHANNEL=dedicated; PROFILE=staging ;;
  *) exit 1 ;;
esac
export COMPOSE_FILE IMAGE_DIGEST COMPOSE_PATH_SEPARATOR=:
dc() { docker compose "$@"; }
API=http://127.0.0.1:8081
stage_curl() { curl -q --noproxy '*' "$@"; }
```

## 1. Preflight

```bash
dc ps --format '{{.Service}} {{.State}} {{.Health}}'
# 期望：api / mysql / redis 均 running healthy

stage_curl -fsS "$API/ready" || exit 1; echo
# 期望：{"checks":{"mysql":"ok","redis":"ok"},"status":"ready"}
stage_curl -fsS "$API/health" || exit 1; echo

# 运行镜像必须包含两个初始化命令（2026-11-16 核查时旧镜像尚未包含）
IMG=$(dc config --format json | jq -er --arg d "$IMAGE_DIGEST" '.services.api.image | select(endswith("/kindergarten-server@" + $d))') || exit 1
EXPECTED_ID=$(docker image inspect -f '{{.Id}}' "$IMG") || exit 1
[[ $(docker inspect -f '{{.Image}}' kindergarten-api-staging) == "$EXPECTED_ID" ]] || exit 1
docker inspect kindergarten-api-staging | jq -e --arg p "$PROFILE" \
  '.[0].Config.Env | map(select(startswith("KINDERGARTEN_MINIAPP_PROFILE="))) == [("KINDERGARTEN_MINIAPP_PROFILE=" + $p)]' >/dev/null || exit 1
docker run --rm --pull never --entrypoint /bin/ls "$IMG" -l \
  /app/kindergarten-platformadmin /app/kindergarten-setadmin
# 期望：两个文件都存在。出现 No such file or directory 时先做 §1.1，再继续。
```

### 1.1 更新运行镜像（仅当 preflight 缺二进制）

日常预发遇到缺失时停止初始化。用[部署手册](deployment.md)的审批和摘要流程升级后，重新核对新版本和运行镜像。

#### 仅供隔离实验的历史做法

`server/Dockerfile` 已构建并复制 `kindergarten-platformadmin` / `kindergarten-setadmin` 到 `/app/`。
staging 上 Docker Hub 不可达，沿用现有「本地构建 → `docker save | gzip` → `ssh docker load`」流程：

```bash
# 开发机，仓库根目录
cd server
TAG="staging-$(date +%Y%m%d-%H%M)"
docker build -t "kindergarten-server:$TAG" .
docker save "kindergarten-server:$TAG" | gzip -9 | \
  ssh <ssh-user>@<staging-public-ip> 'gunzip | docker load'
```

服务器上先记录旧镜像 ID（回滚用），再把 `staging` 标签指到新镜像并重建 api 容器：

```bash
cd /opt/kindergarten/staging
docker inspect -f '{{.Image}}' kindergarten-api-staging   # 记下旧镜像 ID
docker tag kindergarten-server:<TAG> kindergarten-server:staging
dc up -d api
dc ps api
# 重新执行 §1 的二进制检查
```

> 上述本地构建与换标签仅适用于隔离实验。实验用覆盖文件须让 api、migrate 和 seedbase 使用同一目标镜像。日常环境按部署手册执行，不覆盖镜像来源。

## 2. 平台管理员：创建或重置

`platformadmin` 幂等：账号已存在时只重置口令并置 `status=1`，不会创建重复账号。
口令只从环境变量读取，`-e VAR` 由 compose 从当前 shell 透传，不进入命令行参数。

```bash
cd /opt/kindergarten/staging

read -r -p '平台管理员用户名（默认 ops）: ' PLATFORM_ADMIN_USERNAME
[ -n "$PLATFORM_ADMIN_USERNAME" ] || PLATFORM_ADMIN_USERNAME=ops
read -r -p '平台管理员显示名（默认 Ops）: ' PLATFORM_ADMIN_NAME
[ -n "$PLATFORM_ADMIN_NAME" ] || PLATFORM_ADMIN_NAME=Ops
read -rsp '平台管理员口令（至少 8 位，建议 16+ 位随机）: ' PLATFORM_ADMIN_PASSWORD; echo

export PLATFORM_ADMIN_USERNAME PLATFORM_ADMIN_NAME PLATFORM_ADMIN_PASSWORD
dc run --rm --pull never -e PLATFORM_ADMIN_USERNAME -e PLATFORM_ADMIN_NAME -e PLATFORM_ADMIN_PASSWORD \
  --entrypoint /app/kindergarten-platformadmin seedbase || { unset PLATFORM_ADMIN_PASSWORD; exit 1; }
unset PLATFORM_ADMIN_PASSWORD

# 期望输出二选一：
#   已创建平台账号 ops（id=<n>）
#   已重置平台账号 ops（id=<n>）
```

## 3. 目标预发平台登录

```bash
read -rsp '平台管理员用户名: ' PLATFORM_USER; echo
read -rsp '平台管理员口令: ' PLATFORM_PASS; echo

RESP=$(jq -n --arg u "$PLATFORM_USER" --rawfile p <(printf '%s' "$PLATFORM_PASS") \
    '{username:$u,password:$p}' \
  | stage_curl -sS -X POST "$API"/api/v1/platform/auth/login \
      -H 'Content-Type: application/json' --data-binary @-)

TOKEN=$(printf '%s' "$RESP" | jq -r '.data.token // empty')
if [ -z "$TOKEN" ]; then
  echo "平台登录失败：$(printf '%s' "$RESP" | jq -r '.message // "无响应"')"
  unset PLATFORM_PASS RESP
  exit 1
fi
printf '平台登录 OK：admin_id=%s\n' "$(printf '%s' "$RESP" | jq -r '.data.admin.id')"
unset PLATFORM_PASS RESP
# 不要打印 TOKEN；它只在当前 shell 中供步骤 4 使用。
```

## 4. 测试园所：查重 / 开通

先按名称查重。`keyword` 只匹配园所名与园长名。用专用合成数据，核对结果中园所 ID、名称、园长、状态和 `app_channel`。结果分页时必须查完，查询失败或无法判断时停止。

```bash
KG_NAME='staging 测试园'
KG_PRINCIPAL='测试园长'
TENANT_PHONE='<tenant-admin-phone>'
lookup_kg() {
  stage_curl -fsS -G -H @<(printf 'Authorization: Bearer %s\n' "$TOKEN") \
    --data-urlencode "keyword=$KG_NAME" --data-urlencode "page=${1:-1}" \
    "$API/api/v1/platform/kindergartens"
}
PAGE=1
NEW_GARDEN=0
lookup_kg "$PAGE" | jq -e '.data | {total, list: [.list[] | {id,name,principal,status,app_channel}]}' || exit 1
```

- 命中时核对是本次专用测试园，记录 `KG_ID` 和 `PAGE`，跳过开通，继续下方的归属检查。
- 确认未命中后再开通。名称 2–64 字符，园长 1–32 字符，使用全新专用号码。明确传入 `app_channel`，缺省为 `shared`。专属园开通后仍要独立登记、审核、发布和启用，不能由开通成功推定双端可用。

```bash
read -rsp '园长初始口令（至少 8 位，含大写、小写、数字）: ' TENANT_INIT_PASSWORD; echo

CREATE=$(jq -n --arg name "$KG_NAME" --arg principal "$KG_PRINCIPAL" \
    --arg channel "$CHANNEL" --arg phone "$TENANT_PHONE" \
    --rawfile password <(printf '%s' "$TENANT_INIT_PASSWORD") \
    '{name:$name,principal:$principal,phone:$phone,app_channel:$channel,admin_password:$password}' \
  | stage_curl -sS -X POST -H @<(printf 'Authorization: Bearer %s\n' "$TOKEN") \
      -H 'Content-Type: application/json' --data-binary @- "$API/api/v1/platform/kindergartens")

KG_ID=$(printf '%s' "$CREATE" | jq -r '.data.kindergarten_id // empty')
if [ -z "$KG_ID" ]; then
  echo "开通失败。若为 409，请核实该账号是否已有园所管理员角色。"
  unset TENANT_INIT_PASSWORD CREATE
  exit 1
fi
printf 'kindergarten_id=%s must_change_password=%s\n' "$KG_ID" \
  "$(printf '%s' "$CREATE" | jq -r '.data.must_change_password')"
printf '%s' "$CREATE" | jq -e '.data.must_change_password == true' >/dev/null || exit 1
NEW_GARDEN=1
unset TENANT_INIT_PASSWORD CREATE
```

新建或复用均须重新核查归属。若目标未出现在当前页，先复查分页和实际记录，不要重复开通。

```bash
[[ ${KG_ID:-} =~ ^[1-9][0-9]*$ ]] || exit 1
lookup_kg "$PAGE" | jq -e --arg id "$KG_ID" --arg c "$CHANNEL" \
  --arg name "$KG_NAME" --arg principal "$KG_PRINCIPAL" \
  '[.data.list[] | select((.id|tostring)==$id and .app_channel==$c and
    .name==$name and .principal==$principal)] | length == 1' >/dev/null || exit 1
```

## 5. 可选的租户管理员口令重置

新园开通已创建管理账号。正常验收直接用开通时的口令做 §6。只有确需重置并已再次核对同园、同人、专用测试号时才执行下列命令。`setadmin` 可能重置口令、移动管理员归属、清理其他园的管理员关联并赋予超级管理员权限。存在旧园关联或隶属不明时停止。它不替代 §4 的开通和首次改密标记。

```bash
cd /opt/kindergarten/staging

read -rsp '租户管理员口令（至少 8 位，含大写、小写、数字）: ' SETADMIN_PASSWORD; echo
export SETADMIN_PASSWORD
dc run --rm --pull never -e SETADMIN_PASSWORD --entrypoint /app/kindergarten-setadmin seedbase \
  -phone "$TENANT_PHONE" -kg "$KG_ID" || { unset SETADMIN_PASSWORD; exit 1; }
unset SETADMIN_PASSWORD

# 期望输出：租户管理员就绪：user_id=<n> phone=<phone> kindergarten_id=<id> 用户已创建|已更新 角色已创建|已更新
# 园所不存在或已软删除时命令失败并打印：园所不存在: id=<id>（不存在或已删除）
```

## 6. 租户登录 + 首次改密

```bash
LOGIN_PHONE=${TENANT_PHONE:?}
check_tenant() {
  jq -e --arg id "${KG_ID:?}" '
    .data as $d | ($d.token | type == "string" and length > 0)
    and ($d.user.id | type == "number" and . > 0)
    and ($d.user.must_change_password | type == "boolean")
    and ([$d.user.roles[] | select(.role=="admin") | .kindergarten_id | tostring] == [$id])
  ' >/dev/null
}
read -rsp '租户管理员当前口令: ' TENANT_PASS; echo

LOGIN=$(jq -n --arg p "$LOGIN_PHONE" --rawfile pw <(printf '%s' "$TENANT_PASS") \
    '{phone:$p,password:$pw}' \
  | stage_curl -sS -X POST "$API"/api/v1/auth/login/password \
      -H 'Content-Type: application/json' --data-binary @-)

printf '%s' "$LOGIN" | check_tenant || { unset TENANT_PASS LOGIN; exit 1; }
LOGIN_ID=$(printf '%s' "$LOGIN" | jq -r '.data.user.id')
TENANT_TOKEN=$(printf '%s' "$LOGIN" | jq -r '.data.token')
FIRST_LOGIN=$(printf '%s' "$LOGIN" | jq -r '.data.user.must_change_password')
printf '租户归属核对通过，must_change_password=%s\n' "$FIRST_LOGIN"
if [[ $FIRST_LOGIN == false ]]; then
  unset TENANT_PASS LOGIN TENANT_TOKEN
  [[ $NEW_GARDEN == 0 ]] || exit 1
fi
```

新园首次登录必须要求改密。已有测试账号返回 `false` 时跳过本段。仅在确认归属且 `FIRST_LOGIN=true` 时改密，并用新口令核对同一账号、同一园所。

```bash
[[ ${FIRST_LOGIN:-} == true ]] || exit 1
read -rsp '租户新口令（至少 8 位，含大写、小写、数字）: ' NEW_PASS; echo

CHANGE=$(jq -n --rawfile o <(printf '%s' "$TENANT_PASS") --rawfile n <(printf '%s' "$NEW_PASS") \
    '{old_password:$o,new_password:$n}' \
  | stage_curl -sS -X PUT -H @<(printf 'Authorization: Bearer %s\n' "$TENANT_TOKEN") \
      -H 'Content-Type: application/json' --data-binary @- \
      "$API"/api/v1/common/user/password)
if ! printf '%s' "$CHANGE" | jq -e '.code == 0' >/dev/null 2>&1; then
  echo "改密失败：$(printf '%s' "$CHANGE" | jq -r '.message // "无响应"')"
  unset TENANT_PASS NEW_PASS LOGIN CHANGE TENANT_TOKEN
  exit 1
fi

RELOGIN=$(jq -n --arg p "$LOGIN_PHONE" --rawfile pw <(printf '%s' "$NEW_PASS") \
    '{phone:$p,password:$pw}' \
  | stage_curl -sS -X POST "$API"/api/v1/auth/login/password \
      -H 'Content-Type: application/json' --data-binary @-)
if ! printf '%s' "$RELOGIN" | check_tenant ||
   ! printf '%s' "$RELOGIN" | jq -e --arg id "$LOGIN_ID" \
    '(.data.user.id|tostring) == $id and .data.user.must_change_password == false' >/dev/null; then
  echo "改密后重登校验失败：$(printf '%s' "$RELOGIN" | jq -r '.message // "无响应"')"
  unset TENANT_PASS NEW_PASS LOGIN CHANGE RELOGIN TENANT_TOKEN
  exit 1
fi
echo '首次改密 OK：must_change_password=false'
unset TENANT_PASS NEW_PASS LOGIN CHANGE RELOGIN TENANT_TOKEN
```

## 7. staging 独立迁移账号与 quoted DSN

只适用于全新或已核实归属的预发主机。首次按[部署手册](deployment.md) §1.0 的顺序执行，已有实例安排维护窗口，暂停并发发布、回退、调度变更和手动迁移。操作前确认可恢复的备份，核对当前数据库和文件选择。每段失败立即停止，禁止使用生产 RDS 账号。

### 7.1 核对预发文件、分权账号和迁移连接

在受控工作站将**同一候选提交**的 `deploy/scripts/staging-migration-env.sh`、`deploy/scripts/staging-app-db.sh` 和 `deploy/scripts/deploy.sh` 通过 SSH 传至预发主机上部署账号的私有目录 `$HOME/kindergarten-tools/`，与本地逐一核对 SHA-256。服务器无需仓库。确认 `/etc/kindergarten/staging` 仅受控部署账号与系统管理员可写，在 §0 的独立 Bash 中执行。

`check` 只检查文件。仅首次安装可缺少 `deploy.env`。专属预发已有文件须显式选择专属叠加文件。缺项先核实环境，禁止靠重置操作转换实例。只接受空行、注释、普通变量赋值和可选的 `export`。重复关键字段、复杂 shell 语法、链接或权限异常必须先人工处理。保留旧文件和不相关字段，禁止输出文件内容。

```bash
set +x
unset KINDERGARTEN_DEPLOY_ENV KINDERGARTEN_ROOT MIGRATE_MYSQL_DSN
tool="$HOME/kindergarten-tools/staging-migration-env.sh"
cd /opt/kindergarten/staging || exit 1
exec 9< . || exit 1
flock -n 9 || exit 1
bash "$tool" check "${COMPOSE_FILE:?}" </dev/null || exit 1
```

**应用账号先于迁移账号核验。** 本节只操作已选定的独立预发实例。新装主机先核对 `app.ini` 的 `[mysql] dsn` 指向本实例的 `mysql:3306/kindergarten`，账号固定 `kg_app`。使用口令管理器生成 24 至 32 个随机字节，编码为 48 至 64 位十六进制字符并按原样写入受限配置。不要复用 root 或迁移账号口令。已部署实例保留原口令。若原应用账号名、授权来源或连接目标不同，停止并由数据库管理员单独核对实际账号，不能用一个闲置的 `kg_app` 代替。

只有从零建库的隔离预发实例，才在安装前按下列条件采用 [新装示例](../../deploy/.env.example) 中的 `STAGING_MYSQL_TRUST_FUNCTION_CREATORS=1`。

- 实例独占、无复制及其他使用者。保留二进制日志与行模式，只有受控的本库迁移账号可建触发器。该选项影响整个 MySQL 实例的例程与触发器准入，须由管理员在建库前核准并持续维护。第 17 版的两个审计保护触发器需要这个条件。见 [MySQL 8.0 日志限制](https://dev.mysql.com/doc/refman/8.0/en/stored-programs-logging.html)。
- 存量 `.env` 不追加这项，未指定时按关闭处理。变更既有模板前核对当前持久化参数和重建影响。生产、共用数据库或有复制的拓扑不适用。条件不符就停止，禁止临时改全局参数、停日志或给迁移账号授权 `SUPER`。
- 新卷仅由镜像创建库和本地管理员。模板不再传 `MYSQL_USER`、`MYSQL_PASSWORD`，避免[镜像自动授予整库权限](https://dev.mysql.com/doc/refman/8.0/en/docker-mysql-more-topics.html)。旧变量不会修正旧卷权限。存量库只运行 `check`，多权、别名账号或权限不符时保持停发，由管理员在单独窗口备份并核准收敛方案。不得删除数据卷来重置权限。

在刚才已持有目录锁的 shell 加载核过摘要的助手。通过标准输入传入口令，脚本只在当前预发 MySQL 容器内经本地套接字执行。

```bash
app_tool="$HOME/kindergarten-tools/staging-app-db.sh"
[[ -s "$app_tool" && -f "$app_tool" && ! -L "$app_tool" ]] || exit 1
app_script=$(cat "$app_tool") || exit 1
[[ -n "$app_script" ]] || exit 1
staging_app() {
  dc exec -T mysql bash -c "$app_script" staging-app-db "$1"
}
```

**仅首次空库**，复核无其他业务和已有账号，输入与本实例 `app.ini` 相同的应用口令。已存在的账号不会被重设。若中断，保留现场核查账号及权限，禁止直接重试创建。

```bash
(
  set +x
  set -o pipefail
  IFS= read -rs -p '本实例新建 kg_app 的口令: ' app_pw </dev/tty || exit 1
  printf '\n' >&2
  printf '%s\n' "$app_pw" | staging_app create
) || exit 1
```

**所有预发实例**，须另行确认应用确实使用该账号，核查输出为 `DML only`，随后再准备迁移账号。助手只认可单一未锁定的 `kg_app`、本库增删改查，拒绝多余授权。它不读取应用配置、不验证应用口令，§7.4 先用候选 API 配置只读验证实际连接和授权，再允许查询迁移状态，发布后复核就绪与业务读写。

```bash
staging_app check </dev/null || exit 1
unset app_script
unset -f staging_app
```

**仅核查旧卷的操作到此结束。** 退出这次维护用的独立 shell，释放目录锁。下段会创建或轮换迁移账号，只有首次安装或经批准的迁移账号维护才继续。在同一持锁 shell 中执行，结束后立即完成 §7.2–7.4。中途失败须按 §7.2 处理。

```bash
set -o pipefail
MIGRATE_PW=$(openssl rand -base64 48 | tr -dc 'A-Za-z0-9') || exit 1
MIGRATE_PW=${MIGRATE_PW:0:24}
[[ $MIGRATE_PW =~ ^[A-Za-z0-9]{24}$ ]] || exit 1
printf "CREATE USER IF NOT EXISTS 'kg_migrate'@'%%' IDENTIFIED BY '%s';\nALTER USER 'kg_migrate'@'%%' IDENTIFIED BY '%s';\nGRANT ALL PRIVILEGES ON \`kindergarten\`.* TO 'kg_migrate'@'%%';\n" \
  "$MIGRATE_PW" "$MIGRATE_PW" \
  | dc exec -T mysql sh -c 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot' || exit 1
```

### 7.2 保留同一预发实例的配置

在刚才的 shell 继续。密码经标准输入传入工具。它复查目标，在同目录建立受限临时文件和已有文件的独立备份，替换单引号包裹的迁移 DSN，最后原子更名。密钥和备份均为 0600。首次安装按选定类型写入配置，共享预发省略 `COMPOSE_FILE`。

```bash
printf '%s\n' "$MIGRATE_PW" | bash "$tool" write "${COMPOSE_FILE:?}" || exit 1
unset MIGRATE_PW
```

改密和换文件跨两个系统。若改密已执行而写入或后续检查失败，保持停发，核对备份中的非密配置和实例归属，修正原因后重做 §7.1 的核查和迁移账号维护及 §7.2–7.4。已创建的应用账号只做检查，不重复创建。只恢复旧文件无法恢复数据库口令。

### 7.3 核对手动命令与发布脚本的输入

迁移 DSN 以受保护的 `deploy.env` 为准，手动命令按 §7.4 在子 shell 导入。不要把新口令复制到项目 `.env`，不要在命令行传 DSN。已有 `.env` 如包含旧 DSN，先核对其他使用者和迁移计划，不得直接依赖旧值。只在已验证的 部署账号管理文件上执行 `source`。

```bash
check_migration_env() (
  set -eu
  readonly wanted=${COMPOSE_FILE:?} digest=${IMAGE_DIGEST:?}
  unset COMPOSE_FILE MIGRATE_MYSQL_DSN
  set -a
  . /etc/kindergarten/staging/deploy.env
  set +a
  [[ ${COMPOSE_FILE:-docker-compose.yml} == "$wanted" && -n ${MIGRATE_MYSQL_DSN:-} ]] || exit 2
  export IMAGE_DIGEST="$digest" COMPOSE_FILE="$wanted" COMPOSE_PATH_SEPARATOR=:
  if [[ ${1:-} == status ]]; then
    # §7.1 已用描述符 9 锁定部署根目录。只复用本次锁，禁止重新打开。
    [[ . -ef /proc/self/fd/9 ]] && flock -n 9 || exit 1
    DEPLOY_VALIDATE_ONLY=compose bash "$HOME/kindergarten-tools/deploy.sh" staging dry-run /nonexistent "$digest" || exit 1
    docker compose run --rm --no-deps --pull never \
      --entrypoint /app/kindergarten-check-miniapps api staging --verify-database </dev/null || exit 1
    docker compose --profile migrate run --rm --no-deps --pull never \
      --entrypoint /app/kindergarten-migrate migrate -verify-target status </dev/null
  fi
)
bash "$tool" check "${COMPOSE_FILE:?}" </dev/null || exit 1
check_migration_env || exit 1
```

### 7.4 验证配置与迁移状态

项目锁定的 goose v3.24.3 在 `status` 时调用 `EnsureDBVersionContext`。首跑可能创建版本表并写入初始版本。未获准写元数据时只做配置检查，不执行 `status`，不能记为迁移前置通过。首次安装在此之前先执行[部署手册](deployment.md) §1.0 的候选镜像预检，已有站点核对本机相同摘要的镜像及预检结果。不要在没有备份和审批的情况下执行迁移。

```bash
DEPLOY_VALIDATE_ONLY=1 bash "$HOME/kindergarten-tools/deploy.sh" staging dry-run /nonexistent || exit 1
# 期望输出包含 deploy env validation OK 及核准的 COMPOSE_FILE，不输出 DSN。
# 从 §7.1 至此保持同一 shell 和目录锁。
cd /opt/kindergarten/staging || exit 1
check_migration_env status || exit 1
# 期望成功返回 goose 版本列表。全新空库必须先获准初始化 goose 元数据。
exec 9<&-
```

静态配置检查不访问静态包、不启动容器。状态命令先用候选 API 容器核对实际应用连接和权限，再用迁移账号连接同一目标，不执行业务迁移。未确认账号、配置和实际连接均一致时保持停发。

## 8. 清理

```bash
unset TOKEN PLATFORM_USER PLATFORM_PASS PLATFORM_ADMIN_PASSWORD SETADMIN_PASSWORD \
      TENANT_INIT_PASSWORD TENANT_PASS NEW_PASS TENANT_TOKEN LOGIN RESP CREATE CHANGE RELOGIN \
      MIGRATE_PW MIGRATE_MYSQL_DSN IMG EXPECTED_ID IMAGE_DIGEST COMPOSE_FILE COMPOSE_PATH_SEPARATOR API PROFILE CHANNEL 2>/dev/null || true
```

- 关闭 SSH 会话。若口令曾出现在屏幕、日志或聊天里，立即重跑步骤 2 / 5 重置，不要只删记录。
- 不要把 `TOKEN`、口令、DSN 明文写进 ticket 或 PR；证据只保留 §9 的 ID/状态。

## 9. 验收清单（证据只用非敏感字段）

- [ ] Preflight：`api / mysql / redis` healthy，`/ready` 为 `ready`，镜像含两个二进制。
- [ ] 平台管理员：输出「已创建 / 已重置平台账号」，记录 `id`（不记录口令）。
- [ ] 平台登录：`data.token` 非空，记录 `data.admin.id`。
- [ ] 测试园所核对 `kindergarten_id` 与 `app_channel`。全新环境 `must_change_password=true`。
- [ ] 如有租户管理员重置，单独核对 `setadmin` 输出 `user_id` / `kindergarten_id` / 用户与角色动作。
- [ ] 租户登录：记录 `must_change_password`（全新环境应为 `true`）。
- [ ] 首次改密：`PUT /common/user/password` 返回 `code=0`，新口令重登
      `must_change_password=false`。
- [ ] `kg_app` 只具备本库四项 DML 权限，实际 API 配置与连接已核实。新卷迁移 17 两个触发器已核验。
- [ ] `deploy.env`：DSN 校验输出 `OK`，不含 `CHANGE_ME`，权限 `0600`；`migrate status` 成功。
- [ ] 本机 shell 已 `unset` 口令与 token，临时文件已删除。

## 10. 故障排查

| 现象 | 排查 |
|---|---|
| `platformadmin` 报 `必须设置 PLATFORM_ADMIN_USERNAME 与 PLATFORM_ADMIN_PASSWORD` | `read` 读到了空值，或 `-e` 变量没有 export；重做步骤 2，确认 `export` 后变量非空 |
| `platformadmin` 报 `PLATFORM_ADMIN_PASSWORD 至少 8 位` | 口令长度不足；换长口令重跑 |
| 平台登录 401 | 用户名 / 口令错误；先重跑步骤 2 重置，再登录 |
| 开通返回 `409` | 核对已有管理员归属。使用专用新测试号，或复用已确认同一归属和类型的测试园 |
| 开通返回 `422` | 名称 / 园长长度或 `admin_password` 强度不满足；按步骤 4 的约束修正 |
| `setadmin` 报 `园所不存在` | `-kg` 与真实 `kindergarten_id` 不一致，或园所已软删除；重新查重获取 ID |
| 租户登录 403「该账号无管理后台权限」 | 核查账号状态、园所和角色。先确认身份和授权，不能直接强制改绑 |
| `deploy.sh` 退出码 2 | DSN 缺失 / 含空白 / 缺 `@tcp(` / 缺 `parseTime=True` / 仍含 `CHANGE_ME`；按提示检查单引号与截断 |
| `migrate status` 报 `Access denied` | `kg_migrate` 未创建、口令与 DSN 不一致，或 `deploy.env` 没有被 source 到 |
| `migrate` 报 DDL 权限不足 | `kg_migrate` 没有该库的 `ALL PRIVILEGES`；重跑 7.1 的 GRANT |
| `docker run ... /app/kindergarten-platformadmin` 不存在 | 停止初始化，按 §1.1 核对并升级 |
