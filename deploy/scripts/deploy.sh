#!/usr/bin/env bash
# 由 GitHub Actions 通过 SSH stdin 执行：
#   ssh deploy@host "bash -s -- prod v2026.11.04-1 /tmp/admin-....tar.gz $digest" < deploy/scripts/deploy.sh
# 只校验 deploy.env 时可加 DEPLOY_VALIDATE_ONLY=1：校验通过即退出，不读 tarball、不动容器。
#
# 顺序：按摘要拉取并预检 → 校验静态包 → 迁移 → 基础种子 → 启动 api → /ready 探测 → 切换静态链接 → 记录版本。
# api 必须先于静态包就绪：新静态包可能调用新接口，反序会出现「新页面打旧 api」的 502/404 窗口。
# 迁移或种子失败不动旧 api 与静态包；api 不就绪只回滚 api；静态切换失败须先确认旧入口已恢复。
set -euo pipefail

usage='usage: deploy.sh <prod|staging> <tag> <admin-tar> <sha256:digest> [website-tar]'
env=${1:?"$usage"}
tag=${2:?"$usage"}
admin_tar=${3:?"$usage"}
readonly release_digest=${4:-}
website_tar=${5:-}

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

# 交互式 shell 遗留值不能补齐 deploy.env 漏掉的键，也不能悄悄改变预发类型。
readonly requested_compose=${COMPOSE_FILE:-}
unset COMPOSE_FILE MIGRATE_MYSQL_DSN CONFIRMED_STOPPED_API_ID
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

# 仅输出核对后的容器名或镜像引用，配置和凭据不会进入诊断。
verified_api_field() {
  local -x IMAGE_DIGEST=$1
  if ! docker compose --profile '*' config --format json </dev/null 2>/dev/null |
      jq -ers --arg field "${2:-container_name}" --arg digest "$IMAGE_DIGEST" --arg profile "$miniapp_profile" '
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
          .migrate.environment.MYSQL_DSN == env.MIGRATE_MYSQL_DSN and
          same_app_config and
          ([.api, .migrate, .seedbase] |
            .[0].image as $image |
            ($image | endswith("/kindergarten-server@" + $digest)) and
            all(.[]; .image == $image and .build == null))
        ) then .[0].services.api[$field] // "" else false end
      ' 2>/dev/null; then
    echo "!! Compose must use the verified image, API miniapp profile $miniapp_profile and verified app.ini and migration settings" >&2
    return 1
  fi
}

# 只做配置校验（runbook 的发布前 dry validation）：不要求静态包，也不动容器。
if [ "${DEPLOY_VALIDATE_ONLY:-}" = "1" ]; then
  echo "==> deploy env validation OK: $deploy_env COMPOSE_FILE=$COMPOSE_FILE"
  exit 0
fi

# 手工迁移持有同一把目录锁。这里只核对渲染后的配置，既不拉取镜像也不运行服务。
if [[ ${DEPLOY_VALIDATE_ONLY:-} == compose ]]; then
  [[ $# == 4 && $release_digest =~ ^sha256:[0-9a-f]{64}$ ]] || exit 2
  cd "$root"
  verified_api_field "$release_digest" >/dev/null || exit 1
  echo "==> Compose migration settings verified"
  exit 0
fi

# 正式执行只信任此次发布的构建摘要。禁止从进程、deploy.env 或 .env 补齐。
if [[ ! $release_digest =~ ^sha256:[0-9a-f]{64}$ || $# -gt 5 ]]; then
  echo "!! invalid release tag or missing/invalid image digest; $usage" >&2
  exit 2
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

pinned_compose() {
  local -x IMAGE_DIGEST=$1
  shift
  verified_api_field "$IMAGE_DIGEST" >/dev/null || return 1
  if [[ $1 == up && ( $2 == -d || -n $stopped_source ) ]]; then api_attempted=true; fi
  docker compose "$@" </dev/null
}

# api 服务标签和主机上的同名容器各自都可能代表未记账的旧站。
require_empty_api() {
  local -x IMAGE_DIGEST=$release_digest
  local api_name project_api name_matches
  api_name=$(verified_api_field "$IMAGE_DIGEST") || return 1
  if [[ ! $api_name =~ ^[a-zA-Z0-9][a-zA-Z0-9_.-]*$ ]] ||
     ! project_api=$(docker compose ps --all --quiet api </dev/null 2>/dev/null) ||
     ! name_matches=$(docker ps --all --filter "name=$api_name" --format '{{.Names}}' </dev/null 2>/dev/null); then
    echo "!! could not verify the absence of an existing API container" >&2
    return 1
  fi
  if [[ -n $project_api ]] || grep -Fxq -- "$api_name" <<< "$name_matches"; then
    echo "!! missing current version for existing API container" >&2
    return 1
  fi
}

# 首发和停服交接均先创建不启动，失败时只停止本次确认的候选。
candidate_api_id=""
candidate_api_image=""

# 记录绑定仓库摘要，实际容器绑定本机镜像 ID。两者经固定镜像引用核对。
# 仅交接前允许由运维明确指认的已停源，目标必须运行，恢复则保持交接前状态。
api_matches() {
  local -x IMAGE_DIGEST=$1
  local mode=${2:-running} image id expected actual
  if ! image=$(verified_api_field "$IMAGE_DIGEST" image) ||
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
      (umask 077; printf '%s %s\n' "$id" "$expected" > "$candidate_api_receipt") ;;
    candidate-created) [[ $actual == "created $expected" ]] ;;
    stopped|candidate-stopped) [[ $actual == "exited $expected" || $actual == "created $expected" ]] ;;
    running|source) [[ $actual == "running $expected" ]] ;;
    *) return 1 ;;
  esac
}

