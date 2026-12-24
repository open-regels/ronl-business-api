#!/usr/bin/env bats
# Tests for deployment/operaton-acc/owner.sh (#547). az, curl and (for the
# wrapper on the "VM") git are stubs: nothing here reaches Azure, the VM or a
# live host. The az stub keeps the settings of the App Services and the managed
# run commands as state, and runs the script it is given. owner.sh runs with a
# PATH that holds the stubs and a wrapper for every other executable, so that
# every argument of every process it starts ends up in $STUB_DIR/argv.log.
# The passwords below are made up for these tests.
# shellcheck disable=SC2016,SC2030,SC2031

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
  OWNER="$BATS_TEST_DIRNAME/../owner.sh"
  export STUB_DIR="$BATS_TEST_TMPDIR/stub"
  export TMPDIR="$BATS_TEST_TMPDIR/tmp"
  BIN="$BATS_TEST_TMPDIR/bin"
  KEEP="$BATS_TEST_TMPDIR/keep"
  mkdir -p "$STUB_DIR" "$TMPDIR" "$BIN" "$KEEP"
  F="$KEEP/pass words" # a space, as in many a Windows profile
  LDE_BEFORE="$F.before-lde.json"
  RBA_BEFORE="$F.before-rba.json"
  NEW=https://acc.operaton.open-regels.nl/engine-rest
  LDE=ronl-linkeddata-backend-acc
  RBA=ronl-business-api-acc

  ADMIN_PW=Admin0fake0not0a0real0password00001
  DB_PW=Db0fake0not0a0real0password0000000002
  RBA_PW=Rba0fake0not0a0real0password000000003
  LDE_PW=Lde0fake0not0a0real0password000000004
  READER_PW=Reader0fake0not0a0real0password00005
  OLD_PW='Old"fake\pass&word,=5$x' # what JSON, sed and a shell would trip over
  OLD_PW_JSON='Old\"fake\\pass&word,=5$x'
  make_stubs
  write_file
  app_state "$LDE" "$(jq -n --arg pw "$OLD_PW" '{
    E2E_FIXTURES_SYNC: "https://old.example/engine-rest",
    OPERATON_BASE_URL: "https://old.example/engine-rest",
    OPERATON_PASSWORD: $pw, OPERATON_USERNAME: "oldLde",
    OTHER: "stays", CORS_ORIGIN: "https://a.example,https://b.example"}')"
  app_state "$RBA" "$(jq -n --arg pw "$OLD_PW" '{
    OPERATON_BASE_URL: "https://old.example/engine-rest",
    OPERATON_PASSWORD: $pw, OPERATON_USERNAME: "oldRba", OTHER: "stays"}')"
}

stub() { # stub NAME, the script on stdin
  cat >"$BIN/$1"
  chmod +x "$BIN/$1"
}

app_state() { # app_state APP JSON-OBJECT
  printf '%s\n' "$2" | jq -S . >"$STUB_DIR/app_$1.json"
}
state_of() { jq -S . "$STUB_DIR/app_$1.json"; }
setting() { jq -r --arg n "$2" 'if has($n) then .[$n] else "ABSENT" end' "$STUB_DIR/app_$1.json"; }

write_file() {
  printf '%s\n' "OPERATON_ADMIN_PASSWORD=$ADMIN_PW" "OPERATON_DB_PASSWORD=$DB_PW" \
    "PW_RBABACKENDACC=$RBA_PW" "PW_LDEBACKENDACC=$LDE_PW" \
    "PUBLIC_READER_PASSWORD=$READER_PW" >"$F"
}

make_stubs() {
  # az: refuses what az would refuse: an unknown command, option, app, group or
  # subscription, a missing @file. Per verb, $STUB_DIR/fail_<verb>[_N] makes
  # the (Nth) call print that file on stderr and exit 1; term_<verb> sends
  # owner.sh a TERM during it.
  stub az <<'STUB'
#!/bin/bash
PATH=/usr/bin:/bin
printf '%s\n' "az $*" >>"$STUB_DIR/argv.log"
refuse() { echo "ERROR: $*" >&2; exit 2; }
[ "${MSYS_NO_PATHCONV:-}" = 1 ] || refuse 'Git Bash would rewrite the arguments'

command=
while [ $# -gt 0 ]; do case $1 in --*) break ;; *) command+="${command:+ }$1"; shift ;; esac; done
declare -A opt=()
multi=()
while [ $# -gt 0 ]; do
  case $1 in
    --protected-parameters | --setting-names)
      opt[$1]=1; shift
      while [ $# -gt 0 ]; do case $1 in --*) break ;; *) multi+=("$1"); shift ;; esac; done ;;
    --yes | --instance-view) opt[$1]=1; shift ;;
    --subscription | --resource-group | --name | --vm-name | --query | --output | --location | \
      --script | --settings | --timeout-in-seconds) opt[$1]=$2; shift 2 ;;
    *) refuse "unrecognized arguments: $1" ;;
  esac
