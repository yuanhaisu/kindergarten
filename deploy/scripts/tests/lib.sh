#!/usr/bin/env bash
# 部署脚本黑盒测试共用工具：临时目录、PATH stub、断言。
# 只被 test-*.sh source；不 source 被测脚本，也不触碰其内部函数。
set -euo pipefail

fail() {
  echo "FAIL: $*" >&2
  exit 1
}

# 运行被测脚本并把 stdout+stderr 收进 OUTPUT、退出码收进 RC，不让 set -e 提前中止。
run_capture() {
  set +e
  OUTPUT=$("$@" 2>&1)
  RC=$?
  set -e
  return 0
}

assert_rc() {
  [ "$RC" -eq "$1" ] || fail "expected exit $1, got $RC"$'\n'"--- output ---"$'\n'"$OUTPUT"
}

assert_output_contains() {
  printf '%s' "$OUTPUT" | grep -Fq -- "$1" || fail "output does not contain: $1"$'\n'"--- output ---"$'\n'"$OUTPUT"
}

assert_output_absent() {
  if printf '%s' "$OUTPUT" | grep -Fq -- "$1"; then
    fail "output unexpectedly contains: $1"$'\n'"--- output ---"$'\n'"$OUTPUT"
  fi
}

# stub 日志里第一次出现指定子串的行号；找不到输出空。
log_line_of() {
  awk -v pat="$1" 'index($0, pat) { print NR; exit }' "$STUB_LOG"
}

assert_log_contains() {
  [ -n "$(log_line_of "$1")" ] || fail "stub log does not contain: $1"$'\n'"--- log ---"$'\n'"$(cat "$STUB_LOG")"
}

assert_log_absent() {
  [ -z "$(log_line_of "$1")" ] || fail "stub log unexpectedly contains: $1"$'\n'"--- log ---"$'\n'"$(cat "$STUB_LOG")"
}

assert_before() {
  local first=$1 second=$2 a b
  a=$(log_line_of "$first")
  b=$(log_line_of "$second")
  [ -n "$a" ] || fail "stub log does not contain: $first"$'\n'"--- log ---"$'\n'"$(cat "$STUB_LOG")"
  [ -n "$b" ] || fail "stub log does not contain: $second"$'\n'"--- log ---"$'\n'"$(cat "$STUB_LOG")"
  [ "$a" -lt "$b" ] || fail "expected '$first' (line $a) before '$second' (line $b)"$'\n'"--- log ---"$'\n'"$(cat "$STUB_LOG")"
}

assert_file_content() {
  local file=$1 expected=$2 actual
  [ -f "$file" ] || fail "expected file: $file"
  actual=$(cat "$file")
  [ "$actual" = "$expected" ] || fail "$file: expected '$expected', got '$actual'"
}

assert_same_dir() {
  local left right
  left=$(cd "$1" 2>/dev/null && pwd -P) || fail "directory missing: $1"
  right=$(cd "$2" 2>/dev/null && pwd -P) || fail "directory missing: $2"
  [ "$left" = "$right" ] || fail "expected same directory: $1 ($left) != $2 ($right)"
}

# 结构合法的 go-mysql DSN，可通过 deploy.sh 的前置校验。口令写 dummy：check-secrets
# 的 PLACEHOLDER 规则据此把整行判为假值，不会报成泄漏。
VALID_DEPLOY_DSN='kg_migrate:dummy-pass@tcp(127.0.0.1:3306)/kindergarten?charset=utf8mb4&parseTime=True&loc=Local'

# 写一份合法的 deploy.env：DSN 必须用单引号包住，否则 source 时 & 会被当成后台符号。
# 额外行（如 RDS_INSTANCE_ID）写在 DSN 之前。调用方负责 export KINDERGARTEN_DEPLOY_ENV。
write_valid_deploy_env() { # path [extra-line...]
  local path=$1
  shift
  {
    if [ "$#" -gt 0 ]; then
      printf '%s\n' "$@"
    fi
    printf "MIGRATE_MYSQL_DSN='%s'\n" "$VALID_DEPLOY_DSN"
  } > "$path"
}