# Compose 配置或查询本身也可能是发布失败的原因。先由 Engine 核对并停止
# 已记录的完整 ID，再确认项目状态。不能根据名称或新查询到的替代 ID 停服。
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
    api_matches "$release_digest" candidate-stopped &&
      pinned_compose "$1" up --no-start --no-deps --force-recreate --pull never --no-build api &&
      api_matches "$1" stopped
  else
    pinned_compose "$1" up -d --pull never --no-build api &&
      wait_ready 15 && api_matches "$1"
  fi
}

check_miniapps() {
  pinned_compose "$1" run --rm --pull missing --no-deps --entrypoint /app/kindergarten-check-miniapps api "$env"
}

if ! valid_tag "$tag" || [[ -L .release-images || -L .current_tag ]]; then
  echo "!! invalid release tag or image history path" >&2
  exit 2
fi
prev_tag=""
prev_digest=""
if [[ -e .current_tag ]]; then
  [[ -f .current_tag ]] || exit 1
  prev_tag=$(cat .current_tag)
  printf '%s\n' "$prev_tag" | cmp -s - .current_tag || {
    echo "!! malformed current version record" >&2
    exit 1
  }
  prev_digest=$(recorded_digest "$prev_tag")
elif [[ -e admin/current || -L admin/current ]]; then
  echo "!! missing current version for existing site" >&2
  exit 1
else
  if [[ -n $stopped_source ]]; then
    echo "!! stopped API confirmation requires a recorded site" >&2
    exit 1
  fi
  require_empty_api
fi

# 发布前检查旧站升级前提及同名版本。只在 API 与静态切换均通过后提交记录。
record=".release-images/$tag"
mkdir -p -m 700 .release-images
if [[ -e $record || -L $record ]]; then
  existing=$(recorded_digest "$tag")
  if [[ $existing != "$release_digest" ]]; then
    echo "!! release tag already bound to another image digest" >&2
    exit 1
  fi
fi
pending=$(mktemp -d .release-images/.pending.XXXXXXXX)
candidate_api_receipt="$pending/candidate-api"
if [[ -z $prev_tag ]]; then candidate_api_receipt="$pending/first-api"; fi
declare -A static_stage=()
cleanup_pending() {
  local stage
  for stage in "${static_stage[@]}"; do
    rm -rf -- "$stage"
  done
  if [[ -f $pending/first-api ]]; then
    if ! release_committed; then
      echo "!! retained first API identity: $pending/first-api" >&2
      return 0
    fi
    rm -f "$pending/first-api"
  fi
  rm -f "$pending/image" "$pending/tag" "$pending/commit-tag" "$pending/candidate-api"
  rmdir "$pending"
}
trap cleanup_pending EXIT
(umask 077; printf '%s %s %s\n' "$env" "$tag" "$release_digest" > "$pending/image")
printf '%s\n' "$tag" > "$pending/tag"

# ln -sfn 遇到实目录会在目录内创建子链接。切换前须能确定入口及其恢复目标。
previous_release() {
  local link=$1 index=$1/index.html
  if [[ ! -e $link && ! -L $link ]]; then return 0; fi
  if [[ ! -L $link || ! -d $link ]]; then
    echo "!! invalid static link: $link" >&2
    return 1
  fi
  if [[ ! -f $index || -L $index || ! -r $index || ! -s $index ]]; then
    echo "!! unusable current entry: $index" >&2
    return 1
  fi
  readlink -f "$link"
}

prev_admin=$(previous_release admin/current)
if [[ -n $prev_tag ]] && ! [[ -n $prev_admin && ! -L admin/releases/$prev_tag && $prev_admin -ef admin/releases/$prev_tag ]]; then
  echo "!! admin/current does not match .current_tag; manual recovery required" >&2
  exit 1
fi
prev_website=""
if [[ -n $website_tar ]]; then prev_website=$(previous_release website/current); fi

