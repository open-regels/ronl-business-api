#!/bin/sh
# check-site.sh: prove ../keycloak-acc.caddy (#578, the admin gate of #551)
# against the harness in ./docker-compose.yml, which must be up. One PASS/FAIL
# line per check; exits 1 if any fails. POSIX sh and curl only.
#
# Requests go to the site's real name over HTTPS (Caddy's internal CA, hence
# -k), pinned to the harness ports with --resolve.
set -u

HOST=acc.keycloak.open-regels.nl
OIDC=.well-known/openid-configuration
FIXTURES=$(dirname "$0")/fixtures
IN=https://$HOST:8561
OUT=https://$HOST:8562
MISSING=https://$HOST:8563
EMPTY=https://$HOST:8564

failures=0
pass() { echo "PASS  $1"; }
fail() {
  echo "FAIL  $1"
  failures=$((failures + 1))
}
req() { # req [curl args...]
  curl -sk --path-as-is -m 20 \
    --resolve "$HOST:8561:127.0.0.1" --resolve "$HOST:8562:127.0.0.1" \
    --resolve "$HOST:8563:127.0.0.1" --resolve "$HOST:8564:127.0.0.1" "$@"
}
code() { req -o /dev/null -w '%{http_code}' "$@"; }
check() { # check LABEL EXPECTED [curl args...]
  _label=$1 _want=$2
  shift 2
  _got=$(code "$@")
  if [ "$_got" = "$_want" ]; then pass "$_label ($_got)"; else
    fail "$_label (expected $_want, got $_got)"
  fi
}
header() { # header URL NAME -> the header's value, or empty
  req -D - -o /dev/null "$1" | tr -d '\r' | sed -n "s/^$2: //Ip" | head -n 1
}

for base in "$IN" "$OUT" "$MISSING" "$EMPTY"; do
  i=0
  until [ "$(code "$base/realms/ronl/$OIDC")" = 200 ]; do
    i=$((i + 1))
    [ "$i" -ge 60 ] && {
      echo "$base did not answer within 120 seconds" >&2
      exit 1
    }
    sleep 2
  done
done

token_from() { # token_from BASE_PATH -> admin access token, or empty
  req -d client_id=admin-cli -d grant_type=password -d username=admin -d password=admin \
    "$1/protocol/openid-connect/token" | sed -n 's/.*"access_token":"\([^"]*\)".*/\1/p'
}

echo '--- on the list: administration works'
check 'admin console' 200 "$IN/admin/master/console/"
check 'master realm' 200 "$IN/realms/master/$OIDC"
TOKEN=$(token_from "$IN/realms/master")
if [ -n "$TOKEN" ]; then pass 'admin token through the gate'; else fail 'no admin token through the gate'; fi
check 'admin API with a token' 200 -H "Authorization: Bearer $TOKEN" "$IN/admin/realms/ronl"

for gate in "not-listed $OUT" "no-list-file $MISSING" "empty-list $EMPTY"; do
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
done

