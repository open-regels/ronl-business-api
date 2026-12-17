#!/bin/sh
# Starts the rba-backend image against a throwaway Postgres and checks it: it
# comes up, reports the build and version it was given, runs as an
# unprivileged user that cannot change the application, and refuses to start
# without LDE_API_URL. Every external service is stubbed or points at a
# .invalid host. Run by .github/workflows/images.yml against the local image
# and again against the pushed one. After linked-data-explorer's script.
#
# Usage: smoke-backend.sh <image-ref> <expected-sha> <expected-version>
# Env:   SMOKE_TIMEOUT  seconds to wait for the backend (default 90)
# Needs: docker, curl and jq on PATH. Containers rba-backend-smoke,
#        rba-backend-smoke-bare and rba-backend-smoke-db, and network
#        rba-backend-smoke, are always removed.
# Exit:  0 all checks pass; 1 a check failed; 2 bad usage.
set -u
# Git Bash on Windows rewrites container paths passed to docker; a no-op elsewhere.
export MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='*'

[ "$#" -eq 3 ] || {
  echo "usage: $0 <image-ref> <expected-sha> <expected-version>" >&2
  exit 2
}
image=$1
expected=$2
version=$3
timeout=${SMOKE_TIMEOUT:-90}
case $timeout in '' | *[!0-9]*)
  echo "usage: SMOKE_TIMEOUT must be a number of seconds" >&2
  exit 2
  ;;
esac

name=rba-backend-smoke
bare=rba-backend-smoke-bare
db=rba-backend-smoke-db
net=rba-backend-smoke
base=http://127.0.0.1:18083
# Docker Hub's image, copied to GHCR with the same digest by linked-data-explorer
# (linked-data-explorer#459); the digest is docker-compose.yml's.
postgres=ghcr.io/open-regels/postgres:16-alpine@sha256:721873c34ceb9f8d8fc265984940dc982404c105f19ad51be9fdc5970a6080ea
cleanup() {
  docker rm -f "$name" "$bare" "$db" >/dev/null 2>&1
  docker network rm "$net" >/dev/null 2>&1
}
trap cleanup EXIT
trap 'exit 1' INT TERM HUP

failed=0
fail() {
  echo "FAIL: $1" >&2
  failed=1
}

cleanup
docker network create "$net" >/dev/null || exit 1
docker run -d --name "$db" --network "$net" \
  -e POSTGRES_USER=smoke -e POSTGRES_PASSWORD=smoke -e POSTGRES_DB=smoke \
  "$postgres" >/dev/null || exit 1

# -h: the entrypoint's first, socket-only server would answer before the real
# one listens on TCP.
deadline=$(($(date +%s) + 60))
until docker exec "$db" pg_isready -h 127.0.0.1 -U smoke -d smoke >/dev/null 2>&1; do
  if [ "$(date +%s)" -ge "$deadline" ]; then
    echo "FAIL: the database did not come up within 60s" >&2
    docker logs "$db" >&2
    exit 1
  fi
  sleep 1
done

# Every setting the backend needs to start, with every integration stubbed or
# pointed at a .invalid host. DEPLOYMENT_ENV=test: not production, so no
# production-only refusal applies; NODE_ENV stays production (the image's).
set -- \
  -e DEPLOYMENT_ENV=test \
  -e DATABASE_URL="postgres://smoke:smoke@$db:5432/smoke" \
  -e OPERATON_BASE_URL=https://operaton.smoke.invalid/engine-rest \
  -e OPERATON_USERNAME=smoke \
  -e OPERATON_PASSWORD=smoke \
  -e ANTHROPIC_API_KEY=sk-smoke-not-a-real-key \
  -e KEYCLOAK_URL=https://keycloak.smoke.invalid \
  -e VALIDSIGN_STUB_MODE=true \
  -e EDOCS_STUB_MODE=true \
  -e MCP_ENABLED=false

docker run -d --name "$name" --network "$net" -p 127.0.0.1:18083:8080 \
  "$@" -e LDE_API_URL=https://lde.smoke.invalid/v1 \
  "$image" >/dev/null || exit 1

deadline=$(($(date +%s) + timeout))
until [ "$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 "$base/v1/health/live")" = 200 ]; do
  if [ "$(date +%s)" -ge "$deadline" ]; then
    echo "FAIL: /v1/health/live did not answer 200 within ${timeout}s" >&2
    docker logs "$name" >&2
    exit 1
  fi
  sleep 2
done

# No -f: Operaton and Keycloak are .invalid hosts, so /v1/health answers 503,
# as problem details with the report under .data.
health=$(curl -s --max-time 15 "$base/v1/health") || health='{}'
got=$(printf '%s' "$health" | jq -r '.data.build.sha // ""')
[ "$got" = "$expected" ] || fail "/v1/health reports build.sha '$got', expected '$expected'"
got=$(printf '%s' "$health" | jq -r '.data.version // ""')
[ "$got" = "$version" ] || fail "/v1/health reports version '$got', expected '$version'"

# The OpenAPI document names this instance, not a stored host (#553).
doc=$(curl -sf --max-time 5 "$base/v1/openapi.json") || doc='{}'
got=$(printf '%s' "$doc" | jq -r '.servers[0].url // ""')
[ "$got" = "$base/v1" ] || fail "/v1/openapi.json servers[0].url is '$got', expected '$base/v1'"
case $doc in
  *example.invalid* | *open-regels.nl/v1* | *keycloak.open-regels.nl*)
    fail "/v1/openapi.json still names a stored host" ;;
esac
printf '%s' "$doc" | grep -qF 'https://keycloak.smoke.invalid/realms/ronl/protocol/openid-connect/token' ||
  fail "/v1/openapi.json does not name this instance's Keycloak token URL"

user=$(docker inspect -f '{{.Config.User}}' "$name")
[ "$user" = node ] || fail "the image runs as '$user', expected 'node'"
if docker exec "$name" sh -c 'echo x > /app/dist/smoke-write' >/dev/null 2>&1; then
  fail "the runtime user can write to /app/dist"
fi

# Without LDE_API_URL the backend must refuse to start and name it (#553).
docker run -d --name "$bare" --network "$net" "$@" "$image" >/dev/null || exit 1
deadline=$(($(date +%s) + 30))
while [ "$(docker inspect -f '{{.State.Running}}' "$bare" 2>/dev/null)" = true ]; do
  if [ "$(date +%s)" -ge "$deadline" ]; then
    fail "without LDE_API_URL the backend was still running after 30s"
    break
  fi
  sleep 1
done
code=$(docker inspect -f '{{.State.ExitCode}}' "$bare" 2>/dev/null)
[ "$code" != 0 ] || fail "without LDE_API_URL the backend exited 0"
docker logs "$bare" 2>&1 | grep -q 'LDE_API_URL is required' ||
  fail "without LDE_API_URL the log does not name the setting"

[ "$failed" = 0 ] || exit 1
echo ok
