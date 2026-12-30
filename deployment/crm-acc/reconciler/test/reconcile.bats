#!/usr/bin/env bats
# Tests for deployment/crm-acc/reconciler/reconcile.sh.
# No network: the "GitHub repository" is a local bare repo, and `docker` and
# `curl` are the stubs in test/stubs/, put first on PATH. The stubs log every
# call to $STUB_DIR/calls.log and are driven by files in $STUB_DIR:
#   daemon_down              `docker info` fails (daemon not reachable)
#   up_fails_<release>       `docker compose ... up` for <release> fails
#   up_fails_late_<release>  the same, but its containers do run afterwards
#   up_heals, recreate_heals a plain `up`, or one with --force-recreate, removes
#                            ps_health
#   up_prints_secret         `docker compose ... up` fails, printing the file's
#                            content as Compose prints a broken .env line
#   stop_fails               `docker compose ... stop` fails; otherwise nothing
#                            is up after it
#   stop_misses              `docker compose ... stop` succeeds, but the CRM
#                            still runs
#   pull_fails_<release>     `docker compose ... pull` for <release> fails
#   ps_health                what `docker compose ps` reports (default: healthy
#                            once something was brought up, else nothing)
#   dump_fails, dump_empty   `docker exec ... pg_dump` fails, or writes nothing
#   files_status             the exit status of `docker compose ... run`, which
#                            archives the files (default 0)
#   files_cut                that archive is cut off
#   login_view_missing       the public settings name no sign-in page of IOU
#   version_status           the HTTP status /api/v1/Account answers with
#                            (default 401; nothing up = connection refused)
#   version_status_<release> the same, while <release> is the one brought up
#   version_refused          how many more calls to it are refused first
#   image_digest_<container> the repo digest the running image reports
#                            (default: the image pinned in the compose.yml
#                            last brought up)
# Assumes git, jq, flock (util-linux) and coreutils are on PATH: this file
# installs nothing. `sleep` is a stub too, so retries take no time.
# Runs the script with `sh` (dash on Debian and Ubuntu).

OP_REF=espocrm:10.0.11-apache@sha256:1111111111111111111111111111111111111111111111111111111111111111
PG_REF=postgres:16-alpine@sha256:2222222222222222222222222222222222222222222222222222222222222222

setup() {
  SRC="$(cd "$BATS_TEST_DIRNAME/.." && pwd)"
  SCRIPT="$SRC/reconcile.sh"
  export STUB_DIR="$BATS_TEST_TMPDIR/stub"
  mkdir -p "$STUB_DIR"
  export PATH="$SRC/test/stubs:$PATH"
  export CRACC_ROOT="$BATS_TEST_TMPDIR/opt"
  export CRACC_REPO_URL="$BATS_TEST_TMPDIR/origin.git"
  export CRACC_STATUS_FILE="$BATS_TEST_TMPDIR/status/deploy-status.json"
  export CRACC_INSTALLED_RECONCILER="$SCRIPT"
  unset CRACC_BRANCH CRACC_HEALTH_URL CRACC_HEALTH_TIMEOUT CRACC_KEEP_DUMPS
  unset CRACC_VERIFY_TRIES CRACC_LOCK_WAIT
  STATUS="$CRACC_STATUS_FILE"
  mkdir -p "$CRACC_ROOT"
  printf 'CRM_ADMIN_PASSWORD=SECRET-MARKER-1\nCRM_DB_PASSWORD=SECRET-MARKER-2\n' >"$CRACC_ROOT/.env"

  git init -q --bare "$CRACC_REPO_URL"
  WORK="$BATS_TEST_TMPDIR/work"
  git init -q "$WORK"
  mkdir -p "$WORK/deployment/crm-acc/reconciler"
  cp "$SCRIPT" "$WORK/deployment/crm-acc/reconciler/reconcile.sh"
  mkdir -p "$WORK/crm/module/Iou" "$WORK/crm/client/iou"
  echo start >"$WORK/crm/start.sh"
  echo module >"$WORK/crm/module/Iou/a.php"
  echo client >"$WORK/crm/client/iou/a.js"
  write_compose
}

# write_compose [espocrm ref] [postgres ref] [label]: compose.yml in the shape
# of the real one.
write_compose() {
  cat >"$WORK/deployment/crm-acc/compose.yml" <<EOF
# ${3:-first}
name: crm-acc
services:
  crm-acc-postgres:
    image: ${2:-$PG_REF}
    container_name: crm-acc-postgres
  crm-acc:
    image: ${1:-$OP_REF}
    container_name: crm-acc
EOF
}

# push <message>: commit the work tree as the new head of acc; sets $SHA and $REL.
push() {
  git -C "$WORK" add -A
  git -C "$WORK" -c user.name=t -c user.email=t@example.invalid commit -q -m "$1"
  git -C "$WORK" push -q "$CRACC_REPO_URL" HEAD:refs/heads/acc
  SHA="$(git -C "$WORK" rev-parse HEAD)"
  REL="$(release_of "$SHA")"
}

# release_of <commit>: the release id, by the formula in the plan.
release_of() {
  printf 'compose %s\nstart %s\nmodule %s\nclient %s\n' \
    "$(git -C "$WORK" rev-parse "$1:deployment/crm-acc/compose.yml")" \
    "$(git -C "$WORK" rev-parse "$1:crm/start.sh")" \
    "$(git -C "$WORK" rev-parse "$1:crm/module")" \
    "$(git -C "$WORK" rev-parse "$1:crm/client")" |
    sha256sum | cut -c1-12
}

reconcile() { sh "$SCRIPT" "$@"; }
st() { jq -r "$@" "$STATUS"; }
state() { jq -r "$@" "$CRACC_ROOT/state.json"; }
calls() { cat "$STUB_DIR/calls.log" 2>/dev/null || true; }
ups() { calls | grep '^docker compose .* up ' || true; }
stops() { calls | grep '^docker compose .* stop ' || true; }
dumps() { calls | grep '^docker exec .*pg_dump' || true; }
clear_calls() { rm -f "$STUB_DIR/calls.log"; }
# absent <grep args>: no match. Not `! grep`: bats ignores a failing `!` line
# unless it is the last of its test.
absent() { if grep "$@"; then return 1; fi; }

# by_hand <release>: a person brings <release> up.
by_hand() {
  echo "$1" >"$STUB_DIR/last_up"
  cp "$CRACC_ROOT/releases/$1/compose.yml" "$STUB_DIR/up_compose"
  echo "$STUB_DIR/up_compose" >"$STUB_DIR/last_compose"
}

# deploy <message>: push and reconcile successfully.
deploy() {
  push "$1"
  run reconcile
  [ "$status" -eq 0 ]
  [ "$(st .state)" = running ]
  [ "$(st .running.release)" = "$REL" ]
}

@test "first run deploys the release and reports running" {
  push first
  run reconcile
  [ "$status" -eq 0 ]
  [ "$(st .state)" = running ]
  [ "$(st .running.release)" = "$REL" ]
  [ "$(st .running.commit)" = "$SHA" ]
  [ "$(st .target.release)" = "$REL" ]
  [ "$(ups | wc -l)" -eq 1 ]
  [ "$(readlink "$CRACC_ROOT/current")" = "releases/$REL" ]
  [ "$(st .running.images.espocrm.ref)" = "$OP_REF" ]
  [ "$(st .running.images.espocrm.digest)" = "espocrm@sha256:1111111111111111111111111111111111111111111111111111111111111111" ]
  [ "$(st .running.images.postgres.ref)" = "$PG_REF" ]
  [ "$(st .reconciler.matches_repo)" = true ]
}

@test "release-id prints the release id of a commit" {
  push first
  run sh -c "cd '$WORK' && sh '$SCRIPT' release-id $SHA"
  [ "$status" -eq 0 ]
  [ "$output" = "$REL" ]
}

@test "a merge outside compose.yml changes nothing" {
  deploy first
  first=$REL
  clear_calls
  echo docs >"$WORK/deployment/crm-acc/README.md"
  echo "# changed" >>"$WORK/deployment/crm-acc/reconciler/reconcile.sh"
  echo site >"$WORK/deployment/crm-acc/crm-acc.caddy"
  push "unrelated"
  [ "$REL" = "$first" ]
  run reconcile
  [ "$status" -eq 0 ]
  [ -z "$(ups)" ]
  [ "$(st .state)" = running ]
  [ "$(st .running.release)" = "$first" ]
  [ "$(st .target.commit)" = "$SHA" ]
}

