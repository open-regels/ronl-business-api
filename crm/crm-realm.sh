#!/bin/sh
# crm-realm.sh: add what the CRM (profile crm) needs to the realm ronl of the own
# profile's Keycloak: the realm roles crm-user and crm-admin, the confidential
# client crm and its token mappers. They are not in ronl-realm.json: an
# installation without the CRM does not get them.
#
# Idempotent: creates only what is missing, and never deletes or replaces what is
# there, with two exceptions on the client crm. A CRM_URL or CRM_HOME_URL it does not list
# yet is added to its URLs, and its secret is set to CRM_OIDC_CLIENT_SECRET, so that a new
# secret in .env takes effect on both sides with one start.
#
#   KEYCLOAK_BASE_URL         Keycloak, e.g. http://keycloak:8080
#   KEYCLOAK_ADMIN            its admin account (default admin)
#   KEYCLOAK_ADMIN_PASSWORD   that account's password
#   CRM_URL                   the origin of the CRM (checked by crm-preflight)
#   CRM_HOME_URL              where a user goes after signing out (default CRM_URL)
#   CRM_LOGOUT_URL            where Keycloak reports a sign-out to the CRM
#   CRM_OIDC_CLIENT_SECRET    the secret of the client crm (hex)
#   KCADM_TIMEOUT             seconds one kcadm call may take (default 60)
#
# Runs in the Keycloak image, with its kcadm.sh, like rba-realm.sh in
# linked-data-explorer (deploy/compose/keycloak), whose comments
# explain the time limit and why the admin password is on kcadm's command line.

set -eu

: "${KEYCLOAK_BASE_URL:?KEYCLOAK_BASE_URL is required}"
: "${KEYCLOAK_ADMIN_PASSWORD:?KEYCLOAK_ADMIN_PASSWORD is required}"
: "${CRM_URL:?CRM_URL is required}"
: "${CRM_LOGOUT_URL:?CRM_LOGOUT_URL is required}"
: "${CRM_OIDC_CLIENT_SECRET:?CRM_OIDC_CLIENT_SECRET is required}"
KEYCLOAK_ADMIN=${KEYCLOAK_ADMIN:-admin}
CRM_HOME_URL=${CRM_HOME_URL:-$CRM_URL}
KCADM=${KCADM:-/opt/keycloak/bin/kcadm.sh}
KCADM_TIMEOUT=${KCADM_TIMEOUT:-60}
REALM=ronl
CLIENT=crm
REDIRECT_URI=$CRM_URL/oauth-callback.php

die() { echo "crm-realm: $1" >&2; exit 1; }

config=$(mktemp)
trap 'rm -f "$config"' EXIT

kc() {
  rc=0
  timeout -k 5 "$KCADM_TIMEOUT" "$KCADM" "$@" --config "$config" || rc=$?
  case $rc in
    124 | 137) echo "crm-realm: kcadm $1 $2 did not finish within ${KCADM_TIMEOUT}s against $KEYCLOAK_BASE_URL, or was killed; stopped" >&2 ;;
  esac
  return "$rc"
}

out=$(kc config credentials --server "$KEYCLOAK_BASE_URL" --realm master \
  --user "$KEYCLOAK_ADMIN" --password "$KEYCLOAK_ADMIN_PASSWORD" 2>&1) ||
  die "cannot sign in to Keycloak at $KEYCLOAK_BASE_URL as '$KEYCLOAK_ADMIN' (is it running; are KEYCLOAK_ADMIN and KEYCLOAK_ADMIN_PASSWORD those of its first start?): $out"

changed=0
report() { echo "crm-realm: $1"; changed=$((changed + 1)); }

has_line() { # has_line LIST LINE
  case "
$1
" in
    *"
$2
"*) return 0 ;;
    *) return 1 ;;
  esac
}

roles=$(kc get roles -r "$REALM" --fields name --format csv --noquotes) ||
  die "cannot read the roles of realm $REALM"

ensure_role() { # ensure_role NAME DESCRIPTION
  if has_line "$roles" "$1"; then return 0; fi
  kc create roles -r "$REALM" -s "name=$1" -s "description=$2" ||
    die "creating role $1 failed"
  report "added role $1"
}

ensure_role crm-user 'Uses the CRM: sees and edits every organisation, contact and activity'
ensure_role crm-admin 'Manages the CRM: also deletes, imports and exports'

client_id() {
  kc get clients -r "$REALM" -q "clientId=$CLIENT" --fields id --format csv --noquotes
}

