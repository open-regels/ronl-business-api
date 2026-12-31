#!/bin/sh
# The RBA side of the E2E gate's stack (#265, .github/workflows/e2e.yml):
# Postgres, Redis, the backend and the frontend, next to what
# linked-data-explorer's stack action starts (Keycloak on 8080, Operaton on
# 8081, the LDE backend on 3001). The backend and frontend run on the host
# network at the addresses the suite uses locally, so the suite runs as a local
# target. Every external integration is stubbed or off; nothing named here is
# outside the runner. Design: docs/superpowers/specs/2026-12-17-e2e-gate-design.md.
#
# Usage: e2e-stack.sh start <backend-image> <frontend-image>
#        e2e-stack.sh logs <dir>        every container's log to <dir>/<name>.log
#        e2e-stack.sh --print <backend-image> <frontend-image>
#                                        the docker run lines only, nothing started
# Env:   E2E_STACK_TIMEOUT  seconds to wait for each service (default 120)
set -eu

POSTGRES_IMAGE=ghcr.io/open-regels/postgres:16-alpine@sha256:721873c34ceb9f8d8fc265984940dc982404c105f19ad51be9fdc5970a6080ea
REDIS_IMAGE=mirror.gcr.io/library/redis:7.2-alpine@sha256:2f66de68111e64c3927859f158f8e666066dae2b97d9f82770a6f37a5aa1c335
CONTAINERS="rba-e2e-postgres rba-e2e-redis rba-e2e-gitlab rba-e2e-backend rba-e2e-frontend"
TIMEOUT=${E2E_STACK_TIMEOUT:-120}
ROOT=$(cd "$(dirname "$0")/.." && pwd)

usage() {
  echo "usage: e2e-stack.sh start <backend-image> <frontend-image>" >&2
  echo "       e2e-stack.sh logs <dir>" >&2
  echo "       e2e-stack.sh --print <backend-image> <frontend-image>" >&2
  exit 2
}

# run_container <name> <docker run arguments...>: prints the command line in
# --print mode, else starts the container detached.
run_container() {
  name=$1
  shift
  if [ "$MODE" = print ]; then
    echo "docker run -d --name $name $*"
  else
    docker run -d --name "$name" "$@" >/dev/null
  fi
}

# As docker-compose.yml: the init script creates audit_logs with its user and
# table (the backend creates only its own pa_* and dossier tables).
postgres() {
  run_container rba-e2e-postgres -p 127.0.0.1:5433:5432 \
    -e POSTGRES_USER=postgres -e POSTGRES_PASSWORD=postgres \
    -v "$ROOT/config/postgres/init-databases.sql:/docker-entrypoint-initdb.d/init-databases.sql:ro" \
    "$POSTGRES_IMAGE"
}

redis() {
  run_container rba-e2e-redis -p 127.0.0.1:6379:6379 "$REDIS_IMAGE"
}

# DEPLOYMENT_ENV=test: the stub model is refused under production. The image's
# NODE_ENV=production keeps the production checks on (database, engine login).
# MCP is on for the assistant spec: with every other provider off by default,
# its one source is Operaton on the runner. Every public address the backend
# falls back to is overridden: curation's Tweede Kamer, European Parliament and
# Officiële Bekendmakingen sources (the PA specs assert no curated signals),
# ValidSign; GitLab is the stand-in below.
# RATE_LIMIT_MAX_REQUESTS: the whole suite comes from one address and works a
# task in a second, so the RIP journeys passed the default 1000 a minute.
backend() {
  run_container rba-e2e-backend --network host \
    -e DEPLOYMENT_ENV=test \
    -e RATE_LIMIT_MAX_REQUESTS=5000 \
    -e PORT=3002 \
    -e HOST=127.0.0.1 \
    -e DATABASE_URL=postgres://audit_user:audit_password@localhost:5433/audit_logs \
    -e REDIS_URL=redis://localhost:6379 \
    -e OPERATON_BASE_URL=http://localhost:8081/engine-rest \
    -e OPERATON_USERNAME=demo \
    -e OPERATON_PASSWORD=demo \
    -e KEYCLOAK_URL=http://localhost:8080 \
    -e KEYCLOAK_REALM=ronl \
    -e KEYCLOAK_CLIENT_ID=ronl-business-api \
    -e JWT_ISSUER=http://localhost:8080/realms/ronl \
    -e JWT_AUDIENCE=ronl-business-api \
    -e CORS_ORIGIN=http://localhost:5173 \
    -e LDE_API_URL=http://localhost:3001/v1 \
    -e ANTHROPIC_API_KEY=sk-e2e-not-a-real-key \
    -e MCP_ENABLED=true \
    -e LLM_STUB_ENABLED=true \
    -e VALIDSIGN_STUB_MODE=true \
    -e EDOCS_STUB_MODE=true \
    -e DOCCLE_STUB_MODE=true \
    -e EU_SOURCE_ENABLED=false \
    -e TK_API_BASE=https://tk.e2e.invalid/OData/v5 \
    -e EU_API_BASE=https://eu.e2e.invalid/api/v2 \
    -e OB_SRU_BASE=https://ob.e2e.invalid/sru \
    -e VALIDSIGN_BASE_URL=https://validsign.e2e.invalid/api \
    -e GITLAB_BASE_URL=http://127.0.0.1:3999 \
    -e GITLAB_TOKEN=e2e-not-a-token \
    -e GITLAB_PROJECT_PATH=showcases%2Fiou-architectuur \
    "$BACKEND_IMAGE"
}

