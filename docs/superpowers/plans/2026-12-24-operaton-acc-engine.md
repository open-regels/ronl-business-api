# ACC Operaton Engine Implementation Plan

Where this plan differs from the design or the runbook (`deployment/operaton-acc/README.md`), those win.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** ACC gets its own Operaton engine, `acc.operaton.open-regels.nl`, on `vm-cprmv-acc`, deployed by a reconciler, and both ACC backends use it.

**Architecture:** `deployment/operaton-acc/` holds a compose project (Operaton and its own PostgreSQL), a Caddy site file for CPRMV's Caddy, and a reconciler derived from `deployment/keycloak-acc/`. The owner's script creates the passwords and switches the backends; scripts for the VM run through `az vm run-command`. App changes and the RIP fixtures follow in their own pull requests.

**Tech Stack:** Docker Compose, POSIX sh, Caddy, systemd, bats, `node --test`, GitHub Actions, Azure CLI.

**Spec:** `docs/superpowers/specs/2026-12-24-operaton-acc-engine-design.md`

## Global Constraints

- Images: `operaton/operaton:2.1.5@sha256:ed5d68637e2024dee93c3de19472d3ba4e835073c7c8d66f2bd3f36c15616892` and `postgres:16-alpine@sha256:721873c34ceb9f8d8fc265984940dc982404c105f19ad51be9fdc5970a6080ea`.
- Compose project, system user and container name: `operaton-acc`; database container `operaton-acc-postgres`; database and role `operaton`; volume `operaton-acc-db-data`; loopback port `127.0.0.1:8082`; external network `edge`.
- `mem_limit` and `memswap_limit` of `operaton-acc`: both `2g`.
- VM paths: `/opt/operaton-acc`, `/usr/local/lib/operaton-acc/reconcile.sh`, `/etc/caddy/sites.d/operaton-acc.caddy`, `/etc/caddy/sites.d/operaton-acc/`. Reconciler variables start with `OPACC_`.
- Never change `deployment/keycloak-acc/`, and never restart Keycloak's or CPRMV's containers.
- No password, personal name or address in the repository, a status file, command output or a chat.
- No ACC hostname in changelog text. English only in reports.
- Ask the owner before every commit, showing subject and body. Never merge; never bypass a hook; no worktrees; no server lifecycle commands against the owner's dev stack. Throwaway harness projects (`-p opacc`) are allowed, and removed with `down -v`.
- The owner runs `npm test` and the e2e suite.

## Review Focus

1. The admin password is missing or empty in `.env`: compose refuses to start, so `demo`/`demo` never exists. (Task 1)
2. The first start fails halfway and leaves a database volume: the next release still deploys. (Task 2)
3. The engine comes up with its login off: the deploy fails and says so. (Task 2)
4. The `public-reader` file is missing: public paths answer 401, and Caddy still loads the other sites. (Task 3)
5. A backend switch is started twice, or fails halfway: the recorded old values are not overwritten, so going back still works. (Task 5)

## File Structure

| File                                                                 | Responsibility                                                        |
| -------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `deployment/operaton-acc/compose.yml`, `.env.example`                | what runs                                                             |
| `deployment/operaton-acc/operaton-acc.caddy`                         | the public site                                                       |
| `deployment/operaton-acc/reconciler/`                                | deploys `compose.yml`; install script, units, bats tests              |
| `deployment/operaton-acc/vm/`                                        | one-off scripts for the VM: `secrets.sh`, `accounts.sh`, `site.sh`    |
| `deployment/operaton-acc/owner.sh`                                   | the owner's script: passwords, sending them, switching and going back |
| `deployment/operaton-acc/test/`                                      | compose test, site harness, tests of `vm/` and `owner.sh`             |
| `deployment/operaton-acc/README.md`                                  | the runbook                                                           |
| `scripts/check-operaton-acc-status.mjs`                              | the daily status check                                                |
| `.github/workflows/operaton-acc-site.yml`, `operaton-acc-status.yml` | CI and daily checks                                                   |

