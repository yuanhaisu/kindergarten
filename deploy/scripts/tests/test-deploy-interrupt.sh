#!/usr/bin/env bash
# 用合成站点验证 TERM 与发布提交边界。Docker 和 /ready 均由 PATH stub 模拟。
set -euo pipefail

here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
scripts_dir=$(cd "$here/.." && pwd)

# shellcheck source=lib.sh
. "$here/lib.sh"

export OLD_TAG=v-old NEW_TAG=v-new
old_website=v-website-old

prepare_case() {
  setup_test
  export REAL_LN
  REAL_MV=$(command -v mv)
  export REAL_MV
  export KINDERGARTEN_ROOT="$TEST_TMP/root"
  export KINDERGARTEN_DEPLOY_ENV="$TEST_TMP/deploy.env"
  export FIXTURE_API_DIGEST_FILE="$TEST_TMP/api-digest"
  export STUB_API="$FIXTURE_API_DIGEST_FILE"
  export INTERRUPT_SENT="$TEST_TMP/sent"
  export INTERRUPT_HELPER="$STUB_DIR/interrupt"

  local root=$KINDERGARTEN_ROOT part
  mkdir -p "$root/admin/releases/$OLD_TAG" "$root/website/releases/$old_website"
  printf 'old admin\n' > "$root/admin/releases/$OLD_TAG/index.html"
  printf 'old website\n' > "$root/website/releases/$old_website/index.html"
  "$REAL_LN" -s "releases/$OLD_TAG" "$root/admin/current"
  "$REAL_LN" -s "releases/$old_website" "$root/website/current"
  printf '%s\n' "$OLD_TAG" > "$root/.current_tag"
  printf '%s\n' "$OLD_DIGEST" > "$FIXTURE_API_DIGEST_FILE"
  write_image_record "$root" staging "$OLD_TAG" "$OLD_DIGEST"
  write_valid_deploy_env "$KINDERGARTEN_DEPLOY_ENV"

  for part in admin website; do
    mkdir "$TEST_TMP/$part"
    printf 'new %s\n' "$part" > "$TEST_TMP/$part/index.html"
    tar -czf "$TEST_TMP/$part.tar.gz" -C "$TEST_TMP/$part" .
  done
}

make_interrupt_stubs() {
  cat > "$INTERRUPT_HELPER" <<'STUB'
interrupt_after() {
  [[ "$1" == "$INTERRUPT_AFTER" && ! -e "$INTERRUPT_SENT" ]] || return 0
  # 仅向本用例 exec 启动的部署 shell 发信号，不向测试运行器或整个进程组发信号。
  if [[ "$PPID" != "${INTERRUPT_TARGET:-}" ]]; then
    printf 'Unexpected signal target at %s\n' "$1" >&2
    return 1
  fi
  kill -TERM "$PPID" && printf '%s\n' "$1" > "$INTERRUPT_SENT"
}
STUB

  make_compose_stub <<'STUB'
if [[ "$*" == 'compose up -d --pull never --no-build api' || "$*" == 'compose up -d --no-recreate --pull never --no-build api' ]]; then
  printf '%s\n' "$IMAGE_DIGEST" > "$FIXTURE_API_DIGEST_FILE"
  printf 'api up digest=%s\n' "$IMAGE_DIGEST" >> "$STUB_LOG"
  if [[ "$IMAGE_DIGEST" == "$DIGEST" ]]; then
    . "$INTERRUPT_HELPER"
    interrupt_after api-up || exit 1
  fi
fi
exit 0
STUB

  write_stub curl <<'STUB'
#!/usr/bin/env bash
[[ "$*" == '-fsS http://127.0.0.1:8081/ready' ]] || exit 1
printf '/ready digest=%s\n' "$(cat "$FIXTURE_API_DIGEST_FILE")" >> "$STUB_LOG"
STUB

  write_stub ln <<'STUB'
#!/usr/bin/env bash
"$REAL_LN" "$@" || exit $?
. "$INTERRUPT_HELPER"
case ${!#} in
  "$KINDERGARTEN_ROOT/admin/current"|admin/current)
    if [[ "$KINDERGARTEN_ROOT/admin/current" -ef "$KINDERGARTEN_ROOT/admin/releases/$NEW_TAG" ]]; then
      interrupt_after admin-switch
    fi ;;
  ".release-images/$NEW_TAG"|"$KINDERGARTEN_ROOT/.release-images/$NEW_TAG")
    interrupt_after image-record ;;
