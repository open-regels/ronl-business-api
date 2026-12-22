#!/usr/bin/env bats
# Tests for deployment/keycloak-acc/reconciler/reconcile.sh.
# No network: the "GitHub repository" is a local bare repo, and `docker` and
# `curl` are the stubs in test/stubs/, put first on PATH. The stubs log every
# call to $STUB_DIR/calls.log and are driven by files in $STUB_DIR:
#   daemon_down              `docker info` fails (daemon not reachable)
#   up_fails_<release>       `docker compose ... up` for <release> fails
#   up_prints_secret         `docker compose ... up` fails, printing the file's
#                            content as Compose prints a broken .env line
#   pull_fails_<release>     `docker compose ... pull` for <release> fails
#   ps_health                what `docker compose ps` reports (default: healthy
#                            once something was brought up, else nothing)
#   dump_fails, dump_empty   `docker exec ... pg_dump` fails, or writes nothing
#   health_issuer            the issuer the discovery document serves (default
#                            $KCACC_ISSUER; nothing up = connection refused)
#   image_digest_<container> the repo digest the running image reports
#                            (default: the image pinned in the compose.yml
#                            last brought up)
# Assumes git, jq, flock (util-linux) and coreutils are on PATH: this file
# installs nothing. Runs the script with `sh` (dash on Debian and Ubuntu).

KC_REF=quay.io/keycloak/keycloak:23.0@sha256:1111111111111111111111111111111111111111111111111111111111111111
PG_REF=postgres:16-alpine@sha256:2222222222222222222222222222222222222222222222222222222222222222

setup() {
  SRC="$(cd "$BATS_TEST_DIRNAME/.." && pwd)"
  SCRIPT="$SRC/reconcile.sh"
  export STUB_DIR="$BATS_TEST_TMPDIR/stub"
  mkdir -p "$STUB_DIR"
  export PATH="$SRC/test/stubs:$PATH"
  export KCACC_ROOT="$BATS_TEST_TMPDIR/opt"
  export KCACC_REPO_URL="$BATS_TEST_TMPDIR/origin.git"
  export KCACC_STATUS_FILE="$BATS_TEST_TMPDIR/status/deploy-status.json"
  export KCACC_INSTALLED_RECONCILER="$SCRIPT"
  export KCACC_ISSUER=https://kc.example.invalid/realms/ronl
  unset KCACC_BRANCH KCACC_HEALTH_URL KCACC_HEALTH_TIMEOUT KCACC_KEEP_DUMPS
  STATUS="$KCACC_STATUS_FILE"
  mkdir -p "$KCACC_ROOT"
  printf 'KEYCLOAK_ADMIN_PASSWORD=SECRET-MARKER-1\nKC_DB_PASSWORD=SECRET-MARKER-2\n' >"$KCACC_ROOT/.env"

  git init -q --bare "$KCACC_REPO_URL"
  WORK="$BATS_TEST_TMPDIR/work"
  git init -q "$WORK"
  mkdir -p "$WORK/deployment/keycloak-acc/reconciler" "$WORK/keycloak-themes/ronl/login"
  cp "$SCRIPT" "$WORK/deployment/keycloak-acc/reconciler/reconcile.sh"
  printf 'parent=keycloak\n' >"$WORK/keycloak-themes/ronl/login/theme.properties"
  write_compose
}

# write_compose [keycloak ref] [postgres ref] [command] [label]: compose.yml in
# the shape of the real one.
write_compose() {
  cat >"$WORK/deployment/keycloak-acc/compose.yml" <<EOF
# ${4:-first}
name: keycloak-acc
services:
  keycloak-acc-postgres:
    image: ${2:-$PG_REF}
    container_name: keycloak-acc-postgres
  keycloak-acc:
    image: ${1:-$KC_REF}
    container_name: keycloak-acc
    command:
      - ${3:-start-dev}
EOF
}

# push <message>: commit the work tree as the new head of acc; sets $SHA and $REL.
push() {
  git -C "$WORK" add -A
  git -C "$WORK" -c user.name=t -c user.email=t@example.invalid commit -q -m "$1"
  git -C "$WORK" push -q "$KCACC_REPO_URL" HEAD:refs/heads/acc
  SHA="$(git -C "$WORK" rev-parse HEAD)"
  REL="$(release_of "$SHA")"
}

