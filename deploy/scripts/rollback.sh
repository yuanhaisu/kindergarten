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
unset COMPOSE_FILE CONFIRMED_STOPPED_API_ID
if [ -f "$deploy_env" ]; then
  set -a
  # shellcheck disable=SC1090
  . "$deploy_env"
  set +a
fi

# 停服交接只认本次受控文件中的完整源容器 ID，不采信调用方的残留环境。
readonly stopped_source=${CONFIRMED_STOPPED_API_ID-}
if [[ -v CONFIRMED_STOPPED_API_ID && ! $stopped_source =~ ^[0-9a-f]{64}$ ]]; then
  echo "!! invalid stopped API confirmation" >&2
  exit 2
fi
unset CONFIRMED_STOPPED_API_ID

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

# 返回通过小程序环境和挂载校验的完整镜像引用。
configured_api_image() {
  local -x IMAGE_DIGEST=$1
  if ! docker compose --profile '*' config --format json </dev/null 2>/dev/null |
      jq -ers --arg digest "$IMAGE_DIGEST" --arg profile "$miniapp_profile" '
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

        if length == 1 and (
          .[0].services |
          .api.environment.KINDERGARTEN_MINIAPP_PROFILE == $profile and
          (.api.environment | has("MYSQL_DSN") | not) and
          (.seedbase.environment | has("MYSQL_DSN") | not) and
          same_app_config and
          ([.api, .migrate, .seedbase] |
            .[0].image as $image |
            ($image | endswith("/kindergarten-server@" + $digest)) and
            all(.[]; .image == $image and .build == null))
        ) then .[0].services.api.image else false end
      ' 2>/dev/null; then
    echo "!! Compose must use the verified image, API miniapp profile $miniapp_profile and verified app.ini settings" >&2
    return 1
  fi
}

# 每一步均核对镜像、API 的小程序环境和应用配置挂载。回滚不执行迁移。
pinned_compose() {
  local -x IMAGE_DIGEST=$1
  shift
  configured_api_image "$IMAGE_DIGEST" >/dev/null || return 1
  # Compose 已通过检查。启动命令即使报错，也可能已替换容器。
  if [[ $1 == up ]]; then api_attempted=true; fi
  docker compose "$@" </dev/null
}

check_miniapps() {
  pinned_compose "$1" run --rm --pull missing --no-deps --entrypoint /app/kindergarten-check-miniapps api "$env"
}

# 记录绑定仓库摘要，实际容器绑定本机镜像 ID。两者经固定镜像引用核对。
# 仅交接前允许由运维明确指认的已停源，目标必须运行，恢复则保持交接前状态。
candidate_api_id=""
candidate_api_image=""
api_matches() {
  local -x IMAGE_DIGEST=$1
  local mode=${2:-running} image id expected actual
  if ! image=$(configured_api_image "$IMAGE_DIGEST") ||
     ! id=$(docker compose ps --all --quiet api </dev/null 2>/dev/null) ||
     [[ ! $id =~ ^[a-f0-9]{64}$ ]] ||
     ! expected=$(docker image inspect --format '{{.Id}}' "$image" </dev/null 2>/dev/null) ||
     [[ ! $expected =~ ^sha256:[a-f0-9]{64}$ ]] ||
     ! actual=$(docker container inspect --format '{{.State.Status}} {{.Image}}' "$id" </dev/null 2>/dev/null); then
    return 1
  fi
  if [[ $mode == source && -n $stopped_source ]]; then
    [[ $id == "$stopped_source" ]] || return 1
    mode=stopped
  fi
  if [[ -n $candidate_api_id && $mode != stopped &&
        ( $id != "$candidate_api_id" || $expected != "$candidate_api_image" ) ]]; then return 1; fi
  case "$mode" in
    created)
      [[ $id != "$stopped_source" && $actual == "created $expected" ]] || return 1
      candidate_api_id=$id
      candidate_api_image=$expected
      (umask 077; printf '%s %s\n' "$id" "$expected" > "$pending/candidate-api") ;;
    candidate-created) [[ $actual == "created $expected" ]] ;;
    stopped|candidate-stopped) [[ $actual == "exited $expected" || $actual == "created $expected" ]] ;;
    running|source) [[ $actual == "running $expected" ]] ;;
    *) return 1 ;;
  esac
}

