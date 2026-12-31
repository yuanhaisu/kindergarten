#!/usr/bin/env bash
# Use only synthetic staging configuration in a new directory.
set -euo pipefail
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
scripts_dir=$(cd "$here/.." && pwd)
# shellcheck source=lib.sh
. "$here/lib.sh"
setup_test
export KINDERGARTEN_DEPLOY_ENV="$TEST_TMP/deploy.env" KINDERGARTEN_ROOT="$TEST_TMP/root"
file=$KINDERGARTEN_DEPLOY_ENV
mkdir -p "$KINDERGARTEN_ROOT"
tool="$scripts_dir/staging-migration-env.sh"
shared=docker-compose.yml
dedicated="$shared:docker-compose.staging-dedicated.yml"
pw=Ab1234567890Ab1234567890
export DEPLOY_VALIDATE_ONLY=1
dry() { bash "$scripts_dir/deploy.sh" staging dry-run /nonexistent; }

# The old recipe replaced the entire file with a DSN. An interactive shell
# already selecting the overlay must not hide the resulting loss of scope.
write_valid_deploy_env "$file"
chmod 600 "$file"
export COMPOSE_FILE="$dedicated"
run_capture dry
assert_rc 2
assert_output_contains "Compose"
run_capture bash "$scripts_dir/rollback.sh" staging old
assert_rc 2
assert_output_contains "Compose"
unset COMPOSE_FILE
run_capture dry
assert_rc 0
assert_output_contains "COMPOSE_FILE=$shared"
assert_output_absent "$VALID_DEPLOY_DSN"
echo "ok: dry validation takes its target from the file and detects mismatch"

# Reject inherited credentials if the real file has lost them.
printf 'COMPOSE_FILE=%s\n' "$dedicated" > "$file"
export MIGRATE_MYSQL_DSN="$VALID_DEPLOY_DSN"
run_capture dry
assert_rc 2
unset MIGRATE_MYSQL_DSN
echo "ok: caller's DSN cannot hide a missing migration account"

update() { printf '%s\n' "$pw" | bash "$tool" write "$1"; }
write_valid_deploy_env "$file" "# preserve" "EXTRA='alpha beta'" "export COMPOSE_FILE='$dedicated'"
cp "$file" "$TEST_TMP/expected"
bash "$tool" check "$dedicated" </dev/null
cmp "$file" "$TEST_TMP/expected"
run_capture update "$dedicated"
assert_rc 0
assert_output_absent "$pw"
assert_output_absent "$VALID_DEPLOY_DSN"
backups=("$file".bak.*)
[[ ${#backups[@]} == 1 && -f ${backups[0]} ]] || fail 'missing unique backup'
cmp "${backups[0]}" "$TEST_TMP/expected"
[[ $(stat -c %a "$file") == 600 && $(stat -c %a "${backups[0]}") == 600 ]] || fail 'file mode'
grep -Fxq '# preserve' "$file"
grep -Fxq "EXTRA='alpha beta'" "$file"
grep -Fxq "export COMPOSE_FILE='$dedicated'" "$file"
[[ $(grep -c '^MIGRATE_MYSQL_DSN=' "$file") == 1 ]] || fail 'duplicate DSN'
grep -Fxq "MIGRATE_MYSQL_DSN='kg_migrate:$pw@tcp(mysql:3306)/kindergarten?charset=utf8mb4&parseTime=True&loc=Asia%2FShanghai'" "$file"
run_capture dry
assert_rc 0
assert_output_contains "COMPOSE_FILE=$dedicated"
assert_output_absent "$pw"
echo "ok: rotation keeps the dedicated profile, backup, quotes and other keys"

reject() {
  cp "$file" "$TEST_TMP/before"
  run_capture bash "$tool" check "$1" </dev/null
  assert_rc 2
  run_capture update "$1"
  assert_rc 2
  assert_output_absent "$pw"
  cmp "$TEST_TMP/before" "$file"
}
reject "$shared"
reject "docker-compose.local.yml"
write_valid_deploy_env "$file" "COMPOSE_FILE=$dedicated#typo"
reject "$dedicated"
write_valid_deploy_env "$file" "COMPOSE_FILE=$dedicated"
printf 'COMPOSE_FILE=%s\n' "$dedicated" >> "$file"
reject "$dedicated"
write_valid_deploy_env "$file"
reject "$dedicated"
printf "export MIGRATE_MYSQL_DSN='extra'\n" >> "$file"
reject "$shared"
printf 'OTHER=$(touch %s/side-effect)\n' "$TEST_TMP" > "$file"
reject "$shared"
[[ ! -e "$TEST_TMP/side-effect" ]] || fail "check evaluated input"
write_valid_deploy_env "$file"
chmod 644 "$file"
reject "$shared"
mv "$file" "$TEST_TMP/link-target"
chmod 600 "$TEST_TMP/link-target"
ln -s "$TEST_TMP/link-target" "$file"
reject "$shared"
echo "ok: incompatible targets, duplicate keys, shell code, links and wrong permissions fail closed"

for profile in "$dedicated" "$shared"; do
  export KINDERGARTEN_DEPLOY_ENV="$TEST_TMP/$profile.env"
  file=$KINDERGARTEN_DEPLOY_ENV
  bash "$tool" check "$profile" </dev/null
  [[ ! -e $file ]] || fail 'check created a file'
  run_capture bash "$tool" write "$profile" <<< 'short'
  assert_rc 2
  [[ ! -e $file ]] || fail 'failed write created a file'
  update "$profile"
  [[ $(stat -c %a "$file") == 600 ]] || fail 'wrong initial permissions'
  run_capture dry
  assert_rc 0
  assert_output_contains "COMPOSE_FILE=$profile"
  assert_output_absent "$pw"
  if [[ $profile == "$shared" ]]; then
    ! grep -q '^COMPOSE_FILE=' "$file" || fail 'implicit shared default expected'
  fi
done
[[ ! -s "$STUB_LOG" ]] || fail 'dry validation ran an external command'
echo "ok: both first installs support dry validation without a previous file"