done
verb=${command##* }
echo "$command" >>"$STUB_DIR/az.log"
n=$(($(cat "$STUB_DIR/n_$verb" 2>/dev/null || echo 0) + 1))
echo "$n" >"$STUB_DIR/n_$verb"

content() { # the content of @file, as az reads it
  local path=${1#@}
  [ "$path" != "$1" ] || refuse 'a secret on the command line'
  if [ -e "$STUB_DIR/windows" ]; then
    case $path in W:/*) path=${path#W:} ;; *) refuse "no such file for a Windows program: $path" ;; esac
  fi
  [ -f "$path" ] || refuse "no such file: $path"
  [ "$(stat -c %a "$path")" = 600 ] || refuse "others can read $path"
  [ "$(stat -c %a "$(dirname "$path")")" = 700 ] || refuse "others can open the directory of $path"
  cat "$path"
}
out() { if [ -e "$STUB_DIR/windows" ]; then sed 's/$/\r/'; else cat; fi; }
maybe_fail() {
  local f
  if [ -e "$STUB_DIR/term_$verb" ]; then kill -TERM "$(cat "$STUB_DIR/script.pid")"; fi
  for f in "$STUB_DIR/fail_$verb" "$STUB_DIR/fail_${verb}_$n"; do
    if [ -e "$f" ]; then cat "$f" >&2; exit 1; fi
  done
}

case $command in
  webapp*)
    [ "${opt[--subscription]}" = 'PDR - C1380' ] || refuse 'subscription not found'
    case "${opt[--resource-group]}/${opt[--name]}" in
      RONL-Preproduction/ronl-linkeddata-backend-acc | rg-ronl-acc/ronl-business-api-acc) ;;
      *) refuse 'ResourceNotFound' ;;
    esac
    state=$STUB_DIR/app_${opt[--name]}.json ;;
  vm*)
    [ "${opt[--subscription]}/${opt[--resource-group]}" = 24eac314-4634-4da2-85a5-35bdce38a384/RG-CPRMV-ACC ] ||
      refuse 'ResourceNotFound'
    [ "${opt[--vm-name]:-${opt[--name]}}" = vm-cprmv-acc ] || refuse 'ResourceNotFound'
    managed=$STUB_DIR/managed_${opt[--name]:-} ;;
esac

case $command in
  'webapp config appsettings list')
    maybe_fail
    [ "${opt[--output]}" = json ] || refuse 'the stub knows json only'
    # {A: [?name=='A'] | [0].value, ...}
    names=$(printf '%s' "${opt[--query]}" | grep -oE "[A-Z0-9_]+: \[\?name=='[A-Z0-9_]+'\] \| \[0\]\.value" | cut -d: -f1)
    [ -n "$names" ] || refuse 'invalid jmespath'
    printf '%s\n' "$names" | jq -Rn --slurpfile s "$state" '[inputs | rtrimstr("\r") | {(.): $s[0][.]}] | add' | jq -S . | out ;;
  'webapp config appsettings set')
    [ "${opt[--output]}" = none ] || refuse 'this would print every setting'
    new=$(content "${opt[--settings]}") || exit 2
    printf '%s' "${opt[--settings]}" >"$STUB_DIR/settings_path"
    maybe_fail
    printf '%s' "$new" | jq -e 'type == "object" and all(.[]; type == "string")' >/dev/null || refuse 'bad settings'
    if [ -e "$STUB_DIR/set_ignores" ]; then
      new=$(printf '%s' "$new" | jq --arg n "$(cat "$STUB_DIR/set_ignores")" 'del(.[$n])')
    fi
    printf '%s' "$new" | jq -S --slurpfile s "$state" '$s[0] + .' >"$state.new" && mv "$state.new" "$state" ;;
  'webapp config appsettings delete')
    maybe_fail
    [ "${opt[--output]}" = none ] || refuse 'this would print every setting'
    for name in "${multi[@]}"; do
      jq -S --arg n "$name" 'del(.[$n])' "$state" >"$state.new" && mv "$state.new" "$state"
    done ;;
  'webapp restart')
    maybe_fail
    echo "${opt[--name]}" >>"$STUB_DIR/restarts" ;;
  'vm show')
    maybe_fail
    echo westeurope | out ;;
  'vm run-command list')
    maybe_fail
    name=$(printf '%s' "${opt[--query]}" | sed -n "s/^\[?name=='\(.*\)'\]\.name\$/\1/p")
    [ -n "$name" ] || refuse 'invalid jmespath'
    if [ -e "$STUB_DIR/managed_$name" ]; then echo "$name" | out; fi ;;
  'vm run-command create')
    [ "${opt[--location]:-}" = westeurope ] || refuse 'location is required'
    [ "${opt[--output]}" = none ] || refuse 'output'
    content "${opt[--script]}" >"$STUB_DIR/sent.sh" || exit 2
    given=()
    for p in "${multi[@]}"; do
      value=$(content "${p#*=}") || exit 2
      given+=("${p%%=*}=$value")
    done
    mkdir "$managed"
    maybe_fail
    mkdir -p "$STUB_DIR/vmtmp"
    env -i PATH="$STUB_DIR/vmbin:/usr/bin:/bin" STUB_DIR="$STUB_DIR" TMPDIR="$STUB_DIR/vmtmp" \
      "${given[@]}" bash "$STUB_DIR/sent.sh" >"$managed/output" 2>"$managed/error"
    echo $? >"$managed/exitCode" ;;
  'vm run-command show')
    maybe_fail
    [ -d "$managed" ] && [ -n "${opt[--instance-view]:-}" ] || refuse 'ResourceNotFound'
    case ${opt[--query]} in
      "instanceView.error || ''") cat "$managed/error"; echo ;;
      "join('|', [instanceView.executionState || 'none', to_string(instanceView.exitCode), instanceView.output || ''])")
        printf '%s|%s|' "$(cat "$STUB_DIR/execution_state" 2>/dev/null || echo Succeeded)" "$(cat "$managed/exitCode")"
        cat "$managed/output"; echo ;;
      *) refuse 'invalid jmespath' ;;
    esac | out ;;
  'vm run-command delete')
    [ -n "${opt[--yes]:-}" ] || refuse 'no terminal to confirm on'
    maybe_fail
    rm -r "${managed:?}" ;;
  *) refuse "'$command' is misspelled or not recognized" ;;
esac
STUB

  # git, on the "VM": the checkout is a fake one, with scripts that record what
  # they got, print vm.out and exit with vm.rc.
  mkdir "$STUB_DIR/vmbin"
  cat >"$STUB_DIR/vmbin/git" <<'STUB'
#!/bin/bash
echo "git $*" >>"$STUB_DIR/git.log"
[ ! -e "$STUB_DIR/fail_clone" ] || { echo 'fatal: unable to access' >&2; exit 128; }
for dir in "$@"; do :; done
mkdir -p "$dir/deployment/operaton-acc/vm"
for step in secrets accounts; do
  cat >"$dir/deployment/operaton-acc/vm/$step.sh" <<'FAKE'
echo "$0" >"$STUB_DIR/ran"
echo "$*" >"$STUB_DIR/ran.args"
env | grep -E '^(OPERATON_|PW_|PUBLIC_)' | sort >"$STUB_DIR/ran.env"
if [ -e "$STUB_DIR/vm.err" ]; then cat "$STUB_DIR/vm.err" >&2; fi
if [ -e "$STUB_DIR/vm.out" ]; then cat "$STUB_DIR/vm.out"; else echo DONE; fi
exit "$(cat "$STUB_DIR/vm.rc" 2>/dev/null || echo 0)"
FAKE
done
STUB
  chmod +x "$STUB_DIR/vmbin/git"

  # curl: an engine that knows the accounts in $STUB_DIR/logins, one
  # `user = "name:password"` line each. $STUB_DIR/open lets everybody in;
  # $STUB_DIR/dead does not answer.
  stub curl <<'STUB'
#!/bin/bash
PATH=/usr/bin:/bin
echo "curl $*" >>"$STUB_DIR/argv.log"
for url in "$@"; do :; done
login=
case " $* " in *' -K - '*) login=$(cat); echo "$login" >>"$STUB_DIR/curl_stdin" ;; esac
[ ! -e "$STUB_DIR/dead" ] || { printf 000; exit 7; }
answer() { printf '%s' "$1"; exit 0; }
[ ! -e "$STUB_DIR/open" ] || answer 200
if [ -n "$login" ]; then
  grep -qxF -- "$login" "$STUB_DIR/logins" || answer 401
  case $login in *'"publicReader:'*) case $url in */version) answer 403 ;; esac ;; esac
  answer 200
fi
case $url in
  https://acc.operaton.open-regels.nl/engine-rest/version) answer 401 ;;
  https://acc.operaton.open-regels.nl/engine-rest/deployment/count) answer "$(cat "$STUB_DIR/public" 2>/dev/null || echo 200)" ;;
  *) answer 404 ;;
esac
STUB
}

