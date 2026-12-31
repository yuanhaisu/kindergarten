#!/usr/bin/env bash
# 行为测试：rollback.sh 的静态优先顺序与失败语义（ticket #76，spec #71）。
#
# 回滚顺序刻意与发布相反：先切 admin/website symlink，再启动 api 并等 /ready，
# 最后才写 .current_tag。发布时新静态可能调用新接口，所以 api 必须先就绪；
# 回滚窗口里旧静态 + 新 api 在 ADR-0009 的向后兼容约束下安全，反过来会让新页面打到旧 api。
# 本文件锁住该反序，防止后来的人“对齐”成发布顺序。
#
# 只用外部可观察行为断言：退出码、输出、symlink 指向、.current_tag 内容、stub 调用日志。
# 不 source 被测脚本、不调用真实 docker/curl、不访问网络。
set -euo pipefail

here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
scripts_dir=$(cd "$here/.." && pwd)

# shellcheck source=lib.sh
. "$here/lib.sh"

# 仅用于红测：指向一份临时变异副本，验证这些断言真的能抓住回归。
# 不设置时始终是被测的生产脚本。
rollback_script=${ROLLBACK_SCRIPT:-"$scripts_dir/rollback.sh"}

orig_path=$PATH
setup_test
REAL_MV=$(command -v mv)
export REAL_MV

case_no=0

# 每个用例一套独立 stub 目录与调用日志，避免上一条用例的 stub 残留进 PATH。
setup_case() {
  case_no=$((case_no + 1))
  STUB_DIR="$TEST_TMP/bin.$case_no"
  STUB_LOG="$TEST_TMP/calls.$case_no.log"
  STUB_API="$TEST_TMP/api.$case_no"
  printf '%s\n' "$OLD_DIGEST" > "$STUB_API"
  : > "$STUB_LOG"
  mkdir -p "$STUB_DIR"
  PATH="$STUB_DIR:$orig_path"
  export PATH STUB_LOG STUB_API
}

# 旧 release、旧 symlink、旧 .current_tag：回滚前的现场。
case_root() {
  CASE_ROOT="$TEST_TMP/root.$case_no"
  mkdir -p "$CASE_ROOT/admin/releases/v-old" "$CASE_ROOT/website/releases/v-old"
  echo old > "$CASE_ROOT/admin/releases/v-old/index.html"
  echo old > "$CASE_ROOT/website/releases/v-old/index.html"
  "$REAL_LN" -s "releases/v-old" "$CASE_ROOT/admin/current"
  "$REAL_LN" -s "releases/v-old" "$CASE_ROOT/website/current"
  printf 'v-old\n' > "$CASE_ROOT/.current_tag"
  write_image_record "$CASE_ROOT" staging v-old "$OLD_DIGEST"
  export KINDERGARTEN_ROOT="$CASE_ROOT"
}

add_release() {
  local rel=$1 part
  write_image_record "$CASE_ROOT" staging "$rel" "$DIGEST"
  for part in admin website; do
    mkdir -p "$CASE_ROOT/$part/releases/$rel"
    echo "$part $rel" > "$CASE_ROOT/$part/releases/$rel/index.html"
  done
}

# 每个用例独立的 deploy.env；DSN 由 lib.sh 的 helper 生成。
write_deploy_env() {
  DEPLOY_ENV="$TEST_TMP/deploy.$case_no.env"
  write_valid_deploy_env "$DEPLOY_ENV"
  export KINDERGARTEN_DEPLOY_ENV="$DEPLOY_ENV"
}

# docker stub 在调用时快照 .current_tag：用“调用瞬间的版本标记”证明它还没被写。
make_docker_stub() {
  make_compose_stub <<'STUB'
tag=$(cat "$KINDERGARTEN_ROOT/.current_tag" 2>/dev/null || echo '<none>')
printf 'docker %s | current_tag=%s | digest=%s\n' "$*" "$tag" "$IMAGE_DIGEST" >> "$STUB_LOG"
if [[ "$*" == *kindergarten-check-miniapps* && $IMAGE_DIGEST == "$OLD_DIGEST" ]]; then
  case ${FIXTURE_FAILURE:-} in
    source-preflight) exit 1 ;;
    stopped-recovery-preflight) [[ ! -f $STUB_API.started ]] || exit 1 ;;
    source-marker-changed) printf 'v-operator\n' > "$KINDERGARTEN_ROOT/.current_tag" ;;
  esac
