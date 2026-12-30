#!/usr/bin/env bash
# 检查操作后的实际静态内容、版本标记以及 API 启动顺序。全程使用临时目录和合成服务。
set -euo pipefail
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
scripts_dir=$(cd "$here/.." && pwd)
# shellcheck source=lib.sh
. "$here/lib.sh"
setup_test
make_ok_compose_stub
make_ok_stub curl
make_sleep_stub
make_ln_stub
export KINDERGARTEN_DEPLOY_ENV="$TEST_TMP/deploy.env"
write_valid_deploy_env "$KINDERGARTEN_DEPLOY_ENV"
mkdir "$TEST_TMP/content"
echo candidate > "$TEST_TMP/content/index.html"
tar -czf "$TEST_TMP/site.tar.gz" -C "$TEST_TMP/content" .

fixture() {
  local part
  root="$TEST_TMP/$1"
  export KINDERGARTEN_ROOT="$root"
  : > "$STUB_LOG"
  for part in admin website; do
    mkdir -p "$root/$part/releases/live"
    echo original > "$root/$part/releases/live/index.html"
    "$REAL_LN" -s releases/live "$root/$part/current"
  done
  echo live > "$root/.current_tag"
  write_image_record "$root" staging live "$OLD_DIGEST"
}

deploy() {
  run_capture bash -s -- staging "$1" "${4:-$TEST_TMP/site.tar.gz}" "$2" "$3" < "$scripts_dir/deploy.sh"
}

assert_rejected_before_migration() {
  [[ $RC != 0 ]] || fail "unexpected deployment success"
  assert_log_absent 'compose --profile migrate run'
  assert_log_absent 'compose up'
  assert_file_content "$root/.current_tag" live
  assert_file_content "$root/admin/current/index.html" original
  assert_file_content "$root/website/current/index.html" original
  [[ ! -e "$root/.release-images/next" ]] || fail "unverified release published"
}

mkdir "$TEST_TMP/assets-only"
echo asset > "$TEST_TMP/assets-only/style.css"
tar -czf "$TEST_TMP/no-index.tar.gz" -C "$TEST_TMP/assets-only" .
for part in admin website; do
  echo "== deploy: reject a valid $part archive without an entry page before changing the site"
  fixture "missing-$part-index"
  if [[ $part == admin ]]; then
    deploy next "$DIGEST" "$TEST_TMP/site.tar.gz" "$TEST_TMP/no-index.tar.gz"
  else
    deploy next "$DIGEST" "$TEST_TMP/no-index.tar.gz"
  fi
  assert_rc 1
  assert_output_contains "$part artifact must contain"
  assert_output_contains 'index.html'
  assert_rejected_before_migration
  assert_log_absent 'ln -sfn'
  [[ ! -e "$root/admin/releases/next" && ! -e "$root/website/releases/next" ]] || fail 'incomplete static release left on disk'
done

echo "== deploy: a first site with a linked entry page cannot publish a release"
mkdir "$TEST_TMP/linked-entry" "$TEST_TMP/first-site"
echo candidate > "$TEST_TMP/linked-entry/entry.html"
"$REAL_LN" -s entry.html "$TEST_TMP/linked-entry/index.html"
tar -czf "$TEST_TMP/linked-entry.tar.gz" -C "$TEST_TMP/linked-entry" .
KINDERGARTEN_ROOT="$TEST_TMP/first-site"
: > "$STUB_LOG"
deploy next "$DIGEST" "$TEST_TMP/site.tar.gz" "$TEST_TMP/linked-entry.tar.gz"
assert_rc 1
assert_output_contains 'index.html'
assert_log_absent 'compose --profile migrate run'
assert_log_absent 'compose up'
assert_log_absent 'ln -sfn'
[[ -z $(find "$KINDERGARTEN_ROOT" -type f -o -type l) ]] || fail 'incomplete first site left files on disk'

echo "== deploy: retrying the same tag and digest must not overwrite active assets"
fixture retry
deploy live "$OLD_DIGEST" "$TEST_TMP/site.tar.gz"
assert_rejected_before_migration
assert_file_content "$root/.release-images/live" "staging live $OLD_DIGEST"

echo "== deploy: do not reuse static directories left by a prior attempt"
for existing in admin website; do
  fixture "partial-$existing"
  mkdir "$root/$existing/releases/next"
  echo retained > "$root/$existing/releases/next/index.html"
  deploy next "$DIGEST" "$TEST_TMP/site.tar.gz"
  assert_rejected_before_migration
  assert_file_content "$root/$existing/releases/next/index.html" retained
done

echo "== deploy: a new tag may reuse an image and leave separately managed website assets alone"
fixture distinct
mkdir "$root/website/releases/next"
echo independent > "$root/website/releases/next/index.html"
deploy next "$OLD_DIGEST" ""
assert_rc 0
assert_file_content "$root/.current_tag" next
assert_file_content "$root/.release-images/next" "staging next $OLD_DIGEST"
assert_file_content "$root/admin/current/index.html" candidate
assert_file_content "$root/admin/releases/live/index.html" original
assert_file_content "$root/website/current/index.html" original
assert_file_content "$root/website/releases/next/index.html" independent