@test "a held run deploys nothing" {
  deploy first
  printf 'manual restore\nmore detail\n' >"$CRACC_ROOT/hold"
  clear_calls
  write_compose "" "" second
  push second
  run reconcile
  [ "$status" -eq 0 ]
  [ -z "$(ups)" ]
  [ -z "$(dumps)" ]
  [ "$(st .state)" = held ]
  [ "$(st .hold_reason)" = "manual restore" ]
  [ "$(st .target.commit)" = "$SHA" ]
}

@test "removing the hold file hands control back" {
  deploy first
  echo "manual work" >"$CRACC_ROOT/hold"
  write_compose "" "" second
  push second
  run reconcile
  [ "$(st .state)" = held ]
  rm "$CRACC_ROOT/hold"
  run reconcile
  [ "$(st .state)" = running ]
  [ "$(st .running.release)" = "$REL" ]
  [ "$(st .hold_reason)" = null ]
}

@test "the status holds no .env value" {
  deploy first
  absent -q SECRET-MARKER "$STATUS"
  absent -q SECRET-MARKER "$CRACC_ROOT/state.json"
}

@test "a run that finds the lock held leaves" {
  deploy first
  before=$(cat "$STATUS")
  write_compose "" "" second
  push second
  clear_calls
  run sh -c "flock -n 9 && sh '$SCRIPT'" 9>"$CRACC_ROOT/reconcile.lock"
  [ "$status" -eq 0 ]
  [ -z "$(calls)" ]
  [ "$(cat "$STATUS")" = "$before" ]
}

@test "a failed fetch changes nothing and says so" {
  deploy first
  clear_calls
  export CRACC_REPO_URL="$BATS_TEST_TMPDIR/missing.git"
  run reconcile
  [ "$status" -eq 0 ]
  [ -z "$(ups)" ]
  [ "$(st .state)" = running ]
  case "$(st .warning)" in "fetch of acc"*) ;; *) false ;; esac
}

@test "the daemon down changes nothing" {
  deploy first
  write_compose "" "" second
  push second
  touch "$STUB_DIR/daemon_down"
  clear_calls
  run reconcile
  [ "$status" -eq 0 ]
  [ -z "$(ups)" ]
  [ "$(st .warning)" = "docker daemon not reachable, nothing changed" ]
}

@test "bad usage exits 2" {
  run reconcile nonsense
  [ "$status" -eq 2 ]
}

@test "a compose change dumps first, then brings the release up" {
  deploy first
  clear_calls
  write_compose "" "" second
  push second
  run reconcile
  [ "$status" -eq 0 ]
  [ "$(st .running.release)" = "$REL" ]
  dump_line=$(calls | grep -n 'pg_dump' | cut -d: -f1)
  up_line=$(calls | grep -n ' up ' | cut -d: -f1)
  [ -n "$dump_line" ] && [ -n "$up_line" ] && [ "$dump_line" -lt "$up_line" ]
  f="$CRACC_ROOT/backups/$(st .last_backup.file)"
  [ -s "$f" ]
  [ "$(stat -c %a "$f")" = 600 ]
  [ "$(stat -c %a "$CRACC_ROOT/backups")" = 700 ]
}

@test "a failed dump stops the deploy" {
  deploy first
  first=$REL
  touch "$STUB_DIR/dump_fails"
  clear_calls
  write_compose "" "" second
  push second
  run reconcile
  [ "$status" -eq 0 ]
  [ -z "$(ups)" ]
  [ "$(st .state)" = failed ]
  [ "$(st .running.release)" = "$first" ]
  case "$(st .last_attempt.error)" in *dump*) ;; *) false ;; esac
}

@test "a failed or cut-off archive of the files stops the deploy, and leaves nothing" {
  deploy first
  first=$REL
  n=1
  for how in files_cut "files_status 2"; do
    rm -f "$STUB_DIR"/files_*
    # shellcheck disable=SC2086 # a name and its content
    set -- $how
    echo "${2:-}" >"$STUB_DIR/$1"
    [ "$1" = files_cut ] || touch "$STUB_DIR/files_cut"
    clear_calls
    n=$((n + 1))
    write_compose "" "" "change $n"
    push "change $n"
    run reconcile
    [ "$status" -eq 0 ]
    [ -z "$(ups)" ]
    [ "$(st .state)" = failed ]
    [ "$(st .running.release)" = "$first" ]
    [[ "$(st .last_attempt.error)" == *"back-up of the files failed"* ]]
    [ -z "$(find "$CRACC_ROOT/backups" -type f)" ]
  done
}

@test "a file that changes while it is archived is no failure" {
  deploy first
  echo 1 >"$STUB_DIR/files_status"
  write_compose "" "" second
  deploy second
}

@test "the archive is made before the new release starts, readable for its owner only" {
  deploy first
  clear_calls
  write_compose "" "" second
  deploy second
  run_line=$(calls | grep -n ' run --rm --no-deps ' | cut -d: -f1)
  up_line=$(calls | grep -n ' up ' | cut -d: -f1)
  [ "$run_line" -lt "$up_line" ]
  f="$CRACC_ROOT/backups/$(st .last_backup.file)"
  [ "$(stat -c %a "${f%.dump}.files.tar.gz")" = 600 ]
}

@test "a change to the module, the browser part or start.sh is a release" {
  deploy first
  for f in module/Iou/a.php client/iou/a.js start.sh; do
    before=$REL
    echo changed >>"$WORK/crm/$f"
    deploy "$f"
    [ "$REL" != "$before" ]
    grep -q changed "$CRACC_ROOT/releases/$REL/crm/$f"
  done
}

@test "another file in crm/ is no release, and is not exported" {
  deploy first
  first=$REL
  clear_calls
  echo x >"$WORK/crm/Dockerfile"
  push dockerfile
  [ "$REL" = "$first" ]
  run reconcile
  [ "$status" -eq 0 ]
  [ -z "$(ups)" ]
  echo y >>"$WORK/crm/start.sh"
  deploy start
  [ ! -e "$CRACC_ROOT/releases/$REL/crm/Dockerfile" ]
}

@test "a release with a symlink in crm/ is refused" {
  deploy first
  first=$REL
  ln -s /etc/passwd "$WORK/crm/module/Iou/link"
  push link
  run reconcile
  [ "$status" -eq 0 ]
  [ "$(st .state)" = failed ]
  [ "$(st .running.release)" = "$first" ]
  [[ "$(st .last_attempt.error)" == *symlink* ]]
}

@test "without a part of crm/ in acc nothing changes" {
  deploy first
  first=$REL
  clear_calls
  git -C "$WORK" rm -rq crm/client
  git -C "$WORK" -c user.name=t -c user.email=t@example.invalid commit -q -m gone
  git -C "$WORK" push -q "$CRACC_REPO_URL" HEAD:refs/heads/acc
  run reconcile
  [ "$status" -eq 0 ]
  [ -z "$(ups)" ]
  [ "$(st .running.release)" = "$first" ]
  [[ "$(st .warning)" == *"nothing changed"* ]]
}

@test "a CRM without IOU's sign-in page fails verification" {
  touch "$STUB_DIR/login_view_missing"
  push first
  run reconcile
  [ "$status" -eq 0 ]
  [ "$(st .state)" = failed ]
  [[ "$(st .last_attempt.error)" == *"sign-in page"* ]]
  [ -z "$(stops)" ]
}

@test "an empty dump stops the deploy" {
  deploy first
  first=$REL
  touch "$STUB_DIR/dump_empty"
  clear_calls
  write_compose "" "" second
  push second
  run reconcile
  [ -z "$(ups)" ]
  [ "$(st .state)" = failed ]
  [ "$(st .running.release)" = "$first" ]
  case "$(st .last_attempt.error)" in *dump*) ;; *) false ;; esac
  [ -z "$(find "$CRACC_ROOT/backups" -type f -size 0)" ]
}