fi
if [[ "$*" == 'compose up -d --pull never --no-build api' ]]; then
  if [[ ${FIXTURE_FAILURE:-} == restore-api && $IMAGE_DIGEST == "$OLD_DIGEST" ]]; then exit 1; fi
  printf '%s\n' "$IMAGE_DIGEST" > "$STUB_API"
  if [[ $IMAGE_DIGEST == "$DIGEST" ]]; then
    case ${FIXTURE_FAILURE:-} in
      target-unchanged) printf '%s\n' "$OLD_DIGEST" > "$STUB_API" ;;
      target-up) exit 1 ;; # 容器已替换，Compose 仍可能报错。
      term) kill -TERM "$PPID" ;;
      source-record-changed)
        printf 'staging v-old %s\n' "$DIGEST" > "$KINDERGARTEN_ROOT/.release-images/v-old" ;;
    esac
  fi
fi
exit 0
STUB
}

make_curl_stub() { # ok|target-fail|both-fail|target-only
  local mode=$1
  cat > "$STUB_DIR/curl" <<STUB
#!/usr/bin/env bash
tag=\$(cat "\$KINDERGARTEN_ROOT/.current_tag" 2>/dev/null || echo '<none>')
digest=\$(cat "\$STUB_API")
admin=\$(readlink "\$KINDERGARTEN_ROOT/admin/current" || true)
website=\$(readlink "\$KINDERGARTEN_ROOT/website/current" || true)
printf 'curl %s | current_tag=%s | digest=%s | admin=%s | website=%s\n' "\$*" "\$tag" "\$digest" "\$admin" "\$website" >> "\$STUB_LOG"
if [[ \${FIXTURE_FAILURE:-} == foreign-link && \$digest == "\$DIGEST" ]]; then
  ln -sfnT releases/v-operator "\$KINDERGARTEN_ROOT/website/current"
fi
[[ "$mode" == ok || ( "$mode" == target-fail && \$digest == "\$OLD_DIGEST" ) ||
    ( "$mode" == target-only && \$digest == "\$DIGEST" ) ]]
STUB
  chmod +x "$STUB_DIR/curl"
}

make_mv_stub() {
  write_stub mv <<'STUB'
#!/usr/bin/env bash
source=${@: -2:1}
destination=${@: -1}
printf 'mv %s -> %s\n' "$source" "$destination" >> "$STUB_LOG"
case "${FIXTURE_FAILURE:-}:$source:$destination" in
  source-restarted:*/next:*/website/current) printf 'running\n' > "$STUB_API.status" ;;
  website:*/next:*/website/current) exit 1 ;;
  marker:*/commit-tag:.current_tag|restore-website:*/commit-tag:.current_tag) exit 1 ;;
  restore-website:*/restore:*/website/current) exit 1 ;;
  marker-reported-failed:*/commit-tag:.current_tag)
    "$REAL_MV" "$@" || exit 1
    exit 1 ;;
  foreign-marker:*/commit-tag:.current_tag)
    printf 'v-operator\n' > .current_tag
    exit 1 ;;
esac
exec "$REAL_MV" "$@"
STUB
}

make_failing_config_stub() {
  make_docker_stub
  "$REAL_MV" "$STUB_DIR/docker" "$STUB_DIR/docker-ok"
  write_stub docker <<'STUB'
#!/usr/bin/env bash
if [[ "$*" == 'compose --profile * config --format json' ]] &&
    grep -Fq " -> $KINDERGARTEN_ROOT/admin/current" "$STUB_LOG"; then
  "${0}-ok" "$@" || exit 1
  exit 1 # stdout 是有效 Compose JSON，但命令退出码仍需检查。
fi
exec "${0}-ok" "$@"
STUB
}

setup_failure_case() {
  setup_case
  case_root
  add_release "$tag"
  write_deploy_env
  make_docker_stub
  make_curl_stub "${1:-ok}"
  make_mv_stub
  make_sleep_stub
}

