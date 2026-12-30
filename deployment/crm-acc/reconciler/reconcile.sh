#!/bin/sh
# Reconciles ACC's CRM on vm-cprmv-acc with the head of acc on GitHub (#615).
# Run every 2 minutes by crm-acc-reconcile.timer, as the crm-acc user. Derived
# from ACC Operaton's reconciler (deployment/operaton-acc/reconciler/reconcile.sh);
# it differs in what a release is, what is verified and what a back-up holds.
# Drift between the reconcilers on this VM is #585. Design:
# docs/superpowers/specs/2026-12-30-crm-acc-reconciler-design.md.
#
# Usage:
#   reconcile.sh                     one run
#   reconcile.sh release-id <commit> the release id of <commit> in the git
#                                    repository of the current directory
#   reconcile.sh retry <release>     take <release> off the failed list, so the
#                                    next run tries it again
#   reconcile.sh adopt <release>     record that <release>, brought up by hand,
#                                    runs: checks first that it is healthy and
#                                    runs the images the release pins
# Env (defaults):
#   CRACC_ROOT                  /opt/crm-acc
#   CRACC_REPO_URL              https://github.com/open-regels/ronl-business-api.git
#   CRACC_BRANCH                acc
#   CRACC_STATUS_FILE           /etc/caddy/sites.d/crm-acc/status/deploy-status.json
#   CRACC_HEALTH_URL            http://127.0.0.1:8083/api/v1/Account
#   CRACC_SETTINGS_URL          http://127.0.0.1:8083/api/v1/Settings
#   CRACC_HEALTH_TIMEOUT        420  seconds `compose up --wait` may take
#   CRACC_VERIFY_TRIES          10   requests to the health URL, 3 seconds apart,
#                                    while the CRM gives no answer
#   CRACC_KEEP_DUMPS            5
#   CRACC_INSTALLED_RECONCILER  /usr/local/lib/crm-acc/reconcile.sh
#   CRACC_LOCK_WAIT             300  seconds retry and adopt wait for a busy run
#
# A release is the content of deployment/crm-acc/compose.yml and of crm/start.sh,
# crm/module and crm/client, not a commit: its id is the first 12 hex characters
# of sha256("compose <blob id>\nstart <blob id>\nmodule <tree id>\nclient <tree
# id>\n"). A merge that changes none of them changes nothing here.
#
# Layout under $CRACC_ROOT: .env (the secrets, never read by this script but to
# redact them, and passed to compose), repo/ (bare clone), releases/<id>/
# (compose.yml and crm/, which it mounts), current -> releases/<id>, backups/, hold, state.json,
# reconcile.lock.
#
# While $CRACC_ROOT/hold exists a run only fetches, asks for the login (below) and
# writes the status: state "held", the file's first line as the reason.
#
# The status is public. It carries only text this script writes; the output of
# the commands it runs goes to stderr (the journal), and any .env value that
# reaches a published string is replaced by [redacted].
#
# A release is verified when the three services are healthy, the health URL answers
# 401 to a request without credentials (the CRM is up and its login is on), and the
# public settings name the sign-in page of IOU's module (the module is in use).
#
# A CRM that answers 200 to that request has its login off and must not stay
# reachable. So every run that did not end with a CRM it verified, also a held
# one, asks once more, and on a 200 stops the CRM (PostgreSQL keeps running)
# and says so in the warning. When a running release is recorded, the hold file is
# written as well, or the next run would start it again. If the stop fails the
# state is "broken" ("held" stays "held") and the next run tries the stop again;
# once it works, that "broken" becomes "failed". Only a 200 does this; adopt never
# stops anything.
#
# After a stop that failed, the warning of every run says that the CRM may be
# open (login_open in state.json), until it answers 401, a stop works, or its
# container has exited. Only the warning says so: last_attempt and the hold file,
# which outlive the danger, say what happened.
#
# Every deploy dumps the database and archives the CRM's files (its keys and the
# uploads) first, and stops when that fails, except until
# a release has run successfully once (ever_ran in state.json): before that there
# is nothing worth keeping, and a dump might not be possible after a first start
# that failed halfway. The volumes are never removed.
#
# A failed deploy restores the release that ran before it, but only when that
# cannot cross a schema migration: the EspoCRM image reference is identical
# and the PostgreSQL major version is the same. Otherwise nothing is restored,
# and the run writes the hold file itself, naming the dump, so nothing starts
# against a database that may be migrated until a person has looked. A failed
# restore is "broken". A first start that fails has nothing to restore: "failed",
# no hold file, and any later release may follow.
#
# migration_risk in state.json names the images that may have changed the
# database. It is written before a release with other images is started, so it
# survives a run that is killed, and goes when a release is recorded as running or
# adopted. Until then a release with other images is refused, and the release that
# ran before is not started either: the hold file is written instead.
#
# A release with a lower EspoCRM version or PostgreSQL major than the one that
# ran last, or one that cannot be read, is refused too: going back means restoring
# a dump and adopting. A refused release is not on the failed list.
#
# A running release that turns unhealthy is re-applied, and when that does not
# help the container crm-acc is recreated; it is never rolled back. If that fails the state
# is "failed" with last_attempt.result "reapply-failed", and the next run tries
# again. That also happens while another release waits, failed or is refused. A
# pull that fails leaves everything else as it is ("waiting"), and so does a dump
# that fails for an upgrade that was cut off, while the dump from before it exists.
#
# Exit: 0, also when a deploy fails or the fetch fails (the status says so);
#       non-zero only on its own errors; 2 on bad usage.

