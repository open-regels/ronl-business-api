#!/usr/bin/env bash
# owner.sh: the owner's steps for ACC's own Operaton engine (#547), run on their
# own machine:
#
#   owner.sh generate <file>              five random passwords in a new file
#   owner.sh send secrets <file>          vm/secrets.sh on the VM (before the
#                                         reconciler is installed)
#   owner.sh send accounts <file>         vm/accounts.sh on the VM (once the
#                                         reconciler has started the engine)
#   owner.sh check <file>                 one login per account, from outside
#   owner.sh switch lde|rba <file>        that ACC backend to the new engine
#   owner.sh back lde|rba [--rip-merged] <file>
#                                         and back to what it had before.
#                                         --rip-merged (lde only):
#                                         E2E_FIXTURES_SYNC stays empty, for once
#                                         the RIP fixtures are merged
#
# Needs bash 4 or later, curl, the usual command-line tools and `az`, signed in
# to both subscriptions below. Runs on Linux and in Git Bash on Windows (cygpath
# then gives az the Windows paths it needs). jq is not needed. No terminal
# needed either: it asks nothing.
#
# <file> holds NAME=value lines. It is read, never sourced. `switch` writes the
# app's old settings to <file>.before-lde.json or <file>.before-rba.json.
# THAT FILE HOLDS THE OLD PASSWORD: keep it as safe as <file>, and delete it when
# there is no going back any more. Both are created 0600. Windows ignores that
# mode, so keep them in your own user profile there. Never in a git repository:
# `generate` and `switch` refuse that.
#
# No password is printed (az's messages and the VM's output are masked) and none
# is an argument of a process: az reads them from files in a private temporary
# directory, removed on exit, and curl from stdin.
#
# How `send` works. Tried on the VM on 24 December 2026:
# `az vm run-command create --protected-parameters NAME=value` gives the script
# an environment variable NAME. It runs in bash as uid 0, without positional
# arguments. `create` needs --location. `show --instance-view` has the result in
# instanceView.{executionState,exitCode,output,error}; `create` itself also
# succeeds when the script failed. az replaces `NAME=@<file>` by the file's
# content. What is sent is a wrapper that clones branch acc on the VM and runs
# the script from that checkout, so what runs there is what has been merged.
{ set +x; } 2>/dev/null
set -euo pipefail
export LC_ALL=C
umask 077

ENGINE=https://acc.operaton.open-regels.nl/engine-rest
REPO=https://github.com/open-regels/ronl-business-api.git

VM=vm-cprmv-acc
VM_GROUP=RG-CPRMV-ACC
VM_SUBSCRIPTION=24eac314-4634-4da2-85a5-35bdce38a384

APP_SUBSCRIPTION='PDR - C1380'

# The variables of vm/secrets.sh and vm/accounts.sh.
SECRETS_VARS=(OPERATON_ADMIN_PASSWORD OPERATON_DB_PASSWORD PUBLIC_READER_PASSWORD)
ACCOUNTS_VARS=(OPERATON_ADMIN_PASSWORD PW_RBABACKENDACC PW_LDEBACKENDACC PUBLIC_READER_PASSWORD)
ALL_VARS=(OPERATON_ADMIN_PASSWORD OPERATON_DB_PASSWORD PW_RBABACKENDACC PW_LDEBACKENDACC PUBLIC_READER_PASSWORD)
MIN_LENGTH=32

tmp=         # the private temporary directory
partial=     # a half-written before file
run_command= # the managed run command to delete
unfinished=  # what to say when interrupted halfway through a change
declare -A PW=()
masks=()     # what never may be shown, the longest first

say() { printf '%s\n' "$*"; }
warn() { printf 'owner: %s\n' "$*" >&2; }
die() {
  warn "$*"
  exit 1
}
usage() {
  cat >&2 <<'USAGE'
usage: owner.sh generate <file>
       owner.sh send secrets|accounts <file>
       owner.sh check <file>
       owner.sh switch lde|rba <file>
       owner.sh back lde|rba [--rip-merged] <file>   (--rip-merged: lde only)
USAGE
  exit 2
}

