#!/bin/sh
# Starts the rba-frontend image and checks it: config.js holds the addresses it
# was given, the app answers on its routes (deep links too), assets are served,
# it is the expected build, it runs as an unprivileged user that cannot change
# the server, it stops promptly, and it refuses to start without API_URL. Run by
# .github/workflows/images.yml against the local image and again against the
# pushed one. After linked-data-explorer's script.
#
# Usage: smoke-frontend.sh <image-ref> <expected-sha>
# Env:   SMOKE_TIMEOUT  seconds to wait for the first answer (default 30)
# Needs: docker and curl on PATH. Containers rba-frontend-smoke and
#        rba-frontend-smoke-noapi are always removed.
# Exit:  0 all checks pass; 1 a check failed; 2 bad usage.
set -u
# Git Bash on Windows rewrites container paths such as /app/dist passed to docker; a no-op elsewhere.
export MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='*'

[ "$#" -eq 2 ] || {
  echo "usage: $0 <image-ref> <expected-sha>" >&2
  exit 2
}
image=$1
expected=$2
timeout=${SMOKE_TIMEOUT:-30}
case $timeout in '' | *[!0-9]*)
  echo "usage: SMOKE_TIMEOUT must be a number of seconds" >&2
  exit 2
  ;;
esac

name=rba-frontend-smoke
name2=rba-frontend-smoke-noapi
# 18080 is ttl-editor's smoke, 18081 and 18082 linked-data-explorer's, 18083
# rba-backend's.
base=http://127.0.0.1:18084
trap 'docker rm -f "$name" "$name2" >/dev/null 2>&1' EXIT
trap 'exit 1' INT TERM HUP

failed=0
fail() {
  echo "FAIL: $1" >&2
  failed=1
}
status() { curl -s -o /dev/null -w '%{http_code}' --max-time 5 "$base$1"; }

docker rm -f "$name" "$name2" >/dev/null 2>&1
docker run -d --name "$name" -p 127.0.0.1:18084:8080 \
  -e API_URL=https://api.smoke.invalid/v1 \
  -e KEYCLOAK_URL=https://keycloak.smoke.invalid \
  -e LDE_API_URL=https://lde.smoke.invalid/v1 \
  -e OPERATON_URL=https://operaton.smoke.invalid \
  "$image" >/dev/null || exit 1

deadline=$(($(date +%s) + timeout))
body=
while :; do
  if body=$(curl -sf --max-time 5 "$base/"); then
    break
  fi
  body=
  [ "$(date +%s)" -lt "$deadline" ] || break
  sleep 1
done
if [ -z "$body" ]; then
  echo "FAIL: no answer from / within ${timeout}s" >&2
  docker logs "$name" >&2
  exit 1
fi

config=$(curl -sf --max-time 5 "$base/config.js")
for pair in '"apiUrl":"https://api.smoke.invalid/v1"' \
  '"keycloakUrl":"https://keycloak.smoke.invalid"' \
  '"keycloakRealm":"ronl"' \
  '"keycloakClientId":"ronl-business-api"' \
  '"ldeApiUrl":"https://lde.smoke.invalid/v1"' \
  '"operatonUrl":"https://operaton.smoke.invalid"'; do
  printf '%s' "$config" | grep -qF "$pair" || fail "/config.js does not hold $pair"
done

# Deep links, with and without a trailing slash. A tenant path gets the root
# page, not its own (#554): the app picks the tenant from the path.
for path in / /amsterdam /amsterdam/ /toeslagen /pa/dossiers; do
  page=$(curl -s --max-time 5 -w '\n%{http_code}' "$base$path")
  code=$(printf '%s' "$page" | tail -n 1)
  [ "$code" = 200 ] || fail "$path answered $code, expected 200"
  count=$(printf '%s' "$page" | grep -c '<script src="/config.js"></script>')
  [ "$count" = 1 ] || fail "$path loads /config.js $count times, expected once"
done

asset=$(printf '%s' "$body" | sed -n 's/.*src="\(\/assets\/[^"]*\.js\)".*/\1/p' | head -n 1)
if [ -z "$asset" ]; then
  fail 'index.html names no /assets/*.js script'
else
  code=$(status "$asset")
  [ "$code" = 200 ] || fail "$asset answered $code, expected 200"
fi
code=$(status /assets/does-not-exist.js)
[ "$code" = 404 ] || fail "/assets/does-not-exist.js answered $code, expected 404"

# Azure Static Web Apps' file is not shipped.
code=$(status /staticwebapp.config.json)
[ "$code" = 404 ] || fail "/staticwebapp.config.json answered $code, expected 404"

docker exec "$name" grep -rl "$expected" /app/dist/assets >/dev/null ||
  fail "the build id $expected is not in /app/dist/assets"

user=$(docker inspect -f '{{.Config.User}}' "$name")
[ "$user" = node ] || fail "the image runs as '$user', expected 'node'"
# Only config.js is the runtime user's to write: not the server, not the page,
# not the bundle, and nothing new in dist.
for target in /app/serve.mjs /app/dist/index.html /app/dist/amsterdam/index.html; do
  if docker exec "$name" sh -c "echo x >> $target" >/dev/null 2>&1; then
    fail "the runtime user can write to $target"
  fi
done
for target in /app/dist/smoke-new.js /app/dist/assets/smoke-new.js; do
  if docker exec "$name" sh -c "echo x > $target" >/dev/null 2>&1; then
    fail "the runtime user can create $target"
  fi
done
asset_file=$(docker exec "$name" sh -c 'ls /app/dist/assets/*.js | head -n 1')
if docker exec "$name" sh -c "echo x >> $asset_file" >/dev/null 2>&1; then
  fail "the runtime user can write to $asset_file"
fi

# docker stop sends SIGTERM and waits 10 s before SIGKILL: the server must not need it.
start=$(date +%s)
docker stop "$name" >/dev/null || fail 'docker stop failed'
[ $(($(date +%s) - start)) -lt 5 ] || fail 'docker stop took 5 s or more'
[ "$(docker inspect -f '{{.State.ExitCode}}' "$name")" = 0 ] ||
  fail "the image exited $(docker inspect -f '{{.State.ExitCode}}' "$name") on docker stop, expected 0"

# Without API_URL the container must refuse to start, naming the setting. The
# other required settings are given, so API_URL is the only one missing.
docker run -d --name "$name2" \
  -e KEYCLOAK_URL=https://keycloak.smoke.invalid \
  -e LDE_API_URL=https://lde.smoke.invalid/v1 \
  -e OPERATON_URL=https://operaton.smoke.invalid \
  "$image" >/dev/null || fail 'could not start the image without API_URL'
deadline=$(($(date +%s) + 15))
while [ "$(docker inspect -f '{{.State.Running}}' "$name2" 2>/dev/null)" = true ] &&
  [ "$(date +%s)" -lt "$deadline" ]; do
  sleep 1
done
if [ "$(docker inspect -f '{{.State.Running}}' "$name2" 2>/dev/null)" = true ]; then
  fail 'the image kept running without API_URL'
else
  [ "$(docker inspect -f '{{.State.ExitCode}}' "$name2")" != 0 ] || fail 'the image exited 0 without API_URL'
  # The one problem reported is the missing API_URL.
  log=$(docker logs "$name2" 2>&1)
  [ "$log" = 'API_URL is required but not set' ] ||
    fail "the log does not name API_URL as the only problem: '$log'"
fi

[ "$failed" = 0 ] || exit 1
echo ok
