#!/usr/bin/env bats
# Tests for deployment/crm-acc/vm/: the scripts for the steps on a VM
# without SSH (#615). CRACC_PREFIX puts every path under a temporary directory.
# docker, curl, sleep and date are stubs. The scripts run with a PATH that holds
# the stubs and a wrapper for every other executable, so that every argument of
# every process they start ends up in $STUB_DIR/argv.log.
# shellcheck disable=SC2012,SC2016,SC2030,SC2031,SC2120

# One logging wrapper for every executable there is, made once.
setup_file() {
  export WRAP="$BATS_FILE_TMPDIR/wrap"
  mkdir "$WRAP"
  cat >"$BATS_FILE_TMPDIR/wrapper" <<'WRAPPER'
#!/bin/sh
name=${0##*/}
printf '%s\n' "$name $*" >>"$STUB_DIR/argv.log"
for dir in /usr/local/bin /usr/bin /bin /usr/sbin /sbin; do
  if [ -x "$dir/$name" ]; then exec "$dir/$name" "$@"; fi
done
exit 127
WRAPPER
  chmod +x "$BATS_FILE_TMPDIR/wrapper"
  local f
  for f in /usr/local/bin/* /usr/bin/* /bin/* /usr/sbin/* /sbin/*; do
    ln -sf "$BATS_FILE_TMPDIR/wrapper" "$WRAP/${f##*/}"
  done
}

setup() {
  VM="$(cd "$BATS_TEST_DIRNAME/../vm" 2>/dev/null && pwd || echo "$BATS_TEST_DIRNAME/../vm")"
  REPO="$(cd "$BATS_TEST_DIRNAME/../../.." && pwd)"
  export STUB_DIR="$BATS_TEST_TMPDIR/stub"
  export CRACC_PREFIX="$BATS_TEST_TMPDIR/root"
  P=$CRACC_PREFIX
  ENVFILE=$P/opt/crm-acc/.env
  DIR=$P/etc/caddy/sites.d/crm-acc
  SITE=$P/etc/caddy/sites.d/crm-acc.caddy
  mkdir -p "$STUB_DIR" "$BATS_TEST_TMPDIR/bin" "$DIR"
  make_stubs
  SCRIPT_PATH="$BATS_TEST_TMPDIR/bin:$WRAP"

}

stub() { # stub NAME, the script on stdin
  cat >"$BATS_TEST_TMPDIR/bin/$1"
  chmod +x "$BATS_TEST_TMPDIR/bin/$1"
}

make_stubs() {
  # docker: logs the call and the site file as it was then. The Nth validate,
  # reload or scratch validation fails when $STUB_DIR/fail_<verb>_N exists, printing caddy_output.
  # The first validate comes as `sh -c`: that script runs for real, with a caddy
  # that does the above and exits with rc_caddy (default 1). With rc_validate_N
  # docker itself fails instead, and nothing runs in the container.
  mkdir -p "$BATS_TEST_TMPDIR/container"
  cat >"$BATS_TEST_TMPDIR/container/caddy" <<'STUB'
#!/bin/sh
[ "$*" = 'validate --config /etc/caddy/Caddyfile --adapter caddyfile' ] || exit 97
[ -e "$STUB_DIR/fail_validate_1" ] || exit 0
cat "$STUB_DIR/caddy_output" 2>/dev/null
exit "$(cat "$STUB_DIR/rc_caddy" 2>/dev/null || echo 1)"
STUB
  chmod +x "$BATS_TEST_TMPDIR/container/caddy"
  stub docker <<'STUB'
#!/bin/sh
PATH=/usr/bin:/bin
case $* in
  'exec -i '*' sh -c '*) verb=scratch line="docker exec -i $3 sh -c SCRATCH" ;;
  'exec '*' sh -c '*) verb=validate line="docker exec $2 sh -c VERDICT" ;;
  *' validate '*) verb=validate line="docker $*" ;;
  *' reload '*) verb=reload line="docker $*" ;;
  *) exit 97 ;;