# release_of <commit>: the release id, by the formula in the plan.
release_of() {
  printf 'compose %s\ntheme %s\n' \
    "$(git -C "$WORK" rev-parse "$1:deployment/keycloak-acc/compose.yml")" \
    "$(git -C "$WORK" rev-parse "$1:keycloak-themes/ronl")" |
    sha256sum | cut -c1-12
}

reconcile() { sh "$SCRIPT" "$@"; }
st() { jq -r "$@" "$STATUS"; }
state() { jq -r "$@" "$KCACC_ROOT/state.json"; }
calls() { cat "$STUB_DIR/calls.log" 2>/dev/null || true; }
ups() { calls | grep '^docker compose .* up ' || true; }
dumps() { calls | grep '^docker exec .*pg_dump' || true; }
clear_calls() { rm -f "$STUB_DIR/calls.log"; }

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
  [ -f "$KCACC_ROOT/themes/ronl/login/theme.properties" ]
  [ "$(readlink "$KCACC_ROOT/current")" = "releases/$REL" ]
  [ "$(st .running.images.keycloak.ref)" = "$KC_REF" ]
  [ "$(st .running.images.keycloak.digest)" = "quay.io/keycloak/keycloak@sha256:1111111111111111111111111111111111111111111111111111111111111111" ]
  [ "$(st .running.images.postgres.ref)" = "$PG_REF" ]
  [ "$(st .reconciler.matches_repo)" = true ]
}

@test "release-id prints the release id of a commit" {
  push first
  run sh -c "cd '$WORK' && sh '$SCRIPT' release-id $SHA"
  [ "$status" -eq 0 ]
  [ "$output" = "$REL" ]
}

@test "a merge outside compose.yml and the theme changes nothing" {
  deploy first
  first=$REL
  clear_calls
  echo docs >"$WORK/deployment/keycloak-acc/README.md"
  echo "# changed" >>"$WORK/deployment/keycloak-acc/reconciler/reconcile.sh"
  echo site >"$WORK/deployment/keycloak-acc/keycloak-acc.caddy"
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
  printf 'manual restore\nmore detail\n' >"$KCACC_ROOT/hold"
  clear_calls
  write_compose "" "" "" second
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
  echo "manual work" >"$KCACC_ROOT/hold"
  write_compose "" "" "" second
  push second
  run reconcile
  [ "$(st .state)" = held ]
  rm "$KCACC_ROOT/hold"
  run reconcile
  [ "$(st .state)" = running ]
  [ "$(st .running.release)" = "$REL" ]
  [ "$(st .hold_reason)" = null ]
}

@test "the status holds no .env value" {
  deploy first
  ! grep -q SECRET-MARKER "$STATUS"
  ! grep -q SECRET-MARKER "$KCACC_ROOT/state.json"
}

@test "a run that finds the lock held leaves" {
  deploy first
  before=$(cat "$STATUS")
  write_compose "" "" "" second
  push second
  clear_calls
  run sh -c "flock -n 9 && sh '$SCRIPT'" 9>"$KCACC_ROOT/reconcile.lock"
  [ "$status" -eq 0 ]
  [ -z "$(calls)" ]
  [ "$(cat "$STATUS")" = "$before" ]
}

@test "a failed fetch changes nothing and says so" {
  deploy first
  clear_calls
  export KCACC_REPO_URL="$BATS_TEST_TMPDIR/missing.git"
  run reconcile
  [ "$status" -eq 0 ]
  [ -z "$(ups)" ]
  [ "$(st .state)" = running ]
  case "$(st .warning)" in "fetch of acc"*) ;; *) false ;; esac
}