# The single-quoted programs passed to jq are jq, whose $names are jq
# variables (--arg), not shell expansions.
# shellcheck disable=SC2016
set -eu

usage() {
  echo "usage: $0 [release-id <commit> | retry <release> | adopt <release>]" >&2
  exit 2
}

cmd=run
arg=""
case $# in
0) ;;
2)
  cmd=$1
  arg=$2
  ;;
*) usage ;;
esac
case $cmd in
run | release-id) ;;
retry | adopt)
  case $arg in *[!0-9a-f]*) usage ;; esac
  [ "${#arg}" -eq 12 ] || usage
  ;;
*) usage ;;
esac

# release_id <git dir> <commit>: the release id of <commit>; fails when the
# commit lacks one of its parts.
release_id() {
  c=$(git -C "$1" rev-parse --verify -q "$2:deployment/crm-acc/compose.yml") || return 1
  s=$(git -C "$1" rev-parse --verify -q "$2:crm/start.sh") || return 1
  m=$(git -C "$1" rev-parse --verify -q "$2:crm/module") || return 1
  b=$(git -C "$1" rev-parse --verify -q "$2:crm/client") || return 1
  printf 'compose %s\nstart %s\nmodule %s\nclient %s\n' "$c" "$s" "$m" "$b" |
    sha256sum | cut -c1-12
}

if [ "$cmd" = release-id ]; then
  release_id . "$arg" || {
    echo "$arg has no deployment/crm-acc/compose.yml, crm/start.sh, crm/module or crm/client" >&2
    exit 1
  }
  exit 0
fi

root=${CRACC_ROOT:-/opt/crm-acc}
repo_url=${CRACC_REPO_URL:-https://github.com/open-regels/ronl-business-api.git}
branch=${CRACC_BRANCH:-acc}
status_file=${CRACC_STATUS_FILE:-/etc/caddy/sites.d/crm-acc/status/deploy-status.json}
health_url=${CRACC_HEALTH_URL:-http://127.0.0.1:8083/api/v1/Account}
settings_url=${CRACC_SETTINGS_URL:-http://127.0.0.1:8083/api/v1/Settings}
health_timeout=${CRACC_HEALTH_TIMEOUT:-420}
verify_tries=${CRACC_VERIFY_TRIES:-10}
keep_dumps=${CRACC_KEEP_DUMPS:-5}
lock_wait=${CRACC_LOCK_WAIT:-300}
installed=${CRACC_INSTALLED_RECONCILER:-/usr/local/lib/crm-acc/reconcile.sh}
case $health_timeout in '' | *[!0-9]*) usage ;; esac
case $verify_tries in '' | *[!0-9]*) usage ;; esac
case $keep_dumps in '' | *[!0-9]*) usage ;; esac
case $lock_wait in '' | *[!0-9]*) usage ;; esac

dir=$root
repo=$dir/repo
state_file=$dir/state.json
backups=$dir/backups
hold=$dir/hold
project=crm-acc
warning=""
stopped_text="the CRM was stopped because its login was off"
not_stopped_text="the CRM's login was off and stopping it failed"
open_text="the CRM's login is off and stopping it failed: the CRM may be open"
tried=""        # the release brought up last in this run
verified=no     # whether that release, or the running one, passed verify
login_off=""    # the release that answered 200, until one answers 401
asked=no        # whether ask_login ran
closed=""       # what stop_crm did: $stopped_text or $not_stopped_text
dump_failed=no  # whether the dump before a deploy failed
recorded=no     # whether last_attempt is about this run

mkdir -p "$dir/releases" "$backups" "${status_file%/*}"
chmod 0700 "$backups"

# Runs never overlap; a run that finds the lock held leaves quietly. retry and
# adopt, run by a person, wait for it instead, and say so when they give up.
exec 9>"$dir/reconcile.lock"
if [ "$cmd" = run ]; then
  flock -n 9 || exit 0
elif ! flock -w "$lock_wait" 9; then
  echo "a run is busy and held the lock for ${lock_wait}s; $cmd did nothing, try again" >&2
  exit 1
fi

