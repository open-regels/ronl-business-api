#!/usr/bin/env bash
# Switches the CRM on the local stack on or off (docs/crm-local.md): the
# containers of docker-compose.yml's profile crm, and the CRM card on the landing
# page, through VITE_CRM_URL in packages/frontend/.env.development.local (ignored
# by Git). Never touches the other containers or the dev servers. "off" keeps
# the CRM's data.
#
# Usage: crm.sh on|off
# Env:   CRM_IMAGE  a published image to run (default: built here from crm/)
set -euo pipefail
cd "$(dirname "$0")/.."

env_file=packages/frontend/.env.development.local
url=http://localhost:8082

# The file without its VITE_CRM_URL line; other settings in it stay.
without_card() { if [ -f "$env_file" ]; then grep -v '^VITE_CRM_URL=' "$env_file" || true; fi; }

case "${1:-}" in
  on)
    for name in ronl-keycloak ronl-postgres; do
      if [ "$(docker inspect -f '{{.State.Health.Status}}' "$name" 2>/dev/null)" != healthy ]; then
        echo "crm: $name is not running and healthy; start the stack first: npm run docker:up" >&2
        exit 1
      fi
    done
    # Seconds when crm/ has not changed.
    if [ -z "${CRM_IMAGE:-}" ]; then docker compose --profile crm build crm-web; fi
    # --no-deps throughout: the running containers are never recreated.
    docker compose --profile crm up -d --no-deps crm-database crm-realm
    for name in ronl-crm-database ronl-crm-realm; do
      if [ "$(docker wait "$name")" != 0 ]; then
        docker logs --tail 20 "$name" >&2
        exit 1
      fi
    done
    docker compose --profile crm up -d --no-deps --wait crm-web
    docker compose --profile crm up -d --no-deps crm-jobs
    rest=$(without_card)
    printf '%s\n' ${rest:+"$rest"} "VITE_CRM_URL=$url" > "$env_file"
    echo "crm: on, at $url. The card shows on the landing page; restart the frontend dev server if it does not."
    ;;
  off)
    docker compose --profile crm stop crm-jobs crm-web
    if [ -f "$env_file" ]; then
      rest=$(without_card)
      if [ -n "$rest" ]; then printf '%s\n' "$rest" > "$env_file"; else rm "$env_file"; fi
    fi
    echo "crm: off; its data is kept. Restart the frontend dev server if the card still shows."
    ;;
  *)
    echo "usage: crm.sh on|off" >&2
    exit 2
    ;;
esac
