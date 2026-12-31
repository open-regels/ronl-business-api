#!/usr/bin/env bash
#
# Lets people publish the RIP standard plan on the Infra-board: creates the
# realm role `infra-planning-beheer` where it is missing and grants it to the
# users named. Safe to run again: what is there already is left alone.
#
# The work is done by keycloak-add-rip-roles.sh, limited to this one role. This
# script only knows the two environments and takes more than one user.
#
# Usage:
#   bash scripts/keycloak-add-planning-role.sh local|acc [--dry-run] [username ...]
#
#   local without a username grants the role to test-infra-flevoland.
#   acc   without a username only creates the role. It asks for the password of
#         the Keycloak administrator.
#
#   ADMIN_USER, ADMIN_PASSWORD, REALM   as in keycloak-add-rip-roles.sh
#   ROLE   default: infra-planning-beheer; infra-beheerder is the board's
#          administrator (manages tasks and teams in every project)
#
# Whoever gets the role signs out and in again: roles travel in the token.
set -euo pipefail

usage() { sed -n '3,22p' "$0" | sed 's/^# \{0,1\}//'; }

TARGET="" DRY=() USERS=()
for arg in "$@"; do
  case "$arg" in
    -h | --help) usage; exit 0 ;;
    --dry-run) DRY=(--dry-run) ;;
    -*) echo "Unknown argument: $arg" >&2; exit 2 ;;
    *) if [[ -z "$TARGET" ]]; then TARGET="$arg"; else USERS+=("$arg"); fi ;;
  esac
done

case "$TARGET" in
  local)
    export KEYCLOAK_URL=http://localhost:8080
    ADMIN_PASSWORD="${ADMIN_PASSWORD:-admin}" # the local docker-compose default
    [[ ${#USERS[@]} -gt 0 ]] || USERS=(test-infra-flevoland)
    ;;
  acc) export KEYCLOAK_URL=https://acc.keycloak.open-regels.nl ;;
  *) usage >&2; exit 2 ;;
esac

export ROLE_PREFIX="${ROLE:-infra-planning-beheer}"
# The prefix decides which roles are granted, so anything shorter grants more.
case "$ROLE_PREFIX" in
  infra-planning-beheer | infra-beheerder) ;;
  *) echo "ROLE must be infra-planning-beheer or infra-beheerder" >&2; exit 2 ;;
esac

if [[ -z "${ADMIN_PASSWORD:-}" ]]; then
  read -rsp "Keycloak admin password for ${ADMIN_USER:-admin}@${KEYCLOAK_URL}: " ADMIN_PASSWORD
  echo
fi
export ADMIN_PASSWORD

[[ ${#USERS[@]} -gt 0 ]] || USERS=("")
FAILED=0
for user in "${USERS[@]}"; do
  echo "── ${ROLE_PREFIX} on ${TARGET}${user:+ for ${user}}"
  if ! OUT=$(GRANT_USER="$user" bash "$(dirname "$0")/keycloak-add-rip-roles.sh" \
    ${DRY[@]+"${DRY[@]}"} 2>&1); then
    FAILED=1
  fi
  echo "$OUT"
  # An unknown user is only a remark there; here it is what was asked for.
  if [[ "$OUT" == *"nothing granted"* ]]; then FAILED=1; fi
done
exit "$FAILED"