echo "== deploy: an unrestored admin must not be paired with the previous API"
export REAL_LN
write_stub ln <<'STUB'
#!/usr/bin/env bash
printf 'ln %s\n' "$*" >> "$STUB_LOG"
if [[ $* == *"/website/releases/next "*/website/current ]]; then
  exit 22
fi
if [[ $* == *"/admin/releases/live "*/admin/current ]]; then
  exit "$RESTORE_RC"
fi
exec "$REAL_LN" "$@"
STUB
# 对比命令明确失败和返回成功但链接仍然错误的两种现场。
for RESTORE_RC in 22 0; do
  export RESTORE_RC
  fixture "restore-$RESTORE_RC"
  deploy next "$DIGEST" "$TEST_TMP/site.tar.gz"
  assert_rc 1
  assert_log_contains "compose up -d --pull never --no-build api digest=$DIGEST"
  assert_log_absent "compose up -d --pull never --no-build api digest=$OLD_DIGEST"
  assert_output_contains "manual recovery required"
  assert_file_content "$root/.current_tag" live
  assert_file_content "$root/admin/current/index.html" candidate
  assert_file_content "$root/website/current/index.html" original
  [[ ! -e "$root/.release-images/next" ]] || fail "failed rollout recorded"
done

echo "== deploy and rollback: check both current paths before touching either site"
make_ln_stub
prepare_rollback() {
  local part
  for part in admin website; do
    mkdir "$root/$part/releases/next"
    echo candidate > "$root/$part/releases/next/index.html"
  done
  write_image_record "$root" staging next "$DIGEST"
}

assert_rollback_keeps_live() {
  run_capture bash -s -- staging next < "$scripts_dir/rollback.sh"
  assert_rc 1
  assert_log_absent 'ln -sfn'
  assert_log_absent 'compose up'
  assert_file_content "$root/.current_tag" live
  assert_file_content "$root/.release-images/next" "staging next $DIGEST"
  assert_file_content "$root/admin/current/index.html" original
  assert_file_content "$root/website/current/index.html" original
}

for part in admin website; do
  echo "== rollback: reject $part when the release has no entry page"
  fixture "rollback-missing-$part"
  prepare_rollback
  rm "$root/$part/releases/next/index.html"
  assert_rollback_keeps_live
  assert_output_contains "$part release must contain"
  assert_output_contains 'index.html'
done

echo "== rollback: reject a linked website release even when its target has an entry page"
fixture rollback-linked-website
prepare_rollback
mv "$root/website/releases/next" "$root/website/releases/other"
"$REAL_LN" -s other "$root/website/releases/next"
assert_rollback_keeps_live
assert_output_contains 'invalid website release directory'

echo "== rollback: keep a separately managed website when the target only has admin assets"
fixture rollback-admin-only
prepare_rollback
mv "$root/website/releases/next" "$root/website/releases/other"
run_capture bash -s -- staging next < "$scripts_dir/rollback.sh"
assert_rc 0
assert_file_content "$root/.current_tag" next
assert_file_content "$root/admin/current/index.html" candidate
assert_file_content "$root/website/current/index.html" original

for operation in rollback deploy; do
  for part in admin website; do
    fixture "$operation-$part"
    rm "$root/$part/current"
    mkdir "$root/$part/current"
    echo original > "$root/$part/current/index.html"
    if [[ $operation == rollback ]]; then
      prepare_rollback
      run_capture bash -s -- staging next < "$scripts_dir/rollback.sh"
    else
      deploy next "$DIGEST" "$TEST_TMP/site.tar.gz"
    fi
    [[ $RC != 0 ]] || fail "$operation reported success over a real $part/current directory"
    assert_log_absent "compose --profile migrate run"
    assert_log_absent "compose up"
    assert_log_absent "ln -sfn"
    assert_file_content "$root/.current_tag" live
    assert_file_content "$root/admin/current/index.html" original
    assert_file_content "$root/website/current/index.html" original
  done
done

echo "== rollback: even a successful link command must point to the intended release"
fixture stale
prepare_rollback
make_ok_stub ln
run_capture bash -s -- staging next < "$scripts_dir/rollback.sh"
[[ $RC != 0 ]] || fail "rollback accepted unchanged links"
assert_log_absent 'compose up'
assert_file_content "$root/.current_tag" live
assert_file_content "$root/admin/current/index.html" original

echo "== deploy: a later failure must not revive an old API under unrestored admin assets"
fixture unresolved
make_ln_stub
mkdir "$root/admin/releases/interrupted"
echo interrupted > "$root/admin/releases/interrupted/index.html"
"$REAL_LN" -sfn releases/interrupted "$root/admin/current"
make_compose_stub <<'STUB'
printf 'docker %s digest=%s\n' "$*" "$IMAGE_DIGEST" >> "$STUB_LOG"
if [[ $* == "compose up -d --pull never --no-build api" && $IMAGE_DIGEST == "$DIGEST" ]]; then
  exit 1
fi
STUB
deploy next "$DIGEST" ""
[[ $RC != 0 ]] || fail "deployment accepted an unresolved static release"
assert_log_absent "compose up -d --pull never --no-build api digest=$OLD_DIGEST"
assert_log_absent "compose --profile migrate run"
assert_file_content "$root/.current_tag" live
assert_file_content "$root/admin/current/index.html" interrupted
