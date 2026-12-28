#!/usr/bin/env bash
# 模拟目标配置错误、旧镜像不存在预检程序。所有外部调用均由本地 stub 接管。
set -euo pipefail
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
scripts_dir=$(cd "$here/.." && pwd)
. "$here/lib.sh"
setup_test
make_ok_stub curl
make_sleep_stub
make_ln_stub
make_compose_stub <<'STUB'
printf '%s %s\n' "$IMAGE_DIGEST" "$*" >> "$STUB_LOG"
printf 'files=%s\n' "${COMPOSE_FILE:-unknown}" >> "$STUB_LOG"
if [[ "$*" == *kindergarten-check-miniapps* && "$IMAGE_DIGEST" == "$INVALID_DIGEST" ]]; then
  exit 127
fi
if [[ "$*" == "compose up -d --pull never --no-build api" && "$IMAGE_DIGEST" == "$DIGEST" ]]; then
  exit 1
fi
STUB

export KINDERGARTEN_ROOT="$TEST_TMP/deployment"
export KINDERGARTEN_DEPLOY_ENV="$TEST_TMP/deploy.env"
write_valid_deploy_env "$KINDERGARTEN_DEPLOY_ENV"
mkdir -p "$KINDERGARTEN_ROOT/admin/releases/old"
echo old > "$KINDERGARTEN_ROOT/.current_tag"
touch "$TEST_TMP/dummy.tar"
check="compose run --rm --pull missing --no-deps --entrypoint /app/kindergarten-check-miniapps api"
for target in prod staging; do
  write_image_record "$KINDERGARTEN_ROOT" "$target" old "$OLD_DIGEST"
  : > "$STUB_LOG"
  export INVALID_DIGEST="$DIGEST"
  run_capture bash "$scripts_dir/deploy.sh" "$target" candidate "$TEST_TMP/dummy.tar" "$DIGEST"
  [ "$RC" -ne 0 ] || fail "deploy accepted invalid candidate"
  assert_log_contains "$DIGEST $check $target"
  assert_log_contains "files=docker-compose.yml"
  assert_log_absent "docker-compose.local.yml"
  assert_log_absent "staging-dedicated"
  assert_log_absent "migrate"
  assert_log_absent "seedbase"
  assert_log_absent "compose up"
  assert_log_absent "ln -sfn"

  : > "$STUB_LOG"
  export INVALID_DIGEST="$OLD_DIGEST"
  run_capture bash "$scripts_dir/rollback.sh" "$target" old
  [ "$RC" -ne 0 ] || fail "manual rollback accepted an incompatible image"
  assert_log_contains "$OLD_DIGEST $check $target"
  assert_log_contains "files=docker-compose.yml"
  assert_log_absent "ln -sfn"
  assert_log_absent "compose up"

  : > "$STUB_LOG"
  run_capture bash "$scripts_dir/deploy.sh" "$target" candidate "$TEST_TMP/dummy.tar" "$DIGEST"
  [ "$RC" -ne 0 ] || fail "automatic rollback accepted an incompatible image"
  assert_before "$DIGEST compose up -d --pull never --no-build api" "$OLD_DIGEST $check $target"
  assert_log_absent "$OLD_DIGEST compose up"
  assert_log_absent "ln -sfn"
  assert_file_content "$KINDERGARTEN_ROOT/.current_tag" old
done

# The historical local image override must never be selected on a release host.
for selection in "docker-compose.yml:docker-compose.local.yml" "other.yml"; do
  : > "$STUB_LOG"
  write_valid_deploy_env "$KINDERGARTEN_DEPLOY_ENV" "COMPOSE_FILE=$selection"
  run_capture bash "$scripts_dir/deploy.sh" staging candidate "$TEST_TMP/dummy.tar" "$DIGEST"
  assert_rc 2
  run_capture bash "$scripts_dir/rollback.sh" staging old
  assert_rc 2
  [ ! -s "$STUB_LOG" ] || fail "unexpected Compose file reached docker"
done

selection=docker-compose.yml:docker-compose.staging-dedicated.yml
write_valid_deploy_env "$KINDERGARTEN_DEPLOY_ENV" "COMPOSE_FILE=$selection"
for script in deploy rollback; do
  : > "$STUB_LOG"
  export INVALID_DIGEST="$OLD_DIGEST"
  run_capture bash "$scripts_dir/$script.sh" prod old "$TEST_TMP/dummy.tar" "$OLD_DIGEST"
  assert_rc 2
  [ ! -s "$STUB_LOG" ] || fail "staging overlay selected in production"
  run_capture bash "$scripts_dir/$script.sh" staging old "$TEST_TMP/dummy.tar" "$OLD_DIGEST"
  assert_log_contains "files=$selection"
  assert_log_contains "$OLD_DIGEST $check staging"
done