esac
echo "docker $*" >>"$STUB_DIR/argv.log"
echo "$line" >>"$STUB_DIR/docker.log"
if [ "$verb" = scratch ]; then cat >"$STUB_DIR/scratch_stdin"; fi
n=$(($(cat "$STUB_DIR/n_$verb" 2>/dev/null || echo 0) + 1))
echo "$n" >"$STUB_DIR/n_$verb"
site=$CRACC_PREFIX/etc/caddy/sites.d/crm-acc.caddy
if [ -f "$site" ]; then cp "$site" "$STUB_DIR/site_at_${verb}_$n"; fi
if [ -e "$STUB_DIR/term_at_${verb}_$n" ]; then kill -TERM "$(cat "$STUB_DIR/script.pid")"; fi
if [ "$3" = sh ] && [ ! -e "$STUB_DIR/rc_validate_$n" ]; then
  PATH=${0%/bin/docker}/container:$PATH exec sh -c "$5"
fi
[ -e "$STUB_DIR/fail_${verb}_$n" ] || exit 0
cat "$STUB_DIR/caddy_output" 2>/dev/null
exit "$(cat "$STUB_DIR/rc_${verb}_$n" 2>/dev/null || echo 1)"
STUB
  # curl: the status is the first line of $STUB_DIR/code_<what> (the line is
  # used up while there are more), else what a healthy CRM answers.
  stub curl <<'STUB'
#!/bin/sh
PATH=/usr/bin:/bin
echo "curl $*" >>"$STUB_DIR/argv.log"
echo "curl $*" >>"$STUB_DIR/curl.log"
case $* in
  *http://127.0.0.1:8083/api/v1/Settings)
    [ -e "$STUB_DIR/login_view_missing" ] || printf '{"loginView":"iou:views/login"}'
    exit 0
    ;;
  *http://127.0.0.1:8083/api/v1/Account) what=local code=401 ;;
  *https://*/api/v1/Account) what=site code=401 ;;
  *https://*/.well-known/security.txt) what=security code=200 ;;
  *) exit 97 ;;
esac
f=$STUB_DIR/code_$what
if [ -f "$f" ]; then
  code=$(head -n 1 "$f")
  if [ "$(wc -l <"$f")" -gt 1 ]; then sed -i 1d "$f"; fi
fi
printf '%s' "$code"
[ "$code" != 000 ]
STUB
  # timeout: the Nth call "times out" when $STUB_DIR/timeout_N exists.
  stub timeout <<'STUB'
#!/bin/sh
PATH_WAS=$PATH
PATH=/usr/bin:/bin
echo "timeout $*" >>"$STUB_DIR/argv.log"
n=$(($(cat "$STUB_DIR/n_timeout" 2>/dev/null || echo 0) + 1))
echo "$n" >"$STUB_DIR/n_timeout"
[ ! -e "$STUB_DIR/timeout_$n" ] || exit 124
shift
PATH=$PATH_WAS
exec "$@"
STUB
  # A clock that only sleep moves.
  stub sleep <<'STUB'
#!/bin/sh
PATH=/usr/bin:/bin
echo "sleep $*" >>"$STUB_DIR/argv.log"
echo $(($(cat "$STUB_DIR/clock" 2>/dev/null || echo 0) + $1)) >"$STUB_DIR/clock"
STUB
  stub date <<'STUB'
#!/bin/sh
PATH=/usr/bin:/bin
cat "$STUB_DIR/clock" 2>/dev/null || echo 0
STUB
}

# The tests' own grep must not end up in argv.log: only the scripts' processes.
grep() { command -p grep "$@"; }

