#!/usr/bin/env bats
# Tests for deployment/operaton-acc/vm/: the scripts for the steps on a VM
# without SSH (#547). OPACC_PREFIX puts every path under a temporary directory.
# docker, curl, sleep and date are stubs. The scripts run with a PATH that holds
# the stubs and a wrapper for every other executable, so that every argument of
# every process they start ends up in $STUB_DIR/argv.log.
# The passwords below are made up for these tests.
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
  export OPACC_PREFIX="$BATS_TEST_TMPDIR/root"
  P=$OPACC_PREFIX
  ENVFILE=$P/opt/operaton-acc/.env
  DIR=$P/etc/caddy/sites.d/operaton-acc
  READER=$DIR/public-reader
  SITE=$P/etc/caddy/sites.d/operaton-acc.caddy
  mkdir -p "$STUB_DIR" "$BATS_TEST_TMPDIR/bin"
  make_stubs
  SCRIPT_PATH="$BATS_TEST_TMPDIR/bin:$WRAP"

  ADMIN_PW='Adm+in/fake=1_-not-a-real-one'
  DB_PW='Db+fake/2=x_-not-a-real-one'
  RBA_PW='Rba+fake/3=x_-not-a-real-one'
  LDE_PW='Lde+fake/4=x_-not-a-real-one'
  READER_PW='Read+fake/5=x_-not-a-real-one'
  TOKEN=$(printf 'publicReader:%s' "$READER_PW" | base64 | tr -d '\n')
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
site=$OPACC_PREFIX/etc/caddy/sites.d/operaton-acc.caddy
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
  # used up while there are more), else what a healthy engine answers. What it
  # reads with -K - goes to curl_stdin.
  stub curl <<'STUB'
#!/bin/sh
PATH=/usr/bin:/bin
echo "curl $*" >>"$STUB_DIR/argv.log"
echo "curl $*" >>"$STUB_DIR/curl.log"
case $* in
  *'demo:demo'*) what=demo code=401 ;;
  *'-K -'*) what=admin code=200; cat >>"$STUB_DIR/curl_stdin" ;;
  */deployment/count) what=count code=200 ;;
  *http://127.0.0.1:8082/*/version) what=anon code=401 ;;
  *https://*/version) what=version code=401 ;;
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

no_secret_in() { # no_secret_in FILE
  local s
  for s in "$ADMIN_PW" "$DB_PW" "$RBA_PW" "$LDE_PW" "$READER_PW" "$TOKEN"; do
    absent -F -- "$s" "$1"
  done
}
no_secret_shown() { # neither in the output nor in any process's arguments
  printf '%s\n' "$output" >"$BATS_TEST_TMPDIR/output"
  no_secret_in "$BATS_TEST_TMPDIR/output"
  touch "$STUB_DIR/argv.log"
  no_secret_in "$STUB_DIR/argv.log"
}

# --- secrets.sh

secrets() { # secrets [env args...]
  (
    export OPERATON_ADMIN_PASSWORD="$ADMIN_PW" OPERATON_DB_PASSWORD="$DB_PW" \
      PUBLIC_READER_PASSWORD="$READER_PW"
    env "$@" PATH="$SCRIPT_PATH" /bin/sh "$VM/secrets.sh"
  )
}

@test "secrets writes .env and the reader file, 0600, and ends with DONE" {
  run secrets
  [ "$status" -eq 0 ]
  [ "$(last_line)" = DONE ]
  printf 'OPERATON_ADMIN_PASSWORD=%s\nOPERATON_DB_PASSWORD=%s\n' "$ADMIN_PW" "$DB_PW" |
    cmp - "$ENVFILE"
  printf 'header_up Authorization "Basic %s"\n' "$TOKEN" | cmp - "$READER"
  sed 's/.*"Basic \(.*\)"$/\1/' "$READER" | base64 -d >"$BATS_TEST_TMPDIR/decoded"
  printf 'publicReader:%s' "$READER_PW" | cmp - "$BATS_TEST_TMPDIR/decoded"
  [ "$(mode "$ENVFILE")" = 600 ]
  [ "$(mode "$READER")" = 600 ]
  [ "$(mode "$P/opt/operaton-acc")" = 755 ]
  [ "$(mode "$DIR")" = 755 ]
  [ "$(mode "$P/etc/caddy/sites.d")" = 755 ]
  [ "$(ls -A "$DIR")" = public-reader ]
  [ "$(ls -A "$P/opt/operaton-acc")" = .env ]
}