cleanup() {
  local status=$?
  trap - EXIT
  trap '' HUP INT TERM # a second Ctrl-C must not stop the clean-up
  set +e
  if [ -n "$run_command" ] && ! delete_run_command && [ "$status" -eq 0 ]; then status=1; fi
  if [ -n "$partial" ]; then rm -f -- "$partial"; fi
  if [ -n "$tmp" ]; then rm -rf -- "$tmp"; fi
  exit "$status"
}
trap cleanup EXIT
interrupted() {
  warn "interrupted. $unfinished"
  exit "$1"
}
trap 'interrupted 129' HUP
trap 'interrupted 130' INT
trap 'interrupted 143' TERM

# --- masking

add_mask() { # add_mask TEXT: keeps masks sorted, so no secret hides in part
  local new=$1 old sorted=()
  [ -n "$new" ] || return 0
  for old in ${masks[@]+"${masks[@]}"}; do
    if [ -n "$new" ] && [ "${#new}" -gt "${#old}" ]; then
      sorted+=("$new")
      new=
    fi
    sorted+=("$old")
  done
  if [ -n "$new" ]; then sorted+=("$new"); fi
  masks=("${sorted[@]}")
}

add_json_mask() { # add_json_mask TOKEN: a JSON string, as written and as meant
  local text=$1
  [ "$text" != null ] || return 0
  text=${text#\"}
  text=${text%\"}
  add_mask "$text"
  text=${text//\\\"/\"}
  text=${text//\\\\/\\}
  add_mask "$text"
}

mask() { # stdin to stdout, every secret replaced by ***
  local text secret
  text=$(tr -d '\r')
  for secret in ${masks[@]+"${masks[@]}"}; do text=${text//"$secret"/***}; done
  printf '%s\n' "$text"
}

# --- files

resolve_file() { # sets $file to an absolute path
  local path=$1 dir
  if command -v cygpath >/dev/null; then path=$(cygpath -u -- "$path"); fi
  case $path in
    '' | */) die "not a file name: '$1'" ;;
    */*) dir=${path%/*}/ ;;
    *) dir=./ ;;
  esac
  dir=$(cd -P -- "$dir" >/dev/null 2>&1 && pwd) || die "no such directory: $dir"
  file=${dir%/}/${path##*/}
}

refuse_git_tree() {
  local dir=${file%/*}
  while :; do
    if [ -e "$dir/.git" ]; then
      die "$file is inside the git repository $dir: passwords do not belong there. Nothing changed."
    fi
    [ -n "$dir" ] || break
    dir=${dir%/*}
  done
}

is_known() {
  local name
  for name in "${ALL_VARS[@]}"; do [ "$name" != "$1" ] || return 0; done
  return 1
}

# Every value counts as a secret, before anything is said about the file.
mask_file() {
  local line
  while IFS= read -r line || [ -n "$line" ]; do
    line=${line%$'\r'}
    case $line in *=*) line=${line#*=} ;; *) continue ;; esac
    if [ "${#line}" -ge 8 ]; then add_mask "$line"; fi
  done <"$1"
}

load_file() {
  local line name value n=0
  [ -f "$file" ] || die "no file $file"
  [ -r "$file" ] || die "cannot read $file"
  mask_file "$file"
  while IFS= read -r line || [ -n "$line" ]; do
    n=$((n + 1))
    line=${line%$'\r'}
    case $line in '' | '#'*) continue ;; esac
    name=${line%%=*}
    # The line is not shown: it may be a password.
    if [ "$name" = "$line" ] || ! is_known "$name"; then
      die "line $n of $file is not NAME=value with a name this script knows"
    fi
    [ -z "${PW[$name]+set}" ] || die "$name is in $file twice"
    PW[$name]=${line#*=}
  done <"$file"
  for name in "${ALL_VARS[@]}"; do
    value=${PW[$name]-}
    [ -n "$value" ] || die "$name is missing or empty in $file"
    case $value in *[!A-Za-z0-9]*) die "$name holds a character outside A-Z a-z 0-9 in $file" ;; esac
    [ "${#value}" -ge "$MIN_LENGTH" ] || die "$name is shorter than $MIN_LENGTH characters in $file"
  done
}

make_tmp() { tmp=$(mktemp -d) || die "cannot make a temporary directory"; }

# --- az

# The path as az reads it: a Windows program when run from Git Bash.
az_path() { if command -v cygpath >/dev/null; then cygpath -m -- "$1"; else printf '%s\n' "$1"; fi; }

# az_run OUT ARGS...: az, its output in OUT (without CR), its message shown
# masked when it fails. Git Bash must leave the arguments alone.
az_run() {
  local out=$1 word words=
  shift
  for word in "$@"; do
    case $word in --*) break ;; *) words+=" $word" ;; esac
  done
  if MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='*' AZURE_LOGGING_ENABLE_LOG_FILE=no \
    az "$@" >"$tmp/az.out" 2>"$tmp/az.err" </dev/null; then
    tr -d '\r' <"$tmp/az.out" >"$out"
    return 0
  fi
  warn "az$words failed, its message:"
  mask <"$tmp/az.err" >&2
  return 1
}

need() { command -v "$1" >/dev/null || die "$1 is not installed (or not in PATH). Nothing changed."; }

# --- generate

random_password() {
  local value
  value=$(head -c 1024 /dev/urandom | tr -dc 'A-Za-z0-9' | cut -c1-40)
  [ "${#value}" -eq 40 ] || return 1
  printf '%s' "$value"
}

generate() {
  local name value content=
  resolve_file "$1"
  if [ -e "$file" ] || [ -L "$file" ]; then die "$file exists already: nothing changed"; fi
  refuse_git_tree
  say "Creating $file with five new passwords. Nothing else changes."
  for name in "${ALL_VARS[@]}"; do
    value=$(random_password) || die "no random characters from /dev/urandom. Nothing changed."
    content+="$name=$value"$'\n'
  done
  # noclobber: never over a file that appeared in the meantime.
  (set -C && printf '%s' "$content" >"$file") 2>/dev/null || die "cannot write $file"
  say "Done. Keep this file: it is the only copy of the passwords. Not in a git"
  say "repository, and on Windows inside your own user profile."
  say "Next: owner.sh send secrets $(printf %q "$file")"
}

# --- send

# $run_command is cleared only afterwards: when this is interrupted, the exit
# trap tries again.
delete_run_command() {
  local name=$run_command
  if az_run "$tmp/deleted" vm run-command delete --subscription "$VM_SUBSCRIPTION" \
    --resource-group "$VM_GROUP" --vm-name "$VM" --name "$name" --yes --output none; then
    run_command=
    say "Deleted the managed run command $name."
    return 0
  fi
  run_command=
  warn "COULD NOT DELETE the managed run command $name on $VM. Delete it with:"
  warn "  az vm run-command delete --subscription $VM_SUBSCRIPTION --resource-group $VM_GROUP --vm-name $VM --name $name --yes"
  return 1
}

write_wrapper() { # write_wrapper FILE secrets|accounts
  local argument=
  if [ "$2" = accounts ]; then argument=" \"\$dir/repo\""; fi
  cat >"$1" <<WRAPPER
#!/bin/bash
# ACC's Operaton engine (#547): vm/$2.sh from branch acc. See owner.sh.
dir=\$(mktemp -d) || exit 1
trap 'rm -rf "\$dir"' EXIT
trap 'exit 1' HUP INT TERM
GIT_TERMINAL_PROMPT=0 git clone --quiet --depth 1 --branch acc $REPO "\$dir/repo" || exit 1
sh "\$dir/repo/deployment/operaton-acc/vm/$2.sh"$argument
exit \$?
WRAPPER
}

send() {
  local step=$1 name=operaton-acc-$1 vars var location result state code
  local target=(--subscription "$VM_SUBSCRIPTION" --resource-group "$VM_GROUP" --vm-name "$VM")
  local parameters=()
  case $step in
    secrets) vars=("${SECRETS_VARS[@]}") ;;
    accounts) vars=("${ACCOUNTS_VARS[@]}") ;;
    *) usage ;;
  esac
  resolve_file "$2"
  load_file
  need az
  make_tmp

  say "About to run deployment/operaton-acc/vm/$step.sh (branch acc) as root on the VM $VM"
  say "(resource group $VM_GROUP), through a managed run command named $name that is"
  say "deleted afterwards. It gets: ${vars[*]}."
  case $step in
    secrets) say "It writes the engine's passwords and publicReader's login to files on the VM." ;;
    accounts) say "It creates the accounts rbaBackendAcc, ldeBackendAcc and publicReader in the engine." ;;
  esac

  az_run "$tmp/existing" vm run-command list "${target[@]}" \
    --query "[?name=='$name'].name" --output tsv || die "Nothing changed."
  if [ -s "$tmp/existing" ]; then
    die "$VM already has a managed run command $name: another run is busy, or one was not cleaned up. Nothing changed. When no run is busy, delete it with: az vm run-command delete ${target[*]} --name $name --yes"
  fi
  az_run "$tmp/location" vm show --subscription "$VM_SUBSCRIPTION" --resource-group "$VM_GROUP" \
    --name "$VM" --query location --output tsv || die "Nothing changed."
  location=$(<"$tmp/location")
  [ -n "$location" ] || die "az gave no location for $VM. Nothing changed."

  write_wrapper "$tmp/wrapper.sh" "$step"
  mkdir "$tmp/parameters"
  for var in "${vars[@]}"; do
    printf '%s' "${PW[$var]}" >"$tmp/parameters/$var"
    parameters+=("$var=@$(az_path "$tmp/parameters/$var")")
  done

  unfinished="$step.sh may have run on the VM, in part or whole."
  case $step in
    secrets) unfinished+=" Repeat it: if it then says \"/opt/operaton-acc/.env exists: already done, nothing changed\", it had finished." ;;
    accounts) unfinished+=" It is safe to repeat." ;;
  esac
  say "Running it; this can take some minutes."
  run_command=$name # from here on it is deleted on every way out
  az_run "$tmp/created" vm run-command create "${target[@]}" --name "$name" \
    --location "$location" --script "@$(az_path "$tmp/wrapper.sh")" \
    --protected-parameters "${parameters[@]}" \
    --timeout-in-seconds 900 --output none ||
    die "The run command failed. $unfinished"

  az_run "$tmp/result" vm run-command show "${target[@]}" --name "$name" --instance-view \
    --query "join('|', [instanceView.executionState || 'none', to_string(instanceView.exitCode), instanceView.output || ''])" \
    --output tsv || die "Its result is unknown. $unfinished"
  # The script's stderr is extra: the verdict does not depend on it.
  az_run "$tmp/stderr" vm run-command show "${target[@]}" --name "$name" --instance-view \
    --query "instanceView.error || ''" --output tsv || : >"$tmp/stderr"

  unfinished=
  result=$(<"$tmp/result")
  state=${result%%|*}
  result=${result#*|}
  code=${result%%|*}
  result=${result#*|}
  say "--- output of $step.sh on $VM"
  printf '%s\n' "$result" | mask
  if grep -q '[^[:space:]]' "$tmp/stderr"; then
    say "--- its error output"
    mask <"$tmp/stderr"
  fi
  say "---"
  if [ "$state" != Succeeded ] || [ "$code" != 0 ] || [ "${result##*$'\n'}" != DONE ]; then
    die "$step.sh FAILED on $VM: state $state, exit code $code (expected Succeeded, 0 and a last line DONE)"
  fi
  delete_run_command || die "$step.sh itself succeeded on $VM: do not repeat it, only delete the run command."
  say "Done: $step.sh succeeded on $VM."
  case $step in
    secrets) say "Next: install the reconciler. Once the engine runs: owner.sh send accounts $(printf %q "$file")" ;;
    accounts) say "Next: place the site on the VM, then: owner.sh check $(printf %q "$file")" ;;
  esac
}

# --- check

failed=0
probe() { # probe EXPECTED LABEL PATH [USER PASSWORD]
  local got url=$ENGINE$3
  local curl=(curl -s -o /dev/null -w '%{http_code}' -m 30)
  if [ $# -gt 3 ]; then
    got=$(printf 'user = "%s:%s"\n' "$4" "$5" | "${curl[@]}" -K - "$url") || true
  else
    got=$("${curl[@]}" "$url" </dev/null) || true
  fi
  if [ "$got" = "$1" ]; then
    say "ok    $2: $got on $3"
  else
    say "FAIL  $2: ${got:-no answer} on $3, expected $1"
    failed=$((failed + 1))
  fi
}

check() {
  resolve_file "$1"
  load_file
  need curl
  say "Asking $ENGINE. This only reads: nothing changes."
  probe 200 "demo, own password" /version demo "${PW[OPERATON_ADMIN_PASSWORD]}"
  probe 200 "rbaBackendAcc" /version rbaBackendAcc "${PW[PW_RBABACKENDACC]}"
  probe 200 "ldeBackendAcc" /version ldeBackendAcc "${PW[PW_LDEBACKENDACC]}"
  probe 200 "publicReader" /deployment/count publicReader "${PW[PUBLIC_READER_PASSWORD]}"
  probe 401 "demo, password demo" /version demo demo
  probe 401 "without a login" /version
  probe 200 "without a login" /deployment/count
  [ "$failed" -eq 0 ] || die "$failed check(s) failed (000 means no connection)"
  say "Done: all checks as expected."
}

# --- switch and back

# The settings are kept as az prints a query of this shape, one line each, with
# null for an absent one:   "NAME": "value",
select_app() { # sets which, app, group, names (sorted), user, before, query, go_back
  local name
  which=$1
  case $which in
    lde)
      app=ronl-linkeddata-backend-acc group=RONL-Preproduction user=ldeBackendAcc
      names=(E2E_FIXTURES_SYNC OPERATON_BASE_URL OPERATON_PASSWORD OPERATON_USERNAME)
      ;;
    rba)
      app=ronl-business-api-acc group=rg-ronl-acc user=rbaBackendAcc
      names=(OPERATON_BASE_URL OPERATON_PASSWORD OPERATON_USERNAME)
      ;;
    *) usage ;;
  esac
  target=(--subscription "$APP_SUBSCRIPTION" --resource-group "$group" --name "$app")
  before=$file.before-$which.json
  go_back="To go back: owner.sh back $which $(printf %q "$file")"
  query=
  for name in "${names[@]}"; do query+="${query:+, }$name: [?name=='$name'] | [0].value"; done
  query="{$query}"
}

token() { # token FILE NAME: the setting's value as JSON
  local line start="  \"$2\": "
  while IFS= read -r line; do
    case $line in
      "$start"*)
        line=${line#"$start"}
        printf '%s\n' "${line%,}"
        return 0
        ;;
    esac
  done <"$1"
  return 1
}

# Exactly the expected settings, in ASCII: az on Windows does not pass on other
# characters unharmed, so they could not be put back.
valid_settings() {
  local name
  if grep -q '[^ -~]' "$1"; then return 1; fi
  [ "$(grep -c '' "$1")" -eq $((${#names[@]} + 2)) ] || return 1
  [ "$(head -n 1 "$1")" = '{' ] && [ "$(tail -n 1 "$1")" = '}' ] || return 1
  for name in "${names[@]}"; do
    [ "$(grep -cE "^  \"$name\": (null|\".*\"),?\$" "$1")" -eq 1 ] || return 1
  done
}

read_settings() { # read_settings OUT
  az_run "$1" webapp config appsettings list "${target[@]}" --query "$query" --output json || return 1
  if ! valid_settings "$1"; then
    warn "az gave the settings of $app in a form this script does not know, or with a character outside ASCII"
    return 1
  fi
  add_json_mask "$(token "$1" OPERATON_PASSWORD)"
}

load_before() { # checks the before file; $tmp/before is it without CR
  tr -d '\r' <"$before" >"$tmp/before" || die "cannot read $before. Nothing changed."
  valid_settings "$tmp/before" || die "$before is not a complete record of the old settings. Nothing changed."
  add_json_mask "$(token "$tmp/before" OPERATON_PASSWORD)"
}

# $want holds a JSON value (or null) for each of $names.
write_settings() { # write_settings FILE: those that are not null, for az
  local i separator=
  {
    printf '{'
    for i in "${!names[@]}"; do
      [ "${want[$i]}" != null ] || continue
      printf '%s\n  "%s": %s' "$separator" "${names[$i]}" "${want[$i]}"
      separator=,
    done
    printf '\n}\n'
  } >"$1"
  [ -n "$separator" ]
}

differing() { # differing FILE: the names whose value there is not the wanted one
  local i list=
  for i in "${!names[@]}"; do
    [ "$(token "$1" "${names[$i]}")" = "${want[$i]}" ] || list+=" ${names[$i]}"
  done
  printf '%s' "${list# }"
}

# Sets what $want says, reads it back, restarts. $1: what to do when it fails.
apply() {
  local i different absent=()
  unfinished="$app may have been changed already, and Azure may have restarted it by itself; this script did not. $1"
  # A JSON object, not a list with slotSetting: az then leaves the slot settings alone.
  if write_settings "$tmp/new"; then
    az_run "$tmp/set" webapp config appsettings set "${target[@]}" \
      --settings "@$(az_path "$tmp/new")" --output none ||
      die "Setting them failed. $unfinished"
  fi
  for i in "${!names[@]}"; do
    if [ "${want[$i]}" = null ] && [ "$(token "$tmp/current" "${names[$i]}")" != null ]; then
      absent+=("${names[$i]}")
    fi
  done
  if [ "${#absent[@]}" -gt 0 ]; then
    az_run "$tmp/deleted" webapp config appsettings delete "${target[@]}" \
      --setting-names "${absent[@]}" --output none ||
      die "Removing ${absent[*]} failed. $unfinished"
  fi
  read_settings "$tmp/after" ||
    die "The settings could not be read back. $unfinished"
  different=$(differing "$tmp/after")
  [ -z "$different" ] ||
    die "Read back, these are not as they should be: $different. $unfinished"
  say "Read back: all as they should be."
  az_run "$tmp/restarted" webapp restart "${target[@]}" --output none ||
    die "The settings are right, but the restart failed, and $app reads them only when it starts. Repeat this command, or restart $app yourself. $1"
  unfinished=
  say "Restarted $app."
}

switch() {
  local url name
  resolve_file "$2"
  select_app "$1"
  load_file
  refuse_git_tree
  need az
  make_tmp
  say "About to change the App Service $app (resource group $group):"
  say "  ${names[*]}"
  say "to the engine $ENGINE and its account $user, then restart it."
  say "The old settings are recorded first, in $before"

  if [ -e "$before" ] || [ -L "$before" ]; then load_before; fi
  read_settings "$tmp/current" || die "Nothing changed."

  want=()
  for name in "${names[@]}"; do
    case $name in
      E2E_FIXTURES_SYNC | OPERATON_BASE_URL) want+=("\"$ENGINE\"") ;;
      OPERATON_USERNAME) want+=("\"$user\"") ;;
      OPERATON_PASSWORD) want+=("\"${PW[PW_${user^^}]}\"") ;;
    esac
  done

  if [ -f "$tmp/before" ]; then
    say "Kept: $before exists already and stays as it is."
    if [ -n "$(differing "$tmp/current")" ] && ! cmp -s "$tmp/before" "$tmp/current"; then
      say "NOTE: the app's present settings are neither the recorded nor the new ones."
      say "\`back\` restores the recorded ones."
    fi
  else
    url=$(token "$tmp/current" OPERATON_BASE_URL)
    case $url in
      "\"${ENGINE%/engine-rest}\"" | "\"${ENGINE%/engine-rest}/"*)
        die "$app points at the new engine already and there is no $before: the old settings cannot be recorded any more. Nothing changed."
        ;;
    esac
    partial=$(mktemp "$before.tmp.XXXXXX") || die "cannot write next to $file. Nothing changed."
    if ! cat "$tmp/current" >"$partial" || ! mv -f -- "$partial" "$before"; then
      die "cannot write $before. Nothing changed."
    fi
    partial=
    say "Recorded. That file holds the OLD PASSWORD: keep it as safe as the password file."
  fi

  apply "$go_back"
  say "Done: $app uses the new engine."
  say "Check next: its /v1/health answers, with an uptime that started again just now."
  case $which in
    lde)
      say "The fixture sync says \`failed\` until the zorgtoeslag decision is deployed, then"
      say "\`in-sync\` at its next check, at most 15 minutes later. Then the RIP fixtures, and"
      say "only then rba: \"Going live\" in the design has the order."
      ;;
    rba) say "Then sign in on ACC, start a process, and run the ACC e2e suite." ;;
  esac
  say "$go_back"
  if [ "$which" = lde ]; then
    say "(with --rip-merged it leaves the fixture sync off: for once the RIP fixtures are merged)"
  fi
}

back() { # back lde|rba FILE [--rip-merged]
  local i
  resolve_file "$2"
  select_app "$1"
  if [ $# -gt 2 ] && [ "$which" != lde ]; then usage; fi
  [ -f "$before" ] || die "no $before: there is nothing to put back. Nothing changed."
  # The password file itself is not needed; when it is there, its values are masked.
  if [ -r "$file" ] && [ -f "$file" ]; then mask_file "$file"; fi
  need az
  make_tmp
  load_before
  say "About to change the App Service $app (resource group $group):"
  say "  ${names[*]}"
  say "back to what $before recorded, then restart it."

  want=()
  for i in "${!names[@]}"; do
    if [ "${3-}" = --rip-merged ] && [ "${names[$i]}" = E2E_FIXTURES_SYNC ]; then
      want+=('""')
      say "E2E_FIXTURES_SYNC is left empty (--rip-merged): the sync stays off."
    else
      want+=("$(token "$tmp/before" "${names[$i]}")")
      if [ "${want[$i]}" = null ]; then say "${names[$i]} was absent, so it is removed."; fi
    fi
  done
  if [ "$which" = lde ] && [ $# -eq 2 ]; then
    say "NOTE: the shared engine already has the RIP processes. If the nine RIP fixtures are"
    say "merged by now, the sync may add its own copy of each there, as a newer version."
    say "\`back lde --rip-merged\` keeps the sync off."
  fi
  read_settings "$tmp/current" || die "Nothing changed."
  apply "Repeat this command once the cause is gone."
  say "Done: $app has its recorded settings back."
  say "Check next: its /v1/health answers, with an uptime that started again just now."
  say "$before is kept. It holds the old password: delete it when you no longer need it."
}

# --- the command line

[ $# -ge 1 ] || usage
command=$1
shift
case $command in
  generate | check)
    [ $# -eq 1 ] || usage
    "$command" "$1"
    ;;
  send | switch)
    [ $# -eq 2 ] || usage
    "$command" "$1" "$2"
    ;;
  back)
    flags=()
    arguments=()
    for argument in "$@"; do
      case $argument in
        --rip-merged) flags=("$argument") ;;
        --*) usage ;;
        *) arguments+=("$argument") ;;
      esac
    done
    [ "${#arguments[@]}" -eq 2 ] || usage
    back "${arguments[@]}" ${flags[@]+"${flags[@]}"}
    ;;
  *) usage ;;
esac