# absent <grep args>: no match. Not `! grep`: bats ignores a failing `!` line
# unless it is the last of its test.
absent() { if grep "$@"; then return 1; fi; }
mode() { stat -c %a "$1"; }
last_line() { printf '%s\n' "$output" | tail -n 1; }
no_done() { if printf '%s\n' "$output" | grep -qx DONE; then return 1; fi; }

# --- secrets.sh

secrets() { PATH="$SCRIPT_PATH" /bin/sh "$VM/secrets.sh"; }

@test "secrets writes three generated values, 0600, and ends with DONE" {
  run secrets
  [ "$status" -eq 0 ]
  [ "$(last_line)" = DONE ]
  [ "$(mode "$ENVFILE")" = 600 ]
  [ "$(cut -d= -f1 "$ENVFILE" | tr '\n' ' ')" = 'CRM_DB_PASSWORD CRM_ADMIN_PASSWORD CRM_OIDC_CLIENT_SECRET ' ]
  [ "$(grep -cE '=[0-9a-f]{48}$' "$ENVFILE")" -eq 3 ]
  [ "$(cut -d= -f2 "$ENVFILE" | sort -u | wc -l)" -eq 3 ]
  [ "$(ls -A "$P/opt/crm-acc")" = .env ]
}

@test "secrets writes the names of .env.example" {
  secrets
  [ "$(cut -d= -f1 "$ENVFILE")" = "$(sed -n 's/=$//p' "$VM/../.env.example")" ]
}

@test "secrets shows no secret, in its output or in a process's arguments" {
  run secrets
  local value
  for value in $(cut -d= -f2 "$ENVFILE"); do
    absent -F -- "$value" <<<"$output"
    absent -F -- "$value" "$STUB_DIR/argv.log"
  done
}

@test "secrets refuses an existing .env and changes nothing" {
  mkdir -p "$P/opt/crm-acc"
  echo mine >"$ENVFILE"
  run secrets
  [ "$status" -eq 1 ]
  [ "$(cat "$ENVFILE")" = mine ]
  no_done
}

@test "secrets writes nothing when openssl fails, and can be run again" {
  stub openssl <<<'exit 1'
  run secrets
  [ "$status" -eq 1 ]
  [ -z "$(ls -A "$P/opt/crm-acc")" ]
  no_done
  rm "$BATS_TEST_TMPDIR/bin/openssl"
  run secrets
  [ "$status" -eq 0 ]
}

# --- keycloak.sh

keycloak() { PATH="$SCRIPT_PATH" /bin/sh "$VM/keycloak.sh" "${1-$REPO}"; }
keycloak_env() {
  mkdir -p "$P/opt/crm-acc" "$P/opt/keycloak-acc"
  printf 'CRM_OIDC_CLIENT_SECRET=Crm-made-up-1\n' >"$ENVFILE"
  printf "KEYCLOAK_ADMIN_PASSWORD='Kc+made/up=2'\nKC_DB_PASSWORD=x\n" >"$P/opt/keycloak-acc/.env"
  # Records what the container would get.
  stub docker <<'STUB'
#!/bin/sh
PATH=/usr/bin:/bin
echo "docker $*" >>"$STUB_DIR/argv.log"
echo "docker $*" >>"$STUB_DIR/docker.log"
case $1 in
  inspect) echo keycloak-image@sha256:1 ;;
  run)
    cat >"$STUB_DIR/stdin"
    printf '%s %s' "$KEYCLOAK_ADMIN_PASSWORD" "$CRM_OIDC_CLIENT_SECRET" >"$STUB_DIR/passed"
    exit "$(cat "$STUB_DIR/rc_run" 2>/dev/null || echo 0)"
    ;;
esac
STUB
}