assert_original_release() {
  assert_file_content "$STUB_API" "$OLD_DIGEST"
  assert_file_content "$CASE_ROOT/.current_tag" 'v-old'
  assert_same_dir "$CASE_ROOT/admin/current" "$CASE_ROOT/admin/releases/v-old"
  assert_same_dir "$CASE_ROOT/website/current" "$CASE_ROOT/website/releases/v-old"
  [[ $(readlink "$CASE_ROOT/admin/current") == 'releases/v-old' ]] || fail 'expected original admin link text'
  [[ $(readlink "$CASE_ROOT/website/current") == 'releases/v-old' ]] || fail 'expected original website link text'
  assert_output_contains 'restored pre-rollback release v-old'
  assert_output_absent 'manual recovery required'
  [[ -z $(find "$CASE_ROOT" -type d -name '.rollback.*' -print) ]] || fail 'unexpected recovery staging files'
}

assert_target_statics() {
  assert_same_dir "$CASE_ROOT/admin/current" "$CASE_ROOT/admin/releases/$tag"
  assert_same_dir "$CASE_ROOT/website/current" "$CASE_ROOT/website/releases/$tag"
}

count_log() { # 固定子串出现次数；无匹配输出 0 而不是让 set -e 中止
  grep -F -c -- "$1" "$STUB_LOG" || true
}

tag=v2026.11.16-t76

echo "== rollback: 正常路径 静态 → api → /ready → .current_tag"

setup_case
case_root
add_release "$tag"
write_deploy_env
make_docker_stub
make_curl_stub ok
make_ln_stub
make_mv_stub
make_sleep_stub

run_capture bash "$rollback_script" staging "$tag"

assert_rc 0
assert_output_contains "rollback ok: staging $tag"

# 反序锁定：预检 → admin → website → api up → /ready。
assert_before "kindergarten-check-miniapps api staging" " -> $CASE_ROOT/admin/current"
assert_before " -> $CASE_ROOT/admin/current" " -> $CASE_ROOT/website/current"
assert_before " -> $CASE_ROOT/website/current" \
  "compose up -d --pull never --no-build api"
assert_log_absent "compose pull"
assert_before "compose up -d --pull never --no-build api" "curl -fsS http://127.0.0.1:8081/ready"

# 版本标记最后写：api 启动与 /ready 探测时仍是旧 tag。
assert_log_contains "docker compose up -d --pull never --no-build api | current_tag=v-old"
assert_log_contains "curl -fsS http://127.0.0.1:8081/ready | current_tag=v-old"

assert_file_content "$CASE_ROOT/.current_tag" "$tag"
assert_same_dir "$CASE_ROOT/admin/current" "$CASE_ROOT/admin/releases/$tag"
assert_same_dir "$CASE_ROOT/website/current" "$CASE_ROOT/website/releases/$tag"

echo "== rollback: admin release 缺失时在切换任何 symlink 前退出"

setup_case
case_root
# admin 目标缺失、website 目标存在：若检查顺序被改成先切 website，日志会抓到那次 ln。
mkdir -p "$CASE_ROOT/website/releases/$tag"
echo "website $tag" > "$CASE_ROOT/website/releases/$tag/index.html"
write_deploy_env
make_docker_stub
make_curl_stub ok
make_ln_stub
make_sleep_stub

run_capture bash "$rollback_script" staging "$tag"

assert_rc 1
assert_output_contains "admin release not found"
[ "$(count_log "ln ")" -eq 0 ] \
  || fail "no symlink may switch when the admin release is missing"$'\n'"--- log ---"$'\n'"$(cat "$STUB_LOG")"
[ "$(count_log "docker ")" -eq 0 ] \
  || fail "api must not be touched when the admin release is missing"$'\n'"--- log ---"$'\n'"$(cat "$STUB_LOG")"
assert_same_dir "$CASE_ROOT/admin/current" "$CASE_ROOT/admin/releases/v-old"
assert_same_dir "$CASE_ROOT/website/current" "$CASE_ROOT/website/releases/v-old"
assert_file_content "$CASE_ROOT/.current_tag" "v-old"