@test "the daemon down changes nothing" {
  deploy first
  write_compose "" "" "" second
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

@test "a theme-only change under start-dev swaps the theme and restarts nothing" {
  deploy first
  clear_calls
  printf 'parent=keycloak\nnew=1\n' >"$WORK/keycloak-themes/ronl/login/theme.properties"
  echo x >"$WORK/keycloak-themes/ronl/login/new.ftl"
  push theme
  run reconcile
  [ "$status" -eq 0 ]
  [ -z "$(ups)" ]
  [ -z "$(dumps)" ]
  [ -f "$KCACC_ROOT/themes/ronl/login/new.ftl" ]
  grep -q new=1 "$KCACC_ROOT/themes/ronl/login/theme.properties"
  [ "$(st .state)" = running ]
  [ "$(st .running.release)" = "$REL" ]
  [ "$(st .last_attempt.result)" = deployed ]
}

@test "a compose change dumps first, then brings the release up" {
  deploy first
  clear_calls
  write_compose "" "" "" second
  push second
  run reconcile
  [ "$status" -eq 0 ]
  [ "$(st .running.release)" = "$REL" ]
  dump_line=$(calls | grep -n 'pg_dump' | cut -d: -f1)
  up_line=$(calls | grep -n ' up ' | cut -d: -f1)
  [ -n "$dump_line" ] && [ -n "$up_line" ] && [ "$dump_line" -lt "$up_line" ]
  f="$KCACC_ROOT/backups/$(st .last_backup.file)"
  [ -s "$f" ]
  [ "$(stat -c %a "$f")" = 600 ]
  [ "$(stat -c %a "$KCACC_ROOT/backups")" = 700 ]
}

@test "a theme change under start is handled as a restart" {
  write_compose "" "" start
  deploy first
  clear_calls
  echo x >"$WORK/keycloak-themes/ronl/login/new.ftl"
  push theme
  run reconcile
  [ "$status" -eq 0 ]
  [ -n "$(dumps)" ]
  [ "$(ups | wc -l)" -eq 1 ]
  [ "$(st .running.release)" = "$REL" ]
}

@test "a failed dump stops the deploy" {
  deploy first
  first=$REL
  touch "$STUB_DIR/dump_fails"
  clear_calls
  write_compose "" "" "" second
  push second
  run reconcile
  [ "$status" -eq 0 ]
  [ -z "$(ups)" ]
  [ "$(st .state)" = failed ]
  [ "$(st .running.release)" = "$first" ]
  case "$(st .last_attempt.error)" in *dump*) ;; *) false ;; esac
}

@test "an empty dump stops the deploy" {
  deploy first
  first=$REL
  touch "$STUB_DIR/dump_empty"
  clear_calls
  write_compose "" "" "" second
  push second
  run reconcile
  [ -z "$(ups)" ]
  [ "$(st .state)" = failed ]
  [ "$(st .running.release)" = "$first" ]
  case "$(st .last_attempt.error)" in *dump*) ;; *) false ;; esac
  [ -z "$(find "$KCACC_ROOT/backups" -type f -size 0)" ]
}

@test "only the newest five dumps are kept" {
  deploy first
  for n in 2 3 4 5 6 7; do
    write_compose "" "" "" "change $n"
    deploy "change $n"
  done
  [ "$(find "$KCACC_ROOT/backups" -type f | wc -l)" -eq 5 ]
  [ -f "$KCACC_ROOT/backups/$(st .last_backup.file)" ]
}

@test "a wrong issuer fails verification" {
  deploy first
  echo https://elsewhere.example.invalid/realms/ronl >"$STUB_DIR/health_issuer"
  write_compose "" "" "" second
  push second
  run reconcile
  [ "$status" -eq 0 ]
  [ "$(st .last_attempt.result)" != deployed ]
  case "$(st .last_attempt.error)" in *issuer*) ;; *) false ;; esac
}

KC_REF2=quay.io/keycloak/keycloak:23.0@sha256:3333333333333333333333333333333333333333333333333333333333333333
PG_MINOR=postgres:16-alpine@sha256:4444444444444444444444444444444444444444444444444444444444444444
PG_MAJOR=postgres:17-alpine@sha256:5555555555555555555555555555555555555555555555555555555555555555

# fail_next <kc ref> <pg ref>: push a change with these images whose `up` fails;
# sets $FIRST to the release that ran before.
fail_next() {
  deploy first
  FIRST=$REL
  write_compose "${1:-}" "${2:-}" "" second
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
  [ ! -e "$KCACC_ROOT/hold" ]
  [ "$(readlink "$KCACC_ROOT/current")" = "releases/$FIRST" ]
}

