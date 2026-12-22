#!/bin/sh
# Reconciles ACC Keycloak on vm-cprmv-acc with the head of acc on GitHub (#578,
# #196). Run every 2 minutes by keycloak-acc-reconcile.timer, as the
# keycloak-acc user. Modelled on CPRMV's reconciler
# (deployment/vm/reconciler/reconcile.sh in open-regels/cprmv); drift between
# the two is #585. Design: docs/superpowers/specs/2026-12-22-keycloak-acc-reconciler-design.md.
#
# Usage:
#   reconcile.sh                     one run
#   reconcile.sh release-id <commit> the release id of <commit> in the git
#                                    repository of the current directory
#   reconcile.sh retry <release>     take <release> off the failed list, so the
#                                    next run tries it again
#   reconcile.sh adopt <release>     record that <release>, brought up by hand,
#                                    runs: checks it is healthy first
# Env (defaults):
#   KCACC_ROOT                  /opt/keycloak-acc
#   KCACC_REPO_URL              https://github.com/open-regels/ronl-business-api.git
#   KCACC_BRANCH                acc
#   KCACC_STATUS_FILE           /etc/caddy/sites.d/keycloak-acc/status/deploy-status.json
#   KCACC_HEALTH_URL            http://127.0.0.1:8081/realms/ronl/.well-known/openid-configuration
#   KCACC_ISSUER                https://acc.keycloak.open-regels.nl/realms/ronl
#   KCACC_HEALTH_TIMEOUT        180  seconds `compose up --wait` may take
#   KCACC_KEEP_DUMPS            5
#   KCACC_INSTALLED_RECONCILER  /usr/local/lib/keycloak-acc/reconcile.sh
#
# A release is the content of deployment/keycloak-acc/compose.yml and
# keycloak-themes/ronl, not a commit: its id is the first 12 hex characters of
# sha256("compose <blob id>\ntheme <tree id>\n"). A merge that changes neither
# changes nothing here.
#
# Layout under $KCACC_ROOT: .env (the secrets, never read by this script, only
# passed to compose), repo/ (bare clone), releases/<id>/ (compose.yml and
# themes/ronl/), current -> releases/<id>, themes/ronl/ (what Keycloak mounts),
# backups/, hold, state.json, reconcile.lock.
#
# While $KCACC_ROOT/hold exists a run only fetches and writes the status: state
# "held", the file's first line as the reason.
#
# A failed deploy restores the release that ran before it, but only when that
# cannot cross a schema migration: the Keycloak image reference is identical
# and the PostgreSQL major version is the same. Otherwise nothing is restored,
# and the run writes the hold file itself, naming the dump, so nothing starts
# against a database that may be migrated until a person has looked. A failed
# restore is "broken".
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
# commit has no compose.yml or no theme.
release_id() {
  c=$(git -C "$1" rev-parse --verify -q "$2:deployment/keycloak-acc/compose.yml") || return 1
  t=$(git -C "$1" rev-parse --verify -q "$2:keycloak-themes/ronl") || return 1
  printf 'compose %s\ntheme %s\n' "$c" "$t" | sha256sum | cut -c1-12
}

if [ "$cmd" = release-id ]; then
  release_id . "$arg" || {
    echo "$arg has no deployment/keycloak-acc/compose.yml or keycloak-themes/ronl" >&2
    exit 1
  }
  exit 0
fi