owner() { # bash keeps its pid through exec: the stubs can signal owner.sh
  PATH="$BIN:$WRAP" /bin/bash -c 'echo $$ >"$STUB_DIR/script.pid"; exec /bin/bash "$@"' - "$OWNER" "$@"
}

# absent <grep args>: no match. Not `! grep`: bats ignores a failing `!` line
# unless it is the last of its test.
absent() { if grep "$@"; then return 1; fi; }
mode() { stat -c %a "$1"; }
called() { grep -qxF -- "$1" "$STUB_DIR/az.log"; }
not_called() { if [ -e "$STUB_DIR/az.log" ]; then absent -xF -- "$1" "$STUB_DIR/az.log"; fi; }
restarts() { if [ -e "$STUB_DIR/restarts" ]; then wc -l <"$STUB_DIR/restarts"; else echo 0; fi; }
nothing_left() { [ -z "$(ls -A "$TMPDIR")" ]; }
no_run_command_left() { [ -z "$(find "$STUB_DIR" -name 'managed_*')" ]; }
new_faults() { # new_faults VERB: the next failure, message on stdin; none before it
  find "$STUB_DIR" \( -name 'fail_*' -o -name 'n_*' \) -delete
  cat >"$STUB_DIR/fail_$1"
}

no_secret_in() { # no_secret_in FILE: raw, and as JSON writes the old one
  local s
  for s in "$ADMIN_PW" "$DB_PW" "$RBA_PW" "$LDE_PW" "$READER_PW" "$OLD_PW" "$OLD_PW_JSON"; do
    absent -F -- "$s" "$1" || return 1
  done
}
# Neither in the output nor in any process's arguments. The explicit returns
# matter: `set -e` is off inside an `if`.
no_secret_shown() {
  printf '%s\n' "$output" >"$BATS_TEST_TMPDIR/output"
  no_secret_in "$BATS_TEST_TMPDIR/output" || return 1
  touch "$STUB_DIR/argv.log"
  no_secret_in "$STUB_DIR/argv.log"
}
file_secrets() { printf 'ERROR: %s|\n' "$ADMIN_PW" "$DB_PW" "$RBA_PW" "$LDE_PW" "$READER_PW"; }
every_secret() {
  file_secrets
  printf 'ERROR: %s|\n' "$OLD_PW" "$OLD_PW_JSON"
}

# --- the tests' own checks

@test "the secret checks see a password in the output and in an argument" {
  local s
  for s in "$ADMIN_PW" "$READER_PW" "$OLD_PW" "$OLD_PW_JSON"; do
    : >"$STUB_DIR/argv.log"
    output="text $s text"
    if no_secret_shown; then return 1; fi
    output=clean
    no_secret_shown
    PATH="$BIN:$WRAP" /bin/bash -c 'cat -- "$1" 2>/dev/null || :' - "$s"
    if no_secret_shown; then return 1; fi
  done
}

@test "a wrong command line shows the usage and changes nothing" {
  local args
  for args in '' 'nonsense F' 'generate' 'send F' 'send all F' 'check' 'switch F' 'switch all F' \
    'back lde' 'back rba --rip-merged F' 'back lde --other F' 'switch lde F extra'; do
    # shellcheck disable=SC2086
    set -- $args
    run owner "${@/#F/$F}"
    [ "$status" -eq 2 ] || { echo "$args: $status $output"; return 1; }
    [[ $output == *'usage: owner.sh generate'* ]]
  done
  [ ! -e "$STUB_DIR/az.log" ]
}

# --- generate

@test "generate writes five different passwords, 0600, and shows none" {
  local new="$KEEP/new" line
  run owner generate "$new"
  [ "$status" -eq 0 ]
  [ "$(mode "$new")" = 600 ]
  [ "$(wc -l <"$new")" -eq 5 ]
  [ "$(cut -d= -f1 "$new" | sort | tr '\n' ' ')" = 'OPERATON_ADMIN_PASSWORD OPERATON_DB_PASSWORD PUBLIC_READER_PASSWORD PW_LDEBACKENDACC PW_RBABACKENDACC ' ]
  [ "$(cut -d= -f2 "$new" | sort -u | wc -l)" -eq 5 ]
  [ "$(cut -d= -f2 "$new" | grep -cxE '[A-Za-z0-9]{32,}')" -eq 5 ]
  while IFS= read -r line; do
    [[ $output != *"${line#*=}"* ]]
    absent -F -- "${line#*=}" "$STUB_DIR/argv.log"
  done <"$new"
}