@test "keycloak runs crm-realm.sh beside Keycloak, in its image, and ends with DONE" {
  keycloak_env
  run keycloak
  [ "$status" -eq 0 ]
  [ "$(last_line)" = DONE ]
  cmp "$REPO/crm/crm-realm.sh" "$STUB_DIR/stdin"
  [ "$(cat "$STUB_DIR/passed")" = 'Kc+made/up=2 Crm-made-up-1' ]
  grep -q '^docker run .*--network edge .*keycloak-image@sha256:1 ' "$STUB_DIR/docker.log"
  # Never in, or on, Keycloak's own container.
  absent -E '^docker (exec|restart|stop)' "$STUB_DIR/docker.log"
}

@test "keycloak uses the addresses of compose.yml" {
  keycloak_env
  keycloak
  local name
  for name in CRM_URL CRM_HOME_URL; do
    grep -q -- "-e $name=$(sed -n "s/^      $name: //p" "$VM/../compose.yml") " "$STUB_DIR/docker.log"
  done
}

@test "keycloak shows no secret, in its output or in a process's arguments" {
  keycloak_env
  run keycloak
  local value
  for value in 'Kc+made/up=2' Crm-made-up-1; do
    absent -F -- "$value" <<<"$output"
    absent -F -- "$value" "$STUB_DIR/argv.log"
  done
}

@test "keycloak changes nothing without the checkout or a secret, and fails when the script does" {
  keycloak_env
  run keycloak "$BATS_TEST_TMPDIR/nowhere"
  [ "$status" -eq 1 ]
  : >"$P/opt/keycloak-acc/.env"
  run keycloak
  [ "$status" -eq 1 ]
  [[ $output == *KEYCLOAK_ADMIN_PASSWORD*'othing was changed'* ]]
  [ ! -e "$STUB_DIR/docker.log" ]
  keycloak_env
  echo 1 >"$STUB_DIR/rc_run"
  run keycloak
  [ "$status" -eq 1 ]
  no_done
}

# --- restore.sh: what it refuses. That it restores is in end-to-end.sh.

restore() { CRACC_ROOT="$P/opt/crm-acc" PATH="$SCRIPT_PATH" /bin/sh "$VM/restore.sh" "$@"; }

@test "restore touches nothing without the hold file, a file, or a sound archive" {
  local root=$P/opt/crm-acc rel=0123456789ab b=20261230T100000Z-before-0123456789ab
  stub docker <<<'echo "docker $*" >>"$STUB_DIR/docker.log"'
  mkdir -p "$root/releases/$rel" "$root/backups" "$BATS_TEST_TMPDIR/f/data"
  echo x >"$root/releases/$rel/compose.yml"
  echo x >"$root/.env"
  echo x >"$root/backups/$b.dump"
  echo x >"$BATS_TEST_TMPDIR/f/data/other"
  tar -czf "$root/backups/$b.files.tar.gz" -C "$BATS_TEST_TMPDIR/f" data
  run restore "$rel" "$b.dump"
  [ "$status" -eq 1 ]
  [[ $output == *hold*'othing was changed'* ]]
  echo test >"$root/hold"
  run restore "$rel" "$b.dump" # no config-internal.php in it
  [ "$status" -eq 1 ]
  [[ $output == *config-internal.php* ]]
  echo cut >"$root/backups/$b.files.tar.gz"
  run restore "$rel" "$b.dump"
  [ "$status" -eq 1 ]
  rm "$root/backups/$b.files.tar.gz"
  run restore "$rel" "$b.dump"
  [ "$status" -eq 1 ]
  run restore ../x "$b.dump"
  [ "$status" -eq 1 ]
  run restore "$rel" "../backups/$b.dump"
  [ "$status" -eq 1 ]
  run restore "$rel"
  [ "$status" -eq 1 ]
  [ ! -e "$STUB_DIR/docker.log" ]
}

# --- site.sh

