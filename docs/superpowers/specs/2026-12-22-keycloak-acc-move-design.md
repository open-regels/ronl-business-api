# Move ACC Keycloak to vm-cprmv-acc (#578 Phase 1, #434, #551)

Approved 22 December 2026. Tracking issue: #578. Runbook issue: #434. Admin gate: #551.

## Why

ACC Keycloak (`acc.keycloak.open-regels.nl`, Keycloak 23, realm `ronl`) runs on the old
platform VM `RONL-Operaton` (subscription PDR - C1380), next to PROD Keycloak, Operaton, Skosmos
and a shared Caddy. That VM is being left: PROD switches to another Keycloak instance that is
already running, and removing the VM is a separate task. ACC moves to `vm-cprmv-acc`
(subscription Platform Regelbeheer 2025 - C1427), which runs ACC CPRMV and has the room
(#578: 24 GB disk and 6.8 GiB memory free).

The move is the first of four steps in #578. Phase 2 puts this deployment under a reconciler
(#196), Phase 3 upgrades it to Keycloak 26 (#566), Phase 4 reworks the stored Entra token
(#325). Each needs the move first, and each is a separate change.

## Goals

- ACC Keycloak runs on `vm-cprmv-acc`, behind CPRMV's Caddy, and answers on the same hostname.
- Every caller keeps working without a change: the token issuer and the realm signing keys stay
  the same, so tokens issued before the switch stay valid.
- The admin console, the admin API and the `master` realm answer only allowed addresses (#551),
  from the first day on the new VM.
- `security.txt` is served by the new host from the moment it serves the site.
- What runs on the VM is described by files in this repository, which Phase 2 can apply as they
  are.
- A CI check catches a site file that would break CPRMV's Caddy, also when CPRMV changes.

## Non-goals

- PROD Keycloak. It is out of scope (#578, decided 22 December 2026).
- Removing the old VM, or anything on it other than ACC Keycloak.
- Automating the deployment (Phase 2), upgrading Keycloak (Phase 3), or changing the realm.
- Changes in `open-regels/cprmv`. What CPRMV provides (cprmv#106) is enough.

## Anti-goals

- **No behaviour change for anyone who signs in.** Same Keycloak 23 image, same realm database,
  same hostname, same keys, same theme. A move that works but changes the issuer, the keys, a
  client or a login screen has failed.
- **No change that can break CPRMV ACC.** A Keycloak file that stops CPRMV's Caddy takes CPRMV
  down with it (see Constraints).
- **No address, password or secret in the repository.** It is public.

## Constraints

- **The old VM** accepts SSH from one fixed home address, with the owner's key. The new VM
  accepts SSH from the same address, with Entra ID login (`az ssh vm`) or a key.
- **CPRMV's Caddy** (cprmv#106) imports `/etc/caddy/sites.d/*.caddy`, mounted read-only from the
  host, and is attached to the network `edge`, which the CPRMV compose project creates. It sees
  nothing else of the host. It is recreated on every CPRMV deploy, so every Keycloak site file
  is read again at each CPRMV deploy.
- **A broken site file breaks CPRMV ACC.** Caddy then cannot start, the CPRMV deploy fails, its
  restore fails the same way, and CPRMV ACC is `broken` (CPRMV `deployment/vm/README.md`,
  "Other services on the acc VM"). Every file placed in `sites.d` is validated first.
- **Keycloak sessions are in memory**, not in the database. The switch signs everyone out;
  offline sessions and refresh tokens of offline access survive, because they are in the
  database.
- **DNS**: the A record `acc.keycloak` in the zone `open-regels.nl` (resource group
  `RG_PlatformRegelbeheer2025`, subscription C1427) points at the old VM, with a TTL of 3600.
  No TLSA record exists for it.
- **The certificate can only be obtained after DNS moves.** Caddy asks Let's Encrypt as soon as it
  loads a site; while DNS still points at the old VM every attempt fails, and Caddy waits longer
  after each failure, up to hours. Let's Encrypt also limits failed validations per hostname. So
  the site file is loaded only once DNS points at the new VM (see the runbook). The zone has no
  CAA record, so any CA Caddy uses is allowed.
- **No fallback to HTTP.** The site sends HSTS with `preload`, so browsers will not use HTTP: ACC
  sign-in is down until the new certificate is there.
- **Writes to Azure** (DNS) are run by the owner, not by an assistant.

## Approaches

Three ways were considered (22 December 2026):

- **A. Files in this repository, applied by hand with a runbook and a few scripts. Chosen.**
  The move stays one change; Phase 2 later applies the same files automatically.
- **B. Build the reconciler first and let it do the move.** Rejected: it merges Phase 2 into
  Phase 1, and the move would depend on untested backup and rollback logic on the IAM of ACC.
- **C. Rebuild the realm from `config/keycloak/ronl-realm.json` and the `scripts/keycloak-*.sh`
  scripts.** Rejected: users, passwords, signing keys and secrets cannot be rebuilt, so tokens
  and sign-ins would break. #434 already chose the dump.

Also decided: the admin gate is built once, here, for ACC. PR #567, which gated both hosts on
the old VM, is closed in favour of this work; its rules and test harness are reused. The
hosting provider of the new PROD instance is told about the gate by the owner.

## Design

### Files in this repository

A new directory, `deployment/keycloak-acc/`:

| File                 | Goes to                                         | What                            |
| -------------------- | ----------------------------------------------- | ------------------------------- |
| `compose.yml`        | `/opt/keycloak-acc/compose.yml`                 | Keycloak and its PostgreSQL     |
| `.env.example`       | `/opt/keycloak-acc/.env` (filled in, mode 0600) | admin and database passwords    |
| `keycloak-acc.caddy` | `/etc/caddy/sites.d/keycloak-acc.caddy`         | the site block, with the gate   |
| `test/`              | (CI only)                                       | the gate and validation harness |
| `README.md`          |                                                 | the runbook (#434)              |

On the VM, besides the files above, the runbook places:

- `/opt/keycloak-acc/themes/ronl/`: the theme, from `keycloak-themes/ronl/` at the commit being
  deployed (one source; the tarball in `deployment/vm/keycloak/themes/` goes, see Cleanup);
- `/etc/caddy/sites.d/keycloak-acc/admin-allow`: the allowlist, VM only, never committed;
- `/etc/caddy/sites.d/keycloak-acc/static/.well-known/security.txt` and
  `/etc/caddy/sites.d/keycloak-acc/static/gpg.asc`: copied from
  `deployment/vm/caddy/static/keycloak/acc/.well-known/security.txt` and
  `deployment/vm/caddy/static/gpg.asc`. The repository copies stay where they are, because
  `scripts/check-security-txt.mjs` reads them there and compares them with the live file.

Everything under `/opt/keycloak-acc` and `/etc/caddy/sites.d` is owned by root.

### Compose project `keycloak-acc`

Behaviourally the same as `deployment/vm/keycloak/acc/docker-compose.yml` today, with these
differences:

- **Images pinned by digest.** Keycloak: `quay.io/keycloak/keycloak:23.0@sha256:<digest>`, with
  the digest of the image **running on the old VM**, read there during preparation, so the bytes
  do not change. PostgreSQL: the pinned `postgres:16-alpine` digest already in the old file.
- **Networks.** Keycloak is on the project's default network (with PostgreSQL) and on `edge`,
  declared `external: true`. PostgreSQL is not on `edge`. `npm-network` is gone (old VM only).
- **Container name `keycloak-acc`**, which the site file proxies to on `edge`.
- **`ports: "127.0.0.1:8081:8080"`** on Keycloak, so it can be checked over an SSH tunnel before
  DNS moves, and later by the reconciler (as CPRMV publishes its API on `127.0.0.1:8000`).
- **The database password** comes from `.env` (`KC_DB_PASSWORD`, `POSTGRES_PASSWORD`) instead of
  the literal `keycloak`. The database is created fresh and filled from the dump, so the
  password is free to choose; nothing outside the project uses it.
- **No realm import.** `--import-realm` and the mounted `ronl-realm.json` go: the realm comes
  from the dump, Keycloak skips an import of a realm that exists, and the mounted file would put
  the local import's client secrets on the VM for nothing.
- **Kept as they are**: `start-dev`, `KC_PROXY: edge`, `KC_HOSTNAME`, `KC_HOSTNAME_STRICT`,
  `KC_HTTP_ENABLED`, `KC_HTTP_RELATIVE_PATH`, `KEYCLOAK_ADMIN` and `KEYCLOAK_ADMIN_PASSWORD`,
  the health checks. Changing these is #566.
- **New volumes** `keycloak-acc-db-data` and `keycloak-acc-data` on the VM's OS disk (Docker's
  default), never on `/mnt`, Azure's temporary disk.
- **Log rotation** as in CPRMV's compose (`json-file`, `max-size: 10m`, `max-file: "3"`).

No memory limit: Keycloak 23 caps its heap at 512 MB. Phase 3 adds one.

### Site file `keycloak-acc.caddy`

One site block, `acc.keycloak.open-regels.nl`, self-contained: it defines no snippets and
imports none from CPRMV's Caddyfile, so a later change there cannot collide with it.

- **Static files first**: `/.well-known/*` and `/*.asc` from
  `/etc/caddy/sites.d/keycloak-acc/static`, as the old Caddyfile serves them from
  `/srv/static`.
- **The gate (#551)**, tested on 22 December 2026 with CPRMV's pinned `caddy:2.11.9-alpine`:

  ```
  @kc_admin {
  	path /admin /admin/* /realms/master /realms/master/*
  	not {
  		remote_ip 192.0.2.255/32
  		import /etc/caddy/sites.d/keycloak-acc/admin-allow*
  	}
  }
  respond @kc_admin 403

  @kc_matrix path_regexp kc_matrix ;
  respond @kc_matrix 400
  ```

  The allowlist file holds one line, `remote_ip <address or CIDR> ...`. The fixed
  `192.0.2.255/32` (a documentation address no client has) and the glob make the gate fail
  closed: with the file missing (Caddy only warns that the glob matched nothing) or empty, the
  admin paths answer 403 for everyone. Without the fixed address, an empty file would leave an
  empty `not {}`, which admits everyone; with a plain import, a missing file would stop Caddy.
  A file with an invalid entry passes `caddy adapt` but fails `caddy validate`, so the runbook
  validates before every reload. The `;` rule comes from #567: Keycloak drops `;` path
  parameters, Caddy's path matcher does not, so without it `/admin;x/...` bypasses the gate.

  Measured with that Caddy image running on the owner's workstation (not on the VM), with an
  empty allowlist: `/admin/master/console/` and
  `/realms/master/protocol/openid-connect/token` 403; `/admin;x/realms/ronl/users` and
  `/realms/master;x/...` 400; `/realms/ronl/protocol/openid-connect/auth` 200. With the client
  allowed: the two admin paths 200, the `;` paths still 400.

- **Security headers** as the old `keycloak_security_headers` snippet sets them, written inline,
  including the removal of `X-Frame-Options` on `/realms/*/protocol/openid-connect/3p-cookies/*`
  (linked-data-explorer #163).
- **`reverse_proxy keycloak-acc:8080`** with `flush_interval -1`, and `encode gzip`.

### The test harness and the CI check

`deployment/keycloak-acc/test/` adapts #567's harness (`deployment/vm/caddy/test/` on its
branch): a compose stack with Caddy and a stub upstream named `keycloak-acc`, and a check script
that asserts the response table above, with the allowlist missing, empty and set.

A workflow runs on pull requests and pushes that touch `deployment/keycloak-acc/**` or the
workflow, and **daily**, because CPRMV's `acc` can change underneath an unchanged file here.
It:

1. fetches `deployment/vm/acc/Caddyfile` and `deployment/vm/acc/compose.yml` from the head of
   `open-regels/cprmv`'s `acc` branch, and takes the Caddy image reference from that
   `compose.yml`;
2. with that image, runs `caddy validate` on CPRMV's Caddyfile with `keycloak-acc.caddy` in
   `sites.d`: once without an allowlist, once with a test allowlist;
3. runs the harness with the same image.

It follows the repository's workflow rules (pinned actions, `persist-credentials: false`, as
zizmor checks).

### Comparing the two instances

A script, `scripts/keycloak-compare-realms.sh`, compares realm `ronl` on two Keycloak base URLs
through the admin API, with the admin credentials of each. It is read-only. It compares:

- the realm's public signing keys (`/admin/realms/ronl/keys`): `kid`, algorithm and public key;
- the realm settings, roles, groups and clients (`partial-export` with clients, groups and
  roles; secrets come back masked, which is what both sides show);
- the identity providers and their mappers;
- the users: count, and per user the username, `enabled`, realm roles and identity-provider
  links.

It exits non-zero on any difference and prints them. The new instance is reached before DNS
moves through an SSH tunnel to `127.0.0.1:8081`.

### The runbook (`deployment/keycloak-acc/README.md`, #434)

ACC does not have to stay available during the move (owner, 22 December 2026): the switch can
happen at any time, without an announcement or a downtime window. That removes the need for a
rehearsal and for lowering the TTL ahead of time. What still matters is the order: the database
is copied and checked before DNS moves, and Caddy loads the site only after DNS moves (see
Constraints).

**Preparation**

1. On the old VM, record what runs: the Keycloak image digest
   (`docker image inspect keycloak-acc`), its `.env` (admin password), the theme directory, and
   whether anything there differs from `deployment/vm/keycloak/acc/docker-compose.yml`. Any
   difference is either carried into `compose.yml` or recorded as dropped.
2. On the new VM: create `/opt/keycloak-acc` with `compose.yml`, `.env` and the theme. Check that
   `/etc/caddy/sites.d` holds nothing (cprmv#106 created it empty). Place the allowlist and the
   static files, and the site file **under a name outside the glob**,
   `/etc/caddy/sites.d/keycloak-acc/keycloak-acc.caddy.pending`, so Caddy does not load it yet.
   Validate CPRMV's Caddyfile together with it, in CPRMV's Caddy container, without loading it:
   a throwaway config that imports `/etc/caddy/Caddyfile` and the pending file, passed to
   `caddy validate` (the builder settles the exact command). Do not reload Caddy.
3. Start PostgreSQL only.

**Cut-over** (at any time; ACC sign-in is down until step 9, and everyone signs in again)

4. Stop `keycloak-acc` on the old VM; leave its PostgreSQL running.
5. Dump the database on the old VM (`pg_dump -Fc`), copy it to the new VM through the owner's
   machine, restore it into a fresh database, and start Keycloak.
6. Run the comparison. It must show no difference. If it does, find out why with the old
   instance stopped and its database untouched; restart it (rollback) only if the cause cannot
   be fixed.
7. Point the A record `acc.keycloak` at `vm-cprmv-acc` (owner, `az`), and wait until public
   resolvers (for instance `1.1.1.1` and `8.8.8.8`) return the new address. The TTL is 3600, so
   this can take up to an hour; that is accepted.
8. Load the site: move the pending file to `/etc/caddy/sites.d/keycloak-acc.caddy`, run
   `caddy validate`, then `caddy reload`. Caddy asks for the certificate at once, and DNS now
   points here.
9. Wait for the certificate: `https://acc.keycloak.open-regels.nl/realms/ronl` answers 200 with
   a valid certificate. If it does not come within a few minutes, read Caddy's log; roll back
   only if the cause cannot be fixed.

**Checks after the switch**

- The OIDC discovery document's `issuer` is unchanged, and the JWKS has the same `kid`s as the
  old instance had.
- Sign-in on RBA ACC (password, and Flevoland through `kc_idp_hint=entra-flevoland`), LDE ACC
  and ttl-editor ACC; silent sign-in and logout.
- A client-credentials token for the M2M clients (`operaton-mcp-client`, `edocs-mcp-client`,
  `copilot-studio-edocs`).
- The login form shows no provider (#497).
- The ACC e2e suite, including the accessibility scans.
- The `security.txt` workflow passes against the live host.
- The gate: the admin console answers from an allowed address and 403 from another one.

**Rollback**, at any point before the cleanup: point DNS back at the old VM and start
`keycloak-acc` there; its Caddy still has the site and its certificate. On the new VM, move the
site file back out of the glob and reload Caddy, then stop Keycloak. The old database is the one
stopped at step 4; anything changed on the new instance after the switch is lost.

**Cleanup**, after an agreed period without problems:

- On the old VM: stop and remove the ACC Keycloak containers. Their volumes stay until the VM
  removal task.
- In this repository: remove the `acc.keycloak.open-regels.nl` block from
  `deployment/vm/caddy/Caddyfile`, `deployment/vm/keycloak/acc/`, the theme tarball
  `deployment/vm/keycloak/themes/ronl-theme.tar.gz`, and `scripts/deploy-theme-to-acc.sh`
  (it targets the old VM, which no longer runs ACC). Update `deployment/vm/README.md`.
- Close #567 as superseded, and #551, whose PROD part goes with PROD.

## Decided

By the owner:

- Approach A (22 December 2026).
- The gate is built once, for ACC; #567 is closed; PROD and the old VM are out of scope.
- PROD switches to another Keycloak instance (#578).
- Sharing CPRMV's Caddy through `sites.d` and `edge` (#578, option C; cprmv#106).
- ACC need not stay available: DNS can be switched at any time, without a rehearsal, an
  announcement or a lowered TTL (22 December 2026).

Calls made in this design, open to correction:

- The directory `deployment/keycloak-acc/` and the VM paths `/opt/keycloak-acc` and
  `/etc/caddy/sites.d/keycloak-acc/`.
- The allowlist as a VM-only file in `sites.d`, imported by the committed site file, in the
  fail-closed form above.
- `127.0.0.1:8081` published for checks.
- A new database password from `.env`; no realm import.
- `security.txt` stays in its current repository location; copies go to the VM.
- The site file is validated during preparation but loaded only after DNS moves.

## Left to the builder

- The exact harness layout and how the workflow fetches the CPRMV files.
- The output format of the comparison script, and how it normalises the export for diffing.
- Whether dump, copy and restore are a script or exact runbook commands.
- The name of the workflow and of its job.