rm -rf "$dir"/.run.* # left by a run that was killed; the lock is ours now
work=$(mktemp -d "$dir/.run.XXXXXX")
# $work/out collects the raw output of the commands run, for the journal only;
# $work/msg the script's own messages, which may be published.
: >"$work/out"
: >"$work/msg"
# leave: on every exit. A run that breaks off (a full disk, the unit's time limit)
# also asks for the login, and stops a CRM that has none.
# shellcheck disable=SC2317,SC2329 # called by the trap
leave() {
  if [ "$cmd" = run ] && [ "$verified" = no ] && [ -z "$closed" ]; then
    if [ -z "$login_off" ] && [ "$asked" = no ]; then ask_login || true; fi
    if [ -n "$login_off" ]; then stop_crm || true; echo "$closed" >&2; fi
  fi
  [ -s "$work/out" ] && cat "$work/out" >&2
  rm -rf "$work"
}
trap leave EXIT
trap 'exit 1' HUP INT TERM

[ -s "$state_file" ] ||
  echo '{"state":null,"target":null,"running":null,"previous":null,"failed":[],"last_attempt":null,"last_backup":null,"ever_ran":false}' >"$state_file"

now() { date -u +%Y-%m-%dT%H:%M:%SZ; }

# say <text>: a message of this script's own, which may be published.
say() { printf '%s\n' "$*" >>"$work/msg"; }

# secrets: the values in .env, as a JSON array, for redaction.
secrets() {
  if [ -r "$dir/.env" ]; then
    sed -n 's/^[A-Za-z_][A-Za-z0-9_]*=//p' "$dir/.env" | sed "s/^[\"']//; s/[\"']\$//" |
      jq -R -s 'split("\n") | map(select(length >= 4))'
  else
    echo '[]'
  fi
}

# jget <filter>: a value from state.json, empty when null.
jget() { jq -r "($1) // empty" "$state_file"; }

# jset [jq options] <filter>: update state.json atomically; left as it is when
# jq cannot write the new one (a full disk), or ever_ran would be lost with it.
jset() {
  jq "$@" "$state_file" >"$state_file.tmp" &&
    mv -f "$state_file.tmp" "$state_file"
}

# bounded <seconds> <command...>: run with a time limit where `timeout` exists.
bounded() {
  if command -v timeout >/dev/null 2>&1; then
    timeout "$@"
  else
    shift
    "$@"
  fi
}

# write_status: the public status from state.json, via a temp file and rename.
# Nothing from .env goes in.
write_status() {
  t=$(jget .target.commit)
  match=null
  if [ -n "$t" ]; then
    if git -C "$repo" show "$t:deployment/crm-acc/reconciler/reconcile.sh" >"$work/reconciler" 2>/dev/null &&
      [ -f "$installed" ] && cmp -s "$work/reconciler" "$installed"; then
      match=true
    else
      match=false
    fi
  fi
  reason=""
  [ -e "$hold" ] && reason=$(head -n 1 "$hold")
  jq --arg at "$(now)" --arg w "$warning" --argjson m "$match" --arg h "$reason" \
    --argjson secrets "$(secrets)" '{
    checked_at: $at,
    state: .state,
    hold_reason: (if .state == "held" then $h else null end),
    target: .target,
    running: .running,
    previous: .previous,
    last_attempt: .last_attempt,
    last_backup: .last_backup,
    reconciler: {commit: .target.commit, matches_repo: $m},
    warning: (if $w == "" then null else $w end)
  } | walk(if type == "string" then reduce $secrets[] as $x (.; split($x) | join("[redacted]")) else . end)
  ' "$state_file" >"$status_file.tmp"
  mv -f "$status_file.tmp" "$status_file"
}

# finish <state>: close a CRM without a login, record the state, write the
# status, end the run.
finish() {
  state=$1
  if [ "$verified" = yes ]; then
    jset 'del(.login_open)'
  elif [ "$cmd" = run ]; then
    close_crm
  fi
  if [ "$(jget .login_open)" = true ]; then warning="${warning:+$warning; }$open_text"; fi
  jset --arg s "$state" '.state = $s | if $s == "broken" then . else del(.stop_failed) end'
  write_status
  exit 0
}

# compose <release> <args...>: docker compose for the project, with a release's file.
compose() {
  r=$1
  shift
  docker compose -p "$project" -f "$dir/releases/$r/compose.yml" --env-file "$dir/.env" "$@"
}

# image_ref <compose file> <service>: the image a service pins.
image_ref() {
  sed 's/#.*//' "$1" | awk -v svc="$2" '
    /^  [a-z0-9-]+:[ ]*$/ { s = $1; sub(":", "", s) }
    s == svc && /^    image:/ { print $2; exit }'
}

# running_digest <container> <ref>: the repo digest of the image the container
# runs, for the repository of <ref>.
running_digest() {
  id=$(docker inspect --format '{{.Image}}' "$1" 2>/dev/null) || return 0
  r=${2%%@*}
  r=${r%:*}
  docker image inspect --format '{{join .RepoDigests "\n"}}' "$id" 2>/dev/null |
    grep "^$r@sha256:" | head -n 1 || true
}