@test "secrets shows no secret, in its output or in a process's arguments" {
  run secrets
  [ "$status" -eq 0 ]
  grep -q '^base64' "$STUB_DIR/argv.log"
  no_secret_shown
}

@test "secrets names a missing or empty variable and writes nothing" {
  local v
  for v in OPERATON_ADMIN_PASSWORD OPERATON_DB_PASSWORD PUBLIC_READER_PASSWORD; do
    run secrets "$v="
    [ "$status" -ne 0 ]
    [[ $output == *"$v"* ]]
    run secrets -u "$v"
    [ "$status" -ne 0 ]
    [[ $output == *"$v"* ]]
    no_done
    no_secret_shown
    [ ! -e "$P" ]
  done
}

@test "secrets refuses a password that .env or JSON would read differently" {
  local bad
  for bad in 'a$b' 'a"b' "a'b" 'a\b' 'a b' 'a#b' $'a\nb' $'a\xc3\xa9b'; do
    run secrets "OPERATON_DB_PASSWORD=$bad"
    [ "$status" -ne 0 ]
    [[ $output == *OPERATON_DB_PASSWORD* ]]
    [[ $output != *"$bad"* ]]
    no_done
    [ ! -e "$P" ]
  done
}

@test "secrets refuses an existing .env and changes nothing" {
  mkdir -p "$P/opt/operaton-acc" "$DIR"
  echo old >"$ENVFILE"
  run secrets
  [ "$status" -ne 0 ]
  [[ $output == *'already done'* ]]
  no_done
  [ "$(cat "$ENVFILE")" = old ]
  [ ! -e "$READER" ]
  echo old-reader >"$READER"
  run secrets
  [ "$status" -ne 0 ]
  [ "$(cat "$READER")" = old-reader ]
  no_secret_shown
}

@test "secrets can be run again after a run that stopped before .env" {
  mkdir -p "$DIR"
  echo partial >"$READER"
  run secrets
  [ "$status" -eq 0 ]
  grep -qF "$TOKEN" "$READER"
  [ -f "$ENVFILE" ]
}

@test "secrets that cannot write .env leaves no .env and no temporary file" {
  stub mv <<'STUB'
#!/bin/sh
PATH=/usr/bin:/bin
for last in "$@"; do :; done
case $last in */.env) exit 1 ;; esac
exec /bin/mv "$@"
STUB
  run secrets
  [ "$status" -ne 0 ]
  no_done
  [ -f "$READER" ]
  [ -z "$(ls -A "$P/opt/operaton-acc")" ]
}

@test "secrets refuses when the reader file is a directory" {
  mkdir -p "$READER"
  run secrets
  [ "$status" -ne 0 ]
  [[ $output == *'public-reader is a directory'* ]]
  no_done
  [ ! -e "$ENVFILE" ]
  [ -z "$(ls -A "$READER")" ]
}