# Compose 故障不应阻止停调度。只用 Engine 复核并停止已记录的完整 ID。
candidate_api_status() {
  local actual
  actual=$(docker container inspect --format '{{.State.Status}} {{.Image}}' "$candidate_api_id" </dev/null 2>/dev/null) &&
    [[ ${actual#* } == "$candidate_api_image" ]] || return 1
  printf '%s\n' "${actual%% *}"
}

stop_candidate_api() {
  local status
  [[ -n $candidate_api_id && -n $candidate_api_image ]] || return 1
  status=$(candidate_api_status) || return 1
  case "$status" in
    running|restarting)
      docker container stop "$candidate_api_id" </dev/null >/dev/null 2>&1 || return 1
      [[ $(candidate_api_status) == exited ]] || return 1 ;;
    created|exited) ;;
    *) return 1 ;;
  esac
}

restore_api() {
  if [[ -n $stopped_source ]]; then
    # 启动旧 API 会一并启动调度。只按已复核的原镜像重建，并确认处于停服状态。
    api_matches "$target_digest" candidate-stopped &&
      pinned_compose "$1" up --no-start --no-deps --force-recreate --pull never --no-build api &&
      api_matches "$1" stopped
  else
    pinned_compose "$1" up -d --pull never --no-build api &&
      wait_ready 15 && api_matches "$1"
  fi
}