@test "a failed deploy after a Keycloak digest change restores nothing and holds" {
  fail_next "$KC_REF2"
  [ "$(ups | wc -l)" -eq 1 ]
  [ "$(st .state)" = failed ]
  [ "$(st .running)" = null ]
  [ "$(st .previous.release)" = "$FIRST" ]
  [ -e "$KCACC_ROOT/hold" ]
  grep -q "$(st .last_backup.file)" "$KCACC_ROOT/hold"
  case "$(st .warning)" in *hold*) ;; *) false ;; esac
}

@test "while held, an unhealthy Keycloak is not re-applied" {
  fail_next "$KC_REF2"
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
  [ ! -e "$KCACC_ROOT/hold" ]
}

@test "a PostgreSQL major change restores nothing and holds" {
  fail_next "" "$PG_MAJOR"
  [ "$(ups | wc -l)" -eq 1 ]
  [ -e "$KCACC_ROOT/hold" ]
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
  fail_next "$KC_REF2"
  second=$REL
  run reconcile adopt "$FIRST"
  [ "$status" -eq 0 ]
  [ "$(st .running.release)" = "$FIRST" ]
  [ "$(st .state)" = running ]
  [ "$(readlink "$KCACC_ROOT/current")" = "releases/$FIRST" ]
  rm "$KCACC_ROOT/hold"
  clear_calls
  run reconcile
  # acc still defines the failed release: it is not retried, and what runs is kept.
  [ -z "$(ups)" ]
  [ "$(st .state)" = failed ]
  [ "$(st .running.release)" = "$FIRST" ]
  [ "$(st .target.release)" = "$second" ]
}

@test "adopt refuses a release that is not healthy" {
  fail_next "$KC_REF2"
  echo unhealthy >"$STUB_DIR/ps_health"
  run reconcile adopt "$FIRST"
  [ "$status" -ne 0 ]
  [ "$(st .running)" = null ]
}

@test "a failed restore is broken" {
  deploy first
  touch "$STUB_DIR/up_fails_$REL"
  write_compose "" "" "" second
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

@test "a theme-only change that fails verification puts the old theme back" {
  deploy first
  first=$REL
  echo x >"$WORK/keycloak-themes/ronl/login/other.ftl"
  git -C "$WORK" rm -q keycloak-themes/ronl/login/theme.properties
  push "broken theme"
  clear_calls
  run reconcile
  [ "$status" -eq 0 ]
  [ -z "$(ups)" ]
  [ "$(st .state)" = failed ]
  [ "$(st .running.release)" = "$first" ]
  [ -f "$KCACC_ROOT/themes/ronl/login/theme.properties" ]
  [ ! -e "$KCACC_ROOT/themes/ronl/login/other.ftl" ]
}

@test "releases are pruned to running and previous" {
  deploy first
  write_compose "" "" "" second
  deploy second
  second=$REL
  write_compose "" "" "" third
  deploy third
  [ "$(find "$KCACC_ROOT/releases" -mindepth 1 -maxdepth 1 | wc -l)" -eq 2 ]
  [ -d "$KCACC_ROOT/releases/$second" ]
  [ -d "$KCACC_ROOT/releases/$REL" ]
}

@test "adopt puts the adopted release's theme in place" {
  deploy first
  first=$REL
  write_compose "$KC_REF2" "" "" second
  echo new >"$WORK/keycloak-themes/ronl/login/new.ftl"
  push second
  touch "$STUB_DIR/up_fails_$REL"
  run reconcile
  [ -f "$KCACC_ROOT/themes/ronl/login/new.ftl" ]
  run reconcile adopt "$first"
  [ "$status" -eq 0 ]
  [ ! -e "$KCACC_ROOT/themes/ronl/login/new.ftl" ]
}

# --- Fixes from the final review (C1, C2, I1-I4, M1, M7) ---

@test "a failed up that prints a secret does not publish it" {
  deploy first
  echo SECRET-MARKER-2 >"$STUB_DIR/up_prints_secret"
  write_compose "" "" "" second
  push second
  run reconcile
  [ "$status" -eq 0 ]
  ! grep -q SECRET-MARKER "$STATUS"
  ! grep -q SECRET-MARKER "$KCACC_ROOT/state.json"
  case "$(st .last_attempt.error)" in *"compose up"*journal*) ;; *) false ;; esac
  # The raw output goes to the journal (stderr) instead.
  case "$output" in *SECRET-MARKER-2*) ;; *) false ;; esac
}

