#!/bin/sh
# site.sh CHECKOUT: put the site of ACC's CRM (crm-acc.caddy, #615) into CPRMV's
# Caddy on vm-cprmv-acc, from that checkout of this repository. Run after the
# first deploy, keycloak.sh and once the A record acc.crm points at the VM. Safe
# to run again.
#
# Runs as root through `az vm run-command`.
# Env: CRACC_PREFIX (default empty) puts every path under it, for the tests.
#
# First the CRM on 127.0.0.1:8083 has to refuse a request without a login and
# use IOU's sign-in page: nothing else is published.
#
# The same Caddy serves CPRMV, ACC Keycloak and ACC Operaton, so a bad configuration is never
# loaded and a bad file never stays behind (Caddy's next start would fail). The
# new site file is validated in a copy of the configuration inside the container
# before it gets to its live path, where the live configuration is validated
# again before the reload. When validate or reload fails there, the previous
# site file comes back, unless that one did not validate either. A run that is
# killed or a VM that restarts therefore leaves a validated file. A live
# configuration that is invalid already is only touched when the copy with the
# new file validates: then our own old file was the cause. Only Caddy's own exit
# status counts for that; a time-out or an error of Docker stops the run. Then the
# site is asked through 127.0.0.1.
#
# Ends with the line DONE on success only.
set -eu

p=${CRACC_PREFIX:-}
caddy_dir=$p/etc/caddy/sites.d
site=$caddy_dir/crm-acc.caddy
dir=$caddy_dir/crm-acc
host=acc.crm.open-regels.nl
container=cprmv-acc-caddy-1
nl='
'

die() {
  echo "site: $1" >&2
  exit 1
}

# failed STATUS OUTPUT: what docker exec said.
failed() {
  printf '%s\n' "$2" >&2
  [ "$1" -ne 124 ] || echo "site: docker exec timed out" >&2
}

# caddy_do validate|reload: silent on success, its output on failure.
caddy_do() {
  caddy_status=0
  caddy_output=$(timeout 60 docker exec "$container" caddy "$1" \
    --config /etc/caddy/Caddyfile --adapter caddyfile 2>&1) || caddy_status=$?
  [ "$caddy_status" -ne 0 ] || return 0
  failed "$caddy_status" "$caddy_output"
  return 1
}

# Runs in the container: validates the live configuration and prints Caddy's exit
# status as the last line. Without that line Caddy did not run to its end, whatever
# docker exec exits with or says.
marker=cracc-caddy-exit
verdict="caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile 2>&1
printf '\\n$marker %s\\n' \"\$?\""

# first_validate: 0 valid, 1 refused by Caddy, 2 no verdict; its output
# unless valid.
first_validate() {
  verdict_status=0
  verdict_output=$(timeout 60 docker exec "$container" sh -c "$verdict" 2>&1) ||
    verdict_status=$?
  case ${verdict_output##*"$nl"} in
    "$marker 0") return 0 ;;
    "$marker 1")
      failed 1 "${verdict_output%"$nl$marker 1"}"
      return 1
      ;;
  esac
  failed "$verdict_status" "$verdict_output"
  return 2
}

# Runs in the container: validates a copy of /etc/caddy, imports pointed at the
# copy, with the site file from stdin in place of ours. The copy is removed
# however this ends.
# shellcheck disable=SC2016 # expanded in the container
scratch='set -eu
rm -rf /tmp/cracc-scratch.*
s=$(mktemp -d /tmp/cracc-scratch.XXXXXX)
trap "rm -rf \"$s\"" EXIT
trap "exit 1" HUP INT TERM
cp -R /etc/caddy/. "$s"/
cat >"$s/sites.d/crm-acc.caddy"
find "$s" -type f \( -name Caddyfile -o -name "*.caddy" \) -exec sed -i \
  "s#^\([[:space:]]*import[[:space:]][[:space:]]*\)/etc/caddy/#\1$s/#" {} +
timeout 50 caddy validate --config "$s/Caddyfile" --adapter caddyfile'

scratch_validate() { # scratch_validate SITE_FILE
  scratch_status=0
  scratch_output=$(timeout 60 docker exec -i "$container" sh -c "$scratch" <"$1" 2>&1) ||
    scratch_status=$?
  [ "$scratch_status" -ne 0 ] || return 0
  failed "$scratch_status" "$scratch_output"
  return 1
}

