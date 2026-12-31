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
  # Compose 已通过检查。启动命令即使报错，也可能已替换容器。
  if [[ $1 == up ]]; then api_attempted=true; fi
  docker compose "$@" </dev/null
}

check_miniapps() {
  pinned_compose "$1" run --rm --pull missing --no-deps --entrypoint /app/kindergarten-check-miniapps api "$env"
}

wait_ready() {
  local tries=$1 attempt
  for ((attempt = 0; attempt < tries; attempt++)); do
    curl -fsS "http://127.0.0.1:$port/ready" >/dev/null 2>&1 && return 0
    sleep 2 || return 1
  done
  return 1
}

if ! valid_tag "$tag" || [[ -L .current_tag || ( -e .current_tag && ! -f .current_tag ) ]]; then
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

api_attempted=false
switch_started=false
prev_tag=
prev_digest=
declare -A static_stage=()
pending=$(mktemp -d "$root/.rollback.XXXXXXXX")

original_marker() {
  if [[ -f $pending/previous-tag ]]; then
    [[ -f .current_tag && ! -L .current_tag ]] && cmp -s "$pending/previous-tag" .current_tag
  else
    [[ ! -e .current_tag && ! -L .current_tag ]]
  fi
}

committed_marker() {
  [[ -f .current_tag && ! -L .current_tag && .current_tag -ef $pending/new-tag ]] &&
    printf '%s\n' "$tag" | cmp -s - .current_tag
}

link_target() {
  # 保留链接目标中可能存在的尾部换行。
  readlink -n -- "$1" && printf '.'
}

original_link() {
  local link=$1 backup=$2 actual saved
  if [[ -L $backup ]]; then
    [[ -L $link && -d $link ]] && actual=$(link_target "$link") &&
      saved=$(link_target "$backup") && [[ $actual == "$saved" ]]
  else
    [[ ! -e $link && ! -L $link ]]
  fi
}

target_link() {
  local link=$1 release=$2 actual
  [[ -L $link && $link -ef $release ]] && actual=$(link_target "$link") &&
    [[ $actual == "$release." ]]
}