@test "secrets and accounts refuse a password shorter than 24 characters" {
  fake_checkout
  local short=abcdefghij0123456789xyz v
  [ "${#short}" -eq 23 ]
  for v in OPERATON_ADMIN_PASSWORD OPERATON_DB_PASSWORD PUBLIC_READER_PASSWORD; do
    run secrets "$v=$short"
    [ "$status" -eq 1 ]
    [[ $output == *"$v"*'24'* ]]
    [[ $output != *"$short"* ]]
    no_done
    [ ! -e "$P" ]
  done
  for v in OPERATON_ADMIN_PASSWORD PW_RBABACKENDACC PW_LDEBACKENDACC PUBLIC_READER_PASSWORD; do
    run accounts "$v=demo"
    [ "$status" -eq 1 ]
    [[ $output == *"$v"*'24'* ]]
    no_done
  done
  [ ! -e "$STUB_DIR/provision.env" ]
  run secrets "OPERATON_DB_PASSWORD=${short}4"
  [ "$status" -eq 0 ]
}

@test "secrets removes temporary files an earlier run left, also when it refuses" {
  mkdir -p "$P/opt/operaton-acc" "$DIR"
  echo left >"$DIR/.reader.tmp.abc123"
  echo left >"$P/opt/operaton-acc/.env.tmp.abc123"
  echo old >"$ENVFILE"
  run secrets
  [ "$status" -eq 1 ]
  [ ! -e "$DIR/.reader.tmp.abc123" ]
  [ ! -e "$P/opt/operaton-acc/.env.tmp.abc123" ]
  [ "$(cat "$ENVFILE")" = old ]
}

@test "secrets gives .env the owner of /opt/operaton-acc" {
  mkdir -p "$P/opt/operaton-acc"
  chown 1234:1235 "$P/opt/operaton-acc"
  run secrets
  [ "$status" -eq 0 ]
  [ "$(stat -c %u:%g "$ENVFILE")" = 1234:1235 ]
  [ "$(mode "$ENVFILE")" = 600 ]
}

@test "secrets widens no existing directory" {
  mkdir -p "$P/opt/operaton-acc" "$DIR"
  chmod 0700 "$P/opt/operaton-acc" "$DIR"
  run secrets
  [ "$status" -eq 0 ]
  [ "$(mode "$P/opt/operaton-acc")" = 700 ]
  [ "$(mode "$DIR")" = 700 ]
}

# --- accounts.sh

fake_checkout() { # a checkout whose provision-accounts.sh records what it got
  CHECKOUT=$BATS_TEST_TMPDIR/checkout
  mkdir -p "$CHECKOUT/deployment/vm/operaton"
  cat >"$CHECKOUT/deployment/vm/operaton/provision-accounts.sh" <<'FAKE'
env | grep -E '^(OPERATON_|SERVICE_ACCOUNTS|EXISTING_|PW_|PUBLIC_)' | sort >"$STUB_DIR/provision.env"
cat "$STUB_DIR/provision.out" 2>/dev/null || echo 'provision-accounts: done'
exit "$(cat "$STUB_DIR/provision.rc" 2>/dev/null || echo 0)"
FAKE
}

accounts() { # accounts [env args...]
  (
    export OPERATON_ADMIN_PASSWORD="$ADMIN_PW" PW_RBABACKENDACC="$RBA_PW" \
      PW_LDEBACKENDACC="$LDE_PW" PUBLIC_READER_PASSWORD="$READER_PW" \
      EXISTING_ADMIN_MEMBERS=someone
    env "$@" PATH="$SCRIPT_PATH" /bin/sh "$VM/accounts.sh" "$CHECKOUT"
  )
}

@test "accounts provisions the two ACC backends on 127.0.0.1:8082 and ends with DONE" {
  fake_checkout
  run accounts
  [ "$status" -eq 0 ]
  [ "$(last_line)" = DONE ]
  [[ $output == *'provision-accounts: done'* ]]
  local got=$STUB_DIR/provision.env
  grep -qx 'SERVICE_ACCOUNTS=rbaBackendAcc ldeBackendAcc' "$got"
  grep -qx 'OPERATON_URL=http://127.0.0.1:8082/engine-rest' "$got"
  grep -qx 'OPERATON_ADMIN_USER=demo' "$got"
  grep -qx 'EXISTING_ADMIN_MEMBERS=' "$got"
  grep -qxF "OPERATON_ADMIN_PASSWORD=$ADMIN_PW" "$got"
  grep -qxF "PW_RBABACKENDACC=$RBA_PW" "$got"
  grep -qxF "PW_LDEBACKENDACC=$LDE_PW" "$got"
  grep -qxF "PUBLIC_READER_PASSWORD=$READER_PW" "$got"
  grep -q -- '-u demo:demo http://127.0.0.1:8082/engine-rest/version$' "$STUB_DIR/curl.log"
  [ "$(grep -vc -- ' -u \| -K - ' "$STUB_DIR/curl.log")" -eq 1 ]
  no_secret_shown
}