Pull requests: **A** Tasks 1 to 6 (this repository, before go-live), **B** Task 7 (this repository), **C** Task 8 (linked-data-explorer), **D** Task 9 (ttl-editor). Task 10 is go-live.

---

### Task 1: The compose project

**Files:** Create `deployment/operaton-acc/compose.yml`, `deployment/operaton-acc/.env.example`, `deployment/operaton-acc/test/compose.test.mjs`. Modify `renovate.json`.

**Interfaces:** Produces services `operaton-acc` and `operaton-acc-postgres`; `.env` keys `OPERATON_ADMIN_PASSWORD` and `OPERATON_DB_PASSWORD`.

- [ ] **Step 1: Write the failing test**, in the style of `deployment/keycloak-acc/test/compose.test.mjs` (same `config()` and `svc()` helpers, env `{ OPERATON_ADMIN_PASSWORD: 'x', OPERATON_DB_PASSWORD: 'y' }`):

```js
test('the project, its two services and their pinned images', () => {
  assert.equal(project.name, 'operaton-acc');
  assert.deepEqual(Object.keys(project.services).sort(), [OPERATON, POSTGRES]);
  assert.equal(
    svc(OPERATON).image,
    'operaton/operaton:2.1.5@sha256:ed5d68637e2024dee93c3de19472d3ba4e835073c7c8d66f2bd3f36c15616892'
  );
  assert.equal(
    svc(POSTGRES).image,
    'postgres:16-alpine@sha256:721873c34ceb9f8d8fc265984940dc982404c105f19ad51be9fdc5970a6080ea'
  );
});
test('Operaton may use 2 GB and no swap', () => {
  assert.equal(Number(svc(OPERATON).mem_limit), 2 * 1024 ** 3);
  assert.equal(Number(svc(OPERATON).memswap_limit), 2 * 1024 ** 3);
});
test('the engine uses its own PostgreSQL', () => {
  const e = svc(OPERATON).environment;
  assert.equal(e.DB_DRIVER, 'org.postgresql.Driver');
  assert.equal(e.DB_URL, 'jdbc:postgresql://operaton-acc-postgres:5432/operaton');
  assert.equal(e.DB_USERNAME, 'operaton');
  assert.equal(e.DB_PASSWORD, 'y');
  assert.equal(svc(POSTGRES).environment.POSTGRES_PASSWORD, 'y');
});
test('login and authorization on, own CORS and the invoice example off', () => {
  const e = svc(OPERATON).environment;
  for (const o of [
    'run.auth.enabled=true',
    'authorization.enabled=true',
    'run.cors.enabled=false',
    'run.example.enabled=false',
  ])
    assert.ok(e.JAVA_OPTS.includes(`-Doperaton.bpm.${o}`), o);
  assert.ok(e.JAVA_OPTS.includes('-XX:MaxRAMPercentage=70.0'));
  assert.equal(e.OPERATON_BPM_ADMINUSER_PASSWORD, 'x');
});
test('compose refuses a missing or empty password', () => {
  for (const env of [
    { OPERATON_DB_PASSWORD: 'y' },
    { OPERATON_ADMIN_PASSWORD: '', OPERATON_DB_PASSWORD: 'y' },
    { OPERATON_ADMIN_PASSWORD: 'x' },
  ])
    assert.notEqual(config(env).status, 0);
});
```

Plus the network, port (`8082` to `8080` on `127.0.0.1`, none on PostgreSQL), named-volume and log-rotation tests, as in Keycloak's file with these names.

- [ ] **Step 2: Run it.** `node --test deployment/operaton-acc/test/compose.test.mjs`. Expected: FAIL, no `compose.yml`.
- [ ] **Step 3: Write `compose.yml` and `.env.example`.** Structure, health checks, logging and header comment as in Keycloak's; `depends_on` the healthy database; `TZ: Europe/Amsterdam`; `DEBUG: 'false'`; passwords through `${VAR:?set VAR in .env}`, which refuses an empty value too.
- [ ] **Step 4: Run it again.** Expected: all pass.
- [ ] **Step 5: Renovate.** Add a `packageRules` entry: `matchPackageNames` `["operaton/operaton"]`, `matchFileNames` `["deployment/operaton-acc/compose.yml"]`, `matchUpdateTypes` `["major", "minor"]`, `enabled: false`, with a description naming #547 and why. Validate as `.github/workflows` does for `renovate.json`.
- [ ] **Step 6: Ask, then commit.** `feat(operaton-acc): compose project for the ACC engine (#547)`

