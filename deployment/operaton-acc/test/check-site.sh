#!/bin/sh
# check-site.sh: prove ../operaton-acc.caddy (#547) against the harness in
# ./docker-compose.yml, which must be up. Provisions the accounts, seeds the
# fixtures of deployment/vm/operaton/test/, then says what is open to anyone and
# what is not, with and without the public-reader file, and runs the shared
# engine's own check-allowlist.sh. One PASS/FAIL line per check; exits 1 if any
# fails. POSIX sh, curl and docker compose.
#
# Requests go to the site's real name over HTTPS (Caddy's internal CA, hence
# -k), pinned to the harness ports with --resolve.
set -u

HOST=acc.operaton.open-regels.nl
here=$(cd "$(dirname "$0")" && pwd)
deployment=$here/../..
shared=$deployment/vm/operaton/test
ADMIN=demo:harness-admin
READER=https://$HOST:8571
MISSING=https://$HOST:8572
CURL_OPTS="-k --resolve $HOST:8571:127.0.0.1 --resolve $HOST:8572:127.0.0.1"
EVAL_BODY='{"variables":{"x":{"value":12,"type":"Integer"}}}'

compose() { docker compose -p opacc -f "$here/docker-compose.yml" "$@"; }

failures=0
pass() { echo "PASS  $1"; }
fail() {
  echo "FAIL  $1"
  failures=$((failures + 1))
}
req() { # req [curl args...]
  # shellcheck disable=SC2086 # CURL_OPTS is a list of options
  curl -s $CURL_OPTS --path-as-is -m 30 "$@"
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
header() { # header URL NAME -> every value sent, one per line
  req -D - -o /dev/null "$1" | tr -d '\r' | sed -n "s/^$2: //Ip"
}

[ -f "$here/../operaton-acc.caddy" ] || {
  echo "FAIL  no site file: deployment/operaton-acc/operaton-acc.caddy"
  exit 1
}

# The rules decide what needs no login. They must be the shared engine's: the
# same text, but for the upstream and where the reader's login comes from.
rules() { # rules FILE -> the matchers and their handle blocks, no comments or indent
  sed -e 's/^[[:space:]]*//' -e '/^#/d' -e '/^$/d' "$1" |
    awk '/^@public_read /{on=1} on{print; if (/^handle @engine_rest /) last=1
      if (last) { depth += gsub(/ \{$/, "&"); if (/^\}$/) depth--; if (depth == 0) exit }}'
}
# shellcheck disable=SC2016 # literal {$...} placeholders of the shared file
want=$(rules "$deployment/vm/caddy/operaton-engine-rest.caddy" |
  sed -e 's/{\$OPERATON_UPSTREAM:[^}]*}/operaton-acc:8080/' \
    -e 's|^header_up Authorization "Basic {\$OPERATON_PUBLIC_READER_AUTH}"$|import /etc/caddy/sites.d/operaton-acc/public-reader*|')
got=$(rules "$here/../operaton-acc.caddy")
case $want in
  *'@public_evaluate'*'handle @engine_rest {'*'}') ;;
  *) fail 'could not read the rules of operaton-engine-rest.caddy' ;;
esac
if [ "$want" = "$got" ]; then pass "matchers and handle blocks are the shared engine's"; else
  fail "matchers or handle blocks differ from the shared engine's (< shared, > this site)"
  work=$(mktemp -d)
  printf '%s\n' "$want" >"$work/want"
  printf '%s\n' "$got" >"$work/got"
  diff "$work/want" "$work/got"
  rm -rf "$work"
fi

for base in "$READER" "$MISSING"; do
  deadline=$(($(date +%s) + 180))
  until [ "$(code -m 5 "$base/engine-rest/version")" = 401 ]; do
    [ "$(date +%s)" -ge "$deadline" ] && {
      echo "FAIL  $base did not answer within 180 seconds" >&2
      exit 1
    }
    sleep 2
  done
done

echo '--- accounts and fixtures'
compose run --rm accounts || { fail 'provisioning the accounts'; exit 1; }
sh "$shared/check-engine.sh" http://127.0.0.1:8570/engine-rest demo harness-admin ||
  fail 'check-engine.sh (above)'

