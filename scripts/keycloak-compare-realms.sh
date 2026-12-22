#!/usr/bin/env bash
# keycloak-compare-realms.sh: compare realm ronl on two Keycloak instances
# through the admin API (#578). Read-only. Run before DNS moves, to prove that
# the instance restored on vm-cprmv-acc is the one that ran on the old VM.
#
# Compares, per section:
#   keys   the realm's signing keys: kid, algorithm, type, public key, certificate
#   realm  the partial export (settings, roles, groups, clients; secrets come
#          back masked on both sides), the identity providers and their mappers
#   users  per user: username, enabled, realm roles, identity-provider links
#
# Env:
#   OLD_URL, NEW_URL          base URLs, without a trailing slash (required)
#   OLD_ADMIN_PASSWORD,       the master realm admin passwords; asked for, without
#   NEW_ADMIN_PASSWORD        echo, when unset. They reach curl on stdin only.
#   ADMIN_USER                default: admin
#   REALM                     default: ronl
#
# Usage:
#   OLD_URL=https://acc.keycloak.open-regels.nl NEW_URL=http://127.0.0.1:18081 \
#     bash scripts/keycloak-compare-realms.sh
#
# Exit: 0 no differences; 1 differences, printed as a unified diff per section;
#       2 a side could not be read (curl failed, or an answer other than 2xx).
#       A side that cannot be read is never reported as equal.
set -euo pipefail

REALM="${REALM:-ronl}"
ADMIN_USER="${ADMIN_USER:-admin}"
: "${OLD_URL:?set OLD_URL (base URL of the old instance)}"
: "${NEW_URL:?set NEW_URL (base URL of the new instance)}"
command -v jq >/dev/null || { echo "jq is required" >&2; exit 2; }

ask() { # ask VAR LABEL
  if [[ -z "${!1:-}" ]]; then
    local v
    read -rs -p "Admin password for ${ADMIN_USER}@$2: " v </dev/tty
    echo >&2
    printf -v "$1" '%s' "$v"
  fi
}
ask OLD_ADMIN_PASSWORD "$OLD_URL"
ask NEW_ADMIN_PASSWORD "$NEW_URL"

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

# jq on Windows writes CRLF; strip it wherever a value lands in a variable.
jqr() { jq "$@" | tr -d '\r'; }

unreadable() { # unreadable SIDE URL REASON
  echo "cannot read $1 at $2: $3" >&2
  exit 2
}

# login SIDE BASE: a master realm admin token for SIDE, written to
# $TMP/SIDE.auth as a header line. The token goes to curl from that file and the
# password on stdin, so neither is in curl's arguments.
login() {
  local side=$1 base=$2 code token password_var="${1}_ADMIN_PASSWORD"
  if ! code=$(printf '%s' "${!password_var}" | curl -sS -m 30 -o "$TMP/$side.token" \
    -w '%{http_code}' -d grant_type=password -d client_id=admin-cli \
    --data-urlencode "username=$ADMIN_USER" --data-urlencode password@- \
    "$base/realms/master/protocol/openid-connect/token" 2>"$TMP/curl.err"); then
    unreadable "$side" "$base" "curl: $(tr -d '\r' <"$TMP/curl.err")"
  fi
  [[ $code == 2?? ]] || unreadable "$side" "$base" "token request answered HTTP $code"
  token=$(jqr -r '.access_token // empty' "$TMP/$side.token")
  [[ -n $token ]] || unreadable "$side" "$base" "no access token in the token response"
  printf 'Authorization: Bearer %s\n' "$token" >"$TMP/$side.auth"
}