### Task 2: The reconciler

**Files:** Create `deployment/operaton-acc/reconciler/{reconcile.sh,install.sh,operaton-acc-reconcile.service,operaton-acc-reconcile.timer}` and `reconciler/test/` (both `.bats` files, `stubs/`, `install-stubs/`), derived from `deployment/keycloak-acc/reconciler/`.

**Interfaces:** Consumes the names of Task 1. Produces `reconcile.sh [release-id <commit> | retry <release> | adopt <release>]`; the status file `/etc/caddy/sites.d/operaton-acc/status/deploy-status.json` with Keycloak's fields and image keys `operaton` and `postgres`; release id = first 12 hex of `sha256("compose <blob id>\n")`.

- [ ] **Step 1: Copy the tests and stubs, rename, and remove what does not apply.** Delete every theme and `start-dev` test. The `curl` stub answers `/engine-rest/version` with the HTTP status in `$STUB_DIR/version_status` (default `401`), and exits 7 when nothing was brought up. Add:

```bash
@test "the first run deploys without a dump" {
  push first; reconcile
  [ "$(st .state)" = running ]; [ -z "$(dumps)" ]
}
@test "after a first start that failed, the next release deploys without a dump" {
  push first; touch "$STUB_DIR/up_fails_$REL"; reconcile
  [ "$(st .state)" = failed ]; [ ! -e "$OPACC_ROOT/hold" ]
  write_compose "$OP_REF" "$PG_REF" second; push second; reconcile
  [ "$(st .state)" = running ]; [ -z "$(dumps)" ]
}
@test "once a release has run, a change dumps first" {
  deploy first; write_compose "$OP_REF" "$PG_REF" second; push second; reconcile
  [ "$(st .state)" = running ]; [ "$(dumps | wc -l)" -eq 1 ]
}
@test "an engine that answers without a login fails verification" {
  push first; echo 200 >"$STUB_DIR/version_status"; reconcile
  [ "$(st .state)" = failed ]
  [[ "$(st .last_attempt.error)" == *"answered 200, expected 401: its login is off"* ]]
}
@test "no run ever removes a volume" {
  deploy first; run calls; [[ "$output" != *" down"* ]]; [[ "$output" != *"volume rm"* ]]
}
```

- [ ] **Step 2: Run them.** `bats deployment/operaton-acc/reconciler/test`. Expected: FAIL, no script.
- [ ] **Step 3: Write `reconcile.sh`** from Keycloak's, keeping its structure so #585 can compare them:
  - remove `install_theme`, `kc_command`, `restart_needed` and the `theme` and `recreate` paths; every release change is a `restart`;
  - `verify()`: both services healthy, then `curl -s -o /dev/null -w '%{http_code}' --max-time 10 "$health_url"` must give `401`, retried up to `OPACC_VERIFY_TRIES` (10) times, 3 seconds apart, only while there is no answer;
  - `dump()`: `docker exec operaton-acc-postgres pg_dump -U operaton -Fc operaton`; skipped while `state.json` has no `ever_ran: true`, which `record_running` and `adopt` set;
  - `safe_restore`, `same_risk` and `.migration_risk` compare the Operaton image instead of Keycloak's.
- [ ] **Step 4: Write `install.sh` and the units** from Keycloak's, without `themes/`. It also creates `/etc/caddy/sites.d/operaton-acc/status` owned by `operaton-acc`.
- [ ] **Step 5: Run the tests and shellcheck.** `bats deployment/operaton-acc/reconciler/test` and the `shellcheck` line of `keycloak-acc-site.yml` with these paths. Expected: all pass, no output.
- [ ] **Step 6: Ask, then commit.** `feat(operaton-acc): reconciler that deploys the ACC engine (#547)`

### Task 3: The site