# runs_pinned <container> <ref>: whether the container runs the image <ref> pins.
# An image can have several digests in one repository; any of them counts.
runs_pinned() {
  id=$(docker inspect --format '{{.Image}}' "$1" 2>/dev/null) || return 1
  r=${2%%@*}
  docker image inspect --format '{{join .RepoDigests "\n"}}' "$id" 2>/dev/null |
    grep -qxF "${r%:*}@${2##*@}"
}

# images <release>: the images of a release, pinned and running, as JSON.
images() {
  f=$dir/releases/$1/compose.yml
  o=$(image_ref "$f" crm-acc)
  p=$(image_ref "$f" crm-acc-postgres)
  jq -n --arg o "$o" --arg od "$(running_digest crm-acc "$o")" \
    --arg p "$p" --arg pd "$(running_digest crm-acc-postgres "$p")" '{
      espocrm: {ref: $o, digest: (if $od == "" then null else $od end)},
      postgres: {ref: $p, digest: (if $pd == "" then null else $pd end)}}'
}

# healthy <release>: compose reports both services of <release> healthy.
healthy() {
  [ -f "$dir/releases/$1/compose.yml" ] || return 1
  for svc in crm-acc-postgres crm-acc crm-acc-jobs; do
    h=$(compose "$1" ps --format '{{.Health}}' "$svc" 2>/dev/null) || return 1
    [ "$h" = healthy ] || return 1
  done
}

# answer: ask the CRM for its version without credentials; the HTTP status
# goes in $code, 000 (which curl writes then) or nothing without an answer.
answer() {
  code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 "$health_url" 2>>"$work/out") || true
}

# verify <release>: healthy, the health URL answers 401 without credentials, and
# the settings name IOU's sign-in page.
# Compose's health check only sees an open port, so while there is no answer at
# all the request is repeated; any answer counts at once.
verify() {
  verified=no
  if ! healthy "$1"; then
    say "compose does not report crm-acc, crm-acc-jobs and crm-acc-postgres healthy"
    return 1
  fi
  try=1
  while :; do
    answer
    case $code in '' | 000) ;; *) break ;; esac
    if [ "$try" -ge "$verify_tries" ]; then
      say "GET $health_url gave no answer in $try tries"
      return 1
    fi
    try=$((try + 1))
    sleep 3
  done
  case $code in
  401)
    login_off=""
    case $(curl -s --max-time 10 "$settings_url" 2>>"$work/out") in
    *'"loginView":"iou:views'*) verified=yes ;;
    *)
      say "GET $settings_url does not name IOU's sign-in page: its module is not in use"
      return 1
      ;;
    esac
    ;;
  200)
    login_off=$1
    say "GET $health_url answered 200, expected 401: its login is off"
    return 1
    ;;
  *)
    say "GET $health_url answered $code, expected 401"
    return 1
    ;;
  esac
}

# export_release <commit> <release>: compose.yml and crm/ (start.sh, module and
# client) of <commit> into releases/<release>/. compose.yml mounts ./crm.
export_release() {
  rel=$dir/releases/$2
  rm -rf "$rel" "$work/x" && mkdir -p "$rel" "$work/x" || return 1
  if ! git -C "$repo" archive -o "$work/release.tar" "$1" \
    deployment/crm-acc/compose.yml crm/start.sh crm/module crm/client >>"$work/out" 2>&1 ||
    ! tar -xf "$work/release.tar" -C "$work/x" >>"$work/out" 2>&1; then
    say "export of $1 failed (output in the journal)"
    return 1
  fi
  if [ -n "$(find "$work/x" -type l)" ]; then
    say "release $2 in $1 holds a symlink"
    return 1
  fi
  mv "$work/x/crm" "$rel/crm" &&
    mv "$work/x/deployment/crm-acc/compose.yml" "$rel/compose.yml"
}

# dump <release>: a dump of the database and an archive of the CRM's files into
# backups/, before applying <release>; refused when either fails. The newest
# $keep_dumps are kept, and the one migration_risk names. Skipped until a release
# has run successfully once.
dump() {
  [ "$(jget .ever_ran)" = true ] || return 0
  f=$backups/$(date -u +%Y%m%dT%H%M%SZ)-before-$1.dump
  if ! (umask 077 && docker exec crm-acc-postgres pg_dump -U crm -Fc crm >"$f" 2>>"$work/out"); then
    rm -f "$f"
    say "database dump failed, nothing deployed (output in the journal)"
    return 1
  fi
  if [ ! -s "$f" ]; then
    rm -f "$f"
    say "database dump is empty, nothing deployed"
    return 1
  fi
  # The files that belong to it: EspoCRM keeps its keys and the uploads in data.
  # A container of its own, so that it also works while the CRM is down. tar
  # exits 1 when a file changed while it read, and so does compose when it fails:
  # the archive itself has the last word.
  t=${f%.dump}.files.tar.gz
  (umask 077 && compose "$1" run --rm --no-deps -T --entrypoint tar crm-acc-jobs -czf - \
    --exclude=data/cache --exclude=data/tmp --exclude=data/logs \
    data custom client/custom >"$t" 2>>"$work/out") || [ "$?" -eq 1 ] || rm -f "$t"
  if [ ! -s "$t" ] || ! gzip -t "$t" 2>>"$work/out"; then
    rm -f "$f" "$t"
    say "back-up of the files failed, nothing deployed (output in the journal)"
    return 1
  fi
  jset --arg f "${f##*/}" --arg at "$(now)" '.last_backup = {file: $f, at: $at}'
  # shellcheck disable=SC2012 # names are ours: digits, letters, dashes
  ls -1t "$backups"/*.dump | tail -n +"$((keep_dumps + 1))" | while read -r stale; do
    [ "${stale##*/}" = "$(jget .migration_risk.dump)" ] || rm -f "$stale" "${stale%.dump}.files.tar.gz"
  done
}

