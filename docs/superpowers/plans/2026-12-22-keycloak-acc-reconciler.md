# ACC Keycloak under a reconciler: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A pull-model reconciler that deploys `deployment/keycloak-acc/compose.yml` and
`keycloak-themes/ronl/` from `acc` onto `vm-cprmv-acc`, with a dump before every restart, a safe
automatic restore, a hold file, and a public status checked daily.

**Architecture:** One POSIX `sh` script, `deployment/keycloak-acc/reconciler/reconcile.sh`, run every 2
minutes by a systemd timer as user `keycloak-acc`, on CPRMV's reconciler design (lock, bare clone,
`state.json`, status file, two releases). A release is identified by content, not by commit. Tests
are bats with stubbed `docker` and `curl` and a local bare repository as GitHub, as in CPRMV. A
`node` script checks the public status daily.

**Tech Stack:** POSIX sh, git, jq, curl, flock, docker compose; bats-core 1.14.0; systemd; Caddy;
Node 24 (`node:test`); GitHub Actions.

**Spec:** `docs/superpowers/specs/2026-12-22-keycloak-acc-reconciler-design.md`

## Global Constraints

- Branch `feat/578-keycloak-reconciler`; the design is its first commit (`54245832`). Ask the owner
  before every commit; no attribution lines; never `--no-verify`.
- Never start, stop or restart the owner's dev servers. Nothing in this plan touches the VM: the
  install, the takeover and the secret deletion are owner steps from the runbook.
- Public repository: no address, password or secret in files, fixtures or the status file.
- Reconciler settings, as environment variables with these defaults:
  `KCACC_ROOT=/opt/keycloak-acc`, `KCACC_REPO_URL=https://github.com/open-regels/ronl-business-api.git`,
  `KCACC_BRANCH=acc`, `KCACC_STATUS_FILE=/etc/caddy/sites.d/keycloak-acc/status/deploy-status.json`,
  `KCACC_HEALTH_URL=http://127.0.0.1:8081/realms/ronl/.well-known/openid-configuration`,
  `KCACC_ISSUER=https://acc.keycloak.open-regels.nl/realms/ronl`, `KCACC_HEALTH_TIMEOUT=180`,
  `KCACC_KEEP_DUMPS=5`, `KCACC_INSTALLED_RECONCILER=/usr/local/lib/keycloak-acc/reconcile.sh`.
- Compose project `keycloak-acc`, services `keycloak-acc` and `keycloak-acc-postgres`, env file
  `$KCACC_ROOT/.env`, theme directory `$KCACC_ROOT/themes/ronl`, hold file `$KCACC_ROOT/hold`.
- **Release id**: the first 12 hex characters of `sha256("compose <blob id>\ntheme <tree id>\n")`,
  where the ids are `git rev-parse <commit>:deployment/keycloak-acc/compose.yml` and
  `<commit>:keycloak-themes/ronl`. Task 1 (sh) and Task 6 (node) must compute the same value.
- States: `running`, `failed`, `broken`, `held`, `waiting`.
- Safe-restore rule: the previous release is restored automatically only when the Keycloak image
  reference is identical **and** the PostgreSQL major (`16` in `postgres:16-alpine@…`) is the same.
- Workflows: actions pinned by SHA with a version comment, `persist-credentials: false`, job names
  not `audit`; `SECURITY-PIPELINE.md` counts updated for every new `uses:`.

## Review Focus

1. **A merge that changes only the reconciler, its tests, the README or the site file** must not
   deploy or restart anything. Task 1 tests it.
2. **The dump fails** (`pg_dump` exits non-zero, or writes an empty file): the deploy must not
   start. Task 2 tests it.
3. **A failed deploy after a Keycloak digest bump** must not restore, must create the hold file,
   and later runs must not re-apply anything while it exists, even when compose reports Keycloak
   unhealthy. Task 3 tests it.
4. **The status file leaks a secret**: no value from `.env` may appear in it. Task 1 tests it with a
   marker value.
5. **Two runs at once** (a slow `compose up` and the next timer tick): the second leaves without
   touching anything. Task 1 tests it.

