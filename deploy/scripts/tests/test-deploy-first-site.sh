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

printf -v first_id '%064d' 3
assert_log_absent 'container stop'
[[ -z $(find "$KINDERGARTEN_ROOT/.release-images" -name first-api) ]] || fail 'committed first release kept temporary identity file'
assert_before 'compose up --no-start --no-deps --no-recreate --pull never --no-build api' 'compose up -d --no-recreate --pull never --no-build api'

assert_first_failed() {
  assert_rc 1
  assert_log_absent 'container rm'
  assert_log_absent 'compose down'
  assert_output_absent '==> deploy ok:'
  [[ ! -e "$KINDERGARTEN_ROOT/.current_tag" && ! -e "$KINDERGARTEN_ROOT/.release-images/candidate" ]] ||
    fail 'failed first release was recorded'
}

assert_candidate_receipt() {
  local evidence=("$KINDERGARTEN_ROOT"/.release-images/.pending.*/first-api)
  [[ ${#evidence[@]} == 1 && -f ${evidence[0]} && ! -L ${evidence[0]} ]] || fail 'expected one candidate identity file'
  [[ $(stat -c %a "${evidence[0]}") == 600 ]] || fail 'unsafe receipt mode'
  assert_file_content "${evidence[0]}" "$first_id sha256:f${DIGEST:8}"
  assert_output_absent "$first_id"
}

echo '== first release: never activate a container that is already running'
fixture preexisting
CREATED_API_STATUS=running deploy
assert_first_failed
assert_log_absent 'compose up -d'
assert_log_absent 'container stop'
assert_output_contains 'manual recovery required'

echo '== first release: start reported failure after the container was launched'
fixture after-start
FIRST_FAULT=after-start deploy
assert_first_failed
assert_log_contains "container stop $first_id"
assert_file_content "$KINDERGARTEN_ROOT/.fixture-api-digest.status" exited
assert_output_contains 'first API stopped'
assert_candidate_receipt

echo '== first release: preserve an already stopped candidate'
fixture stopped
TARGET_API_STATUS=exited deploy
assert_first_failed
assert_file_content "$KINDERGARTEN_ROOT/.fixture-api-digest.status" exited
assert_output_contains 'first API stopped'

for fault in changed-id changed-image; do
  echo "== first release: do not stop an unverified API ($fault)"
  fixture "$fault"
  FIRST_FAULT=$fault deploy
  assert_first_failed
  assert_output_contains 'isolate traffic, manual recovery required'
  assert_log_absent 'container stop'
  assert_candidate_receipt
  assert_log_absent 'ln -sfn'
done

for fault in lookup-error config-error; do
  echo "== first release: stop the original ID after Compose failed ($fault)"
  fixture "$fault"
  if [[ $fault == lookup-error ]]; then
    FIRST_FAULT=$fault deploy
  else
    DRIFT=after_start deploy
  fi
  assert_first_failed
  assert_candidate_receipt
  assert_log_contains "container stop $first_id"
  assert_file_content "$KINDERGARTEN_ROOT/.fixture-api-digest.status" exited
  assert_output_contains 'isolate traffic, manual recovery required'
  assert_log_absent 'ln -sfn'
done

export REAL_LN
write_stub ln <<'STUB'
#!/usr/bin/env bash
case "${!#}" in
  */admin/current)
    case ${FIRST_FAULT:-} in
      switch) exit 1 ;;
      blocked-link) mkdir "${!#}"; exit 1 ;;
    esac ;;
  .release-images/candidate) exit 1 ;;
esac
exec "$REAL_LN" "$@"
STUB

for fault in switch record blocked-link stop-error still-running; do
  echo "== first release: switch or record failure ($fault)"
  fixture "$fault"
  FIRST_FAULT=$fault deploy
  assert_first_failed
  assert_candidate_receipt
  assert_log_contains "container stop $first_id"
  assert_file_content "$KINDERGARTEN_ROOT/admin/releases/candidate/index.html" candidate
  if [[ $fault == stop-error || $fault == still-running ]]; then
    assert_output_contains 'isolate traffic, manual recovery required'
    assert_output_absent 'first API stopped'
    assert_file_content "$KINDERGARTEN_ROOT/.fixture-api-digest.status" running
  else
    assert_file_content "$KINDERGARTEN_ROOT/.fixture-api-digest.status" exited
    assert_output_contains 'first API stopped'
    if [[ $fault == blocked-link ]]; then
      assert_output_contains 'isolate traffic, manual recovery required'
      [[ -d $KINDERGARTEN_ROOT/admin/current ]] || fail 'unexpected path overwritten'
    else
      [[ ! -L $KINDERGARTEN_ROOT/admin/current ]] || fail 'candidate link left active'
      assert_output_absent 'manual recovery required'
    fi
  fi
done
make_ln_stub

