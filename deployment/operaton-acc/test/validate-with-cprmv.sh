#!/bin/sh
# validate-with-cprmv.sh CPRMV_DIR: validate ../operaton-acc.caddy as CPRMV's
# Caddy on vm-cprmv-acc loads it (#547): with CPRMV's Caddyfile and, next to it,
# ACC Keycloak's site file, which is on the same Caddy. CPRMV_DIR is a checkout
# of open-regels/cprmv, its acc branch in CI. Uses CPRMV's Caddyfile and the
# Caddy image its compose pins, never a copy, so a change on CPRMV's side shows
# here.
#
# Runs of `caddy validate`, as the runbook does before every reload:
#   no public-reader file               must pass (the public paths fail closed)
#   a valid public-reader file          must pass
#   an empty public-reader file         must pass (as if missing)
#   an invalid public-reader file       must FAIL: it would stop every site on
#                                       the VM's Caddy at its next start
# Prints the Caddy image as `caddy_image=<ref>`, for CI to reuse. Exits 1 on any
# unexpected result. POSIX sh and docker.
set -u

cprmv=${1:?usage: validate-with-cprmv.sh CPRMV_DIR}
here=$(cd "$(dirname "$0")" && pwd)
site=$here/../operaton-acc.caddy
keycloak=$here/../../keycloak-acc/keycloak-acc.caddy
caddyfile=$cprmv/deployment/vm/acc/Caddyfile
compose=$cprmv/deployment/vm/acc/compose.yml

for f in "$caddyfile" "$compose" "$site" "$keycloak"; do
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
work=$(mktemp -d "${RUNNER_TEMP:-$HOME/.cache}/opacc-validate.XXXXXX")
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/sites.d/operaton-acc"
cp "$site" "$work/sites.d/operaton-acc.caddy"
cp "$keycloak" "$work/sites.d/keycloak-acc.caddy"

failures=0
caddy() { # caddy COMMAND -> runs it on CPRMV's Caddyfile and both site files
  docker run --rm \
    -v "$caddyfile:/etc/caddy/Caddyfile:ro" -v "$work/sites.d:/etc/caddy/sites.d:ro" \
    "$image" caddy "$1" --config /etc/caddy/Caddyfile --adapter caddyfile
}
validate() { # validate LABEL WANT(pass|fail) [READER FILE LINE]
  _label=$1 _want=$2
  : >"$work/sites.d/operaton-acc/public-reader"
  if [ $# -ge 3 ]; then printf '%s\n' "$3" >"$work/sites.d/operaton-acc/public-reader"; fi
  if caddy validate >"$work/out" 2>&1; then _got=pass; else _got=fail; fi
  # A refusal counts only if it is about the reader file's content.
  if [ "$_got" = fail ] && ! grep -q 'unrecognized subdirective' "$work/out"; then _got=error; fi
  if [ "$_got" = "$_want" ]; then echo "PASS  $_label (validate: $_got)"; else
    echo "FAIL  $_label (validate: expected $_want, got $_got)"
    tail -n 5 "$work/out"
    failures=$((failures + 1))
  fi
}

# No reader file yet. Both sites must really be in what is validated.
caddy adapt >"$work/json" 2>"$work/out"
for h in acc.operaton.open-regels.nl acc.keycloak.open-regels.nl; do
  if grep -q "\"$h\"" "$work/json"; then echo "PASS  $h is in the configuration"; else
    echo "FAIL  $h is not in the configuration"
    tail -n 5 "$work/out"
    failures=$((failures + 1))
  fi
done
if caddy validate >"$work/out" 2>&1; then echo 'PASS  no public-reader file (validate: pass)'; else
  echo 'FAIL  no public-reader file (validate: expected pass, got fail)'
  tail -n 5 "$work/out"
  failures=$((failures + 1))
fi

validate 'a valid public-reader file' pass 'header_up Authorization "Basic cHVibGljUmVhZGVyOmV4YW1wbGU="'
validate 'an empty public-reader file' pass
validate 'the login without header_up' fail 'Authorization "Basic cHVibGljUmVhZGVyOmV4YW1wbGU="'

[ "$failures" -eq 0 ] && echo 'All validations as expected' || echo "$failures validation(s) not as expected"
[ "$failures" -eq 0 ]
