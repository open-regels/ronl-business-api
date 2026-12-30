# ACC's CRM on vm-cprmv-acc

ACC's CRM (`acc.crm.open-regels.nl`: EspoCRM with IOU's module, `crm/`) runs on `vm-cprmv-acc`,
next to ACC CPRMV, Keycloak and Operaton, behind CPRMV's Caddy (#615). A reconciler on the VM deploys
it from the `acc` branch. This is the runbook. The design is
`docs/superpowers/specs/2026-12-30-crm-acc-reconciler-design.md`.

**Test data only.** There are no scheduled back-ups: one is made before a deploy, on the same disk.

| What is going on                                   | Go to                                               |
| -------------------------------------------------- | --------------------------------------------------- |
| The CRM has to be set up                           | [Going live](#going-live)                           |
| The status is not `running`                        | [The status](#the-status)                           |
| An upgrade failed, or has to be undone             | [Going back to a back-up](#going-back-to-a-back-up) |
| Someone needs access                               | [Users](#users)                                     |
| Sign-in fails                                      | [Sign-in fails](#sign-in-fails)                     |
| The module, the site or the reconciler must change | [Changing things](#changing-things)                 |

## What is where

| In this repository    | On the VM                                                                           | Placed by             |
| --------------------- | ----------------------------------------------------------------------------------- | --------------------- |
| `compose.yml`, `crm/` | `/opt/crm-acc/releases/<release>/`; `current` points at the running one             | the reconciler        |
| `.env.example`        | `/opt/crm-acc/.env` (mode 0600): three generated secrets                            | `vm/secrets.sh`       |
| `crm-acc.caddy`       | `/etc/caddy/sites.d/crm-acc.caddy`                                                  | `vm/site.sh`          |
| `../vm/caddy/static/` | `/etc/caddy/sites.d/crm-acc/static/`: `security.txt` (from `crm/acc`) and `gpg.asc` | `vm/site.sh`          |
| `reconciler/`         | `/usr/local/lib/crm-acc/`, `/etc/systemd/system/`                                   | `install.sh`          |
| (VM only)             | `/etc/caddy/sites.d/crm-acc/status/deploy-status.json`                              | the reconciler        |
| (VM only)             | `/opt/crm-acc/backups/`: the newest five                                            | the reconciler        |
| (VM only)             | `/opt/crm-acc/hold`: hands off                                                      | you or the reconciler |

The containers are `crm-acc`, `crm-acc-jobs` and `crm-acc-postgres`. On the VM itself the CRM answers
on `http://127.0.0.1:8083`.

## Running commands on the VM

Every block that starts with `# VM, as root` is a small script. Run it as
[Operaton's runbook](../operaton-acc/README.md#running-commands-on-the-vm) describes, with or without
SSH. The blocks with `$d` start with a checkout of `acc`, and end by removing it:

```sh
# VM, as root
set -e
cd /
d=$(mktemp -d)
trap 'rm -rf "$d"' EXIT
git clone -q --depth 1 -b acc https://github.com/open-regels/ronl-business-api.git "$d"
# ... the command
```

## Going live

Once, in this order. Merge the deployment on the day you do this: until the site answers, the daily
checks `crm-acc-status` and `security-txt` open an issue.

1. **Room.** At least 5 GB free on `/`: the image takes 1.1 GB, and an upgrade needs a second one.

   ```sh
   # VM, as root
   df -h /
   free -m
   docker ps --format '{{.Names}}: {{.Status}}'
   docker network inspect edge --format '{{.Name}}'
   curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8083/ || true    # expect: 000
   ```

2. **Secrets.** In the block with the checkout: `sh "$d/deployment/crm-acc/vm/secrets.sh"`.
   It generates them on the VM and prints none.
3. **Keycloak.** `sh "$d/deployment/crm-acc/vm/keycloak.sh" "$d"`. Adds the client `crm`, its mappers
   and the roles `crm-user` and `crm-admin` to the realm `ronl`. Changes nothing that is there.
4. **The reconciler.** `sh "$d/deployment/crm-acc/reconciler/install.sh"`. The first deploy starts
   within about a minute and takes a few minutes. Follow it:

   ```sh
   # VM, as root
   cat /etc/caddy/sites.d/crm-acc/status/deploy-status.json
   docker stats --no-stream
   # The CRM has to reach Keycloak under its public name. Expect: 200
   docker exec crm-acc curl -s -o /dev/null -w '%{http_code}\n' \
     https://acc.keycloak.open-regels.nl/realms/ronl/.well-known/openid-configuration
   ```

5. **DNS.** An A record `acc.crm.open-regels.nl`, to the address of `acc.keycloak.open-regels.nl`.
6. **The site.** Once the name resolves: `sh "$d/deployment/crm-acc/vm/site.sh" "$d"`. It validates the
   whole Caddy configuration before it reloads, and puts the old one back when that fails.
7. **Users.** Give the test users a role: [Users](#users).
8. **Check in a browser:** sign in, sign out (back to Flevoland's landing page), and sign in as a user
   without a role (refused, and signed out of Keycloak).
9. **The card.** `VITE_CRM_URL=https://acc.crm.open-regels.nl` in `packages/frontend/.env.acceptance`,
   by pull request, together with the E2E test that expects four boards.

## The status

```sh
# Your machine
curl -s https://acc.crm.open-regels.nl/deploy-status.json | jq
```

It is public and holds no secrets. `.github/workflows/crm-acc-status.yml` checks it daily and opens an
issue. More detail is in the journal, which is not filtered, so read it before you paste it anywhere:

```sh
# VM, as root
journalctl -u crm-acc-reconcile.service -n 50 --no-pager
docker logs --tail 50 crm-acc
```

| `state`                                             | Meaning                                                             | What to do                                                                                |
| --------------------------------------------------- | ------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `running`                                           | healthy, asks for a login, IOU's sign-in is in use                  | nothing; a `warning` says what was repaired                                               |
| `waiting`                                           | nothing deployed yet, or a pull failed; tried again every 2 minutes | read `warning`                                                                            |
| `held`                                              | the hold file exists                                                | read `hold_reason`; after an image change: [go back or forward](#going-back-to-a-back-up) |
| `failed`, `last_attempt.result` is `reapply-failed` | the running release is unhealthy; tried again every run             | read the journal; usually disk, memory or Docker                                          |
| `failed`, `running` names a release                 | the new release failed; the old one runs                            | fix it in a new commit, or `retry` when the cause was on the VM                           |
| `failed`, `running` is `null`                       | the first start failed                                              | read the journal, fix, then `retry` or a new commit                                       |
| `broken`                                            | the deploy failed and so did putting the old release back           | read the journal, start a release by hand, then `adopt` it                                |

A `checked_at` of more than a few minutes ago means that the timer does not run
(`systemctl status crm-acc-reconcile.timer`). `reconciler.matches_repo: false` means that the installed
reconciler is behind `acc`: repeat step 4 of [Going live](#going-live).

A text with "may be open" would mean that the CRM answered without a login and could not be stopped.
EspoCRM has no setting for that, so treat it as an intrusion:
`docker stop crm-acc`, and remove `/etc/caddy/sites.d/crm-acc.caddy` as
[Operaton's runbook](../operaton-acc/README.md#if-the-engine-may-be-open) does for its own site.

## The reconciler

It works as [Operaton's](../operaton-acc/README.md#the-reconciler) does, with these differences:

- **A release** is `compose.yml` plus `crm/start.sh`, `crm/module` and `crm/client`.
- **The check:** the three containers are healthy, a request without a login gets 401, and the public
  settings name the sign-in page of IOU's module.
- **The back-up** before each deploy is a dump of the database and, beside it, an archive of the CRM's
  files: EspoCRM keeps its keys and the uploads there. Without both nothing is deployed.
- **After a failure** the old release comes back only when the EspoCRM image is identical and PostgreSQL
  has the same major version. Otherwise nothing is started, and the hold file names the back-up.

```sh
# VM, as root
cd /
R=/usr/local/lib/crm-acc/reconcile.sh
sudo -u crm-acc $R retry <release>    # the next run tries this failed release again
sudo -u crm-acc $R adopt <release>    # record that this release, started by hand, runs
```

Before manual work: `echo 'manual work, #<issue>' > /opt/crm-acc/hold`. The first line is public.
Remove the file when you are done. Leave one that is already there as it is: it may name the back-up.

## Going back to a back-up

After a failed EspoCRM upgrade there are two ways out. **Forward:** merge a fix that keeps the new image,
then remove the hold file. **Back:** everything done in the CRM since the back-up is lost.

1. Make sure that the hold file exists, and revert the upgrade in `acc`.
2. Choose the back-up (`B`, the `.dump`) and the release that made it (`P`: the same EspoCRM and
   PostgreSQL as before the upgrade):

   ```sh
   # VM, as root
   cat /opt/crm-acc/hold
   ls -l /opt/crm-acc/backups
   grep ' image:' /opt/crm-acc/releases/*/compose.yml
   ```

3. In the block with the checkout. `restore.sh` reads both files to the end before it removes anything:

   ```sh
   # VM, as root
   sh "$d/deployment/crm-acc/vm/restore.sh" <P> <B>
   sudo -u crm-acc /usr/local/lib/crm-acc/reconcile.sh adopt <P>
   rm /opt/crm-acc/hold
   ```

If it stops halfway, run it again. The end-to-end test does this same restore on every change.

## Users

People sign in with Keycloak and need the realm role `crm-user` or `crm-admin` (also deletes, imports and
exports). Give it in ACC Keycloak's admin console: realm `ronl`, Users, Role mapping. Without a role a
user is refused and signed out of Keycloak, so also out of the other dashboards.

The local administrator `crmadmin` signs in at `https://acc.crm.open-regels.nl/?local`. The password is
`CRM_ADMIN_PASSWORD` in `/opt/crm-acc/.env`, as it was on the first start. Read it on the VM over SSH,
never through `az vm run-command`, which keeps the output.

### Sign-in fails

- **"Invalid client" or a refused return address:** repeat step 3 of [Going live](#going-live).
- **Back at the CRM with an error:** the CRM asks Keycloak for the token itself. Repeat the last check of
  step 4. If the VM cannot reach its own public address, give Caddy the alias
  `acc.keycloak.open-regels.nl` on the network `edge`, in CPRMV's compose file.
- **Signing out elsewhere does not end the CRM session:** Keycloak reports that to `http://crm-acc/` on
  `edge`. Both containers have to be on it.

## Changing things

- **The module, `start.sh` or `compose.yml`:** merge into `acc`. The CRM restarts, about a minute.
- **EspoCRM itself:** change the digest in `crm/Dockerfile` and twice in `compose.yml`, together; a test
  holds them equal. EspoCRM upgrades its own database at the start, and that cannot be undone without the
  back-up. Afterwards the old image stays on the disk: `docker rmi` it by id once no release uses it.
  Never `docker image prune -a`: other projects on the VM need theirs.
- **The site:** merge, then repeat step 6. **The reconciler:** merge, then repeat step 4.
- **The client secret:** put a new value in `.env`, repeat step 3, then start the running release again with
  `docker compose -p crm-acc -f /opt/crm-acc/current/compose.yml --env-file /opt/crm-acc/.env up -d`.

## Tests

`.github/workflows/crm-acc-site.yml` runs all of these. On Linux:

```sh
bats deployment/crm-acc/reconciler/test deployment/crm-acc/test/vm.bats
node --test deployment/crm-acc/test/*.test.mjs scripts/check-crm-acc-status.test.mjs
sh deployment/crm-acc/test/validate-with-cprmv.sh <checkout of open-regels/cprmv, acc>
CADDY_IMAGE=<printed by the previous one> sh deployment/crm-acc/test/end-to-end.sh    # about 2 minutes
```

`end-to-end.sh` deploys with the real reconciler and images, sends requests in parallel under the memory
limits, upgrades, and restores a back-up. It uses the names of the VM, and refuses to start where the
containers or volumes exist.