id=$(client_id) || die "cannot read the clients of realm $REALM"
if [ -z "$id" ]; then
  kc create clients -r "$REALM" -f - <<JSON || die "creating client $CLIENT failed"
{
  "clientId": "$CLIENT",
  "name": "CRM",
  "enabled": true,
  "publicClient": false,
  "clientAuthenticatorType": "client-secret",
  "secret": "$CRM_OIDC_CLIENT_SECRET",
  "standardFlowEnabled": true,
  "directAccessGrantsEnabled": false,
  "implicitFlowEnabled": false,
  "serviceAccountsEnabled": false,
  "redirectUris": ["$REDIRECT_URI"],
  "webOrigins": [],
  "attributes": {
    "post.logout.redirect.uris": "$CRM_URL",
    "pkce.code.challenge.method": "S256",
    "backchannel.logout.url": "$CRM_LOGOUT_URL",
    "backchannel.logout.session.required": "true"
  }
}
JSON
  report "added client $CLIENT"
  id=$(client_id) || die "cannot read the clients of realm $REALM"
  [ -n "$id" ] || die "client $CLIENT is not there after creating it"
fi

client=$(kc get "clients/$id" -r "$REALM") || die "cannot read client $CLIENT"

case $(printf '%s\n' "$client" | grep -E '^ *"redirectUris" : \[' || true) in
  *"\"$REDIRECT_URI\""*) ;;
  *)
    kc update "clients/$id" -r "$REALM" -s "redirectUris+=$REDIRECT_URI" ||
      die "adding $REDIRECT_URI to the redirect URIs of client $CLIENT failed"
    report "added $REDIRECT_URI to the redirect URIs of client $CLIENT"
    ;;
esac

# An attribute, not an array: the URIs separated by ##.
logout=$(printf '%s\n' "$client" |
  sed -n 's/^ *"post\.logout\.redirect\.uris" : "\([^"]*\)".*/\1/p')
for uri in "$CRM_URL" "$CRM_HOME_URL"; do
  case "##$logout##" in
    *"##$uri##"*) ;;
    *)
      logout=${logout:+$logout##}$uri
      kc update "clients/$id" -r "$REALM" \
        -s "attributes.\"post.logout.redirect.uris\"=$logout" ||
        die "adding $uri to the post-logout redirect URIs of client $CLIENT failed"
      report "added $uri to the post-logout redirect URIs of client $CLIENT"
      ;;
  esac
done

secret=$(kc get "clients/$id/client-secret" -r "$REALM" --fields value --format csv --noquotes) ||
  die "cannot read the secret of client $CLIENT"
if [ "$secret" != "$CRM_OIDC_CLIENT_SECRET" ]; then
  kc update "clients/$id" -r "$REALM" -s "secret=$CRM_OIDC_CLIENT_SECRET" ||
    die "setting the secret of client $CLIENT failed"
  report "set the secret of client $CLIENT to CRM_OIDC_CLIENT_SECRET"
fi

mappers=$(kc get "clients/$id/protocol-mappers/models" -r "$REALM" --fields name --format csv --noquotes) ||
  die "cannot read the mappers of client $CLIENT"

ensure_mapper() { # ensure_mapper NAME TYPE CONFIG_JSON_MEMBERS
  if has_line "$mappers" "$1"; then return 0; fi
  kc create "clients/$id/protocol-mappers/models" -r "$REALM" -f - <<JSON || die "creating mapper $1 failed"
{
  "name": "$1",
  "protocol": "openid-connect",
  "protocolMapper": "$2",
  "consentRequired": false,
  "config": {
    $3, "jsonType.label": "String",
    "id.token.claim": "true", "access.token.claim": "false", "userinfo.token.claim": "false"
  }
}
JSON
  report "added mapper $1"
}

property=oidc-usermodel-property-mapper
ensure_mapper email $property '"user.attribute": "email", "claim.name": "email"'
ensure_mapper given_name $property '"user.attribute": "firstName", "claim.name": "given_name"'
ensure_mapper family_name $property '"user.attribute": "lastName", "claim.name": "family_name"'
# A flat claim: the CRM cannot read a nested one such as realm_access.roles.
ensure_mapper crm_roles oidc-usermodel-realm-role-mapper \
  '"claim.name": "crm_roles", "multivalued": "true"'

if [ "$changed" = 0 ]; then
  echo "crm-realm: nothing to change, realm $REALM already has the roles, the client $CLIENT and its mappers"
else
  echo "crm-realm: made $changed change(s) in realm $REALM"
fi