@test "accounts names a missing or empty variable and provisions nothing" {
  fake_checkout
  local v
  for v in OPERATON_ADMIN_PASSWORD PW_RBABACKENDACC PW_LDEBACKENDACC PUBLIC_READER_PASSWORD; do
    run accounts "$v="
    [ "$status" -ne 0 ]
    [[ $output == *"$v"* ]]
    run accounts -u "$v"
    [ "$status" -ne 0 ]
    [[ $output == *"$v"* ]]
    no_done
    no_secret_shown
  done
  run accounts 'PW_LDEBACKENDACC=a"b'
  [ "$status" -ne 0 ]
  [[ $output == *PW_LDEBACKENDACC* ]]
  [ ! -e "$STUB_DIR/provision.env" ]
}

@test "accounts masks every password in the output and keeps the exit code" {
  fake_checkout
  printf 'body: %s %s\n%s%s and %s\n' "$ADMIN_PW" "$RBA_PW" "$LDE_PW" "$LDE_PW" "$READER_PW" \
    >"$STUB_DIR/provision.out"
  echo 3 >"$STUB_DIR/provision.rc"
  run accounts
  [ "$status" -eq 3 ]
  [[ $output == *'body: *** ***'* ]]
  [[ $output == *'****** and ***'* ]]
  no_done
  [ ! -e "$STUB_DIR/curl.log" ]
  no_secret_shown
}

@test "accounts masks the longer of two passwords first when one holds the other" {
  fake_checkout
  local short=fake-password-of-24-chars
  echo "x $short-LONGTAIL y" >"$STUB_DIR/provision.out"
  run accounts "PW_RBABACKENDACC=$short" "PW_LDEBACKENDACC=$short-LONGTAIL"
  [ "$status" -eq 0 ]
  [[ $output == *'x *** y'* ]]
}

@test "accounts fails when demo still has the password demo" {
  fake_checkout
  echo 200 >"$STUB_DIR/code_demo"
  run accounts
  [ "$status" -eq 1 ]
  [[ $output == *'demo'*'200'* ]]
  no_done
}

@test "accounts fails when the engine answers without a login, or not at all" {
  fake_checkout
  local code
  for code in 200 000; do
    echo "$code" >"$STUB_DIR/code_anon"
    run accounts
    [ "$status" -eq 1 ]
    [[ $output == *'without a login'*"$code"* ]]
    no_done
  done
}

@test "accounts logs in with the admin password once, right after the demo:demo check" {
  fake_checkout
  run accounts
  [ "$status" -eq 0 ]
  [ "$(last_line)" = DONE ]
  [ "$(grep -c -- '-K - ' "$STUB_DIR/curl.log")" -eq 1 ]
  grep -A 1 -- 'demo:demo' "$STUB_DIR/curl.log" | tail -n 1 | grep -q -- '-K - '
  [ "$(cat "$STUB_DIR/curl_stdin")" = "user = \"demo:$ADMIN_PW\"" ]
  absent '^sleep' "$STUB_DIR/argv.log"
  no_secret_shown
}