root=${KCACC_ROOT:-/opt/keycloak-acc}
repo_url=${KCACC_REPO_URL:-https://github.com/open-regels/ronl-business-api.git}
branch=${KCACC_BRANCH:-acc}
status_file=${KCACC_STATUS_FILE:-/etc/caddy/sites.d/keycloak-acc/status/deploy-status.json}
health_url=${KCACC_HEALTH_URL:-http://127.0.0.1:8081/realms/ronl/.well-known/openid-configuration}
issuer=${KCACC_ISSUER:-https://acc.keycloak.open-regels.nl/realms/ronl}
health_timeout=${KCACC_HEALTH_TIMEOUT:-180}
keep_dumps=${KCACC_KEEP_DUMPS:-5}
installed=${KCACC_INSTALLED_RECONCILER:-/usr/local/lib/keycloak-acc/reconcile.sh}
case $health_timeout in '' | *[!0-9]*) usage ;; esac
case $keep_dumps in '' | *[!0-9]*) usage ;; esac

dir=$root
repo=$dir/repo
state_file=$dir/state.json
themes=$dir/themes
backups=$dir/backups
hold=$dir/hold
project=keycloak-acc
warning=""

mkdir -p "$dir/releases" "$themes" "$backups" "${status_file%/*}"
chmod 0700 "$backups"

# Runs never overlap; a run that finds the lock held leaves quietly.
exec 9>"$dir/reconcile.lock"
flock -n 9 || exit 0

rm -rf "$dir"/.run.* # left by a run that was killed; the lock is ours now
work=$(mktemp -d "$dir/.run.XXXXXX")
trap 'rm -rf "$work"' EXIT
trap 'exit 1' HUP INT TERM

[ -s "$state_file" ] ||
  echo '{"state":null,"target":null,"running":null,"previous":null,"failed":[],"last_attempt":null,"last_backup":null}' >"$state_file"

now() { date -u +%Y-%m-%dT%H:%M:%SZ; }

# jget <filter>: a value from state.json, empty when null.
jget() { jq -r "($1) // empty" "$state_file"; }

# jset [jq options] <filter>: update state.json atomically.
jset() {
  jq "$@" "$state_file" >"$state_file.tmp"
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
    if git -C "$repo" show "$t:deployment/keycloak-acc/reconciler/reconcile.sh" >"$work/reconciler" 2>/dev/null &&
      [ -f "$installed" ] && cmp -s "$work/reconciler" "$installed"; then
      match=true
    else
      match=false
    fi
  fi
  reason=""
  [ -e "$hold" ] && reason=$(head -n 1 "$hold")
  jq --arg at "$(now)" --arg w "$warning" --argjson m "$match" --arg h "$reason" '{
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
  }' "$state_file" >"$status_file.tmp"
  mv -f "$status_file.tmp" "$status_file"
}

# finish <state>: record the state, write the status, end the run.
finish() {
  jset --arg s "$1" '.state = $s'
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

# images <release>: the images of a release, pinned and running, as JSON.
images() {
  f=$dir/releases/$1/compose.yml
  k=$(image_ref "$f" keycloak-acc)
  p=$(image_ref "$f" keycloak-acc-postgres)
  jq -n --arg k "$k" --arg kd "$(running_digest keycloak-acc "$k")" \
    --arg p "$p" --arg pd "$(running_digest keycloak-acc-postgres "$p")" '{
      keycloak: {ref: $k, digest: (if $kd == "" then null else $kd end)},
      postgres: {ref: $p, digest: (if $pd == "" then null else $pd end)}}'
}

# healthy <release>: compose reports both services of <release> healthy.
healthy() {
  [ -f "$dir/releases/$1/compose.yml" ] || return 1
  for svc in keycloak-acc-postgres keycloak-acc; do
    h=$(compose "$1" ps --format '{{.Health}}' "$svc" 2>/dev/null) || return 1
    [ "$h" = healthy ] || return 1
  done
}

# verify <release>: healthy, and the discovery document names the issuer.
# Output goes to $work/out.
verify() {
  if ! healthy "$1"; then
    echo "compose does not report keycloak-acc and keycloak-acc-postgres healthy" >>"$work/out"
    return 1
  fi
  if ! body=$(curl -fsS --max-time 10 "$health_url" 2>>"$work/out"); then
    echo "GET $health_url failed" >>"$work/out"
    return 1
  fi
  got=$(printf '%s' "$body" | jq -r '.issuer // "null"' 2>/dev/null) || got=unreadable
  if [ "$got" != "$issuer" ]; then
    echo "GET $health_url reports issuer $got, expected $issuer" >>"$work/out"
    return 1
  fi
  if [ ! -f "$themes/ronl/login/theme.properties" ]; then
    echo "the theme has no login/theme.properties" >>"$work/out"
    return 1
  fi
}

# export_release <commit> <release>: compose.yml and themes/ronl of <commit>
# into releases/<release>/. Output goes to $work/out.
export_release() {
  rel=$dir/releases/$2
  rm -rf "$rel" "$work/x" && mkdir -p "$rel/themes" "$work/x" || return 1
  git -C "$repo" archive -o "$work/release.tar" "$1" \
    deployment/keycloak-acc/compose.yml keycloak-themes/ronl >>"$work/out" 2>&1 || return 1
  tar -xf "$work/release.tar" -C "$work/x" >>"$work/out" 2>&1 || return 1
  if [ -L "$work/x/deployment/keycloak-acc/compose.yml" ] || [ -n "$(find "$work/x/keycloak-themes" -type l)" ]; then
    echo "compose.yml or the theme in $1 holds a symlink" >>"$work/out"
    return 1
  fi
  mv "$work/x/deployment/keycloak-acc/compose.yml" "$rel/compose.yml" &&
    mv "$work/x/keycloak-themes/ronl" "$rel/themes/ronl"
}