# 每个用例独立的临时目录与 stub PATH；派生进程继承 PATH / STUB_LOG。
setup_test() {
  TEST_TMP=$(mktemp -d)
  trap 'rm -rf "$TEST_TMP"' EXIT
  STUB_DIR="$TEST_TMP/bin"
  STUB_LOG="$TEST_TMP/calls.log"
  : > "$STUB_LOG"
  mkdir -p "$STUB_DIR"
  REAL_LN=$(command -v ln)
  PATH="$STUB_DIR:$PATH"
  export PATH STUB_LOG
}

write_stub() { # name；脚本体从 stdin 读入
  local name=$1
  cat > "$STUB_DIR/$name"
  chmod +x "$STUB_DIR/$name"
}

printf -v DIGEST 'sha256:%064d' 1
printf -v OLD_DIGEST 'sha256:%064d' 2
export DIGEST OLD_DIGEST

write_image_record() { # root env tag digest
  mkdir -p "$1/.release-images"
  printf '%s %s %s\n' "$2" "$3" "$4" > "$1/.release-images/$3"
}

# 每次都尝试读完输入，确保通过 SSH stdin 运行时脚本不会被 Docker 截断。
# 配置查询使用合成的服务，不读取工作树或主机上的任何环境文件。
make_compose_stub() {
  {
    cat <<'STUB'
#!/usr/bin/env bash
if [ ! -t 0 ]; then cat >/dev/null; fi
printf -v container_id '%064d' 3
api_state="${STUB_API:-${KINDERGARTEN_ROOT:-.}/.fixture-api-digest}"
if [[ -f $api_state.id ]]; then read -r container_id < "$api_state.id"; fi
if [[ "$*" == 'compose ps --all --quiet api' ]]; then
  printf '%s\n' "$*" >> "${QUERY_LOG:-/dev/null}"
  state=${PROJECT_API:-}
  if [[ -f $api_state.started && ${FIRST_FAULT:-} == lookup-error ]]; then exit 1; fi
  if [[ -f $api_state.started && ${STOPPED_FAULT:-} == foreign-id ]]; then
    printf '%064d\n' 7
    exit 0
  fi
  if [[ -f $api_state.status && $(cat "$api_state.status") == running && ${FIRST_FAULT:-} == changed-id ]]; then
    printf '%064d\n' 4
    exit 0
  fi
  if [[ -z $state && ( -f "${KINDERGARTEN_ROOT:-.}/.current_tag" || -f $api_state ) ]]; then state=running; fi
  case $state in
    running|stopped|paused|dead|restarting|created) printf '%s\n' "$container_id" ;;
    multiple) printf '%s\n%064d\n' "$container_id" 4 ;;
    failure) exit 1 ;;
  esac
  exit 0
fi
if [[ "$*" == "container inspect --format {{.State.Status}} {{.Image}} $container_id" ]]; then
  printf '%s\n' "$*" >> "${QUERY_LOG:-/dev/null}"
  status=${PROJECT_API:-running}
  if [[ $status == stopped ]]; then status=exited; fi
  if [[ -f $api_state.status ]]; then read -r status < "$api_state.status"; fi
  digest=${RUNNING_API_DIGEST:-$OLD_DIGEST}
  if [[ -z ${RUNNING_API_DIGEST:-} && -f $api_state ]]; then read -r digest < "$api_state"; fi
  if [[ $status == running && ${FIRST_FAULT:-} == changed-id ]]; then exit 1; fi
  if [[ $status == running && ${FIRST_FAULT:-} == changed-image ]]; then digest=$OLD_DIGEST; fi
  # 本机镜像 ID 和仓库清单摘要使用不同值。
  printf '%s sha256:f%s\n' "$status" "${digest:8}"
  exit 0
fi
if [[ ${RESUME_SOURCE_DURING_SEED:-} == yes && "$*" == 'compose run --rm --pull never seedbase' ]]; then
  printf 'running\n' > "$api_state.status"
