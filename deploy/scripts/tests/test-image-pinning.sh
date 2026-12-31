#!/usr/bin/env bash
# SSH 只传单个脚本。模拟 Docker 读 stdin，使用临时站点和合成元数据。
set -euo pipefail
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
scripts_dir=$(cd "$here/.." && pwd)
. "$here/lib.sh"
setup_test
make_ok_stub curl
make_ln_stub
make_sleep_stub
export KINDERGARTEN_ROOT="$TEST_TMP/site"
export KINDERGARTEN_DEPLOY_ENV="$TEST_TMP/deploy.env"
mkdir -p "$KINDERGARTEN_ROOT" "$TEST_TMP/admin"
echo fixture > "$TEST_TMP/admin/index.html"
tar -czf "$TEST_TMP/admin.tar.gz" -C "$TEST_TMP/admin" .
write_valid_deploy_env "$KINDERGARTEN_DEPLOY_ENV"
make_ok_compose_stub

deploy() {
  run_capture bash -s -- staging candidate "$TEST_TMP/admin.tar.gz" "$@" < "$scripts_dir/deploy.sh"
}

echo "== deploy: a tag, process and deploy.env cannot supply a missing build digest"
export IMAGE_TAG=stale IMAGE_DIGEST="$OLD_DIGEST"
write_valid_deploy_env "$KINDERGARTEN_DEPLOY_ENV" "IMAGE_DIGEST=$OLD_DIGEST"
deploy
assert_rc 2
for invalid in "" "latest" "${DIGEST:1}" "${DIGEST}0" "${DIGEST} " "$DIGEST"$'\n' "sha256:$(printf 'A%.0s' {1..64})"; do
  deploy "$invalid"
  assert_rc 2
done
[ ! -s "$STUB_LOG" ] || fail "missing digest reached Docker"

echo "== deploy: stale Compose files and invalid config must stop before preflight"
for DRIFT in legacy migrate empty failure; do
  export DRIFT
  deploy "$DIGEST"
  [ "$RC" -ne 0 ] || fail "accepted invalid config: $DRIFT"
  assert_output_absent "do-not-log"
  [ ! -s "$STUB_LOG" ] || fail "invalid Compose reached a container"
done

echo "== deploy: abort if effective images change after preflight or seedbase"
for DRIFT in after_preflight after_seedbase; do
  export DRIFT
  : > "$STUB_LOG"
  deploy "$DIGEST"
  [ "$RC" -ne 0 ] || fail "accepted changed image: $DRIFT"
  assert_log_contains "kindergarten-check-miniapps"
  if [[ $DRIFT == after_preflight ]]; then
    assert_log_absent "migrate"
  else
    assert_log_contains "seedbase"
  fi
  assert_log_absent "compose up"
  assert_log_absent "ln -sfn"
  assert_output_absent "do-not-log"
done
unset DRIFT
: > "$STUB_LOG"

echo "== deploy: a single digest from SSH reaches every service and the release record"
deploy "$DIGEST"
assert_rc 0
assert_output_contains 'deploy ok: staging candidate'
assert_log_contains "compose run --rm --pull missing --no-deps --entrypoint /app/kindergarten-check-miniapps api staging digest=$DIGEST"
assert_log_contains "compose --profile migrate run --rm --pull never --entrypoint /app/kindergarten-migrate migrate deploy-up digest=$DIGEST"
assert_log_contains "compose run --rm --pull never seedbase digest=$DIGEST"
assert_log_contains "compose up -d --no-recreate --pull never --no-build api digest=$DIGEST"
assert_log_absent "compose pull"
assert_log_absent "$OLD_DIGEST"
assert_output_absent "do-not-log"
assert_file_content "$KINDERGARTEN_ROOT/.release-images/candidate" "staging candidate $DIGEST"
assert_file_content "$KINDERGARTEN_ROOT/.current_tag" candidate