@test "what generate writes is accepted by the other steps" {
  rm "$F"
  owner generate "$F"
  run owner switch rba "$F"
  [ "$status" -eq 0 ]
  [ "$(setting "$RBA" OPERATON_PASSWORD)" = "$(sed -n 's/^PW_RBABACKENDACC=//p' "$F")" ]
}

@test "generate refuses an existing file, also a dangling link" {
  cp "$F" "$BATS_TEST_TMPDIR/copy"
  run owner generate "$F"
  [ "$status" -eq 1 ]
  cmp "$F" "$BATS_TEST_TMPDIR/copy"
  ln -s "$KEEP/nowhere" "$KEEP/link"
  run owner generate "$KEEP/link"
  [ "$status" -eq 1 ]
  [ ! -e "$KEEP/nowhere" ]
}

@test "generate and switch refuse a path inside a git working tree" {
  local tree="$BATS_TEST_TMPDIR/tree" path
  mkdir -p "$tree/.git" "$tree/a/b" "$BATS_TEST_TMPDIR/worktree"
  echo 'gitdir: /elsewhere' >"$BATS_TEST_TMPDIR/worktree/.git"
  ln -s "$tree/a" "$KEEP/to-a"
  for path in "$tree/p" "$tree/a/b/p" "$tree/.git/p" "$BATS_TEST_TMPDIR/worktree/p" "$KEEP/to-a/p"; do
    run owner generate "$path"
    [ "$status" -eq 1 ]
    [[ $output == *'inside the git repository'* ]]
    [ ! -e "$path" ]
  done
  cd "$tree/a"
  run owner generate p
  [ "$status" -eq 1 ]
  [ ! -e p ]
  cp "$F" "$tree/a/p"
  run owner switch lde p
  [ "$status" -eq 1 ]
  [ ! -e "$STUB_DIR/az.log" ]
}

@test "generate takes a relative path, and refuses a directory that is not there" {
  cd "$KEEP"
  run owner generate relative
  [ "$status" -eq 0 ]
  [ -f "$KEEP/relative" ]
  run owner generate no/such/dir
  [ "$status" -eq 1 ]
}

# --- reading the password file

@test "a bad password file is refused by name, without the value, before az is called" {
  local name bad cmd
  for name in OPERATON_ADMIN_PASSWORD OPERATON_DB_PASSWORD PW_RBABACKENDACC PW_LDEBACKENDACC PUBLIC_READER_PASSWORD; do
    write_file
    sed -i "/^$name=/d" "$F"
    run owner check "$F"
    [ "$status" -eq 1 ]
    [[ $output == *"$name"* ]]
    for bad in '' short0value 'Has0a$dollar0Has0a0dollar0Has0a0dollar' "Has0a'quote0Has0a0quote0Has0a0quote00" \
      'Has a space Has a space Has a space Has'; do
      write_file
      sed -i "s/^$name=.*/$name=$bad/" "$F"
      for cmd in check 'send secrets' 'switch lde'; do
        # shellcheck disable=SC2086
        run owner $cmd "$F"
        [ "$status" -eq 1 ]
        [[ $output == *"$name"* ]]
        if [ -n "$bad" ]; then [[ $output != *"$bad"* ]]; fi
        no_secret_shown
      done
    done
  done
  [ ! -e "$STUB_DIR/az.log" ]
  [ ! -e "$STUB_DIR/curl_stdin" ]
}

@test "the password file is parsed, never run" {
  printf 'touch %s/ran-it\n' "$STUB_DIR" >>"$F"
  run owner check "$F"
  [ "$status" -eq 1 ]
  [[ $output == *'line 6'* ]]
  write_file
  sed -i "s|^PW_LDEBACKENDACC=.*|PW_LDEBACKENDACC=\$(touch $STUB_DIR/ran-it)aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa|" "$F"
  run owner check "$F"
  [ "$status" -eq 1 ]
  [ ! -e "$STUB_DIR/ran-it" ]
}

@test "a line that is only a password is refused without showing it; a second value too" {
  echo "$OLD_PW" >>"$F"
  run owner check "$F"
  [ "$status" -eq 1 ]
  no_secret_shown
  write_file
  echo "PW_LDEBACKENDACC=$RBA_PW" >>"$F"
  run owner check "$F"
  [ "$status" -eq 1 ]
  [[ $output == *'PW_LDEBACKENDACC'*twice* ]]
}

@test "Windows line ends, comments, empty lines and a missing last newline are fine" {
  { echo '# mine'; echo; cat "$F"; } | sed 's/$/\r/' | head -c -2 >"$F.crlf"
  run owner switch lde "$F.crlf"
  [ "$status" -eq 0 ]
  [ "$(setting "$LDE" OPERATON_PASSWORD)" = "$LDE_PW" ]
}

# --- send

@test "send secrets runs secrets.sh from branch acc with its three variables only" {
  run owner send secrets "$F"
  [ "$status" -eq 0 ]
  [[ $output == *vm-cprmv-acc* ]]
  [[ "$(cat "$STUB_DIR/ran")" == */deployment/operaton-acc/vm/secrets.sh ]]
  [ "$(cat "$STUB_DIR/ran.args")" = '' ]
  printf '%s\n' "OPERATON_ADMIN_PASSWORD=$ADMIN_PW" "OPERATON_DB_PASSWORD=$DB_PW" \
    "PUBLIC_READER_PASSWORD=$READER_PW" | cmp - "$STUB_DIR/ran.env"
  grep -qF -- '--depth 1 --branch acc https://github.com/open-regels/ronl-business-api.git ' "$STUB_DIR/git.log"
  [ -z "$(ls -A "$STUB_DIR/vmtmp")" ]
  called 'vm run-command delete'
  no_run_command_left
  no_secret_shown
  no_secret_in "$STUB_DIR/sent.sh"
  nothing_left
}