@test "accounts fails at once, naming the login lock settings, when the right password is refused" {
  fake_checkout
  echo 401 >"$STUB_DIR/code_admin"
  run accounts
  [ "$status" -eq 1 ]
  [[ $output == *'right password'*'loginMaxAttempts'*'loginDelayBase'* ]]
  [ "$(grep -c -- '-K - ' "$STUB_DIR/curl.log")" -eq 1 ]
  absent '^sleep' "$STUB_DIR/argv.log"
  no_done
  no_secret_shown
}

@test "accounts says only that provisioning failed, and with which exit code" {
  fake_checkout
  echo 1 >"$STUB_DIR/provision.rc"
  run accounts
  [ "$status" -eq 1 ]
  [[ $output == *'provision-accounts.sh failed (exit 1)' ]]
  no_done
}

@test "accounts needs the checkout" {
  CHECKOUT=$BATS_TEST_TMPDIR/nowhere
  run accounts
  [ "$status" -ne 0 ]
  [[ $output == *provision-accounts.sh* ]]
  no_done
}

# --- site.sh

reader_file() {
  mkdir -p "$DIR"
  printf 'header_up Authorization "Basic %s"\n' "$TOKEN" >"$READER"
}
site() { PATH="$SCRIPT_PATH" /bin/sh "$VM/site.sh" "${1-$REPO}"; }
docker_calls() { cat "$STUB_DIR/docker.log" 2>/dev/null || true; }
NEW() { echo "$REPO/deployment/operaton-acc/operaton-acc.caddy"; }
VALIDATE='docker exec cprmv-acc-caddy-1 caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile'
RELOAD='docker exec cprmv-acc-caddy-1 caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile'
VERDICT='docker exec cprmv-acc-caddy-1 sh -c VERDICT'
SCRATCH='docker exec -i cprmv-acc-caddy-1 sh -c SCRATCH'
untouched() {
  [ ! -e "$SITE" ]
  [ ! -e "$DIR/static" ]
}

@test "site places the files, validates, reloads, checks the site and ends with DONE" {
  reader_file
  run site
  [ "$status" -eq 0 ]
  [ "$(last_line)" = DONE ]
  cmp "$(NEW)" "$SITE"
  cmp "$REPO/deployment/vm/caddy/static/operaton/acc/.well-known/security.txt" "$DIR/static/.well-known/security.txt"
  cmp "$REPO/deployment/vm/caddy/static/gpg.asc" "$DIR/static/gpg.asc"
  local f
  for f in "$SITE" "$DIR/static/.well-known/security.txt" "$DIR/static/gpg.asc"; do
    [ "$(mode "$f")" = 644 ]
  done
  for f in "$DIR/static" "$DIR/static/.well-known"; do [ "$(mode "$f")" = 755 ]; done
  absent opacc-caddy-exit <<<"$output"
  printf '%s\n%s\n%s\n%s\n' "$VERDICT" "$SCRATCH" "$VALIDATE" "$RELOAD" |
    cmp - "$STUB_DIR/docker.log"
  # The new file is validated in the scratch copy before it is at its live path.
  [ ! -e "$STUB_DIR/site_at_scratch_1" ]
  cmp "$(NEW)" "$STUB_DIR/scratch_stdin"
  [ "$(grep -c '^timeout 60 docker exec ' "$STUB_DIR/argv.log")" -eq 4 ]
  cmp "$(NEW)" "$STUB_DIR/site_at_reload_1"
  grep -q -- '--resolve acc.operaton.open-regels.nl:443:127.0.0.1 .*https://acc.operaton.open-regels.nl/engine-rest/deployment/count$' "$STUB_DIR/curl.log"
  grep -q 'https://acc.operaton.open-regels.nl/engine-rest/version$' "$STUB_DIR/curl.log"
  absent -E -- ' -k | --insecure' "$STUB_DIR/curl.log"
  [ "$(ls -A "$P/etc/caddy/sites.d" | tr '\n' ' ')" = 'operaton-acc operaton-acc.caddy ' ]
  no_secret_shown
}

@test "site can be run again" {
  reader_file
  site
  run site
  [ "$status" -eq 0 ]
  cmp "$(NEW)" "$SITE"
}

