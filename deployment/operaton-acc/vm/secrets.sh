#!/bin/sh
# secrets.sh: the first step for ACC's Operaton engine on vm-cprmv-acc (#547).
# Writes the secrets that live on the VM only:
#
#   /etc/caddy/sites.d/operaton-acc/public-reader  publicReader's login, read by
#                                                  operaton-acc.caddy
#   /opt/operaton-acc/.env                         the engine's two passwords
#                                                  (see ../.env.example)
#
# Runs as root through `az vm run-command`, before the reconciler is installed.
# Env: OPERATON_ADMIN_PASSWORD, OPERATON_DB_PASSWORD, PUBLIC_READER_PASSWORD
# (each at least 24 characters);
# OPACC_PREFIX (default empty) puts every path under it, for the tests.
#
# An existing .env means this has been done: nothing is changed, because the
# engine and its database keep the passwords of their first start. .env is
# written last, so a run that stopped half-way can simply be repeated. A new
# .env gets the owner of /opt/operaton-acc.
#
# Prints no secret, and hands none to another process as an argument. Ends with
# the line DONE on success only.
set -eu
LC_ALL=C
export LC_ALL

p=${OPACC_PREFIX:-}
root=$p/opt/operaton-acc
reader_dir=$p/etc/caddy/sites.d/operaton-acc
env_file=$root/.env
reader=$reader_dir/public-reader

die() {
  echo "secrets: $1" >&2
  exit 1
}

[ -n "$p" ] || [ "$(id -u)" -eq 0 ] || die "run as root"

# A password ends up in a compose .env file and in JSON, where `$`, quotes and
# backslashes change its meaning.
for name in OPERATON_ADMIN_PASSWORD OPERATON_DB_PASSWORD PUBLIC_READER_PASSWORD; do
  eval "value=\${$name:-}"
  [ -n "$value" ] || die "$name is missing or empty"
  [ "${#value}" -ge 24 ] || die "$name is shorter than 24 characters"
  case $value in
    *[!A-Za-z0-9+/=_-]*) die "$name holds a character outside A-Z a-z 0-9 + / = _ -" ;;
  esac
done

# Left by a run that was killed: they hold secrets.
rm -f "$reader_dir"/.reader.tmp.* "$root"/.env.tmp.*

[ ! -e "$env_file" ] || die "$env_file exists: already done, nothing changed"
[ ! -d "$reader" ] || die "$reader is a directory (Caddy will not load): remove it first"

# New directories are readable for Caddy's container; existing ones keep their mode.
umask 022
mkdir -p "$root" "$reader_dir"
umask 077

tmp=
trap 'if [ -n "$tmp" ]; then rm -f "$tmp"; fi' EXIT
trap 'exit 1' HUP INT TERM

# The temporary name must not match Caddy's `public-reader*` import.
token=$(printf 'publicReader:%s' "$PUBLIC_READER_PASSWORD" | base64 | tr -d '\n')
tmp=$(mktemp "$reader_dir/.reader.tmp.XXXXXX")
printf 'header_up Authorization "Basic %s"\n' "$token" >"$tmp"
mv -f "$tmp" "$reader"
echo "written: $reader"

tmp=$(mktemp "$root/.env.tmp.XXXXXX")
printf 'OPERATON_ADMIN_PASSWORD=%s\nOPERATON_DB_PASSWORD=%s\n' \
  "$OPERATON_ADMIN_PASSWORD" "$OPERATON_DB_PASSWORD" >"$tmp"
# The reconciler reads .env as the owner of the directory (see its install.sh).
chown "$(stat -c %u:%g "$root")" "$tmp"
mv -f "$tmp" "$env_file"
tmp=
echo "written: $env_file"

echo DONE
