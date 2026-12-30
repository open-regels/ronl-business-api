#!/bin/sh
# validate-with-cprmv.sh CPRMV_DIR: validate ../crm-acc.caddy as CPRMV's Caddy on
# vm-cprmv-acc loads it (#615): with CPRMV's Caddyfile and, next to it, the site
# files of ACC Keycloak and ACC Operaton, which are on the same Caddy. CPRMV_DIR
# is a checkout of open-regels/cprmv, its acc branch in CI. Uses CPRMV's Caddyfile
# and the Caddy image its compose pins, never a copy, so a change on CPRMV's side
# shows here.
#
# Prints the Caddy image as `caddy_image=<ref>`, for CI to reuse. Exits 1 on any
# unexpected result. POSIX sh and docker.
set -u

cprmv=${1:?usage: validate-with-cprmv.sh CPRMV_DIR}
here=$(cd "$(dirname "$0")" && pwd)
site=$here/../crm-acc.caddy
keycloak=$here/../../keycloak-acc/keycloak-acc.caddy
operaton=$here/../../operaton-acc/operaton-acc.caddy
caddyfile=$cprmv/deployment/vm/acc/Caddyfile
compose=$cprmv/deployment/vm/acc/compose.yml

for f in "$caddyfile" "$compose" "$site" "$keycloak" "$operaton"; do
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

mkdir -p "${RUNNER_TEMP:-$HOME/.cache}"
work=$(mktemp -d "${RUNNER_TEMP:-$HOME/.cache}/cracc-validate.XXXXXX")
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/sites.d"
cp "$site" "$keycloak" "$operaton" "$work/sites.d/"

failures=0
caddy() { # caddy COMMAND -> runs it on CPRMV's Caddyfile and the site files
  docker run --rm \
    -v "$caddyfile:/etc/caddy/Caddyfile:ro" -v "$work/sites.d:/etc/caddy/sites.d:ro" \
    "$image" caddy "$1" --config /etc/caddy/Caddyfile --adapter caddyfile
}
# Every site must really be in what is validated.
caddy adapt >"$work/json" 2>"$work/out"
for h in acc.crm.open-regels.nl acc.operaton.open-regels.nl acc.keycloak.open-regels.nl; do
  if grep -q "\"$h\"" "$work/json"; then echo "PASS  $h is in the configuration"; else
    echo "FAIL  $h is not in the configuration"
    tail -n 5 "$work/out"
    failures=$((failures + 1))
  fi
done
if caddy validate >"$work/out" 2>&1; then echo 'PASS  the configuration validates'; else
  echo 'FAIL  the configuration does not validate'
  tail -n 5 "$work/out"
  failures=$((failures + 1))
fi

[ "$failures" -eq 0 ]