@test "site refuses a missing, empty or directory reader file and changes nothing" {
  run site
  [ "$status" -ne 0 ]
  [[ $output == *public-reader* ]]
  untouched
  mkdir -p "$DIR"
  : >"$READER"
  run site
  [ "$status" -ne 0 ]
  untouched
  rm "$READER"
  mkdir "$READER"
  run site
  [ "$status" -ne 0 ]
  untouched
  no_done
  [ -z "$(docker_calls)" ]
}

@test "site needs the checkout and every source file" {
  reader_file
  run site ''
  [ "$status" -eq 1 ]
  [[ $output == *usage* ]]
  run site "$BATS_TEST_TMPDIR/nowhere"
  [ "$status" -eq 1 ]
  [[ $output == *'no '*'/operaton-acc.caddy'* ]]
  untouched
  no_done
  [ -z "$(docker_calls)" ]
}

@test "site changes nothing when someone else's file makes the configuration invalid" {
  reader_file
  echo previous >"$SITE"
  touch "$STUB_DIR/fail_validate_1" "$STUB_DIR/fail_scratch_1"
  printf 'Error: bad header "Basic %s" near %s\n' "$TOKEN" "$TOKEN" >"$STUB_DIR/caddy_output"
  run site
  [ "$status" -eq 1 ]
  [[ $output == *'Error: bad header'*'***'* ]]
  [[ $output == *'othing was changed'* ]]
  [ "$(cat "$SITE")" = previous ]
  [ ! -e "$DIR/static" ]
  absent opacc-caddy-exit <<<"$output"
  printf '%s\n%s\n' "$VERDICT" "$SCRATCH" | cmp - "$STUB_DIR/docker.log"
  no_done
  no_secret_shown
}

@test "site changes nothing when the new file does not validate in the scratch copy" {
  reader_file
  touch "$STUB_DIR/fail_scratch_1"
  echo "Error: $TOKEN" >"$STUB_DIR/caddy_output"
  run site
  [ "$status" -eq 1 ]
  [[ $output == *'new site file'*'othing was changed'* ]]
  untouched
  no_done
  no_secret_shown
}

@test "site replaces its own file when that is what makes the configuration invalid" {
  reader_file
  echo 'broken {' >"$SITE"
  touch "$STUB_DIR/fail_validate_1"
  run site
  [ "$status" -eq 0 ]
  [ "$(last_line)" = DONE ]
  cmp "$(NEW)" "$SITE"
}

@test "site does not put an invalid file of its own back" {
  reader_file
  echo 'broken {' >"$SITE"
  touch "$STUB_DIR/fail_validate_1" "$STUB_DIR/fail_validate_2"
  run site
  [ "$status" -eq 1 ]
  [ ! -e "$SITE" ]
  no_done
}

@test "site changes nothing when demo has the password demo, or no login is needed" {
  reader_file
  local what
  for what in demo anon; do
    echo 200 >"$STUB_DIR/code_$what"
    run site
    [ "$status" -eq 1 ]
    [[ $output == *'200'*'othing was changed'* ]]
    rm "$STUB_DIR/code_$what"
  done
  echo 000 >"$STUB_DIR/code_demo"
  run site
  [ "$status" -eq 1 ]
  untouched
  [ -z "$(docker_calls)" ]
  no_done
}

@test "site sends demo no password but demo, and needs no .env" {
  reader_file
  [ ! -e "$ENVFILE" ]
  run site
  [ "$status" -eq 0 ]
  [ "$(grep -c -- ' -u ' "$STUB_DIR/curl.log")" -eq 1 ]
  grep -q -- '-u demo:demo http://127.0.0.1:8082/' "$STUB_DIR/curl.log"
  absent -- ' -K ' "$STUB_DIR/curl.log"
  absent '^sleep' "$STUB_DIR/argv.log"
}

