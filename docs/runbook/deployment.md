# 部署 Runbook

配套设计：[部署架构](../deployment-architecture.md)；决策：[ADR-0007 ~ ADR-0010](../adr/)。
官网是纯静态站，可独立于后端发布：见 [官网发布 Runbook](website-launch.md)。

> **当前阶段（2026-11-15）**：只落地了 staging；§1–§5 是 prod 目标流程，尚未启用。staging 实际步骤见 §1.0，访问门禁见 §1.1，详细状态见 `docs/handoffs/2026-11-15-staging-bootstrap.md`。
> 本文中的服务器 IP、bucket 名等已脱敏为占位符；真实值见运维私密记录，占位符约定见 `docs/handoffs/README.md`。

## 0. 约定与前置

| 项 | 值 |
|---|---|
| 生产域名 | `api.nurtureplanet.cn`、`admin.nurtureplanet.cn`、`www.nurtureplanet.cn`（apex 301 → `www`）；**未创建** |
| 预发域名 | `test-api.nurtureplanet.cn`、`test-admin.nurtureplanet.cn`、`test-www.nurtureplanet.cn` |
| 生产 API 端口 | ECS 本机 `127.0.0.1:8080`（未启用） |
| 预发 API 端口 | ECS 本机 `127.0.0.1:8081` |
| 当前服务器 | A `np-staging` `<staging-public-ip>`（staging）；B `np-idle` `<idle-public-ip>`（闲置） |
| 目录 | `/opt/kindergarten/{prod,staging}`；当前只有 `staging` |
| 配置 | `/etc/kindergarten/{prod,staging}/app.ini`（0600）；当前只有 `staging` |
| 部署密钥 | `/etc/kindergarten/{prod,staging}/deploy.env`（0600，含 `MIGRATE_MYSQL_DSN`） |

前置条件（缺一不可）：