@test "send accounts runs accounts.sh with its four variables and the checkout" {
  run owner send accounts "$F"
  [ "$status" -eq 0 ]
  [ -n "$(cat "$STUB_DIR/ran.args")" ]
  [ "$(cat "$STUB_DIR/ran")" = "$(cat "$STUB_DIR/ran.args")/deployment/operaton-acc/vm/accounts.sh" ]
  printf '%s\n' "OPERATON_ADMIN_PASSWORD=$ADMIN_PW" "PUBLIC_READER_PASSWORD=$READER_PW" \
    "PW_LDEBACKENDACC=$LDE_PW" "PW_RBABACKENDACC=$RBA_PW" | cmp - "$STUB_DIR/ran.env"
  [ -z "$(ls -A "$STUB_DIR/vmtmp")" ]
  no_run_command_left
  no_secret_shown
}

@test "the variables sent are the ones the scripts on the VM ask for" {
  local step
  for step in secrets accounts; do
    owner send "$step" "$F"
    # With its variables the real script gets past their check. secrets.sh then
    # finishes under a prefix; accounts.sh stops at the missing checkout.
    (
      set -a
      # shellcheck disable=SC1091
      . "$STUB_DIR/ran.env"
      OPACC_PREFIX="$BATS_TEST_TMPDIR/prefix" sh "$BATS_TEST_DIRNAME/../vm/$step.sh" 2>&1 || :
    ) >"$BATS_TEST_TMPDIR/real_$step"
  done
  [ "$(tail -n 1 "$BATS_TEST_TMPDIR/real_secrets")" = DONE ]
  grep -q '^accounts: usage' "$BATS_TEST_TMPDIR/real_accounts"
}

@test "send shows the script's output with every password masked" {
  { file_secrets; echo 'created: rbaBackendAcc'; echo DONE; } >"$STUB_DIR/vm.out"
  { file_secrets; echo 'a warning'; } >"$STUB_DIR/vm.err"
  run owner send accounts "$F"
  [ "$status" -eq 0 ]
  [[ $output == *'created: rbaBackendAcc'* ]]
  [[ $output == *'a warning'* ]]
  [ "$(printf '%s\n' "$output" | grep -cF 'ERROR: ***|')" -eq 10 ]
  no_secret_shown
}

@test "send fails on an exit code, a state or a last line that is not right, and still deletes" {
  local wrong
  for wrong in rc state last clone; do
    rm -f "${STUB_DIR:?}/vm.rc" "${STUB_DIR:?}/vm.out" "${STUB_DIR:?}/execution_state"
    case $wrong in
      rc) echo 3 >"$STUB_DIR/vm.rc" ;;
      state) echo Failed >"$STUB_DIR/execution_state" ;;
      last) printf 'DONE\nnot closed\n' >"$STUB_DIR/vm.out" ;;
      clone) touch "$STUB_DIR/fail_clone" ;;
    esac
    run owner send secrets "$F"
    [ "$status" -eq 1 ] || { echo "$wrong: $status"; return 1; }
    [[ $output == *'secrets.sh FAILED'* ]]
    [[ $output != *'Next:'* ]]
    if [ "$wrong" = rc ]; then [[ $output == *'exit code 3'* ]]; fi
    no_run_command_left
    [ -z "$(ls -A "$STUB_DIR/vmtmp")" ]
    nothing_left
  done
  [[ $output == *'exit code 1'* ]]
  [[ $output == *'fatal: unable to access'* ]]
}

@test "send deletes the run command when create or show fails, and masks az's message" {
  local verb
  for verb in create show_2; do # show_1 is `az vm show`
    file_secrets | new_faults "$verb"
    run owner send secrets "$F"
    [ "$status" -eq 1 ]
    [[ $output == *'ERROR: ***'* ]]
    no_secret_shown
    called 'vm run-command create'
    no_run_command_left
    nothing_left
  done
}

@test "send that is interrupted deletes the run command and its temporary files, and says what may have run" {
  touch "$STUB_DIR/term_create"
  run owner send accounts "$F"
  [ "$status" -eq 143 ]
  [[ $output == *'interrupted. accounts.sh may have run on the VM, in part or whole. It is safe to repeat.'* ]]
  run owner send secrets "$F"
  [ "$status" -eq 143 ]
  [[ $output == *'interrupted. secrets.sh may have run on the VM, in part or whole.'* ]]
  # The words by which a repeat is recognised are those of the real script.
  [[ $output == *'/opt/operaton-acc/.env exists: already done, nothing changed'* ]]
  grep -qF '$env_file exists: already done, nothing changed' "$BATS_TEST_DIRNAME/../vm/secrets.sh"
  called 'vm run-command delete'
  no_run_command_left
  nothing_left
}

@test "send that is interrupted while deleting the run command still deletes it" {
  touch "$STUB_DIR/term_delete"
  echo 'ERROR: cut off' >"$STUB_DIR/fail_delete_1"
  run owner send secrets "$F"
  [ "$status" -eq 143 ]
  no_run_command_left
  nothing_left
}

@test "send that cannot delete the run command says so and gives the command" {
  echo 'ERROR: Conflict' >"$STUB_DIR/fail_delete"
  run owner send secrets "$F"
  [ "$status" -eq 1 ]
  [[ $output == *'COULD NOT DELETE'* ]]
  [[ $output == *'az vm run-command delete --subscription 24eac314-4634-4da2-85a5-35bdce38a384 --resource-group RG-CPRMV-ACC --vm-name vm-cprmv-acc --name operaton-acc-secrets --yes'* ]]
  [[ $output == *'itself succeeded'* ]]
  rm -r "${STUB_DIR:?}/managed_operaton-acc-secrets"
  echo 1 >"$STUB_DIR/vm.rc"
  run owner send secrets "$F"
  [ "$status" -eq 1 ]
  [[ $output == *'COULD NOT DELETE'* ]]
  [[ $output != *'itself succeeded'* ]]
}

