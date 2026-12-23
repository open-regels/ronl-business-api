# ACC Keycloak under a reconciler (#578 Phase 2, #196 stage 1)

Approved 22 December 2026. The builder check's three questions are settled below as calls made in this design.

## Intent

ACC Keycloak runs on `vm-cprmv-acc` since 22 December 2026 (#582). Today `deployment/keycloak-acc/`
describes what runs there, and a person applies it by hand: copies files over SSH, runs
`docker compose`, copies the theme. Nothing in the repository puts it there, so the compose file is
a description that can differ from what runs without anything saying so.

This design brings ACC Keycloak under **action control** (#196 stage 1): the VM pulls this
repository's `acc` branch and applies the Keycloak deployment itself. It reports what runs in a
status file anyone can read. That makes the running image digests readable (#196 stage 2), and it
gives #566 (Keycloak 26) a deploy path with a database dump before every change.

The model is CPRMV's reconciler (`deployment/vm/reconciler/reconcile.sh` in `open-regels/cprmv`),
which already runs on this VM: a systemd timer, a pull from GitHub, nothing connecting in, a status
file, two releases kept.

## Goals

- A change to the Keycloak deployment, merged into `acc`, runs on the VM within minutes, without
  anyone logging in.
- What runs is readable from outside: the release, the commit it came from, the image digests, the
  state, the last attempt and its error.
- A failed deploy does not leave ACC sign-in down when a safe way back exists.
- A database dump is taken before every change that restarts Keycloak.

## Non-goals

- The Caddy site file and the admin allowlist. They stay manual steps, validated first (decided:
  scope (b), below).
- PROD (out of scope, #578), and Operaton (follows after Keycloak, owner).
- Off-VM backups. The dumps stay on the VM.
- A shared reconciler for CPRMV and Keycloak. Drift between the two is #585.

## Anti-goals: a failure even if it works

- **Restarting Keycloak on unrelated merges.** RBA's `acc` moves several times a day. Sessions live
  in memory, so every restart signs everyone out of ACC. A merge that does not change the Keycloak
  deployment must change nothing on the VM.
- **Restoring an older release onto a migrated database.** Keycloak migrates its schema on start
  after a version change; starting the older version against it afterwards does harm.
- **Touching CPRMV.** The reconciler never reloads or restarts CPRMV's Caddy or containers.
- **Secrets in the repository or in the status file.**

## Decided by the owner

- **Scope (b)**: the reconciler owns Keycloak, PostgreSQL and the theme (`keycloak-themes/ronl`).
  The site file in `/etc/caddy/sites.d` stays manual, because loading it reloads CPRMV's Caddy, and a
  bad reload there also takes down CPRMV ACC.
- **Approach A**: a Keycloak reconciler of its own in this repository, built on CPRMV's design (see
  Approaches).
- Drift between the two reconcilers is investigated later, when Operaton follows (#585).

## Approaches

- **A. A reconciler of its own in this repository, on CPRMV's design (chosen).** It borrows the
  lock, the bare clone, `state.json`, the status file, two releases kept and never updating itself.
  It differs where Keycloak differs: what a release is, secrets kept on the VM, a dump before every
  restart, and a restore only when safe. _Cost:_ code duplicated with CPRMV that can drift (#585).
- **B. One generic reconciler, in CPRMV's repository, for both.** Nothing duplicated, but every
  Keycloak change goes through CPRMV's repository, and a mistake can break CPRMV's deploys. Rejected:
  the coupling is too tight for now.
- **C. A minimal script without automatic restore.** Simple, but a typo in a setting would leave
  ACC sign-in down until someone steps in, even where a restore is safe. Rejected.

## Design

### What a release is

A release is the **content** that gets deployed, not the branch head:

- `deployment/keycloak-acc/compose.yml`, and
- `keycloak-themes/ronl/`.

Its identity, the **release id**, is derived from the git object ids of those two at the head of
`acc`, for instance a hash over the blob id of `compose.yml` and the tree id of `keycloak-themes/ronl`.
A merge that changes neither leaves the release id, and the VM, unchanged.

Two kinds of change follow from it:

- **Theme only**, while the running release's Keycloak command is `start-dev`: `start-dev` does not
  cache themes, so the new theme is put in place and takes effect on the next page load. **No
  restart, no dump, nobody signed out.** Under `start` (planned in #566) themes are cached, so there
  a theme change is handled like a `compose.yml` change: dump, restart. The reconciler reads the
  command from the running release's `compose.yml`, so #566 needs no change to this rule. _(Call
  made in this design.)_
- **`compose.yml` changed**: a dump, then `docker compose up -d --wait`. Compose recreates only the
  containers whose configuration changed. When Keycloak is recreated, everyone is signed out of ACC.

The reconciler, its tests, the site file, the runbook and the rest of `deployment/keycloak-acc/` are
not part of a release: changing them deploys nothing.

### On the VM

| Path                                                         | What                                                           |
| ------------------------------------------------------------ | -------------------------------------------------------------- |
| `/usr/local/lib/keycloak-acc/reconcile.sh`                   | the installed reconciler                                       |
| `/etc/systemd/system/keycloak-acc-reconcile.{service,timer}` | every 2 minutes, as user `keycloak-acc`                        |
| `/opt/keycloak-acc/.env`                                     | the secrets, as now (mode 0600, owned by `keycloak-acc`)       |
| `/opt/keycloak-acc/repo/`                                    | bare clone of this repository, `acc` only                      |
| `/opt/keycloak-acc/releases/<id>/`                           | `compose.yml` and `themes/ronl/` of a release; two kept        |
| `/opt/keycloak-acc/current`                                  | symlink to the running release                                 |
| `/opt/keycloak-acc/themes/ronl/`                             | the theme Keycloak mounts (as now), replaced by the reconciler |
| `/opt/keycloak-acc/backups/`                                 | dumps, mode 0700, the last five kept                           |
| `/opt/keycloak-acc/state.json`                               | the reconciler's own state                                     |
| `/etc/caddy/sites.d/keycloak-acc/status/deploy-status.json`  | the status, served by Caddy                                    |

The user `keycloak-acc` is a system user in the `docker` group, which is root-equivalent, as CPRMV's
`cprmv` user is. It has its own lock and directories and never touches CPRMV's.

The compose project stays `keycloak-acc`, run from the release's `compose.yml` with
`--env-file /opt/keycloak-acc/.env`. The theme mount in `compose.yml` stays
`/opt/keycloak-acc/themes:/opt/keycloak/themes:ro`, so the reconciler replaces the directory's
content; Keycloak sees it without a restart.

### One run

Modelled on CPRMV's run:

1. Lock; a run that finds the lock held leaves quietly.
2. Fetch `acc` into the bare clone. On a failed fetch, change nothing and say so in the status.
3. Compute the target release id from the fetched head. If it is the running one and Keycloak is
   healthy: done. If it is running but unhealthy: re-apply it, **unless self-healing is suspended**
   (see "Hands off").
4. A release id in the failed list is not retried. The fix is a new commit, which gives a new id;
   reverting to the running content gives the running id, which needs nothing.
5. Export the release from the clone into `releases/<id>/`.
6. Theme only: replace `/opt/keycloak-acc/themes/ronl` (put the new copy next to it, then swap by
   rename), verify, record. Done.
7. `compose.yml` changed: dump the database (`pg_dump -Fc` through `docker exec`, into
   `backups/`), then `docker compose up -d --wait`, then verify. If the dump fails, the deploy does
   not start.
8. Verify: compose reports both services healthy, and
   `http://127.0.0.1:8081/realms/ronl/.well-known/openid-configuration` answers 200 with issuer
   `https://acc.keycloak.open-regels.nl/realms/ronl`.
9. Record the result in `state.json`, link `current`, prune releases (keep running and previous) and
   dumps (keep five), and write the status.

### When a deploy fails

- **The images of Keycloak and PostgreSQL are both unchanged** compared with the release that ran
  before: no schema migration has happened, so the previous release is applied again. State
  `failed`, the release id goes on the failed list, and ACC runs what it ran before.
- **An image changed**: no automatic restore. State `failed`; Keycloak is left as compose left it;
  the status names the dump taken before the attempt. **Self-healing is suspended**: the reconciler
  starts, re-applies and restores nothing until a person clears it (see "Hands off"), because the
  database may already be migrated. Recovery is manual, from the runbook: either a fix in a new
  commit, or a restore of the dump with the previous release.
- **The restore itself fails**: state `broken`.
- **A theme-only change that fails verification**: the previous theme is put back. State `failed`.

**What counts as an image change.** Renovate keeps both images pinned by digest
(`docker:pinDigests`), so routine digest bumps arrive as pull requests. The safe-restore rule
compares per image _(call made in this design)_:

- **Keycloak**: any change of the image reference, digest included, counts. A rebuild of the same
  tag can carry a schema change, and the cost of being careful is only a manual recovery.
- **PostgreSQL**: only a change of the major version (`16` in `postgres:16-alpine`) counts. Within a
  major, the data directory works with every minor version, both ways.

A manual retry of a failed release id (after fixing something on the VM, such as `.env`) is a
documented command that removes it from the failed list.

### Hands off: the hold file

Manual work on the VM and a timer every two minutes must not fight. _(Call made in this design.)_

- **The hold file** `/opt/keycloak-acc/hold`: while it exists, a run only fetches and writes the
  status, with state `held` and the file's first line as the reason. It deploys, re-applies and
  restores nothing. The runbook creates it before any manual work (a manual restore, #566's upgrade
  steps) and removes it afterwards.
- **A failure after an image change creates the hold file itself**, with the reason, so self-healing
  stays off until a person has looked.
- **Recording a manual restore**: a documented command (`reconcile.sh adopt <release id>`, run as the
  `keycloak-acc` user) sets `running` to the release a person brought up by hand, after checking it
  is healthy, and clears the failed state. Removing the hold file then hands control back.

### The status file

Written after every run, via a temporary file and a rename, and served by Caddy at
`https://acc.keycloak.open-regels.nl/deploy-status.json` (`Cache-Control: no-store`). It holds:

- `state`: `running`, `failed`, `broken`, `held`, or `waiting`;
- `target`: the release id and the commit it was read from;
- `running` and `previous`: release id, commit, since when, and the two image references with
  their digests;
- `last_attempt`: release id, result, time, and the tail of the error;
- `last_backup`: the file name and time of the newest dump;
- `reconciler`: whether the installed copy matches the one in the target commit (it never updates
  itself);
- `warning`.

No secret, no `.env` value and no address goes into it. It holds the same kind of information as
CPRMV's public `deploy-status.json`.

Serving it needs a `handle /deploy-status.json` in `keycloak-acc.caddy`. That change goes through
the usual manual step (copy, validate, reload), and its CI check.

### Installing it

A script in the repository, run once by the owner with `sudo` on the VM, from the runbook:

- creates the user `keycloak-acc` and adds it to `docker`;
- hands `/opt/keycloak-acc` (including `.env`) to that user, and creates the new directories;
- creates `/etc/caddy/sites.d/keycloak-acc/status/`, writable by that user;
- installs the reconciler and the two systemd units, and enables the timer.

Updating the reconciler is the same script again; the status says when the installed copy is behind.

**Taking over the running deployment**: the first run finds the same `compose.yml` content that
runs today. Compose then has nothing to recreate, unless the change of the file's path alone makes
it recreate Keycloak, which would sign everyone out once. The runbook says so. After the first run,
`/opt/keycloak-acc/compose.yml` is removed so there is one source.

### In the repository

- `deployment/keycloak-acc/reconciler/`: `reconcile.sh`, the two systemd units, the install
  script, and tests.
- The tests run in CI on every change to the reconciler, with stubs for `docker`, `curl` and the
  dump.
- A daily check reads the public status and fails, opening a tracking issue as
  `keycloak-acc-site.yml` does, when:
  - the state is not `running`;
  - the running release is not the one `acc` defines, for longer than a grace period;
  - the running image digests differ from the pins in `compose.yml`.

  This is #196 stage 2 for Keycloak: the digest that runs is read, not assumed.

- The runbook gets: installing, taking over, reading the status, a manual retry, recovering from
  `failed` after an image change, and the manual steps that stay manual (site file, allowlist).
- `SECURITY-PIPELINE.md` is updated for any new workflow or pin.
- The three unused secrets `KEYCLOAK_VM_HOST`, `KEYCLOAK_VM_USER` and `KEYCLOAK_VM_SSH_KEY` are
  removed (#196); the owner approves the deletion when it is done.

## Constraints

- The VM is shared with CPRMV ACC: separate user, lock, directories and compose project, and no
  reload or restart of CPRMV's containers.
- Keycloak 23 with `start-dev`: sessions in memory, so a Keycloak restart signs everyone out.
- The repository is public: no addresses, passwords or secrets in it or in the status file.
- POSIX `sh`, `git`, `jq`, `curl`, `docker` and `flock` on the VM, as CPRMV's reconciler uses.
- Deploys happen when a merge lands, at any hour. That is accepted for ACC.

## Left to the builder

- The exact release id formula, and its length in names.
- The test framework: bats as in CPRMV (which makes #585's comparison easier), or the repository's
  `node` test style.
- The name and schedule of the daily check, and the grace period.
- The shape of `state.json`.
- How the theme swap is made atomic enough.