**Files:** Create `deployment/operaton-acc/operaton-acc.caddy` and `deployment/operaton-acc/test/{docker-compose.yml,Caddyfile,check-site.sh,validate-with-cprmv.sh,fixtures/}`.

**Interfaces:** Consumes `operaton-acc:8080`. Produces the VM-only file `/etc/caddy/sites.d/operaton-acc/public-reader`, one line: `header_up Authorization "Basic <base64 of publicReader:password>"`.

- [ ] **Step 1: Write the harness and `check-site.sh`.** Services: Operaton and PostgreSQL as in Task 1 with test passwords; the `accounts` one-shot from `deployment/vm/operaton/test/docker-compose.yml`; two Caddys with the site loaded through `sites.d`, `caddy-reader` (8571) with the reader file and `caddy-missing` (8572) without. Seed with `deployment/vm/operaton/test/fixtures/`. Checks, through `https://acc.operaton.open-regels.nl:<port>` with `--resolve`:

| Request                                                                        | `caddy-reader` | `caddy-missing` |
| ------------------------------------------------------------------------------ | -------------- | --------------- |
| `GET /engine-rest/deployment/count`, no login                                  | 200            | 401             |
| `POST /engine-rest/decision-definition/key/op415_public/evaluate`, no login    | 200            | 401             |
| `GET /engine-rest/version`, `/task/count`, `/process-instance/count`, no login | 401            | 401             |
| `GET /engine-rest/version` as `demo:demo`                                      | 401            |                 |
| `GET /engine-rest/version` with the admin login                                | 200            | 200             |
| `/deploy-status.json`, `/.well-known/security.txt`, `/gpg.asc`                 | 200            | 200             |

Then run `deployment/vm/operaton/test/check-allowlist.sh` against `caddy-reader`, so the public rules are proven by the same checks as the shared engine's. If it needs an option for `--resolve` and `-k`, add it with defaults that keep today's behaviour. Also check one `Strict-Transport-Security` header and `X-Frame-Options: DENY` on `/operaton/`.

- [ ] **Step 2: Run it.** `docker compose -p opacc -f deployment/operaton-acc/test/docker-compose.yml up -d`, then `sh deployment/operaton-acc/test/check-site.sh`. Expected: FAIL, no site file.
- [ ] **Step 3: Write `operaton-acc.caddy`.** The matchers and `handle` blocks of `deployment/vm/caddy/operaton-engine-rest.caddy`, matchers byte for byte; upstream `operaton-acc:8080`; in the two public blocks `import /etc/caddy/sites.d/operaton-acc/public-reader*` instead of the `header_up Authorization` line; the static and status handles of `keycloak-acc.caddy`; for all other paths the headers of `(enhanced_security_headers)` written out. No snippets, so it cannot collide with CPRMV's file.
- [ ] **Step 4: Run it again**, then `down -v`. Expected: all PASS.
- [ ] **Step 5: `validate-with-cprmv.sh CPRMV_DIR`**, from Keycloak's: validates this site **and** `keycloak-acc.caddy` together with CPRMV's Caddyfile, without a reader file, with a valid one, and with an invalid one (must fail). Run against a fresh checkout of `open-regels/cprmv` `acc`. Expected: all as expected.
- [ ] **Step 6: Ask, then commit.** `feat(operaton-acc): the public site, with the rule paths open (#547)`

### Task 4: Scripts for the VM

**Files:** Create `deployment/operaton-acc/vm/{secrets.sh,accounts.sh,site.sh}` and `deployment/operaton-acc/test/vm.bats`.

**Interfaces:** Produces scripts that run as root through `az vm run-command`, honour `OPACC_PREFIX` for tests, print no secret, and end with `DONE`. `secrets.sh` and `accounts.sh` read `OPERATON_ADMIN_PASSWORD`, `OPERATON_DB_PASSWORD`, `PW_RBABACKENDACC`, `PW_LDEBACKENDACC`, `PUBLIC_READER_PASSWORD` from the environment.