1. 域名已完成 ICP 备案，DNS 指向 ECS EIP；`www` / `test-www` 也要有 A 记录。
2. 证书 SAN 覆盖 `api` / `admin` / `test-api` / `test-admin` / `www` / `test-www`（以及 apex）；少一个主机名会让对应的 server block 握手失败。
3. 两个小程序后台已配置 request / upload / download 合法域名（`api` 与 `test-api`）。
4. GitHub Environments `staging`、`production` 已配置 Secrets；`production` 已配置 required reviewer。
5. ECS 已安装 Docker + Compose 插件、Nginx、curl。按[镜像摘要与旧站升级](../../deploy/config/miniapps.md#镜像摘要与旧站升级)核对脚本依赖、主机模板及版本记录。安全组仅开 80/443，SSH 限管理员 IP。
6. RDS 已创建 `kg_app`（DML）与 `kg_migrate`（DDL）账号；`kg_migrate` 凭据只放在 `deploy.env` 与 GitHub Secrets。

## 1.0 staging 首次部署（2026-11-15 实际）

> 详细状态与待办见 `docs/handoffs/2026-11-15-staging-bootstrap.md`。以下为当前 staging 的实际流程；prod 尚未使用。
> 平台管理员、测试园所与 `kg_migrate` 账号的初始化/幂等重置步骤见
> [staging-initialization.md](staging-initialization.md)。

1. **DNS**：`test-api` / `test-admin` / `test-www` → `<staging-public-ip>`，TTL 600。解析线路必须是「默认」或额外加「境外」，否则 Let's Encrypt 会看到 NXDOMAIN。
2. **安全组**：A（`sg-np-staging`）开放 80/443，22 限管理员 IP；B（`sg-np-idle`）只开 22。
3. **安装**：Docker 24 + Compose、Nginx 1.30、acme.sh 3.1.5、jq/curl/git/rsync/httpd-tools。
4. **配置**：`/etc/kindergarten/staging/app.ini`（0600）。MySQL/Redis 指向 compose 服务名。共享与专属预发分别按[双端部署配置](../../deploy/config/miniapps.md)准备。
5. **首次预发准备**。在全新隔离环境按[双端部署配置](../../deploy/config/miniapps.md)安装主文件和同目录 `.env`。在部署目录的独立 shell 导出本次候选的 `IMAGE_DIGEST` 和 `COMPOSE_FILE`。共享预发选 `docker-compose.yml`，专属预发选 `docker-compose.yml:docker-compose.staging-dedicated.yml`，后者同时写入该实例的 `deploy.env`。不得复用共享站的库、缓存或挂载。

   启动前先按[预发初始化 §7.1](staging-initialization.md)核准全新独立实例的二进制日志策略及应用账号配置。保留日志，使用行模式，只允许本库迁移账号执行受控迁移。不能将新装示例覆盖已有环境。确认本机已备妥 MySQL、Redis 镜像，执行 `docker compose up -d --pull never mysql redis`，等待两者健康。按[预发初始化](staging-initialization.md) §0 定义 `dc`，先做 §7.1–7.3，先创建并核查应用账号的四项 DML，再准备独立迁移账号，核对两份 DSN 和文件选择。核对 API、迁移与种子均指向已推送的同一核准镜像 `ghcr.io/<github-owner>/kindergarten-server@<摘要>`。执行下列预检，仅在本地缺失时按摘要拉取该服务镜像。通过后再执行 §7.4 的配置校验和 `migrate status`。任一步失败均停止。

   ```bash
   docker compose run --rm --pull missing --no-deps --entrypoint /app/kindergarten-check-miniapps api staging || exit 1
   ```

6. **部署与核验**。将本次版本、管理端预发包和同一摘要交给 `deploy.sh staging`，由脚本完成预检、迁移、种子、API 就绪检查和管理端切换。核对运行镜像、`.current_tag`、`.release-images/<tag>` 及 `admin/current` 实际指向的 `admin/releases/<tag>`，不要再解压覆盖。官网按[独立流程](website-launch.md)发布。完成下述证书、访问门禁和探针检查后，再按[预发初始化](staging-initialization.md) §1–6 核验服务并初始化测试账号与园所。

   > **构建即检查（管理端）**：`npm run generate` 的 `postgenerate` 会自动执行
   > `node scripts/check-admin-static.mjs .output/public`，校验 `index.html`、
   > `_nuxt` 下的 JS/CSS、远程字体（`fonts.googleapis.com` / `fonts.gstatic.com`）
   > 与 `localhost` / `127.0.0.1` 地址（仅放行 axios 浏览器适配器的兜底表达式，见脚本白名单）；
   > 任一命中即构建失败，并打印规则与命中文件。
   > 通过后日志末尾打印入口、资源数与体积摘要。CI 与 release 流水线都跑
   > `npm run generate`，因此无需额外步骤；打包/上传前也不必再人工抽查产物内容。
   >
   > **构建期环境变量**：`NUXT_PUBLIC_SITE_URL` 决定管理端同意页链接的官网地址，
   > 未注入时回退到生产默认值 `https://www.nurtureplanet.cn`（`admin/nuxt.config.ts`）；
   > staging 若需指向 `test-www`，构建时注入
   > `NUXT_PUBLIC_SITE_URL=https://test-www.nurtureplanet.cn`。生产留空即用默认值。
   > `NUXT_PUBLIC_API_BASE` 同理，默认同源 `/api/v1`。
7. **证书**：
   ```bash
   /root/.acme.sh/acme.sh --issue --server letsencrypt \
     -d test-api.nurtureplanet.cn -d test-admin.nurtureplanet.cn -d test-www.nurtureplanet.cn \
     -w /var/www/acme --keylength 2048 --request-v4
   /root/.acme.sh/acme.sh --install-cert -d test-api.nurtureplanet.cn \
     --key-file /etc/nginx/ssl/nurtureplanet.cn/privkey.pem \
     --fullchain-file /etc/nginx/ssl/nurtureplanet.cn/fullchain.pem \
     --reloadcmd "systemctl reload nginx"
   ```
   `ACME_USE_IPV4_REQUESTS=1` 必须保留（服务器 IPv6 出口不通）。
8. **验证**：`curl -s https://test-api.nurtureplanet.cn/ready`、`https://test-admin.nurtureplanet.cn/`、`https://test-www.nurtureplanet.cn/`（按 §1.1 核对实际门禁配置，`/privacy`、`/minor` 与 `/terms` 应匿名可访问）。

> 早期 staging 使用本地构建传镜像。当前标签流水线发布到 GHCR，实际部署前应以目标环境的 Compose 配置和镜像摘要为准。

## 1.1 staging 访问门禁（test-admin / test-www Basic Auth，2026-11-15）

对应 ticket #53。门禁只作用于 staging 的两个静态站点；`test-api` 保持公开（微信测试包匿名调用）。

| 站点 | 需要凭据 | 匿名可用 |
|---|---|---|
| `test-admin` | `/`、`/_nuxt/`（SPA 页面与静态资源） | `/api/v1/`、`/health`、`/ready`、`/.well-known/acme-challenge/` |
| `test-www` | 未列出的页面 | `/privacy`、`/minor`、`/terms`、`/_nuxt/`、`/screens/`、`/brand/`、常见静态文件、`/404.html`、`/api/v1/`、`/health`、`/ready`、`/.well-known/acme-challenge/` |
| `test-api` | 无 | 全部 |

- 两个 staging 站点共用一份 realm（`Kindergarten staging`）与一份 htpasswd，用户名固定 `staging`；口令只在服务器生成。
- 生产 `admin` / `www` 不启用门禁（模板中只在 staging 两个 server 块加了指令；生产是否启用另行决策）。

> **test-www 匿名豁免范围（对 #53 US4 的有意偏离）**：test-www 与生产共用同一份官网静态产物。
> 官网 `/privacy`、`/minor`、`/terms` 三份协议及其引用的 `/_nuxt/`、`/brand/`
> （以及 `screens/` 图片、字体等常见静态文件）必须匿名可读。家长端内嵌正文须另外核对。
> `/404.html` 也必须匿名：匿名请求在政策页缺失时会走 `error_page 404`，若被门禁拦成 401
> 就看不到真正的 404。`/api/v1/`、`/health`、`/ready` 在该 host 显式 `return 404`
> （官网静态站没有后端），保持匿名是为了将来接入后端时不被门禁拦截。**除上表列出的路径外，
> 其余页面一律需要凭据。**

### 1.1.1 凭据文件（只在服务器）

| 项 | 值 |
|---|---|
| htpasswd | `/etc/nginx/htpasswd/kindergarten-staging`（**`0640 root:nginx`**） |
| 口令备份 | `/root/kindergarten-staging-basic-auth.txt`（`0600 root:root`） |
| 仓库 | 不含任何凭据；不要把 htpasswd 或口令写进仓库、ticket 或聊天 |

> 必须是 `0640 root:nginx`：Nginx worker 以 `nginx` 用户读 htpasswd，`0600 root:root` 会让所有带凭据的请求返回 **500**（`error.log` 报 `open() ... failed (13: Permission denied)`）。目录 `/etc/nginx/htpasswd` 为 `0755 root:root`。已在 nginx 1.30.4 上实测。

### 1.1.2 首次创建

```bash
sudo install -d -m 0755 /etc/nginx/htpasswd
PW="$(openssl rand -base64 24)"
sudo htpasswd -bc /etc/nginx/htpasswd/kindergarten-staging staging "$PW"
sudo chown root:nginx /etc/nginx/htpasswd/kindergarten-staging
sudo chmod 640 /etc/nginx/htpasswd/kindergarten-staging
printf 'sites: test-admin.nurtureplanet.cn, test-www.nurtureplanet.cn\nusername: staging\npassword: %s\n' "$PW" \
  | sudo tee /root/kindergarten-staging-basic-auth.txt >/dev/null
sudo chmod 600 /root/kindergarten-staging-basic-auth.txt
unset PW
```

### 1.1.3 同步 Nginx

线上 staging 使用 staging 专用配置 `/etc/nginx/conf.d/kindergarten-staging.conf`；仓库模板 `deploy/nginx/kindergarten.conf.tmpl` 的 staging server 块保持同一套指令。只改 auth 相关指令时可直接编辑线上 conf，**改动前必须备份**：

```bash
sudo cp -a /etc/nginx/conf.d/kindergarten-staging.conf \
  /etc/nginx/conf.d/kindergarten-staging.conf.bak-$(date +%Y%m%d-%H%M)
sudo nginx -t && sudo systemctl reload nginx
```

`nginx -t` 失败时立即用备份恢复并 reload。渲染模板（新环境/整文件替换）用：

```bash
sudo envsubst '$DOMAIN' < deploy/nginx/kindergarten.conf.tmpl > /etc/nginx/conf.d/kindergarten.conf
```

### 1.1.4 验证

先做结构化契约检查（无需服务器，纯模板断言）：

```bash
node scripts/check-nginx-staging-auth.mjs
# 期望：OK ...；staging 的 test-admin / test-www 含 auth_basic，
#       prod admin / www / apex 与 test-api 不含，80 端口块仅 ACME + 301
```

口令从服务器文件读取，不要贴进命令历史或聊天：

```bash
PW="$(sudo sed -n 's/^password: //p' /root/kindergarten-staging-basic-auth.txt)"

# 无凭据 / 错误凭据 → 401；正确凭据 → 200
curl -sI https://test-admin.nurtureplanet.cn/ -o /dev/null -w '%{http_code}\n'                      # 401
curl -sI -u staging:wrong https://test-admin.nurtureplanet.cn/ -o /dev/null -w '%{http_code}\n'     # 401
curl -sI -u "staging:$PW" https://test-admin.nurtureplanet.cn/ -o /dev/null -w '%{http_code}\n'     # 200
curl -sI -u "staging:$PW" https://test-admin.nurtureplanet.cn/_nuxt/ -o /dev/null -w '%{http_code}\n'

# _nuxt 长缓存：取首页引用的第一个 JS 资源，确认 Cache-Control 含 immutable
ASSET="$(curl -s -u "staging:$PW" https://test-admin.nurtureplanet.cn/ | grep -o '/_nuxt/[^"]*\.js' | head -1)"
echo "$ASSET"
curl -sI -u "staging:$PW" "https://test-admin.nurtureplanet.cn$ASSET" | grep -i '^cache-control'
# 期望：cache-control 含 "public, immutable"（expires 另会生成 max-age）

# 401 必须带 WWW-Authenticate
curl -sI https://test-admin.nurtureplanet.cn/ | grep -i '^www-authenticate'

# test-www：同一套凭据；政策页与静态资源匿名可用
curl -sI https://test-www.nurtureplanet.cn/ -o /dev/null -w '%{http_code}\n'                        # 401
curl -sI -u "staging:$PW" https://test-www.nurtureplanet.cn/ -o /dev/null -w '%{http_code}\n'       # 200
curl -sI https://test-www.nurtureplanet.cn/privacy -o /dev/null -w '%{http_code}\n'                 # 200
curl -sI https://test-www.nurtureplanet.cn/minor -o /dev/null -w '%{http_code}\n'                   # 200
curl -sI https://test-www.nurtureplanet.cn/terms -o /dev/null -w '%{http_code}\n'                   # 200

# 不受影响：API / 健康检查 / ACME
curl -fsS https://test-api.nurtureplanet.cn/health -o /dev/null -w '%{http_code}\n'                 # 200
curl -sI https://test-admin.nurtureplanet.cn/api/v1/system/status -o /dev/null -w '%{http_code}\n'  # 非 401
curl -sI https://test-admin.nurtureplanet.cn/.well-known/acme-challenge/<file> -o /dev/null -w '%{http_code}\n'  # 非 401
unset PW
```

浏览器验收：带凭据打开 `test-admin`，确认登录页与 `_nuxt` 资源加载正常，刷新深链接仍返回 SPA；官网首页同样带凭据打开。

### 1.1.5 轮换

不改应用代码，重写 htpasswd 后 reload 即可：

```bash
PW="$(openssl rand -base64 24)"
sudo htpasswd -bc /etc/nginx/htpasswd/kindergarten-staging staging "$PW"
sudo chown root:nginx /etc/nginx/htpasswd/kindergarten-staging
sudo chmod 640 /etc/nginx/htpasswd/kindergarten-staging
printf 'sites: test-admin.nurtureplanet.cn, test-www.nurtureplanet.cn\nusername: staging\npassword: %s\n' "$PW" \
  | sudo tee /root/kindergarten-staging-basic-auth.txt >/dev/null
sudo chmod 600 /root/kindergarten-staging-basic-auth.txt
unset PW
sudo nginx -t && sudo systemctl reload nginx
```

- `htpasswd -c` 会覆盖整份文件；`-b` 把口令放进进程参数，只能在服务器本机执行，不要写进脚本仓库。
- 轮换后必须通知所有 staging 使用者，否则他们下次访问会看到 401。
- 不要重启应用容器：Basic Auth 完全在 Nginx 层。

### 1.1.6 回滚 / 临时关闭

```bash
sudo cp -a /etc/nginx/conf.d/kindergarten-staging.conf.bak-<时间戳> \
  /etc/nginx/conf.d/kindergarten-staging.conf
sudo nginx -t && sudo systemctl reload nginx
```

只临时关闭：删掉两个 staging server 块中的 `auth_basic` / `auth_basic_user_file` 后 reload；保留 htpasswd 与口令文件，恢复时无需重新生成。

## 1. 首次部署

> 以下为生产操作指引，不证明生产环境已通过验收。首次部署应保持业务入口关闭。若已有旧 API，须在执行 00024 或 00025 前隔离旧流量，确保旧实例无法继续按旧共享规则读写。静态页和 API 完成兼容性验证并通过 §9 检查后再开放。

00025 给成长照片关联增加人工确认标记。升级前后比对原有关联总数。旧行的 `manual_confirmed` 必须全为 0。核对逐图手动确认可展示、仅有到场名单不可展示后再开放。仅停入口不足以隔离旧服务时先停止旧服务。不得在新库上使用旧版回退脚本或未经兼容性验证的自动回滚。

迁移 00024 和 00025 均不可降级。先核对备份与恢复点、确认迁移和应用指向同一目标库，并按 §3 准备兼容回退方案。首次迁移已有数据的库也必须先完成快照。执行手动初始化时须明确目标镜像版本，不能提前对外开放旧包。

```bash
# 1) 目录
# 仅用于新机。先确认工作流 ECS_USER 和所属组，以下以 deploy 为例。
# 已有目录先审计权限，禁止跨环境递归变更属主。
sudo install -d -m 0755 -o deploy -g deploy /opt/kindergarten/prod \
  /opt/kindergarten/prod/{admin,website} /opt/kindergarten/prod/{admin,website}/releases
sudo install -d -m 0700 -o deploy -g deploy /etc/kindergarten/prod

# 2) 按 deploy/config/miniapps.md 配置 production、release 和专属挂载。
# 由受控账号在私有目录用 envsubst 渲染 deploy/config/app.ini.tmpl，核对后安装。
sudo chmod 600 /etc/kindergarten/prod/app.ini
# deploy.env 至少包含（DSN 必须用单引号包住，否则 source 时 & 会被 shell 当成后台执行）：
#   MIGRATE_MYSQL_DSN='kg_migrate:***@tcp(<rds-host>:3306)/kindergarten?charset=utf8mb4&parseTime=True&loc=Asia%2FShanghai'
#   RDS_INSTANCE_ID=rm-***
# deploy.env 由实际部署账号持有。使用工作流相同的远程身份验证其可读，版本目录可写。
sudo chmod 600 /etc/kindergarten/prod/deploy.env
test -r /etc/kindergarten/prod/deploy.env && test -w /opt/kindergarten/prod/admin/releases || exit 1

# 3) Docker Compose
cd /opt/kindergarten/prod
# 将 deploy/docker-compose.prod.yml 部署为 docker-compose.yml。
# .env 里 ACR_REGISTRY=ghcr.io，ACR_NAMESPACE=<github-owner>。
# 在本次独立 shell 中先按 deploy/config/miniapps.md 核对并设置 IMAGE_DIGEST。
export COMPOSE_FILE=docker-compose.yml
[[ "${IMAGE_DIGEST:-}" =~ ^sha256:[0-9a-f]{64}$ ]] || exit 1
export IMAGE_DIGEST
# 按 §7 定义 checked_migrate 函数，并核对本次变更所需的迁移账号授权。

# 4) Nginx
sudo envsubst '$DOMAIN' < deploy/nginx/kindergarten.conf.tmpl > /etc/nginx/conf.d/kindergarten.conf
sudo nginx -t && sudo systemctl reload nginx

# 5) 首次迁移 + 基础种子。存量库先完成 §1.2 的分段检查与升级。
cd /opt/kindergarten/prod
docker compose run --rm --pull missing --no-deps --entrypoint /app/kindergarten-check-miniapps api prod || exit 1
checked_migrate prod deploy-up || exit 1
# 基础数据（幂等；使用 app.ini 里的 DML 账号）
docker compose run --rm --pull never seedbase || exit 1
```

> 镜像应包含 API、双端配置预检、迁移和基础种子程序。见[双端部署配置与预检范围](../../deploy/config/miniapps.md)。
> **不要**用应用启动代替迁移或种子。

## 1.2 一园双端迁移与恢复（00026–00032）

自动部署使用 `deploy-up`。它将迁移连接与同一份 `app.ini` 中的应用连接逐项核对。网络、主机、端口及库名必须明确且相同。`deploy-up` 和 `-verify-target` 要求两份连接都指定用户名，且用户名必须不同，连接参数可不同。该检查在连接前完成，不能证明实际授权。先在受控环境分别核查目标实例、当前库、实际登录身份及角色、分权账号的有效权限和备份。不同别名和端口省略也会被拒绝。禁止为了通过检查改用同一身份。

- 全新空库可按核准镜像直接初始化。只有 Goose 初始记录时还要确认账本结构。核实表、视图、例程和事件的可见性，迁移账号须具备本库 `SELECT`、`CREATE ROUTINE`、`EVENT` 及所需的 `TRIGGER` 权限。首次创建 Goose 账本时，迁移会话的默认存储引擎须为 InnoDB。已有零版账本也须使用 InnoDB。第 17 版会创建两个触发器。遇到二进制日志策略限制会在执行前停止，交给数据库管理员核对引擎和既有权限。不要为通过检查临时放宽全局设置或给应用账号提权。
- 存量库版本 1 至 31 自动停止。不得在运行旧服务的同时执行手工迁移。所有节点停止旧调度和写入，控制变更窗口内的并发 DDL 和发布。核实快照及独立恢复结果，按[迁移说明](../../server/migrations/README.md)逐段升级。版本 23 的库先按 §1 核实隐私规则和恢复方案，执行 §7 的 `checked_migrate staging legacy-step 24`。检查结构与数据后再单独执行 `checked_migrate staging legacy-step 25`。更早版本须先完成对应迁移的独立升级和核验。
- 使用 §7 函数时每次只指定实际版本的下一版。`-verify-target` 只接受 `status`、`deploy-up` 和单个 `up-to` 步骤。分步入口核实与制品一致的完整账本、触发器可见权限及账本结构，只允许从 23 至 31 各进一版。缺版、跳步、重复或倒退均停止。`status` 可能初始化账本，须先获准写入元数据。预发从 25 到 26 例如执行 `checked_migrate staging up-to 26`。每一步核实结果并保存脱敏记录。有人工作业和核验待办时保持入口关闭。不得原样复制预发参数操作生产。
- 已达 32 仍需验证迁移顺序、账本基表与自增键、专属表必需列和关键索引。Goose 账本及 18 张业务表须为 InnoDB 基表，迁移账号须能查看这些表的触发器。范围包括 26 至 32 的目标表，另含 `kindergartens`、`users`、`clients`、`user_identities`、`teacher_invitations` 和 `operation_logs`。可按本库授权或逐表覆盖，任一表权限不足、存在触发器或元数据读取失败均停止。保留迁移 17 为 `task_checkin_revisions` 安装的保护触发器，禁止为通过检查自动删除对象或转换引擎。
- 按各表迁移定义核对完整唯一键集合，额外的唯一键也会改变冲突更新的目标。检查必要索引的列顺序、可见性、升序和完整列，复核通知历史及媒体来源的查找索引。普通辅助索引可以保留，遵守各迁移对函数索引的限制。对照迁移 13、27 和 30，检查 `users.phone_active`、`dedicated_contacts.active_phone`、`miniapp_notice_dispatches.active_notice_id` 的生成表达式。库名、列名和索引都匹配时，仍要确认在用手机号和排队中的通知进入对应索引。若不同 MySQL 版本返回的表达式格式有差异，先在同版本隔离库中重放迁移并核对实际定义，保持入口关闭。缺少权限、账本异常、结构不符或版本超出制品时停止。保留账本及失败现场，核对部分提交的 DDL 后安排隔离恢复或经审查的向前修复。严禁补写版本制造通过。这些检查不能确认业务数据及每一列的历史属性，下表的人工核验仍然必需。

| 目标版本 | 操作与停止条件 |
| --- | --- |
| 26、27 | 升 26 前发现已启用的非共享应用即停止并核实归属。到 26 后暂停建档、导入及身份变更，核实全局登录号唯一索引，用 `dbcheck` 执行[成员冲突预检](../../server/migrations/preflight/dedicated_memberships.sql)。仅当返回一行且 `duplicate_memberships`、`mixed_role_users` 均为零才升 27。迁移 SQL 不会拦截跨角色冲突。 |
| 28、29 | 暂停配对写入，从 27 的独立备份预演，核实登记名、应用归属和残留表。升 28 后检查应用核验与发行记录。确认版本为 28，暂停绑定、隐私同意及身份调整写入，检查回执与同意表及触发器再升 29。 |
| 30 | 确认旧调度已停，保留[通知队列与审计](../../backend/api/dedicated-miniapps.md)，不得为旧任务补造投递凭据。 |
| 31、32 | 评估文件表空间和锁等待，升 31 后核对来源字段、索引及历史空值。升 32 后核对分园资料联合主键，确认所有写入节点均支持新结构，禁止从共享账号回填。 |

中断时保留已提交的结构、数据和审计，核对实际版本及差异，先在隔离副本验证前向修复。不得删表、降级或手改版本。兼容 API 启动时调度会随之启动。重启后复核队列、园所开放状态、文件签发和跨园资料隔离，再恢复业务写入与流量。

### 1.3 旧站首次切换和工作流交接

预发旧卷先按[初始化 §7.1](staging-initialization.md)的只读步骤核对应用账号，不运行创建或轮换命令。按 §7 用候选镜像核实实际 API 身份和四项 DML 后才允许迁移。任一核对失败时保持隔离，由数据库管理员核查旧卷权限和实际配置。

**先决定能否原地升级。** 原版本的构建摘要、同环境成功记录、实际容器镜像、兼容的静态包及预检程序必须能核验。缺少记录按[旧站升级说明](../../deploy/config/miniapps.md#镜像摘要与旧站升级)处理。停机或手工创建的 API 也算已有实例。禁止删除 `.current_tag`、伪造旧摘要，或仅改目录把同一运行环境当新站。

1. **构建与待命**。标签会触发预发作业。需要分段或切换时，在创建标签前确认 `staging` 和 `production` 环境具备本次人工等待条件。保护未生效时停止发版。构建完成后先停在对应环境的审批步骤，保存本次运行、提交、镜像仓库与摘要、管理端制品和配置摘要。在隔离目录核验制品与候选一致。不要预先批准后等待迁移错误。工作流误入部署并报分段升级时，先确认未发生写入，保留失败记录，核实恢复点和下述条件，重试仅使用原运行的失败作业。没有可验证的原制品时重新走构建审批。
2. **有兼容回退版本**。在维护窗口停止旧服务和调度，保留旧版本及回退记录。按 §1.2 分段前先核实回退版本能在目标结构和当前配置下安全运行。用独立副本试恢复并保存结果，要求新旧摘要均通过预检。生产手工迁移前要另行确认本次 RDS 快照和可恢复性。工作流批准后执行的自动快照不能替代迁移前备份。分段升级核验完成后，按下文“已停 API 的交接”操作，保持原 API 停服。
3. **旧镜像无法预检或无法回退**。保持原站记录和资源原样，在另一套经批准、独立的主机或虚拟机上按 §1.0 建立无历史部署的目标环境。不得共用原站的库、缓存、队列、对象写入位置、运行凭据目录或活动调度。核实源站停写、调度暂停和已验证的恢复点，在隔离目标恢复本次副本。核对迁移及应用 DSN 均指向新副本，按 §1.2 分段。用隔离的出口和凭据防止演练触达真实用户。正式切换前核实最终一致性、审计、媒体引用、待投递任务、订阅授权和会话失效。未具备独立资源或未批准业务切换时，停在演练阶段。
4. **确认部署目标**。核对发布环境的 SSH 目标、主机指纹、路径、镜像和配置，再批准相应作业。按 §9 验证版本记录、静态入口、双端和回退路径。预发通过后，生产仍须独立审批、备份和核验。新站没有可自动恢复的旧摘要，初次启动就可能运行调度，必须先确保旧端已停且只有一方能写入。业务流量须另行获准。
5. **失败处理**。新旧实例保持隔离，先停新调度和写入，保留失败现场。确认没有新写入或外部投递且原站仍满足当前安全规则时，才可按获批的恢复方案在原环境恢复原服务。出现新写入、投递或状态不明时，先核对差异，逐项对账或向前修复，禁止把旧服务接入新库，也禁止自动切回旧库丢弃记录。

#### 已停 API 的交接

正常部署和手工回滚默认要求唯一的源 API 正在运行，镜像与本环境成功记录匹配。源 API 不必通过就绪探测。若按 §1.2 停服，或故障源已停止，只有能核验原站、故障原因和兼容回退路径的维护窗口才可按以下步骤交接。

1. 保持流量、旧调度及其他写入隔离。独占部署目录，核对当前版本、静态入口、两个摘要及备份。用同版本 Docker 与 Compose 在隔离副本演练 `up --no-start --no-deps --force-recreate --pull never --no-build api`，确认可重建旧服务且不会启动。无法确认时停止。
2. 在该环境的部署目录使用已核准的 Compose 文件组合和原版本 `IMAGE_DIGEST`，运行 `docker compose ps --all --quiet api`。只能有一个完整的容器 ID。用 `docker container inspect --format '{{.State.Status}} {{.Image}}' <容器ID>` 核实状态为 `exited`，或上次受控恢复后尚未启动的 `created`。镜像 ID 须与按原记录摘要查询的本机镜像一致。禁止仅凭名称、短 ID 或标签判断。
3. 在该环境受限的 `deploy.env` 临时填入 `CONFIRMED_STOPPED_API_ID=<已核实的64位小写十六进制ID>`，只用于本次获批的部署或回滚。不要写入 Compose 的 `.env` 或命令行。脚本仍检查原记录、实际容器与镜像，启动目标前再次核对。新目标必须运行，且镜像和就绪探测均通过。
4. 无论结果如何，作业结束立即移除临时条目并保留审计。部署和回滚会先创建未启动的候选，记录其完整容器 ID 和镜像 ID，复核后用 `--no-recreate` 启动。版本提交前失败，且仍可确认原版本标记时，脚本先通过 Docker Engine 核实并停止本次候选，再检查 Compose 项目、静态入口及旧镜像，只重建停服的旧 API。若这些检查失败，不覆盖来源不明的服务。需人工处置时，保留在受限临时目录的 `candidate-api` 仅供核对，不能单独作为停止或删除容器的依据。核对容器的新 ID、镜像、停服状态、静态入口及版本记录。未恢复、出现未知变更或发生中断时按 §3 保持隔离并人工处置。重试前重新审批和核实现场，不得沿用旧 ID。

#### 首次启动失败后如何重试

空站首次发布在启动前复核无现存 API，预创建但不启动候选。核实项目中只有一个 `created` 的 API，记录完整容器 ID 和对应的镜像身份，再以 `--no-recreate` 启动。迁移成功后仍可能有启动、就绪、静态切换或版本登记失败。提交前出现失败或捕获中断时，脚本在恢复静态入口前核对未提交状态、唯一容器 ID 和镜像，只停止本次可确认的候选并复查停服，不移除容器。启动后若 Compose 查询失败，仍会经 Docker Engine 直接比对已记录的完整容器 ID 和镜像 ID，能确认时停止该候选。失败现场的 `.release-images/.pending.*/first-api` 仅在部署机受限目录留存，不外发。它是核对线索，不能单独作为删除依据。无法确认、停止失败或进程被强杀时，立即隔离入口，按 §1.3 第 5 步核查并停止写入和调度。

没有旧版可回退。即使容器已停止，重试仍会遇到 `missing current version for existing API container`。先关住业务入口，保留本次失败记录和数据库，不要反复运行部署作业。

1. 在受控记录中留存环境、主机、运行编号、候选版本及镜像摘要、Compose 项目与服务名、容器完整 ID、创建时间、就绪检查失败原因和迁移进度。只留脱敏日志。核对本次启动前的空站检查、当前指向和成功记录，逐一比对项目内 API 和主机同名容器。
2. 只有能证明该容器由本次失败作业首次创建、没有历史成功站点且未产生未核对的业务写入或投递时，才可按获批的维护操作移除这个确切 ID 的已停候选容器。需要人工停止时，先复核 ID 和镜像摘要。移除前再次核对身份、镜像和停服状态。不删除卷、数据库、缓存、静态目录或版本记录。身份不明、存在其他 API、已有成功记录或缺少空站依据时停止重试，按 §1.3 第 3、5 步隔离、对账。
3. 修复就绪失败原因，复核配套静态包、应用与迁移目标、备份恢复点以及账本和实际表结构。出现部分迁移时按 §1.2 处理。确认项目和同名 API 均已清空，静态目标未被占用，方可按原审批范围重试失败作业。有同名残留制品时保留现场，走新版本审批。重试后复核就绪、静态入口、成功记录和调度实例唯一性，记录结果后再决定是否开放入口。

## 2. 日常发布

> 官网（纯静态）可绕过本节的 tag / 全量 release，单独走 [官网发布 Runbook](website-launch.md)；
> 生产同样经过 `production` 环境人工批准。

1. 核对已合并的目标提交、CI、验收及兼容回退目标。标签会自动触发预发，须事先确认 §1.0 和 §1.3 的准备条件。遇分段升级，先按 §1.3 在对应环境等待，完成 §1.2 再批准。生产批准前对生产库单独核对。确认 GitHub `production` 环境已配置必需审批人。取得发布授权后才可推送符合 `vYYYY.MM.DD-N` 的标签。
2. GitHub Actions `release`：
   - 构建后端镜像并推送到 `ghcr.io/<github-owner>/kindergarten-server:<tag>`。核对构建输出的仓库与摘要、拉取权限。预发与生产使用同一构建摘要。
   - 构建 admin 静态包（官网不随 tag release 发布，见官网发布 Runbook）；
   - 进入预发作业。等待分段升级时，先核对同一制品和数据库状态，再按 §1.3 放行。
   - 等待 `production` 环境人工批准；
   - 生产批准前在 RDS 控制台核对 `RDS_INSTANCE_ID` 所属实例的内网端点、端口和库，与应用和迁移连接逐一比对。更换实例或从备份恢复后必须重新核对。`snapshot-rds.sh` 从目标环境的常规文件 `deploy.env` 读取实例标识。缺失、不合法或文件为符号链接时，脚本在调用云服务前停止。登录会话中的同名变量不能补缺。脚本只确认所配实例的本次任务达到 `Finished`，不能证明连接归属。受控记录须关联实例、端点、库、发布版本、备份任务和核对时间，审批至迁移结束冻结配置。实例不一致、缺少依据、配置有变或不支持该脚本时停止发布，先复核恢复方案。
   - `deploy.sh` 在迁移前将管理端及随附的官网包解到各站点的临时目录。每包根目录都须有部署账号可读且非空的普通文件 `index.html`，不接受符号链接。解包或验证失败时核对制品及构建路径，禁止补空页重试。另须验证站点服务账号有读取权限、静态资源可加载。
   - 每次预发放行前核实实际应用账号。候选 API 容器的 `staging --verify-database` 只读检查必须先通过。发现错误身份、额外权限或连接失败，停止并按[初始化 §7.1](staging-initialization.md)核对，不得临时借用迁移账号。
   - 已有站点先核实 `.current_tag`、旧镜像记录与管理端现有入口。旧版预检通过后，写库前还会核对 Compose 项目唯一 API 容器的状态，以及实际镜像 ID 与该摘要对应的本地镜像 ID。默认要求源容器正在运行，已停源须按 §1.3 明确指认。旧站无法提供一致记录或可恢复入口时，维持隔离并按 §1.3 处理。此处不要求故障源先通过就绪探测。
   - 在 32 版库上重复部署也要核对 00012 的 `clients.app_id` 全局唯一键、00013 的 `user_identities(app_id, open_id)` 和 `user_identities(user_id, app_id)` 两个唯一键及对应主键和字段。名称、完整列序或唯一性不符时，保留账本并先核对现有记录与迁移定义，停止自动发布。
   - 将执行在线索引迁移（33–35）时，批准作业前按 §2.0 核对锁等待配置和目标库。失败后核对账本与目标索引再决定是否重试。
   - 执行迁移和基础种子（`seedbase`）。等 API 的 `/ready` 和运行镜像 ID 复查均通过后，再将已核验的静态内容移入版本目录、切换链接并登记版本。
   - 重试前逐环境核对版本记录和静态目录。已有成功记录、`admin/releases/<tag>` 或此次一并发布的 `website/releases/<tag>` 已存在时，即使镜像摘要相同也会在迁移前拒绝覆盖。保留失败现场，核对实际运行版本与恢复点。仅无记录且无上述残留的失败步骤可按原流程重试。已有版本的恢复走 §3，替换静态内容须使用新版本。不同版本可复用核准的镜像摘要。
   - 自动发布从尝试切换 API 起处理 HUP、INT 和 TERM。写入版本标记前中断时，只移除本次生成的未提交镜像记录，先恢复已开始切换的静态入口，再尝试恢复旧 API。标记与镜像记录均确认为本次提交后中断，保留新版本并人工复核。首次部署没有可回退 API，按 §1.3 优先停止已核实的本次候选，再恢复静态入口。脚本无法保证断电、强杀或并发人工改动下的恢复。遇到这些情况或恢复失败时，保持入口隔离，保留各站点版本、`.pending.*` 和日志，核对 API、静态链接、版本标记、镜像记录和数据库后再处置。
3. 生产验证：
   ```bash
   curl -fsS https://api.<domain>/ready
   curl -fsS https://api.<domain>/health
   # 管理端登录、相册/成长页图片可加载
   # 官网单独发布与验收：见 website-launch.md §6
   ```
4. 小程序：在微信后台用测试包验收 staging，正式包走审核后发布。

### 2.0 在线索引升级（00033–00035）

存量库将执行 33–35 中的迁移时，批准对应环境的部署作业前，按[迁移说明](../../server/migrations/README.md#00035-园方内容审核状态检索索引)在同版本 MySQL 的隔离恢复副本预演，核对磁盘余量和在线变更日志空间。避开接送和内容审核高峰。32 版库的一次 `deploy-up` 会依次执行 33、34、35。索引使用 `LOCK=NONE`，开始和结束仍需要元数据锁，排队中的排他锁会阻塞后续读写。

在受保护的 `deploy.env` 中为 `MIGRATE_MYSQL_DSN` 添加 `&lock_wait_timeout=<秒数>`。根据预演和发布窗口确定上限。用发布将使用的同一迁移 DSN 建立新连接，执行下方第一条 SQL，核对目标库和会话实际值。仅在受控记录中登记库、会话上限和时间，避免输出连接串。上限按每次元数据锁申请分别计时，整体迁移可能更久。

用具备元数据锁和事务可见性的只读监控会话连接同一目标库，先确认监测项已启用，再检查目标索引所在表和接送外键关联表。存在排队或长持锁事务时推迟并重查。权限或监测可见性不足时，由数据库负责人核对后再放行。

```sql
SELECT DATABASE() AS db_name, @@SESSION.lock_wait_timeout AS mdl_wait_seconds;

SELECT NAME, ENABLED
FROM performance_schema.setup_instruments
WHERE NAME = 'wait/lock/metadata/sql/mdl';

SELECT ml.OBJECT_NAME, ml.LOCK_TYPE, ml.LOCK_DURATION, ml.LOCK_STATUS, trx.trx_started
FROM performance_schema.metadata_locks AS ml
LEFT JOIN performance_schema.threads AS th ON th.THREAD_ID = ml.OWNER_THREAD_ID
LEFT JOIN information_schema.innodb_trx AS trx ON trx.trx_mysql_thread_id = th.PROCESSLIST_ID
WHERE ml.OBJECT_TYPE = 'TABLE'
  AND ml.OBJECT_SCHEMA = DATABASE()
  AND ml.OBJECT_NAME IN ('pickup_records', 'students', 'users', 'platform_operation_logs', 'content_audits')
ORDER BY ml.OBJECT_NAME, ml.LOCK_STATUS, trx.trx_started;
```

迁移报错时，部署在基础种子、候选 API 启动和静态切换之前停止。已提交的 DDL 和账本记录保留。查看脱敏迁移日志，并用 SQL 只读核对迁移账本及实际索引。确认账本按版本顺序记录且没有重复或未应用条目。首次安装在账本尚未创建时，按 §1.3 核对失败进度。

```sql
SELECT id, version_id, is_applied FROM goose_db_version ORDER BY id DESC;
SHOW INDEX FROM pickup_records WHERE Key_name = 'idx_pickup_records_student_date_active_type';
SHOW INDEX FROM platform_operation_logs WHERE Key_name = 'idx_platform_log_deleted_at_created_at';
SHOW INDEX FROM content_audits WHERE Key_name = 'idx_content_audits_garden_status_created_at';
```

| 最近已应用版本 | 接送索引 | 平台审计索引 | 园方审核索引 | 恢复处理 |
| --- | --- | --- | --- | --- |
| 32 | 无 | 无 | 无 | 确认 33 因元数据锁等待超时后，解除阻塞并复核窗口。重试执行 33–35。 |
| 33 | 可见 | 无 | 无 | 确认 34 因元数据锁等待超时后，解除阻塞并复核窗口。重试执行 34、35。 |
| 34 | 可见 | 可见 | 无 | 确认 35 因元数据锁等待超时后，解除阻塞并复核窗口。重试执行 35。 |
| 35 | 可见 | 可见 | 可见 | 核对索引列序，再按 §2 的失败阶段和现有版本记录决定是否重试作业。 |

接送索引列顺序为 `student_id, date, deleted_at, type`，平台审计索引为 `deleted_at, created_at`，园方审核索引为 `kindergarten_id, deleted_at, status, created_at`。升级成功后也要核对三个索引的可见性和列序。账本与结构不符、索引定义不符、在线算法不可用、空间不足或中断后状态不明时，保留现场并停止重试。由数据库负责人在隔离副本验证前向修复或恢复。禁止手工补写账本或为重跑直接删除索引。

以 34 为目标版本的历史预演在本机 MySQL 8.0.46 上从 32 开始，分别对 33 和 34 使用 1 秒、3 秒锁等待上限。四次均报 1205，16 个排队读写在原事务仍持锁时恢复。四次解除阻塞后重试均到 34，复跑无迁移，两表各 256 条合成记录的校验和一致。另有一次模拟 34 版账本下索引缺失，`deploy-up` 报告无迁移可执行。目标环境仍须按实际容量和业务并发预演。

## 2.1 隐私政策同意门禁上线（一次性）

1. 按正常迁移流程升级至目标版本，核对 `user_consents` 唯一键，保留历史同意记录。按[官网发布手册 §4](website-launch.md#4-法务跟进生产发布前必须完成)在北京时间实际首发日登记 v2 日期，核对三份正文、客户端和服务端版本。协议同意不代替逐孩授权，班内共享默认关闭。
2. 部署服务端，保持 `app.ini` 的 `[consent] enforce = false`；确认登录响应带 `consent_required` / `current_policy_version`。
3. 发布家长端、老师端、管理端带同意阻断页的版本。
4. 观察一周，确认旧版小程序已退出后，把 `enforce` 改为 `true` 并重启 API。
5. 回填历史日志：先 `go run ./cmd/redactlogs -dry-run` 核对行数，确认后再 `-dry-run=false` 执行；命令可重复执行。生产执行前先做一次 RDS 快照。
6. 如需回退，按 §3 核对兼容性并保留 `user_consents` 和逐孩授权审计。强制同意开关变更须单独确认，不随镜像自动调整。

> 兼容观察期内未强制拒绝业务请求。若要求首发即强制，须在开放前由负责人确认客户端兼容和切换时间。核对旧会话未同意 v2 时受保护的业务请求返回 40301，完成同意后可用，同意与退出入口始终可达。正式包与回退包均须禁用首发人脸录入和自动识别，保留人工点名及历史底库清除能力。

## 3. 回滚

涉及 §1.2 时，回退前关闭专属入口并停调度，保留新表、未结队列与审计。镜像预检只核对配置及挂载。发布前须确认自动及手动回退目标能处理当前专属记录、投递凭据、文件来源和分园资料。不得恢复旧调度、旧签发或全局资料写入路径。已有站点缺少兼容目标时停止自动发布，保持隔离，另行安排有恢复点的前向切换。

**迁移 00024 后禁止回退到旧共享逻辑，00025 后禁止运行未核对照片确认来源的旧 API。** 数据库拒绝 Down 不会阻止旧镜像启动。发布前验证 `.current_tag` 对应镜像及静态包支持当前库结构、v2、逐张确认、逐孩授权和首发人脸限制。`deploy.sh` 会在部分失败路径尝试切回该镜像，未验证目标兼容性，也不保证回退成功。若旧目标不兼容，先隔离业务流量并准备兼容版本，不得依赖自动回退。若首次部署无可用旧版，保持入口关闭并前向修复。

| 层 | 操作 |
|---|---|
| 后端与 admin | 预先确认镜像可拉取、对应管理端目录存在且兼容，再运行 `bash deploy/scripts/rollback.sh <env> <compatible-tag>` |
| website | 按[官网发布手册 §7](website-launch.md#7-回滚)独立核对可回退的官网版本及当前有效协议 |
| 数据库 | 迁移只向前。灾备时恢复至新实例，核对快照后发生的撤回和审计记录，验证迁移与权限后再切 DSN |
| 小程序 | 仅可回退到与当前接口、协议和隐私规则兼容的已验版本，受微信平台能力限制 |

`rollback.sh` 先逐站检查管理端及存在的同标签官网。版本目录须为真实目录，根目录的 `index.html` 须通过与发布时相同的文件检查。任一目录或入口无效时停止，保留两站原链接。独立发布、没有同标签目录的官网维持原版本。

脚本在切换静态链接前读取[该环境当前版本和目标版本的摘要记录](../../deploy/config/miniapps.md#镜像摘要与旧站升级)，按摘要取得镜像并分别预检双端配置。当前管理端入口必须匹配当前版本。涉及官网时也要核对其现有可恢复入口，允许官网采用独立的发布版本。脚本同时核对唯一 API 容器的状态和当前记录对应的镜像 ID。已停故障源必须按 §1.3 明确指认，保留全部兼容性要求。通过后切管理端静态链接，若有同标签官网目录也会切换，随后只用已预检的镜像启动 API。

手工回滚在部署根目录保存本次标记备份，在各站点目录内分别准备新旧链接，随后逐一原子替换。API 就绪、运行镜像 ID 及目标入口复核通过才提交版本标记。切换前先核对**当前版本和目标版本**的镜像记录、配置、静态内容及数据库兼容性。不得降级到仅支持共享应用的镜像。

- 回滚返回非零时保持流量隔离。若目标 API 可能已启动，脚本复核回滚前镜像记录和双端配置，原先运行的 API 恢复后须等待就绪。已明确指认的停服源须恢复原镜像并核对仍停服。之后才依次恢复官网、管理端及版本标记。不参与本次回滚的官网保持原状。发现外部改动、无法确认原镜像或恢复失败时停止，禁止补造记录。即使报告恢复完成，也要分别核对镜像摘要、容器状态、静态入口及版本记录。对已运行的 API 另验 `/ready`。
- 看到 `manual recovery required` 或进程因断电、强杀中止时，不要直接重跑发布。保存部署根和各站点下的 `.rollback.*`。逐一核对 `previous-tag`、原始记录、现有链接及运行状态。备份 `previous` 是符号链接，相对目标按原站点根目录解释。由维护者核准一个与现有库兼容的完整版本组合，恢复并验证后再解除隔离。脚本不会对数据库执行回退。

部署与手动回滚都会检查本次要切换的 `admin/current` 和 `website/current`。首次部署可缺少管理端入口，首次部署官网包时可缺少官网入口。旧站必须有管理端入口。手动回滚涉及官网时也必须有可恢复的官网入口。现有入口必须是指向有效目录的符号链接。发现实目录、普通文件或损坏链接时先核查现场，禁止直接覆盖。重新部署前还要核实已有管理端入口指向 `.current_tag` 对应的版本目录，避免上次恢复失败后再次自动切回错误的 API。官网可独立发布，版本号不要求与管理端相同。切换后须检查实际指向。

`deploy.sh` 在静态切换或版本登记失败时先恢复本次涉及的静态入口。只有确认入口已恢复到此前的目录或原先的缺省状态，才会尝试切回旧 API。遇到 `manual recovery required` 时立即隔离流量，核实管理端、官网的实际链接与页面内容以及正在运行的 API 摘要，保留日志和原版本目录。此时 `.current_tag` 可能与实际运行状态不一致。按核实过的兼容组合恢复后再验收。

回滚后独立验证 `/health`、`/ready`、5xx 告警、三份正文及未授权照片不可见，再决定是否恢复流量。

## 4. 备份与恢复

- RDS：每日自动备份 + binlog，保留 14 天；发布前手动快照。
- 每周逻辑备份：`mysqldump --single-transaction --routines --triggers` 到 OSS，保留 8 周。
- 恢复演练（每季度）：
  1. 恢复快照到临时实例；
  2. `MYSQL_DSN=<临时实例> go run ./cmd/dbcheck files` 等关键表；
  3. 记录实际 RTO；
  4. 确认后销毁临时实例。

## 5. 告警处置

| 告警 | 首先看 | 处理 |
|---|---|---|
| `/ready` 失败 | `docker compose ps`、容器日志、RDS/Redis 连接 | 依赖恢复后自动转 ready；持续失败按回滚处理 |
| ECS CPU/内存高 | `docker stats` | 确认是否 staging MySQL 争内存；必要时迁出 staging DB 或升配 |
| RDS 连接数高 | RDS 监控、慢查询 | 检查连接池/慢查询；不要盲目重启应用 |
| 图片 403 | OSS 桶 ACL、签名过期 | 确认桶为私有、响应 URL 带 `Signature`；客户端应重取数据 |
| 发布后 5xx | SLS 按 `request_id` 检索 | 隔离异常流量，按 §3 核实兼容目标后再回退 |

## 6. 证书续期

- 使用 acme.sh + Let's Encrypt；续期 cron 由 acme.sh 安装。
- 续期后 reload：
  ```bash
  acme.sh --install-cert -d <domain> \
    --key-file /etc/nginx/ssl/<domain>/privkey.pem \
    --fullchain-file /etc/nginx/ssl/<domain>/fullchain.pem \
    --reloadcmd "systemctl reload nginx"
  ```
- 检查到期：`acme.sh --list`。
- **IPv4 与 DNS 线路**：本机 IPv6 出口不通时必须加 `--request-v4`；acme.sh 已持久化 `ACME_USE_IPV4_REQUESTS=1`。A 记录若不在「默认/境外」线路，Let's Encrypt 的解析器会看到 NXDOMAIN。

## 7. 常用命令

使用 Compose 前，按[双端部署配置](../../deploy/config/miniapps.md)在独立 shell 导出目标环境的 `COMPOSE_FILE` 和经核准的 `IMAGE_DIGEST`。切换环境时重新核对。迁移须先完成审批、备份和同摘要预检。

手工查询状态和执行迁移均使用下方函数。先将同一提交的 `deploy/scripts/deploy.sh` 安装到受控部署账号的 `$HOME/kindergarten-tools/deploy.sh`，核对文件摘要和权限。每台主机使用独立账号目录。进入已核准的单个环境目录后再调用。函数用同版发布脚本检查该环境受保护的 `deploy.env`，在子 shell 中单独载入 DSN，避免项目 `.env` 的旧值或空值使迁移退回应用账号。跨环境、缺失 DSN、文件选择不符时须停止。首次查询状态可能创建 goose 版本表并插入初始记录，须先获准写入元数据。

```bash
checked_migrate() (
  set +x
  set -euo pipefail
  readonly target=${1:?} digest=${IMAGE_DIGEST:?} files=${COMPOSE_FILE:?}
  shift
  [[ $target == prod || $target == staging ]] || exit 2
  [[ $(pwd -P) == "/opt/kindergarten/$target" && $digest =~ ^sha256:[0-9a-f]{64}$ ]] || exit 2
  case "$#:$*" in
    1:status|1:deploy-up|2:up-to\ 2[6-9]|2:up-to\ 3[0-2]) ;;
    2:legacy-step\ 2[45]) set -- up-to "$2" ;;
    *) exit 2 ;;
  esac
  exec 9< .
  flock -n 9 || exit 1
  unset KINDERGARTEN_DEPLOY_ENV KINDERGARTEN_ROOT MIGRATE_MYSQL_DSN
  readonly config="/etc/kindergarten/$target/deploy.env"
  [[ -f $config && ! -L $config && $(stat -c '%u:%a' "$config") == "$EUID:600" ]] || exit 2
  COMPOSE_FILE="$files" DEPLOY_VALIDATE_ONLY=compose bash "$HOME/kindergarten-tools/deploy.sh" "$target" dry-run /nonexistent "$digest" || exit 1
  unset COMPOSE_FILE
  set -a
  . "$config"
  set +a
  [[ ${COMPOSE_FILE:-docker-compose.yml} == "$files" && -n ${MIGRATE_MYSQL_DSN:-} ]] || exit 2
  export COMPOSE_FILE="$files" COMPOSE_PATH_SEPARATOR=: IMAGE_DIGEST="$digest"
  if [[ $target == staging ]]; then
    docker compose run --rm --pull never --no-deps \
      --entrypoint /app/kindergarten-check-miniapps api staging --verify-database </dev/null || exit 1
  fi
  docker compose --profile migrate run --rm --pull never --no-deps \
    --entrypoint /app/kindergarten-migrate migrate -verify-target "$@" </dev/null
)
```

例如，在审批、备份和镜像预检通过后，在预发目录运行 `checked_migrate staging status`。生产目录只运行经单独审批的 `checked_migrate prod status`。不要直接粘贴两套环境的命令。切换目标须新开 shell。下方各段仅用于对应的单项操作。

```bash
# 预发
cd /opt/kindergarten/staging || exit 1
docker compose ps
docker compose logs -f --tail=100 api
curl --noproxy '*' -fsS http://127.0.0.1:8081/ready
```

```bash
# 生产
cd /opt/kindergarten/prod || exit 1
docker compose ps
docker compose logs -f --tail=200 api
```

```bash
# 只读核对表结构
cd /path/to/repo/server
MYSQL_DSN='<app-dsn>' go run ./cmd/dbcheck task_check_ins
MYSQL_DSN='<app-dsn>' go run ./cmd/dbcheck --query "SELECT COUNT(*) FROM files"

# 供给园所管理员（幂等；园所必须已存在，软删除视为不存在）
# -phone / -kg 必填；口令走环境变量，避免留在 shell 历史与进程参数里
CONFIG_PATH=/etc/kindergarten/prod/app.ini SETADMIN_PASSWORD='<强密码>' \
  go run ./cmd/setadmin -phone <手机号> -kg <园所ID>

# Nginx
sudo nginx -t && sudo systemctl reload nginx
```

## 8. 常见故障

| 现象 | 排查 |
|---|---|
| `migrate` 报 `Unknown database` | 检查 DSN 的库名；RDS 白名单是否包含 ECS 私网 IP |
| `migrate` 报 DDL 权限不足 | `kg_migrate` 是否被授予该库的 DDL；`deploy.env` 是否被正确 source |
| 应用启动即退出 | `docker compose logs api`；`configs/` 是否打进镜像、`CONFIG_PATH` 是否挂载 |
| `/ready` 503 但 `/health` 200 | MySQL/Redis 不可达；检查 VPC/白名单/密码 |
| 管理端刷新 404 | Nginx 缺少 `try_files $uri $uri/ /index.html` |
| 图片全部裂开 | 桶是否私有但响应未签名；检查响应层 `SignRef` 与 OSS endpoint |
| 小程序请求合法域名报错 | 两个小程序后台分别配置 `https://api` / `https://test-api` |
| GitHub Actions 推 GHCR 超时 | 核对构建日志、镜像地址与包写入权限后再重试 |
| acme.sh 报 NXDOMAIN 但国内能解析 | 检查 A 记录的解析线路是否为「默认/境外」；用 `1.1.1.1` 验证 |
| acme.sh 连接 CA 超时 | 服务器 IPv6 出口不通；加 `--request-v4`，确认 `ACME_USE_IPV4_REQUESTS=1` |
| `docker pull` 超时 | 核对批准的仓库、拉取权限和网络。保留原构建摘要，无法取得同一镜像时停止发布 |
| `np-staging` 实例到期 | 2026-12-14；提前续费并开自动续费 |

## 9. 安全清单（每次上线前）

- [ ] 没有新增明文凭据；`node scripts/check-secrets.mjs` 通过
- [ ] 生产 `app.ini` 0600，属主 deploy
- [ ] 安全组仅 80/443；SSH 限管理员 IP
- [ ] RDS/Redis 无公网地址
- [ ] `cors_origins` 精确匹配本环境管理端：staging = `https://test-admin.nurtureplanet.cn`，prod = `https://admin.<domain>`；不含 `*`（见 §9.1）
- [ ] 发布前快照已成功
- [ ] 兼容回退镜像与管理端、官网版本已核对，首次无回退目标时已明确停流和前向修复方案
- [ ] 已记录备份恢复演练、可用性与错误告警送达、当班负责人及处置方式
- [ ] MCP 使用专用 RAM 用户，AK 未进入任何被跟踪文件
- [ ] staging 安全组 22 已限管理员 IP（当前仍为 `0.0.0.0/0`，待收）
- [ ] staging Basic Auth 生效：`test-admin` / `test-www` 无凭据 401、`/privacy` 匿名 200；htpasswd 为 `0640 root:nginx`，口令文件 0600（见 §1.1）
- [ ] `np-staging` 续费已确认（2026-12-14 到期）

### 9.1 CORS / 反向代理 / 上传上限验收

CORS 由 `server/internal/middleware/cors.go` 实现：白名单精确匹配、留空默认拒绝、`OPTIONS` 返回 204、响应带 `Vary: Origin`。`cors_origins` 由 `deploy/config/app.ini.tmpl` 从 `CORS_ORIGINS` 渲染：

| 环境 | `cors_origins` |
|---|---|
| staging | `https://test-admin.nurtureplanet.cn` |
| prod | `https://admin.<domain>` |
| 本地 | `http://localhost:3000`（admin dev 走 Vite 代理时可不填） |

小程序请求不带 Origin、官网不调用 API，因此两者都不需要跨域来源；管理端经 Nginx 同源访问，同样不需要 CORS。staging 与 prod 仍显式配置上表来源，作为白名单与验收值（纵深防御与未来跨域）。留空是安全默认值。release 模式下误填 `*` 会在启动日志记录 WARN（不阻断启动），看到即应改回显式来源。

```bash
API=https://test-api.nurtureplanet.cn   # prod 换成 https://api.<domain>

# 1) 白名单来源：逐字回显 + Vary: Origin
curl -sS -o /dev/null -D - -H 'Origin: https://test-admin.nurtureplanet.cn' "$API/health" \
  | grep -iE '^(access-control-allow-origin|vary):'
# 期望：access-control-allow-origin: https://test-admin.nurtureplanet.cn
#       vary: Origin

# 2) 非白名单来源：无放行头，但仍有 Vary（防止缓存把 A 来源的响应复用到 B 来源）
curl -sS -o /dev/null -D - -H 'Origin: https://evil.example.com' "$API/health" \
  | grep -iE '^(access-control-allow-origin|vary):'
# 期望：只有 vary: Origin，没有 access-control-allow-origin

# 3) 预检：204，允许头含 terminal_from
curl -sS -o /dev/null -D - -X OPTIONS -H 'Origin: https://test-admin.nurtureplanet.cn' \
  -H 'Access-Control-Request-Method: GET' "$API/health" \
  | grep -iE '^(HTTP/|access-control-allow-origin|access-control-allow-headers):'
# 期望：HTTP/... 204；allow-headers 含 terminal_from
```

**代理头**：应用只信任来自 `127.0.0.1` / `::1`（宿主机 Nginx）的 `X-Forwarded-For`，见 `server/internal/app/router.go` 的 `SetTrustedProxies`；Nginx 用 `$proxy_add_x_forwarded_for` 追加而非透传，客户端伪造值只能排在最左。

```bash
# 1) 每个反向代理 location 都转发了三个代理头（每个块应有 3 行）
sudo grep -nE 'X-Real-IP|X-Forwarded-For|X-Forwarded-Proto' /etc/nginx/conf.d/kindergarten-staging.conf

# 2) 应用只信任宿主机回环地址（在仓库根目录执行）
grep -n 'SetTrustedProxies' server/internal/app/router.go
# 期望：[]string{"127.0.0.1", "::1"}；出现 0.0.0.0/0 或删掉该行都视为回归
```

**端到端核对**：`X-Forwarded-For` 只有经过一次真实写操作才会落进操作日志。用管理员账号带凭据打开 `test-admin`，登录后修改任意班级信息，然后在「操作日志」（侧栏审计 → 操作日志，路由 `/logs`）核对最新一条的 IP 为你的公网出口 IP；或直接查库：

```bash
MYSQL_DSN='<app-dsn>' go run ./cmd/dbcheck --query \
  "SELECT id, module, action, ip, created_at FROM operation_logs WHERE ip <> '' ORDER BY id DESC LIMIT 5"
```

要验证伪造头被忽略：用 `curl` 直接对**写接口**带 `X-Forwarded-For: 1.2.3.4`（需先取得管理员 JWT），再查上面同一条记录——IP 仍应是真实出口 IP，`1.2.3.4` 不应出现。只读接口（如 `/health`）不写操作日志，不能作为验收依据。

**上传上限**：`client_max_body_size 25m` 只出现在四个反向代理或静态块——`api`、`test-api`、`admin`、`test-admin`；`www` / `test-www` 是纯静态站，没有上传需求，不设该指令。后端业务层单文件限制仍是 20MB（按 `FileSize` 校验），两者不要混为一谈。用 26MB 与 24MB 各试一次：

```bash
head -c 26M /dev/zero > /tmp/26mb.bin
head -c 24M /dev/zero > /tmp/24mb.bin
# 超过 Nginx 上限：413，不进入应用（未带凭据也应先看到 413）
curl -sS -o /dev/null -w '%{http_code}\n' -X POST --data-binary @/tmp/26mb.bin "$API/api/v1/common/upload"
# 低于 Nginx 上限：不是 413（通常是 401/400，由应用层处理）
curl -sS -o /dev/null -w '%{http_code}\n' -X POST --data-binary @/tmp/24mb.bin "$API/api/v1/common/upload"
rm -f /tmp/26mb.bin /tmp/24mb.bin
```

## 10. MCP 运维凭据（alibaba-cloud-ops-mcp-server）

阿里云运维 MCP 配置在**用户级**（`~/.claude.json`，通过 `claude mcp add --scope user` 写入），**不进入仓库**：项目 `.mcp.json` 是 git 跟踪文件，且被 `scripts/check-secrets.mjs` 的 `sensitive-file` 规则整文件拦截。版本固定在 `0.9.27`，`--visible-tools` 只开放只读工具（ECS/RDS 查询、OSS 列举、CMS 指标）。**配置本身不存任何 AK。**

### 10.1 凭据来源

该 MCP 使用阿里云 SDK 默认凭据链，按顺序取：

1. 环境变量 `ALIBABA_CLOUD_ACCESS_KEY_ID` / `ALIBABA_CLOUD_ACCESS_KEY_SECRET`（STS 临时凭据再加 `ALIBABA_CLOUD_SECURITY_TOKEN`）
2. `ALIBABA_CLOUD_CREDENTIALS_URI`
3. `ALIBABA_CLOUD_PROFILE`（对应 `~/.aliyun/config.json`）
4. ECS 实例 RAM 角色（`ALIBABA_CLOUD_ECS_METADATA=<角色名>`）

### 10.2 本机（Claude Code）配置

1. 创建专用 RAM 用户（如 `mcp-ops-readonly`）：仅编程访问，不开控制台登录；只授只读策略，写操作按需单独加并限定资源 ARN。
2. 安装固定版本（不要用 `uvx`：每次启动都要解析/下载，冷启动会超过 30 秒的 MCP 握手超时）：
   ```bash
   uv tool install alibaba-cloud-ops-mcp-server==0.9.27
   ```
3. 在用户级注册 MCP（只需执行一次，配置写入 `~/.claude.json`，不进仓库）：
   ```bash
   claude mcp add --scope user alibaba-cloud-ops-mcp-server -- \
     "C:/Users/<你>/.local/bin/alibaba-cloud-ops-mcp-server.exe" \
     --services ecs,rds,oss,vpc \
     --visible-tools "ECS_DescribeInstances,RDS_DescribeDBInstances,OSS_ListBuckets,OSS_ListObjects,CMS_GetCpuUsageData,CMS_GetCpuLoadavgData,CMS_GetMemUsageData,CMS_GetDiskUsageData"
   ```
4. AK 写入 **Windows 用户环境变量**，不要写进项目文件：
   ```powershell
   setx ALIBABA_CLOUD_ACCESS_KEY_ID "LTAI..."
   setx ALIBABA_CLOUD_ACCESS_KEY_SECRET "..."
   ```
5. 重启终端与 Claude Code（`setx` 只对新进程生效），在 Claude Code 里用 `/mcp` 确认服务器已连接。
6. 验证：调用 `ECS_DescribeInstances`，能返回 `cn-guangzhou` 的实例列表即通。

> 动态 API 工具（`ECS_*` / `RDS_*`）启动时会从 `api.aliyun.com/meta/v1` 拉取 API 元数据，每个约 4 次请求；白名单里的动态工具越多，握手越慢，超过 30 秒就会被判为连接失败。当前只保留 `ECS_DescribeInstances` 和 `RDS_DescribeDBInstances`。需要更多工具时逐个加，并用 `/mcp` 验证启动时间；必要时用 `MCP_TIMEOUT`（毫秒）放宽 Claude Code 的启动超时。

> ⚠️ 项目 `.mcp.json` 是 git 跟踪文件，且被 secret 扫描器整文件拦截；本 MCP 使用用户级配置，**不要改项目 `.mcp.json`**。**禁止**把真实 AK 写入 `.mcp.json` 或任何被跟踪文件。`scripts/check-secrets.mjs` 的 `LTAI` 规则只扫变更文件，不能当兜底。
>
> 需要写操作时，必须同时改两处：`--visible-tools` 白名单与 RAM 策略。只改一处等于给自己留后门。

### 10.3 在 ECS 上运行（可选）

- 优先给 ECS 绑定实例 RAM 角色，设 `ALIBABA_CLOUD_ECS_METADATA=<角色名>`，**不落长期 AK**。
- 只监听 `127.0.0.1`，本机通过 SSH 隧道访问；禁止 `--host 0.0.0.0`。
- 用专用低权限系统用户运行，不要 root，不要加入 docker 组。
- `LOCAL_RunShellScript` / `OOS_RunCommand` 默认不得加入白名单——它们等于在 MCP 宿主上执行任意命令。

### 10.4 轮换与审计

| 项 | 要求 |
|---|---|
| 轮换周期 | 90 天；换机或怀疑泄漏立即停用 |
| 轮换步骤 | 新建 AK → 更新环境变量并重启 → 验证 → 停用旧 AK → 观察 ActionTrail 一周后删除 |
| 审计 | 开启 ActionTrail；RAM 控制台核对 AK「最后使用时间」 |
| 环境隔离 | 本机 MCP / staging / production 使用不同 RAM 用户，不复用 AK |
| 生产边界 | MCP 不参与生产发布；发布仍走 tag → GitHub Actions → 人工批准 |

### 10.5 方案 C：小 MCP + `aliyun` CLI（2026-11-14）

**架构**：MCP 只保留当前 8 个只读工具；安全组、VPC、Redis、SLS、ACR、账单、ActionTrail 等长尾操作走 `aliyun` CLI；服务器内部操作走 SSH MCP；发布仍走 GitHub Actions。

**为什么 MCP 不再加工具**：实测本机（2026-11-14，0.9.27）：

| 工具数 | 启动耗时 |
| --- | --- |
| 8（当前） | 15.5 秒 |
| 10（+2 个动态工具） | 29.0 秒 |

Claude Code 的 MCP 握手默认 30 秒，加到 10 个就贴着超时线，再加一个必挂。因此**不要往 `--visible-tools` 里加动态工具**；需要新查询时优先用 CLI。改配置后跑 `python scripts/verify-aliyun-mcp.py` 验证启动时间。

**凭据与 profile**：

- `mcp-readonly`：只读，绑定 `deploy/ram/mcp-readonly-policy.json`
- `mcp-operator`：写操作，绑定 `deploy/ram/mcp-readonly-policy.json` + `deploy/ram/cli-operator-policy.json`
- MCP 用户级配置已加 `ALIBABA_CLOUD_PROFILE=mcp-readonly`
- CLI 通过 `--profile mcp-readonly` / `--profile mcp-operator` 选择身份
- AK 只写入 `~/.aliyun/config.json`，不进入仓库、`.mcp.json` 或对话

**CLI 安装位置**：

- 官方 Go CLI v3.5.3：`D:\tools\aliyun-cli\aliyun.exe`
- Bash 入口：`~/bin/aliyun`
- PowerShell 入口：`~\.local\bin\aliyun.cmd`
- 不要用 PyPI 的 `aliyuncli`（2017 年旧包，依赖老 SDK）

**操作说明与占位符**：见 `deploy/ram/README.md`。

**边界纪律**：MCP 与 operator CLI 都不授予删机、重置密码、换系统盘、删 RDS、Flush Redis、删桶、改桶 ACL、`ram:*`；这些动作保留在控制台人工执行。ActionTrail 开启，AK 90 天轮换。

## 11. 存量 trial 延长（一次性，2026-12-06 前完成）

决策依据：ADR-0018 #1。命令：`server/cmd/extendtrials/`（规格 #62、工单 #65/#66）。
范围仅限 **2026-11-15（含）前开通、状态为 `active` 且未删除、仍有 `source='trial' AND order_id IS NULL` 授权、无在期订单、无在期订阅**的园所；目标到期日统一为 **2027-01-31 23:59:59 Asia/Shanghai**。

「在期」口径：

- **在期订单**：`status <> 'cancelled'` 且 `expires_at > now`，不看 `starts_at`——尚未到起算日的已付费订单同样阻断（否则试用会叠加在已付费授权上）。
- **在期订阅**：`source='subscription'` 且 `starts_at <= now AND expires_at > now`（与 `EntitlementRepo.ListActiveByKindergarten` 的领域惯例一致）。
- 边界均为严格大于：恰好 `expires_at = now` 的订单/订阅不再阻断。

### 11.1 流程（dry-run → 运营确认 → apply → 抽检 → revert 演练）

```bash
cd server

# 1) 只读预演：不设 EXTENDTRIALS_ALLOW，数据库不会发生任何变化
go run ./cmd/extendtrials -manifest ./extendtrials-2026-11-16.csv
```

- dry-run **默认拒绝覆盖已存在的 manifest（及其 `.sha256` 侧车）**：覆盖会毁掉运营已确认、用于回滚的清单。确需重新生成时显式传 `-force`；计划为空时不落盘，无需 `-force`（apply 后重跑 dry-run 的常见场景）。
- 输出末尾会列出**排除原因**（政策日后开通 / 园所非在营 / 无 trial / 在期订单 / 在期订阅 / 无需延长），以及**孤儿 trial 授权**（所属园所不存在或已删除，不在扫描集合内）：这类行不纳入本次延长，需运营确认是否另行处理。

产物三个文件，必须一起归档、一起保留在原目录：

| 文件 | 用途 |
|---|---|
| `extendtrials-2026-11-16.csv` | 逐条授权清单（园所、授权 ID、原到期日），apply/revert 的唯一输入 |
| `extendtrials-2026-11-16.csv.sha256` | 校验值侧车文件；apply/revert 只认它，没有手工覆盖哈希的参数 |
| `extendtrials-2026-11-16.csv.summary.csv` | 园所汇总（名称、trial 条数），供运营核对 |

```bash
# 2) 运营逐行确认清单与汇总：园所名单、授权条数、原到期日
#    确认后把 manifest 与 sha256 一起交给执行人（建议只读副本/staging 先跑一遍）

# 3) 写入。缺少 EXTENDTRIALS_ALLOW=1 或 -operator 都会被拒绝
EXTENDTRIALS_ALLOW=1 go run ./cmd/extendtrials \
  -manifest ./extendtrials-2026-11-16.csv \
  -apply -operator "张三"

# PowerShell: $env:EXTENDTRIALS_ALLOW="1" 后再执行同一命令
```

apply 只处理 manifest 中的授权：清单外的数据不变；已是目标日或更晚的行跳过（只延长不回退）；重复执行影响 0 行。写入前命令会先打印目标库（`host:port/库名`，不含凭据）供人工核对；成功后输出执行人、开始/结束时间、影响园所数与行数，并在 `platform_operation_logs` 落一条 `module=billing, action=extend_trials`，`detail` 含影响园所数、园所 ID、行数、目标日与 manifest SHA256。

**写入事务内会按最终口径复核清单内每一所园所**（未删除、状态 `active`、无在期订单、无在期订阅）：dry-run 与 apply 之间可能相隔数天，期间园所签约、停用或删除都会命中；任一园所不再符合即**整体拒绝**并在错误里点名园所 ID，不修改任何行。被拒绝时重新跑 dry-run、确认清单后再执行。

### 11.2 抽检

```sql
-- 期望：清单内园所的 trial 授权 max(expires_at) = 2027-01-31 23:59:59
SELECT kindergarten_id, COUNT(*) AS rows,
       MIN(expires_at) AS min_expires, MAX(expires_at) AS max_expires
FROM entitlements
WHERE deleted_at IS NULL AND source = 'trial' AND order_id IS NULL
  AND kindergarten_id IN (<manifest 中的园所 ID>)
GROUP BY kindergarten_id;

-- 期望：能看到本次执行的 operator / detail；失败的回滚不在其中
SELECT id, operator, module, action, detail, created_at
FROM platform_operation_logs
WHERE action IN ('extend_trials', 'revert_trials')
ORDER BY id DESC LIMIT 5;
```

### 11.3 回滚与演练

回滚使用**同一份 manifest 与 sha256 侧车文件**，不需要重新 dry-run：命令按清单里的 `old_expires_at` 逐条写回，属于**秒级近似恢复**（见下）。

```bash
EXTENDTRIALS_ALLOW=1 go run ./cmd/extendtrials \
  -manifest ./extendtrials-2026-11-16.csv \
  -revert -operator "张三"
```

- 回滚前逐行校验：当前 `expires_at` 必须等于 apply 目标日（或已等于 manifest 原值）。**任一行不等于两者即整体拒绝并点名**，不会覆盖 apply 之后的合法续期/调整。
- 重复回滚是 no-op（0 行），同样落一条 `action=revert_trials` 日志。
- 演练顺序：staging/只读副本 dry-run → apply → 抽检 → revert → 再次抽检确认恢复 → 重新 apply；生产执行前把演练结果与 manifest 一并归档。
- manifest 以**秒**精度记录原到期日，回滚是**秒级近似恢复**而非位级还原：若库里原值带毫秒，revert 只能恢复到秒（业务等价）。需要绝对精确值时先导出原值留档，人工核对。

### 11.4 拒绝条件（命令级护栏）

| 场景 | 行为 |
|---|---|
| `-manifest` 缺失/文件不存在/空文件/只有表头 | 拒绝，并给出明确错误 |
| dry-run 时目标 manifest（或 `.sha256` 侧车）已存在且未传 `-force` | 拒绝覆盖，既有文件原样保留 |
| manifest 版本行或 SHA256 不符 | 拒绝，不写库 |
| **apply 时复核不通过：清单内园所已删除 / 状态非 `active` / 出现 `expires_at > now` 的非取消订单（含未来起算）/ 出现在期订阅** | 整体拒绝，点名园所 ID，事务内不修改任何行 |
| apply/revert 时清单行与库中不一致：授权不存在 / 授权已软删 / 园所 ID 不符 / 园所已软删 / 已不是存量 trial（`source` 变了或已挂 `order_id`） | 整体拒绝，点名具体授权，事务内不修改任何行 |
| 未设 `EXTENDTRIALS_ALLOW=1` | 拒绝（dry-run 不需要该开关） |
| 未传 `-operator` | 拒绝 |
| `-apply` 与 `-revert` 同时使用 | 拒绝 |
| apply 时清单行已 ≥ 目标日 | 跳过，计入「未变更」 |
| revert 时清单行既非目标日也非原值 | 整体拒绝，列出授权 ID 与当前值 |
| 事务内任一写入失败 | 全部回滚，不留下部分更新 |

> revert **不做**口径复核：回滚是撤销已发生的事实，apply 之后园所签约/停用不应阻断回滚；但仍逐行校验当前值未漂移（上一行）。

### 11.5 测试

```bash
cd server
CONFIG_PATH=$(pwd)/configs/app.ini go test ./cmd/extendtrials -count=1
```

`CONFIG_PATH` 用绝对路径：`go test` 的工作目录是包目录（`cmd/extendtrials`），相对路径会找不到 `configs/app.ini` 而让全部数据库用例静默 skip。

测试自动创建并迁移独立 scratch 库 `kindergarten_extendtrials_test_<PID>`（按测试进程 PID 加后缀，并发跑多个 `go test` 进程互不干扰；不碰共享开发库），覆盖 apply/revert/幂等/SHA 与版本校验/写开关/防覆盖/事务回滚。可用 `EXTENDTRIALS_TEST_DSN` 指定其它测试实例。
