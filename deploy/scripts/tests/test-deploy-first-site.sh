#!/usr/bin/env bash
# 没有版本记录时，区分空站和仍有 API 容器的旧站。
set -euo pipefail
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
scripts_dir=$(cd "$here/.." && pwd)
. "$here/lib.sh"

setup_test
make_ok_compose_stub
make_ok_stub curl
make_ln_stub
export KINDERGARTEN_DEPLOY_ENV="$TEST_TMP/deploy.env" QUERY_LOG="$TEST_TMP/queries.log"
write_valid_deploy_env "$KINDERGARTEN_DEPLOY_ENV"
mkdir "$TEST_TMP/admin"
echo candidate > "$TEST_TMP/admin/index.html"
tar -czf "$TEST_TMP/admin.tar.gz" -C "$TEST_TMP/admin" .

fixture() {
  export KINDERGARTEN_ROOT="$TEST_TMP/$1"
  mkdir "$KINDERGARTEN_ROOT"
  : > "$STUB_LOG"
  : > "$QUERY_LOG"
}

deploy() {
  run_capture bash -s -- staging candidate "$TEST_TMP/admin.tar.gz" "$DIGEST" "$@" < "$scripts_dir/deploy.sh"
}

for state in running stopped failure; do
  echo "== first release: stop on project API status $state"
  fixture "project-$state"
  PROJECT_API=$state deploy
  assert_rc 1
  [[ ! -s $STUB_LOG ]] || fail 'first release started work with an existing project API or failed inspection'
  [[ ! -e "$KINDERGARTEN_ROOT/.current_tag" ]] || fail 'first release created a record'

  echo "== first release: stop on target container status $state"
  fixture "name-$state"
  NAMED_API=$state deploy
  assert_rc 1
  [[ ! -s $STUB_LOG ]] || fail 'first release started work with a conflicting container or failed inspection'
  [[ ! -e "$KINDERGARTEN_ROOT/.current_tag" ]] || fail 'first release created a record'
done

echo '== first release: allow other service names and leave a separately managed website alone'
fixture empty
mkdir -p "$KINDERGARTEN_ROOT/website/releases/managed"
"$REAL_LN" -s releases/managed "$KINDERGARTEN_ROOT/website/current"
NAMED_API=unrelated deploy
assert_rc 0
assert_file_content "$KINDERGARTEN_ROOT/.current_tag" candidate
assert_same_dir "$KINDERGARTEN_ROOT/website/current" "$KINDERGARTEN_ROOT/website/releases/managed"

echo '== first release: validate the existing website link when switching it'
fixture invalid-website
mkdir -p "$KINDERGARTEN_ROOT/website/current"
deploy "$TEST_TMP/admin.tar.gz"
assert_rc 1
assert_log_absent 'compose --profile migrate run'
assert_log_absent 'compose up'

echo '== recorded release: do not depend on initial site queries'
fixture existing
mkdir -p "$KINDERGARTEN_ROOT/admin/releases/live"
"$REAL_LN" -s releases/live "$KINDERGARTEN_ROOT/admin/current"
write_image_record "$KINDERGARTEN_ROOT" staging live "$OLD_DIGEST"
printf 'live\n' > "$KINDERGARTEN_ROOT/.current_tag"
PROJECT_API=failure NAMED_API=failure deploy
assert_rc 0
[[ ! -s $QUERY_LOG ]] || fail 'inspected containers for an existing recorded site'

echo '== separate cutover: preserve an unverifiable legacy site and require an independent first release'
fixture legacy
legacy="$KINDERGARTEN_ROOT"
mkdir -p "$legacy/admin/releases/old"
echo legacy > "$legacy/admin/releases/old/index.html"
"$REAL_LN" -s releases/old "$legacy/admin/current"
printf 'old\n' > "$legacy/.current_tag"
deploy
assert_rc 1
[[ ! -s $STUB_LOG && ! -s $QUERY_LOG ]] || fail 'legacy site entered initial release without evidence'
assert_file_content "$legacy/.current_tag" old
[[ ! -e "$legacy/.release-images/old" ]] || fail 'manufactured a legacy release record'

# 两个目录代表独立部署环境。隔离副本的迁移与旧库的停止写入另行演练。
fixture separate
deploy
assert_rc 0
assert_file_content "$KINDERGARTEN_ROOT/.current_tag" candidate
assert_file_content "$KINDERGARTEN_ROOT/.release-images/candidate" "staging candidate $DIGEST"
assert_file_content "$KINDERGARTEN_ROOT/admin/current/index.html" candidate
assert_file_content "$legacy/.current_tag" old
assert_same_dir "$legacy/admin/current" "$legacy/admin/releases/old"
assert_file_content "$legacy/admin/current/index.html" legacy
[[ ! -e "$legacy/.release-images/old" ]] || fail 'legacy site changed during separate deployment'
