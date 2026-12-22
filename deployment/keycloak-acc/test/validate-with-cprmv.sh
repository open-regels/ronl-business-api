#!/bin/sh
# validate-with-cprmv.sh CPRMV_DIR: validate ../keycloak-acc.caddy as CPRMV's
# Caddy on vm-cprmv-acc loads it (#578). CPRMV_DIR is a checkout of
# open-regels/cprmv, its acc branch in CI. Uses CPRMV's Caddyfile and the Caddy
# image its compose pins, never a copy, so a change on CPRMV's side shows here.
#
# Three runs of `caddy validate`, as the runbook does before every reload:
#   no allowlist file              must pass (the gate fails closed)
#   a valid allowlist              must pass
#   an allowlist with a bad entry  must FAIL: it passes `caddy adapt`, so only
#                                  validate keeps it off the VM
# Prints the Caddy image as `caddy_image=<ref>`, for CI to reuse. Exits 1 on any
# unexpected result. POSIX sh and docker.
set -u

cprmv=${1:?usage: validate-with-cprmv.sh CPRMV_DIR}
here=$(cd "$(dirname "$0")" && pwd)
site=$here/../keycloak-acc.caddy
caddyfile=$cprmv/deployment/vm/acc/Caddyfile
compose=$cprmv/deployment/vm/acc/compose.yml

for f in "$caddyfile" "$compose" "$site"; do
  [ -f "$f" ] || {
    echo "FAIL  missing $f" >&2
    exit 1
  }
done

# The image of the caddy service: the first `image:` line after `  caddy:`.
image=$(awk '/^  caddy:/ { s = 1; next } s && /^  [^ ]/ { exit } s && $1 == "image:" { print $2; exit }' "$compose" |
  tr -d "\"'\r")
case $image in
  caddy:*@sha256:????????????????????????????????????????????????????????????????) ;;
  *)
    echo "FAIL  no pinned caddy image in $compose (found '$image')" >&2
    exit 1
    ;;
esac
echo "caddy_image=$image"

grep -q '^import /etc/caddy/sites.d/\*.caddy' "$caddyfile" || {
  echo "FAIL  $caddyfile no longer imports /etc/caddy/sites.d/*.caddy" >&2
  exit 1
}

work=$(mktemp -d "${RUNNER_TEMP:-$HOME/.cache}/kcacc-validate.XXXXXX")
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/sites.d/keycloak-acc/static"
cp "$site" "$work/sites.d/keycloak-acc.caddy"

failures=0
validate() { # validate LABEL WANT(pass|fail) [ALLOWLIST LINE]
  _label=$1 _want=$2
  rm -f "$work/sites.d/keycloak-acc/admin-allow"
  [ $# -ge 3 ] && printf '%s\n' "$3" >"$work/sites.d/keycloak-acc/admin-allow"
  if docker run --rm \
    -v "$caddyfile:/etc/caddy/Caddyfile:ro" -v "$work/sites.d:/etc/caddy/sites.d:ro" \
    "$image" caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile \
    >"$work/out" 2>&1; then _got=pass; else _got=fail; fi
  if [ "$_got" = "$_want" ]; then echo "PASS  $_label (validate: $_got)"; else
    echo "FAIL  $_label (validate: expected $_want, got $_got)"
    tail -n 5 "$work/out"
    failures=$((failures + 1))
  fi
}

validate 'no allowlist file' pass
validate 'a valid allowlist' pass 'remote_ip 198.51.100.7 198.51.100.0/24'
validate 'an allowlist with a bad entry' fail 'remote_ip not-an-ip'

[ "$failures" -eq 0 ] && echo 'All validations as expected' || echo "$failures validation(s) not as expected"
[ "$failures" -eq 0 ]