# install_theme <release>: make the release's theme the one Keycloak mounts. The
# new copy is put next to it first, so the swap is two renames.
install_theme() {
  rm -rf "$themes/.ronl.new" "$themes/.ronl.old"
  cp -R "$dir/releases/$1/themes/ronl" "$themes/.ronl.new" || return 1
  if [ -e "$themes/ronl" ]; then
    mv "$themes/ronl" "$themes/.ronl.old" || return 1
  fi
  mv "$themes/.ronl.new" "$themes/ronl" || return 1
  rm -rf "$themes/.ronl.old"
}

# kc_command <compose file>: start-dev when the keycloak-acc service runs
# `start-dev`, else what it runs (empty when it names no command).
kc_command() {
  sed 's/#.*//' "$1" | awk '
    /^  [a-z0-9-]+:[ ]*$/ { s = $1; sub(":", "", s); next }
    s == "keycloak-acc" && /^    command:/ { c = 1; v = $0; sub(/^    command:[ ]*/, "", v); if (v != "") { print v; exit }; next }
    s == "keycloak-acc" && c && /^      - / { v = $0; sub(/^      - /, "", v); print v; exit }
    /^    [a-z]/ { c = 0 }' | tr -d "\"',[]" | awk '{ print $1 }'
}

# restart_needed <release>: whether applying <release> over the running one
# restarts anything. Not when only the theme changed and Keycloak runs
# start-dev, which does not cache themes.
restart_needed() {
  r=$(jget .running.release)
  old=$dir/releases/$r/compose.yml
  [ -n "$r" ] && [ -f "$old" ] || return 0
  cmp -s "$old" "$dir/releases/$1/compose.yml" || return 0
  [ "$(kc_command "$old")" != start-dev ]
}

