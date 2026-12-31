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
if [[ ${FAIL_ON_RECHECK:-} == 1 && "$*" == *kindergarten-check-miniapps* && "$IMAGE_DIGEST" == "$INVALID_DIGEST" ]]; then
  if grep -Fq -- "$IMAGE_DIGEST $* (initial check)" "$STUB_LOG"; then
    printf '%s %s\n' "$IMAGE_DIGEST" "$* (recheck)" >> "$STUB_LOG"
    exit 127
  fi
  printf '%s %s\n' "$IMAGE_DIGEST" "$* (initial check)" >> "$STUB_LOG"
  exit 0
fi
printf '%s %s\n' "$IMAGE_DIGEST" "$*" >> "$STUB_LOG"
printf 'files=%s\n' "${COMPOSE_FILE:-unknown}" >> "$STUB_LOG"
if [[ "$*" == *'--verify-database'* && ${REJECT_DB:-} == 1 ]]; then
  exit 1
fi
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
for part in admin website; do
  mkdir -p "$KINDERGARTEN_ROOT/$part/releases/old"
  echo old > "$KINDERGARTEN_ROOT/$part/releases/old/index.html"
  "$REAL_LN" -s releases/old "$KINDERGARTEN_ROOT/$part/current"
done
mkdir "$KINDERGARTEN_ROOT/admin/releases/previous"
echo previous > "$KINDERGARTEN_ROOT/admin/releases/previous/index.html"
echo old > "$KINDERGARTEN_ROOT/.current_tag"
tar -czf "$TEST_TMP/dummy.tar" -C "$KINDERGARTEN_ROOT/admin/releases/old" .
check="compose run --rm --pull missing --no-deps --entrypoint /app/kindergarten-check-miniapps api"
db_probe="compose run --rm --pull never --no-deps --entrypoint /app/kindergarten-check-miniapps api staging --verify-database"
for target in prod staging; do
  export FIXTURE_MINIAPP_PROFILE=shared-staging
  if [[ $target == prod ]]; then export FIXTURE_MINIAPP_PROFILE=production; fi
  write_image_record "$KINDERGARTEN_ROOT" "$target" old "$OLD_DIGEST"
  write_image_record "$KINDERGARTEN_ROOT" "$target" previous "$DIGEST"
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
  run_capture bash "$scripts_dir/rollback.sh" "$target" previous
  assert_rc 1
  assert_output_contains "cannot verify pre-rollback API image or miniapp configuration"
  assert_log_contains "$DIGEST $check $target"
  assert_log_contains "$OLD_DIGEST $check $target"
  assert_log_absent "compose up"
  assert_file_content "$KINDERGARTEN_ROOT/.current_tag" old
  assert_same_dir "$KINDERGARTEN_ROOT/admin/current" "$KINDERGARTEN_ROOT/admin/releases/old"

  : > "$STUB_LOG"
  run_capture bash "$scripts_dir/deploy.sh" "$target" candidate "$TEST_TMP/dummy.tar" "$DIGEST"
  [ "$RC" -ne 0 ] || fail "deploy accepted an incompatible previous image"
  assert_log_contains "$OLD_DIGEST $check $target"
  assert_log_absent "migrate"
  assert_log_absent "seedbase"
  assert_log_absent "compose up"
  assert_log_absent "ln -sfn"
  assert_file_content "$KINDERGARTEN_ROOT/.current_tag" old
  assert_file_content "$KINDERGARTEN_ROOT/.release-images/old" "$target old $OLD_DIGEST"
  assert_same_dir "$KINDERGARTEN_ROOT/admin/current" "$KINDERGARTEN_ROOT/admin/releases/old"
  assert_same_dir "$KINDERGARTEN_ROOT/website/current" "$KINDERGARTEN_ROOT/website/releases/old"
  [[ ! -e "$KINDERGARTEN_ROOT/.release-images/candidate" ]] || fail "incompatible deploy published a release record"

  : > "$STUB_LOG"
  FAIL_ON_RECHECK=1 run_capture bash "$scripts_dir/deploy.sh" "$target" candidate "$TEST_TMP/dummy.tar" "$DIGEST"
  [ "$RC" -ne 0 ] || fail "automatic rollback accepted an incompatible image"
  assert_before "$OLD_DIGEST $check $target (initial check)" "$DIGEST compose --profile migrate run --rm --pull never --entrypoint /app/kindergarten-migrate migrate deploy-up"
  if [[ $target == staging ]]; then
    assert_before "$DIGEST $db_probe" "$DIGEST compose --profile migrate"
    assert_log_absent "$OLD_DIGEST $db_probe"
  else
    assert_log_absent "--verify-database"
  fi
  assert_before "$DIGEST compose up -d --pull never --no-build api" "$OLD_DIGEST $check $target (recheck)"
  assert_log_absent "$OLD_DIGEST compose up"
  assert_log_absent "ln -sfn"
  assert_file_content "$KINDERGARTEN_ROOT/.current_tag" old
done
unset FIXTURE_MINIAPP_PROFILE

# A legacy ALL grant, mismatched API connection or failed audit blocks every write.
export INVALID_DIGEST=none
for profile in shared-staging staging; do
  export FIXTURE_MINIAPP_PROFILE=$profile
  if [[ $profile == staging ]]; then
    write_valid_deploy_env "$KINDERGARTEN_DEPLOY_ENV" 'COMPOSE_FILE=docker-compose.yml:docker-compose.staging-dedicated.yml'
  else
    write_valid_deploy_env "$KINDERGARTEN_DEPLOY_ENV"
  fi
  : > "$STUB_LOG"
  REJECT_DB=1 run_capture bash "$scripts_dir/deploy.sh" staging candidate "$TEST_TMP/dummy.tar" "$DIGEST"
  [[ $RC != 0 ]] || fail "accepted staging without application DB validation"
  assert_log_contains "$DIGEST $db_probe"
  assert_log_absent "migrate"
  assert_log_absent "seedbase"
  assert_log_absent "compose up"
  assert_file_content "$KINDERGARTEN_ROOT/.current_tag" old
  assert_same_dir "$KINDERGARTEN_ROOT/admin/current" "$KINDERGARTEN_ROOT/admin/releases/old"
  [[ ! -e "$KINDERGARTEN_ROOT/.release-images/candidate" ]] || fail "unverified DB published a release record"
done
unset FIXTURE_MINIAPP_PROFILE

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