---

### Task 1: The reconciler's skeleton: fetch, release id, hold, status

**Files:**

- Create: `deployment/keycloak-acc/reconciler/reconcile.sh`
- Create: `deployment/keycloak-acc/reconciler/test/reconcile.bats`
- Create: `deployment/keycloak-acc/reconciler/test/stubs/docker`, `.../stubs/curl`

**Interfaces:**

- Produces: `reconcile.sh` with no argument runs once; `reconcile.sh release-id <commit>` prints the release id of a commit and changes nothing (Task 6 checks its formula against it); `reconcile.sh retry <id>` and
  `reconcile.sh adopt <id>` are added in Task 3. Exit 0 also when a deploy fails (the status says
  so), non-zero only on its own errors, 2 on bad usage.
- Produces `state.json`: `{state, target: {release, commit}|null, running: {release, commit, since,
images: {keycloak, postgres}}|null, previous: same|null, failed: [release ids], last_attempt:
{release, result, at, error}|null, last_backup: {file, at}|null}`.
- Produces the status file: the fields of `state.json` minus `failed`, plus `checked_at`,
  `reconciler: {commit, matches_repo}`, `warning`, and `hold_reason` when held.
- Stubs, driven by files in `$STUB_DIR` as CPRMV's are: `daemon_down`, `up_fails_<release>`,
  `ps_health` (default `healthy`), `dump_fails`, `health_issuer` (default `$KCACC_ISSUER`, nothing
  served when no release is up), `image_digest_<service>`.

- [ ] **Step 1: Write the failing tests** (bats, `setup()` as CPRMV's: a local bare repository as
      `KCACC_REPO_URL`, stubs first on `PATH`, `KCACC_ROOT` and `KCACC_STATUS_FILE` under
      `$BATS_TEST_TMPDIR`, a `.env` with `KEYCLOAK_ADMIN_PASSWORD=SECRET-MARKER-1`):

  - `first run deploys the release and reports running`: status `.state == "running"`,
    `.running.release` equals the release id computed in the test with the formula above,
    `.running.commit` is the head.
  - `a merge outside compose.yml and the theme changes nothing`: commit a change to
    `deployment/keycloak-acc/README.md`, `reconciler/reconcile.sh` and `keycloak-acc.caddy`; no
    `docker compose … up` in the call log, `.running.release` unchanged, `.target.commit` is the
    new head.
  - `a held run deploys nothing`: `hold` file with `manual restore`; a new compose change; no `up`
    call, `.state == "held"`, `.hold_reason == "manual restore"`.
  - `the status holds no .env value`: `! grep -q SECRET-MARKER-1 "$KCACC_STATUS_FILE"`.
  - `a run that finds the lock held leaves`: hold the lock with `flock` in the test; exit 0, no
    calls logged, status unchanged.
  - `a failed fetch changes nothing and says so`: point `KCACC_REPO_URL` at a missing path;
    `.warning` starts with `fetch of acc`.
  - `the daemon down changes nothing`: `daemon_down`; `.warning == "docker daemon not reachable,
nothing changed"`.

- [ ] **Step 2: Run them to see them fail**

  Run: `bats deployment/keycloak-acc/reconciler/test` — Expected: every test fails, script missing.

- [ ] **Step 3: Write `reconcile.sh`**: settings, usage, lock, fetch into `$KCACC_ROOT/repo`, the
      release id, the hold check (after the fetch, before anything else), export of a release into
      `$KCACC_ROOT/releases/<id>/` (`compose.yml`, `themes/ronl/`), a first deploy with
      `docker compose -p keycloak-acc -f <release>/compose.yml --env-file $KCACC_ROOT/.env up -d
--wait --wait-timeout $KCACC_HEALTH_TIMEOUT --remove-orphans`, the theme copied into
      `$KCACC_ROOT/themes/ronl`, verification against `KCACC_HEALTH_URL` and `KCACC_ISSUER`,
      `state.json`, `current` symlink, status written via a temp file and rename. Running image
      digests from `docker image inspect` of each running container's image (`RepoDigests`).