@test "only the newest five dumps are kept" {
  deploy first
  for n in 2 3 4 5 6 7; do
    write_compose "" "" "change $n"
    deploy "change $n"
  done
  [ "$(find "$CRACC_ROOT/backups" -name "*.dump" | wc -l)" -eq 5 ]
  # Each with its archive, and no archive left without its dump.
  [ "$(find "$CRACC_ROOT/backups" -type f | wc -l)" -eq 10 ]
  f="$CRACC_ROOT/backups/$(st .last_backup.file)"
  [ -s "$f" ] && [ -s "${f%.dump}.files.tar.gz" ]
}

OP_REF2=espocrm:10.0.11-apache@sha256:3333333333333333333333333333333333333333333333333333333333333333
PG_MINOR=postgres:16-alpine@sha256:4444444444444444444444444444444444444444444444444444444444444444
PG_MAJOR=postgres:17-alpine@sha256:5555555555555555555555555555555555555555555555555555555555555555

# fail_next [espocrm ref] [postgres ref]: push a change with these images whose `up` fails;
# sets $FIRST to the release that ran before.
fail_next() {
  deploy first
  FIRST=$REL
  write_compose "${1:-}" "${2:-}" second
  push second
  touch "$STUB_DIR/up_fails_$REL"
  clear_calls
  run reconcile
  [ "$status" -eq 0 ]
}

@test "a failed deploy with unchanged images restores the previous release" {
  fail_next
  [ "$(ups | wc -l)" -eq 2 ]
  ups | tail -n 1 | grep -q "releases/$FIRST/compose.yml"
  [ "$(st .state)" = failed ]
  [ "$(st .running.release)" = "$FIRST" ]
  [ "$(st .last_attempt.release)" = "$REL" ]
  [ "$(st .last_attempt.result)" = restored ]
  [ ! -e "$CRACC_ROOT/hold" ]
  [ "$(readlink "$CRACC_ROOT/current")" = "releases/$FIRST" ]
}

@test "a failed deploy after an EspoCRM digest change restores nothing and holds" {
  fail_next "$OP_REF2"
  [ "$(ups | wc -l)" -eq 1 ]
  [ "$(st .state)" = failed ]
  [ "$(st .running)" = null ]
  [ "$(st .previous.release)" = "$FIRST" ]
  [ -e "$CRACC_ROOT/hold" ]
  grep -q "$(st .last_backup.file)" "$CRACC_ROOT/hold"
  case "$(st .warning)" in *hold*) ;; *) false ;; esac
}

@test "while held, an unhealthy CRM is not re-applied" {
  fail_next "$OP_REF2"
  echo unhealthy >"$STUB_DIR/ps_health"
  clear_calls
  run reconcile
  [ "$status" -eq 0 ]
  [ -z "$(ups)" ]
  [ "$(st .state)" = held ]
}

@test "a PostgreSQL minor digest change still restores" {
  fail_next "" "$PG_MINOR"
  [ "$(ups | wc -l)" -eq 2 ]
  [ "$(st .running.release)" = "$FIRST" ]
  [ ! -e "$CRACC_ROOT/hold" ]
}

@test "a PostgreSQL major change restores nothing and holds" {
  fail_next "" "$PG_MAJOR"
  [ "$(ups | wc -l)" -eq 1 ]
  [ -e "$CRACC_ROOT/hold" ]
  [ "$(st .state)" = failed ]
}

@test "a failed release is not retried until retry" {
  fail_next
  second=$REL
  clear_calls
  run reconcile
  [ -z "$(ups)" ]
  [ "$(st .state)" = failed ]
  rm "$STUB_DIR/up_fails_$second"
  run reconcile retry "$second"
  [ "$status" -eq 0 ]
  run reconcile
  [ "$(st .state)" = running ]
  [ "$(st .running.release)" = "$second" ]
}

@test "retry and adopt refuse an unknown release" {
  deploy first
  run reconcile retry 0123456789ab
  [ "$status" -eq 2 ]
  run reconcile adopt 0123456789ab
  [ "$status" -eq 2 ]
  run reconcile adopt "not-an-id"
  [ "$status" -eq 2 ]
}

@test "adopt records a release brought up by hand" {
  fail_next "$OP_REF2"
  second=$REL
  run reconcile adopt "$FIRST"
  [ "$status" -eq 0 ]
  [ "$(st .running.release)" = "$FIRST" ]
  [ "$(st .state)" = running ]
  [ "$(readlink "$CRACC_ROOT/current")" = "releases/$FIRST" ]
  rm "$CRACC_ROOT/hold"
  clear_calls
  run reconcile
  # acc still defines the failed release: it is not retried, and what runs is kept.
  [ -z "$(ups)" ]
  [ "$(st .state)" = failed ]
  [ "$(st .running.release)" = "$FIRST" ]
  [ "$(st .target.release)" = "$second" ]
}

@test "adopt refuses a release that is not healthy" {
  fail_next "$OP_REF2"
  echo unhealthy >"$STUB_DIR/ps_health"
  run reconcile adopt "$FIRST"
  [ "$status" -ne 0 ]
  [ "$(st .running)" = null ]
}

@test "a failed restore is broken" {
  deploy first
  touch "$STUB_DIR/up_fails_$REL"
  write_compose "" "" second
  push second
  touch "$STUB_DIR/up_fails_$REL"
  run reconcile
  [ "$status" -eq 0 ]
  [ "$(st .state)" = broken ]
  [ "$(st .running)" = null ]
  case "$(st .warning)" in "restore of"*) ;; *) false ;; esac
}

@test "a failed target keeps an unhealthy running release re-applied" {
  fail_next
  echo unhealthy >"$STUB_DIR/ps_health"
  clear_calls
  run reconcile
  [ "$status" -eq 0 ]
  ups | grep -q "releases/$FIRST/compose.yml"
  [ -z "$(dumps)" ]
  case "$(st .warning)" in *"re-appl"*) ;; *) false ;; esac
}

@test "releases are pruned to running and previous" {
  deploy first
  write_compose "" "" second
  deploy second
  second=$REL
  write_compose "" "" third
  deploy third
  [ "$(find "$CRACC_ROOT/releases" -mindepth 1 -maxdepth 1 | wc -l)" -eq 2 ]
  [ -d "$CRACC_ROOT/releases/$second" ]
  [ -d "$CRACC_ROOT/releases/$REL" ]
}

@test "a failed up that prints a secret does not publish it" {
  deploy first
  echo SECRET-MARKER-2 >"$STUB_DIR/up_prints_secret"
  write_compose "" "" second
  push second
  run reconcile
  [ "$status" -eq 0 ]
  absent -q SECRET-MARKER "$STATUS"
  absent -q SECRET-MARKER "$CRACC_ROOT/state.json"
  case "$(st .last_attempt.error)" in *"compose up"*journal*) ;; *) false ;; esac
  # The raw output goes to the journal (stderr) instead.
  case "$output" in *SECRET-MARKER-2*) ;; *) false ;; esac
}

@test "a .env value that reaches a published string is redacted" {
  deploy first
  export CRACC_REPO_URL="$BATS_TEST_TMPDIR/SECRET-MARKER-1/missing.git"
  run reconcile
  [ "$status" -eq 0 ]
  absent -q SECRET-MARKER-1 "$STATUS"
  case "$(st .warning)" in *redacted*) ;; *) false ;; esac
}

@test "an unhealthy running release whose re-apply fails is neither rolled back nor held" {
  write_compose "" "" first
  deploy first
  first=$REL
  write_compose "$OP_REF2" "" second
  deploy second
  second=$REL
  echo unhealthy >"$STUB_DIR/ps_health"
  clear_calls
  run reconcile
  [ "$status" -eq 0 ]
  [ -z "$(ups | grep -v "releases/$second/")" ]
  [ ! -e "$CRACC_ROOT/hold" ]
  [ "$(st .running.release)" = "$second" ]
  [ "$(state '.failed | length')" -eq 0 ]
  [ "$(st .state)" = failed ]
  [ "$(st .last_attempt.result)" = reapply-failed ]
  rm "$STUB_DIR/ps_health"
  run reconcile
  [ "$(st .state)" = running ]
  [ "$(st .running.release)" = "$second" ]
}

