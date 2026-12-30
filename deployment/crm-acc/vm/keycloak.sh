#!/bin/sh
# keycloak.sh CHECKOUT: gives ACC Keycloak what the CRM needs in the realm ronl
# (#615): the roles crm-user and crm-admin, the client crm and its mappers. It
# runs crm/crm-realm.sh from that checkout, which creates only what is missing
# and sets the client's secret to the one in /opt/crm-acc/.env. Run after
# secrets.sh. Safe to run again. No user gets a role here (see ../README.md).
#
# Runs as root through `az vm run-command`, in a container of its own from the
# image ACC Keycloak runs: Java inside Keycloak's own container could take the
# memory Keycloak needs. Keycloak is not restarted.
# Env: CRACC_PREFIX (default empty) puts every path under it, for the tests.
#
# Prints no secret, and hands none to docker as an argument. Ends with the line
# DONE on success only.
set -eu

p=${CRACC_PREFIX:-}
crm_env=$p/opt/crm-acc/.env
kc_env=$p/opt/keycloak-acc/.env

die() {
  echo "keycloak: $1" >&2
  exit 1
}

[ -n "$p" ] || [ "$(id -u)" -eq 0 ] || die "run as root"
if [ $# -ne 1 ] || [ -z "$1" ]; then die "usage: keycloak.sh CHECKOUT"; fi
script=$1/crm/crm-realm.sh
for f in "$script" "$crm_env" "$kc_env"; do
  [ -f "$f" ] || die "no $f. Nothing was changed"
done

# value FILE NAME: a value from a .env file, without surrounding quotes.
value() {
  sed -n "s/^$2=//p" "$1" | tail -n 1 | tr -d '\r' | sed "s/^\"\(.*\)\"\$/\1/; s/^'\(.*\)'\$/\1/"
}
KEYCLOAK_ADMIN_PASSWORD=$(value "$kc_env" KEYCLOAK_ADMIN_PASSWORD)
CRM_OIDC_CLIENT_SECRET=$(value "$crm_env" CRM_OIDC_CLIENT_SECRET)
[ -n "$KEYCLOAK_ADMIN_PASSWORD" ] || die "no KEYCLOAK_ADMIN_PASSWORD in $kc_env. Nothing was changed"
[ -n "$CRM_OIDC_CLIENT_SECRET" ] || die "no CRM_OIDC_CLIENT_SECRET in $crm_env. Nothing was changed"
export KEYCLOAK_ADMIN_PASSWORD CRM_OIDC_CLIENT_SECRET

image=$(docker inspect --format '{{.Config.Image}}' keycloak-acc) ||
  die "the container keycloak-acc is not there. Nothing was changed"

# The script comes in on stdin, so that the checkout may be readable for root only.
docker run --rm -i --name crm-acc-realm --network edge --memory 768m \
  -e KEYCLOAK_ADMIN_PASSWORD -e CRM_OIDC_CLIENT_SECRET \
  -e KEYCLOAK_BASE_URL=http://keycloak-acc:8080 \
  -e KEYCLOAK_ADMIN=admin \
  -e CRM_URL=https://acc.crm.open-regels.nl \
  -e CRM_HOME_URL=https://acc.mijn.open-regels.nl/flevoland \
  -e CRM_LOGOUT_URL=http://crm-acc/api/v1/Oidc/backchannelLogout \
  --entrypoint sh "$image" -c 'cat >/tmp/crm-realm.sh && exec sh /tmp/crm-realm.sh' <"$script" ||
  die "crm-realm.sh failed (above); running keycloak.sh again is safe"

echo DONE
