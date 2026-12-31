#!/usr/bin/env bash
# Run inside the selected staging mysql:8.0 container. Never alters an existing account.
set +x
set -euo pipefail
export LC_ALL=C
fail() { echo "!! staging application account: $1" >&2; exit 2; }
[[ $# == 1 && ( $1 == create || $1 == check ) ]] || fail 'expected create or check'
[[ ${MYSQL_DATABASE:-} == kindergarten && -n ${MYSQL_ROOT_PASSWORD:-} ]] || fail 'wrong database'

# Do not print connection details, SQL input or mysql diagnostics containing SQL.
db() {
  MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql --no-defaults --protocol=SOCKET --user=root \
    --batch --skip-column-names --raw kindergarten 2>/dev/null
}

if [[ $1 == create ]]; then
  [[ -z ${MYSQL_USER:-} && -z ${MYSQL_PASSWORD:-} ]] || fail 'legacy automatic account setup'
  fresh=$(db <<'SQL'
SELECT CURRENT_USER()='root@localhost' AND DATABASE()='kindergarten'
  AND @@global.log_bin=1 AND @@global.binlog_format='ROW'
  AND @@global.log_bin_trust_function_creators=1 AND @@global.mandatory_roles=''
  AND NOT EXISTS (SELECT 1 FROM information_schema.schemata
    WHERE schema_name NOT IN ('information_schema','mysql','performance_schema','sys','kindergarten'))
  AND NOT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE())
  AND NOT EXISTS (SELECT 1 FROM information_schema.routines WHERE routine_schema=DATABASE())
  AND NOT EXISTS (SELECT 1 FROM information_schema.events WHERE event_schema=DATABASE())
  AND NOT EXISTS (SELECT 1 FROM mysql.user
    WHERE Host<>'localhost' OR User NOT IN ('root','mysql.sys','mysql.session','mysql.infoschema'));
SQL
  ) || fail 'cannot verify a fresh database'
  [[ $fresh == 1 ]] || fail 'not an empty isolated installation with the approved logging policy'
  IFS= read -rs pw && [[ $pw =~ ^[0-9a-fA-F]{48,64}$ ]] || fail 'invalid password input'
  # Deliberately no IF NOT EXISTS, ALTER or automatic retry after a partial failure.
  printf "CREATE USER 'kg_app'@'%%' IDENTIFIED BY '%s';\nGRANT SELECT, INSERT, UPDATE, DELETE ON kindergarten.* TO 'kg_app'@'%%';\n" \
    "$pw" | db >/dev/null || fail 'account setup incomplete; inspect the database before retrying'
  unset pw
fi

# Reject alternate hosts, inherited roles, object privileges and GRANT OPTION.
single=$(db <<'SQL'
SELECT @@global.mandatory_roles='' AND COUNT(*)=1 AND SUM(Host='%' AND account_locked='N')=1
  FROM mysql.user WHERE User='kg_app';
SQL
) || fail 'cannot verify application account'
[[ $single == 1 ]] || fail 'expected one unlocked application account'
grants=$(db <<<"SHOW GRANTS FOR 'kg_app'@'%';") || fail 'cannot verify grants'
expected='GRANT USAGE ON *.* TO `kg_app`@`%`
GRANT SELECT, INSERT, UPDATE, DELETE ON `kindergarten`.* TO `kg_app`@`%`'
[[ $grants == "$expected" ]] || fail 'unexpected grants; manual review required'
echo 'staging application account: DML only'