rollback_api() {
  if [[ $(recorded_digest "$prev_tag") != "$prev_digest" ]] || ! check_miniapps "$prev_digest"; then
    echo "!! previous API failed miniapp preflight; refusing rollback" >&2
    return 1
  fi
  echo "==> rollback api -> $prev_tag"
  if ! restore_api "$prev_digest"; then
    echo "!! previous API failed to recover" >&2
    return 1
  fi
}

set_static_link() {
  local link=$1 target=$2
  [[ -d $target && ( -L $link || ! -e $link ) ]] &&
    ln -sfn "$target" "$link" &&
    [[ -L $link && $link -ef $target ]]
}

restore_link() {
  local link=$1 prev=$2
  if [[ -n $prev ]]; then
    echo "==> restore $link -> $prev"
    set_static_link "$link" "$prev"
  else
    if [[ -L $link ]]; then rm -f "$link" || return 1; fi
    [[ ! -e $link && ! -L $link ]]
  fi
}

# 在各站点的同一文件系统暂存，校验通过的文件可在 API 就绪后直接移入版本目录。
prepare_release() {
  local part=$1 archive=$2
  local releases="$root/$part/releases" stage index
  mkdir -p "$releases" || return 1
  stage=$(mktemp -d "$releases/.pending.XXXXXXXX") || return 1
  static_stage[$part]=$stage
  mkdir "$stage/release" || return 1
  if ! tar -xzf "$archive" -C "$stage/release"; then
    echo "!! $part extraction failed: $archive" >&2
    return 1
  fi
  index="$stage/release/index.html"
  if [[ ! -f $index || -L $index || ! -r $index || ! -s $index ]]; then
    echo "!! $part artifact must contain a readable, nonempty regular index.html: $archive" >&2
    return 1
  fi
}

# 同一镜像摘要不能证明静态包相同。已有目录（含失败残留）一律不覆盖。
switch_release() {
  local part=$1
  local release="$root/$part/releases/$tag"
  local staged_release="${static_stage[$part]}/release"
  echo "==> switch $part ($env $tag)"
  mv -Tn "$staged_release" "$release" && [[ ! -e $staged_release ]] || return 1
  set_static_link "$root/$part/current" "$release"
}

switch_static() {
  switch_release admin || return 1
  if [ -n "$website_tar" ]; then
    switch_release website || return 1
  fi
}

# 保留两个文件的硬链接，区分提交前中断、已完成提交和非本次写入。
release_committed() {
  [[ -f .current_tag && ! -L .current_tag && .current_tag -ef $pending/tag &&
     -f $record && ! -L $record && $record -ef $pending/image ]] &&
    printf '%s\n' "$tag" | cmp -s - .current_tag &&
    [[ $(recorded_digest "$tag") == "$release_digest" ]]
}

previous_tag_marker() {
  if [[ -z $prev_tag ]]; then
    [[ ! -e .current_tag && ! -L .current_tag ]]
  else
    [[ -f .current_tag && ! -L .current_tag ]] &&
      printf '%s\n' "$prev_tag" | cmp -s - .current_tag
  fi
}

previous_marker() {
  previous_tag_marker && [[ -z $prev_tag || $(recorded_digest "$prev_tag") == "$prev_digest" ]]
}

record_release() {
  if [[ -n $stopped_source ]] && ! api_matches "$release_digest"; then return 1; fi
  previous_marker &&
    ln -T "$pending/tag" "$pending/commit-tag" &&
    ln -T "$pending/image" "$record" &&
    mv -T "$pending/commit-tag" .current_tag &&
    release_committed
}

# 恢复只接受原入口或本次切换的入口，不能覆盖维护期间的其他改动。
recover_link() {
  local part=$1 previous=$2 link="$root/$1/current" current
  current=$(previous_release "$link") || return 1
  if [[ $current != "$previous" && $current != "$root/$part/releases/$tag" ]]; then return 1; fi
  if [[ -n $previous ]] && ! [[ -d $previous && ! -L $previous && -f $previous/index.html &&
      ! -L $previous/index.html && -r $previous/index.html && -s $previous/index.html ]]; then
    return 1
  fi
  restore_link "$link" "$previous"
}

