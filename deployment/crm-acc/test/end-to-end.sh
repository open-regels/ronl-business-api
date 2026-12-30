#!/bin/sh
# end-to-end.sh: runs ACC's CRM (#615) the way the VM does, with the real scripts
# and images: vm/secrets.sh, a first deploy by the reconciler, the site behind
# Caddy, requests in parallel under the memory limit, a second release with its
# back-up, and vm/restore.sh with that back-up. Keycloak is not part of it.
#
# Uses the names of the VM (containers, volumes, 127.0.0.1:8083), so it refuses to
# start when one of the containers or volumes exists. Removes what it made.
# Env: CADDY_IMAGE  CPRMV's Caddy image (validate-with-cprmv.sh prints it)
#      E2E_DIR      an empty or missing directory Docker can mount (default a
#                   temporary one)
#      E2E_HOST     where Docker publishes ports (default 127.0.0.1)
# Needs docker, git, jq, flock, curl, openssl and GNU coreutils: Linux.
# One PASS/FAIL line per check; exits 1 if any fails.
set -u

: "${CADDY_IMAGE:?set CADDY_IMAGE to the Caddy image CPRMV uses on ACC}"
here=$(cd "$(dirname "$0")" && pwd)
repo=$(cd "$here/../../.." && pwd)
at=${E2E_HOST:-127.0.0.1}
host=acc.crm.open-regels.nl
site=https://$host:8573
caddy=crm-acc-e2e-caddy
volumes='crm-acc-db-data crm-acc-data crm-acc-custom crm-acc-client-custom'

for c in crm-acc crm-acc-jobs crm-acc-postgres; do
  if docker container inspect "$c" >/dev/null 2>&1; then
    echo "the container $c exists: this is no place for a test" >&2
    exit 2
  fi
done
for v in $volumes; do
  if docker volume inspect "$v" >/dev/null 2>&1; then
    echo "the volume $v exists: this is no place for a test" >&2
    exit 2
  fi
done

if [ -n "${E2E_DIR:-}" ]; then
  mkdir -p "$E2E_DIR" && rmdir "$E2E_DIR" && mkdir "$E2E_DIR" || exit 2 # empty only
  work=$E2E_DIR
else
  work=$(mktemp -d)
fi
made_edge=
# shellcheck disable=SC2317,SC2329 # called by the trap
clean() {
  docker rm -f "$caddy" crm-acc-jobs crm-acc crm-acc-postgres >/dev/null 2>&1
  # shellcheck disable=SC2086 # a list of names
  docker volume rm $volumes >/dev/null 2>&1
  docker network rm crm-acc_default >/dev/null 2>&1
  [ -z "$made_edge" ] || docker network rm edge >/dev/null 2>&1
  rm -rf "$work"
}
trap clean EXIT
trap 'exit 1' HUP INT TERM

docker network inspect edge >/dev/null 2>&1 || { docker network create edge >/dev/null && made_edge=yes; }

failures=0
pass() { echo "PASS  $1"; }
fail() {
  echo "FAIL  $1"
  failures=$((failures + 1))
}
is() { # is LABEL EXPECTED GOT
  if [ "$2" = "$3" ]; then pass "$1 ($3)"; else fail "$1 (expected $2, got $3)"; fi
}
stop() {
  echo "FAIL  $1" >&2
  docker logs --tail 40 crm-acc >&2
  exit 1
}

# --- the VM, in $work
export CRACC_PREFIX="$work/vm"
CRACC_ROOT=$CRACC_PREFIX/opt/crm-acc
out=$(sh "$here/../vm/secrets.sh") || stop "secrets.sh: $out"
unset CRACC_PREFIX
export CRACC_ROOT
export CRACC_REPO_URL="$work/origin.git"
export CRACC_STATUS_FILE="$work/status/deploy-status.json"
export CRACC_INSTALLED_RECONCILER="$here/../reconciler/reconcile.sh"
export CRACC_HEALTH_URL="http://$at:8083/api/v1/Account"
export CRACC_SETTINGS_URL="http://$at:8083/api/v1/Settings"