# pg_major <image ref>: the leading digits of the tag (16 in postgres:16-alpine@...).
pg_major() {
  t=${1%%@*}
  t=${t##*:}
  expr "$t" : '\([0-9]*\)' || true
}

# safe_restore <from> <to>: whether going back from release <from> to <to>
# cannot cross a schema migration.
safe_restore() {
  a=$dir/releases/$1/compose.yml
  b=$dir/releases/$2/compose.yml
  [ -f "$a" ] && [ -f "$b" ] || return 1
  oa=$(image_ref "$a" crm-acc)
  [ -n "$oa" ] && [ "$oa" = "$(image_ref "$b" crm-acc)" ] || return 1
  pa=$(pg_major "$(image_ref "$a" crm-acc-postgres)")
  [ -n "$pa" ] && [ "$pa" = "$(pg_major "$(image_ref "$b" crm-acc-postgres)")" ]
}

# espo_version <image ref>: the version in the tag (10.0.11
# in espocrm:10.0.11-apache@...); empty when it is not digits and dots alone.
espo_version() {
  t=${1%%@*}
  case $t in *:*) t=${t##*:} ;; *) t="" ;; esac
  t=${t%-apache}
  case $t in *[!0-9.]* | .* | *. | *..*) t="" ;; esac
  printf '%s' "$t"
}

# lower <a> <b>: whether version <a> is lower than <b>, number by number; also
# when either is empty (unreadable).
lower() {
  [ -n "$1" ] && [ -n "$2" ] || return 0
  awk -v a="$1" -v b="$2" 'BEGIN {
    n = split(a, x, "."); m = split(b, y, ".")
    for (i = 1; i <= n || i <= m; i++) {
      if (x[i] + 0 < y[i] + 0) exit 0
      if (x[i] + 0 > y[i] + 0) exit 1
    }
    exit 1
  }'
}

# last_ran: the release that ran last; empty when there is none.
last_ran() { jget '.running.release // .previous.release'; }

# downgrade <release>: whether <release> has a lower EspoCRM version or
# PostgreSQL major than what ran last. An identical image is never one.
downgrade() {
  l=$(last_ran)
  [ "$(jget .ever_ran)" = true ] && [ -n "$l" ] || return 1
  a=$dir/releases/$1/compose.yml
  b=$dir/releases/$l/compose.yml
  [ -f "$a" ] && [ -f "$b" ] || return 0
  oa=$(image_ref "$a" crm-acc)
  ob=$(image_ref "$b" crm-acc)
  if [ -z "$oa" ] || [ "$oa" != "$ob" ]; then
    lower "$(espo_version "$oa")" "$(espo_version "$ob")" && return 0
  fi
  pa=$(image_ref "$a" crm-acc-postgres)
  pb=$(image_ref "$b" crm-acc-postgres)
  if [ -n "$pa" ] && [ "$pa" = "$pb" ]; then return 1; fi
  lower "$(pg_major "$pa")" "$(pg_major "$pb")"
}

# note_risk <release>: before <release> is started: when going back from it to
# what ran last could cross a schema migration, write migration_risk. The dump it
# names stays the one from before the first attempt with these images.
note_risk() {
  [ "$(jget .ever_ran)" = true ] || return 0
  safe_restore "$1" "$(last_ran)" && return 0
  f=$dir/releases/$1/compose.yml
  if ! jset --arg r "$1" --arg o "$(image_ref "$f" crm-acc)" \
    --arg p "$(pg_major "$(image_ref "$f" crm-acc-postgres)")" \
    '.migration_risk = {release: $r, espocrm: $o, postgres_major: $p,
                        dump: (.migration_risk.dump // .last_backup.file)}'; then
    say "writing state.json failed, nothing deployed"
    return 1
  fi
}

# prune: drop every release except running and previous.
prune() {
  keep1=$(jget .running.release)
  keep2=$(jget .previous.release)
  for r in "$dir"/releases/*; do
    [ -d "$r" ] || continue
    s=${r##*/}
    if [ "$s" = "$keep1" ] || [ "$s" = "$keep2" ]; then continue; fi
    rm -rf "$r"
  done
}

# link_current <release>: repoint `current` in one rename (GNU mv -T).
link_current() {
  rm -f "$dir/.current.tmp"
  ln -s "releases/$1" "$dir/.current.tmp"
  mv -fT "$dir/.current.tmp" "$dir/current"
}

