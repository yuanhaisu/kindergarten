#!/usr/bin/env bash
# 手动回滚到指定 tag：
#   bash deploy/scripts/rollback.sh prod v2026.11.03-1
#
# 顺序：先切 admin/website symlink，再切 api 并等 /ready。
# 与发布顺序相反：回滚窗口里旧静态 + 新 api 是安全的（ADR-0009 向后兼容），
# 反过来则会让新静态页面打到旧 api。
set -euo pipefail

env=${1:?usage: rollback.sh <prod|staging> <tag>}
tag=${2:?usage: rollback.sh <prod|staging> <tag>}

case "$env" in
  prod|staging) ;;
  *) echo "invalid env: $env" >&2; exit 2 ;;
esac

# 根目录与配置文件路径可被环境变量覆盖，供 deploy/scripts/tests 在临时目录做黑盒测试；
# 未设置时仍是生产路径。
root="${KINDERGARTEN_ROOT:-/opt/kindergarten/$env}"
port=$([ "$env" = "prod" ] && echo 8080 || echo 8081)
deploy_env="${KINDERGARTEN_DEPLOY_ENV:-/etc/kindergarten/$env/deploy.env}"
# 交互式 shell 遗留值不能补齐 deploy.env 漏掉的键，也不能悄悄改变预发类型。
readonly requested_compose=${COMPOSE_FILE:-}
unset COMPOSE_FILE
if [ -f "$deploy_env" ]; then
  set -a
  # shellcheck disable=SC1090
  . "$deploy_env"
  set +a
fi

# 发布和回滚经 SSH 单独传入，固定使用主文件和同目录 .env。仅专属预发可显式叠加。
export COMPOSE_FILE="${COMPOSE_FILE:-docker-compose.yml}" COMPOSE_PATH_SEPARATOR=:
if [[ -n $requested_compose && $requested_compose != "$COMPOSE_FILE" ]]; then
  echo "!! Compose selection does not match deployment configuration" >&2
  exit 2
fi
case "$env:$COMPOSE_FILE" in
  prod:docker-compose.yml) readonly miniapp_profile=production ;;
  staging:docker-compose.yml) readonly miniapp_profile=shared-staging ;;
  staging:docker-compose.yml:docker-compose.staging-dedicated.yml) readonly miniapp_profile=staging ;;
  *) echo "invalid Compose selection for deployment target" >&2; exit 2 ;;
esac

cd "$root"

# 两个脚本均可单独通过 SSH stdin 执行，不能依赖远端另装一份公共脚本。
exec 9< .
flock -n 9 || { echo "!! deployment already in progress" >&2; exit 1; }

valid_tag() {
  [[ $1 =~ ^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$ ]]
}

# 只接受本环境该版本的单行成功记录，拒绝链接、错位和尾随内容。
recorded_digest() {
  local file=".release-images/$1" saved_env saved_tag digest
  valid_tag "$1" && [[ ! -L .release-images && -f $file && ! -L $file ]] &&
    read -r saved_env saved_tag digest < "$file" &&
    [[ $saved_env == "$env" && $saved_tag == "$1" && $digest =~ ^sha256:[0-9a-f]{64}$ ]] &&
    printf '%s %s %s\n' "$env" "$1" "$digest" | cmp -s - "$file" || {
      echo "!! missing or invalid verified image record" >&2
      return 1
    }
  printf '%s\n' "$digest"
}

# 每一步均核对镜像、API 的小程序环境和应用配置挂载。回滚不执行迁移。
pinned_compose() {
  local -x IMAGE_DIGEST=$1
  shift
  if ! docker compose --profile '*' config --format json </dev/null 2>/dev/null |
      jq -es --arg digest "$IMAGE_DIGEST" --arg profile "$miniapp_profile" '
        def app_mount($target):
          [.volumes[]? | select(.target == $target)] |
          if length == 1 then .[0] else null end;

        def same_app_config:
          .api.environment.CONFIG_PATH as $target |
          (.api | app_mount($target) | .source) as $source |
          ($target | startswith("/") and endswith("/app.ini")) and
          ($source | startswith("/")) and
          all(.api, .migrate, .seedbase;
            .environment.CONFIG_PATH == $target and
            (app_mount($target) | .type == "bind" and .source == $source and .read_only == true));

        length == 1 and (
          .[0].services |
          .api.environment.KINDERGARTEN_MINIAPP_PROFILE == $profile and
          (.api.environment | has("MYSQL_DSN") | not) and
          (.seedbase.environment | has("MYSQL_DSN") | not) and
          same_app_config and
          ([.api, .migrate, .seedbase] |
            .[0].image as $image |
            ($image | endswith("/kindergarten-server@" + $digest)) and
            all(.[]; .image == $image and .build == null))
        )
      ' >/dev/null 2>&1; then
    echo "!! Compose must use the verified image, API miniapp profile $miniapp_profile and verified app.ini settings" >&2
    return 1
  fi
  docker compose "$@" </dev/null
}

check_miniapps() {
  pinned_compose "$1" run --rm --pull missing --no-deps --entrypoint /app/kindergarten-check-miniapps api "$env"
}

if ! valid_tag "$tag" || [[ -L .current_tag ]]; then
  echo "!! invalid release tag or image history path" >&2
  exit 2
fi

if [ ! -d "admin/releases/$tag" ]; then
  echo "admin release not found: $root/admin/releases/$tag; refusing to roll back" >&2
  exit 1
fi

# 先核对全部待切入口。实目录会让 ln 在其下另建链接，损坏链接则没有可核对的原目标。
parts=(admin)
if [[ -e website/releases/$tag || -L website/releases/$tag ]]; then
  parts+=(website)
else
  echo "website release not found: $root/website/releases/$tag (keep current)" >&2
fi
for part in "${parts[@]}"; do
  release="$root/$part/releases/$tag"
  if [[ ! -d $release || -L $release ]]; then
    echo "!! invalid $part release directory: $release; refusing to roll back" >&2
    exit 1
  fi
  index="$release/index.html"
  if [[ ! -f $index || -L $index || ! -r $index || ! -s $index ]]; then
    echo "!! $part release must contain a readable, nonempty regular index.html: $release" >&2
    exit 1
  fi
  link="$root/$part/current"
  if [[ ( -e $link || -L $link ) && ( ! -L $link || ! -d $link ) ]]; then
    echo "!! invalid static link: $link" >&2
    exit 1
  fi
done

# 在首次切换前验证目标镜像认识当前专属配置。旧版或缺失预检入口时保持原状。
target_digest=$(recorded_digest "$tag")
check_miniapps "$target_digest"
pending=$(mktemp .current_tag.XXXXXXXX)
trap 'rm -f "$pending"' EXIT
printf '%s\n' "$tag" > "$pending"

for part in "${parts[@]}"; do
  echo "==> switch $part ($env $tag)"
  link="$root/$part/current"
  release="$root/$part/releases/$tag"
  if ! ln -sfn "$release" "$link" || ! [[ -L $link && $link -ef $release ]]; then
    echo "!! failed to switch $part; refusing API rollback; manual recovery required" >&2
    exit 1
  fi
done

echo "==> rollback api ($env $tag)"
pinned_compose "$target_digest" up -d --pull never --no-build api

ready=false
for _ in $(seq 1 30); do
  if curl -fsS "http://127.0.0.1:$port/ready" >/dev/null 2>&1; then
    ready=true
    break
  fi
  sleep 2
done

if [ "$ready" != "true" ]; then
  echo "!! rollback target $tag is not ready; static links already switched" >&2
  exit 1
fi

mv -T "$pending" .current_tag
echo "==> rollback ok: $env $tag"
