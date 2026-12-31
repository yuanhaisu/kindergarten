#!/usr/bin/env bash
# 创建或查询失败时，部分输出和其他任务的成功都不能通过发布检查。
set -euo pipefail
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
scripts_dir=$(cd "$here/.." && pwd)
# shellcheck source=lib.sh
. "$here/lib.sh"
setup_test
make_sleep_stub
export KINDERGARTEN_DEPLOY_ENV="$TEST_TMP/deploy.env"
printf 'RDS_INSTANCE_ID=fixture-only\n' > "$KINDERGARTEN_DEPLOY_ENV"

write_stub aliyun <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$STUB_LOG"
case "$*" in
  "rds CreateBackup --DBInstanceId fixture-only --BackupMethod Physical")
    case "$FAULT" in
      create-malformed) printf '%s\n' '{"BackupJobId":"fixture-new"}' 'incomplete' ;;
      create-ambiguous) printf '%s\n' '{"BackupJobId":"fixture-new"}' '{"BackupJobId":"fixture-old"}' ;;
      create-error) printf '%s\n' '{"BackupJobId":"fixture-new"}'; exit 23 ;;
      create-empty) printf '%s\n' '{"Code":"internal-fixture-marker"}' ;;
      numeric) printf '%s\n' '{"BackupJobId":1001}' ;;
      create-type) printf '%s\n' '{"BackupJobId":["fixture-new"]}' ;;
      *) printf '%s\n' '{"BackupJobId":"fixture-new"}' ;;
    esac
    ;;
  "rds DescribeBackupTasks --DBInstanceId fixture-only --BackupJobId 1001")
    printf '%s\n' '{"Items":{"BackupJob":[{"BackupJobId":"1001","BackupStatus":"Finished","BackupId":"bak-current"}]}}'
    ;;
  "rds DescribeBackupTasks --DBInstanceId fixture-only --BackupJobId fixture-new")
    finished='{"Items":{"BackupJob":[{"BackupJobId":"fixture-new","BackupStatus":"Finished","BackupId":"bak-new"}]}}'
    if [[ -e "$STUB_LOG.seen" ]]; then
      if [[ $FAULT == transient ]]; then
        printf '%s\n' "$finished"
      else
        printf '%s\n' '{"Items":{"BackupJob":[{"BackupJobId":"fixture-new","BackupStatus":"Failed"}]}}'
      fi
      exit 0
    fi
    : > "$STUB_LOG.seen"
    case "$FAULT" in
      query-error) printf '%s\n' "$finished"; exit 23 ;;
      malformed) printf '%s\n' "$finished" 'incomplete' ;;
      multiple) printf '%s\n' "$finished" "$finished" ;;
      duplicated) printf '%s\n' '{"Items":{"BackupJob":[{"BackupJobId":"fixture-new","BackupStatus":"Finished"},{"BackupJobId":"fixture-new","BackupStatus":"Failed"}]}}' ;;
      transient) printf '%s\n' 'unavailable'; exit 23 ;;
      *) exit 82 ;;
    esac
    ;;
  *) exit 81 ;;
esac
STUB

count_log() {
  awk -v term="$1" 'index($0, term) {n++} END {print n+0}' "$STUB_LOG"
}

failures=0
# A stale login shell must never select the instance for this release.
export RDS_INSTANCE_ID=fixture-only FAULT=numeric
for source_case in absent omitted empty invalid symlink; do
  export KINDERGARTEN_DEPLOY_ENV="$TEST_TMP/env-$source_case"
  case "$source_case" in
    absent) ;;
    omitted) printf 'CONFIG_MARKER=test\n' > "$KINDERGARTEN_DEPLOY_ENV" ;;
    empty) printf 'RDS_INSTANCE_ID=\n' > "$KINDERGARTEN_DEPLOY_ENV" ;;
    invalid) printf "RDS_INSTANCE_ID='not a valid id'\n" > "$KINDERGARTEN_DEPLOY_ENV" ;;
    symlink) ln -s "$TEST_TMP/deploy.env" "$KINDERGARTEN_DEPLOY_ENV" ;;
  esac
  : > "$STUB_LOG"
  run_capture bash -s -- prod < "$scripts_dir/snapshot-rds.sh"
  if [[ $RC == 0 || -s $STUB_LOG ]]; then
    echo "FAIL $source_case must stop before invoking the snapshot CLI" >&2
    failures=1
  fi
done
export KINDERGARTEN_DEPLOY_ENV="$TEST_TMP/deploy.env" RDS_INSTANCE_ID=fixture-from-shell
for FAULT in query-error malformed multiple duplicated create-malformed create-ambiguous create-error create-empty create-type transient numeric; do
  export FAULT
  rm -f "$STUB_LOG.seen"
  : > "$STUB_LOG"
  run_capture bash -s -- prod < "$scripts_dir/snapshot-rds.sh"
  assert_log_contains 'CreateBackup --DBInstanceId fixture-only --BackupMethod Physical'
  if [[ $FAULT == numeric ]]; then
    assert_rc 0
    assert_output_contains 'snapshot ok: job 1001, backup bak-current'
    assert_log_contains 'DescribeBackupTasks --DBInstanceId fixture-only --BackupJobId 1001'
  elif [[ $FAULT == transient ]]; then
    assert_rc 0
    assert_output_contains 'snapshot ok: job fixture-new, backup bak-new'
    [[ $(count_log 'DescribeBackupTasks') == 2 ]] || fail "must retry observation once"
  elif [[ $RC == 0 || "$OUTPUT" == *"snapshot ok:"* || "$OUTPUT" == *internal-fixture-marker* ]]; then
    echo "FAIL $FAULT accepted an unconfirmed snapshot or disclosed the raw response" >&2
    failures=1
  elif [[ $FAULT == create-* ]]; then
    if [[ $(count_log 'DescribeBackupTasks') != 0 ]]; then
      echo "FAIL $FAULT polled without one confirmed job" >&2
      failures=1
    fi
  else
    assert_log_contains 'DescribeBackupTasks --DBInstanceId fixture-only --BackupJobId fixture-new'
  fi
done
exit "$failures"