fi
if [[ "$*" == 'compose up --no-start --no-deps --no-recreate --pull never --no-build api' ]]; then
  printf 'docker %s digest=%s\n' "$*" "$IMAGE_DIGEST" >> "$STUB_LOG"
  printf '%s\n' "$IMAGE_DIGEST" > "$api_state"
  printf '%s\n' "${CREATED_API_STATUS:-created}" > "$api_state.status"
  exit 0
fi
if [[ "$*" == 'compose up -d --no-recreate --pull never --no-build api' ]]; then
  [[ -f $api_state.status && $(cat "$api_state.status") == created ]] || exit 1
  printf '%s\n' "${TARGET_API_STATUS:-running}" > "$api_state.status"
  : > "$api_state.started"
  if [[ ${FIRST_FAULT:-} == after-start ]]; then exit 1; fi
fi
if [[ "$*" == "container stop $container_id" ]]; then
  printf 'docker %s\n' "$*" >> "$STUB_LOG"
  case ${FIRST_FAULT:-} in
    stop-error) echo "could not stop $container_id" >&2; exit 1 ;;
    still-running) exit 0 ;;
  esac
  printf 'exited\n' > "$api_state.status"
  exit 0
fi
if [[ "$*" == 'compose up --no-start --no-deps --force-recreate --pull never --no-build api' ]]; then
  printf 'docker %s digest=%s\n' "$*" "$IMAGE_DIGEST" >> "$STUB_LOG"
  if [[ ${STOPPED_FAULT:-} == prepare-rejected ]]; then exit 1; fi
  printf '%s\n' "$IMAGE_DIGEST" > "$api_state"
  if [[ ! -f $api_state.id ]]; then
    printf '%064d\n' 5 > "$api_state.id"
    printf '%s\n' "${CREATED_API_STATUS:-created}" > "$api_state.status"
    if [[ ${STOPPED_FAULT:-} == prepare-partial ]]; then exit 1; fi
  else
    printf '%064d\n' 6 > "$api_state.id"
    printf '%s\n' "${RESTORED_API_STATUS:-created}" > "$api_state.status"
  fi
  exit 0
fi
if [[ "$*" == 'compose up -d --pull never --no-build api' ]]; then
  printf '%s\n' "${TARGET_API_STATUS:-running}" > "$api_state.status"
  if [[ $IMAGE_DIGEST == "$DIGEST" && ${PROJECT_API:-} =~ ^(stopped|created)$ ]]; then
    printf '%064d\n' 5 > "$api_state.id"
    : > "$api_state.started"
  fi
fi
if [[ "$*" == 'image inspect --format {{.Id}} registry.invalid/fixture/kindergarten-server@sha256:'* ]]; then
  printf '%s\n' "$*" >> "${QUERY_LOG:-/dev/null}"
  digest=${5##*@sha256:}
  printf 'sha256:f%s\n' "${digest:1}"
  exit 0
fi
if [[ "$*" == 'ps --all --filter name=fixture-api --format {{.Names}}' ]]; then
  printf '%s\n' "$*" >> "${QUERY_LOG:-/dev/null}"
  case ${NAMED_API:-} in
    running|stopped) echo fixture-api ;;
    unrelated) echo fixture-api-backup ;;
    failure) exit 1 ;;
  esac
  exit 0