evaluate() { # evaluate LABEL EXPECTED BASE [curl args...]
  _label=$1 _want=$2 _base=$3
  shift 3
  check "$_label" "$_want" "$@" -H 'Content-Type: application/json' -d "$EVAL_BODY" \
    "$_base/engine-rest/decision-definition/key/op415_public/evaluate"
}

echo '--- with the reader file: the rules are open'
check 'no login: deployment/count' 200 "$READER/engine-rest/deployment/count"
evaluate 'no login: evaluate op415_public' 200 "$READER"

echo '--- without the reader file: the rules are closed'
check 'no login: deployment/count' 401 "$MISSING/engine-rest/deployment/count"
evaluate 'no login: evaluate op415_public' 401 "$MISSING"
check 'own login: deployment/count' 200 -u "$ADMIN" "$MISSING/engine-rest/deployment/count"
evaluate 'own login: evaluate op415_public' 200 "$MISSING" -u "$ADMIN"
if compose logs caddy-missing 2>&1 | grep -q 'No files matching import glob pattern.*public-reader'; then
  pass 'Caddy started and warned about the missing reader file'
else fail 'no warning about the missing reader file in the caddy-missing log'; fi

no_statistics() { # no_statistics LABEL URL -> no login, no statistics in the answer
  _got=$(req -w '\n%{http_code}' "$2")
  case $_got in
    *'"instances"'* | *StatisticsResultDto*) fail "$1 returns statistics (${_got##*[!0-9]})" ;;
    *) pass "$1: no statistics (${_got##*[!0-9]})" ;;
  esac
}

# The matchers see the path decoded and cleaned; the engine gets the original,
# drops a path parameter (`;` and what follows it in that segment, an encoded
# slash included) and does not remove `.`, `..` or empty segments as Caddy does.
# So each can make a request look public here and be something else to the engine:
# all are refused, on the path before cleaning.
for state in "reader $READER" "missing $MISSING"; do
  name=${state%% *} base=${state#* } er=${state#* }/engine-rest
  echo "--- $name: no \`;\`, \`//\`, \`.\` or \`..\` under /engine-rest"
  for p in 'process-definition/statistics;x' 'process-definition/statistics%3Bx' \
    'process-definition/statistics;x?incidents=true' 'process-definition/statistics;%0A' \
    'process-definition/statistics%0A;x' 'process-definition;x/statistics' \
    'process-definition/statistics;%2F..' 'version;%2F..%2Fdeployment' 'user;%2F..%2Fdeployment' \
    'task/count;%2F..%2F..%2Fdeployment' 'process-definition/statistics;x=%2F..' \
    'process-definition/statistics;%2f%2e%2e' \
    'process-instance/../deployment/count' 'process-instance/%2e%2e/deployment/count' \
    'process-instance/.%2E/deployment/count' 'process-instance%2F..%2Fdeployment%2Fcount' \
    'deployment/count/..' \
    'process-definition/./form-variables' 'process-definition/%2e/form-variables'; do
    check "$name no login: $p" 400 "$er/$p"
  done
  check "$name no login: empty segment after engine-rest" 400 "$base/engine-rest//deployment/count"
  check "$name no login: empty segment before engine-rest" 400 "$base//engine-rest/deployment/count"
  # Dots inside a name are no segment of their own: passed on to the engine.
  got=$(code "$er/deployment/a..b")
  case $got in
    401 | 404) pass "$name no login: deployment/a..b is not refused ($got)" ;;
    *) fail "$name no login: deployment/a..b (expected 401 or 404, got $got)" ;;
  esac
  # The engine answers 400 to these itself, with publicReader's login on them:
  # Caddy's refusal is the one with no body.
  for p in 'process-definition/./form-variables' 'process-definition/%2e/form-variables'; do
    got=$(req "$er/$p")
    if [ -z "$got" ]; then pass "$name no login: $p never reaches the engine"; else
      fail "$name no login: $p is answered by the engine"
    fi
  done
  check "$name no login: ; after engine-rest" 400 "${er};x/process-definition/statistics"
  check "$name no login: evaluate with ;" 400 -H 'Content-Type: application/json' -d "$EVAL_BODY" \
    "$er/decision-definition/key/op415_public;x/evaluate"
  check "$name no login: task/create dressed as an evaluate" 400 -H 'Content-Type: application/json' -d '{}' \
    "$er/task/create;%2F..%2F..%2Fdecision-definition%2Fkey%2Fx%2Fevaluate"

  # The original path starts outside /engine-rest and cleans to inside it.
  check "$name no login: outside to inside, ;" 400 "$base/x;%2F..%2Fengine-rest%2Fdeployment"
  check "$name no login: outside to inside, .." 400 "$base/x/..%2Fengine-rest%2Fdeployment"
  # The reverse: it cleans to outside, so no rule here matches and no login is
  # added; the engine asks for one.
  check "$name no login: inside to outside, ;" 401 "$er/version;%2F..%2F..%2Fx"
  check "$name no login: inside to outside, ; on a public path" 401 "$er/deployment/count;%2F..%2F..%2F..%2Fx"