@test "a failed pull waits: no dump, no hold, not marked failed" {
  deploy first
  first=$REL
  write_compose "$OP_REF2" "" second
  push second
  touch "$STUB_DIR/pull_fails_$REL"
  clear_calls
  run reconcile
  [ "$status" -eq 0 ]
  [ -z "$(ups)" ]
  [ -z "$(dumps)" ]
  [ ! -e "$CRACC_ROOT/hold" ]
  [ "$(state '.failed | length')" -eq 0 ]
  [ "$(st .state)" = waiting ]
  [ "$(st .running.release)" = "$first" ]
  case "$(st .warning)" in "pull of"*) ;; *) false ;; esac
  rm "$STUB_DIR/pull_fails_$REL"
  run reconcile
  [ "$(st .state)" = running ]
  [ "$(st .running.release)" = "$REL" ]
}

@test "after a failure with an image change, a revert is refused until adopt" {
  fail_next "$OP_REF2"
  second=$REL
  rm "$CRACC_ROOT/hold"
  write_compose "" "" "revert"
  push revert
  clear_calls
  run reconcile
  [ "$status" -eq 0 ]
  [ -z "$(ups)" ]
  [ -z "$(dumps)" ]
  [ "$(st .state)" = failed ]
  case "$(st .warning)" in *adopt*) ;; *) false ;; esac
  # Forward, with the new EspoCRM image, is allowed.
  write_compose "$OP_REF2" "" "forward fix"
  push "forward fix"
  run reconcile
  [ "$(st .state)" = running ]
  [ "$(st .running.release)" = "$REL" ]
}

@test "adopt waits for a busy run, and says so when it gives up" {
  deploy first
  export CRACC_LOCK_WAIT=1
  run sh -c "flock -n 9 && sh '$SCRIPT' adopt $REL" 9>"$CRACC_ROOT/reconcile.lock"
  [ "$status" -eq 1 ]
  case "$output" in *busy*) ;; *) false ;; esac
}

# --- What Keycloak's reconciler does not have ---

@test "the first run deploys without a dump" {
  push first; reconcile
  [ "$(st .state)" = running ]; [ -z "$(dumps)" ]
}

@test "after a first start that failed, the next release deploys without a dump" {
  push first; touch "$STUB_DIR/up_fails_$REL"; reconcile
  [ "$(st .state)" = failed ]; [ ! -e "$CRACC_ROOT/hold" ]
  write_compose "$OP_REF" "$PG_REF" second; push second; reconcile
  [ "$(st .state)" = running ]; [ -z "$(dumps)" ]
}

@test "after a first start that failed, a release with other images deploys" {
  push first
  touch "$STUB_DIR/up_fails_$REL"
  reconcile
  [ "$(st .state)" = failed ]
  [ "$(st .running)" = null ]
  [ "$(state .migration_risk)" = null ]
  [ "$(state .ever_ran)" = false ]
  write_compose "$OP_REF2" "$PG_MAJOR" second
  push second
  reconcile
  [ "$(st .state)" = running ]
  [ "$(st .running.release)" = "$REL" ]
}

@test "once a release has run, a change dumps first" {
  deploy first; write_compose "$OP_REF" "$PG_REF" second; push second; reconcile
  [ "$(st .state)" = running ]; [ "$(dumps | wc -l)" -eq 1 ]
  [ "$(dumps)" = "docker exec crm-acc-postgres pg_dump -U crm -Fc crm" ]
}

@test "a failed deploy does not clear ever_ran: the next one still needs its dump" {
  fail_next "$OP_REF2"
  [ "$(st .running)" = null ]
  [ "$(state .ever_ran)" = true ]
  rm "$CRACC_ROOT/hold"
  rm "$CRACC_ROOT"/backups/*.dump # with it, the run would wait (below)
  write_compose "$OP_REF2" "" "forward fix"
  push "forward fix"
  touch "$STUB_DIR/dump_fails"
  clear_calls
  reconcile
  [ -z "$(ups)" ]
  [ "$(st .state)" = failed ]
  case "$(st .last_attempt.error)" in *dump*) ;; *) false ;; esac
}

@test "the state never names a running release without ever_ran" {
  # A run can be killed between two writes of state.json: look at each of them.
  mkdir "$BATS_TEST_TMPDIR/bin"
  cat >"$BATS_TEST_TMPDIR/bin/mv" <<EOF
#!/bin/sh
$(command -v mv) "\$@" || exit 1
case "\$*" in *state.json) jq -c '[.running != null, .ever_ran]' "$CRACC_ROOT/state.json" >>"$STUB_DIR/writes" ;; esac
EOF
  chmod +x "$BATS_TEST_TMPDIR/bin/mv"
  export PATH="$BATS_TEST_TMPDIR/bin:$PATH"
  deploy first
  grep -qxF '[true,true]' "$STUB_DIR/writes"
  absent -xF '[true,false]' "$STUB_DIR/writes"
}

@test "after adopt, a change dumps first" {
  push first
  touch "$STUB_DIR/up_fails_$REL"
  reconcile
  # A person brings the same release up by hand.
  by_hand "$REL"
  reconcile adopt "$REL"
  [ "$(st .state)" = running ]
  [ "$(state .ever_ran)" = true ]
  write_compose "" "" second
  deploy second
  [ "$(dumps | wc -l)" -eq 1 ]
}

@test "a CRM that answers without a login fails verification" {
  push first; echo 200 >"$STUB_DIR/version_status"; reconcile
  [ "$(st .state)" = failed ]
  [[ "$(st .last_attempt.error)" == *"answered 200, expected 401: its login is off"* ]]
}

@test "any other answer fails verification at once" {
  push first
  echo 503 >"$STUB_DIR/version_status"
  reconcile
  [ "$(st .state)" = failed ]
  [[ "$(st .last_attempt.error)" == *"answered 503, expected 401" ]]
  absent '^sleep' "$STUB_DIR/calls.log"
  [ "$(calls | grep -c '^curl ')" -eq 2 ] # and the question at the end of the run
}

@test "adopt refuses a CRM that answers without a login" {
  fail_next "$OP_REF2"
  echo 200 >"$STUB_DIR/version_status"
  run reconcile adopt "$FIRST"
  [ "$status" -eq 1 ]
  [[ "$output" == *"its login is off"* ]]
  [ "$(st .running)" = null ]
}

@test "verification waits for a CRM that does not answer yet" {
  push first
  echo 9 >"$STUB_DIR/version_refused"
  reconcile
  [ "$(st .state)" = running ]
  [ "$(calls | grep -c 'api/v1/Account')" -eq 10 ]
  [ "$(calls | grep -c '^sleep 3$')" -eq 9 ]
}

@test "a CRM that never answers fails verification after the last try" {
  push first
  echo 99 >"$STUB_DIR/version_refused"
  export CRACC_VERIFY_TRIES=4
  reconcile
  [ "$(st .state)" = failed ]
  [[ "$(st .last_attempt.error)" == *"gave no answer in 4 tries"* ]]
  [ "$(calls | grep -c '^sleep 3$')" -eq 3 ]
  [ "$(calls | grep -c '^curl ')" -eq 5 ] # and the question at the end of the run
}

@test "the images are pulled before the dump and the up" {
  deploy first
  write_compose "" "" second
  clear_calls
  deploy second
  order=$(calls | sed -n 's/^docker compose .* pull .*/pull/p; s/^docker exec .*pg_dump.*/dump/p; s/^docker compose .* up .*/up/p' | tr '\n' ' ')
  [ "$order" = "pull dump up " ]
}

@test "no run ever removes a volume" {
  deploy first; run calls; [[ "$output" != *" down"* ]]; [[ "$output" != *"volume rm"* ]]
}

@test "every docker call that changes something names project crm-acc" {
  fail_next # a deploy, a failed deploy and a restore
  reconcile adopt "$FIRST"
  echo unhealthy >"$STUB_DIR/ps_health" # and a re-apply
  reconcile
  [ "$(ups | wc -l)" -ge 3 ]
  # What is left after the read-only calls, the dump and the project's own.
  run sh -c "grep '^docker ' '$STUB_DIR/calls.log' | grep -v -e '^docker info' -e '^docker inspect ' -e '^docker image inspect ' \\
    -e '^docker exec crm-acc-postgres pg_dump ' -e '^docker compose -p crm-acc -f $CRACC_ROOT/releases/'"
  [ -z "$output" ]
  run calls
  [[ "$output" != *" down"* ]]
  [[ "$output" != *" -v"* ]]
}