echo '== first release: validate the existing website link when switching it'
fixture invalid-website
mkdir -p "$KINDERGARTEN_ROOT/website/current"
deploy "$TEST_TMP/admin.tar.gz"
assert_rc 1
assert_log_absent 'compose --profile migrate run'
assert_log_absent 'compose up'

recorded_site() {
  fixture "$1"
  mkdir -p "$KINDERGARTEN_ROOT/admin/releases/live"
  echo original > "$KINDERGARTEN_ROOT/admin/releases/live/index.html"
  "$REAL_LN" -s releases/live "$KINDERGARTEN_ROOT/admin/current"
  write_image_record "$KINDERGARTEN_ROOT" staging live "$OLD_DIGEST"
  printf 'live\n' > "$KINDERGARTEN_ROOT/.current_tag"
}

assert_stopped_before_write() {
  [[ $RC != 0 ]] || fail 'unverified recorded release allowed deployment'
  assert_log_absent 'compose --profile migrate run'
  assert_log_absent 'seedbase'
  assert_log_absent 'compose up'
  assert_log_absent 'ln -sfn'
  [[ ! -e "$KINDERGARTEN_ROOT/.release-images/candidate" ]] || fail 'recorded an unverified release'
  [[ ! -e "$KINDERGARTEN_ROOT/admin/releases/candidate" ]] || fail 'installed candidate files'
}

echo '== recorded release: the actual API must match the recorded digest'
recorded_site different-image
RUNNING_API_DIGEST="$DIGEST" deploy
assert_stopped_before_write
assert_file_content "$KINDERGARTEN_ROOT/.current_tag" live
assert_file_content "$KINDERGARTEN_ROOT/admin/current/index.html" original

echo '== deploy: a passing readiness probe cannot replace target image verification'
recorded_site unchanged-image
RUNNING_API_DIGEST="$OLD_DIGEST" deploy
assert_rc 1
assert_log_contains "compose up -d --pull never --no-build api digest=$DIGEST"
assert_log_contains "compose up -d --pull never --no-build api digest=$OLD_DIGEST"
assert_file_content "$KINDERGARTEN_ROOT/.current_tag" live
assert_file_content "$KINDERGARTEN_ROOT/admin/current/index.html" original
[[ ! -e "$KINDERGARTEN_ROOT/.release-images/candidate" ]] || fail 'recorded an inactive image'

for state in missing multiple stopped failure; do
  echo "== recorded release: refuse uncertain API state $state"
  recorded_site "recorded-$state"
  PROJECT_API=$state deploy
  assert_stopped_before_write
  assert_file_content "$KINDERGARTEN_ROOT/.current_tag" live
  assert_file_content "$KINDERGARTEN_ROOT/admin/current/index.html" original
done

echo '== segmented upgrade: confirm the stopped source by full container ID'
printf -v stopped_id '%064d' 3
write_valid_deploy_env "$KINDERGARTEN_DEPLOY_ENV" "CONFIRMED_STOPPED_API_ID=$stopped_id"
recorded_site stopped-source
PROJECT_API=stopped deploy
assert_rc 0
assert_file_content "$KINDERGARTEN_ROOT/.current_tag" candidate
assert_log_contains 'compose --profile migrate run'
assert_before "compose up --no-start --no-deps --force-recreate --pull never --no-build api digest=$DIGEST" "compose up -d --no-recreate --pull never --no-build api digest=$DIGEST"

echo '== segmented upgrade: stop failed target by ID when Compose configuration becomes unavailable'
printf -v stopped_candidate_id '%064d' 5
recorded_site stopped-config-unavailable
PROJECT_API=stopped DRIFT=after_start deploy
assert_rc 1
assert_file_content "$KINDERGARTEN_ROOT/.fixture-api-digest.status" exited
assert_log_contains "container stop $stopped_candidate_id"
assert_file_content "$KINDERGARTEN_ROOT/.current_tag" live
assert_file_content "$KINDERGARTEN_ROOT/admin/current/index.html" original
assert_output_contains 'isolate traffic, manual recovery required'
assert_output_absent "$stopped_candidate_id"

echo '== segmented upgrade: stop target without replacing a newly discovered project API'
printf -v foreign_id '%064d' 7
recorded_site stopped-foreign-id
PROJECT_API=stopped STOPPED_FAULT=foreign-id deploy
assert_rc 1
assert_file_content "$KINDERGARTEN_ROOT/.fixture-api-digest.status" exited
assert_log_contains "container stop $stopped_candidate_id"
assert_log_absent "container stop $foreign_id"
assert_log_absent "compose up --no-start --no-deps --force-recreate --pull never --no-build api digest=$OLD_DIGEST"
assert_file_content "$KINDERGARTEN_ROOT/.current_tag" live
assert_output_contains 'isolate traffic, manual recovery required'