esac
STUB

  write_stub mv <<'STUB'
#!/usr/bin/env bash
"$REAL_MV" "$@" || exit $?
case ${!#} in
  .current_tag|"$KINDERGARTEN_ROOT/.current_tag")
    if [[ $(cat "$KINDERGARTEN_ROOT/.current_tag") == "$NEW_TAG" ]]; then
      . "$INTERRUPT_HELPER"
      interrupt_after tag-commit
    fi ;;
esac
STUB
  make_sleep_stub
}

run_case() {
  export INTERRUPT_AFTER=$1
  prepare_case
  if [[ $2 == first ]]; then
    rm -- "$KINDERGARTEN_ROOT/admin/current" "$KINDERGARTEN_ROOT/.current_tag" \
      "$KINDERGARTEN_ROOT/.release-images/$OLD_TAG" "$FIXTURE_API_DIGEST_FILE"
  fi
  make_interrupt_stubs
  run_capture bash -c 'export INTERRUPT_TARGET=$$; exec bash "$@"' deploy-interrupt \
    "$scripts_dir/deploy.sh" staging "$NEW_TAG" "$TEST_TMP/admin.tar.gz" "$DIGEST" "$TEST_TMP/website.tar.gz"

  local root=$KINDERGARTEN_ROOT new_record="$KINDERGARTEN_ROOT/.release-images/$NEW_TAG"
  [[ -f "$INTERRUPT_SENT" ]] || fail "TERM did not reach $INTERRUPT_AFTER"$'\n'"$OUTPUT"
  assert_file_content "$INTERRUPT_SENT" "$INTERRUPT_AFTER"
  if [[ $2 == first ]]; then
    assert_rc 143
    if [[ $INTERRUPT_AFTER != tag-commit ]]; then
      assert_output_contains 'first API stopped'
      assert_file_content "$FIXTURE_API_DIGEST_FILE.status" exited
      assert_file_content "$FIXTURE_API_DIGEST_FILE" "$DIGEST"
      assert_log_absent "api up digest=$OLD_DIGEST"
      [[ ! -e $root/.current_tag && ! -e $new_record && ! -L $root/admin/current ]] || fail 'first release committed after TERM'
      assert_same_dir "$root/website/current" "$root/website/releases/$old_website"
      return 0
    fi
    assert_file_content "$FIXTURE_API_DIGEST_FILE.status" running
    assert_log_absent 'container stop'
  else
    assert_file_content "$root/.release-images/$OLD_TAG" "staging $OLD_TAG $OLD_DIGEST"
  fi

  if [[ "$INTERRUPT_AFTER" == tag-commit ]]; then
    assert_file_content "$root/.current_tag" "$NEW_TAG"
    assert_file_content "$new_record" "staging $NEW_TAG $DIGEST"
    assert_same_dir "$root/admin/current" "$root/admin/releases/$NEW_TAG"
    assert_same_dir "$root/website/current" "$root/website/releases/$NEW_TAG"
    assert_file_content "$FIXTURE_API_DIGEST_FILE" "$DIGEST"
    assert_log_absent "api up digest=$OLD_DIGEST"
    return 0
  fi

  [[ "$RC" -ne 0 ]] || fail "deploy reported success after TERM at $INTERRUPT_AFTER"
  assert_file_content "$root/.current_tag" "$OLD_TAG"
  [[ ! -e "$new_record" && ! -L "$new_record" ]] || fail "interrupted deploy left a success record: $new_record"
  assert_same_dir "$root/admin/current" "$root/admin/releases/$OLD_TAG"
  assert_same_dir "$root/website/current" "$root/website/releases/$old_website"
  assert_file_content "$FIXTURE_API_DIGEST_FILE" "$OLD_DIGEST"
  assert_before "api up digest=$DIGEST" "api up digest=$OLD_DIGEST"
  assert_before "api up digest=$OLD_DIGEST" "/ready digest=$OLD_DIGEST"
  assert_output_absent '==> deploy ok:'
}

failed=0
for phase in api-up admin-switch image-record tag-commit; do
  for source in recorded first; do
    echo "==> $source: TERM after $phase"
    set +e
    (set -e; run_case "$phase" "$source")
    result=$?
    set -e
    if [[ "$result" -ne 0 ]]; then failed=1; fi
  done
done
exit "$failed"