@test "site stops, and changes nothing, when the first validate is no verdict of Caddy" {
  reader_file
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
  reader_file
  echo 'broken {' >"$SITE"
  touch "$STUB_DIR/fail_validate_1"
  echo 1 >"$STUB_DIR/rc_validate_1"
  local message
  for message in 'Error response from daemon: container x is not running' \
    'Cannot connect to the Docker daemon at unix:///var/run/docker.sock.' \
    'failed to connect to the docker API at unix:///var/run/docker.sock; check if the path is correct' \
    'error during connect: Get "http://x": EOF' "some message of a later Docker $TOKEN"; do
    rm -f "$STUB_DIR/n_validate" "$STUB_DIR/docker.log"
    echo "$message" >"$STUB_DIR/caddy_output"
    run site
    [ "$status" -eq 1 ]
    [[ $output == *"${message%% *}"*'othing was changed'* ]]
    no_secret_in /dev/stdin <<<"$output"
    [ "$(docker_calls)" = "$VERDICT" ]
    [ "$(cat "$SITE")" = 'broken {' ]
  done
  no_done
}

@test "site treats a docker exec that times out as a failed step" {
  reader_file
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
  reader_file
  touch "$STUB_DIR/fail_validate_2"
  echo "Error: $TOKEN" >"$STUB_DIR/caddy_output"
  run site
  [ "$status" -eq 1 ]
  [ ! -e "$SITE" ]
  absent reload "$STUB_DIR/docker.log"
  [ "$(ls -A "$P/etc/caddy/sites.d")" = operaton-acc ]
  absent https:// "$STUB_DIR/curl.log"
  no_done
  no_secret_shown
}

@test "site puts the previous file back when the new one does not validate" {
  reader_file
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
  reader_file
  echo previous >"$SITE"
  touch "$STUB_DIR/fail_reload_1"
  echo "Error: $TOKEN" >"$STUB_DIR/caddy_output"
  run site
  [ "$status" -eq 1 ]
  [ "$(cat "$SITE")" = previous ]
  printf '%s\n%s\n%s\n%s\n%s\n%s\n' "$VERDICT" "$SCRATCH" "$VALIDATE" "$RELOAD" "$VALIDATE" "$RELOAD" |
    cmp - "$STUB_DIR/docker.log"
  [ "$(cat "$STUB_DIR/site_at_reload_2")" = previous ]
  no_done
  no_secret_shown
}

@test "site does not reload a restored configuration that does not validate" {
  reader_file
  touch "$STUB_DIR/fail_reload_1" "$STUB_DIR/fail_validate_3"
  run site
  [ "$status" -eq 1 ]
  [ ! -e "$SITE" ]
  [ "$(grep -c ' reload ' "$STUB_DIR/docker.log")" -eq 1 ]
  no_done
}

@test "site puts the previous file back when it is stopped before the reload" {
  reader_file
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
  reader_file
  printf '000\n000\n200\n' >"$STUB_DIR/code_count"
  run site
  [ "$status" -eq 0 ]
  [ "$(grep -c deployment/count "$STUB_DIR/curl.log")" -eq 3 ]
}

@test "site fails after about 60 seconds, and leaves the site, when it does not answer 200" {
  reader_file
  echo 401 >"$STUB_DIR/code_count"
  run site
  [ "$status" -eq 1 ]
  [[ $output == *'is loaded'*'401'* ]]
  [[ $output == *'again is safe'* ]]
  cmp "$(NEW)" "$SITE"
  [ "$(cat "$STUB_DIR/clock")" -ge 55 ]
  [ "$(cat "$STUB_DIR/clock")" -le 75 ]
  no_done
}

@test "site fails when /engine-rest/version is open without a login" {
  reader_file
  echo 200 >"$STUB_DIR/code_version"
  run site
  [ "$status" -eq 1 ]
  [[ $output == *'is loaded'*'version'*'200'* ]]
  cmp "$(NEW)" "$SITE"
  no_done
}
