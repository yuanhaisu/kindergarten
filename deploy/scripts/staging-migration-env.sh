#!/usr/bin/env bash
# Run on the staging host in a maintenance window. Only the new 24-character
# staging password is read from stdin. Never evaluate or print the old file.
set +x
set -euo pipefail
umask 077
export LC_ALL=C
fail() { echo "!! staging migration configuration: $1" >&2; exit 2; }
[[ $# == 2 && ( $1 == check || $1 == write ) ]] || fail 'expected check|write and Compose selection'
shared=docker-compose.yml
dedicated="$shared:docker-compose.staging-dedicated.yml"
[[ $2 == "$shared" || $2 == "$dedicated" ]] || fail 'invalid Compose selection'

file=${KINDERGARTEN_DEPLOY_ENV:-/etc/kindergarten/staging/deploy.env}
[[ $file == /* && ! -L $file ]] || fail 'invalid path or symbolic link'
exec 8< "$(dirname "$file")"
flock -n 8 || fail 'configuration busy'

# Support plain assignments, including optional export and quoted literals.
# Preserve unrelated lines. Decline complex or ambiguous shell syntax.
assignment='^[[:blank:]]*(export[[:blank:]]+)?([a-zA-Z_][a-zA-Z_0-9]*)=(.*)$'
literal="^'([^']*)'([[:blank:]]+#.*)?[[:blank:]]*$"
simple='^([a-zA-Z0-9_./:@%+,-]*)([[:blank:]]+#.*)?[[:blank:]]*$'
quoted='^"([^"$`\\]*)"([[:blank:]]+#.*)?[[:blank:]]*$'
lines=()
dsn_seen=0
selection=
if [[ -e $file ]]; then
  [[ -f $file && $(stat -c '%u:%a:%h' "$file") == "$EUID:600:1" ]] || fail 'expected owned private regular file'
  while IFS= read -r line || [[ -n $line ]]; do
    if [[ ! $line =~ ^[[:blank:]]*(#|$) ]]; then
      [[ $line =~ $assignment ]] || fail 'unsupported line'
      key=${BASH_REMATCH[2]}
      raw=${BASH_REMATCH[3]}
      [[ $raw =~ $literal || $raw =~ $quoted || $raw =~ $simple ]] || fail 'unsupported value'
      value=${BASH_REMATCH[1]}
      case $key in
        COMPOSE_FILE)
          [[ -z $selection && -n $value ]] || fail 'duplicate or empty Compose selection'
          selection=$value ;;
        MIGRATE_MYSQL_DSN)
          [[ $dsn_seen == 0 ]] || fail 'duplicate migration DSN'
          dsn_seen=1
          continue ;;
      esac
    fi
    lines+=("$line")
  done < "$file"
  [[ ${selection:-$shared} == "$2" ]] || fail 'existing file does not match the selected profile'
elif [[ $2 == "$dedicated" ]]; then
  lines+=("COMPOSE_FILE=$dedicated")
fi
[[ $1 == write ]] || exit 0

IFS= read -r pw && [[ $pw =~ ^[A-Za-z0-9]{24}$ ]] || fail 'invalid password input'
tmp=$(mktemp "$file.tmp.XXXXXXXX")
trap 'rm -f -- "$tmp"' EXIT
{
  for line in "${lines[@]}"; do printf '%s\n' "$line"; done
  printf "MIGRATE_MYSQL_DSN='kg_migrate:%s@tcp(mysql:3306)/kindergarten?charset=utf8mb4&parseTime=True&loc=Asia%%2FShanghai'\n" "$pw"
} > "$tmp"
unset pw
if [[ -f $file ]]; then
  backup=$(mktemp "$file.bak.XXXXXXXX")
  cat "$file" > "$backup"
  cmp -s "$file" "$backup" || fail 'backup verification failed'
fi
mv -T -- "$tmp" "$file"
trap - EXIT