- [ ] **Step 4: Run the tests**

  Run: `bats deployment/keycloak-acc/reconciler/test` — Expected: all pass. Also
  `shellcheck deployment/keycloak-acc/reconciler/reconcile.sh deployment/keycloak-acc/reconciler/test/stubs/*`: clean.

- [ ] **Step 5: Stage, report, ask the owner to commit**

  Message: `feat(keycloak-acc): reconciler skeleton: fetch, release by content, hold, status (#578, #196)`

### Task 2: The two kinds of change, and the dump

**Files:**

- Modify: `deployment/keycloak-acc/reconciler/reconcile.sh`, `.../test/reconcile.bats`, `.../test/stubs/docker`

**Interfaces:**

- Consumes: Task 1's release export, state and stubs.
- Produces: `last_backup` in state and status; dumps at `$KCACC_ROOT/backups/<UTC time>-<running
release id>.dump`, mode 0600, the newest `KCACC_KEEP_DUMPS` kept.

- [ ] **Step 1: Write the failing tests**

  - `a theme-only change under start-dev swaps the theme and restarts nothing`: change a file in
    `keycloak-themes/ronl`; no `up`, no `pg_dump` call; the new file is in `$KCACC_ROOT/themes/ronl`;
    `.running.release` is the new id.
  - `a compose change dumps first, then brings the release up`: in the call log the `exec … pg_dump`
    line comes before the `up` line; `.last_backup.file` exists, mode 0600.
  - `a theme change under start is handled as a restart`: the running `compose.yml` has command
    `start`; a theme change produces a dump and an `up`.
  - `a failed dump stops the deploy` (Review Focus 2): `dump_fails`; no `up`; `.state == "failed"`;
    `.last_attempt.error` mentions the dump; the running release is unchanged.
  - `an empty dump stops the deploy`: the stub writes nothing; same assertions.
  - `only the newest five dumps are kept`: six compose changes; five files in `backups/`.
  - `a wrong issuer fails verification`: `health_issuer` set to another value; `.last_attempt.result != "deployed"`.

- [ ] **Step 2: Run them to see them fail**

  Run: `bats deployment/keycloak-acc/reconciler/test` — Expected: the new tests fail.

- [ ] **Step 3: Implement** in `reconcile.sh`: classify the change (compose blob changed, or theme
      changed under a command other than `start-dev`: restart; otherwise theme only), the dump via
      `docker exec keycloak-acc-postgres pg_dump -U keycloak -Fc keycloak` written with `umask 077`
      and refused when empty, the theme swap (copy next to it, then rename), and dump pruning.

- [ ] **Step 4: Run the tests** — Expected: all pass; shellcheck clean.

- [ ] **Step 5: Stage, report, ask the owner to commit**

  Message: `feat(keycloak-acc): reconciler: theme without restart, dump before every restart (#578)`

### Task 3: Failures, the safe restore, and the hands-off commands

**Files:**

- Modify: `deployment/keycloak-acc/reconciler/reconcile.sh`, `.../test/reconcile.bats`

**Interfaces:**

- Produces: `reconcile.sh retry <release id>` (removes it from `failed`), `reconcile.sh adopt
<release id>` (checks health, then sets `running` to that release and clears the failed state);
  both exit 2 on an unknown id.

- [ ] **Step 1: Write the failing tests**

  - `a failed deploy with unchanged images restores the previous release`: `up_fails_<new>`; the
    next `up` is the previous release; `.state == "failed"`; `.running.release` is the previous one;
    no `hold` file.
  - `a failed deploy after a Keycloak digest change restores nothing and holds` (Review Focus 3):
    the new release changes only the Keycloak digest; no second `up`; `hold` exists and names the
    dump; `.state == "failed"`.
  - `while held, an unhealthy Keycloak is not re-applied`: continue the previous test with
    `ps_health` = `unhealthy`; no `up`; `.state == "held"`.
  - `a PostgreSQL minor digest change still restores; a major change does not`: two cases.
  - `a failed release is not retried until retry`: rerun; no `up`; after `reconcile.sh retry <id>`,
    the next run tries it again.
  - `adopt records a release brought up by hand`: after the held failure, `reconcile.sh adopt
<previous>` with a healthy stub; `.running.release` is it, `failed` no longer holds the state;
    after removing `hold`, the next run is `running`.
  - `a failed restore is broken`: the previous release's `up` fails too; `.state == "broken"`.
  - `a theme-only change that fails verification puts the old theme back`.
  - `releases are pruned to running and previous`.