@test "a .env value that reaches a published string is redacted" {
  deploy first
  export KCACC_REPO_URL="$BATS_TEST_TMPDIR/SECRET-MARKER-1/missing.git"
  run reconcile
  [ "$status" -eq 0 ]
  ! grep -q SECRET-MARKER-1 "$STATUS"
  case "$(st .warning)" in *redacted*) ;; *) false ;; esac
}

@test "an unhealthy running release whose re-apply fails is neither rolled back nor held" {
  write_compose "" "" "" first
  deploy first
  first=$REL
  write_compose "$KC_REF2" "" "" second
  deploy second
  second=$REL
  echo unhealthy >"$STUB_DIR/ps_health"
  clear_calls
  run reconcile
  [ "$status" -eq 0 ]
  [ -z "$(ups | grep -v "releases/$second/")" ]
  [ ! -e "$KCACC_ROOT/hold" ]
  [ "$(st .running.release)" = "$second" ]
  [ "$(state '.failed | length')" -eq 0 ]
  [ "$(st .state)" = failed ]
  [ "$(st .last_attempt.result)" = reapply-failed ]
  rm "$STUB_DIR/ps_health"
  run reconcile
  [ "$(st .state)" = running ]
  [ "$(st .running.release)" = "$second" ]
}

@test "a theme change while the running release is unhealthy waits, and is not marked failed" {
  deploy first
  first=$REL
  echo unhealthy >"$STUB_DIR/ps_health"
  echo x >"$WORK/keycloak-themes/ronl/login/new.ftl"
  push theme
  run reconcile
  [ "$status" -eq 0 ]
  [ ! -e "$KCACC_ROOT/themes/ronl/login/new.ftl" ]
  [ "$(state '.failed | length')" -eq 0 ]
  [ "$(st .running.release)" = "$first" ]
  [ "$(st .state)" != broken ]
  rm "$STUB_DIR/ps_health"
  run reconcile
  [ "$(st .state)" = running ]
  [ "$(st .running.release)" = "$REL" ]
  [ -f "$KCACC_ROOT/themes/ronl/login/new.ftl" ]
}

@test "a theme change under start recreates Keycloak" {
  write_compose "" "" start
  deploy first
  clear_calls
  echo x >"$WORK/keycloak-themes/ronl/login/new.ftl"
  push theme
  run reconcile
  [ "$(st .state)" = running ]
  ups | grep -q -- '--force-recreate'
}

@test "a failed pull waits: no dump, no hold, not marked failed" {
  deploy first
  first=$REL
  write_compose "$KC_REF2" "" "" second
  push second
  touch "$STUB_DIR/pull_fails_$REL"
  clear_calls
  run reconcile
  [ "$status" -eq 0 ]
  [ -z "$(ups)" ]
  [ -z "$(dumps)" ]
  [ ! -e "$KCACC_ROOT/hold" ]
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
  fail_next "$KC_REF2"
  second=$REL
  rm "$KCACC_ROOT/hold"
  write_compose "" "" "" "revert"
  push revert
  clear_calls
  run reconcile
  [ "$status" -eq 0 ]
  [ -z "$(ups)" ]
  [ -z "$(dumps)" ]
  [ "$(st .state)" = failed ]
  case "$(st .warning)" in *adopt*) ;; *) false ;; esac
  # Forward, with the new Keycloak image, is allowed.
  write_compose "$KC_REF2" "" "" "forward fix"
  push "forward fix"
  run reconcile
  [ "$(st .state)" = running ]
  [ "$(st .running.release)" = "$REL" ]
}

@test "adopt waits for a busy run, and says so when it gives up" {
  deploy first
  export KCACC_LOCK_WAIT=1
  run sh -c "flock -n 9 && sh '$SCRIPT' adopt $REL" 9>"$KCACC_ROOT/reconcile.lock"
  [ "$status" -eq 1 ]
  case "$output" in *busy*) ;; *) false ;; esac
}
