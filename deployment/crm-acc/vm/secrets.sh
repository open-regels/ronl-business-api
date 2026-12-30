#!/bin/sh
# secrets.sh: the first step for ACC's CRM on vm-cprmv-acc (#615). Generates the
# three secrets that live on the VM only and writes /opt/crm-acc/.env, mode 0600
# (see ../.env.example).
#
# Runs as root through `az vm run-command`, before the reconciler is installed.
# Env: CRACC_PREFIX (default empty) puts every path under it, for the tests.
#
# An existing .env means this has been done: nothing is changed, because EspoCRM
# and its database keep the passwords of their first start. Prints no secret, and
# hands none to another process as an argument. Ends with the line DONE on
# success only.
set -eu

p=${CRACC_PREFIX:-}
root=$p/opt/crm-acc
env_file=$root/.env

die() {
  echo "secrets: $1" >&2
  exit 1
}

[ -n "$p" ] || [ "$(id -u)" -eq 0 ] || die "run as root"
[ ! -e "$env_file" ] || die "$env_file exists: already done, nothing changed"

umask 022
mkdir -p "$root"
umask 077
rm -f "$root"/.env.tmp.* # left by a run that was killed: they hold secrets

tmp=$(mktemp "$root/.env.tmp.XXXXXX")
trap 'rm -f "$tmp"' EXIT
trap 'exit 1' HUP INT TERM

# Hex: nothing in it changes meaning in a .env file, a URL or JSON.
for name in CRM_DB_PASSWORD CRM_ADMIN_PASSWORD CRM_OIDC_CLIENT_SECRET; do
  value=$(openssl rand -hex 24) || die "openssl failed, nothing written"
  [ "${#value}" -eq 48 ] || die "openssl gave no usable value, nothing written"
  printf '%s=%s\n' "$name" "$value" >>"$tmp"
done
# The reconciler reads .env as the owner of the directory (see its install.sh).
chown "$(stat -c %u:%g "$root")" "$tmp"
mv -f "$tmp" "$env_file"
echo "written: $env_file"

echo DONE