- [ ] **Step 1: Write the failing tests:**
  - `secrets.sh` writes `/opt/operaton-acc/.env` (0600, two keys) and the reader file (0600, whose base64 decodes to `publicReader:<password>` without a line break); refuses when any value is empty; refuses to replace an existing `.env`; output contains none of the values.
  - `site.sh <checkout>` copies the site, `security.txt` and `gpg.asc`, runs `caddy validate`, then `caddy reload` in `cprmv-acc-caddy-1`; when validation fails it puts the previous site file back (or removes the new one), does not reload, and exits 1.
  - `accounts.sh <checkout>` calls `provision-accounts.sh` with `SERVICE_ACCOUNTS='rbaBackendAcc ldeBackendAcc'` against `http://127.0.0.1:8082/engine-rest`.
- [ ] **Step 2: Run them** (FAIL), **write the scripts, run again** (pass), then shellcheck.
- [ ] **Step 3: Ask, then commit.** `feat(operaton-acc): scripts for the VM steps without SSH (#547)`

### Task 5: The owner's script

**Files:** Create `deployment/operaton-acc/owner.sh` and `deployment/operaton-acc/test/owner.bats` (with an `az` stub).

**Interfaces:** Consumes Task 4's scripts. Produces:

```
owner.sh generate <file>        five random passwords into a new file; refuses an existing one
owner.sh send <file>            secrets.sh, then accounts.sh, on the VM as protected parameters
owner.sh check <file>           one login per account against https://acc.operaton.open-regels.nl
owner.sh switch lde|rba <file>  records the old settings in <file>.before-<app>.json, sets the new, restarts
owner.sh back lde|rba <file>    puts the recorded settings back and restarts
```

App Services, in subscription `PDR - C1380`: `ronl-linkeddata-backend-acc` in `RONL-Preproduction` (`OPERATON_BASE_URL`, `OPERATON_USERNAME`, `OPERATON_PASSWORD`, `E2E_FIXTURES_SYNC`) and `ronl-business-api-acc` in `rg-ronl-acc` (the first three). New base URL: `https://acc.operaton.open-regels.nl/engine-rest`.

- [ ] **Step 1: Probe how protected parameters arrive**, with a dummy value and the owner's approval: `az vm run-command create` on `vm-cprmv-acc` with a script that prints only the length of the variable. Record the finding in the script's header and delete the run command. If the value does not arrive as an environment variable, `send` prepends the mapping.
- [ ] **Step 2: Write the failing tests:**
  - `generate` refuses an existing file and writes five different values of at least 32 characters from `[A-Za-z0-9]` (safe in `.env`, JSON and base64);
  - no subcommand prints a value from the file, also when `az` fails;
  - passwords go to `az webapp config appsettings set` through `--settings @<temporary file>`, removed on exit, with `--output none`;
  - `switch` run twice leaves the first `before` file unchanged;
  - `switch` whose `set` fails exits 1, does not restart, and names the `back` command;
  - `back lde` leaves `E2E_FIXTURES_SYNC` empty when given `--rip-merged` (the exception in the spec);
  - `send` deletes the managed run command afterwards, also on failure.
- [ ] **Step 3: Run them** (FAIL), **write the script, run again** (pass), then shellcheck.
- [ ] **Step 4: Ask, then commit.** `feat(operaton-acc): the owner's script for passwords and the switch (#547)`

### Task 6: Status check, workflows and runbook

**Files:** Create `scripts/check-operaton-acc-status.mjs` and its `.test.mjs`, `.github/workflows/operaton-acc-site.yml`, `.github/workflows/operaton-acc-status.yml`, `deployment/operaton-acc/README.md`, `deployment/operaton-acc/test/workflow.test.mjs`. Modify `SECURITY-PIPELINE.md`, `deployment/vm/operaton/README.md`.

**Interfaces:** Consumes the status fields and release id of Task 2. Produces check contexts `operaton-acc-reconciler`, `operaton-acc-site`, `operaton-acc-status`.

