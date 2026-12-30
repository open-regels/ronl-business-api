#!/bin/sh
# Starts the iou-crm image with an empty PostgreSQL, and checks that EspoCRM
# installs itself, that the sign-in points at Keycloak, that nobody gets in
# without signing in, and that the rule that refuses users without a CRM role is
# the one in use. Run by the image workflow against the local image and again
# against the pushed one. Follows smoke-frontend.sh.
#
# Usage: smoke-crm.sh <image-ref> <expected-sha>
# Env:   SMOKE_TIMEOUT  seconds to wait for the first answer (default 180)
# Needs: docker and curl on PATH. The containers iou-crm-smoke and
#        iou-crm-smoke-db and the network iou-crm-smoke are always removed.
# Exit:  0 all checks pass; 1 a check failed; 2 bad usage.
set -u
# Git Bash on Windows rewrites container paths passed to docker; a no-op elsewhere.
export MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='*'

[ "$#" -eq 2 ] || {
  echo "usage: $0 <image-ref> <expected-sha>" >&2
  exit 2
}
image=$1
expected=$2
timeout=${SMOKE_TIMEOUT:-180}
case $timeout in '' | *[!0-9]*)
  echo "usage: SMOKE_TIMEOUT must be a number of seconds" >&2
  exit 2
  ;;
esac

POSTGRES_IMAGE=ghcr.io/open-regels/postgres:16-alpine@sha256:721873c34ceb9f8d8fc265984940dc982404c105f19ad51be9fdc5970a6080ea
name=iou-crm-smoke
db=iou-crm-smoke-db
base=http://127.0.0.1:18083
clean() {
  docker rm -f -v "$name" "$db" >/dev/null 2>&1
  docker network rm "$name" >/dev/null 2>&1
}
trap clean EXIT
trap 'exit 1' INT TERM HUP

failed=0
fail() {
  echo "FAIL: $1" >&2
  failed=1
}

clean
docker network create "$name" >/dev/null || exit 1
docker run -d --name "$db" --network "$name" \
  -e POSTGRES_USER=crm -e POSTGRES_PASSWORD=smoke -e POSTGRES_DB=crm \
  "$POSTGRES_IMAGE" >/dev/null || exit 1
i=0
until docker exec "$db" pg_isready -q -h 127.0.0.1 -U crm; do
  i=$((i + 1))
  [ "$i" -lt 60 ] || { echo "FAIL: PostgreSQL did not start" >&2; exit 1; }
  sleep 1
done

docker run -d --name "$name" --network "$name" -p 127.0.0.1:18083:80 \
  -e ESPOCRM_DATABASE_PLATFORM=Postgresql \
  -e ESPOCRM_DATABASE_HOST="$db" -e ESPOCRM_DATABASE_PORT=5432 \
  -e ESPOCRM_DATABASE_NAME=crm -e ESPOCRM_DATABASE_USER=crm \
  -e ESPOCRM_DATABASE_PASSWORD=smoke \
  -e ESPOCRM_ADMIN_USERNAME=crmadmin -e ESPOCRM_ADMIN_PASSWORD=smoke-admin \
  -e ESPOCRM_SITE_URL="$base" -e ESPOCRM_LANGUAGE=nl_NL \
  -e CRM_URL="$base" \
  -e CRM_KEYCLOAK_URL=https://keycloak.smoke.invalid \
  -e CRM_KEYCLOAK_LOCALHOST_URL=http://keycloak:8080 \
  -e CRM_KEYCLOAK_REALM=ronl \
  -e CRM_OIDC_CLIENT_SECRET=smoke-secret \
  "$image" >/dev/null || exit 1

deadline=$(($(date +%s) + timeout))
# Not -o /dev/null: with path conversion off, Windows curl cannot write there.
until curl -sf --max-time 5 "$base/" >/dev/null; do
  running=$(docker inspect -f '{{.State.Running}}' "$name")
  if [ "$running" != true ] || [ "$(date +%s)" -ge "$deadline" ]; then
    echo "FAIL: no answer (running: $running, limit ${timeout}s)" >&2
    docker logs --tail 40 "$name" >&2
    exit 1
  fi
  sleep 2
done

revision=$(docker inspect -f '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$name")
[ "$revision" = "$expected" ] || fail "revision label is '$revision', expected '$expected'"

auth=$(curl -s --max-time 10 "$base/api/v1/Oidc/authorizationData")
case $auth in
  *'"clientId":"crm"'*keycloak.smoke.invalid*) ;;
  *) fail "the sign-in does not point at Keycloak: $auth" ;;
esac

code=$(curl -s -w '\n%{http_code}' --max-time 10 "$base/api/v1/Account" | tail -n 1)
[ "$code" = 401 ] || fail "organisations answer $code without signing in, expected 401"

page=$(curl -s --max-time 10 "$base/api/v1/Settings")
case $page in
  *'"loginView":"iou:views'*) ;;
  *) fail "the sign-in page is not IOU's: the settings name no loginView" ;;
esac
for file in src/views/login.js res/templates/login.tpl; do
  curl -sf --max-time 10 "$base/client/custom/modules/iou/$file" >/dev/null ||
    fail "the sign-in page's $file is not served"
done
# The look: the page names the theme's stylesheet, and the files are served.
page=$(curl -s --max-time 10 "$base/")
for file in css/flevoland-tokens.css css/iou.css img/logo.svg img/og-image-crm.png; do
  # Headers only: Windows curl fails on writing an image to /dev/null.
  curl -sfI --max-time 10 "$base/client/custom/modules/iou/$file" >/dev/null ||
    fail "the theme's $file is not served"
done
case $page in
  *modules/iou/css/iou.css*) ;;
  *) fail "the page does not load IOU's stylesheet" ;;
esac
# The link preview has to be in the page itself: unfurlers run no JavaScript.
case $page in
  *"<meta property=\"og:image\" content=\"$base/client/custom/modules/iou/img/og-image-crm.png\">"*) ;;
  *) fail "the page has no link preview" ;;
esac

back=$(curl -s -w '%{redirect_url}' --max-time 10 "$base/oauth-callback.php?state=iou-1&code=2")
case $back in
  *"$base/?state=iou-1&code=2") ;;
  *) fail "the return from Keycloak does not go to the CRM: $back" ;;
esac

# Without the module's binding EspoCRM would let everyone in the realm in.
rule=$(docker exec -u www-data "$name" php -r '
  include "bootstrap.php";
  $factory = (new Espo\Core\Application())->getContainer()->getByClass(Espo\Core\InjectableFactory::class);
  $login = $factory->create(Espo\Core\Authentication\Oidc\Login::class);
  echo get_class((new ReflectionProperty($login, "userProvider"))->getValue($login));' 2>&1)
[ "$rule" = 'Espo\Modules\Iou\Classes\Oidc\RoleRequiredUserProvider' ] ||
  fail "the sign-in does not check the CRM role: $rule"

out=$(docker exec -u www-data "$name" bin/command iou-mock-data load 2>&1)
case $out in
  *'x Account'*'x Note'*) ;;
  *) fail "loading the example data failed: $out" ;;
esac

[ "$failed" = 0 ] || exit 1
echo "smoke-crm: all checks pass ($image)"