echo "== rollback: 目标 API 不就绪时恢复回滚前的 API 与静态入口"

setup_failure_case target-fail

run_capture bash "$rollback_script" staging "$tag"

assert_rc 1
assert_output_contains "rollback target $tag is not ready"

assert_original_release
assert_log_contains "docker compose run --rm --pull missing --no-deps --entrypoint /app/kindergarten-check-miniapps api staging | current_tag=v-old | digest=$OLD_DIGEST"
# 恢复 API 就绪之前保持目标静态，避免新页面请求尚未恢复的旧 API。
assert_log_contains "curl -fsS http://127.0.0.1:8081/ready | current_tag=v-old | digest=$OLD_DIGEST | admin=$CASE_ROOT/admin/releases/$tag | website=$CASE_ROOT/website/releases/$tag"
[ "$(count_log "curl -fsS http://127.0.0.1:8081/ready | current_tag=v-old | digest=$DIGEST")" -eq 30 ] \
  || fail "expected 30 readiness probes for the target API"

echo "== rollback: 第二个静态入口切换失败时恢复第一个入口，API 不变"
setup_failure_case
run_capture env FIXTURE_FAILURE=website bash "$rollback_script" staging "$tag"
assert_rc 1
assert_output_contains 'failed to switch website'
assert_original_release
assert_log_absent 'compose up'
assert_log_absent 'curl -fsS'

echo "== rollback: 无初始标记或 admin 链接时拒绝切换"
setup_failure_case
rm -- "$CASE_ROOT/.current_tag" "$CASE_ROOT/admin/current"
run_capture env FIXTURE_FAILURE=website bash "$rollback_script" staging "$tag"
assert_rc 1
assert_output_contains 'missing or invalid current release marker'
[[ ! -e $CASE_ROOT/.current_tag && ! -L $CASE_ROOT/.current_tag ]] || fail 'unexpected marker'
[[ ! -e $CASE_ROOT/admin/current && ! -L $CASE_ROOT/admin/current ]] || fail 'unexpected admin link'
assert_same_dir "$CASE_ROOT/website/current" "$CASE_ROOT/website/releases/v-old"
assert_file_content "$STUB_API" "$OLD_DIGEST"
assert_log_absent 'mv '
assert_log_absent 'compose up'

echo "== rollback: 拒绝无法核实的源版本、镜像和入口"
for failure in malformed-marker trailing-marker missing-record duplicate-record missing-admin \
    wrong-admin missing-admin-index missing-website broken-website missing-website-index \
    wrong-api missing-api multiple-api stopped-api source-preflight source-marker-changed; do
  setup_failure_case
  unset PROJECT_API
  case $failure in
    malformed-marker) printf '../v-old\n' > "$CASE_ROOT/.current_tag" ;;
    trailing-marker) printf 'v-old\n\n' > "$CASE_ROOT/.current_tag" ;;
    missing-record) rm -- "$CASE_ROOT/.release-images/v-old" ;;
    duplicate-record) printf 'staging v-old %s\n' "$OLD_DIGEST" >> "$CASE_ROOT/.release-images/v-old" ;;
    missing-admin) rm -- "$CASE_ROOT/admin/current" ;;
    wrong-admin) "$REAL_LN" -sfnT "releases/$tag" "$CASE_ROOT/admin/current" ;;
    missing-admin-index) rm -- "$CASE_ROOT/admin/current/index.html" ;;
    missing-website) rm -- "$CASE_ROOT/website/current" ;;
    broken-website) "$REAL_LN" -sfnT releases/missing "$CASE_ROOT/website/current" ;;
    missing-website-index) : > "$CASE_ROOT/website/current/index.html" ;;
    wrong-api) printf '%s\n' "$DIGEST" > "$STUB_API" ;;
    missing-api) export PROJECT_API=missing ;;
    multiple-api) export PROJECT_API=multiple ;;
    stopped-api) export PROJECT_API=stopped ;;
  esac
  before_api=$(cat "$STUB_API")
  before_marker=$(cat "$CASE_ROOT/.current_tag")
  before_admin=$(readlink "$CASE_ROOT/admin/current" || true)
  before_website=$(readlink "$CASE_ROOT/website/current" || true)
  run_capture env FIXTURE_FAILURE="$failure" bash "$rollback_script" staging "$tag"
  [[ $RC == 1 ]] || fail "$failure should reject the rollback before switching: $OUTPUT"
  assert_log_absent 'mv '
  assert_log_absent 'compose up'
  assert_log_absent 'curl '
  assert_file_content "$STUB_API" "$before_api"
  if [[ $failure == source-marker-changed ]]; then before_marker=v-operator; fi
  assert_file_content "$CASE_ROOT/.current_tag" "$before_marker"
  [[ $(readlink "$CASE_ROOT/admin/current" || true) == "$before_admin" ]] || fail "$failure changed admin/current"
  [[ $(readlink "$CASE_ROOT/website/current" || true) == "$before_website" ]] || fail "$failure changed website/current"
  assert_output_absent 'manual recovery required'
  [[ -z $(find "$CASE_ROOT" -type d -name '.rollback.*' -print) ]] || fail "$failure left staging files"
