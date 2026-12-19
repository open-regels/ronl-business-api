#!/bin/sh
# check-keycloak-admin-gate.sh: prove ../keycloak-admin-gate.caddy (#551) against
# the harness in ./docker-compose.yml, which must be up. One PASS/FAIL line per
# check; exits 1 if any fails. POSIX sh and curl only.
set -u

IN=http://127.0.0.1:8551
OUT=http://127.0.0.1:8552
UNSET=http://127.0.0.1:8553
OIDC=.well-known/openid-configuration

failures=0
code() { curl -s --path-as-is -m 20 -o /dev/null -w '%{http_code}' "$@"; }
check() { # check LABEL EXPECTED [curl args...]
  _label=$1 _want=$2
  shift 2
  _got=$(code "$@")
  if [ "$_got" = "$_want" ]; then echo "PASS  $_label ($_got)"; else
    echo "FAIL  $_label (expected $_want, got $_got)"
    failures=$((failures + 1))
  fi
}

i=0
until [ "$(code "$IN/realms/ronl/$OIDC")" = 200 ]; do
  i=$((i + 1))
  [ "$i" -ge 45 ] && { echo "Keycloak did not answer within 90 seconds" >&2; exit 1; }
  sleep 2
done

token_from() { # token_from BASE_PATH -> admin access token, or empty
  curl -s --path-as-is -m 20 -d client_id=admin-cli -d grant_type=password \
    -d username=admin -d password=admin "$1/protocol/openid-connect/token" |
    sed -n 's/.*"access_token":"\([^"]*\)".*/\1/p'
}

echo '--- on the list: administration works'
check 'admin console' 200 "$IN/admin/master/console/"
check 'master realm' 200 "$IN/realms/master/$OIDC"
TOKEN=$(token_from "$IN/realms/master")
[ -n "$TOKEN" ] || { echo 'FAIL  no admin token through the gate'; failures=$((failures + 1)); }
check 'admin API with a token' 200 -H "Authorization: Bearer $TOKEN" "$IN/admin/realms/ronl"

for gate in "not-listed $OUT" "no-list $UNSET"; do
  name=${gate%% *} base=${gate#* }
  echo "--- $name: administration is refused"
  for p in /admin /admin/ /admin/master/console/ /admin/ronl/console/ /admin/realms/ronl/users \
    /realms/master "/realms/master/$OIDC" /realms/master/protocol/openid-connect/token \
    "//admin/realms/ronl" "/realms//master/$OIDC" "/realms/ronl/../master/$OIDC" \
    "/.well-known/../admin/realms/ronl" "/%61dmin/realms/ronl" "/realms/%6Daster/$OIDC" \
    "/realms%2Fmaster/$OIDC"; do
    check "$name $p" 403 -H "Authorization: Bearer $TOKEN" "$base$p"
  done
  for p in "/realms/master;x/$OIDC" "/realms;x/master/$OIDC" "/admin;x/realms/ronl/users" \
    "/admin%3Bx/realms/ronl/users" "/;x/admin/realms/ronl"; do
    check "$name $p" 400 -H "Authorization: Bearer $TOKEN" "$base$p"
  done
  check "$name forged X-Forwarded-For" 403 -H 'X-Forwarded-For: 192.0.2.10' "$base/admin/master/console/"

  echo "--- $name: sign-in to ronl still works"
  check "$name ronl discovery" 200 "$base/realms/ronl/$OIDC"
  check "$name ronl keys" 200 "$base/realms/ronl/protocol/openid-connect/certs"
  check "$name third-party-cookie check" 200 "$base/realms/ronl/protocol/openid-connect/3p-cookies/step1.html"
  check "$name login form" 200 "$base/realms/ronl/protocol/openid-connect/auth?client_id=account&response_type=code&scope=openid&redirect_uri=$base/realms/ronl/account/"
  check "$name ; in a query string" 200 "$base/realms/ronl/$OIDC?a=b;c"
done

# Control: without the ; rule this is the way round the allowlist. Keycloak
# itself must still accept such a path, or the 400 checks above prove nothing.
echo '--- control: Keycloak itself accepts ; paths'
direct=$(docker compose -p kc551 -f "$(dirname "$0")/docker-compose.yml" exec -T caddy-outside \
  wget -q -O - "http://keycloak:8080/realms/master;x/$OIDC" 2>/dev/null)
case $direct in
  *'"issuer"'*) echo 'PASS  /realms/master;x/ reaches the master realm without the gate' ;;
  *) echo 'FAIL  Keycloak no longer accepts /realms/master;x/: review the ; rule'; failures=$((failures + 1)) ;;
esac

[ "$failures" -eq 0 ] && echo 'All checks passed' || echo "$failures check(s) failed"
[ "$failures" -eq 0 ]