# The infra board lists GitLab issues: a stand-in for GitLab's issues endpoint
# (scripts/e2e-gitlab-stub.mjs), run with the backend image's Node.
gitlab() {
  run_container rba-e2e-gitlab --network host \
    -v "$ROOT/scripts/e2e-gitlab-stub.mjs:/stub.mjs:ro" \
    --entrypoint node \
    "$BACKEND_IMAGE" /stub.mjs
}

frontend() {
  run_container rba-e2e-frontend --network host \
    -e API_URL=http://localhost:3002/v1 \
    -e KEYCLOAK_URL=http://localhost:8080 \
    -e LDE_API_URL=http://localhost:3001/v1 \
    -e OPERATON_URL=http://localhost:8081 \
    "$FRONTEND_IMAGE" node serve.mjs --root dist --app runtime-config.json --port 5173
}

# wait_for <label> <container> <command...>: until the command succeeds, the
# container stops, or TIMEOUT passes. On failure, names the service and shows
# the container's last 100 log lines.
wait_for() {
  label=$1
  container=$2
  shift 2
  elapsed=0
  while ! "$@" >/dev/null 2>&1; do
    if [ "$(docker inspect -f '{{.State.Running}}' "$container" 2>/dev/null)" != true ]; then
      echo "::error::$label stopped before it was ready ($container)"
      docker logs --tail 100 "$container" 2>&1 || true
      exit 1
    fi
    if [ "$elapsed" -ge "$TIMEOUT" ]; then
      echo "::error::$label was not ready within ${TIMEOUT}s ($container)"
      docker logs --tail 100 "$container" 2>&1 || true
      exit 1
    fi
    sleep 2
    elapsed=$((elapsed + 2))
  done
  echo "$label ready"
}

case "${1:-}" in
  start | --print)
    [ $# -eq 3 ] || usage
    if [ "$1" = start ]; then MODE=start; else MODE=print; fi
    BACKEND_IMAGE=$2
    FRONTEND_IMAGE=$3
    ;;
  logs)
    [ $# -eq 2 ] || usage
    mkdir -p "$2"
    for c in $CONTAINERS; do
      docker logs "$c" >"$2/$c.log" 2>&1 || true
    done
    exit 0
    ;;
  *) usage ;;
esac

postgres
redis
if [ "$MODE" = start ]; then
  wait_for Postgres rba-e2e-postgres docker exec rba-e2e-postgres pg_isready -h 127.0.0.1 -U audit_user -d audit_logs
  wait_for Redis rba-e2e-redis docker exec rba-e2e-redis redis-cli ping
fi
gitlab
if [ "$MODE" = start ]; then
  wait_for "The GitLab stand-in" rba-e2e-gitlab curl -fsS --max-time 2 http://127.0.0.1:3999/health
fi
backend
frontend
if [ "$MODE" = start ]; then
  wait_for "The backend" rba-e2e-backend curl -fsS --max-time 2 http://localhost:3002/v1/health/live
  wait_for "The frontend" rba-e2e-frontend curl -fsS --max-time 2 http://localhost:5173/config.js
fi