restore_rollback() {
  local i part link stage previous_target
  if ! original_marker && ! committed_marker; then
    echo "!! .current_tag changed during rollback; refusing to overwrite it" >&2
    return 1
  fi
  for part in "${parts[@]}"; do
    link="$root/$part/current"
    if ! original_link "$link" "${static_stage[$part]}/previous" &&
        ! target_link "$link" "$root/$part/releases/$tag"; then
      echo "!! $link changed during rollback; refusing to overwrite it" >&2
      return 1
    fi
  done

  # 此时旧静态可兼容两套 API。先恢复回滚前的 API，再恢复依赖它的静态。
  if [[ $api_attempted == true ]]; then
    if [[ -z $prev_digest || $(recorded_digest "$prev_tag") != "$prev_digest" ]] ||
        ! check_miniapps "$prev_digest"; then
      echo "!! cannot verify pre-rollback API image; refusing to restore it" >&2
      return 1
    fi
    echo "==> restore API ($env $prev_tag)"
    if ! pinned_compose "$prev_digest" up -d --pull never --no-build api || ! wait_ready 15; then
      echo "!! pre-rollback API $prev_tag failed to recover" >&2
      return 1
    fi
  fi

  # admin/current 最后恢复，保留发布脚本对半切换状态的检测。
  for ((i = ${#parts[@]} - 1; i >= 0; i--)); do
    part=${parts[$i]}
    link="$root/$part/current"
    stage=${static_stage[$part]}
    if original_link "$link" "$stage/previous"; then continue; fi
    if ! target_link "$link" "$root/$part/releases/$tag"; then
      echo "!! $link changed during rollback; refusing to overwrite it" >&2
      return 1
    fi
    if [[ -L $stage/previous ]]; then
      previous_target=$(link_target "$stage/previous") || return 1
      previous_target=${previous_target%.}
      if [[ $previous_target != /* ]]; then previous_target="$root/$part/$previous_target"; fi
      if [[ ! -d $previous_target ]]; then
        echo "!! pre-rollback static release no longer exists: $previous_target" >&2
        return 1
      fi
      cp -P -- "$stage/previous" "$stage/restore" && mv -T -- "$stage/restore" "$link" || return 1
    else
      rm -f -- "$link" || return 1
    fi
    original_link "$link" "$stage/previous" || return 1
  done

  if ! original_marker; then
    committed_marker || return 1
    if [[ -f $pending/previous-tag ]]; then
      cp -p -- "$pending/previous-tag" "$pending/restore-tag" &&
        mv -T -- "$pending/restore-tag" .current_tag || return 1
    else
      rm -f -- .current_tag || return 1
    fi
    original_marker || return 1
  fi
  echo "==> restored pre-rollback release ${prev_tag:-<unrecorded>}"
}

cleanup_pending() {
  local stage
  for stage in "${static_stage[@]}"; do
    rm -f -- "$stage/previous" "$stage/next" "$stage/restore" && rmdir -- "$stage" || return 1
  done
  rm -f -- "$pending/previous-tag" "$pending/new-tag" "$pending/commit-tag" "$pending/restore-tag" &&
    rmdir -- "$pending"
}

finish_rollback() {
  local result=$?
  trap - EXIT
  trap '' HUP INT TERM
  if [[ $result != 0 && $switch_started == true ]] && ! restore_rollback; then
    echo "!! rollback recovery failed; isolate traffic, manual recovery required" >&2
    printf '!! retained recovery files: %s\n' "$pending" "${static_stage[@]}" >&2
  elif ! cleanup_pending; then
    echo "!! could not remove rollback staging files: $pending" >&2
  fi
  exit "$result"
}

trap finish_rollback EXIT
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM

if [[ -f .current_tag ]]; then
  cp -p -- .current_tag "$pending/previous-tag"
  prev_tag=$(cat "$pending/previous-tag")
  if valid_tag "$prev_tag"; then
    prev_digest=$(recorded_digest "$prev_tag" 2>/dev/null) || prev_digest=
  else
    prev_tag=
  fi
fi
printf '%s\n' "$tag" > "$pending/new-tag"
# 保留同一 inode 的副本，信号或移动报错后仍可分辨本次写入与外部写入。
ln -T -- "$pending/new-tag" "$pending/commit-tag"

for part in "${parts[@]}"; do
  link="$root/$part/current"
  stage=$(mktemp -d "$root/$part/.rollback.XXXXXXXX")
  static_stage[$part]=$stage
  if [[ -L $link && -d $link ]]; then
    cp -P -- "$link" "$stage/previous"
  elif [[ -e $link || -L $link ]]; then
    echo "!! invalid static link: $link" >&2
    exit 1
  fi
  ln -sT -- "$root/$part/releases/$tag" "$stage/next"
done

for part in "${parts[@]}"; do
  echo "==> switch $part ($env $tag)"
  link="$root/$part/current"
  release="$root/$part/releases/$tag"
  stage=${static_stage[$part]}
  switch_started=true
  if ! original_link "$link" "$stage/previous" || ! mv -T -- "$stage/next" "$link" ||
      ! target_link "$link" "$release"; then
    echo "!! failed to switch $part; refusing API rollback" >&2
    exit 1
  fi
done

echo "==> rollback api ($env $tag)"
if ! pinned_compose "$target_digest" up -d --pull never --no-build api; then
  echo "!! rollback target $tag failed to start" >&2
  exit 1
fi

if ! wait_ready 30; then
  echo "!! rollback target $tag is not ready" >&2
  exit 1
fi

for part in "${parts[@]}"; do
  if ! target_link "$root/$part/current" "$root/$part/releases/$tag"; then
    echo "!! $part static link changed before rollback marker commit" >&2
    exit 1
  fi
done
if ! original_marker || ! mv -T -- "$pending/commit-tag" .current_tag || ! committed_marker; then
  echo "!! failed to commit rollback marker" >&2
  exit 1
fi
echo "==> rollback ok: $env $tag"