- [ ] **Step 1: Copy the status check's tests** with `COMPOSE = 'deployment/operaton-acc/compose.yml'`, no theme, URL `https://acc.operaton.open-regels.nl/deploy-status.json` and variables `OPACC_*`. The shell and JavaScript release ids must agree, as in Keycloak's test. Run: FAIL. Write the script. Run: pass.
- [ ] **Step 2: Write the two workflows** from Keycloak's, same action pins. Site: daily 05:53 UTC, pull requests and pushes on `deployment/operaton-acc/**`, `deployment/vm/operaton/**` and `deployment/keycloak-acc/keycloak-acc.caddy`. The bats job also runs `test/vm.bats` and `test/owner.bats`. Status: daily 06:29 UTC, but `workflow_dispatch` and `pull_request` only until go-live; Task 7 adds the schedule. Port `workflow.test.mjs`.
- [ ] **Step 3: Write the runbook**: what is where, the status table, hold, retry, adopt, recovery after an image change (the Operaton names), engine upgrades, a locked account, adding a colleague, and go-live as in Task 10.
- [ ] **Step 4: Update `SECURITY-PIPELINE.md`** (both workflows and its action counts) and point `deployment/vm/operaton/README.md` at the new directory.
- [ ] **Step 5: Run** every `node --test` file above, `npx prettier --check` on the changed files, and `git diff origin/acc --stat -- deployment/keycloak-acc` (expected: empty).
- [ ] **Step 6: Ask, then commit**, then push and open pull request A. `ci(operaton-acc): site and status checks, and the runbook (#547)`

### Task 7: RBA's own references (pull request B, merged after the switch)

**Files:** Modify `packages/frontend/runtime-config.json`, `packages/frontend/src/config.ts`, `packages/frontend/src/components/CaseworkerDashboard/GereedschapSection.tsx` and its test, `packages/frontend/src/test/setup.ts`, both `azure-frontend-*.yml`, `packages/frontend/Dockerfile`, `scripts/e2e-stack.sh`, `packages/frontend/README.md`, `packages/frontend/e2e/helpers/required-processes.ts`, `packages/frontend/e2e/global-setup.ts`, `packages/frontend/e2e/helpers/target.ts`, `docs/promote-ACC-to-PROD.md`, `scripts/rip-purge-instances.sh`, `operaton-acc-status.yml`. Create `deployment/vm/caddy/static/operaton/acc/.well-known/security.txt`.

- [ ] **Step 1: Cockpit link.** Failing test: with `operatonUrl: 'https://engine.example'` in the test configuration, the "Operaton Cockpit" card links to `https://engine.example`. Then add the required setting `{ "key": "operatonUrl", "variable": "OPERATON_URL", "type": "url" }` (no default: the descriptor never holds a hostname) and read it through `getConfig()`. ACC: `https://acc.operaton.open-regels.nl`; PROD: `https://operaton.open-regels.nl`; e2e stack: `http://localhost:8081`. Add both hosts to every `--forbid` list, and rephrase any changelog text the check then finds. Search linked-data-explorer's compose files for `LDE_API_URL` and report whether its `rba` profile needs the new setting before it takes this image.
- [ ] **Step 2: E2E.** `required-processes.ts` uses `fixtureKey` on every target and loses `deployedKey`; `global-setup.ts` gives the fixture instruction for ACC too; `target.ts` names `acc.operaton.open-regels.nl` in its example and adds `operaton.open-regels.nl` to `PRODUCTION_HOSTS`, with `OPERATON_URL` included in `isProductionTarget`.
- [ ] **Step 3: Documentation.** `promote-ACC-to-PROD.md` §4.4 and row 17: each tier has its own engine, and process models must be deployed to PROD's separately. Correct the example in `rip-purge-instances.sh`. Turn on the daily status schedule.
- [ ] **Step 4: Verify.** Typecheck, lint, the changed test files. Hand the owner `npm test --workspace=@ronl/frontend` and wait for green; ask them to look at the Gereedschap screen.
- [ ] **Step 5: Ask, commit, open pull request B.** `feat(frontend): each tier links to its own Operaton engine (#547)`

### Task 8: The RIP fixtures (linked-data-explorer, pull request C)

**Branch** `feat/rip-phases-e2e-fixtures` from `origin/acc`. **Merged only after LDE's switch; the pull request says so in its first line.**