echo "== deploy: a prior release cannot be rebound or silently adopted"
: > "$STUB_LOG"
deploy "$OLD_DIGEST"
assert_rc 1
assert_file_content "$KINDERGARTEN_ROOT/.release-images/candidate" "staging candidate $DIGEST"
mv "$KINDERGARTEN_ROOT/.release-images/candidate" "$TEST_TMP/verified"
deploy "$OLD_DIGEST"
assert_rc 1
[ ! -s "$STUB_LOG" ] || fail "release without verified history reached Docker"

rollback() {
  run_capture bash -s -- staging candidate < "$scripts_dir/rollback.sh"
}

echo "== rollback: reject missing, corrupt, copied or mismatched records before switching"
rollback
[ "$RC" -ne 0 ] || fail "rollback accepted a missing image record"
mkdir "$KINDERGARTEN_ROOT/admin/releases/earlier"
echo prior > "$KINDERGARTEN_ROOT/admin/releases/earlier/index.html"
write_image_record "$KINDERGARTEN_ROOT" staging earlier "$OLD_DIGEST"
run_capture bash -s -- staging earlier < "$scripts_dir/rollback.sh"
assert_rc 1
assert_output_contains 'missing or invalid verified image record'
assert_file_content "$KINDERGARTEN_ROOT/.current_tag" candidate
assert_same_dir "$KINDERGARTEN_ROOT/admin/current" "$KINDERGARTEN_ROOT/admin/releases/candidate"
for line in "prod candidate $DIGEST" "staging stale $DIGEST" "staging candidate latest" \
    "staging candidate $DIGEST"$'\n' "staging candidate $DIGEST"$'\n'"staging candidate $OLD_DIGEST"; do
  printf '%s\n' "$line" > "$KINDERGARTEN_ROOT/.release-images/candidate"
  rollback
  [ "$RC" -ne 0 ] || fail "rollback accepted an invalid image record"
done
mv "$TEST_TMP/verified" "$KINDERGARTEN_ROOT/.release-images/candidate"
export DRIFT=legacy
rollback
[ "$RC" -ne 0 ] || fail "rollback accepted stale Compose"
unset DRIFT
assert_log_absent 'compose up'
assert_same_dir "$KINDERGARTEN_ROOT/admin/current" "$KINDERGARTEN_ROOT/admin/releases/candidate"
assert_file_content "$KINDERGARTEN_ROOT/.current_tag" candidate
: > "$STUB_LOG"

echo "== rollback: use only the historical digest despite stale host values"
rollback
assert_rc 0
assert_output_contains "rollback ok: staging candidate"
assert_log_contains "compose run --rm --pull missing --no-deps --entrypoint /app/kindergarten-check-miniapps api staging digest=$DIGEST"
assert_log_contains "compose up -d --pull never --no-build api digest=$DIGEST"
assert_log_absent "compose pull"
assert_log_absent "$OLD_DIGEST"

echo "== deploy: a failed version marker must restore the prior API and not publish history"
: > "$STUB_LOG"
REAL_MV=$(command -v mv)
export REAL_MV
write_stub mv <<'STUB'
#!/usr/bin/env bash
if [[ ${@: -1} == .current_tag ]]; then
  exit 1
fi
exec "$REAL_MV" "$@"
STUB
run_capture bash -s -- staging next "$TEST_TMP/admin.tar.gz" "$OLD_DIGEST" < "$scripts_dir/deploy.sh"
assert_rc 1
assert_log_contains "compose up -d --pull never --no-build api digest=$DIGEST"
assert_same_dir "$KINDERGARTEN_ROOT/admin/current" "$KINDERGARTEN_ROOT/admin/releases/candidate"
assert_file_content "$KINDERGARTEN_ROOT/.current_tag" candidate
[[ ! -e "$KINDERGARTEN_ROOT/.release-images/next" ]] || fail "failed deploy left a rollback record"
