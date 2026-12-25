# A separate Operaton engine for ACC (#547)

Approved 24 December 2026.

## Intent

ACC and PROD share one Operaton engine, `operaton.open-regels.nl`. A deployment from acceptance
lands in the engine production evaluates against. This gives ACC its own engine,
`acc.operaton.open-regels.nl`, on `vm-cprmv-acc`, next to ACC CPRMV and ACC Keycloak. It follows the
pattern ACC Keycloak set (#578, `deployment/keycloak-acc/`), but is deployed by a reconciler from
the first day.

## Goals

- The ACC backends of RBA and LDE deploy to and evaluate on `acc.operaton.open-regels.nl`.
- PROD's engine sees no new ACC deployments.
- A merge into `acc` that changes the engine's compose file runs on the VM within minutes, after a
  database dump, without anyone logging in.
- What runs is readable from outside, in a public status file.
- PostgreSQL instead of H2, because the shared engine on H2 is slow (#423).

## Non-goals

- Moving cases, open tasks, history or deployments from the shared engine.
- Changing or upgrading the shared engine (#423). Running 2.1.5 here is a first test of it.
- Cleaning ACC leftovers off the shared engine (#349).
- One shared reconciler for CPRMV, Keycloak and Operaton (#585).
- Signing in to Cockpit through Keycloak. Off-VM backups.

## Anti-goals: a failure even if it works

- An engine reachable from the internet with a default or guessable login, even briefly.
- Restarting or changing Keycloak or CPRMV. Reloading CPRMV's Caddy is a manual, validated step.
- Restarting the engine on merges that do not change it.
- Starting an older engine on a database a newer one has changed.
- A password in the repository, the status file, a command's output or a chat.

## Decided by the owner

- The engine runs on `vm-cprmv-acc` (subscription Platform Regelbeheer 2025 - C1427).
- PostgreSQL, not H2.
- A fresh start that begins with the E2E fixtures, with all twelve RIP phases among them.
- Its own reconciler from day one (approach A).
- The owner has no SSH access for now: port 22 admits one address. VM steps run through
  `az vm run-command`, each approved first.
- A 2 GB swap file on the VM. Done, 24 December 2026.

## Approaches

- **A. Its own reconciler from day one (chosen).** A copy of Keycloak's without the theme part. Later
  changes are merges, which matters most without SSH, and an empty engine is the safest place for a
  first deploy to fail. _Cost:_ more work before go-live, and a third script that can drift (#585).
- **B. One shared reconciler.** No extra copy, but it changes what runs Keycloak just before the
  Keycloak 26 upgrade (#566).
- **C. By hand first, a reconciler later.** Live soonest, but until then every change is a root script
  through `run-command`.

**The database** (advice asked; proposed here): a PostgreSQL container of its own, not
`keycloak-acc-postgres`. That one belongs to Keycloak's compose project and reconciler: a change to it
would restart Operaton's database too, its dumps cover only the `keycloak` database, and Keycloak's
login on it is a superuser. Sharing would save about 60 MB.

## Facts this rests on

Checked 24 December 2026.

- In throwaway local containers, `operaton/operaton:2.1.5` started on `postgres:16-alpine` (the digests
  this repository already pins) in about 14 seconds. It used 490 MB idle under a 2 GB limit,
  PostgreSQL 60 MB.
- With `OPERATON_BPM_ADMINUSER_PASSWORD` set at the first start, `demo:demo` gets 401 and the chosen
  password works. Without credentials, `/engine-rest/version` gives 401.
- Operaton documents support for PostgreSQL 14, 15 and 16. The image contains the driver.
- The VM has at least 6.2 GiB of memory available and 21 GB of disk free. Loopback ports 8000 (CPRMV)
  and 8081 (Keycloak) are taken.
- LDE's ACC backend keeps the engine in step with `e2e-fixtures/` when `E2E_FIXTURES_SYNC` equals
  `OPERATON_BASE_URL`, and reports it on `/v1/health`. When they differ it reports `failed`.
- `acc.operaton` has no DNS record yet.

## Design

### What runs

`deployment/operaton-acc/compose.yml`, project `operaton-acc`:

| Service                 | Image                                                         | Notes                                                                                                                                                    |
| ----------------------- | ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `operaton-acc`          | `operaton/operaton:2.1.5`, the digest in `docker-compose.yml` | networks `default` and the external `edge`; `127.0.0.1:8082:8080`; `mem_limit` and `memswap_limit` both 2 GB, so it cannot use swap; `cpus` 1.5 of the 2 |
| `operaton-acc-postgres` | `postgres:16-alpine`, the digest Keycloak's compose file pins | network `default` only, no port; volume `operaton-acc-db-data` on the OS disk, never `/mnt`; `mem_limit` and `memswap_limit` both 512 MB                 |

The engine settings are those of the shared engine: login required, authorization on, its own CORS
off, the tenant check left on. The invoice example is off, because with authorization it fails on an
empty database. Health checks, log rotation and restart policy are as in Keycloak's compose file.

`/opt/operaton-acc/.env` (mode 0600, VM only) holds two values: the database password and the admin
password. The admin password must be set before the first start: the engine creates `demo` with it
then, and changing the value later does not change the account.

### The site

`deployment/operaton-acc/operaton-acc.caddy`, placed by hand in `/etc/caddy/sites.d/` and loaded by
CPRMV's Caddy. It is self-contained and carries the rules of
`deployment/vm/caddy/operaton-engine-rest.caddy`. The matchers stay identical; the upstream becomes
`operaton-acc:8080` and the login comes from a file (below):

- reading definitions and deployments, and evaluating a decision, without credentials: forwarded as
  `publicReader`;
- everything else under `/engine-rest`: the caller's own login;
- paths under `/engine-rest` with a `;`, an empty segment or a dot segment: refused with 400;
- the web apps, with the security headers the shared engine's site sends;
- `/.well-known/security.txt`, `/gpg.asc` and `/deploy-status.json`, as on Keycloak's site.

CPRMV's Caddy has no environment variable for `publicReader`'s login, and adding one would mean
changing CPRMV. The header therefore comes from a VM-only file,
`/etc/caddy/sites.d/operaton-acc/public-reader*`, imported inside the two public `reverse_proxy`
blocks. With the file missing, the public paths answer 401: it fails closed. _(Call made here.)_

### The reconciler

`deployment/operaton-acc/reconciler/`, a copy of Keycloak's with its own user (`operaton-acc`), lock,
directories (`/opt/operaton-acc`), units and status file. What differs:

- **A release is the content of `compose.yml` alone.** No theme, so no theme-only path.
- **Verification**: both services healthy, and `GET http://127.0.0.1:8082/engine-rest/version` without
  credentials answers **401**. That shows the engine is up and its login is on; a 200 fails the
  deploy.
- **The dump** is of the `operaton` database, and is skipped until a release has run successfully once.
  Before that there is nothing worth keeping, and requiring a dump would block every fix after a first
  start that failed halfway. The reconciler never deletes the volume. Keycloak's took over a running
  instance and never had this case. _(Call made here.)_
- **Restore rule** as Keycloak's: the previous release comes back only with an identical Operaton image
  and the same PostgreSQL major. Otherwise the hold file is written and a person decides.

- **No downgrade**: a release with a lower Operaton version or PostgreSQL major than what last ran is
  refused, also after a successful upgrade. Going back is a restore of the dump by hand, then `adopt`.
- **An engine without a login is stopped**: a run that ends without a verified engine asks it once, also
  under the hold file, and stops the container on a 200. ACC is then down until a person looks, instead
  of open.
- **A hung engine is recreated** once when bringing it up again does not make it healthy.

The last three were decided while building, after the review of the reconciler (24 December 2026).
Failed list, hold file, retry, adopt and the redacted status stay the same.

**Engine upgrades.** Whether Operaton upgrades its own schema between minor versions is not
established. Until it is, a minor or major engine update is done deliberately, with the hold file,
and Renovate does not propose it for this file. Digest and patch updates come as usual.
_(Call made here.)_

### Accounts

Created with the existing `deployment/vm/operaton/provision-accounts.sh`, run on the VM against
`127.0.0.1:8082`:

| Account                          | Group            | Used by                                      |
| -------------------------------- | ---------------- | -------------------------------------------- |
| `demo`                           | `operaton-admin` | operators: Cockpit, scripts, e2e against ACC |
| `rbaBackendAcc`, `ldeBackendAcc` | `operaton-admin` | the two ACC backends                         |
| `publicReader`                   | none             | Caddy, for the public paths                  |

All passwords are new; none is reused from the shared engine. Colleagues' personal accounts are not
created here; an admin adds them in the Admin app when needed. _(Call made here.)_

**No login lock** _(decided by the owner on 24 December 2026, #425)_. By default the engine refuses
an account for a growing time after each wrong password, and locks it after ten until an
administrator unlocks it. The account names are in this public repository, so anyone could keep out
the backends, `demo` or `publicReader`. This engine therefore runs with the lock off
(`loginMaxAttempts=2147483647`, `loginDelayBase=0`, under `generic-properties.properties` in
`compose.yml`). The cost: nothing slows down password guessing, so long generated passwords are the
only protection. A colleague's account needs a long generated password too.

**Handling the passwords.** The owner runs one script on their own machine. It generates the
passwords, passes them to the VM as protected parameters of a managed run command
(`az vm run-command create --protected-parameters`), and sets the backends' App Service settings at
the cut-over. It prints no password and stores them only where the owner chooses. The script on the
VM prints no password either. The managed run command is deleted afterwards.

### What is deployed on it

1. **The E2E fixtures**, by LDE's sync.
2. **The nine RIP phases the bundle lacks** (R2.3, R3.1, R3.2, R4.1, R5.1 to R5.4, R6.1), added to
   `e2e-fixtures/` in linked-data-explorer: a copy of each `rip-phase-*` folder, an entry in
   `manifest.json` and one in `mirrored-bundles.json`. Checked: no file name or form id occurs twice, and
   none of the nine uses a decision, a sub-process or an external task.
   **This merges after LDE's switch (step 6).** The shared engine already has the RIP processes; merged
   earlier, the sync may add its own copy of each there as a newer version.
3. **By hand, once, after the switch** _(proposed here)_: what RBA and LDE use on ACC outside the bundle.
   - `HrOnboardingProcess` with `EmployeeRoleAssignment`, both without a tenant. Its decision reference
     names no tenant, so it does not fit the bundle, which deploys processes under a tenant.
   - `ManagementCapacityClaimProcess` with `CapacityClaimRouting`, and `GedelegeerdBesluitProcess` with
     `GedelegeerdBesluitRoute`.
   - The published decisions `zorgtoeslag_resultaat`, `UWV_LeeftijdsInformatie`,
     `ZorgtoeslagVoorwaardenCheck`, `bereken_isolatie_opties`, `berekenrechtenhoogtezorg` and
     `pw-normbedragen`. Their sources are in ttl-editor's `examples/organizations/`.

### Going live

Nothing before step 6 affects ACC as it runs today.

1. Merge the pull request: compose file, site, reconciler, tests, runbook.
2. On the VM: create `/opt/operaton-acc/.env`, install the reconciler with the hold file in place, read
   the status, then remove the hold file. The engine starts, reachable on the VM only.
3. Create the accounts and the `public-reader` file.
4. Add the A record `acc.operaton` pointing at the VM. Then place the site file, validate, and reload
   CPRMV's Caddy, which requests the certificate.
5. Check from outside: 401 without a login on `/engine-rest/version` and `/engine-rest/task/count`, 200
   on `/engine-rest/deployment/count`, 401 for `demo:demo`, and a valid status file.
6. Switch LDE's ACC backend: `OPERATON_BASE_URL`, `E2E_FIXTURES_SYNC`, `OPERATON_USERNAME` and
   `OPERATON_PASSWORD` together, then restart. The sync deploys the fixtures but reports `failed` until
   the zorgtoeslag decision is there. Deploy that one
   (`examples/organizations/toeslagen/resultaat_zorgtoeslag_operaton_compat.dmn` in ttl-editor), then
   wait for the next check, at most 15 minutes, to say `in-sync`. Until it does, LDE's ACC deploy
   workflow fails its "E2E fixtures in step" check, so no LDE merge is planned at that moment. The
   ttl-editor change merges at the same time: it deploys through LDE's backend but evaluates on
   `VITE_OPERATON_URL`, and the two must name one engine.
   Then merge the RIP fixtures and deploy the rest by hand ("What is deployed on it").
7. Switch RBA's ACC backend the same way, then restart. LDE goes first so the processes exist when
   RBA starts using them.
8. Run the ACC e2e suite against the new engine. This needs the e2e change under "In the apps".

**Going back**, at any point after step 6: restore the old settings of both backends and restart them.
The old values are recorded before the change; the shared engine keeps its accounts and data until the
owner says otherwise. The shared engine already has the RIP processes. Once the nine fixtures are
merged, the sync may add its own copy of each there as a newer version. `back lde --rip-merged` keeps
the sync off; plain `back lde` restores what was recorded.

### What changes for users of ACC

- Running ACC cases, open tasks and history are no longer visible in ACC.
- Every RIP phase in the bundle is kept equal to `e2e-fixtures/`: a version someone deploys from the
  Modeler under the same key is replaced at the next check, within 15 minutes. That is already so for
  R2.1, R2.2 and R2.4, and now holds for all twelve. A lasting change goes through linked-data-explorer.
- Rules published from ACC after the switch name the ACC engine in `cprmv:implementedBy`, because
  ttl-editor publishes `VITE_OPERATON_URL` there.
- PROD's worker may pick up tasks of ACC cases left on the shared engine, as it can today.

### In the apps

- **RBA**: the "Operaton Cockpit" link on the Gereedschap screen names the shared engine for everyone.
  It must name the tier's own engine, from a new setting in the runtime configuration rather than a
  second hard-coded host. The e2e comments and documentation that say both tiers share one engine are corrected.
- **RBA e2e**: on a shared tier the suite requires the plain sub-process keys
  (`TreeFellingPermitSubProcess`), but the fixtures deploy the `…E2E` ones, so it would stop at once on
  the new engine. It uses the fixture keys on every target, as LDE's fixture-sync design already
  planned. Merged before step 8. `docs/promote-ACC-to-PROD.md` (§4.4 and its table) is corrected too.
- **ttl-editor**: `VITE_OPERATON_URL` in `.env.acceptance`. A pull request in that repository.
- **LDE**: the settings, and the nine RIP phases as fixtures, in a pull request of its own. linked-data-explorer#263 is then unblocked; the automatic sync already does
  most of what it asks, so it is reviewed rather than built.
  The "View in Operaton Cockpit" link in the ChainBuilder's `ChainComposer.tsx` names the shared engine
  for everyone. It must name the tier's own engine, in an LDE pull request around the switch.

### Checks

- bats tests for the reconciler and the install script, copied and adapted; new cases for the first
  deploy without a database and for an engine that answers 200 without a login.
- A harness that runs the site file with CPRMV's Caddy and a real engine on PostgreSQL. It covers the
  public paths, the paths that need a login, and the missing `public-reader` file.
- The same harness sends each kind of account twelve wrong passwords in a row, on `/engine-rest`
  and on the web apps' login form; the right one must work at once.
- The site file validated against CPRMV's `acc` Caddyfile **together with** Keycloak's site file, daily.
- A daily status check that opens an issue, as for Keycloak.
- `acc.operaton` added to the `security.txt` workflow once it is live.
- `SECURITY-PIPELINE.md` updated for the new workflows and pins.

## Constraints

- The VM is shared. The memory and CPU limits are not optional.
- The repository is public: no addresses, passwords or personal names.
- No ACC hostname in changelog text.
- `acc` changes only by pull request; the owner merges.
- App Service settings are changed by the owner, not by the assistant.

## Left to the builder

- How much of the test harness is shared with `deployment/vm/operaton/test/`.
- Names and times of the daily checks, and the grace period.
- Whether one or two pull requests in this repository; the reconciler and the engine go together.
- Checking whether RBA's ACC database stores case numbers from the shared engine, and what a screen
  shows for one that no longer exists.