site() { PATH="$SCRIPT_PATH" /bin/sh "$VM/site.sh" "${1-$REPO}"; }
docker_calls() { cat "$STUB_DIR/docker.log" 2>/dev/null || true; }
NEW() { echo "$REPO/deployment/crm-acc/crm-acc.caddy"; }
VALIDATE='docker exec cprmv-acc-caddy-1 caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile'
RELOAD='docker exec cprmv-acc-caddy-1 caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile'
VERDICT='docker exec cprmv-acc-caddy-1 sh -c VERDICT'
SCRATCH='docker exec -i cprmv-acc-caddy-1 sh -c SCRATCH'
untouched() {
  [ ! -e "$SITE" ]
  [ ! -e "$DIR/static" ]
}

@test "site places the files, validates, reloads, checks the site and ends with DONE" {
  run site
  [ "$status" -eq 0 ]
  [ "$(last_line)" = DONE ]
  cmp "$(NEW)" "$SITE"
  cmp "$REPO/deployment/vm/caddy/static/crm/acc/.well-known/security.txt" "$DIR/static/.well-known/security.txt"
  cmp "$REPO/deployment/vm/caddy/static/gpg.asc" "$DIR/static/gpg.asc"
  local f
  for f in "$SITE" "$DIR/static/.well-known/security.txt" "$DIR/static/gpg.asc"; do
    [ "$(mode "$f")" = 644 ]
  done
  for f in "$DIR/static" "$DIR/static/.well-known"; do [ "$(mode "$f")" = 755 ]; done
  absent cracc-caddy-exit <<<"$output"
  printf '%s\n%s\n%s\n%s\n' "$VERDICT" "$SCRATCH" "$VALIDATE" "$RELOAD" |
    cmp - "$STUB_DIR/docker.log"
  # The new file is validated in the scratch copy before it is at its live path.
  [ ! -e "$STUB_DIR/site_at_scratch_1" ]
  cmp "$(NEW)" "$STUB_DIR/scratch_stdin"
  [ "$(grep -c '^timeout 60 docker exec ' "$STUB_DIR/argv.log")" -eq 4 ]
  cmp "$(NEW)" "$STUB_DIR/site_at_reload_1"
  absent -E -- ' -k | --insecure' "$STUB_DIR/curl.log"
  [ "$(ls -A "$P/etc/caddy/sites.d" | tr '\n' ' ')" = 'crm-acc crm-acc.caddy ' ]
}

@test "site can be run again" {
  site
  run site
  [ "$status" -eq 0 ]
  cmp "$(NEW)" "$SITE"
}

@test "site needs the checkout and every source file" {
  run site ''
  [ "$status" -eq 1 ]
  [[ $output == *usage* ]]
  run site "$BATS_TEST_TMPDIR/nowhere"
  [ "$status" -eq 1 ]
  [[ $output == *'no '*'/crm-acc.caddy'* ]]
  untouched
  no_done
  [ -z "$(docker_calls)" ]
}

@test "site changes nothing when someone else's file makes the configuration invalid" {
  echo previous >"$SITE"
  touch "$STUB_DIR/fail_validate_1" "$STUB_DIR/fail_scratch_1"
  echo 'Error: bad header' >"$STUB_DIR/caddy_output"
  run site
  [ "$status" -eq 1 ]
  [[ $output == *'Error: bad header'* ]]
  [[ $output == *'othing was changed'* ]]
  [ "$(cat "$SITE")" = previous ]
  [ ! -e "$DIR/static" ]
  absent cracc-caddy-exit <<<"$output"
  printf '%s\n%s\n' "$VERDICT" "$SCRATCH" | cmp - "$STUB_DIR/docker.log"
  no_done
}

@test "site changes nothing when the new file does not validate in the scratch copy" {
  touch "$STUB_DIR/fail_scratch_1"
  echo 'Error: x' >"$STUB_DIR/caddy_output"
  run site
  [ "$status" -eq 1 ]
  [[ $output == *'new site file'*'othing was changed'* ]]
  untouched
  no_done
}