git init -q --bare "$CRACC_REPO_URL"
git init -q "$work/src"
mkdir -p "$work/src/deployment"
cp -R "$repo/crm" "$work/src/crm"
cp -R "$here/.." "$work/src/deployment/crm-acc"
push() {
  git -C "$work/src" add -A
  git -C "$work/src" -c user.name=ci -c user.email=ci@example.invalid commit -q -m "$1"
  git -C "$work/src" push -q "$CRACC_REPO_URL" HEAD:refs/heads/acc
}
reconcile() { sh "$CRACC_INSTALLED_RECONCILER" "$@" 2>"$work/journal"; }
st() { jq -r "$1" "$CRACC_STATUS_FILE"; }
sql() { docker exec crm-acc-postgres psql -U crm -d crm -Atc "$1"; }

echo '--- the first deploy'
push first
reconcile
if [ "$(st .state)" != running ]; then
  jq . "$CRACC_STATUS_FILE" >&2
  tail -n 30 "$work/journal" >&2
  stop 'the first deploy did not end in running'
fi
first=$(st .running.release)
pass "running, release $first"
is 'no warning' null "$(st .warning)"
is 'the pinned EspoCRM runs' "$(st .running.images.espocrm.ref | sed 's/.*@//')" \
  "$(st .running.images.espocrm.digest | sed 's/.*@//')"
is "Apache's limit" 'MaxRequestWorkers 10' \
  "$(docker exec crm-acc cat /etc/apache2/conf-enabled/iou-workers.conf)"
while IFS='=' read -r _ value; do
  if grep -qF "$value" "$CRACC_STATUS_FILE" "$work/journal"; then fail 'a secret is in the status or the journal'; fi
done <"$CRACC_ROOT/.env"

echo '--- the site'
docker create --name "$caddy" --network edge -p 127.0.0.1:8573:443 "$CADDY_IMAGE" >/dev/null || stop 'no Caddy'
mkdir -p "$work/caddy/sites.d/crm-acc/static" "$work/caddy/sites.d/crm-acc/status"
cp "$here/Caddyfile" "$work/caddy/"
cp "$here/../crm-acc.caddy" "$work/caddy/sites.d/"
cp -R "$repo/deployment/vm/caddy/static/crm/acc/.well-known" "$repo/deployment/vm/caddy/static/gpg.asc" \
  "$work/caddy/sites.d/crm-acc/static/"
cp "$CRACC_STATUS_FILE" "$work/caddy/sites.d/crm-acc/status/"
docker cp -q "$work/caddy/." "$caddy:/etc/caddy" || stop 'no files for Caddy'
docker start "$caddy" >/dev/null || stop 'Caddy did not start'
req() { curl -sk --connect-to "$host:8573:$at:8573" --path-as-is -m 30 "$@"; }
code() { req -o /dev/null -w '%{http_code}' "$site$1"; }
i=0
until [ "$(code /)" = 200 ] || [ "$i" -ge 30 ]; do
  i=$((i + 1))
  sleep 1
done
is 'the sign-in page' 200 "$(code /)"
is 'records without a login' 401 "$(code /api/v1/Account)"
is 'security.txt' 200 "$(code /.well-known/security.txt)"
is 'the key it names' 200 "$(code /gpg.asc)"
is 'the status' "$first" "$(req "$site/deploy-status.json" | jq -r .running.release)"
is 'the sign-out report from Keycloak, from outside' 404 "$(code /api/v1/Oidc/backchannelLogout)"
for path in /data/config.php /data/config-internal.php /data/logs/ /custom/Espo/Modules/Iou/Binding.php; do
  case $(code "$path") in
    403 | 404) pass "not served: $path" ;;
    *) fail "served: $path ($(code "$path"))" ;;
  esac
