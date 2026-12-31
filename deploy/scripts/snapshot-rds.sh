#!/usr/bin/env bash
# 生产发布前创建 RDS 物理快照，并等待本次备份任务到达 Finished。
# 依赖：aliyun CLI、jq；RDS_INSTANCE_ID 从 /etc/kindergarten/<env>/deploy.env 读取。
#
# 只认 CreateBackup 返回的 BackupJobId：DescribeBackups 只列已完成备份，
# 按「最新一条」判断会在实例有多次历史备份时把上上一次的 Success 当成本次成功。
set -euo pipefail

env=${1:-prod}
# 与 deploy.sh / rollback.sh 共用 deploy.env 测试接缝；本脚本不读写部署根目录，
# 因此不接收 KINDERGARTEN_ROOT。
deploy_env="${KINDERGARTEN_DEPLOY_ENV:-/etc/kindergarten/$env/deploy.env}"
[[ $env == prod || $env == staging ]] || { echo 'invalid backup environment' >&2; exit 2; }
# Do not let a missing key silently inherit another instance from the login shell.
if [[ ! -f $deploy_env || -L $deploy_env ]]; then
  echo "!! a regular deploy.env is required for the backup target" >&2
  exit 2
fi
unset RDS_INSTANCE_ID
# shellcheck disable=SC1090
. "$deploy_env"
if [[ ! ${RDS_INSTANCE_ID:-} =~ ^[A-Za-z0-9][A-Za-z0-9_-]*$ ]]; then
  echo "!! a valid RDS_INSTANCE_ID is required in deploy.env" >&2
  exit 2
fi
command -v aliyun >/dev/null || { echo "aliyun CLI is required" >&2; exit 1; }
command -v jq >/dev/null || { echo "jq is required" >&2; exit 1; }

echo "==> create RDS snapshot"
# API 定义为字符串。兼容命令行返回的整数，只接受 jq 能精确表示的正整数。
job_filter='def job_key:
  if type == "string" then .
  elif type == "number" and . > 0 and . <= 9007199254740991 and floor == . then tostring
  else null end;'
# 创建不能自动重试。只有命令和解析器都成功且恰好返回一个任务时才进入轮询。
if ! job_id=$(aliyun rds CreateBackup --DBInstanceId "$RDS_INSTANCE_ID" --BackupMethod Physical 2>/dev/null |
    jq -sre "$job_filter"'
      select(length == 1) | .[0].BackupJobId | job_key
      | select(type == "string" and test("^[a-zA-Z0-9][a-zA-Z0-9_-]*\\z"))
    ' 2>/dev/null); then
  echo "!! CreateBackup failed or returned no BackupJobId from a single valid response" >&2
  exit 1
fi
echo "==> backup job: $job_id"

for _ in $(seq 1 60); do
  # pipefail 保证命令异常时丢弃已经写到 stdout 的内容，下一轮只重试查询。
  if ! record=$(aliyun rds DescribeBackupTasks \
      --DBInstanceId "$RDS_INSTANCE_ID" \
      --BackupJobId "$job_id" 2>/dev/null |
      jq -sre --arg job "$job_id" "$job_filter"'
        select(length == 1) | .[0].Items.BackupJob | select(type == "array")
        | map(select((.BackupJobId | job_key) == $job)) | select(length == 1) | .[0]
        | select(.BackupStatus == "Finished" or .BackupStatus == "Failed")
        | (.BackupId // "") as $id
        | [.BackupStatus, (if ($id | type) == "string" and ($id | test("^[a-zA-Z0-9_-]*\\z")) then $id else "" end)]
        | @tsv
      ' 2>/dev/null); then
    record=
  fi
  status=${record%%$'\t'*}
  backup_id=${record#*$'\t'}
  case "$status" in
    Finished)
      echo "==> snapshot ok: job $job_id${backup_id:+, backup $backup_id}"
      exit 0 ;;
    Failed)
      echo "!! snapshot job $job_id failed" >&2
      exit 1 ;;
  esac
  sleep 10
done

echo "!! snapshot job $job_id did not finish within 10 minutes" >&2
exit 1
