#!/usr/bin/env bash
# 验证实际渲染的应用配置挂载和数据库账号边界。
set -euo pipefail
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
scripts_dir=$(cd "$here/.." && pwd)
. "$here/lib.sh"

setup_test
make_ok_compose_stub
make_ok_stub curl
make_ln_stub
export KINDERGARTEN_DEPLOY_ENV="$TEST_TMP/deploy.env" KINDERGARTEN_ROOT="$TEST_TMP/site"
write_valid_deploy_env "$KINDERGARTEN_DEPLOY_ENV"
mkdir -p "$TEST_TMP/admin" "$KINDERGARTEN_ROOT/admin/releases/live" "$KINDERGARTEN_ROOT/admin/releases/previous"
echo candidate > "$TEST_TMP/admin/index.html"
echo live > "$KINDERGARTEN_ROOT/admin/releases/live/index.html"
echo previous > "$KINDERGARTEN_ROOT/admin/releases/previous/index.html"
tar -czf "$TEST_TMP/admin.tar.gz" -C "$TEST_TMP/admin" .
write_image_record "$KINDERGARTEN_ROOT" staging live "$OLD_DIGEST"
write_image_record "$KINDERGARTEN_ROOT" staging previous "$OLD_DIGEST"
printf 'live\n' > "$KINDERGARTEN_ROOT/.current_tag"
"$REAL_LN" -s releases/live "$KINDERGARTEN_ROOT/admin/current"

deploy() {
  run_capture bash -s -- staging candidate "$TEST_TMP/admin.tar.gz" "$DIGEST" < "$scripts_dir/deploy.sh"
}

rollback() {
  run_capture bash -s -- staging previous < "$scripts_dir/rollback.sh"
}

assert_rejected() {
  assert_rc 1
  [[ ! -s $STUB_LOG ]] || fail 'invalid Compose reached a command that could change the site'
  assert_file_content "$KINDERGARTEN_ROOT/.current_tag" live
  assert_same_dir "$KINDERGARTEN_ROOT/admin/current" "$KINDERGARTEN_ROOT/admin/releases/live"
  assert_output_absent do-not-log
  assert_output_absent "$VALID_DEPLOY_DSN"
}

# 手工迁移先核对实际渲染，成功也不启动容器或改版本。未带摘要必须失败。
check_rendered() {
  run_capture env DEPLOY_VALIDATE_ONLY=compose bash -s -- staging dry-run /nonexistent "$@" < "$scripts_dir/deploy.sh"
}
check_rendered "$DIGEST"
assert_rc 0
[[ ! -s $STUB_LOG ]] || fail 'compose validation changed the site'
assert_output_absent "$VALID_DEPLOY_DSN"
check_rendered
assert_rc 2
DRIFT=migrate_source check_rendered "$DIGEST"
assert_rejected
DRIFT=api_dsn check_rendered "$DIGEST"
assert_rejected
FIXTURE_MINIAPP_PROFILE=staging check_rendered "$DIGEST"
assert_rejected

for drift in api_dsn seedbase_dsn migrate_source api_target seedbase_target seedbase_writable migrate_mount_type api_path migrate_path_missing; do
  echo "== reject inconsistent database configuration $drift"
  DRIFT=$drift deploy
  assert_rejected
  DRIFT=$drift rollback
  assert_rejected
done

for drift in migrate_dsn_missing migrate_dsn_different; do
  echo "== deploy: reject unverified migration DSN $drift"
  DRIFT=$drift deploy
  assert_rejected
done

deploy
assert_rc 0
assert_file_content "$KINDERGARTEN_ROOT/.current_tag" candidate
rm "$KINDERGARTEN_DEPLOY_ENV"
DRIFT=migrate_dsn_missing rollback
assert_rc 0
assert_file_content "$KINDERGARTEN_ROOT/.current_tag" previous