@test "the real compose.yml deploys, and its images are read" {
  cp "$SRC/../compose.yml" "$WORK/deployment/crm-acc/compose.yml"
  deploy real
  [[ "$(st .running.images.espocrm.ref)" == espocrm:*@sha256:* ]]
  [[ "$(st .running.images.postgres.ref)" == postgres:*@sha256:* ]]
  [[ "$(st .running.images.espocrm.digest)" == espocrm@sha256:* ]]
  [ "$(st '.running.images | keys | join(" ")')" = "espocrm postgres" ]
}

# --- a CRM whose login is off is stopped, unless a restore replaces it ---

STOPPED="the CRM was stopped because its login was off"
OPEN="stopping it failed: the CRM may be open"
# What stays in last_attempt and the hold file: a fact that does not go stale.
NOT_STOPPED="the CRM's login was off and stopping it failed"

# stopped_once <release>: exactly one stop, of the CRM alone.
stopped_once() {
  [ "$(stops)" = "docker compose -p crm-acc -f $CRACC_ROOT/releases/$1/compose.yml --env-file $CRACC_ROOT/.env stop crm-acc" ]
}

@test "login off after a first deploy: the CRM is stopped" {
  push first
  echo 200 >"$STUB_DIR/version_status"
  reconcile
  stopped_once "$REL"
  [ "$(st .state)" = failed ]
  [ "$(st .running)" = null ]
  [ ! -e "$CRACC_ROOT/hold" ]
  [[ "$(st .warning)" == *"$STOPPED"* ]]
  [[ "$(st .last_attempt.error)" == *"answered 200"*"$STOPPED"* ]]
}

@test "after that stop, later runs start nothing and still say why; a new release deploys" {
  push first
  echo 200 >"$STUB_DIR/version_status"
  reconcile
  clear_calls
  reconcile
  reconcile
  [ -z "$(ups)" ]
  [ "$(st .state)" = failed ]
  [[ "$(st .last_attempt.error)" == *"$STOPPED"* ]]
  rm "$STUB_DIR/version_status"
  write_compose "" "" second
  deploy second
  [ -z "$(dumps)" ]
  [ -z "$(stops)" ]
}

@test "login off after an image change: the CRM is stopped and the hold file written" {
  deploy first
  first=$REL
  write_compose "$OP_REF2" "" second
  push second
  echo 200 >"$STUB_DIR/version_status_$REL"
  reconcile
  stopped_once "$REL"
  [ "$(st .state)" = failed ]
  [ "$(st .previous.release)" = "$first" ]
  [ "$(head -n 1 "$CRACC_ROOT/hold")" = "deploy of release $REL failed after an image change; nothing restored" ]
  grep -q "$(st .last_backup.file)" "$CRACC_ROOT/hold"
  [[ "$(st .warning)" == *"hold file written"*"$STOPPED"* ]]
  clear_calls
  reconcile
  [ -z "$(ups)" ]
  [ "$(st .state)" = held ]
  [[ "$(st .last_attempt.error)" == *"$STOPPED"* ]]
}

@test "login off after the restore too: the CRM is stopped" {
  deploy first
  first=$REL
  write_compose "" "" second
  push second
  echo 200 >"$STUB_DIR/version_status"
  reconcile
  [ "$(ups | wc -l)" -eq 3 ]
  stopped_once "$first"
  [ "$(st .state)" = broken ]
  [ "$(st .running)" = null ]
  [[ "$(st .warning)" == "restore of $first failed"*"$STOPPED"* ]]
  clear_calls
  reconcile
  [ -z "$(ups)" ]
}

@test "login off, and the restore does not come up: the CRM is stopped" {
  deploy first
  touch "$STUB_DIR/up_fails_$REL"
  write_compose "" "" second
  push second
  echo 200 >"$STUB_DIR/version_status_$REL"
  reconcile
  stopped_once "$REL"
  [ "$(st .state)" = broken ]
}

@test "login off, and the restore succeeds: nothing is stopped" {
  deploy first
  first=$REL
  write_compose "" "" second
  push second
  echo 200 >"$STUB_DIR/version_status_$REL"
  reconcile
  [ -z "$(stops)" ]
  [ "$(st .running.release)" = "$first" ]
  [ "$(st .last_attempt.result)" = restored ]
  [ "$(st .warning)" = null ]
}

@test "login off on the running release: the CRM is stopped and held" {
  deploy first
  echo 200 >"$STUB_DIR/version_status"
  reconcile
  stopped_once "$REL"
  [ "$(st .state)" = failed ]
  [ "$(st .last_attempt.result)" = reapply-failed ]
  [[ "$(st .last_attempt.error)" == *"$STOPPED"* ]]
  [[ "$(st .warning)" == *"$STOPPED"* ]]
  [ "$(cat "$CRACC_ROOT/hold")" = "release $REL: $STOPPED" ]
  clear_calls
  reconcile
  [ -z "$(ups)" ]
  [ "$(st .state)" = held ]
  [ "$(st .hold_reason)" = "release $REL: $STOPPED" ]
}

@test "login off on the running release while the target is a failed one: stopped and held" {
  fail_next
  echo 200 >"$STUB_DIR/version_status"
  reconcile
  stopped_once "$FIRST"
  [ "$(st .state)" = failed ]
  [ "$(st .last_attempt.release)" = "$REL" ]
  [[ "$(st .last_attempt.error)" != *"$STOPPED"* ]]
  [ "$(cat "$CRACC_ROOT/hold")" = "release $FIRST: $STOPPED" ]
}

@test "a stop that fails is broken: after a first deploy, and on every later run" {
  push first
  echo 200 >"$STUB_DIR/version_status"
  touch "$STUB_DIR/stop_fails"
  reconcile
  [ "$(st .state)" = broken ]
  [[ "$(st .warning)" == *"$OPEN"* ]]
  reconcile
  [ "$(st .state)" = broken ]
  [[ "$(st .warning)" == *"$OPEN"* ]]
  [[ "$(st .last_attempt.error)" == *"answered 200"*"$NOT_STOPPED"* ]]
  absent 'may be open' "$CRACC_ROOT/state.json"
}

@test "a stop that fails after an image change is broken, and every held run says the CRM may be open" {
  deploy first
  write_compose "$OP_REF2" "" second
  push second
  echo 200 >"$STUB_DIR/version_status_$REL"
  touch "$STUB_DIR/stop_fails"
  reconcile
  [ "$(st .state)" = broken ]
  [[ "$(st .warning)" == *"$OPEN"* ]]
  [ "$(head -n 1 "$CRACC_ROOT/hold")" = "deploy of release $REL failed after an image change; nothing restored" ]
  grep -q "$(st .last_backup.file)" "$CRACC_ROOT/hold"
  reconcile
  [ "$(st .state)" = held ]
  [[ "$(st .warning)" == *"$OPEN"* ]]
}

@test "a stop that fails on the running release is broken, and held" {
  deploy first
  echo 200 >"$STUB_DIR/version_status"
  touch "$STUB_DIR/stop_fails"
  reconcile
  [ "$(st .state)" = broken ]
  [[ "$(st .warning)" == *"$OPEN"* ]]
  [ "$(cat "$CRACC_ROOT/hold")" = "release $REL: $NOT_STOPPED" ]
}

@test "once a CRM answers with its login on, nothing says that it may be open" {
  deploy first
  echo 200 >"$STUB_DIR/version_status"
  touch "$STUB_DIR/stop_fails"
  reconcile
  grep -q 'may be open' "$STATUS"
  rm "$STUB_DIR/version_status"
  # Also while held: the question at the end of the run gets the 401.
  reconcile
  [ "$(st .state)" = held ]
  absent 'may be open' "$STATUS"
  rm "$CRACC_ROOT/hold"
  reconcile
  [ "$(st .state)" = running ]
  absent 'may be open' "$STATUS"
  # Why it failed stays.
  [[ "$(st .last_attempt.error)" == *"answered 200, expected 401: its login is off"* ]]
}

@test "once adopt verified a CRM, nothing says that it may be open" {
  push first
  echo 200 >"$STUB_DIR/version_status"
  touch "$STUB_DIR/stop_fails"
  reconcile
  grep -q 'may be open' "$STATUS"
  rm "$STUB_DIR/version_status"
  reconcile adopt "$REL"
  [ "$(st .state)" = running ]
  absent 'may be open' "$STATUS"
  [[ "$(st .last_attempt.error)" == *"answered 200"* ]]
}