@test "site replaces its own file when that is what makes the configuration invalid" {
  echo 'broken {' >"$SITE"
  touch "$STUB_DIR/fail_validate_1"
  run site
  [ "$status" -eq 0 ]
  [ "$(last_line)" = DONE ]
  cmp "$(NEW)" "$SITE"
}

@test "site does not put an invalid file of its own back" {
  echo 'broken {' >"$SITE"
  touch "$STUB_DIR/fail_validate_1" "$STUB_DIR/fail_validate_2"
  run site
  [ "$status" -eq 1 ]
  [ ! -e "$SITE" ]
  no_done
}

@test "site changes nothing when the CRM is open, down, or without IOU's sign-in" {
  local code
  for code in 200 000 500; do
    echo "$code" >"$STUB_DIR/code_local"
    run site
    [ "$status" -eq 1 ]
    [[ $output == *"$code"*'othing was changed'* ]]
  done
  rm "$STUB_DIR/code_local"
  touch "$STUB_DIR/login_view_missing"
  run site
  [ "$status" -eq 1 ]
  [[ $output == *'sign-in page'*'othing was changed'* ]]
  untouched
  [ -z "$(docker_calls)" ]
  no_done
}

@test "site stops, and changes nothing, when the first validate is no verdict of Caddy" {
  echo 'broken {' >"$SITE"
  local rc
  # 124: timed out; 125 to 127: docker exec; 137: killed.
  for rc in 124 125 126 127 137; do
    rm -f "$STUB_DIR/n_validate" "$STUB_DIR/docker.log"
    touch "$STUB_DIR/fail_validate_1"
    echo "$rc" >"$STUB_DIR/rc_validate_1"
    run site
    [ "$status" -eq 1 ]
    [[ $output == *'othing was changed'* ]]
    [ "$(docker_calls)" = "$VERDICT" ]
    [ "$(cat "$SITE")" = 'broken {' ]
  done
  # Caddy ran, but was killed, could not start, or did something unknown.
  rm "$STUB_DIR/rc_validate_1"
  for rc in 2 126 127 137; do
    rm -f "$STUB_DIR/n_validate" "$STUB_DIR/docker.log"
    echo "$rc" >"$STUB_DIR/rc_caddy"
    run site
    [ "$status" -eq 1 ]
    [[ $output == *"$rc"*'othing was changed'* ]]
    [ "$(docker_calls)" = "$VERDICT" ]
    [ "$(cat "$SITE")" = 'broken {' ]
  done
  [ ! -e "$DIR/static" ]
  no_done
}

@test "site stops when docker itself refuses the first validate, whatever it says" {
  echo 'broken {' >"$SITE"
  touch "$STUB_DIR/fail_validate_1"
  echo 1 >"$STUB_DIR/rc_validate_1"
  local message
  for message in 'Error response from daemon: container x is not running' \
    'Cannot connect to the Docker daemon at unix:///var/run/docker.sock.' \
    'failed to connect to the docker API at unix:///var/run/docker.sock; check if the path is correct' \
    'error during connect: Get "http://x": EOF' 'some message of a later Docker'; do
    rm -f "$STUB_DIR/n_validate" "$STUB_DIR/docker.log"
    echo "$message" >"$STUB_DIR/caddy_output"
    run site
    [ "$status" -eq 1 ]
    [[ $output == *"${message%% *}"*'othing was changed'* ]]
    [ "$(docker_calls)" = "$VERDICT" ]
    [ "$(cat "$SITE")" = 'broken {' ]
  done
  no_done
}

@test "site treats a docker exec that times out as a failed step" {
  echo previous >"$SITE"
  # 1 live validate, 2 scratch, 3 validate of the placed file, 4 reload
  touch "$STUB_DIR/timeout_4"
  run site
  [ "$status" -eq 1 ]
  [[ $output == *'timed out'* ]]
  [ "$(cat "$SITE")" = previous ]
  no_done
  rm "$STUB_DIR/timeout_4" "$STUB_DIR/n_timeout"
  touch "$STUB_DIR/timeout_2"
  run site
  [ "$status" -eq 1 ]
  [ "$(cat "$SITE")" = previous ]
  no_done
}