recover_deployment() {
  local restored=true links_restored=true
  if [[ -n $stopped_source ]]; then
    previous_tag_marker || return 1
  else
    previous_marker || return 1
  fi
  # 即使后续无法恢复静态入口或核对旧镜像，也要先停本次候选的调度。
  if [[ -z $prev_tag || -n $stopped_source ]]; then
    if stop_candidate_api; then
      if [[ -z $prev_tag ]]; then echo "!! no previous tag recorded; first API stopped" >&2; fi
      api_matches "$release_digest" candidate-stopped || restored=false
    else
      restored=false
    fi
  fi
  if [[ -n $stopped_source ]] && ! previous_marker; then return 1; fi
  if [[ -e $record || -L $record ]]; then
    [[ ! -L $record && $record -ef $pending/image ]] && rm -f -- "$record" || return 1
  fi
  if [[ $static_started == true ]]; then
    recover_link admin "$prev_admin" || links_restored=false
    if [[ -n $website_tar ]]; then
      recover_link website "$prev_website" || links_restored=false
    fi
    if [[ $links_restored != true ]]; then
      echo "!! static recovery failed; refusing API rollback; isolate traffic, manual recovery required" >&2
      return 1
    fi
  fi
  [[ $restored == true ]] || return 1
  if [[ -n $prev_tag ]]; then rollback_api; fi
}

finish_deploy() {
  local result=$?
  trap - EXIT
  trap '' HUP INT TERM
  if [[ $result != 0 && $api_attempted == true ]] && ! release_committed && ! recover_deployment; then
    echo "!! deployment recovery failed; isolate traffic, manual recovery required" >&2
    printf '!! retained recovery files: %s\n' "$pending" "${static_stage[@]}" >&2
  elif ! cleanup_pending; then
    echo "!! could not remove deployment staging files: $pending" >&2
  fi
  exit "$result"
}

echo "==> miniapp preflight ($env $tag)"
check_miniapps "$release_digest"

if [[ -e $record || -L $record || -e admin/releases/$tag || -L admin/releases/$tag ||
      ( -n $website_tar && ( -e website/releases/$tag || -L website/releases/$tag ) ) ]]; then
  echo "!! release already exists; refusing to overwrite static assets" >&2
  exit 1
fi

if [[ -n $prev_digest ]]; then
  echo "==> previous miniapp preflight ($env $prev_tag)"
  if ! check_miniapps "$prev_digest"; then
    echo "!! previous API failed miniapp preflight; refusing deployment" >&2
    exit 1
  fi
fi

prepare_release admin "$admin_tar"
if [[ -n $website_tar ]]; then prepare_release website "$website_tar"; fi

# 预发旧卷可能仍保留镜像初始化时的整库授权。部署写入前用候选 API 的实际连接复核。
if [[ $env == staging ]]; then
  echo "==> staging application database preflight"
  pinned_compose "$release_digest" run --rm --pull never --no-deps \
    --entrypoint /app/kindergarten-check-miniapps api staging --verify-database
fi

# 旧站记录不能证明容器仍是该版本。写库前复核，避免失败后回退到另一镜像。
if [[ -n $prev_digest ]]; then
  if ! api_matches "$prev_digest" source; then
    echo "!! current API does not match its recorded image; manual recovery required" >&2
    exit 1
  fi
fi

echo "==> migrate ($env $tag)"
pinned_compose "$release_digest" --profile migrate run --rm --pull never --entrypoint /app/kindergarten-migrate migrate deploy-up

# 幂等基础种子使用 app.ini 中的 DML 账号，不挂载专属密钥、发行证据或迁移账号。
echo "==> seedbase ($env $tag)"
pinned_compose "$release_digest" run --rm --pull never seedbase

api_attempted=false
static_started=false
trap finish_deploy EXIT
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM

if [[ -n $stopped_source ]] && ! api_matches "$prev_digest" source; then
  echo "!! stopped API changed during migration; manual recovery required" >&2
  exit 1
fi
echo "==> deploy api ($env $tag)"
start_options=()
if [[ -z $prev_tag ]]; then
  if ! previous_marker || ! require_empty_api ||
     ! pinned_compose "$release_digest" up --no-start --no-deps --no-recreate --pull never --no-build api ||
     ! api_matches "$release_digest" created; then
    echo "!! could not verify first API creation; isolate traffic, manual recovery required" >&2
    exit 1
  fi
  start_options=(--no-recreate)
elif [[ -n $stopped_source ]]; then
  if ! previous_marker ||
     ! pinned_compose "$release_digest" up --no-start --no-deps --force-recreate --pull never --no-build api >/dev/null 2>&1 ||
     ! api_matches "$release_digest" created || ! api_matches "$release_digest" candidate-created; then
    echo "!! could not verify stopped handoff API creation; isolate traffic, manual recovery required" >&2
    exit 1
  fi
  start_options=(--no-recreate)
fi
if ! pinned_compose "$release_digest" up -d "${start_options[@]}" --pull never --no-build api; then
  echo "!! api failed to start for $env $tag; rolling back" >&2
  exit 1
fi

if ! wait_ready 30 || ! api_matches "$release_digest"; then
  echo "!! api readiness failed for $env $tag; rolling back" >&2
  exit 1
fi

static_started=true
if ! switch_static || ! record_release; then
  echo "!! static switch failed for $env $tag; restoring links and api" >&2
  exit 1
fi

echo "==> deploy ok: $env $tag"