for gate in "listed $IN" "not-listed $OUT" "no-list-file $MISSING" "empty-list $EMPTY"; do
  name=${gate%% *} base=${gate#* }
  echo "--- $name: sign-in to ronl, static files and headers"
  check "$name ronl discovery" 200 "$base/realms/ronl/$OIDC"
  check "$name ronl keys" 200 "$base/realms/ronl/protocol/openid-connect/certs"
  check "$name third-party-cookie check" 200 "$base/realms/ronl/protocol/openid-connect/3p-cookies/step1.html"
  check "$name login form" 200 "$base/realms/ronl/protocol/openid-connect/auth?client_id=account&response_type=code&scope=openid&redirect_uri=$base/realms/ronl/account/"
  check "$name ; in a query string" 200 "$base/realms/ronl/$OIDC?a=b;c"

  body=$(req "$base/.well-known/security.txt")
  if [ "$body" = "$(cat "$FIXTURES/static/.well-known/security.txt")" ]; then
    pass "$name security.txt is the static file"
  else fail "$name security.txt is not the static file: $(printf '%s' "$body" | head -c 120)"; fi
  check "$name gpg.asc" 200 "$base/gpg.asc"

  # The reconciler's status (#578), a static file it writes; never Keycloak's.
  body=$(req "$base/deploy-status.json")
  if [ "$body" = "$(cat "$FIXTURES/status/deploy-status.json")" ]; then
    pass "$name deploy-status.json is the status file"
  else fail "$name deploy-status.json is not the status file: $(printf '%s' "$body" | head -c 120)"; fi
  cc=$(header "$base/deploy-status.json" Cache-Control)
  if [ "$cc" = no-store ]; then pass "$name deploy-status.json Cache-Control no-store"; else
    fail "$name deploy-status.json Cache-Control is '$cc', not no-store"
  fi
  ct=$(header "$base/deploy-status.json" Content-Type)
  case $ct in application/json*) pass "$name deploy-status.json is JSON" ;;
  *) fail "$name deploy-status.json Content-Type is '$ct'" ;; esac

  xfo=$(header "$base/realms/ronl/$OIDC" X-Frame-Options)
  if [ "$xfo" = SAMEORIGIN ]; then pass "$name X-Frame-Options SAMEORIGIN"; else
    fail "$name X-Frame-Options is '$xfo', not SAMEORIGIN"
  fi
  xfo=$(header "$base/realms/ronl/protocol/openid-connect/3p-cookies/step1.html" X-Frame-Options)
  if [ -z "$xfo" ]; then pass "$name no X-Frame-Options on the third-party-cookie check"; else
    fail "$name X-Frame-Options '$xfo' on the third-party-cookie check (linked-data-explorer #163)"
  fi
  hsts=$(header "$base/realms/ronl/$OIDC" Strict-Transport-Security)
  case $hsts in
    *max-age=31536000*preload*) pass "$name Strict-Transport-Security" ;;
    *) fail "$name Strict-Transport-Security is '$hsts'" ;;
  esac

  # Caddy alone sets the security headers. Keycloak sends its own too, and a
  # header sent twice is read differently per header: the first HSTS counts,
  # the last Referrer-Policy. Seen live on 22 December 2026 (#578).
  for page in "/realms/ronl/$OIDC" \
    "/realms/ronl/protocol/openid-connect/auth?client_id=account&response_type=code&scope=openid&redirect_uri=$base/realms/ronl/account/"; do
    for h in Strict-Transport-Security X-Content-Type-Options X-Frame-Options X-XSS-Protection Referrer-Policy; do
      n=$(req -D - -o /dev/null "$base$page" | tr -d '\r' | grep -c -i "^$h:")
      if [ "$n" = 1 ]; then pass "$name $h once on ${page%%\?*}"; else
        fail "$name $h sent $n times on ${page%%\?*}"
      fi
    done
  done
  rp=$(header "$base/realms/ronl/$OIDC" Referrer-Policy)
  if [ "$rp" = no-referrer ]; then pass "$name Referrer-Policy no-referrer"; else
    fail "$name Referrer-Policy is '$rp', not no-referrer (the value browsers applied before #578)"
  fi
done

# Control: without the ; rule this is the way round the allowlist. Keycloak
# itself must still accept such a path, or the 400 checks above prove nothing.
echo '--- control: Keycloak itself accepts ; paths'
direct=$(docker compose -p kcacc -f "$(dirname "$0")/docker-compose.yml" exec -T caddy-outside \
  wget -q -O - "http://keycloak-acc:8080/realms/master;x/$OIDC" 2>/dev/null)
case $direct in
  *'"issuer"'*) pass '/realms/master;x/ reaches the master realm without the gate' ;;
  *) fail 'Keycloak no longer accepts /realms/master;x/: review the ; rule' ;;
esac

[ "$failures" -eq 0 ] && echo 'All checks passed' || echo "$failures check(s) failed"
[ "$failures" -eq 0 ]