@test "site removes the new file when it does not validate, without a reload" {
  touch "$STUB_DIR/fail_validate_2"
  echo 'Error: x' >"$STUB_DIR/caddy_output"
  run site
  [ "$status" -eq 1 ]
  [ ! -e "$SITE" ]
  absent reload "$STUB_DIR/docker.log"
  [ "$(ls -A "$P/etc/caddy/sites.d")" = crm-acc ]
  absent https:// "$STUB_DIR/curl.log"
  no_done
}

@test "site puts the previous file back when the new one does not validate" {
  echo previous >"$SITE"
  touch "$STUB_DIR/fail_validate_2"
  run site
  [ "$status" -eq 1 ]
  [ "$(cat "$SITE")" = previous ]
  [ "$(mode "$SITE")" = 644 ]
  absent reload "$STUB_DIR/docker.log"
  no_done
}

@test "site restores and reloads the previous file when the reload fails" {
  echo previous >"$SITE"
  touch "$STUB_DIR/fail_reload_1"
  echo 'Error: x' >"$STUB_DIR/caddy_output"
  run site
  [ "$status" -eq 1 ]
  [ "$(cat "$SITE")" = previous ]
  printf '%s\n%s\n%s\n%s\n%s\n%s\n' "$VERDICT" "$SCRATCH" "$VALIDATE" "$RELOAD" "$VALIDATE" "$RELOAD" |
    cmp - "$STUB_DIR/docker.log"
  [ "$(cat "$STUB_DIR/site_at_reload_2")" = previous ]
  no_done
}

@test "site does not reload a restored configuration that does not validate" {
  touch "$STUB_DIR/fail_reload_1" "$STUB_DIR/fail_validate_3"
  run site
  [ "$status" -eq 1 ]
  [ ! -e "$SITE" ]
  [ "$(grep -c ' reload ' "$STUB_DIR/docker.log")" -eq 1 ]
  no_done
}

@test "site puts the previous file back when it is stopped before the reload" {
  echo previous >"$SITE"
  touch "$STUB_DIR/term_at_validate_2"
  PATH="$SCRIPT_PATH" run /bin/sh -c 'echo $$ >"$STUB_DIR/script.pid"; exec /bin/sh "$1" "$2"' _ "$VM/site.sh" "$REPO"
  [ "$status" -eq 1 ]
  [ "$(grep -c ' validate \| VERDICT' "$STUB_DIR/docker.log")" -eq 2 ]
  [[ $output == *'is back'* ]]
  [ "$(cat "$SITE")" = previous ]
  absent reload "$STUB_DIR/docker.log"
  no_done
}

@test "site waits for the certificate" {
  printf '000\n000\n401\n' >"$STUB_DIR/code_site"
  run site
  [ "$status" -eq 0 ]
  [ "$(grep -c 'https://.*/api/v1/Account' "$STUB_DIR/curl.log")" -eq 3 ]
}

@test "site fails after about 60 seconds, and leaves the site, when it does not answer 401" {
  echo 200 >"$STUB_DIR/code_site"
  run site
  [ "$status" -eq 1 ]
  [[ $output == *'is loaded'*'200'* ]]
  [[ $output == *'again is safe'* ]]
  cmp "$(NEW)" "$SITE"
  [ "$(cat "$STUB_DIR/clock")" -ge 55 ]
  [ "$(cat "$STUB_DIR/clock")" -le 75 ]
  no_done
}

@test "site fails when security.txt is not served" {
  echo 404 >"$STUB_DIR/code_security"
  run site
  [ "$status" -eq 1 ]
  [[ $output == *'is loaded'*'security.txt'*'404'* ]]
  cmp "$(NEW)" "$SITE"
  no_done
}