- [ ] **Step 2: Run them to see them fail** — Expected: the new tests fail.

- [ ] **Step 3: Implement** the restore rule (Global Constraints), the hold file written on a
      no-restore failure (first line: the reason, second line: the dump), `keep_running` skipped
      while held, `retry`, `adopt`, `broken`, and release pruning.

- [ ] **Step 4: Run the tests** — Expected: all pass; shellcheck clean.

- [ ] **Step 5: Stage, report, ask the owner to commit**

  Message: `feat(keycloak-acc): reconciler: safe restore, hold on a migration risk, retry and adopt (#578)`

### Task 4: systemd units and the install script

**Files:**

- Create: `deployment/keycloak-acc/reconciler/keycloak-acc-reconcile.service`, `…/keycloak-acc-reconcile.timer`
- Create: `deployment/keycloak-acc/reconciler/install.sh`
- Test: `deployment/keycloak-acc/reconciler/test/install.bats`, stubs `useradd`, `usermod`, `getent`, `chown`, `systemctl`

**Interfaces:**

- Produces: `sudo sh deployment/keycloak-acc/reconciler/install.sh`, idempotent. `KCACC_PREFIX`
  (default empty) prefixes every path, for the tests. Units as CPRMV's: `Type=oneshot`,
  `User=keycloak-acc`, `TimeoutStartSec=15min`; timer `OnBootSec=1min`, `OnUnitActiveSec=2min`.

- [ ] **Step 1: Write the failing tests**

  - `install creates the user once and adds it to docker`: `useradd --system` called when `getent`
    finds no user, not on a second run; `usermod -aG docker keycloak-acc`.
  - `install hands /opt/keycloak-acc to the user and keeps .env 0600`.
  - `install creates backups 0700 and the status directory`.
  - `install puts the reconciler and the units in place and enables the timer`:
    `systemctl daemon-reload`, `systemctl enable --now keycloak-acc-reconcile.timer`.
  - `install refuses without /opt/keycloak-acc/.env`: exit non-zero, nothing installed.

- [ ] **Step 2: Run them to see them fail.**

- [ ] **Step 3: Write the units and `install.sh`.**

- [ ] **Step 4: Run the tests** — Expected: all pass; shellcheck clean.

- [ ] **Step 5: Stage, report, ask the owner to commit**

  Message: `feat(keycloak-acc): systemd units and install script for the reconciler (#578)`

### Task 5: Serving the status, and CI for the reconciler

**Files:**

- Modify: `deployment/keycloak-acc/keycloak-acc.caddy` (`handle /deploy-status.json`)
- Modify: `deployment/keycloak-acc/test/check-site.sh`, `deployment/keycloak-acc/test/docker-compose.yml`, fixtures
- Modify: `.github/workflows/keycloak-acc-site.yml`, `SECURITY-PIPELINE.md`

- [ ] **Step 1: Write the failing harness checks**: in every allowlist state,
      `/deploy-status.json` answers 200 with the fixture body and `Cache-Control: no-store`; it is
      not proxied to Keycloak. The harness mounts a fixture at
      `/etc/caddy/sites.d/keycloak-acc/status/deploy-status.json`.

- [ ] **Step 2: Run the harness** — Expected: the new checks fail (404 from Keycloak).

- [ ] **Step 3: Add the handle**: `handle /deploy-status.json { root * /etc/caddy/sites.d/keycloak-acc/status; header Cache-Control "no-store"; file_server }`, before the gate.

- [ ] **Step 4: Run the harness and `validate-with-cprmv.sh`** — Expected: all pass.