done
unset PROJECT_API

echo "== rollback: 恢复停服现场须核对原容器 ID 和摘要，目标仍须运行"
printf -v stopped_id '%064d' 3
setup_failure_case
write_valid_deploy_env "$DEPLOY_ENV" "CONFIRMED_STOPPED_API_ID=$stopped_id"
run_capture env PROJECT_API=stopped bash "$rollback_script" staging "$tag"
assert_rc 0
assert_target_statics
assert_file_content "$CASE_ROOT/.current_tag" "$tag"
assert_file_content "$STUB_API" "$DIGEST"

echo '== rollback: a failed prepare leaves the verified original API stopped and restores both links'
for old_state in stopped created; do
  setup_failure_case
  write_valid_deploy_env "$DEPLOY_ENV" "CONFIRMED_STOPPED_API_ID=$stopped_id"
  run_capture env PROJECT_API="$old_state" STOPPED_FAULT=prepare-rejected bash "$rollback_script" staging "$tag"
  assert_rc 1
  assert_original_release
  assert_log_absent 'container stop'
  assert_log_absent 'compose up -d'
  assert_log_absent "api digest=$OLD_DIGEST"
done

echo '== rollback: a failed prepare may already have replaced the stopped source'
setup_failure_case
write_valid_deploy_env "$DEPLOY_ENV" "CONFIRMED_STOPPED_API_ID=$stopped_id"
run_capture env PROJECT_API=stopped STOPPED_FAULT=prepare-partial bash "$rollback_script" staging "$tag"
assert_rc 1
assert_output_contains 'isolate traffic, manual recovery required'
assert_output_absent 'restored pre-rollback release'
assert_target_statics
assert_file_content "$CASE_ROOT/.current_tag" v-old
assert_log_absent 'container stop'
assert_log_absent 'compose up -d'
assert_log_absent "api digest=$OLD_DIGEST"

echo '== rollback: stop the failed target even when the old image preflight fails'
printf -v stopped_candidate_id '%064d' 5
setup_failure_case target-fail
write_valid_deploy_env "$DEPLOY_ENV" "CONFIRMED_STOPPED_API_ID=$stopped_id"
run_capture env PROJECT_API=stopped FIXTURE_FAILURE=stopped-recovery-preflight bash "$rollback_script" staging "$tag"
assert_rc 1
assert_file_content "$STUB_API.status" exited
assert_log_contains "container stop $stopped_candidate_id"
assert_file_content "$CASE_ROOT/.current_tag" v-old
assert_output_contains 'cannot verify pre-rollback API image'
assert_output_contains 'isolate traffic, manual recovery required'
assert_output_absent "$stopped_candidate_id"

echo '== rollback: stop the target even when a static link changed out of band'
setup_failure_case
add_release v-operator
write_valid_deploy_env "$DEPLOY_ENV" "CONFIRMED_STOPPED_API_ID=$stopped_id"
run_capture env PROJECT_API=stopped FIXTURE_FAILURE=foreign-link bash "$rollback_script" staging "$tag"
assert_rc 1
assert_file_content "$STUB_API.status" exited
assert_log_contains "container stop $stopped_candidate_id"
assert_same_dir "$CASE_ROOT/website/current" "$CASE_ROOT/website/releases/v-operator"
assert_file_content "$CASE_ROOT/.current_tag" v-old
assert_output_contains 'isolate traffic, manual recovery required'