fi
if [[ "$*" == 'compose --profile * config --format json' ]]; then
  image="registry.invalid/fixture/kindergarten-server@${IMAGE_DIGEST:?}"
  migrate=$image
  profile=shared-staging
  if [[ ${COMPOSE_FILE:-} == *staging-dedicated.yml ]]; then profile=staging; fi
  profile=${FIXTURE_MINIAPP_PROFILE-$profile}
  case ${DRIFT:-} in
    legacy) image=registry.invalid/fixture/kindergarten-server:latest; migrate=$image ;;
    after_start) [[ ! -f $api_state.started ]] || exit 1 ;;
    migrate) migrate="registry.invalid/fixture/kindergarten-server@$OLD_DIGEST" ;;
    after_preflight) if grep -q kindergarten-check-miniapps "$STUB_LOG"; then migrate=legacy:latest; fi ;;
    after_seedbase) if grep -q seedbase "$STUB_LOG"; then image=legacy:latest; fi ;;
    profile_after_preflight) if grep -q kindergarten-check-miniapps "$STUB_LOG"; then profile=unexpected; fi ;;
    profile_after_seedbase) if grep -q seedbase "$STUB_LOG"; then profile=unexpected; fi ;;
    empty) exit 0 ;;
    failure) exit 1 ;;
  esac
  export STUB_API_IMAGE="$image" STUB_MIGRATE_IMAGE="$migrate" STUB_PROFILE="$profile"
  jq -n '
    def config_mount:
      {type: "bind", source: "/fixture/app.ini", target: "/etc/kindergarten/app.ini", read_only: true};
    def app_config: {CONFIG_PATH: config_mount.target};
    {services: {
      api: {image: env.STUB_API_IMAGE, container_name: "fixture-api", volumes: [config_mount],
        environment: (app_config + (if env.STUB_PROFILE != "" then {KINDERGARTEN_MINIAPP_PROFILE: env.STUB_PROFILE} else {} end))},
      migrate: {image: env.STUB_MIGRATE_IMAGE, volumes: [config_mount],
        environment: (app_config + {MYSQL_DSN: (env.MIGRATE_MYSQL_DSN // "do-not-log")})},
      seedbase: {image: env.STUB_API_IMAGE, volumes: [config_mount], environment: app_config}
    }} |
    if env.DRIFT == "api_dsn" then .services.api.environment.MYSQL_DSN = "do-not-log"
    elif env.DRIFT == "seedbase_dsn" then .services.seedbase.environment.MYSQL_DSN = null
    elif env.DRIFT == "migrate_dsn_missing" then del(.services.migrate.environment.MYSQL_DSN)
    elif env.DRIFT == "migrate_dsn_different" then .services.migrate.environment.MYSQL_DSN = "do-not-log"
    elif env.DRIFT == "migrate_source" then .services.migrate.volumes[0].source = "/fixture/other.ini"
    elif env.DRIFT == "api_target" then .services.api.volumes[0].target = "/etc/other/app.ini"
    elif env.DRIFT == "seedbase_target" then .services.seedbase.volumes[0].target = "/etc/other/app.ini"
    elif env.DRIFT == "seedbase_writable" then .services.seedbase.volumes[0].read_only = false
    elif env.DRIFT == "migrate_mount_type" then .services.migrate.volumes[0].type = "volume"
    elif env.DRIFT == "api_path" then .services.api.environment.CONFIG_PATH = "/etc/other/app.ini"
    elif env.DRIFT == "migrate_path_missing" then del(.services.migrate.environment.CONFIG_PATH)
    else . end
  '
  exit 0
fi
STUB
    cat
  } | write_stub docker
}

make_ok_compose_stub() {
  make_compose_stub <<'STUB'
printf 'docker %s digest=%s\n' "$*" "$IMAGE_DIGEST" >> "$STUB_LOG"
if [[ "$*" == 'compose up -d --pull never --no-build api' ]]; then
  printf '%s\n' "$IMAGE_DIGEST" > "$api_state"
fi
STUB
}

# 记录调用并成功退出；用于 docker / curl 的成功路径。
make_ok_stub() { # name
  local name=$1
  cat > "$STUB_DIR/$name" <<'STUB'
#!/usr/bin/env bash
printf '%s %s\n' "${0##*/}" "$*" >> "$STUB_LOG"
exit 0
STUB
  chmod +x "$STUB_DIR/$name"
}

# ln：记录调用后执行真实 ln，让 symlink 断言观察真实文件系统，只替换可见调用。
make_ln_stub() {
  cat > "$STUB_DIR/ln" <<STUB
#!/usr/bin/env bash
printf 'ln %s\n' "\$*" >> "\$STUB_LOG"
exec "$REAL_LN" "\$@"
STUB
  chmod +x "$STUB_DIR/ln"
}

# sleep：记录后立即返回，测试不等真实轮询窗口。
make_sleep_stub() {
  cat > "$STUB_DIR/sleep" <<'STUB'
#!/usr/bin/env bash
printf 'sleep %s\n' "$*" >> "$STUB_LOG"
exit 0
STUB
  chmod +x "$STUB_DIR/sleep"
}