@test "send stops when the run command exists already, and leaves it alone" {
  mkdir "$STUB_DIR/managed_operaton-acc-secrets"
  run owner send secrets "$F"
  [ "$status" -eq 1 ]
  [[ $output == *'already has a managed run command'* ]]
  [ -d "$STUB_DIR/managed_operaton-acc-secrets" ]
  not_called 'vm run-command create'
  not_called 'vm run-command delete'
}

@test "send creates nothing when the first questions fail" {
  local verb
  for verb in list show_1; do
    echo 'ERROR: AADSTS90072' | new_faults "$verb"
    run owner send secrets "$F"
    [ "$status" -eq 1 ]
    [[ $output == *AADSTS90072* ]]
    not_called 'vm run-command create'
    not_called 'vm run-command delete'
  done
}

# --- check

logins() {
  printf 'user = "%s"\n' "demo:$ADMIN_PW" "rbaBackendAcc:$RBA_PW" "ldeBackendAcc:$LDE_PW" \
    "publicReader:$READER_PW" >"$STUB_DIR/logins"
}
lines_with() { printf '%s\n' "$output" | grep -c -- "$1"; }

@test "check passes on a closed engine that knows all accounts, passwords on stdin only" {
  logins
  run owner check "$F"
  [ "$status" -eq 0 ]
  grep -qxF "user = \"publicReader:$READER_PW\"" "$STUB_DIR/curl_stdin"
  grep -qxF 'user = "demo:demo"' "$STUB_DIR/curl_stdin"
  [ "$(lines_with '^ok ')" -eq 7 ]
  no_secret_shown
  [ ! -e "$STUB_DIR/az.log" ]
}

@test "check fails for each account that is refused, and names it" {
  local user
  for user in demo rbaBackendAcc ldeBackendAcc publicReader; do
    logins
    sed -i "/\"$user:/d" "$STUB_DIR/logins"
    run owner check "$F"
    [ "$status" -eq 1 ]
    [ "$(lines_with "^FAIL  $user.*401.*expected 200")" -eq 1 ]
    [ "$(lines_with '^FAIL ')" -eq 1 ]
  done
}

@test "check fails on an open engine, a demo password, a closed public path and no answer" {
  logins
  touch "$STUB_DIR/open"
  run owner check "$F"
  [ "$status" -eq 1 ]
  [ "$(lines_with '^FAIL  demo, password demo: 200')" -eq 1 ]
  [ "$(lines_with '^FAIL  without a login: 200 on /version')" -eq 1 ]
  rm "$STUB_DIR/open"
  echo 'user = "demo:demo"' >>"$STUB_DIR/logins"
  run owner check "$F"
  [ "$status" -eq 1 ]
  logins
  echo 401 >"$STUB_DIR/public"
  run owner check "$F"
  [ "$status" -eq 1 ]
  [ "$(lines_with '^FAIL  without a login: 401 on /deployment/count')" -eq 1 ]
  touch "$STUB_DIR/dead"
  run owner check "$F"
  [ "$status" -eq 1 ]
  [ "$(lines_with '^FAIL ')" -eq 7 ]
}

# --- switch and back

# What every failure and interruption after the first change must say.
MAYBE="may have been changed already, and Azure may have restarted it by itself"
names_the_way_back() { [[ $output == *"owner.sh back lde $(printf %q "$F")"* ]]; }

@test "switch lde sets the four settings, nothing else, and restarts" {
  local others
  others=$(state_of "$LDE" | jq '{OTHER, CORS_ORIGIN}')
  run owner switch lde "$F"
  [ "$status" -eq 0 ]
  jq -e --arg pw "$LDE_PW" --arg url "$NEW" --argjson others "$others" '. == ({E2E_FIXTURES_SYNC: $url,
    OPERATON_BASE_URL: $url, OPERATON_PASSWORD: $pw, OPERATON_USERNAME: "ldeBackendAcc"} + $others)' \
    "$STUB_DIR/app_$LDE.json"
  [ "$(cat "$STUB_DIR/restarts")" = "$LDE" ]
  [[ $output == *"$LDE"*OPERATON_BASE_URL* ]]
  names_the_way_back
  [ "$(lines_with '--rip-merged')" -eq 1 ]
  no_secret_shown
  nothing_left
  [ ! -e "$(sed 's/^@//' "$STUB_DIR/settings_path")" ]
}

@test "switch rba sets its three settings only" {
  local lde
  lde=$(state_of "$LDE")
  run owner switch rba "$F"
  [ "$status" -eq 0 ]
  jq -e --arg pw "$RBA_PW" --arg url "$NEW" '. == {OPERATON_BASE_URL: $url, OPERATON_PASSWORD: $pw,
    OPERATON_USERNAME: "rbaBackendAcc", OTHER: "stays"}' "$STUB_DIR/app_$RBA.json"
  [ "$(cat "$STUB_DIR/restarts")" = "$RBA" ]
  [ "$(state_of "$LDE")" = "$lde" ]
}

@test "switch records the old settings, 0600, and says that it holds the old password" {
  run owner switch lde "$F"
  [ "$status" -eq 0 ]
  [ "$(mode "$LDE_BEFORE")" = 600 ]
  jq -e --arg pw "$OLD_PW" '. == {E2E_FIXTURES_SYNC: "https://old.example/engine-rest",
    OPERATON_BASE_URL: "https://old.example/engine-rest", OPERATON_PASSWORD: $pw,
    OPERATON_USERNAME: "oldLde"}' "$LDE_BEFORE"
  [[ $output == *'OLD PASSWORD'* ]]
  [ "$(find "$KEEP" -type f | wc -l)" -eq 2 ]
}