echo '== segmented upgrade: stop target if the original image record changes'
recorded_site stopped-record-changed
write_stub curl <<'STUB'
#!/usr/bin/env bash
printf 'staging live %s\n' "$DIGEST" > "$KINDERGARTEN_ROOT/.release-images/live"
STUB
PROJECT_API=stopped deploy
assert_rc 1
assert_file_content "$KINDERGARTEN_ROOT/.fixture-api-digest.status" exited
assert_log_contains "container stop $stopped_candidate_id"
assert_log_absent "compose up --no-start --no-deps --force-recreate --pull never --no-build api digest=$OLD_DIGEST"
assert_file_content "$KINDERGARTEN_ROOT/.current_tag" live
assert_output_contains 'isolate traffic, manual recovery required'
make_ok_stub curl

for state in running multiple missing paused restarting dead; do
  echo "== segmented upgrade: refuse $state source"
  recorded_site "not-stopped-$state"
  PROJECT_API=$state deploy
  assert_stopped_before_write
done

echo '== segmented upgrade: require a recorded site and an exact ID, digest and active target'
fixture stopped-unrecorded
deploy
assert_stopped_before_write
recorded_site stopped-wrong-image
PROJECT_API=stopped RUNNING_API_DIGEST="$DIGEST" deploy
assert_stopped_before_write
recorded_site inactive-target
PROJECT_API=stopped TARGET_API_STATUS=exited deploy
assert_rc 1
assert_log_contains "compose up --no-start --no-deps --force-recreate --pull never --no-build api digest=$OLD_DIGEST"
assert_log_absent "compose up -d --pull never --no-build api digest=$OLD_DIGEST"
assert_file_content "$KINDERGARTEN_ROOT/.fixture-api-digest" "$OLD_DIGEST"
assert_file_content "$KINDERGARTEN_ROOT/.fixture-api-digest.status" created
assert_file_content "$KINDERGARTEN_ROOT/.current_tag" live
assert_file_content "$KINDERGARTEN_ROOT/admin/current/index.html" original
assert_output_absent 'manual recovery required'

echo '== segmented upgrade: source restarted while preparing the cutover'
recorded_site stopped-resumed
PROJECT_API=stopped RESUME_SOURCE_DURING_SEED=yes deploy
assert_rc 1
assert_log_contains 'seedbase'
assert_log_absent 'compose up'
assert_output_contains 'stopped API changed during migration'
assert_file_content "$KINDERGARTEN_ROOT/.current_tag" live

echo '== segmented upgrade: fail closed if stopped recovery left the service running'
recorded_site stopped-recovery
PROJECT_API=stopped TARGET_API_STATUS=exited RESTORED_API_STATUS=running deploy
assert_rc 1
assert_output_contains 'isolate traffic, manual recovery required'
assert_file_content "$KINDERGARTEN_ROOT/.current_tag" live
assert_log_absent "compose up -d --pull never --no-build api digest=$OLD_DIGEST"

write_valid_deploy_env "$KINDERGARTEN_DEPLOY_ENV" "CONFIRMED_STOPPED_API_ID=bad"
recorded_site stopped-malformed-id
deploy
assert_rc 2
assert_stopped_before_write

write_valid_deploy_env "$KINDERGARTEN_DEPLOY_ENV" "CONFIRMED_STOPPED_API_ID=${stopped_id%3}4"
recorded_site stopped-wrong-id
PROJECT_API=stopped deploy
assert_stopped_before_write
write_valid_deploy_env "$KINDERGARTEN_DEPLOY_ENV"
recorded_site shell-only
PROJECT_API=stopped CONFIRMED_STOPPED_API_ID=$stopped_id deploy
assert_stopped_before_write

echo '== recorded release: never normalize malformed version records'
recorded_site malformed
printf 'live\n\n' > "$KINDERGARTEN_ROOT/.current_tag"
deploy
assert_stopped_before_write
printf 'live\n\n' | cmp -s - "$KINDERGARTEN_ROOT/.current_tag" || fail 'changed malformed marker'

for state in missing empty linked; do
  echo "== recorded release: refuse unusable admin source $state"
  recorded_site "source-$state"
  case "$state" in
    missing) rm -- "$KINDERGARTEN_ROOT/admin/current" ;;
    empty) : > "$KINDERGARTEN_ROOT/admin/current/index.html" ;;
    linked) "$REAL_LN" -sfn "$TEST_TMP/admin/index.html" "$KINDERGARTEN_ROOT/admin/current/index.html" ;;
  esac
  deploy
  assert_stopped_before_write
done

echo '== recorded release: no first-install name lookup when the source API is verified'
recorded_site existing
NAMED_API=failure deploy
assert_rc 0
grep -Fxq 'compose ps --all --quiet api' "$QUERY_LOG" || fail 'source API not queried'
! grep -Fq 'ps --all --filter name=' "$QUERY_LOG" || fail 'unexpected first-install lookup'
assert_file_content "$KINDERGARTEN_ROOT/.current_tag" candidate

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