@test "a CRM that a person stopped is not reported as open" {
  push first
  echo 200 >"$STUB_DIR/version_status"
  touch "$STUB_DIR/stop_fails"
  reconcile
  grep -q 'may be open' "$STATUS"
  echo 99 >"$STUB_DIR/version_refused"
  echo exited >"$STUB_DIR/container_status"
  reconcile
  absent 'may be open' "$STATUS"
}

@test "retry keeps saying that the CRM may be open" {
  push first
  echo 200 >"$STUB_DIR/version_status"
  touch "$STUB_DIR/stop_fails"
  reconcile
  reconcile retry "$REL"
  [ "$(st .warning)" = "the CRM's login is off and $OPEN" ]
}

@test "while nobody confirmed that the login is on, every run says that it may be open" {
  deploy first
  echo "manual work" >"$CRACC_ROOT/hold"
  echo 200 >"$STUB_DIR/version_status"
  touch "$STUB_DIR/stop_fails"
  reconcile
  # No answer, or another status, proves nothing.
  echo 1 >"$STUB_DIR/version_refused"
  reconcile
  [[ "$(st .warning)" == *"$OPEN"* ]]
  echo 503 >"$STUB_DIR/version_status"
  reconcile
  [[ "$(st .warning)" == *"$OPEN"* ]]
  export CRACC_REPO_URL="$BATS_TEST_TMPDIR/missing.git"
  reconcile
  [[ "$(st .warning)" == "fetch of"*"$OPEN"* ]]
  # And once each.
  [ "$(grep -o 'may be open' "$STATUS" | wc -l)" -eq 1 ]
}

@test "adopt never stops a CRM whose login is off" {
  fail_next "$OP_REF2"
  echo 200 >"$STUB_DIR/version_status"
  before=$(cat "$CRACC_ROOT/hold" "$CRACC_ROOT/state.json")
  run reconcile adopt "$FIRST"
  [ "$status" -eq 1 ]
  [ -z "$(stops)" ]
  [ "$(cat "$CRACC_ROOT/hold" "$CRACC_ROOT/state.json")" = "$before" ]
}

@test "no answer or another status stops nothing" {
  export CRACC_VERIFY_TRIES=2
  push first
  echo 503 >"$STUB_DIR/version_status"
  reconcile
  [ "$(st .state)" = failed ]
  write_compose "" "" second
  push second
  echo 99 >"$STUB_DIR/version_refused"
  reconcile
  [ "$(st .state)" = failed ]
  rm "$STUB_DIR/version_status" "$STUB_DIR/version_refused"
  write_compose "" "" third
  deploy third
  echo 503 >"$STUB_DIR/version_status"
  reconcile
  [ "$(st .last_attempt.result)" = reapply-failed ]
  [ -z "$(stops)" ]
  [ ! -e "$CRACC_ROOT/hold" ]
}

@test "a run that breaks off after a 200 still stops the CRM" {
  # From the first request to the CRM on, state.json cannot be written.
  mkdir "$BATS_TEST_TMPDIR/bin"
  printf '#!/bin/sh\ngrep -q "^curl" "%s/calls.log" && exit 1\nexec %s "$@"\n' "$STUB_DIR" "$(command -v mv)" >"$BATS_TEST_TMPDIR/bin/mv"
  chmod +x "$BATS_TEST_TMPDIR/bin/mv"
  export PATH="$BATS_TEST_TMPDIR/bin:$PATH"
  push first
  echo 200 >"$STUB_DIR/version_status"
  run reconcile
  [ "$status" -ne 0 ]
  stopped_once "$REL"
}

# --- An older CRM never starts on a database a newer one may have changed ---

OP_NEWER=espocrm:10.1.0-apache@sha256:6666666666666666666666666666666666666666666666666666666666666666

# killed_after_up: a run that is killed (-9) as soon as `docker compose up` is done.
killed_after_up() {
  mkdir -p "$BATS_TEST_TMPDIR/kill"
  printf '#!/bin/sh\n"%s" "$@"; r=$?\ncase " $* " in *" up "*) kill -9 $PPID ;; esac\nexit $r\n' \
    "$SRC/test/stubs/docker" >"$BATS_TEST_TMPDIR/kill/docker"
  chmod +x "$BATS_TEST_TMPDIR/kill/docker"
  PATH="$BATS_TEST_TMPDIR/kill:$PATH" run reconcile
  [ "$status" -eq 137 ]
}

# age_dump: make the dump from before the upgrade an old one. The next run here
# falls in the same second, and would give its own dump the same name.
age_dump() {
  aged=20000101T000000Z-before-$REL.dump
  mv "$CRACC_ROOT/backups/$(state .migration_risk.dump)" "$CRACC_ROOT/backups/$aged"
  touch -d 2000-01-01 "$CRACC_ROOT/backups/$aged"
  jq --arg b "$aged" '.migration_risk.dump = $b' "$CRACC_ROOT/state.json" >"$BATS_TEST_TMPDIR/s"
  cp "$BATS_TEST_TMPDIR/s" "$CRACC_ROOT/state.json"
}

@test "after broken, a failed upgrade holds, and going back is refused" {
  deploy first
  first=$REL
  touch "$STUB_DIR/up_fails_$REL"
  write_compose "" "" b
  push b
  touch "$STUB_DIR/up_fails_$REL"
  reconcile
  [ "$(st .state)" = broken ]
  write_compose "$OP_NEWER" "" c
  push c
  touch "$STUB_DIR/up_fails_$REL"
  reconcile
  [ "$(st .state)" = failed ]
  [ -e "$CRACC_ROOT/hold" ]
  [ "$(state .migration_risk.espocrm)" = "$OP_NEWER" ]
  [ "$(st .previous.release)" = "$first" ]
  rm "$CRACC_ROOT/hold"
  write_compose "" "" d
  push d
  clear_calls
  reconcile
  [ -z "$(ups)" ]
  [ "$(st .state)" = failed ]
  case "$(st .warning)" in *adopt*) ;; *) false ;; esac
}

@test "after broken, a failed release with the same images stays broken, without a hold" {
  deploy first
  touch "$STUB_DIR/up_fails_$REL"
  write_compose "" "" b
  push b
  touch "$STUB_DIR/up_fails_$REL"
  reconcile
  write_compose "" "" c
  push c
  touch "$STUB_DIR/up_fails_$REL"
  reconcile
  [ "$(st .state)" = broken ]
  [ ! -e "$CRACC_ROOT/hold" ]
  write_compose "" "" d
  deploy d
}

@test "killed during an upgrade, then acc goes back: held, the old release is neither reported nor started" {
  deploy first
  first=$REL
  write_compose "$OP_NEWER" "" c
  push c
  newer=$REL
  killed_after_up
  dump=$(state .last_backup.file)
  write_compose
  push back
  [ "$REL" = "$first" ]
  clear_calls
  reconcile
  [ -z "$(ups)" ]
  [ "$(st .state)" = failed ]
  [ "$(st .running)" = null ]
  [ "$(st .previous.release)" = "$first" ]
  grep -q "$newer" "$CRACC_ROOT/hold"
  grep -qx "dump: $dump" "$CRACC_ROOT/hold"
  echo unhealthy >"$STUB_DIR/ps_health"
  reconcile
  [ "$(st .state)" = held ]
  rm "$CRACC_ROOT/hold"
  reconcile
  [ "$(st .state)" = failed ]
  [ -z "$(ups)" ]
}

@test "killed during an upgrade, then its dump fails: waits, then finishes, without a person" {
  deploy first
  first=$REL
  write_compose "$OP_NEWER" "" c
  push c
  killed_after_up
  age_dump
  dump=$(state .migration_risk.dump)
  touch "$STUB_DIR/dump_fails"
  echo unhealthy >"$STUB_DIR/ps_health"
  clear_calls
  for _ in 1 2; do
    reconcile
    [ "$(st .state)" = waiting ]
    [[ "$(st .warning)" == *"dump failed"*"$dump"* ]]
    [ "$(st .last_attempt.release)" = "$first" ]
    [ "$(state '.failed | length')" -eq 0 ]
    [ ! -e "$CRACC_ROOT/hold" ]
    [ -s "$CRACC_ROOT/backups/$dump" ]
    [ -z "$(ups)" ]
  done
  rm "$STUB_DIR/dump_fails" "$STUB_DIR/ps_health"
  reconcile
  [ "$(st .state)" = running ]
  [ "$(st .running.release)" = "$REL" ]
}

