#!/usr/bin/env bash
# 烟测：rollback.sh 切到已存在的 release。
# 顺序必须是 先切静态（admin → website）、再切 api 并等 /ready —— 与发布顺序刻意相反，
# 见 rollback.sh 头部注释；这里锁住该顺序，防止后来的人“对齐”成发布顺序。
set -euo pipefail

here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
scripts_dir=$(cd "$here/.." && pwd)

# shellcheck source=lib.sh
. "$here/lib.sh"

setup_test
make_ok_compose_stub
make_ok_stub curl
make_sleep_stub
REAL_MV=$(command -v mv)
export REAL_MV
write_stub mv <<'STUB'
#!/usr/bin/env bash
printf 'mv -> %s\n' "${@: -1}" >> "$STUB_LOG"
exec "$REAL_MV" "$@"
STUB

root="$TEST_TMP/root"
tag="v2026.11.16-t73"

# 目标 release 与旧版本同时存在：回滚只切换 symlink，不构建。
for rel in "$tag" v-old; do
  mkdir -p "$root/admin/releases/$rel" "$root/website/releases/$rel"
  echo "admin $rel" > "$root/admin/releases/$rel/index.html"
  echo "website $rel" > "$root/website/releases/$rel/index.html"
done
"$REAL_LN" -s "releases/v-old" "$root/admin/current"
"$REAL_LN" -s "releases/v-old" "$root/website/current"
printf 'v-old\n' > "$root/.current_tag"
write_image_record "$root" staging v-old "$OLD_DIGEST"
write_image_record "$root" staging "$tag" "$DIGEST"

# 手动回滚不跑迁移，deploy.env 缺失也必须能执行。
export KINDERGARTEN_ROOT="$root"
export KINDERGARTEN_DEPLOY_ENV="$TEST_TMP/missing-deploy.env"

run_capture bash "$scripts_dir/rollback.sh" staging "$tag"

assert_rc 0
assert_output_contains "rollback ok: staging $tag"

assert_before "mv -> $root/admin/current" "mv -> $root/website/current"
assert_before "mv -> $root/website/current" "compose up -d --pull never --no-build api"
assert_log_absent "compose pull"
assert_before "compose up -d --pull never --no-build api" "curl -fsS http://127.0.0.1:8081/ready"

assert_file_content "$root/.current_tag" "$tag"
assert_same_dir "$root/admin/current" "$root/admin/releases/$tag"
assert_same_dir "$root/website/current" "$root/website/releases/$tag"