echo '== rollback: preserve the committed candidate when the marker move reports a failure'
setup_failure_case
write_valid_deploy_env "$DEPLOY_ENV" "CONFIRMED_STOPPED_API_ID=$stopped_id"
run_capture env PROJECT_API=stopped FIXTURE_FAILURE=marker-reported-failed bash "$rollback_script" staging "$tag"
assert_rc 1
assert_target_statics
assert_file_content "$STUB_API.status" running
assert_file_content "$CASE_ROOT/.current_tag" "$tag"
assert_log_absent 'container stop'

for failure in wrong-id wrong-image running missing multiple shell-only; do
  echo "== rollback: 停服记录不匹配 $failure"
  setup_failure_case
  actual=stopped
  expected=$stopped_id
  case $failure in
    wrong-id) expected=${stopped_id%3}4 ;;
    wrong-image) printf '%s\n' "$DIGEST" > "$STUB_API" ;;
    running|missing|multiple) actual=$failure ;;
  esac
  if [[ $failure != shell-only ]]; then
    write_valid_deploy_env "$DEPLOY_ENV" "CONFIRMED_STOPPED_API_ID=$expected"
  fi
  run_capture env CONFIRMED_STOPPED_API_ID="$stopped_id" PROJECT_API="$actual" bash "$rollback_script" staging "$tag"
  assert_rc 1
  assert_log_absent 'mv '
  assert_log_absent 'compose up'
  assert_file_content "$CASE_ROOT/.current_tag" v-old
done

echo "== rollback: 切换静态时源容器已启动，不碰 API 并恢复静态"
setup_failure_case
write_valid_deploy_env "$DEPLOY_ENV" "CONFIRMED_STOPPED_API_ID=$stopped_id"
run_capture env PROJECT_API=stopped FIXTURE_FAILURE=source-restarted bash "$rollback_script" staging "$tag"
assert_rc 1
assert_log_absent 'compose up'
assert_original_release
assert_output_contains 'stopped API changed during rollback'

echo "== rollback: 停服窗口目标启动失败须恢复旧镜像及静态，不能启动旧调度"
setup_failure_case target-fail
write_valid_deploy_env "$DEPLOY_ENV" "CONFIRMED_STOPPED_API_ID=$stopped_id"
run_capture env PROJECT_API=stopped bash "$rollback_script" staging "$tag"
assert_rc 1
assert_original_release
assert_file_content "$STUB_API.status" created
assert_log_contains "compose up --no-start --no-deps --force-recreate --pull never --no-build api digest=$OLD_DIGEST"
assert_log_absent "compose up -d --pull never --no-build api | current_tag=v-old | digest=$OLD_DIGEST"

echo "== rollback: 停服恢复后仍在运行则保留现场"
setup_failure_case target-fail
write_valid_deploy_env "$DEPLOY_ENV" "CONFIRMED_STOPPED_API_ID=$stopped_id"
run_capture env PROJECT_API=created RESTORED_API_STATUS=running bash "$rollback_script" staging "$tag"
assert_rc 1
assert_output_contains 'isolate traffic, manual recovery required'
assert_output_contains 'retained recovery files:'
assert_target_statics

echo "== rollback: 源 API 不就绪时仍可切到就绪的目标 API"
setup_failure_case target-only
run_capture bash "$rollback_script" staging "$tag"
assert_rc 0
assert_target_statics
assert_file_content "$CASE_ROOT/.current_tag" "$tag"
assert_log_absent "curl -fsS http://127.0.0.1:8081/ready | current_tag=v-old | digest=$OLD_DIGEST"

echo "== rollback: 就绪探测通过但运行镜像未切换时恢复旧组合"
setup_failure_case
run_capture env FIXTURE_FAILURE=target-unchanged bash "$rollback_script" staging "$tag"
assert_rc 1
assert_original_release
assert_output_contains 'restored pre-rollback release v-old'