done

# Other spellings of a statistics path. The control shows what a leak looks like.
echo '--- with the reader file: statistics need a login, however spelled'
case $(req -u "$ADMIN" "$READER/engine-rest/process-definition/statistics") in
  *'"instances"'*) pass 'control: the admin login gets statistics' ;;
  *) fail 'control: no statistics for the admin login, so the probes below prove nothing' ;;
esac
for p in statistics statistics/ /statistics %73tatistics statistics%253Bx 'statistics%0A;x' 'statistics/xml/.;/..'; do
  no_statistics "process-definition/$p" "$READER/engine-rest/process-definition/$p"
done

for state in "reader $READER" "missing $MISSING"; do
  name=${state%% *} base=${state#* }
  echo "--- $name: everything else needs a login"
  for p in version task/count process-instance/count; do
    check "$name no login: $p" 401 "$base/engine-rest/$p"
  done
  check "$name admin login: version" 200 -u "$ADMIN" "$base/engine-rest/version"
  check "$name demo:demo: version" 401 -u demo:demo "$base/engine-rest/version"

  # A caller's Authorization header, whatever it holds, is never replaced by
  # publicReader's. Only where the reader file is: without it these paths answer
  # 401 anyway.
  if [ "$name" = reader ]; then
    check "$name wrong login on a public path" 401 -u nobody:wrong "$base/engine-rest/deployment/count"
    check "$name empty Authorization on a public path" 401 -H 'Authorization;' "$base/engine-rest/deployment/count"
    check "$name Bearer token on a public path" 401 -H 'Authorization: Bearer x' "$base/engine-rest/deployment/count"
  fi
  # No other header of the caller's opens anything.
  check "$name forged forwarding headers" 401 -H 'X-Forwarded-For: 127.0.0.1' \
    -H 'X-Real-IP: 127.0.0.1' -H 'X-Forwarded-Host: localhost' -H 'X-Forwarded-User: demo' "$base/engine-rest/version"
  check "$name web app's own API without a session" 401 \
    "$base/operaton/api/engine/engine/default/process-instance/count"

  # The web apps keep their `;`: a session id may travel in the path.
  for p in '/operaton/;jsessionid=x' '/operaton/app/cockpit/default/;jsessionid=x'; do
    got=$(code "$base$p")
    if [ "$got" != 400 ]; then pass "$name $p is not refused ($got)"; else
      fail "$name $p is refused"
    fi
  done

  echo "--- $name: static files and headers"
  for f in "/.well-known/security.txt $deployment/vm/caddy/static/operaton/acc/.well-known/security.txt" \
    "/gpg.asc $deployment/vm/caddy/static/gpg.asc" \
    "/deploy-status.json $here/fixtures/status/deploy-status.json"; do
    p=${f%% *} file=${f#* }
    check "$name $p" 200 "$base$p"
    if [ "$(req "$base$p")" = "$(cat "$file")" ]; then pass "$name $p is the static file"; else
      fail "$name $p is not the static file"
    fi
  done
  cc=$(header "$base/deploy-status.json" Cache-Control)
  if [ "$cc" = no-store ]; then pass "$name deploy-status.json Cache-Control no-store"; else
    fail "$name deploy-status.json Cache-Control is '$cc', not no-store"
  fi

  # The web apps: the headers of the shared engine's site, each sent once. The
  # engine sends some itself, and a header sent twice is read unpredictably.
  for page in /operaton/ /operaton/app/cockpit/default/; do
    check "$name $page" 200 -L "$base$page"
    while IFS='|' read -r h v; do
      got=$(header "$base$page" "$h")
      if [ "$got" = "$v" ]; then pass "$name $page $h once"; else
        fail "$name $page $h is '$(printf '%s' "$got" | tr '\n' '+')', not '$v'"
      fi
    done <<'HEADERS'
Strict-Transport-Security|max-age=31536000; includeSubDomains; preload
X-Content-Type-Options|nosniff
X-Frame-Options|DENY
X-XSS-Protection|1; mode=block
Referrer-Policy|same-origin
Permissions-Policy|geolocation=(), microphone=(), camera=(), payment=(), usb=(), magnetometer=(), gyroscope=(), accelerometer=()
Cross-Origin-Embedder-Policy|require-corp
Cross-Origin-Opener-Policy|same-origin
Cross-Origin-Resource-Policy|same-origin
HEADERS
  done
done

echo "--- the shared engine's allowlist checks, on this site"
CURL_OPTS=$CURL_OPTS sh "$shared/check-allowlist.sh" "$READER" demo harness-admin ||
  fail 'check-allowlist.sh (above)'

# The engine does not lock an account after wrong passwords (#425): the names are
# public, so a lock would let anyone keep the backends or the public paths out.
# Last, because an engine that does lock stays locked for the checks above.
jar=$(mktemp)
trap 'rm -f "$jar"' EXIT
form_login() { # form_login USER PASSWORD -> status of the web apps' login form
  : >"$jar"
  req -c "$jar" -o /dev/null "$READER/operaton/app/welcome/default/"
  _token=$(awk '$6 == "XSRF-TOKEN" { print $7 }' "$jar")
  code -b "$jar" -c "$jar" -H "X-XSRF-TOKEN: $_token" \
    --data-urlencode "username=$1" --data-urlencode "password=$2" \
    "$READER/operaton/api/admin/auth/user/default/login/welcome"
}
twelve() { # twelve COMMAND... -> the distinct answers of 12 runs
  for _ in 1 2 3 4 5 6 7 8 9 10 11 12; do
    "$@"
    echo
  done | sort -u | tr '\n' ' '
}
expect() { # expect LABEL WANT GOT
  if [ "$2" = "$3" ]; then pass "$1 ($3)"; else fail "$1 (expected $2, got $3)"; fi
}

for account in "demo harness-admin" "rbaBackendAcc rbaBackendAcc" "publicReader publicReader"; do
  user=${account%% *} password=${account#* }
  echo "--- with the reader file: $user is not locked by wrong passwords"
  # The control: the form tells a right password from a wrong one.
  expect "$user login form, right password" 200 "$(form_login "$user" "$password")"
  expect "$user login form, wrong password" 401 "$(form_login "$user" wrong)"

  if [ "$user" = publicReader ]; then path=deployment/count; else path=version; fi
  right() { # what must still work
    if [ "$user" = publicReader ]; then code "$READER/engine-rest/$path"
    else code -u "$user:$password" "$READER/engine-rest/$path"; fi
  }
  expect "$user 12 wrong passwords on engine-rest" '401 ' "$(twelve code -u "$user:wrong" "$READER/engine-rest/$path")"
  expect "$user engine-rest right after them" 200 "$(right)"
  expect "$user 12 wrong passwords on the login form" '401 ' "$(twelve form_login "$user" wrong)"
  expect "$user login form right after them" 200 "$(form_login "$user" "$password")"
  expect "$user engine-rest right after those" 200 "$(right)"
done

[ "$failures" -eq 0 ] && echo 'check-site: all checks passed' || echo "check-site: $failures check(s) failed"
[ "$failures" -eq 0 ]
