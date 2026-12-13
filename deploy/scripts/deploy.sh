#!/usr/bin/env bash
# 由 GitHub Actions 通过 SSH stdin 执行：
#   ssh deploy@host "bash -s -- prod v2026.11.04-1 /tmp/admin-....tar.gz /tmp/website-....tar.gz" < deploy/scripts/deploy.sh
# 只校验 deploy.env 时可加 DEPLOY_VALIDATE_ONLY=1：校验通过即退出，不读 tarball、不动容器。
#
# 顺序：迁移 → 基础种子 → 拉取/启动 api → /ready 探测 → 切换 admin/website symlink → 记录 tag。
# api 必须先于静态包就绪：新静态包可能调用新接口，反序会出现「新页面打旧 api」的 502/404 窗口。
# 迁移或种子失败不动旧 api 与静态包；api 不就绪只回滚 api；静态切换失败则回滚静态与 api。
set -euo pipefail

env=${1:?usage: deploy.sh <prod|staging> <tag> <admin-tar> [website-tar]}
tag=${2:?usage: deploy.sh <prod|staging> <tag> <admin-tar> [website-tar]}
admin_tar=${3:?usage: deploy.sh <prod|staging> <tag> <admin-tar> [website-tar]}
website_tar=${4:-}

case "$env" in
  prod|staging) ;;
  *) echo "invalid env: $env (expected prod|staging)" >&2; exit 2 ;;
esac

# 根目录与配置文件路径可被环境变量覆盖，供 deploy/scripts/tests 在临时目录做黑盒测试；
# 未设置时仍是生产路径。
root="${KINDERGARTEN_ROOT:-/opt/kindergarten/$env}"
port=$([ "$env" = "prod" ] && echo 8080 || echo 8081)
deploy_env="${KINDERGARTEN_DEPLOY_ENV:-/etc/kindergarten/$env/deploy.env}"

# 配置错误必须在任何容器动作之前暴露：否则会以「数据库连不上」出现在迁移容器里，
# 把排查方向带偏。手动回滚不跑迁移，因此 rollback.sh 刻意不做这项校验。
dsn_fail() {
  echo "!! invalid deploy env ($deploy_env): $1" >&2
  echo "   MIGRATE_MYSQL_DSN 需用单引号包住，& 会被 shell 当成后台符号" >&2
  exit 2
}

# 文件不存在是路径问题，不是引号问题；引号提示只留给内容校验失败。
if [ ! -f "$deploy_env" ]; then
  echo "!! deploy env file not found: $deploy_env" >&2
  exit 2
fi

set -a
# shellcheck disable=SC1090
. "$deploy_env"
set +a

dsn=${MIGRATE_MYSQL_DSN:-}
[ -n "$dsn" ] || dsn_fail "MIGRATE_MYSQL_DSN is empty"
case "$dsn" in
  *[[:space:]]*) dsn_fail "MIGRATE_MYSQL_DSN contains whitespace" ;;
  *@tcp\(*) ;;
  *) dsn_fail "MIGRATE_MYSQL_DSN must contain @tcp(" ;;
esac
case "$dsn" in
  *parseTime=True*) ;;
  *) dsn_fail "MIGRATE_MYSQL_DSN must contain parseTime=True" ;;
esac
case "$dsn" in
  *CHANGE_ME*) dsn_fail "MIGRATE_MYSQL_DSN still contains the CHANGE_ME placeholder" ;;
esac

# 只做配置校验（runbook 的发布前 dry validation）：不要求静态包，也不动容器。
if [ "${DEPLOY_VALIDATE_ONLY:-}" = "1" ]; then
  echo "==> deploy env validation OK: $deploy_env"
  exit 0
fi

if [ ! -f "$admin_tar" ]; then
  echo "admin artifact not found: $admin_tar" >&2
  exit 1
fi

if [ -n "$website_tar" ] && [ ! -f "$website_tar" ]; then
  echo "website artifact not found: $website_tar" >&2
  exit 1
fi

wait_ready() {
  local tries=$1
  local _
  for _ in $(seq 1 "$tries"); do
    curl -fsS "http://127.0.0.1:$port/ready" >/dev/null 2>&1 && return 0
    sleep 2
  done
  return 1
}

cd "$root"

prev_tag=""
[ -f .current_tag ] && prev_tag=$(cat .current_tag)
prev_admin=""
[ -L admin/current ] && prev_admin=$(readlink -f admin/current)
prev_website=""
[ -L website/current ] && prev_website=$(readlink -f website/current)

rollback_api() {
  if [ -z "$prev_tag" ]; then
    echo "!! no previous tag recorded; leaving api as-is" >&2
    return 0
  fi
  echo "==> rollback api -> $prev_tag"
  IMAGE_TAG="$prev_tag" docker compose up -d api || true
  wait_ready 15 || true
}

restore_link() {
  local link=$1
  local prev=$2
  if [ -n "$prev" ] && [ -d "$prev" ]; then
    echo "==> restore $link -> $prev"
    ln -sfn "$prev" "$link" || true
  elif [ -L "$link" ]; then
    rm -f "$link" || true
  fi
}

switch_static() {
  echo "==> switch admin ($env $tag)"
  mkdir -p "admin/releases/$tag" || return 1
  tar -xzf "$admin_tar" -C "admin/releases/$tag" || return 1
  ln -sfn "$root/admin/releases/$tag" "$root/admin/current" || return 1

  if [ -n "$website_tar" ]; then
    echo "==> switch website ($env $tag)"
    mkdir -p "website/releases/$tag" || return 1
    tar -xzf "$website_tar" -C "website/releases/$tag" || return 1
    ln -sfn "$root/website/releases/$tag" "$root/website/current" || return 1
  fi
}

echo "==> migrate ($env $tag)"
# deploy.sh 经 SSH stdin 传入（ssh ... < deploy.sh），compose run 默认会转发
# stdin，若容器/客户端读取就会吞掉脚本剩余部分。重定向 /dev/null 防止截断。
IMAGE_TAG="$tag" docker compose --profile migrate run --rm migrate < /dev/null

# 幂等基础种子（字典/膳食/园长角色）。复用 api 服务的挂载与 DML 账号，
# 不另开 compose service；失败即中止，不动旧 api 与静态包。
echo "==> seedbase ($env $tag)"
IMAGE_TAG="$tag" docker compose run --rm --entrypoint /app/kindergarten-seedbase api < /dev/null

echo "==> deploy api ($env $tag)"
IMAGE_TAG="$tag" docker compose pull api
if ! IMAGE_TAG="$tag" docker compose up -d api; then
  echo "!! api failed to start for $env $tag; rolling back" >&2
  rollback_api
  exit 1
fi

if ! wait_ready 30; then
  echo "!! api readiness failed for $env $tag; rolling back" >&2
  rollback_api
  exit 1
fi

if ! switch_static; then
  echo "!! static switch failed for $env $tag; restoring links and api" >&2
  restore_link "$root/admin/current" "$prev_admin"
  restore_link "$root/website/current" "$prev_website"
  rollback_api
  exit 1
fi

printf '%s\n' "$tag" > .current_tag
echo "==> deploy ok: $env $tag"