# fetch SIDE BASE METHOD PATH OUT: one admin API call, refused unless 2xx. A
# master realm token lives 60 seconds by default, shorter than a comparison of
# a few hundred users: on a 401 it signs in again and retries once.
fetch() {
  local side=$1 base=$2 method=$3 path=$4 out=$5 code attempt
  for attempt in 1 2; do
    if ! code=$(curl -sS -m 30 -o "$out" -w '%{http_code}' -X "$method" \
      -H @"$TMP/$side.auth" "$base$path" 2>"$TMP/curl.err"); then
      unreadable "$side" "$base$path" "curl: $(tr -d '\r' <"$TMP/curl.err")"
    fi
    [[ $code == 401 && $attempt == 1 ]] || break
    login "$side" "$base"
  done
  [[ $code == 2?? ]] || unreadable "$side" "$base$path" "HTTP $code"
}

# Sort every array of objects by its natural key, so order does not count.
NORM='walk(if type == "array" and length > 0 and all(.[]; type == "object")
  then sort_by((.clientId // .alias // .name // .username // .kid // .id // "") | tostring)
  else . end)'

# collect SIDE BASE: write keys.json, realm.json, users.json in $TMP/SIDE.
collect() {
  local side=$1 base=$2 dir="$TMP/$1"
  mkdir -p "$dir"
  login "$side" "$base"

  local api="/admin/realms/$REALM"

  fetch "$side" "$base" GET "$api/keys" "$dir/keys.raw"
  jq -S '.keys | map({kid, algorithm, type, publicKey, certificate}) | sort_by(.kid)' \
    "$dir/keys.raw" >"$dir/keys.json"

  fetch "$side" "$base" POST "$api/partial-export?exportClients=true&exportGroupsAndRoles=true" \
    "$dir/export.raw"
  fetch "$side" "$base" GET "$api/identity-provider/instances" "$dir/idps.raw"
  local alias
  : >"$dir/mappers.ndjson"
  while IFS= read -r alias; do
    [[ -n $alias ]] || continue
    fetch "$side" "$base" GET "$api/identity-provider/instances/$alias/mappers" "$dir/m.raw"
    jq -c --arg a "$alias" '{alias: $a, mappers: .}' "$dir/m.raw" >>"$dir/mappers.ndjson"
  done < <(jqr -r '.[].alias' "$dir/idps.raw")
  jq -S -n --slurpfile e "$dir/export.raw" --slurpfile i "$dir/idps.raw" \
    --slurpfile m <(jq -s . "$dir/mappers.ndjson") \
    "{export: \$e[0], identityProviders: \$i[0], identityProviderMappers: \$m[0]} | $NORM" \
    >"$dir/realm.json"

  local first=0 n id
  : >"$dir/users.ndjson"
  while :; do
    fetch "$side" "$base" GET "$api/users?first=$first&max=100&briefRepresentation=true" \
      "$dir/page.raw"
    n=$(jqr 'length' "$dir/page.raw")
    while IFS= read -r id; do
      fetch "$side" "$base" GET "$api/users/$id/role-mappings/realm" "$dir/roles.raw"
      fetch "$side" "$base" GET "$api/users/$id/federated-identity" "$dir/fed.raw"
      jq -c --slurpfile r "$dir/roles.raw" --slurpfile f "$dir/fed.raw" --arg id "$id" \
        '.[] | select(.id == $id) | {username, enabled,
          realmRoles: ($r[0] | map(.name) | sort),
          identityProviders: ($f[0] | map({identityProvider, userName}) | sort_by(.identityProvider))}' \
        "$dir/page.raw" >>"$dir/users.ndjson"
    done < <(jqr -r '.[].id' "$dir/page.raw")
    ((n < 100)) && break
    first=$((first + 100))
  done
  jq -S -s 'sort_by(.username)' "$dir/users.ndjson" >"$dir/users.json"
}

collect OLD "$OLD_URL"
collect NEW "$NEW_URL"

differ=0
for section in keys realm users; do
  if ! diff -u --label "OLD $section" --label "NEW $section" \
    "$TMP/OLD/$section.json" "$TMP/NEW/$section.json"; then
    differ=1
  fi
done

if ((differ)); then
  echo "realm $REALM differs between $OLD_URL and $NEW_URL (sections above)" >&2
  exit 1
fi
echo "realm $REALM: no differences between $OLD_URL and $NEW_URL (keys, realm, users)"