echo "== rollback: 官网独立发版，目标失败时恢复原官网入口"
setup_failure_case target-fail
mv -- "$CASE_ROOT/website/releases/v-old" "$CASE_ROOT/website/releases/website-release"
"$REAL_LN" -sfnT releases/website-release "$CASE_ROOT/website/current"
run_capture bash "$rollback_script" staging "$tag"
assert_rc 1
assert_output_contains "rollback target $tag is not ready"
assert_file_content "$STUB_API" "$OLD_DIGEST"
assert_file_content "$CASE_ROOT/.current_tag" v-old
assert_same_dir "$CASE_ROOT/admin/current" "$CASE_ROOT/admin/releases/v-old"
assert_same_dir "$CASE_ROOT/website/current" "$CASE_ROOT/website/releases/website-release"
[[ $(readlink "$CASE_ROOT/website/current") == releases/website-release ]] || fail 'expected original website link text'
assert_output_contains 'restored pre-rollback release v-old'

echo "== rollback: 目标只有管理端时允许从未发布过的官网"
setup_failure_case
rm -- "$CASE_ROOT/website/current" "$CASE_ROOT/website/releases/$tag/index.html"
rmdir -- "$CASE_ROOT/website/releases/$tag"
run_capture bash "$rollback_script" staging "$tag"
assert_rc 0
assert_file_content "$CASE_ROOT/.current_tag" "$tag"
[[ ! -e $CASE_ROOT/website/current && ! -L $CASE_ROOT/website/current ]] || fail 'unexpected website link'
assert_log_absent " -> $CASE_ROOT/website/current"

echo "== rollback: 目标 Compose 配置输出有效但命令失败时保留原 API"
setup_failure_case
make_failing_config_stub
run_capture bash -s -- staging "$tag" < "$rollback_script"
assert_rc 1
assert_output_contains 'Compose must use the verified image'
assert_original_release
assert_log_absent 'compose up'

echo "== rollback: 目标 API 已替换但启动命令返回错误时恢复旧组合"
setup_failure_case
run_capture env FIXTURE_FAILURE=target-up bash "$rollback_script" staging "$tag"
assert_rc 1
assert_output_contains "rollback target $tag failed to start"
assert_original_release
assert_log_absent "curl -fsS http://127.0.0.1:8081/ready | current_tag=v-old | digest=$DIGEST"

echo "== rollback: 版本标记提交失败时恢复旧组合"
setup_failure_case
run_capture env FIXTURE_FAILURE=marker bash "$rollback_script" staging "$tag"
assert_rc 1
assert_output_contains 'failed to commit rollback marker'
assert_original_release

echo "== rollback: 标记已移动但提交命令报错时仅恢复本次写入的标记"
setup_failure_case
run_capture env FIXTURE_FAILURE=marker-reported-failed bash "$rollback_script" staging "$tag"
assert_rc 1
assert_output_contains 'failed to commit rollback marker'
assert_original_release

echo "== rollback: TERM 中断目标 API 启动时恢复旧组合并返回信号码"
setup_failure_case
run_capture env FIXTURE_FAILURE=term bash "$rollback_script" staging "$tag"
assert_rc 143
assert_original_release

echo "== rollback: 旧 API 恢复失败时保留目标静态并要求隔离流量"
setup_failure_case target-fail
run_capture env FIXTURE_FAILURE=restore-api bash "$rollback_script" staging "$tag"
assert_rc 1
assert_output_contains 'pre-rollback API v-old failed to recover'
assert_output_contains 'isolate traffic, manual recovery required'
assert_output_contains 'retained recovery files:'
assert_target_statics
assert_file_content "$STUB_API" "$DIGEST"
assert_file_content "$CASE_ROOT/.current_tag" 'v-old'
backups=("$CASE_ROOT"/.rollback.*/previous-tag)
assert_file_content "${backups[0]}" 'v-old'
for part in admin website; do
  backups=("$CASE_ROOT/$part"/.rollback.*/previous)
  [[ $(readlink "${backups[0]}") == 'releases/v-old' ]] || fail "missing $part recovery link"