@test "switch and back leave the app exactly as it was, also after a second switch" {
  local app name before old
  for app in lde rba; do
    if [ "$app" = lde ]; then before=$LDE_BEFORE name=$LDE; else before=$RBA_BEFORE name=$RBA; fi
    old=$(state_of "$name")
    owner switch "$app" "$F"
    cp "$before" "$BATS_TEST_TMPDIR/first"
    run owner switch "$app" "$F"
    [ "$status" -eq 0 ]
    cmp "$before" "$BATS_TEST_TMPDIR/first"
    [ "$(setting "$name" OPERATON_BASE_URL)" = "$NEW" ]
    run owner back "$app" "$F"
    [ "$status" -eq 0 ]
    no_secret_shown
    [ "$(state_of "$name")" = "$old" ]
    cmp "$before" "$BATS_TEST_TMPDIR/first"
  done
  [ "$(restarts)" -eq 6 ]
  nothing_left
}

@test "a setting that was absent is recorded as absent and removed by back; an empty one stays empty" {
  local old
  app_state "$LDE" '{"OPERATON_BASE_URL": "https://old.example/engine-rest", "OPERATON_USERNAME": "", "OTHER": "stays"}'
  old=$(state_of "$LDE")
  owner switch lde "$F"
  jq -e 'has("E2E_FIXTURES_SYNC") and .E2E_FIXTURES_SYNC == null and .OPERATON_PASSWORD == null
    and .OPERATON_USERNAME == ""' "$LDE_BEFORE"
  [ "$(setting "$LDE" OPERATON_PASSWORD)" = "$LDE_PW" ]
  run owner back lde "$F"
  [ "$status" -eq 0 ]
  [ "$(state_of "$LDE")" = "$old" ]
  [ "$(restarts)" -eq 2 ]
}

@test "back works when every setting was absent" {
  app_state "$RBA" '{"OTHER": "stays"}'
  owner switch rba "$F"
  run owner back rba "$F"
  [ "$status" -eq 0 ]
  jq -e '. == {OTHER: "stays"}' "$STUB_DIR/app_$RBA.json"
}

@test "back lde --rip-merged leaves E2E_FIXTURES_SYNC empty and restores the rest" {
  local old
  old=$(state_of "$LDE")
  owner switch lde "$F"
  run owner back lde --rip-merged "$F"
  [ "$status" -eq 0 ]
  [ "$(setting "$LDE" E2E_FIXTURES_SYNC)" = '' ]
  [ "$(state_of "$LDE")" = "$(printf '%s' "$old" | jq -S '.E2E_FIXTURES_SYNC = ""')" ]
}

@test "back lde says before its first write what the sync may do; --rip-merged and rba do not" {
  owner switch lde "$F"
  owner switch rba "$F"
  # The first write fails, so whatever is shown came before it.
  echo 'ERROR: Conflict' | new_faults set
  run owner back lde "$F"
  [ "$status" -eq 1 ]
  [[ $output == *'NOTE: the shared engine already has the RIP processes.'*'newer version'*'--rip-merged'*'ERROR: Conflict'* ]]
  run owner back lde --rip-merged "$F"
  [ "$status" -eq 1 ]
  [[ $output != *'NOTE:'* ]]
  run owner back rba "$F"
  [ "$status" -eq 1 ]
  [[ $output != *'NOTE:'* ]]
}

@test "back that fails says to repeat it, that the app may have changed, and does not restart" {
  local verb
  app_state "$LDE" "$(state_of "$LDE" | jq 'del(.E2E_FIXTURES_SYNC)')"
  for verb in set delete list_2; do
    find "$STUB_DIR" -name 'fail_*' -delete
    owner switch lde "$F"
    rm "$STUB_DIR/restarts"
    echo 'ERROR: Conflict' | new_faults "$verb"
    run owner back lde "$F"
    [ "$status" -eq 1 ] || { echo "$verb: $status"; return 1; }
    [[ $output == *'Repeat this command'* ]]
    [[ $output == *"$MAYBE"* ]]
    [ "$(restarts)" -eq 0 ]
  done
}

@test "back repeated after a failed delete ends exactly as recorded" {
  local old
  app_state "$LDE" "$(state_of "$LDE" | jq 'del(.E2E_FIXTURES_SYNC, .OPERATON_PASSWORD)')"
  old=$(state_of "$LDE")
  owner switch lde "$F"
  echo 'ERROR: Conflict' | new_faults delete
  run owner back lde "$F"
  [ "$status" -eq 1 ]
  [ "$(state_of "$LDE")" != "$old" ]
  rm "$STUB_DIR/fail_delete"
  run owner back lde "$F"
  [ "$status" -eq 0 ]
  [ "$(state_of "$LDE")" = "$old" ]
}

@test "switch accepts a setting that already has its new value" {
  app_state "$LDE" "$(state_of "$LDE" | jq '.OPERATON_USERNAME = "ldeBackendAcc"')"
  run owner switch lde "$F"
  [ "$status" -eq 0 ]
  owner back lde "$F"
  [ "$(setting "$LDE" OPERATON_USERNAME)" = ldeBackendAcc ]
}

@test "switch refuses when the app is on the new engine already and nothing was recorded" {
  local url
  for url in "$NEW" "$NEW/" https://acc.operaton.open-regels.nl; do
    app_state "$LDE" "{\"OPERATON_BASE_URL\": \"$url\", \"OPERATON_PASSWORD\": \"x\"}"
    run owner switch lde "$F"
    [ "$status" -eq 1 ]
    [[ $output == *'cannot be recorded'* ]]
    [ ! -e "$LDE_BEFORE" ]
    not_called 'webapp config appsettings set'
    [ "$(restarts)" -eq 0 ]
  done
}

@test "switch whose set fails exits 1, does not restart and names the back command" {
  every_secret | new_faults set
  run owner switch lde "$F"
  [ "$status" -eq 1 ]
  names_the_way_back
  [[ $output == *"$MAYBE"* ]]
  [ "$(lines_with '^ERROR: \*\*\*|$')" -eq 7 ]
  [ "$(restarts)" -eq 0 ]
  [ -f "$LDE_BEFORE" ]
  no_secret_shown
  nothing_left
}

