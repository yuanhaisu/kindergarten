#!/usr/bin/env bash
# Black-box fixture for the in-container helper. No daemon, database or site files.
set -euo pipefail
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
. "$here/lib.sh"
setup_test
tool="$here/../staging-app-db.sh"
[[ -s $tool ]] || { echo 'missing staging app account helper'; exit 1; }
export MYSQL_ROOT_PASSWORD=offline-admin MYSQL_DATABASE=kindergarten
unset MYSQL_USER MYSQL_PASSWORD
export trace="$TEST_TMP/queries"
# Keep a count of writes, never a copy of the DDL containing the password.
cat > "$TEST_TMP/bin/mysql" <<'FAKE'
#!/usr/bin/env bash
set -euo pipefail
[[ "$*" != *"$MYSQL_ROOT_PASSWORD"* && "${MYSQL_PWD:-}" == "$MYSQL_ROOT_PASSWORD" ]]
[[ "$*" == *'--protocol=SOCKET'* && "$*" == *'kindergarten'* ]]
query=$(cat)
case "$query" in
  *'CREATE USER'*)
    echo write >> "$trace"
    [[ $query == *"CREATE USER 'kg_app'@'%'"* && $query != *'ALL PRIVILEGES'* && $query != *'ALTER USER'* ]]
    [[ $query == *"GRANT SELECT, INSERT, UPDATE, DELETE ON kindergarten.* TO 'kg_app'@'%'"* ]]
    if [[ $case_id == partial ]]; then echo "$query" >&2; exit 1; fi ;;
  *'SHOW GRANTS'*)
    echo 'GRANT USAGE ON *.* TO `kg_app`@`%`'
    if [[ $case_id == wide ]]; then
      echo 'GRANT ALL PRIVILEGES ON `kindergarten`.* TO `kg_app`@`%`'
    else
      echo 'GRANT SELECT, INSERT, UPDATE, DELETE ON `kindergarten`.* TO `kg_app`@`%`'
    fi
    if [[ $case_id == role ]]; then echo 'GRANT `unknown`@`%` TO `kg_app`@`%`'; fi
    if [[ $case_id == malformed ]]; then exit 1; fi ;;
  *'information_schema.tables'*)
    if [[ $case_id == busy ]]; then echo 0; else echo 1; fi ;;
  *'mysql.user'*)
    if [[ $case_id == duplicate ]]; then echo 0; else echo 1; fi ;;
  *) exit 2 ;;
esac
FAKE
chmod +x "$TEST_TMP/bin/mysql"
export case_id
synthetic=$(printf '%048d' 1)
expect() {
  case_id=$1
  : > "$trace"
  local status=0
  printf '%s\n' "${5-$synthetic}" | bash "$tool" "$2" > "$TEST_TMP/out" 2>&1 || status=$?
  if grep -Fq -e "$synthetic" -e "$MYSQL_ROOT_PASSWORD" "$TEST_TMP/out"; then echo 'sensitive output'; exit 1; fi
  if [[ $3 == pass ]]; then [[ $status == 0 ]]; else [[ $status != 0 ]]; fi
  [[ $(wc -l < "$trace") == "$4" ]]
  echo "ok $1 $2"
}
expect fresh create pass 1
expect fresh check pass 0
expect busy create fail 0
expect weak create fail 0 "short"
expect partial create fail 1
expect wide check fail 0
expect role check fail 0
expect malformed check fail 0
expect duplicate check fail 0
expect unsupported reset fail 0
MYSQL_DATABASE=unrelated expect foreign create fail 0
MYSQL_USER=old expect auto create fail 0