valid_index() {
  local index=$1/index.html
  [[ -f $index && ! -L $index && -r $index && -s $index ]]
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
  if ! valid_index "$release"; then
    echo "!! $part release must contain a readable, nonempty regular index.html: $release" >&2
    exit 1
  fi
  link="$root/$part/current"
  if [[ ( -e $link || -L $link ) && ( ! -L $link || ! -d $link ) ]]; then
    echo "!! invalid static link: $link" >&2
    exit 1
  fi
done

target_digest=$(recorded_digest "$tag")

api_attempted=false
switch_started=false
prev_tag=
prev_digest=
declare -A static_stage=()
pending=$(mktemp -d "$root/.rollback.XXXXXXXX")

original_marker() {
  [[ -f .current_tag && ! -L .current_tag ]] && cmp -s "$pending/previous-tag" .current_tag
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
  [[ -L $backup && -L $link && -d $link ]] && actual=$(link_target "$link") &&
    saved=$(link_target "$backup") && [[ $actual == "$saved" ]]
}

target_link() {
  local link=$1 release=$2 actual
  [[ -L $link && $link -ef $release ]] && actual=$(link_target "$link") &&
    [[ $actual == "$release." ]]
}

valid_source_static() {
  local part=$1 directory=$2 admin_release="$root/admin/releases/$prev_tag"
  valid_index "$directory" &&
    { [[ $part == website ]] || [[ -d $admin_release && ! -L $admin_release && $directory -ef $admin_release ]]; }
}

restore_rollback() {
  local i part link stage previous_target
  if ! original_marker && ! committed_marker; then
    echo "!! .current_tag changed during rollback; refusing to overwrite it" >&2
    return 1
  fi
  if [[ -n $stopped_source && $api_attempted == true ]]; then
    if [[ -n $candidate_api_id ]]; then
      stop_candidate_api || return 1
    else
      # Precreation may fail before changing anything. Restore only the
      # links if the exact approved source is still present and stopped.
      original_marker && [[ $(recorded_digest "$prev_tag") == "$prev_digest" ]] &&
        api_matches "$prev_digest" source || return 1
      api_attempted=false
    fi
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
    if ! restore_api "$prev_digest"; then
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
    previous_target=$(link_target "$stage/previous") || return 1
    previous_target=${previous_target%.}
    if [[ $previous_target != /* ]]; then previous_target="$root/$part/$previous_target"; fi
    if ! valid_source_static "$part" "$previous_target"; then
      echo "!! invalid pre-rollback static release: $previous_target" >&2
      return 1
    fi
    cp -P -- "$stage/previous" "$stage/restore" && mv -T -- "$stage/restore" "$link" || return 1
    original_link "$link" "$stage/previous" || return 1
  done

  if ! original_marker; then
    committed_marker || return 1
    cp -p -- "$pending/previous-tag" "$pending/restore-tag" &&
      mv -T -- "$pending/restore-tag" .current_tag || return 1
    original_marker || return 1
  fi
  echo "==> restored pre-rollback release $prev_tag"
}

cleanup_pending() {
  local stage
  for stage in "${static_stage[@]}"; do
    rm -f -- "$stage/previous" "$stage/next" "$stage/restore" && rmdir -- "$stage" || return 1
  done
  rm -f -- "$pending/previous-tag" "$pending/new-tag" "$pending/commit-tag" "$pending/restore-tag" "$pending/candidate-api" &&
    rmdir -- "$pending"
}

finish_rollback() {
  local result=$?
  trap - EXIT
  trap '' HUP INT TERM
  if [[ $result != 0 && $switch_started == true ]] &&
      { [[ -z $stopped_source ]] || ! committed_marker; } && ! restore_rollback; then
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

if [[ ! -f .current_tag || -L .current_tag ]] ||
    ! cp -pP -- .current_tag "$pending/previous-tag" ||
    [[ -L $pending/previous-tag ]] ||
    ! read -r prev_tag < "$pending/previous-tag" ||
    ! valid_tag "$prev_tag" ||
    ! printf '%s\n' "$prev_tag" | cmp -s - "$pending/previous-tag"; then
  echo "!! missing or invalid current release marker" >&2
  exit 1
fi
prev_digest=$(recorded_digest "$prev_tag")

for part in "${parts[@]}"; do
  link="$root/$part/current"
  if [[ ! -L $link || ! -d $link ]] || ! valid_source_static "$part" "$link"; then
    echo "!! invalid current $part release: $link; refusing to roll back" >&2
    exit 1
  fi
  stage=$(mktemp -d "$root/$part/.rollback.XXXXXXXX")
  static_stage[$part]=$stage
  cp -P -- "$link" "$stage/previous"
done

# 先验证两套镜像及源 API 实际状态，故障源无需先通过 /ready。
check_miniapps "$target_digest"
if ! check_miniapps "$prev_digest" || ! api_matches "$prev_digest" source; then
  echo "!! cannot verify pre-rollback API image or miniapp configuration; refusing to roll back" >&2
  exit 1
fi

printf '%s\n' "$tag" > "$pending/new-tag"
# 保留同一 inode 的副本，信号或移动报错后仍可分辨本次写入与外部写入。
ln -T -- "$pending/new-tag" "$pending/commit-tag"
for part in "${parts[@]}"; do
  ln -sT -- "$root/$part/releases/$tag" "${static_stage[$part]}/next"
done

if ! original_marker || [[ $(recorded_digest "$prev_tag") != "$prev_digest" ]]; then
  echo "!! current release marker or image record changed before rollback" >&2
  exit 1
fi
for part in "${parts[@]}"; do
  link="$root/$part/current"
  if ! original_link "$link" "${static_stage[$part]}/previous" || ! valid_source_static "$part" "$link"; then
    echo "!! $link changed before rollback; refusing to overwrite it" >&2
    exit 1
  fi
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

if [[ -n $stopped_source ]] && ! api_matches "$prev_digest" source; then
  echo "!! stopped API changed during rollback; refusing to start target" >&2
  exit 1
fi
echo "==> rollback api ($env $tag)"
start_options=()
if [[ -n $stopped_source ]]; then
  if ! original_marker ||
     ! pinned_compose "$target_digest" up --no-start --no-deps --force-recreate --pull never --no-build api >/dev/null 2>&1 ||
     ! api_matches "$target_digest" created || ! api_matches "$target_digest" candidate-created; then
    echo "!! could not verify stopped handoff API creation; checking original state" >&2
    exit 1
  fi
  start_options=(--no-recreate)
fi
if ! pinned_compose "$target_digest" up -d "${start_options[@]}" --pull never --no-build api; then
  echo "!! rollback target $tag failed to start" >&2
  exit 1
fi

if ! wait_ready 30 || ! api_matches "$target_digest"; then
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