# attempt <release> <how>: bring it up and verify. <how> is `restart` (dump the
# database and note the migration risk first), `reapply` (bring the same release
# up again: no dump, as nothing can migrate, and the database may be what is
# down) or `recreate` (as reapply, but replace the CRM's container, which a
# plain `up` leaves alone while it runs, also when it hangs). Messages go to
# $work/msg (emptied first).
attempt() {
  : >"$work/msg" || return 1
  touched=no
  if [ "$2" = restart ]; then
    if ! dump "$1"; then
      dump_failed=yes
      return 1
    fi
    note_risk "$1" || return 1
  fi
  touched=yes
  tried=$1
  verified=no
  # --remove-orphans is limited to containers labelled with this project's name.
  if [ "$2" = recreate ]; then
    set -- --force-recreate --no-deps crm-acc
  else
    set -- --remove-orphans
  fi
  rc=0
  compose "$tried" up -d --wait --wait-timeout "$health_timeout" "$@" >>"$work/out" 2>&1 || rc=$?
  if [ "$rc" -ne 0 ]; then
    say "compose up of $tried failed (exit $rc); its output is in the journal (sudo journalctl -u crm-acc-reconcile)"
    return 1
  fi
  verify "$tried"
}

# record_running <release> <commit>: what runs now, that something ran, and that
# there is no migration risk any more: in one write, so a run killed here cannot
# leave a release that is never dumped, or half of an upgrade.
record_running() {
  jset --arg r "$1" --arg c "$2" --arg at "$(now)" --argjson im "$(images "$1")" '
    (if .running.release == $r then .running.commit = $c | .running.images = $im
     else .previous = .running
       | .running = {release: $r, commit: $c, since: $at, images: $im} end)
    | .ever_ran = true
    | .last_attempt = {release: $r, result: "deployed", at: $at, error: null}
    | del(.migration_risk)'
  link_current "$1"
  prune
}