done
case $(req "$site/api/v1/Oidc/authorizationData") in
  *'"clientId":"crm"'*'acc.keycloak.open-regels.nl'*) pass 'the sign-in goes to ACC Keycloak' ;;
  *) fail 'the sign-in does not go to ACC Keycloak' ;;
esac
req -D "$work/headers" -o /dev/null "$site/"
for name in Strict-Transport-Security X-Content-Type-Options X-Frame-Options Referrer-Policy Content-Security-Policy; do
  is "$name is sent once" 1 "$(grep -ic "^$name:" "$work/headers")"
done
is 'X-Powered-By is not sent' 0 "$(grep -ic '^X-Powered-By:' "$work/headers")"

echo '--- 300 requests, 30 at a time, under the memory limit'
seq 300 | xargs -P 30 -I{} curl -sk --connect-to "$host:8573:$at:8573" -m 60 -o /dev/null \
  -w '%{http_code}\n' "$site/api/v1/Settings?{}" | sort | uniq -c >"$work/codes"
is 'every answer is 200' '300 200' "$(awk '{print $1, $2}' "$work/codes" | tr '\n' ' ' | sed 's/ $//')"
for c in crm-acc crm-acc-jobs crm-acc-postgres; do
  is "$c was not killed or restarted" 'false 0' \
    "$(docker inspect -f '{{.State.OOMKilled}} {{.RestartCount}}' "$c")"
done
docker stats --no-stream --format '      {{.Name}} uses {{.MemUsage}}' crm-acc crm-acc-jobs crm-acc-postgres

echo '--- a second release'
docker exec -u www-data crm-acc bin/command iou-mock-data load >/dev/null || fail 'loading the example data'
docker exec -u www-data crm-acc sh -c 'mkdir -p data/upload && echo attachment >data/upload/e2e'
before=$(sql 'select count(*) from account')
[ "$before" -gt 0 ] || fail 'no organisations after loading the example data'
echo '// second' >>"$work/src/crm/client/iou/src/views/login.js"
push second
reconcile
second=$(st .running.release)
is 'state' running "$(st .state)"
[ "$second" != "$first" ] || fail 'the second release does not run'
case $(curl -s "http://$at:8083/client/custom/modules/iou/src/views/login.js") in
  *'// second'*) pass 'the browser part is the second one' ;;
  *) fail 'the browser part is still the first one' ;;
esac
is 'the organisations are still there' "$before" "$(sql 'select count(*) from account')"
backup=$(st .last_backup.file)
[ -s "$CRACC_ROOT/backups/$backup" ] || stop 'no back-up was made'

echo '--- back to the back-up'
sql 'delete from account' >/dev/null
docker exec crm-acc rm data/upload/e2e
if sh "$here/../vm/restore.sh" "$first" "$backup" >"$work/restore" 2>&1; then
  fail 'restore.sh works without the hold file'
fi
is 'without the hold file nothing is restored' 0 "$(sql 'select count(*) from account')"
echo 'end-to-end test' >"$CRACC_ROOT/hold"
sh "$here/../vm/restore.sh" "$first" "$backup" >"$work/restore" 2>&1
is 'restore.sh ends with' DONE "$(tail -n 1 "$work/restore")"
[ "$(tail -n 1 "$work/restore")" = DONE ] || tail -n 20 "$work/restore"
is 'the organisations are back' "$before" "$(sql 'select count(*) from account')"
is 'the uploaded file is back' attachment "$(docker exec crm-acc cat data/upload/e2e)"
reconcile adopt "$first" || fail 'adopt'
is 'the status names the first release' "$first" "$(st .running.release)"
rm "$CRACC_ROOT/hold"

[ "$failures" -eq 0 ] && echo 'All checks pass' || echo "$failures check(s) failed"
[ "$failures" -eq 0 ]