**Files:** Create in `e2e-fixtures/flevoland/` a copy of every file in `examples/organizations/flevoland/rip-phase-{23,31,32,41,51,52,53,54,61}/`. Modify `e2e-fixtures/manifest.json`, `packages/backend/src/__fixtures__/mirrored-bundles.json`, `e2e-fixtures/README.md`.

- [ ] **Step 1: Add the nine entries to `mirrored-bundles.json`** and run `example-fixture-parity.test.ts`. Expected: FAIL, files missing.
- [ ] **Step 2: Copy the files and add nine manifest entries** in the shape of `RipR24Process` (`processDefinitionKey`, `bpmn`, sorted `forms` and `documents`, `source`).
- [ ] **Step 3: Add a test to `e2e-fixtures.test.ts`**: all twelve keys `RipR21Process` to `RipR61Process` are in the manifest, and every `formRef` and `documentRef` in each RIP model has its file listed. Run the three fixture test files and `e2eFixtures.units.test.ts`. Expected: pass.
- [ ] **Step 4: Ask, commit, open pull request C as ready.** `feat(e2e-fixtures): all twelve RIP phases (ronl-business-api#547)`
- [ ] **Step 5: The Cockpit link**, in a linked-data-explorer pull request of its own around the switch: "View in Operaton Cockpit" in `packages/frontend/src/components/ChainBuilder/ChainComposer.tsx` names the shared engine for everyone; it must name the tier's own engine.

### Task 9: ttl-editor (pull request D)

**Branch** `chore/acc-operaton-url` from `origin/acc`. Merged together with LDE's switch.

- [ ] **Step 1:** Set `VITE_OPERATON_URL=https://acc.operaton.open-regels.nl` in `.env.acceptance`, and in the ACC workflow if it sets the value itself. Run the repository's runtime-config tests.
- [ ] **Step 2: Ask, commit, open pull request D.** `chore(acc): evaluate on ACC's own Operaton engine (ronl-business-api#547)`

### Task 10: Go-live

After pull request A is merged. Each step that changes something is approved first. **Owner** marks the owner's own commands, handed over as one short line each.

- [ ] **1. Passwords (owner):** `owner.sh generate`, then `send`'s secrets part. Check: `/opt/operaton-acc/.env` is 0600.
- [ ] **2. Reconciler:** through `run-command`: clone `acc`, write the hold file, `install.sh`, read the status (`held`, `matches_repo` true), remove the hold file. Wait for `running`. Check memory and that Keycloak and CPRMV did not restart.
- [ ] **3. Accounts (owner):** `send`'s accounts part. Expected last line: `provision-accounts: done`.
- [ ] **4. DNS and site:** add A record `acc.operaton` (zone `open-regels.nl`, resource group `RG_PlatformRegelbeheer2025`, TTL 3600), confirm it resolves, then `site.sh`. Check `acc.keycloak` and `acc.cprmv` still answer 200.
- [ ] **5. From outside:** the spec's step 5 list, plus `owner.sh check`.
- [ ] **6. LDE (owner):** no LDE merge in progress; `switch lde`; merge pull request D. Publish `resultaat_zorgtoeslag_operaton_compat.dmn` from ttl-editor. Wait for `e2eFixtures.state` `in-sync`.
- [ ] **7. The rest:** merge pull request C; wait for its deploy to report `in-sync`. Deploy the three processes and the published decisions of the spec's list, the owner through the LDE Modeler and ttl-editor.
- [ ] **8. RBA (owner):** `switch rba`. Check `/v1/health` and that the Infra-board shows twelve deployed phases.
- [ ] **9.** Merge pull request B. The owner runs the ACC e2e suite with `OPERATON_URL=https://acc.operaton.open-regels.nl/engine-rest`.
- [ ] **10. Close:** the owner stores the passwords and deletes the file; confirm no deployment from ACC reached the shared engine since the switch; update #547, #585 and linked-data-explorer#263. Switching off `rbaBackendAcc` and `ldeBackendAcc` on the shared engine is a separate decision, once going back is no longer wanted.