- [ ] **Step 5: CI.** In `keycloak-acc-site.yml`: add `deployment/keycloak-acc/reconciler/**` to the
      paths (already covered by `deployment/keycloak-acc/**`), a bats-core checkout pinned as in
      CPRMV (`bats-core/bats-core` at `eb7f42f8d608ac693d7a4b67474f6714ea68cfc5 # v1.14.0`), a git
      identity, `shellcheck` of the reconciler and stubs, and `bats deployment/keycloak-acc/reconciler/test`.
      Update `SECURITY-PIPELINE.md` (one more `actions/checkout`, and the bats-core ref with its
      Renovate status). Run `npm run check-supply-chain` — Expected: OK.

- [ ] **Step 6: Stage, report, ask the owner to commit**

  Message: `feat(keycloak-acc): serve the reconciler's status; run its tests in CI (#578)`

### Task 6: The daily status check

**Files:**

- Create: `scripts/check-keycloak-acc-status.mjs`, `scripts/check-keycloak-acc-status.test.mjs`
- Create: `.github/workflows/keycloak-acc-status.yml`
- Modify: `SECURITY-PIPELINE.md`

**Interfaces:**

- Consumes: the status file's fields (Task 1), the release id formula (Global Constraints).
- Produces: `node scripts/check-keycloak-acc-status.mjs`. Env `KCACC_STATUS_URL` (default
  `https://acc.keycloak.open-regels.nl/deploy-status.json`), `KCACC_GRACE_MINUTES` (default 30).
  Computes the expected release id from the checked-out `acc`. Exit 0 healthy, 1 a finding, 2 could
  not check. Writes a Markdown report to `KCACC_REPORT_FILE` when set.

- [ ] **Step 1: Write the failing tests** (`node:test`, status served from a fixture through a local
      HTTP server, the repository's own head for the release id):

  - `the release id matches the shell formula`: compare with the value `reconcile.sh` prints for
    the same commit (`sh reconcile.sh release-id <commit>`, a read-only subcommand added to Task 1's
    script for this).
  - `running and current: exit 0`.
  - `state failed, broken or held: exit 1, the report names the state and the warning`.
  - `running release behind acc for longer than the grace period: exit 1`; within it: exit 0.
  - `running digest differs from the compose pin: exit 1`.
  - `status unreachable or not JSON: exit 2`.

- [ ] **Step 2: Run them to see them fail.**

- [ ] **Step 3: Write the script and the workflow** (daily, off the hour, e.g. `'17 6 * * *'`, plus
      `workflow_dispatch`; job `keycloak-acc-status`; tracking issue on a scheduled run as
      `keycloak-acc-site.yml`; `timeout-minutes: 10`). Update `SECURITY-PIPELINE.md`.

- [ ] **Step 4: Run the tests, zizmor and `npm run check-supply-chain`** — Expected: all pass.

- [ ] **Step 5: Stage, report, ask the owner to commit**

  Message: `feat(keycloak-acc): check the reconciler's public status daily (#578, #196 stage 2)`

### Task 7: The runbook

**Files:**

- Modify: `deployment/keycloak-acc/README.md`, `docs/promote-ACC-to-PROD.md` (the `KEYCLOAK_VM_*` row)

- [ ] **Step 1: Write** the sections: installing (with the site-file update for the status first),
      taking over (may sign everyone out once; then remove `/opt/keycloak-acc/compose.yml`),
      reading the status, the hold file, retry, adopt, recovering from `failed` after an image change
      (restore the dump with the previous release, adopt, remove hold), what stays manual (site file,
      allowlist), and the owner step `gh secret delete KEYCLOAK_VM_HOST|USER|SSH_KEY`. "Changing
      things later" loses its manual theme and compose steps.

- [ ] **Step 2: Check** every command, path and name against Tasks 1–6; `npx prettier --check`.

- [ ] **Step 3: Stage, report, ask the owner to commit**

  Message: `docs(keycloak-acc): runbook for the reconciler (#578, #196)`

### After the tasks

The whole-branch review, then push and one pull request into `acc`. The owner then installs from
the runbook and deletes the three secrets.