# dump <release>: a dump of the database into backups/, before applying
# <release>; refused when pg_dump fails or writes nothing. The newest
# $keep_dumps are kept. Output goes to $work/out.
dump() {
  f=$backups/$(date -u +%Y%m%dT%H%M%SZ)-before-$1.dump
  if ! (umask 077 && docker exec keycloak-acc-postgres pg_dump -U keycloak -Fc keycloak >"$f" 2>>"$work/out"); then
    rm -f "$f"
    echo "database dump failed, nothing deployed" >>"$work/out"
    return 1
  fi
  if [ ! -s "$f" ]; then
    rm -f "$f"
    echo "database dump is empty, nothing deployed" >>"$work/out"
    return 1
  fi
  jset --arg f "${f##*/}" --arg at "$(now)" '.last_backup = {file: $f, at: $at}'
  # shellcheck disable=SC2012 # names are ours: digits, letters, dashes
  ls -1t "$backups"/*.dump | tail -n +"$((keep_dumps + 1))" | while read -r old; do rm -f "$old"; done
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
  ka=$(image_ref "$a" keycloak-acc)
  [ -n "$ka" ] && [ "$ka" = "$(image_ref "$b" keycloak-acc)" ] || return 1
  pa=$(pg_major "$(image_ref "$a" keycloak-acc-postgres)")
  [ -n "$pa" ] && [ "$pa" = "$(pg_major "$(image_ref "$b" keycloak-acc-postgres)")" ]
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

# attempt <release> <how>: put its theme in place and verify. <how> is `theme`
# (nothing else), `restart` (dump the database first, then bring the release
# up) or `reapply` (bring the same release up again: no dump, as nothing can
# migrate, and the database may be what is down). Output goes to $work/out
# (emptied first).
attempt() {
  : >"$work/out" || return 1
  touched=no
  if [ "$2" = restart ]; then
    dump "$1" || return 1
  fi
  touched=yes
  install_theme "$1" >>"$work/out" 2>&1 || return 1
  if [ "$2" != theme ]; then
    compose "$1" up -d --wait --wait-timeout "$health_timeout" --remove-orphans >>"$work/out" 2>&1 || return 1
  fi
  verify "$1"
}

# record_running <release> <commit>: what runs now.
record_running() {
  at=$(now)
  im=$(images "$1")
  if [ "$(jget .running.release)" = "$1" ]; then
    jset --arg c "$2" --argjson im "$im" '.running.commit = $c | .running.images = $im'
  else
    jset --arg r "$1" --arg c "$2" --arg at "$at" --argjson im "$im" '
      .previous = .running
      | .running = {release: $r, commit: $c, since: $at, images: $im}'
  fi
  jset --arg r "$1" --arg at "$at" '.last_attempt = {release: $r, result: "deployed", at: $at, error: null}'
  link_current "$1"
  prune
}

# record_failure <release>: on the failed list, with the tail of $work/out.
record_failure() {
  jset --arg r "$1" --arg at "$(now)" --arg e "$(tail -n 20 "$work/out")" '
    .failed = (((.failed // []) - [$r]) + [$r])[-50:]
    | .last_attempt = {release: $r, result: "failed", at: $at, error: $e}'
}

# keep_running: while the target is not deployed, re-apply the running release
# when it is unhealthy. Only a warning either way.
keep_running() {
  r=$(jget .running.release)
  [ -n "$r" ] || return 0
  : >"$work/out"
  verify "$r" && return 0
  if attempt "$r" reapply; then
    link_current "$r"
    note="running release $r was unhealthy; re-applied it"
  else
    note="running release $r was unhealthy; re-applying it failed: $(tail -n 1 "$work/out")"
  fi
  warning="${warning:+$warning; }$note"
}

# deploy <release> <commit> [reapply]: apply it.
deploy() {
  : >"$work/out"
  if [ "${3:-}" = reapply ] && [ -f "$dir/releases/$1/compose.yml" ]; then
    how=reapply
  elif export_release "$2" "$1"; then
    how=$(restart_needed "$1" && echo restart || echo theme)
  else
    record_failure "$1"
    finish failed
  fi
  if attempt "$1" "$how"; then
    record_running "$1" "$2"
    finish running
  fi
  record_failure "$1"
  # A failed dump stops the deploy before anything changed: nothing to restore.
  [ "$touched" = no ] && finish failed
  old=$(jget .running.release)
  # A theme-only change: put the running release's theme back.
  if [ "$how" = theme ]; then
    if attempt "$old" theme; then
      jset '.last_attempt.result = "restored"'
      finish failed
    fi
    warning="restore of the theme of $old failed: $(tail -n 1 "$work/out")"
    jset '.previous = .running | .running = null'
    finish broken
  fi
  # What to restore: the release that ran before this attempt, or, when the
  # attempt was a re-apply of the running release, the one before that.
  if [ -n "$old" ] && [ "$old" != "$1" ]; then
    cand=$old
  else
    cand=$(jget .previous.release)
    [ "$cand" != "$1" ] || cand=""
  fi
  if [ -z "$cand" ]; then
    jset '.running = null'
    finish failed
  fi
  if ! safe_restore "$1" "$cand"; then
    b=$(jget .last_backup.file)
    printf 'deploy of release %s failed after an image change; nothing restored\ndump: %s\n' "$1" "${b:-none}" >"$hold"
    warning="deploy of $1 failed after an image change: nothing restored, hold file written (dump ${b:-none}); see the runbook"
    if [ "$cand" = "$old" ]; then
      jset '.previous = .running | .running = null'
    else
      jset '.running = null'
    fi
    finish failed
  fi
  if attempt "$cand" reapply; then
    if [ "$cand" != "$old" ]; then
      jset --arg at "$(now)" --argjson im "$(images "$cand")" '
        .running = (.previous + {since: $at, images: $im}) | .previous = null'
    fi
    jset '.last_attempt.result = "restored"'
    link_current "$cand"
    prune
    finish failed
  fi
  warning="restore of $cand failed: $(tail -n 1 "$work/out")"
  if [ "$cand" = "$old" ]; then
    jset '.previous = .running | .running = null'
  else
    jset '.running = null'
  fi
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
  : >"$work/out"
  # Its theme, not the one of a failed release that may still be in place.
  if ! install_theme "$arg" >>"$work/out" 2>&1 || ! verify "$arg"; then
    echo "release $arg is not healthy, not adopted:" >&2
    cat "$work/out" >&2
    exit 1
  fi
  jset --arg r "$arg" --arg at "$(now)" --argjson im "$(images "$arg")" '
    (if .running.release == $r then .running.commit
     elif .previous.release == $r then .previous.commit
     elif .target.release == $r then .target.commit else null end) as $c
    | .previous = (if .running and .running.release != $r then .running
                   elif .previous.release == $r then null else .previous end)
    | .running = {release: $r, commit: $c, since: $at, images: $im}
    | .failed -= [$r]'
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
  warning="$commit has no deployment/keycloak-acc/compose.yml or keycloak-themes/ronl, nothing changed"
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

# 3. Nothing to do when the target runs and is healthy; re-apply it when not.
if [ "$target" = "$(jget .running.release)" ]; then
  : >"$work/out"
  if verify "$target"; then
    jset --arg c "$commit" '.running.commit = $c'
    finish running
  fi
  deploy "$target" "$commit" reapply
fi

# 4. A failed release is not retried; the fix is a new commit. What runs is
# still kept healthy.
if jq -e --arg r "$target" 'any(.failed[]?; . == $r)' "$state_file" >/dev/null; then
  keep_running
  [ "$(jget .state)" = broken ] && finish broken
  finish failed
fi

# 5-9. Export, apply, verify, record, write the status.
deploy "$target" "$commit"