# record_failure <release>: on the failed list, with the script's messages.
record_failure() {
  jset --arg r "$1" --arg at "$(now)" --arg e "$(tail -n 20 "$work/msg")" '
    .failed = (((.failed // []) - [$r]) + [$r])[-50:]
    | .last_attempt = {release: $r, result: "failed", at: $at, error: $e}
    | del(.stop_failed)'
  recorded=yes
}

# ask_login: one request, without retries; on a 200 $login_off names a release to
# stop the CRM with: what this run or an earlier one brought up, else any.
# A 401, or a container that has exited, ends login_open. Any other answer, or
# none, proves nothing.
ask_login() {
  asked=yes
  answer
  if [ "$code" != 200 ]; then
    if [ "$(jget .login_open)" = true ] && { [ "$code" = 401 ] ||
      [ "$(docker inspect --format '{{.State.Status}}' crm-acc 2>/dev/null)" = exited ]; }; then
      jset 'del(.login_open)'
    fi
    return 0
  fi
  login_off=none
  # shellcheck disable=SC2012 # names are ours: release ids
  for r in "$tried" "$(jget .running.release)" "$(jget .migration_risk.release)" \
    "$(jget .previous.release)" "$(ls "$dir/releases" | head -n 1)"; do
    if [ -n "$r" ] && [ -f "$dir/releases/$r/compose.yml" ]; then
      login_off=$r
      return 0
    fi
  done
}

# stop_crm: stop the CRM that answered without a login, and check that it
# no longer does. What happened goes in $closed; the warning says it was stopped,
# or finish says, for as long as login_open is there, that it may be open.
stop_crm() {
  closed=$not_stopped_text
  if compose "$login_off" stop crm-acc >>"$work/out" 2>&1; then
    answer
    [ "$code" = 200 ] || closed=$stopped_text
  fi
  if [ "$closed" = "$stopped_text" ]; then
    warning="${warning:+$warning; }$closed"
    jset 'del(.login_open)'
  else
    jset '.login_open = true'
  fi
}

# close_crm: ask for the login when this run got no answer about it yet, stop
# a CRM that has none, and leave that in the state, last_attempt and the hold
# file. Adjusts $state.
close_crm() {
  [ -n "$login_off" ] || ask_login
  [ -n "$login_off" ] || return 0
  stop_crm
  if [ "$closed" = "$not_stopped_text" ]; then
    # stop_failed: broken only because of the stop, not of a failed restore.
    case $state in
    held | broken) ;;
    *)
      state=broken
      jset '.stop_failed = true'
      ;;
    esac
  elif [ "$state" = running ] || { [ "$state" = broken ] && [ "$(jget .stop_failed)" = true ]; }; then
    state=failed
  fi
  if [ "$recorded" = yes ]; then
    jset --arg c "$closed" '.last_attempt.error += "\n" + $c'
  fi
  kr=$(jget .running.release)
  if [ ! -e "$hold" ] && [ -n "$kr" ]; then
    # Or the next run would start the running release again.
    printf 'release %s: %s\n' "$kr" "$closed" >"$hold"
  fi
  # A stop that failed in an earlier run worked now: what that run wrote is over.
  if [ "$closed" = "$stopped_text" ]; then
    jset --arg o "$not_stopped_text" --arg c "$closed" '
      if .last_attempt.error then .last_attempt.error |= (split($o) | join($c)) else . end'
    if [ -e "$hold" ] && grep -qF "$not_stopped_text" "$hold"; then
      sed "s/$not_stopped_text/$closed/" "$hold" >"$work/hold"
      mv -f "$work/hold" "$hold"
    fi
  fi
}

# same_risk <release>: whether <release> uses the images that may have changed
# the database (.migration_risk), or there is no such risk.
same_risk() {
  [ -n "$(jget .migration_risk.release)" ] || return 0
  f=$dir/releases/$1/compose.yml
  [ -f "$f" ] || return 1
  [ "$(image_ref "$f" crm-acc)" = "$(jget .migration_risk.espocrm)" ] &&
    [ "$(pg_major "$(image_ref "$f" crm-acc-postgres)")" = "$(jget .migration_risk.postgres_major)" ]
}

# hold_for_risk <reason>: write the hold file, with the dump from before the
# images changed; nothing is known to run any more.
hold_for_risk() {
  b=$(jget .migration_risk.dump)
  printf '%s\ndump: %s\n' "$1" "${b:-none}" >"$hold"
  jset 'if .running then .previous = .running | .running = null else . end'
}

# keep_running: re-apply the running release when it is unhealthy, and recreate
# its CRM when that does not help; never roll back. A warning either way;
# fails when it is still not healthy. When a release with other images was
# started after it, it is not started again: hold.
keep_running() {
  kr=$(jget .running.release)
  [ -n "$kr" ] || return 0
  : >"$work/msg"
  if ! same_risk "$kr"; then
    m=$(jget .migration_risk.release)
    say "release $m was started and may have changed the database; release $kr, with other images, is not started"
    hold_for_risk "$(tail -n 1 "$work/msg")"
    warning="${warning:+$warning; }$(tail -n 1 "$work/msg"): hold file written (dump ${b:-none}); see the runbook"
    return 1
  fi
  verify "$kr" && return 0
  how=re-applied
  if ! attempt "$kr" reapply; then
    how="re-applied it and recreated"
    # Recreating does not turn a login on.
    if [ -n "$login_off" ] || ! attempt "$kr" recreate; then
      warning="${warning:+$warning; }running release $kr was unhealthy; re-applying it failed: $(tail -n 1 "$work/msg")"
      return 1
    fi
  fi
  link_current "$kr"
  warning="${warning:+$warning; }running release $kr was unhealthy; $how it"
}

# deploy <release> <commit>: apply a release other than the running one.
deploy() {
  : >"$work/msg"
  if ! export_release "$2" "$1"; then
    record_failure "$1"
    finish failed
  fi
  old=$(jget .running.release)
  # Whatever is refused or has to wait: what runs is still kept healthy.
  # After a failure that may have migrated the database, only the same images.
  if ! same_risk "$1"; then
    warning="release $1 would start other images than release $(jget .migration_risk.release), whose failed deploy may have migrated the database: restore the dump with the previous release and adopt it first (README, \"Recovering after an image change\")"
    keep_running || true
    finish failed
  fi
  if downgrade "$1"; then
    warning="release $1 would go back to an older EspoCRM or PostgreSQL than release $(last_ran), which ran last and may have changed the database, or its version cannot be read: restore a dump with the older release and adopt it instead (README, \"Recovering after an image change\")"
    keep_running || true
    finish failed
  fi
  # Pull first: a registry that does not answer changes nothing.
  if ! compose "$1" pull -q >>"$work/out" 2>&1; then
    warning="pull of the images of release $1 failed, retried next run (output in the journal)"
    # Not after an upgrade that was cut off: the next run finishes it, no hold.
    if [ -n "$old" ] && same_risk "$old"; then keep_running || true; fi
    finish waiting
  fi
  if attempt "$1" restart; then
    record_running "$1" "$2"
    finish running
  fi
  # An upgrade that was cut off, whose dump from before it is still there: only
  # wait (PostgreSQL may not be ready yet), the next run tries again.
  b=$(jget .migration_risk.dump)
  if [ "$dump_failed" = yes ] && [ -n "$b" ] && [ -s "$backups/$b" ]; then
    warning="$(tail -n 1 "$work/msg"); retried next run, the dump from before release $1 is kept ($b)"
    finish waiting
  fi
  record_failure "$1"
  # A failed dump stops the deploy before anything changed: nothing to restore.
  [ "$touched" = no ] && finish failed
  # After a first start there is nothing to restore, and nothing to protect: the
  # next release may follow, with any images.
  if [ "$(jget .ever_ran)" != true ]; then
    jset '.running = null'
    finish failed
  fi
  # note_risk wrote it: going back could cross a schema migration.
  if [ -n "$(jget .migration_risk.release)" ]; then
    hold_for_risk "deploy of release $1 failed after an image change; nothing restored"
    warning="deploy of $1 failed after an image change: nothing restored, hold file written (dump ${b:-none}); see the runbook"
    finish failed
  fi
  # What to restore: the release that ran before this attempt.
  cand=$old
  if [ -z "$cand" ]; then
    warning="deploy of $1 failed, and no release ran before it to restore"
    finish broken
  fi
  if attempt "$cand" reapply; then
    jset '.last_attempt.result = "restored"'
    link_current "$cand"
    prune
    finish failed
  fi
  warning="restore of $cand failed: $(tail -n 1 "$work/msg")"
  jset '.previous = .running | .running = null'
  finish broken
}

# retry <release>: off the failed list; the next run tries it again.
if [ "$cmd" = retry ]; then
  if ! jq -e --arg r "$arg" 'any(.failed[]?; . == $r)' "$state_file" >/dev/null; then
    echo "release $arg is not on the failed list" >&2
    exit 2
  fi
  jset --arg r "$arg" '.failed -= [$r]'
  st=$(jget .state)
  finish "${st:-waiting}"
fi

# adopt <release>: a person brought <release> up by hand; record it as running.
if [ "$cmd" = adopt ]; then
  if [ ! -f "$dir/releases/$arg/compose.yml" ]; then
    echo "release $arg is not in $dir/releases" >&2
    exit 2
  fi
  if ! verify "$arg"; then
    echo "release $arg is not healthy, not adopted:" >&2
    cat "$work/msg" >&2
    exit 1
  fi
  for c in crm-acc crm-acc-postgres; do
    if ! runs_pinned "$c" "$(image_ref "$dir/releases/$arg/compose.yml" "$c")"; then
      echo "$c does not run the image release $arg pins, not adopted" >&2
      exit 1
    fi
  done
  jset --arg r "$arg" --arg at "$(now)" --argjson im "$(images "$arg")" '
    (if .running.release == $r then .running.commit
     elif .previous.release == $r then .previous.commit
     elif .target.release == $r then .target.commit else null end) as $c
    | .previous = (if .running and .running.release != $r then .running
                   elif .previous.release == $r then null else .previous end)
    | .running = {release: $r, commit: $c, since: $at, images: $im}
    | .failed -= [$r] | .ever_ran = true | del(.migration_risk)'
  link_current "$arg"
  prune
  finish running
fi

# 1. Fetch the branch head into repo/, a bare repository this script owns.
export GIT_TERMINAL_PROMPT=0 GIT_HTTP_LOW_SPEED_LIMIT=1000 GIT_HTTP_LOW_SPEED_TIME=30
gd=$(git -C "$repo" rev-parse --git-dir 2>/dev/null) || gd=""
case $gd in . | .git) ;; *) git init -q --bare "$repo" ;; esac
if ! bounded 120 git -C "$repo" fetch -q --no-tags "$repo_url" \
  "+refs/heads/$branch:refs/remotes/origin/$branch" >"$work/fetch" 2>&1; then
  warning="fetch of $branch from $repo_url failed, nothing changed: $(tail -n 1 "$work/fetch")"
  st=$(jget .state)
  finish "${st:-waiting}"