@test "no message of az shows a password, in any call of switch and back" {
  local verb
  file_secrets | new_faults list_1 # the old password is not known yet
  run owner switch lde "$F"
  [ "$status" -eq 1 ]
  [[ $output == *'ERROR: ***'* ]]
  no_secret_shown
  for verb in list_2 set restart list_1; do
    every_secret | new_faults "$verb"
    run owner switch lde "$F"
    [ "$status" -eq 1 ]
    [[ $output == *'ERROR: ***'* ]]
    no_secret_shown
  done
  sed -i 's/^  "E2E_FIXTURES_SYNC": .*/  "E2E_FIXTURES_SYNC": null,/' "$LDE_BEFORE"
  for verb in list_1 list_2 set restart delete; do
    app_state "$LDE" "$(state_of "$LDE" | jq '.E2E_FIXTURES_SYNC = "x"')"
    every_secret | new_faults "$verb"
    run owner back lde "$F"
    [ "$status" -eq 1 ] || { echo "$verb: $status"; return 1; }
    [[ $output == *'ERROR: ***'* ]]
    no_secret_shown
  done
}

@test "switch does not restart when a setting reads back differently, and names it" {
  local name
  for name in OPERATON_PASSWORD E2E_FIXTURES_SYNC; do
    echo "$name" >"$STUB_DIR/set_ignores"
    run owner switch lde "$F"
    [ "$status" -eq 1 ]
    [ "$(lines_with "not as they should be: $name\.")" -eq 1 ]
    names_the_way_back
    [[ $output == *"$MAYBE"* ]]
    [ "$(restarts)" -eq 0 ]
    no_secret_shown
    rm "$STUB_DIR/set_ignores"
    owner back lde "$F"
    rm "$STUB_DIR/restarts"
  done
}

@test "switch changes nothing when the settings cannot be read or recorded" {
  local old
  old=$(state_of "$LDE")
  echo 'ERROR: AADSTS90072' | new_faults list
  run owner switch lde "$F"
  [ "$status" -eq 1 ]
  [[ $output == *'Nothing changed'* ]]
  [ ! -e "$LDE_BEFORE" ]
  rm "$STUB_DIR/fail_list"
  printf '#!/bin/sh\nexit 1\n' | stub mv
  run owner switch lde "$F"
  [ "$status" -eq 1 ]
  [ "$(find "$KEEP" -type f | wc -l)" -eq 1 ]
  rm "$BIN/mv"
  app_state "$LDE" "$(printf '%s' "$old" | jq '.OPERATON_PASSWORD = "caf\u00e9"')"
  run owner switch lde "$F"
  [ "$status" -eq 1 ]
  [[ $output == *ASCII* ]]
  [ ! -e "$LDE_BEFORE" ]
  not_called 'webapp config appsettings set'
}

@test "switch keeps an existing record even when it does not match, and says so" {
  owner switch lde "$F"
  owner back lde "$F"
  cp "$LDE_BEFORE" "$BATS_TEST_TMPDIR/first"
  run owner switch lde "$F"
  [[ $output != *'NOTE:'* ]]
  owner back lde "$F"
  app_state "$LDE" "$(state_of "$LDE" | jq '.OPERATON_USERNAME = "someoneElse"')"
  run owner switch lde "$F"
  [ "$status" -eq 0 ]
  [[ $output == *'NOTE:'* ]]
  cmp "$LDE_BEFORE" "$BATS_TEST_TMPDIR/first"
}

@test "a damaged record stops switch and back before anything changes" {
  local old
  old=$(state_of "$LDE")
  printf '{\n  "OPERATON_BASE_URL": "x"\n}\n' >"$LDE_BEFORE"
  run owner switch lde "$F"
  [ "$status" -eq 1 ]
  run owner back lde "$F"
  [ "$status" -eq 1 ]
  [ "$(state_of "$LDE")" = "$old" ]
  [ ! -e "$STUB_DIR/restarts" ]
}

@test "back without a record refuses and calls nothing" {
  run owner back lde "$F"
  [ "$status" -eq 1 ]
  [[ $output == *'nothing to put back'* ]]
  [ ! -e "$STUB_DIR/az.log" ]
}

@test "back works without the password file" {
  local old
  old=$(state_of "$LDE")
  owner switch lde "$F"
  rm "$F"
  run owner back lde "$F"
  [ "$status" -eq 0 ]
  [ "$(state_of "$LDE")" = "$old" ]
}

@test "switch that is interrupted says what may have happened and cleans up" {
  touch "$STUB_DIR/term_set"
  run owner switch lde "$F"
  [ "$status" -eq 143 ]
  [[ $output == *"$MAYBE"* ]]
  names_the_way_back
  [ "$(restarts)" -eq 0 ]
  nothing_left
}

@test "a failed restart is an error that says the settings are right" {
  echo 'ERROR: Conflict' | new_faults restart
  run owner switch lde "$F"
  [ "$status" -eq 1 ]
  [[ $output == *'the restart failed'* ]]
  [[ $output != *'Done:'* ]]
}

# --- Windows

@test "with cygpath, az gets Windows paths, and its CR line ends do no harm" {
  local old
  old=$(state_of "$LDE")
  touch "$STUB_DIR/windows"
  stub cygpath <<'STUB'
#!/bin/sh
for path in "$@"; do :; done
case $1 in -m) echo "W:$path" ;; -u) echo "$path" ;; *) exit 1 ;; esac
STUB
  owner switch lde "$F"
  [ "$(setting "$LDE" OPERATON_PASSWORD)" = "$LDE_PW" ]
  absent $'\r' "$LDE_BEFORE"
  run owner back lde "$F"
  [ "$status" -eq 0 ]
  [ "$(state_of "$LDE")" = "$old" ]
  run owner send accounts "$F"
  [ "$status" -eq 0 ]
  mkdir "$STUB_DIR/managed_operaton-acc-secrets"
  run owner send secrets "$F"
  [ "$status" -eq 1 ]
  [[ $output == *'already has a managed run command'* ]]
}