done

echo "== rollback: 旧 API 重启但未就绪时保持兼容的目标静态"
setup_failure_case both-fail
run_capture bash "$rollback_script" staging "$tag"
assert_rc 1
assert_output_contains 'pre-rollback API v-old failed to recover'
assert_output_contains 'isolate traffic, manual recovery required'
assert_target_statics
assert_file_content "$STUB_API" "$OLD_DIGEST"
assert_file_content "$CASE_ROOT/.current_tag" 'v-old'
[ "$(count_log "curl -fsS http://127.0.0.1:8081/ready | current_tag=v-old | digest=$OLD_DIGEST")" -eq 15 ] \
  || fail 'expected 15 readiness probes for the pre-rollback API'

echo "== rollback: website 恢复失败时 admin 仍保留失败现场"
setup_failure_case
run_capture env FIXTURE_FAILURE=restore-website bash "$rollback_script" staging "$tag"
assert_rc 1
assert_output_contains 'isolate traffic, manual recovery required'
assert_target_statics
assert_file_content "$STUB_API" "$OLD_DIGEST"
assert_file_content "$CASE_ROOT/.current_tag" 'v-old'

echo "== rollback: 切换后旧镜像记录被篡改时保留目标静态并要求人工恢复"
setup_failure_case target-fail
run_capture env FIXTURE_FAILURE=source-record-changed bash "$rollback_script" staging "$tag"
assert_rc 1
assert_output_contains 'cannot verify pre-rollback API image'
assert_output_contains 'isolate traffic, manual recovery required'
assert_target_statics
assert_file_content "$STUB_API" "$DIGEST"
assert_file_content "$CASE_ROOT/.current_tag" 'v-old'
assert_log_absent "compose up -d --pull never --no-build api | current_tag=v-old | digest=$OLD_DIGEST"

echo "== rollback: 标记内容已被改写时停止并保留现场"
setup_failure_case
run_capture env FIXTURE_FAILURE=foreign-marker bash "$rollback_script" staging "$tag"
assert_rc 1
assert_output_contains '.current_tag changed during rollback'
assert_output_contains 'isolate traffic, manual recovery required'
assert_target_statics
assert_file_content "$STUB_API" "$DIGEST"
assert_file_content "$CASE_ROOT/.current_tag" 'v-operator'

echo "== rollback: 静态入口已被其他操作改变时停止并保留现场"
setup_failure_case
add_release v-operator
run_capture env FIXTURE_FAILURE=foreign-link bash "$rollback_script" staging "$tag"
assert_rc 1
assert_output_contains 'website static link changed before rollback marker commit'
assert_output_contains 'website/current changed during rollback'
assert_output_contains 'isolate traffic, manual recovery required'
assert_same_dir "$CASE_ROOT/admin/current" "$CASE_ROOT/admin/releases/$tag"
assert_same_dir "$CASE_ROOT/website/current" "$CASE_ROOT/website/releases/v-operator"
assert_file_content "$STUB_API" "$DIGEST"
assert_file_content "$CASE_ROOT/.current_tag" 'v-old'

echo "== rollback: deploy.env 缺 DSN 时仍可回滚（不跑迁移，不做 DSN 校验）"

setup_case
case_root
add_release "$tag"
# 文件存在但没有 MIGRATE_MYSQL_DSN：紧急回滚不能被配置校验挡住。
DEPLOY_ENV="$TEST_TMP/deploy.$case_no.env"
printf 'RDS_INSTANCE_ID=rds-t76-behavior\n' > "$DEPLOY_ENV"
export KINDERGARTEN_DEPLOY_ENV="$DEPLOY_ENV"
make_docker_stub
make_curl_stub ok
make_ln_stub
make_sleep_stub

run_capture bash "$rollback_script" staging "$tag"

assert_rc 0
assert_output_contains "rollback ok: staging $tag"
assert_file_content "$CASE_ROOT/.current_tag" "$tag"
assert_same_dir "$CASE_ROOT/admin/current" "$CASE_ROOT/admin/releases/$tag"
assert_log_absent 'kindergarten-migrate'

echo "rollback behavior tests passed"
