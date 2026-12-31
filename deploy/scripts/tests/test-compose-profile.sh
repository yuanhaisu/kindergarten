#!/usr/bin/env bash
# 核对 SSH stdin 发布与回滚的 Compose profile。所有输入和外部命令均为合成夹具。
set -euo pipefail
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
scripts_dir=$(cd "$here/.." && pwd)
. "$here/lib.sh"

setup_test
make_ok_compose_stub
make_ok_stub curl
make_ln_stub
make_sleep_stub
export KINDERGARTEN_DEPLOY_ENV="$TEST_TMP/deploy.env"
mkdir "$TEST_TMP/admin"
echo candidate > "$TEST_TMP/admin/index.html"
tar -czf "$TEST_TMP/admin.tar.gz" -C "$TEST_TMP/admin" .

deploy() {
  run_capture bash -s -- "$target" candidate "$TEST_TMP/admin.tar.gz" "$DIGEST" < "$scripts_dir/deploy.sh"
}

rollback() {
  run_capture bash -s -- "$target" previous < "$scripts_dir/rollback.sh"
}

assert_unchanged() {
  assert_file_content "$KINDERGARTEN_ROOT/.current_tag" live
  assert_same_dir "$KINDERGARTEN_ROOT/admin/current" "$KINDERGARTEN_ROOT/admin/releases/live"
  assert_same_dir "$KINDERGARTEN_ROOT/website/current" "$KINDERGARTEN_ROOT/website/releases/live"
  [[ ! -e "$KINDERGARTEN_ROOT/.release-images/candidate" ]] || fail "invalid profile published a release record"
}

for expected in shared-staging staging production; do
  target=staging
  selection=docker-compose.yml
  case $expected in
    staging) selection+=:docker-compose.staging-dedicated.yml ;;
    production) target=prod ;;
  esac
  export KINDERGARTEN_ROOT="$TEST_TMP/$expected"
  write_valid_deploy_env "$KINDERGARTEN_DEPLOY_ENV" "COMPOSE_FILE=$selection"
  write_image_record "$KINDERGARTEN_ROOT" "$target" live "$OLD_DIGEST"
  write_image_record "$KINDERGARTEN_ROOT" "$target" previous "$OLD_DIGEST"
  printf 'live\n' > "$KINDERGARTEN_ROOT/.current_tag"
  for part in admin website; do
    mkdir -p "$KINDERGARTEN_ROOT/$part/releases/live" "$KINDERGARTEN_ROOT/$part/releases/previous"
    echo live > "$KINDERGARTEN_ROOT/$part/releases/live/index.html"
    echo previous > "$KINDERGARTEN_ROOT/$part/releases/previous/index.html"
    "$REAL_LN" -s releases/live "$KINDERGARTEN_ROOT/$part/current"
  done

  echo "== $target $selection: reject absent or mismatched rendered profiles"
  for rendered in '' shared-staging staging production; do
    [[ $rendered == "$expected" ]] && continue
    export FIXTURE_MINIAPP_PROFILE="$rendered"
    for operation in deploy rollback; do
      : > "$STUB_LOG"
      "$operation"
      [[ $RC -ne 0 ]] || fail "$operation accepted rendered profile '${rendered}' for $expected"
      assert_output_absent do-not-log
      [ ! -s "$STUB_LOG" ] || fail "$operation changed the site with rendered profile '${rendered}' for $expected"
      assert_unchanged
    done
  done

  echo "== $target $selection: recheck the profile before replacing the API"
  export FIXTURE_MINIAPP_PROFILE="$expected"
  : > "$STUB_LOG"
  DRIFT=profile_after_seedbase deploy
  assert_rc 1
  assert_log_contains 'compose run --rm --pull never seedbase'
  assert_log_absent 'compose up'
  assert_unchanged

  echo "== $target $selection: allow only its matching profile"
  : > "$STUB_LOG"
  deploy
  assert_rc 0
  assert_file_content "$KINDERGARTEN_ROOT/.current_tag" candidate

  : > "$STUB_LOG"
  DRIFT=profile_after_preflight rollback
  assert_rc 1
  assert_log_contains 'kindergarten-check-miniapps'
  assert_log_absent 'compose up'
  assert_file_content "$KINDERGARTEN_ROOT/.current_tag" candidate

  : > "$STUB_LOG"
  rollback
  assert_rc 0
  assert_file_content "$KINDERGARTEN_ROOT/.current_tag" previous
done