@test "the same without the dump from before the upgrade: held, the old release does not start" {
  deploy first
  write_compose "$OP_NEWER" "" c
  push c
  killed_after_up
  rm "$CRACC_ROOT"/backups/*.dump
  touch "$STUB_DIR/dump_fails"
  clear_calls
  reconcile
  [ "$(st .state)" = failed ]
  echo unhealthy >"$STUB_DIR/ps_health"
  reconcile
  [ -e "$CRACC_ROOT/hold" ]
  reconcile
  [ "$(st .state)" = held ]
  [ -z "$(ups)" ]
}

@test "killed during an upgrade: the next run finishes it, without a person" {
  deploy first
  write_compose "$OP_NEWER" "" c
  push c
  killed_after_up
  # A registry that does not answer in between must not end in a hold.
  touch "$STUB_DIR/pull_fails_$REL"
  clear_calls
  reconcile
  [ "$(st .state)" = waiting ]
  [ ! -e "$CRACC_ROOT/hold" ]
  [ -z "$(ups)" ]
  rm "$STUB_DIR/pull_fails_$REL"
  reconcile
  [ "$(st .state)" = running ]
  [ "$(st .running.release)" = "$REL" ]
  [ "$(state .migration_risk)" = null ]
}

@test "killed during an upgrade that then fails: the hold file names the dump from before it" {
  deploy first
  write_compose "$OP_NEWER" "" c
  push c
  killed_after_up
  age_dump
  before=$(state .migration_risk.dump)
  export CRACC_KEEP_DUMPS=1
  touch "$STUB_DIR/up_fails_$REL"
  reconcile
  [ "$(state .last_backup.file)" != "$before" ]
  grep -qx "dump: $before" "$CRACC_ROOT/hold"
  [ -s "$CRACC_ROOT/backups/$before" ]
}

@test "an upgrade records its risk before up, and drops it in the write that records it running" {
  deploy first
  mkdir "$BATS_TEST_TMPDIR/bin"
  cat >"$BATS_TEST_TMPDIR/bin/mv" <<EOF
#!/bin/sh
$(command -v mv) "\$@" || exit 1
case "\$*" in *state.json) jq -r '"state \(.running.release) \(.migration_risk.release)"' "$CRACC_ROOT/state.json" >>"$STUB_DIR/calls.log" ;; esac
EOF
  chmod +x "$BATS_TEST_TMPDIR/bin/mv"
  export PATH="$BATS_TEST_TMPDIR/bin:$PATH"
  first=$REL
  clear_calls
  write_compose "$OP_NEWER" "" c
  deploy c
  [ "$(calls | grep -B1 '^docker compose .* up ' | head -n 1)" = "state $first $REL" ]
  grep -qx "state $REL null" "$STUB_DIR/calls.log"
  absent -x "state $REL $REL" "$STUB_DIR/calls.log"
}

@test "a change with the same images records no risk" {
  fail_next
  [ "$(state .migration_risk)" = null ]
  [ "$(st .last_attempt.result)" = restored ]
}

# --- A downgrade is refused ---

# refused <espocrm ref> <postgres ref>: a release with these is refused.
refused() {
  running=$(st .running.release)
  clear_calls
  write_compose "$1" "$2" "refused $1 $2"
  push refused
  reconcile
  [ "$(st .state)" = failed ]
  [ "$(st .running.release)" = "$running" ]
  [ "$(state '.failed | length')" -eq 0 ]
  [ -z "$(ups)" ]
  [ -z "$(dumps)" ]
  absent -q ' pull ' "$STUB_DIR/calls.log"
  [ ! -e "$CRACC_ROOT/hold" ]
  [[ "$(st .warning)" == "release $REL would go back"*"adopt"*"Recovering after an image change"* ]]
}
op() { echo "espocrm:$1-apache@sha256:7777777777777777777777777777777777777777777777777777777777777777"; }

@test "a lower EspoCRM version is refused, compared as numbers" {
  write_compose "$(op 2.9.0)"
  deploy first
  refused "$(op 2.8.9)" ""
  write_compose "$(op 2.10.0)"
  deploy second
  refused "$(op 2.9.0)" ""
  refused "$(op 2.9.11)" ""
  refused "$(op 1.20.30)" ""
}

@test "a revert of an upgrade that ran is refused, and the CRM that runs is kept" {
  deploy first
  write_compose "$OP_NEWER"
  deploy second
  refused "$OP_REF" ""
  reconcile
  [ "$(st .state)" = failed ]
  [[ "$(st .warning)" == *"would go back"* ]]
  [ -z "$(ups)" ]
}

@test "a lower PostgreSQL major is refused" {
  write_compose "" "$PG_MAJOR"
  deploy first
  refused "" "$PG_REF"
}

@test "a version that cannot be read is refused" {
  deploy first
  for v in latest 2.2.0-SNAPSHOT 2.x; do refused "$(op "$v")" ""; done
  refused "espocrm@${OP_REF#*@}" ""
  refused "" "postgres:latest@${PG_REF#*@}"
}

@test "the same version with another digest deploys, and so does an upgrade" {
  deploy first
  write_compose "$OP_REF2" "$PG_MINOR"
  deploy second
  write_compose "$OP_NEWER" "$PG_MINOR"
  deploy third
  [ -z "$(stops)" ]
}

@test "after broken, what ran last still decides what is a downgrade" {
  write_compose "$OP_NEWER"
  deploy first
  touch "$STUB_DIR/up_fails_$REL"
  write_compose "$OP_NEWER" "" b
  push b
  touch "$STUB_DIR/up_fails_$REL"
  reconcile
  [ "$(st .state)" = broken ]
  write_compose "$OP_REF"
  push c
  clear_calls
  reconcile
  [ -z "$(ups)" ]
  [[ "$(st .warning)" == *"would go back"* ]]
}

# --- A run that verified nothing asks for the login once ---

asks() { calls | grep -c '^curl ' || true; }

@test "a deploy whose up fails while the CRM answers without a login: stopped" {
  push first
  echo 200 >"$STUB_DIR/version_status"
  touch "$STUB_DIR/up_fails_late_$REL"
  reconcile
  [ "$(asks)" -eq 2 ] # the question, and whether the stop worked
  stopped_once "$REL"
  [ "$(st .state)" = failed ]
  [[ "$(st .last_attempt.error)" == *"compose up"*"$STOPPED"* ]]
}

@test "a CRM that comes up after its deploy failed is asked on later runs" {
  push first
  touch "$STUB_DIR/up_fails_$REL"
  reconcile
  [ -z "$(stops)" ]
  by_hand "$REL"
  echo 200 >"$STUB_DIR/version_status"
  clear_calls
  reconcile
  stopped_once "$REL"
  [ -z "$(ups)" ]
  [ "$(st .state)" = failed ]
  [[ "$(st .warning)" == *"$STOPPED"* ]]
}

@test "an unhealthy running CRM that answers without a login: stopped and held" {
  deploy first
  echo unhealthy >"$STUB_DIR/ps_health"
  echo 200 >"$STUB_DIR/version_status"
  reconcile
  stopped_once "$REL"
  [ "$(st .state)" = failed ]
  [ "$(cat "$CRACC_ROOT/hold")" = "release $REL: $STOPPED" ]
}

@test "while a person holds, a CRM without a login is stopped and the state stays held" {
  deploy first
  echo "manual work" >"$CRACC_ROOT/hold"
  clear_calls
  reconcile
  [ "$(asks)" -eq 1 ]
  [ -z "$(stops)" ]
  [ "$(st .warning)" = null ]
  echo 200 >"$STUB_DIR/version_status"
  reconcile
  stopped_once "$REL"
  [ "$(st .state)" = held ]
  [ "$(st .hold_reason)" = "manual work" ]
  [[ "$(st .warning)" == *"$STOPPED"* ]]
  [ "$(cat "$CRACC_ROOT/hold")" = "manual work" ]
}

@test "while held, a stop that fails stays held, and the warning says the CRM may be open" {
  deploy first
  echo "manual work" >"$CRACC_ROOT/hold"
  echo 200 >"$STUB_DIR/version_status"
  touch "$STUB_DIR/stop_fails"
  reconcile
  [ "$(st .state)" = held ]
  [[ "$(st .warning)" == *"$OPEN"* ]]
  [ "$(cat "$CRACC_ROOT/hold")" = "manual work" ]
}

@test "a failed fetch still asks: the running CRM without a login is stopped and held" {
  deploy first
  export CRACC_REPO_URL="$BATS_TEST_TMPDIR/missing.git"
  clear_calls
  reconcile
  [ "$(asks)" -eq 1 ]
  [ "$(st .state)" = running ]
  echo 200 >"$STUB_DIR/version_status"
  reconcile
  stopped_once "$REL"
  [ "$(st .state)" = failed ]
  [[ "$(st .warning)" == "fetch of"*"$STOPPED"* ]]
  [ "$(cat "$CRACC_ROOT/hold")" = "release $REL: $STOPPED" ]
}

@test "the question at the end is asked once, also without an answer" {
  deploy first
  echo "manual work" >"$CRACC_ROOT/hold"
  echo 99 >"$STUB_DIR/version_refused"
  clear_calls
  reconcile
  [ "$(asks)" -eq 1 ]
  absent '^sleep' "$STUB_DIR/calls.log"
  [ "$(st .state)" = held ]
}

@test "a stop that failed is repeated on the next run, and the status follows" {
  deploy first
  write_compose "$OP_NEWER" "" second
  push second
  echo 200 >"$STUB_DIR/version_status"
  touch "$STUB_DIR/stop_fails"
  reconcile
  [ "$(st .state)" = broken ]
  [[ "$(st .last_attempt.error)" == *"$NOT_STOPPED"* ]]
  rm "$STUB_DIR/stop_fails"
  clear_calls
  reconcile
  stopped_once "$REL"
  [ "$(st .state)" = held ]
  [ "$(st .warning)" = "$STOPPED" ]
  [[ "$(st .last_attempt.error)" == *"answered 200"*"$STOPPED"* ]]
  absent 'may be open' "$STATUS"
  absent "$NOT_STOPPED" "$STATUS"
  grep -q '^dump: ' "$CRACC_ROOT/hold"
}

@test "a repeated stop that works corrects the hold file of the running release" {
  deploy first
  echo 200 >"$STUB_DIR/version_status"
  touch "$STUB_DIR/stop_fails"
  reconcile
  rm "$STUB_DIR/stop_fails"
  reconcile
  [ "$(st .state)" = held ]
  [ "$(st .hold_reason)" = "release $REL: $STOPPED" ]
  absent 'may be open' "$STATUS"
}

@test "broken by a failed stop becomes failed once the CRM is stopped" {
  push first
  echo 200 >"$STUB_DIR/version_status"
  touch "$STUB_DIR/stop_fails"
  reconcile
  reconcile
  [ "$(st .state)" = broken ]
  rm "$STUB_DIR/stop_fails"
  reconcile
  [ "$(st .state)" = failed ]
  [ "$(st .warning)" = "$STOPPED" ]
  reconcile
  [ "$(st .state)" = failed ]
}

@test "broken by a failed restore stays broken, also when a repeated stop works" {
  # First a stop that fails, so that nothing of it is left behind.
  push first
  echo 200 >"$STUB_DIR/version_status"
  touch "$STUB_DIR/stop_fails"
  reconcile
  [ "$(st .state)" = broken ]
  rm "$STUB_DIR/version_status" "$STUB_DIR/stop_fails"
  write_compose "" "" second
  deploy second
  write_compose "" "" third
  push third
  echo 200 >"$STUB_DIR/version_status"
  touch "$STUB_DIR/stop_fails"
  reconcile
  [ "$(st .state)" = broken ]
  rm "$STUB_DIR/stop_fails"
  reconcile
  [[ "$(st .warning)" == *"$STOPPED"* ]]
  [ "$(st .state)" = broken ]
}

@test "a stop after which the CRM still answers without a login counts as failed" {
  push first
  echo 200 >"$STUB_DIR/version_status"
  touch "$STUB_DIR/stop_misses"
  reconcile
  [ "$(st .state)" = broken ]
  [[ "$(st .warning)" == *"$OPEN"* ]]
}

@test "a run that breaks off before it verified anything still asks" {
  push first
  touch "$STUB_DIR/up_fails_late_$REL"
  echo 200 >"$STUB_DIR/version_status"
  mkdir "$BATS_TEST_TMPDIR/bin"
  printf '#!/bin/sh\ngrep -q " up " "%s/calls.log" && exit 1\nexec %s "$@"\n' "$STUB_DIR" "$(command -v mv)" >"$BATS_TEST_TMPDIR/bin/mv"
  chmod +x "$BATS_TEST_TMPDIR/bin/mv"
  PATH="$BATS_TEST_TMPDIR/bin:$PATH" run reconcile
  [ "$status" -ne 0 ]
  stopped_once "$REL"
}

# --- adopt checks the images; a hung CRM is replaced; waiting keeps healing ---

@test "adopt refuses a CRM or a database with another image than the release pins" {
  fail_next "$OP_NEWER"
  second=$REL
  by_hand "$second"
  run reconcile adopt "$FIRST"
  [ "$status" -eq 1 ]
  [[ "$output" == *"crm-acc does not run the image release $FIRST pins"* ]]
  [ "$(st .running)" = null ]
  [ "$(state .migration_risk.release)" = "$second" ]
  by_hand "$FIRST"
  echo "postgres@${PG_MINOR#*@}" >"$STUB_DIR/image_digest_crm-acc-postgres"
  run reconcile adopt "$FIRST"
  [ "$status" -eq 1 ]
  [[ "$output" == *"crm-acc-postgres does not run"* ]]
  # An image can have several digests in one repository.
  echo "postgres@${PG_REF#*@}" >>"$STUB_DIR/image_digest_crm-acc-postgres"
  run reconcile adopt "$FIRST"
  [ "$status" -eq 0 ]
  [ "$(st .running.release)" = "$FIRST" ]
}

@test "a running CRM that a plain re-apply does not heal is recreated, alone" {
  deploy first
  echo unhealthy >"$STUB_DIR/ps_health"
  touch "$STUB_DIR/recreate_heals"
  clear_calls
  reconcile
  [ "$(st .state)" = running ]
  [ "$(ups | wc -l)" -eq 2 ]
  absent -e --force-recreate <<<"$(ups | head -n 1)"
  [[ "$(ups | tail -n 1)" == *"releases/$REL/compose.yml"*" up "*" --force-recreate --no-deps crm-acc" ]]
  [ -z "$(dumps)" ]
}

@test "a plain re-apply that heals recreates nothing, and neither does a CRM without a login" {
  deploy first
  echo unhealthy >"$STUB_DIR/ps_health"
  touch "$STUB_DIR/up_heals"
  clear_calls
  reconcile
  [ "$(st .state)" = running ]
  absent -q -e --force-recreate "$STUB_DIR/calls.log"
  echo 200 >"$STUB_DIR/version_status"
  reconcile
  absent -q -e --force-recreate "$STUB_DIR/calls.log"
}

@test "while a pull fails, an unhealthy running release is re-applied" {
  deploy first
  first=$REL
  write_compose "$OP_NEWER" "" second
  push second
  touch "$STUB_DIR/pull_fails_$REL" "$STUB_DIR/up_heals"
  echo unhealthy >"$STUB_DIR/ps_health"
  clear_calls
  reconcile
  [ "$(st .state)" = waiting ]
  [ "$(ups | wc -l)" -eq 1 ]
  ups | grep -q "releases/$first/compose.yml"
  [[ "$(st .warning)" == "pull of"*"re-applied it"* ]]
}

@test "while a downgrade is refused, an unhealthy running release is re-applied" {
  write_compose "$OP_NEWER"
  deploy first
  first=$REL
  write_compose "$OP_REF"
  push second
  touch "$STUB_DIR/up_heals"
  echo unhealthy >"$STUB_DIR/ps_health"
  clear_calls
  reconcile
  [ "$(st .state)" = failed ]
  [ "$(ups | wc -l)" -eq 1 ]
  ups | grep -q "releases/$first/compose.yml"
  [ "$(st .running.release)" = "$first" ]
}