fi
commit=$(git -C "$repo" rev-parse --verify -q "refs/remotes/origin/$branch^{commit}")
if ! target=$(release_id "$repo" "$commit"); then
  warning="$commit has no deployment/crm-acc/compose.yml, crm/start.sh, crm/module or crm/client, nothing changed"
  st=$(jget .state)
  finish "${st:-waiting}"
fi
jset --arg r "$target" --arg c "$commit" '.target = {release: $r, commit: $c}'

# 2. Hands off while the hold file exists.
[ -e "$hold" ] && finish held

# Without the Docker daemon nothing can be judged: change nothing, say so.
if ! bounded 60 docker info >/dev/null 2>&1; then
  warning="docker daemon not reachable, nothing changed"
  st=$(jget .state)
  [ "$st" = held ] && st=""
  finish "${st:-waiting}"
fi

# 3. Nothing to do when the target runs and is healthy. When it is not,
# re-apply it; never roll back, mark it failed or hold for that: the next run
# tries again.
if [ "$target" = "$(jget .running.release)" ]; then
  jset --arg c "$commit" '.running.commit = $c'
  keep_running && finish running
  jset --arg r "$target" --arg at "$(now)" --arg e "$(tail -n 20 "$work/msg")" '
    .last_attempt = {release: $r, result: "reapply-failed", at: $at, error: $e}'
  recorded=yes
  finish failed
fi

# 4. A failed release is not retried; the fix is a new commit. What runs is
# still kept healthy.
if jq -e --arg r "$target" 'any(.failed[]?; . == $r)' "$state_file" >/dev/null; then
  keep_running || true
  [ "$(jget .state)" = broken ] && finish broken
  finish failed
fi

# 5-9. Export, apply, verify, record, write the status.
deploy "$target" "$commit"
