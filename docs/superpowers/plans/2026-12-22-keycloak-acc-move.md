# Move ACC Keycloak to vm-cprmv-acc: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Everything the repository needs for the move of ACC Keycloak to `vm-cprmv-acc`: the
compose project, the Caddy site file with the admin gate, its test harness, a CI check against
CPRMV's Caddy, a realm comparison script, and the runbook the owner runs the cut-over from.

**Architecture:** A new directory `deployment/keycloak-acc/` holds what goes on the VM. The site
file is proven twice in CI: validated together with CPRMV's `acc` Caddyfile and Caddy image
(fetched at run time), and exercised in a throwaway harness in front of a real Keycloak 23. The
comparison script reads realm `ronl` of two instances through the admin API and diffs them.

**Tech Stack:** Docker Compose, Caddy 2 (CPRMV's pinned image), Keycloak 23, PostgreSQL 16,
POSIX sh and bash with curl and jq, Node 24 for self-contained `*.test.mjs` tests, GitHub Actions.

**Spec:** `docs/superpowers/specs/2026-12-22-keycloak-acc-move-design.md`

## Global Constraints

- Branch `feat/578-keycloak-acc-move` from `acc`. The design and this plan are its first commit.
- Ask the owner before **every** `git commit`; stage, report, wait. No Claude attribution lines.
  Never `--no-verify`, `SKIP=` or `HUSKY=0`.
- Never start, stop or restart the owner's dev servers. The harness is a separate compose project
  (`kcacc`) on ports `127.0.0.1:8561-8563`, brought up and torn down by its own commands.
- No address, password or secret in the repository: it is public. Test values only: the
  documentation ranges `192.0.2.0/24`, `198.51.100.0/24`, and `admin`/`admin` inside the harness.
- Keycloak image: `quay.io/keycloak/keycloak:23.0@sha256:<digest of the image running on the old
VM>` (Task 1, Step 1). PostgreSQL: `postgres:16-alpine@sha256:721873c34ceb9f8d8fc265984940dc982404c105f19ad51be9fdc5970a6080ea`.
- Container name `keycloak-acc`; network `edge` (external); host port `127.0.0.1:8081:8080`.
- VM paths: `/opt/keycloak-acc/`, `/etc/caddy/sites.d/keycloak-acc.caddy`,
  `/etc/caddy/sites.d/keycloak-acc/admin-allow`, `/etc/caddy/sites.d/keycloak-acc/static/`.
- Gate sentinel `remote_ip 192.0.2.255/32`; allowlist import
  `import /etc/caddy/sites.d/keycloak-acc/admin-allow*` (the glob is required: fail closed).
- Workflows: actions pinned by SHA with a version comment, `persist-credentials: false`,
  `permissions: contents: read` at the top (zizmor, `.github/workflows/zizmor.yml`).

## Review Focus

1. **CPRMV changes underneath an unchanged site file** (a snippet named like one here, a new
   global option, a Caddy upgrade): the daily run fails and opens an issue. Task 3 validates
   against the fetched `acc` Caddyfile and image, never a copy.
2. **An allowlist with an invalid entry** passes `caddy adapt` but must fail `caddy validate`, or
   the runbook's safety step proves nothing. Task 3 asserts that `validate` exits non-zero for
   `remote_ip not-an-ip`.
3. **Bypasses of the gate**: encoded and doubled slashes, `..`, `;` in any segment, a forged
   `X-Forwarded-For`. Task 2's harness keeps #567's full list, in all three allowlist states.
4. **A comparison that cannot read one side** (wrong password, unreachable URL, a 403 from the
   gate) must never report "no differences". Task 4 tests exit code 2 for each.
5. **More users than one admin API page**: the comparison must page through `/users`. Task 4
   tests two pages.

---

### Task 1: The compose project

**Files:**

- Create: `deployment/keycloak-acc/compose.yml`
- Create: `deployment/keycloak-acc/.env.example`
- Test: `deployment/keycloak-acc/test/compose.test.mjs`

**Interfaces:**

- Produces: compose project `keycloak-acc`; services `keycloak-acc` (container name
  `keycloak-acc`) and `keycloak-acc-postgres`; `.env` keys `KEYCLOAK_ADMIN_PASSWORD`,
  `KC_DB_PASSWORD`; volumes `keycloak-acc-db-data`, `keycloak-acc-data`.

- [ ] **Step 1: Get the old VM's facts from the owner**

Ask the owner to run on `RONL-Operaton` and paste the output (no secrets):

```
docker inspect keycloak-acc --format '{{.Config.Image}} {{.Image}}'
docker image inspect "$(docker inspect keycloak-acc --format '{{.Image}}')" --format '{{json .RepoDigests}}'
docker inspect keycloak-acc --format '{{range .Mounts}}{{.Source}} -> {{.Destination}}{{"\n"}}{{end}}'
docker inspect keycloak-acc --format '{{range .Config.Env}}{{println .}}{{end}}' | cut -d= -f1
```

Record in the runbook (Task 5) any env name or mount that `deployment/vm/keycloak/acc/docker-compose.yml`
does not have, and whether it is carried over or dropped.

- [ ] **Step 2: Write the failing test**

`compose.test.mjs` (`node:test`), runs
`docker compose -f deployment/keycloak-acc/compose.yml --env-file <test env> config --format json`
with `KEYCLOAK_ADMIN_PASSWORD=x KC_DB_PASSWORD=y`, and asserts:

- `name === 'keycloak-acc'`;
- both images match `/@sha256:[0-9a-f]{64}$/`; Keycloak's starts with `quay.io/keycloak/keycloak:23.0@`;
- `services['keycloak-acc'].container_name === 'keycloak-acc'`;
- `services['keycloak-acc'].command` deep-equals `['start-dev']` (no `--import-realm`), and no
  volume targets `/opt/keycloak/data/import`;
- Keycloak's networks are exactly `default` and `edge`; PostgreSQL's exactly `default`;
  `networks.edge.external === true` and `networks.edge.name === 'edge'`;
- Keycloak publishes exactly `127.0.0.1:8081 -> 8080`; PostgreSQL publishes nothing;
- `KC_DB_PASSWORD` in Keycloak's environment and `POSTGRES_PASSWORD` in PostgreSQL's are both `y`;
- `KC_HOSTNAME === 'acc.keycloak.open-regels.nl'`, `KC_PROXY === 'edge'`;
- the themes mount is `/opt/keycloak-acc/themes -> /opt/keycloak/themes`, read-only;
- both services log with `json-file`, `max-size: 10m`, `max-file: "3"`;
- `docker compose config` fails when `KC_DB_PASSWORD` is unset (`${KC_DB_PASSWORD:?...}`).

- [ ] **Step 3: Run it to see it fail**

Run: `node --test deployment/keycloak-acc/test/compose.test.mjs`
Expected: FAIL, `compose.yml` not found.

- [ ] **Step 4: Write `compose.yml` and `.env.example`**

From `deployment/vm/keycloak/acc/docker-compose.yml`, with the spec's "Compose project" changes;
the Keycloak environment otherwise unchanged. `.env.example` lists the two keys with
`REPLACE_WITH_…` values and the line `openssl rand -base64 32`.

- [ ] **Step 5: Run the test**

Run: `node --test deployment/keycloak-acc/test/compose.test.mjs`
Expected: PASS.

- [ ] **Step 6: Stage, report, ask the owner to commit**

Message: `feat(keycloak-acc): the compose project for ACC Keycloak on vm-cprmv-acc (#578)`

### Task 2: The site file and its harness

**Files:**

- Create: `deployment/keycloak-acc/keycloak-acc.caddy`
- Create: `deployment/keycloak-acc/test/docker-compose.yml`
- Create: `deployment/keycloak-acc/test/check-site.sh`
- Create: `deployment/keycloak-acc/test/fixtures/` (sites.d trees and a test `security.txt`)

**Interfaces:**

- Consumes: container name `keycloak-acc` (Task 1).
- Produces: `check-site.sh` (exit 0 all pass, 1 any fail), run against the harness; the harness
  reads the Caddy image from `CADDY_IMAGE` (required), so Task 3 passes CPRMV's.

- [ ] **Step 1: Build the harness**

Adapt #567's `deployment/vm/caddy/test/` (`git show origin/feat/551-keycloak-admin-gate:deployment/vm/caddy/test/<file>`):
project `kcacc`; a Keycloak 23 service named `keycloak-acc` (the Task 1 image, `start-dev
--import-realm` with `config/keycloak/ronl-realm.json`, admin `admin`/`admin`); three Caddys,
ports `127.0.0.1:8561`, `8562`, `8563`. Each mounts a test `Caddyfile` that imports
`/etc/caddy/sites.d/*.caddy`, and its own sites.d tree from `fixtures/`:

| Caddy            | `keycloak-acc/admin-allow`               |
| ---------------- | ---------------------------------------- |
| `inside` (8561)  | `remote_ip 192.0.2.10/32 private_ranges` |
| `outside` (8562) | `remote_ip 192.0.2.10/32`                |
| `missing` (8563) | (no file)                                |

The site file is mounted read-only into each tree as `keycloak-acc.caddy` after rewriting its
address line to `http://acc.keycloak.open-regels.nl:8080` (no certificate in a harness): the
harness `up` command does this with `sed` into a temp copy; the committed file is never edited.
Each tree also has `keycloak-acc/static/.well-known/security.txt` (a fixture, `Contact:
mailto:test@example.invalid`) and `keycloak-acc/static/gpg.asc`.

- [ ] **Step 2: Write `check-site.sh` (the failing test)**

From #567's `check-keycloak-admin-gate.sh`, requests sent with
`--resolve acc.keycloak.open-regels.nl:<port>:127.0.0.1`, checking:

- `inside`: admin console, master realm, admin token and admin API 200;
- `outside` and `missing`: #567's full 403 list, its full 400 list, forged `X-Forwarded-For` 403;
- all three: ronl discovery, certs, `3p-cookies/step1.html`, login form 200, `;` in a query 200;
- all three: `/.well-known/security.txt` 200 with the fixture body; `/gpg.asc` 200;
- headers: `X-Frame-Options: SAMEORIGIN` on the ronl discovery document; **no**
  `X-Frame-Options` on `3p-cookies/step1.html`; `Strict-Transport-Security` present;
- #567's control: Keycloak itself accepts `/realms/master;x/…`.

Run: `CADDY_IMAGE=<CPRMV acc image> docker compose -p kcacc -f deployment/keycloak-acc/test/docker-compose.yml up -d` then `sh deployment/keycloak-acc/test/check-site.sh`
Expected: FAIL (no site file yet). Tear down: `… down -v`.

- [ ] **Step 3: Write `keycloak-acc.caddy`**

As the spec's "Site file" section: static handles first, the gate exactly as the spec shows it,
headers inline (from `keycloak_security_headers` in `deployment/vm/caddy/Caddyfile`), then
`reverse_proxy keycloak-acc:8080 { flush_interval -1 }` and `encode gzip`. No snippets.

- [ ] **Step 4: Run the harness**

Same commands as Step 2. Expected: `All checks passed`. Tear down with `down -v`.

- [ ] **Step 5: Stage, report, ask the owner to commit**

Message: `feat(keycloak-acc): the Caddy site file with the admin gate, and its harness (#551, #578)`

### Task 3: The CI check against CPRMV's Caddy

**Files:**

- Create: `.github/workflows/keycloak-acc-site.yml`

**Interfaces:**

- Consumes: `check-site.sh` and the harness (Task 2), `compose.test.mjs` (Task 1).

- [ ] **Step 1: Write the workflow**

Triggers: `pull_request` and `push` on paths `deployment/keycloak-acc/**` and the workflow file;
`schedule` daily, off the hour (e.g. `'41 5 * * *'`); `workflow_dispatch`. One job, `ubuntu-24.04`:

1. Check out this repository; check out `open-regels/cprmv` at `acc` into `cprmv/`
   (`actions/checkout` with `repository`, `ref`, `path`, `persist-credentials: false`), and
   record its commit in the step summary.
2. `CADDY_IMAGE` = the `image:` line of the `caddy` service in `cprmv/deployment/vm/acc/compose.yml`;
   fail if it is not `caddy:…@sha256:…`.
3. Validate with that image, mounting `cprmv/deployment/vm/acc/Caddyfile` as
   `/etc/caddy/Caddyfile` and a sites.d with `keycloak-acc.caddy`:
   (a) no allowlist: `caddy validate` exits 0;
   (b) allowlist `remote_ip 198.51.100.7`: exits 0;
   (c) allowlist `remote_ip not-an-ip`: **exits non-zero** (Review Focus 2).
4. `node --test deployment/keycloak-acc/test/compose.test.mjs`.
5. Harness up, `check-site.sh`, logs on failure, `down -v` always.
6. On a scheduled run only: open, update or close one tracking issue, as `security-txt.yml`
   does (its steps and `issues: write` on this job only).

- [ ] **Step 2: Check it locally as far as possible**

Run: `docker run --rm -v "$PWD/.github/workflows:/w:ro" ghcr.io/zizmorcore/zizmor:latest /w/keycloak-acc-site.yml`
if the owner's machine has no `zizmor`; otherwise `zizmor .github/workflows/keycloak-acc-site.yml`.
Expected: no findings. Then steps 2-5 of the workflow by hand with a local clone of CPRMV.
Expected: (a) and (b) exit 0, (c) non-zero, the test and the harness pass.

- [ ] **Step 3: Stage, report, ask the owner to commit**

Message: `ci(keycloak-acc): check the site file against CPRMV's acc Caddy, daily and on change (#578)`

### Task 4: The realm comparison script

**Files:**

- Create: `scripts/keycloak-compare-realms.sh`
- Test: `scripts/keycloak-compare-realms.test.mjs`
- Modify: `.github/workflows/zizmor.yml` (one step, next to the other Keycloak script tests)

**Interfaces:**

- Produces: `bash scripts/keycloak-compare-realms.sh`. Env: `OLD_URL`, `NEW_URL` (base URLs,
  no trailing slash), `OLD_ADMIN_PASSWORD`, `NEW_ADMIN_PASSWORD` (prompted when unset, read
  silently), `ADMIN_USER` (default `admin`), `REALM` (default `ronl`). Exit 0: no difference;
  1: differences, printed as a unified diff per section; 2: a side could not be read (any
  non-2xx, or curl failure), naming the side and the URL.

- [ ] **Step 1: Write the failing tests**

Self-contained like `keycloak-add-entra-idp.test.mjs`: each case puts a stub `curl` first on
`PATH` that answers from fixture JSON by URL, then runs the script. Cases:

- `identical`: both sides the same fixtures, users over two pages of `max=100` → exit 0,
  stdout contains `no differences`;
- `key differs`: one public key changed on `NEW` → exit 1, output names section `keys`;
- `user role differs`: one realm role mapping missing on `NEW` → exit 1, section `users`;
- `client differs`: a redirect URI changed → exit 1, section `realm`;
- `second page missing`: `NEW` has the first page only → exit 1, section `users`;
- `wrong password`: the token request on `NEW` answers 401 → exit 2, message names `NEW`;
- `gate`: `OLD`'s admin API answers 403 → exit 2, message names `OLD`;
- `unreachable`: curl exits 7 for `NEW` → exit 2.

Run: `node scripts/keycloak-compare-realms.test.mjs` — Expected: FAIL, script missing.

- [ ] **Step 2: Write the script**

Token from `<URL>/realms/master/protocol/openid-connect/token` (`admin-cli`, password grant;
password on stdin to curl, never in argv). Per side, write normalised JSON per section, then
`diff -u`:

- `keys`: `/admin/realms/$REALM/keys` → `.keys | map({kid, algorithm, type, publicKey, certificate}) | sort_by(.kid)`;
- `realm`: `POST /admin/realms/$REALM/partial-export?exportClients=true&exportGroupsAndRoles=true`,
  plus `/identity-provider/instances` and each provider's `/mappers`; `jq -S`, arrays of objects
  sorted by `name`, `clientId` or `alias`;
- `users`: `/users?first=N&max=100` until a short page; per user `username`, `enabled`,
  `/role-mappings/realm` names sorted, `/federated-identity` provider and user name; sorted by
  `username`.

- [ ] **Step 3: Run the tests**

Run: `node scripts/keycloak-compare-realms.test.mjs` — Expected: all cases PASS.

- [ ] **Step 4: Add the CI step**

In `.github/workflows/zizmor.yml`, after "Test the Entra provider stays hidden on the login form":
`name: Test the realm comparison`, `if: always()`, `run: node scripts/keycloak-compare-realms.test.mjs`,
with a comment saying it must never report "no differences" for a side it could not read.

- [ ] **Step 5: Stage, report, ask the owner to commit**

Message: `feat(scripts): compare realm ronl on two Keycloak instances (#578)`

### Task 5: The runbook

**Files:**

- Create: `deployment/keycloak-acc/README.md`
- Modify: `deployment/vm/README.md` (one line under the Keycloak entry: ACC moves, see
  `deployment/keycloak-acc/README.md`)

- [ ] **Step 1: Write the runbook**

The spec's runbook, as commands the owner pastes, in this order: Preparation (1-3), Cut-over
(4-9), Checks after the switch, Rollback, Cleanup. Fixed points:

- every command says on which machine it runs (old VM, new VM, owner's machine);
- new VM over `az ssh vm --resource-group RG-CPRMV-ACC --name vm-cprmv-acc`; files copied with
  `az ssh config` + `scp`; the dump travels old VM → owner's machine → new VM;
- Compose on the new VM: `sudo docker compose -p keycloak-acc -f /opt/keycloak-acc/compose.yml …`;
- validate without loading (Preparation 2):
  `sudo docker exec cprmv-acc-caddy-1 sh -c 'printf "import /etc/caddy/Caddyfile\nimport /etc/caddy/sites.d/keycloak-acc/keycloak-acc.caddy.pending\n" > /tmp/v && caddy validate --config /tmp/v --adapter caddyfile'`;
- load (Cut-over 8): `mv`, then `caddy validate` and `caddy reload` as in CPRMV's README;
- DNS (owner): `az network dns record-set a update` / `remove-record` + `add-record` on zone
  `open-regels.nl`, resource group `RG_PlatformRegelbeheer2025`, subscription C1427; and
  `dig +short acc.keycloak.open-regels.nl @1.1.1.1` / `@8.8.8.8` to wait;
- the comparison: `OLD_URL=https://acc.keycloak.open-regels.nl NEW_URL=http://127.0.0.1:18081 bash scripts/keycloak-compare-realms.sh`
  with a tunnel `ssh -L 18081:127.0.0.1:8081` to the new VM, from an address the old gate
  admits;
- the step-1 facts from Task 1, and what was carried over or dropped;
- the checks after the switch, each with its command or the page to open;
- the cleanup list from the spec, marked "separate pull request, after the agreed period".

- [ ] **Step 2: Check the commands against the files**

Every path, project name, container name and port in the README matches Tasks 1-3; every
script flag matches Task 4. Run: `npx prettier --check deployment/keycloak-acc/README.md deployment/vm/README.md`
Expected: clean.

- [ ] **Step 3: Stage, report, ask the owner to commit**

Message: `docs(keycloak-acc): the runbook for the move to vm-cprmv-acc (#434, #578)`

### After the tasks

Push the branch and open one pull request into `acc` (closes #434's runbook part; refers to
#551, #567, #578). Close #567 as superseded when this merges. The cut-over is the owner's, from
the runbook.