[ -n "$p" ] || [ "$(id -u)" -eq 0 ] || die "run as root"
if [ $# -ne 1 ] || [ -z "$1" ]; then die "usage: site.sh CHECKOUT"; fi
new_site=$1/deployment/crm-acc/crm-acc.caddy
security_txt=$1/deployment/vm/caddy/static/crm/acc/.well-known/security.txt
gpg=$1/deployment/vm/caddy/static/gpg.asc
for f in "$new_site" "$security_txt" "$gpg"; do
  [ -f "$f" ] || die "no $f"
done
[ ! -d "$site" ] || die "$site is a directory. Nothing was changed"

# What is about to be published has to be the CRM, with IOU's sign-in in use.
crm=http://127.0.0.1:8083/api/v1
got=$(curl -s -o /dev/null -w '%{http_code}' -m 10 "$crm/Account" || true)
[ "$got" = 401 ] ||
  die "a request without a login answered $got on $crm/Account, expected 401 (000: the CRM does not run). Nothing was changed"
case $(curl -s -m 10 "$crm/Settings" || true) in
  *'"loginView":"iou:views'*) ;;
  *) die "$crm/Settings does not name IOU's sign-in page. Nothing was changed" ;;
esac

# Whether the configuration loads as it is. If not, the copy below decides
# whether our own site file is why.
valid_before=yes
verdict_code=0
first_validate || verdict_code=$?
case $verdict_code in
  0) ;;
  1) valid_before= ;;
  *) die "Caddy gave no verdict on its configuration (docker exec, status $verdict_status, above). Nothing was changed" ;;
esac
if ! scratch_validate "$new_site"; then
  [ -n "$valid_before" ] ||
    die "Caddy's configuration does not validate, also not with the new site file (above). Nothing was changed"
  die "the new site file does not validate (above). Nothing was changed"
fi
[ -n "$valid_before" ] || echo "site: $site as it is now is invalid (above); replacing it"

previous=
tmp=
placed=

# put SOURCE DESTINATION: 0644, moved into place from a temporary file beside it
# whose name Caddy's `*.caddy` import does not match.
put() {
  tmp=$(mktemp "$(dirname "$2")/.tmp.XXXXXX")
  cp "$1" "$tmp"
  chmod 0644 "$tmp"
  mv -f "$tmp" "$2"
  tmp=
}

restore() {
  if [ -n "$previous" ]; then
    put "$previous" "$site"
    echo "site: the previous $site is back" >&2
  else
    rm -f "$site"
    echo "site: $site is removed again" >&2
  fi
  placed= # only now: a restore that failed is tried again on exit
}

# Also when the run is stopped between placing the file and the reload.
cleanup() {
  if [ -n "$placed" ]; then restore; fi
  if [ -n "$tmp" ]; then rm -f "$tmp"; fi
  if [ -n "$previous" ]; then rm -f "$previous"; fi
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM

(umask 022 && mkdir -p "$dir/static/.well-known")
put "$security_txt" "$dir/static/.well-known/security.txt"
put "$gpg" "$dir/static/gpg.asc"

# An invalid file is not worth keeping: on failure it is removed, not restored.
if [ -f "$site" ] && [ -n "$valid_before" ]; then
  previous=$(mktemp)
  cp "$site" "$previous"
fi
placed=yes
put "$new_site" "$site"

caddy_do validate || die "the new site file does not validate (above); not reloaded"

if ! caddy_do reload; then
  restore
  if caddy_do validate; then
    caddy_do reload || die "the reload failed, and so did reloading the restored configuration (above)"
    die "the reload failed (above); the restored configuration is loaded"
  fi
  die "the reload failed, and the restored configuration does not validate (above): not reloaded"
fi
placed=
echo "loaded: $site"

code() {
  curl -s -o /dev/null -w '%{http_code}' -m 5 --resolve "$host:443:127.0.0.1" \
    "https://$host/$1" || true
}
again="The site is loaded and stays; running site.sh again is safe"

# The first request may have to wait for the certificate.
deadline=$(($(date +%s) + 60))
while :; do
  got=$(code api/v1/Account)
  [ "$got" != 401 ] || break
  [ "$(date +%s)" -lt "$deadline" ] ||
    die "the site is loaded, but /api/v1/Account answered $got without a login, expected 401 (000: no connection or no certificate yet). $again"
  sleep 3
done
got=$(code .well-known/security.txt)
[ "$got" = 200 ] ||
  die "the site is loaded, but security.txt answered $got, expected 200. $again"
echo "checked: records need a login (401), security.txt is public (200)"

echo DONE
