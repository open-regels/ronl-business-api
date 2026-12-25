# ACC's own Operaton engine on vm-cprmv-acc

ACC's Operaton engine (`acc.operaton.open-regels.nl`, Operaton 2.1.5 on PostgreSQL 16) runs on
`vm-cprmv-acc`, next to ACC CPRMV and ACC Keycloak, behind CPRMV's Caddy (#547). A reconciler on
the VM deploys it from the `acc` branch. This is the runbook, for the owner and for whoever is on
duty. The design is `docs/superpowers/specs/2026-12-24-operaton-acc-engine-design.md`.

| What is going on                                             | Go to                                                                    |
| ------------------------------------------------------------ | ------------------------------------------------------------------------ |
| The status or an issue says the engine "may be open"         | [If the engine may be open](#if-the-engine-may-be-open), **at once**     |
| The status is not `running`                                  | [The status](#the-status)                                                |
| An upgrade failed, or has to be undone                       | [Recovering after an image change](#recovering-after-an-image-change)    |
| The public rules answer 401 or 502                           | [The site](#the-site)                                                    |
| A password got out, or has to change                         | [Changing a password](#changing-a-password)                              |
| A colleague needs an account                                 | [Adding a colleague](#adding-a-colleague)                                |
| The engine has to be set up, or ACC has to be switched to it | [Going live](#going-live), [Going back](#going-back-to-the-old-engine)   |
| `compose.yml`, the site or the reconciler has to change      | [Changing things later](#changing-things-later), [Upgrading](#upgrading) |

## What is where

| In this repository          | On the VM                                                                               | Placed by             | What                                |
| --------------------------- | --------------------------------------------------------------------------------------- | --------------------- | ----------------------------------- |
| `compose.yml`               | `/opt/operaton-acc/releases/<release>/compose.yml`; `current` points at the running one | the reconciler        | the engine and its PostgreSQL       |
| `.env.example`              | `/opt/operaton-acc/.env` (mode 0600)                                                    | `vm/secrets.sh`       | two passwords                       |
| `operaton-acc.caddy`        | `/etc/caddy/sites.d/operaton-acc.caddy`                                                 | `vm/site.sh`          | the public site                     |
| `../vm/caddy/static/`       | `/etc/caddy/sites.d/operaton-acc/static/`                                               | `vm/site.sh`          | `security.txt` and `gpg.asc`        |
| `reconciler/`               | `/usr/local/lib/operaton-acc/`, `/etc/systemd/system/`                                  | `install.sh`          | the reconciler and its timer        |
| `vm/`                       | (runs from a temporary clone)                                                           | `owner.sh`, or you    | the steps on the VM                 |
| `owner.sh`                  | (runs on the owner's machine)                                                           |                       | passwords, and switching ACC        |
| `test/`, `reconciler/test/` | (not on the VM)                                                                         |                       | the harness and the tests           |
| (VM only)                   | `/etc/caddy/sites.d/operaton-acc/public-reader`                                         | `vm/secrets.sh`       | the login Caddy uses for the public |
| (VM only)                   | `/etc/caddy/sites.d/operaton-acc/status/deploy-status.json`                             | the reconciler        | the public status                   |
| (VM only)                   | `/opt/operaton-acc/backups/`                                                            | the reconciler        | database dumps, the newest five     |
| (VM only)                   | `/opt/operaton-acc/hold`                                                                | you or the reconciler | the hold file: hands off            |

`security.txt` is `operaton/acc/.well-known/security.txt` in that directory: the daily check
(`.github/workflows/security-txt.yml`) finds it and compares it with what the site serves.

The containers are `operaton-acc` and `operaton-acc-postgres`. CPRMV's Caddy is
`cprmv-acc-caddy-1`. On the VM itself the engine answers on `http://127.0.0.1:8082/engine-rest`.

## Running commands on the VM

Every block below that starts with `# VM, as root` is a small script. Fill in what is between `<` and
`>`, save it as `step.sh`, and run it as root. That works with and without SSH.

**With SSH:**

```sh
az ssh vm --resource-group RG-CPRMV-ACC --name vm-cprmv-acc \
  --subscription 24eac314-4634-4da2-85a5-35bdce38a384
cat > step.sh        # paste the block, press Enter, then Ctrl+D
sudo bash step.sh
```

**Without SSH:** `az` is enough, signed in to "Platform Regelbeheer 2025 - C1427". Azure then runs
a script on the VM as root. Paste this once into a bash terminal (Linux, or Git Bash on Windows):

```sh
# Your machine
mkdir -p ~/opacc && cd ~/opacc      # never inside a git repository
VM=(--subscription 24eac314-4634-4da2-85a5-35bdce38a384
  --resource-group RG-CPRMV-ACC --vm-name vm-cprmv-acc)
vm_run() ( # vm_run SCRIPT [NAME=@FILE ...]: run SCRIPT on the VM, show the result
  export MSYS_NO_PATHCONV=1
  name=operaton-acc-manual secret=()
  [ $# -lt 2 ] || secret=(--protected-parameters "${@:2}")
  place=$(az vm show "${VM[@]/--vm-name/--name}" --query location -o tsv | tr -d '\r')
  [ -n "$place" ] || exit 1
  # Whatever happens, Ctrl+C included, the command does not stay on the VM.
  trap 'trap "" INT; az vm run-command delete "${VM[@]}" --name $name --yes --output none' EXIT
  trap 'exit 130' INT TERM HUP
  az vm run-command create "${VM[@]}" --name $name --location "$place" \
    --script "@$1" "${secret[@]}" --timeout-in-seconds 900 --output none
  az vm run-command show "${VM[@]}" --name $name --instance-view --output tsv \
    --query "instanceView.[executionState, to_string(exitCode), output, error]"
)
```

Then, for each block:

```sh
# Your machine, in ~/opacc
cat > step.sh        # paste the block, press Enter, then Ctrl+D
vm_run step.sh
```

- The result is the state, the exit code, the output and the errors. Read the exit code:
  `Succeeded` alone does not mean that the script worked.
- Long output is cut off, so keep it short. A step may take 15 minutes.
- One at a time. `vm_run` ends by deleting the run command, also after Ctrl+C. Wait for that.
- **After Ctrl+C the script may have stopped anywhere, or be finished.** Look on the VM before you go on.
- **Did the terminal close?** Then the run command may still be there, with its script. Open a new
  terminal, paste the block with `vm_run` again, and delete it. "Not found" is fine:

```sh
# Your machine
az vm run-command delete "${VM[@]}" --name operaton-acc-manual --yes
```

- **Never write a password in the script.** Put it in a file of its own and pass
  `NAME=@file`: it is sent as a protected parameter and arrives as the environment variable `NAME`.
- `--location` is required, and a script gets no arguments. `vm_run` takes care of both.

## The status

The commands on your machine use `jq` and `gh`. Git Bash has neither:
`winget install jqlang.jq GitHub.cli`, then open a new terminal.

```sh
# Your machine
curl -s https://acc.operaton.open-regels.nl/deploy-status.json | jq
```

When the site does not answer, read it on the VM:

```sh
# VM, as root
cat /etc/caddy/sites.d/operaton-acc/status/deploy-status.json
docker ps -a --filter name=operaton-acc --format '{{.Names}}: {{.Status}}'
journalctl -u operaton-acc-reconcile.service -n 50 --no-pager
```

The status is public and holds no secrets. The journal is not filtered: read it before you paste
it anywhere.

`.github/workflows/operaton-acc-status.yml` checks the status daily at 06:29 UTC and opens an issue
when something is off. To run it by hand:

```sh
# Your machine
gh workflow run operaton-acc-status.yml -R open-regels/ronl-business-api
```

Read `state`, `warning`, `hold_reason` and `last_attempt`. The first row that fits is yours:

| What it says                                                                            | Meaning                                                                                  | What to do                                                                                                                                                                                               |
| --------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "may be open", in any text                                                              | the engine has no login and could not be stopped                                         | [If the engine may be open](#if-the-engine-may-be-open)                                                                                                                                                  |
| "stopped because its login was off"                                                     | the engine ran without a login and was stopped                                           | [If the engine was stopped](#if-the-engine-was-stopped-because-its-login-was-off)                                                                                                                        |
| "after an image change", "may have changed the database", or "would start other images" | an upgrade failed or was cut off; nothing is started                                     | [Recovering after an image change](#recovering-after-an-image-change)                                                                                                                                    |
| "would go back to an older"                                                             | `acc` asks for an older Operaton or PostgreSQL than what ran                             | [A lower version is refused](#a-lower-version-is-refused)                                                                                                                                                |
| `running`                                                                               | the engine is healthy and asks for a login                                               | nothing; a `warning` says what was repaired. If it ends in "nothing changed: ...", GitHub or Docker did not answer: when that lasts, read the journal                                                    |
| `waiting`                                                                               | nothing is deployed yet, or a pull, Docker or a dump failed; tried again every 2 minutes | read `warning`; [PostgreSQL does not start](#postgresql-does-not-start) if it is about a dump                                                                                                            |
| `held`                                                                                  | the hold file exists; nothing is deployed                                                | read `hold_reason`; finish the work, then remove the file                                                                                                                                                |
| `broken`                                                                                | the deploy failed and so did putting the old release back                                | read the journal, start a release by hand, then [adopt](#retry-and-adopt) it                                                                                                                             |
| `failed`, `last_attempt.result` is `reapply-failed`                                     | the running release is unhealthy; tried again every run, never rolled back               | read the journal; the cause is usually on the VM (disk, Docker, `.env`)                                                                                                                                  |
| `failed`, `running` names a release                                                     | the new release failed; the old one runs                                                 | fix it in a new commit; or, if the cause was on the VM (a failed dump, for instance), [retry](#retry-and-adopt)                                                                                          |
| `failed`, `running` is `null`                                                           | the first start failed; there is nothing to restore                                      | read the journal. A cause on the VM (a slow start, no `edge` network, port 8082 taken, too little memory): fix it, then [retry](#retry-and-adopt). A fault in the release itself: fix it in a new commit |

Two more signs, whatever the state:

- `checked_at` is older than a few minutes: the timer does not run. On the VM:
  `systemctl status operaton-acc-reconcile.timer --no-pager`.
- `reconciler.matches_repo` is `false`: the installed reconciler is behind `acc`. Run the
  [install block](#installing-or-updating-the-reconciler) again.

### If the engine may be open

The engine answered without a login, and the reconciler could not stop it. Anyone may be able to
use it. Stop it first, look for the cause later:

```sh
# VM, as root
[ -e /opt/operaton-acc/hold ] ||
  echo 'the engine had no login (#547)' > /opt/operaton-acc/hold
docker stop operaton-acc || docker kill operaton-acc
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8082/engine-rest/version || true
```

`000` means stopped, `401` means that the login is on. Is it still `200`? Then take the site off
the internet. CPRMV and Keycloak stay up:

```sh
# VM, as root
rm -f /etc/caddy/sites.d/operaton-acc.caddy
docker exec cprmv-acc-caddy-1 caddy reload --config /etc/caddy/Caddyfile \
  --adapter caddyfile > /dev/null 2>&1 && echo reloaded || echo 'NOT reloaded'
```

Later, the [site block](#putting-the-site-on-the-vm) puts it back. It refuses to do so while the
engine has no login.

Then find the cause, as in the next section. The text disappears by itself: the first run that gets
a `401`, or finds the engine stopped, no longer says "may be open". `last_attempt` and the hold file
keep saying that the login was off and that stopping failed; that is history, not an alarm.

### If the engine was stopped because its login was off

Every run asks the engine for its version without a login. The answer has to be `401`. On a `200`
the reconciler stops the engine, also while the hold file exists. PostgreSQL keeps running. If a
release was running, it writes the hold file too.

1. Find the cause first. Usually it is `run.auth.enabled` in `compose.yml`.
2. Merge the fix into `acc`.
3. Remove the hold file, if there is one. The next run starts the engine and checks it again.

### PostgreSQL does not start

A deploy starts with a dump, so it fails while PostgreSQL is down.

- **`failed`**, "database dump failed": the release is on the failed list. The reconciler brings the
  running release up again by itself. Once that is healthy, [retry](#retry-and-adopt) the release,
  or merge a new commit.
- **`waiting`**, and the warning names a kept dump: an upgrade was cut off. The reconciler tries
  again every run, but does not start PostgreSQL itself. Do that by hand:

```sh
# VM, as root
R=<target.release from the status>
docker logs --tail 20 operaton-acc-postgres
docker compose -p operaton-acc -f /opt/operaton-acc/releases/$R/compose.yml \
  --env-file /opt/operaton-acc/.env up -d --wait operaton-acc-postgres
```

## The reconciler

A systemd timer runs `/usr/local/lib/operaton-acc/reconcile.sh` every 2 minutes, as the user
`operaton-acc`. It fetches `acc` from GitHub; nothing connects in.

- **What it deploys:** a **release** is the content of `compose.yml`. Any other merge changes
  nothing on the VM. The release id is not a commit id.
- **How:** pull, dump the database, start, check. The check: both containers are healthy, and the
  engine answers 401 without a login. Without a dump nothing is deployed, except before the first
  release has run.
- **When it fails:** the old release comes back, but only when the Operaton image is identical and
  PostgreSQL has the same major version. After any other image change the new engine may have changed
  the database. Then it restores nothing and writes the hold file.
- **A failed release is not tried again.** The fix is a new commit, or a retry.
- **An unhealthy engine** is started again, and replaced when that does not help. Never rolled back.
- **It never touches** the site, Caddy, CPRMV or Keycloak, and never removes the database.

### Hold: hands off

Before any manual work on the engine or its database:

```sh
# VM, as root
[ -e /opt/operaton-acc/hold ] || echo 'manual work, #<issue>' > /opt/operaton-acc/hold
cat /opt/operaton-acc/hold
systemctl is-active operaton-acc-reconcile.service || true    # "inactive": no run is busy
```

A hold file that is already there stays as it is: the reconciler may have written in it which dump
you need. The first line is **public** (`hold_reason`): an issue number, no names. While the file exists
nothing is deployed or restored. The reconciler still stops an engine without a login. When done:

```sh
# VM, as root
rm /opt/operaton-acc/hold
```

### Retry and adopt

```sh
# VM, as root
cd /
R=/usr/local/lib/operaton-acc/reconcile.sh
sudo -u operaton-acc $R retry <release>    # the next run tries this failed release again
sudo -u operaton-acc $R adopt <release>    # record that this release, started by hand, runs
```

Use one of the two. The release id is in the status. To start a release by hand before an adopt:

```sh
# VM, as root
docker compose -p operaton-acc -f /opt/operaton-acc/releases/<release>/compose.yml \
  --env-file /opt/operaton-acc/.env up -d --wait
```

Only do that with a release that has the same images as the one that ran last. Otherwise follow
"Recovering after an image change".

- `adopt` refuses a release that is not healthy, or that does not run the images it pins.
- `adopt` does not remove the hold file. Do that yourself, afterwards.
- "a run is busy": nothing happened. Run it again.
- While `acc` still asks for a failed or refused release, the state stays `failed` after an adopt.
  `running` names the adopted release.

### A lower version is refused

The reconciler never starts an older Operaton, or an older PostgreSQL major version, on a database
a newer one has used. That also holds after a **successful** upgrade.

So **reverting an upgrade in `acc` changes nothing on the VM**. The newer engine keeps running and
the state stays `failed`. Two ways out:

- stay on the new version: put the upgrade back in `acc`;
- really go back: restore the dump. See
  ["Back"](#back-restore-the-dump-with-the-previous-release).

### Installing or updating the reconciler

The same block installs and updates. Run it again when `reconciler.matches_repo` is `false`.

```sh
# VM, as root
set -e
cd /
d=$(mktemp -d)
git clone -q --depth 1 -b acc https://github.com/open-regels/ronl-business-api.git "$d"
sh "$d/deployment/operaton-acc/reconciler/install.sh"
rm -rf "$d"
stat -c '%a %U %n' /opt/operaton-acc/.env     # expect: 600 operaton-acc
```

## Recovering after an image change

You are here because an upgrade failed, was cut off, or has to be undone. The new engine may have
changed the database, so nothing is started until you choose. Look first:

```sh
# VM, as root
cat /opt/operaton-acc/hold
ls -l /opt/operaton-acc/releases /opt/operaton-acc/backups
jq '{target, running, previous, migration_risk}' /opt/operaton-acc/state.json
```

| Situation                                             | Choose                                                                                 |
| ----------------------------------------------------- | -------------------------------------------------------------------------------------- |
| The new version is wanted, and the cause can be fixed | [Forward](#forward-keep-the-new-images)                                                |
| The new version is not wanted                         | [Back](#back-restore-the-dump-with-the-previous-release)                               |
| The upgrade was cut off, and then reverted in `acc`   | [Cut off and reverted](#cut-off-and-reverted), quickest when the new engine is healthy |

### Forward: keep the new images

1. Merge a fix that **keeps the new images**, for instance a setting. Other images are refused.
2. Remove the hold file. The next run makes a new dump and deploys.

If nothing in `compose.yml` has to change, `retry` the release instead of step 1. If `retry` says that
it is not on the failed list, removing the hold file is enough.

### Back: restore the dump with the previous release

Everything done in the engine since the dump is lost, accounts and passwords included.

1. Make sure the [hold file](#hold-hands-off) exists.
2. Revert the upgrade in `acc` and merge that. It changes nothing on the VM yet. Do not skip it: after
   a successful upgrade the reconciler would otherwise upgrade again.
3. Find the two names.
   - `P` is the release to go back to: the last one with the **old** images. That is `previous` only
     when nothing was deployed after the upgrade. So look at the images, not at the name.
   - `D` is the dump from before the upgrade. The hold file names it, or its name ends in
     `-before-<the first release with the new images>.dump`. Or it is your own `.manual` dump.

   This lists every release in `acc`, the newest first, with its commit and its images. `on the VM`
   means that it is still in `releases/`; older ones are removed there:

```sh
# VM, as root
sudo -u operaton-acc sh -c 'cd /opt/operaton-acc/repo
f=deployment/operaton-acc/compose.yml
for c in $(git log -n 10 --format=%H refs/remotes/origin/acc -- $f); do
  r=$(/usr/local/lib/operaton-acc/reconcile.sh release-id $c) || continue
  [ ! -s ../releases/$r/compose.yml ] || r="$r on the VM"
  echo "$r, commit $c"
  git show $c:$f | grep " image:" | cut -c1-60
done'
ls -l /opt/operaton-acc/backups
```

Is `P` not on the VM? Put it back, with the commit from the list:

```sh
# VM, as root
sudo -u operaton-acc sh -c 'set -e; cd /opt/operaton-acc/repo
C=<commit>
r=$(/usr/local/lib/operaton-acc/reconcile.sh release-id $C)
mkdir -p ../releases/$r
git show $C:deployment/operaton-acc/compose.yml > ../releases/$r/compose.new
mv ../releases/$r/compose.new ../releases/$r/compose.yml
echo "P=$r"'
```

4. Restore:

```sh
# VM, as root
set -e
cd /
P=<release to go back to>
D=<dump file name>
B=/opt/operaton-acc/backups/$D
[ -e /opt/operaton-acc/hold ] || { echo 'write the hold file first'; exit 1; }
C="docker compose -p operaton-acc -f /opt/operaton-acc/releases/$P/compose.yml"
C="$C --env-file /opt/operaton-acc/.env"
$C stop operaton-acc
$C up -d --wait operaton-acc-postgres
docker exec -i operaton-acc-postgres pg_restore -f /dev/null < "$B"    # stops if it is cut off
n=$(docker exec -i operaton-acc-postgres pg_restore -a -t act_id_user -f - < "$B" |
  awk '/^COPY /{on=1; next} /^\\\.$/{on=0} on{n++} END{print n+0}')
echo "accounts in the dump: $n"
[ "$n" -gt 0 ] || { echo 'no accounts in the dump, nothing was removed'; exit 1; }
docker exec operaton-acc-postgres dropdb -U operaton --if-exists --force operaton
docker exec operaton-acc-postgres createdb -U operaton operaton
docker exec -i operaton-acc-postgres pg_restore -U operaton -d operaton --no-owner \
  --role=operaton --no-privileges --single-transaction --exit-on-error < "$B"
$C up -d --wait
sudo -u operaton-acc /usr/local/lib/operaton-acc/reconcile.sh adopt "$P"
rm /opt/operaton-acc/hold
```

If it stops halfway, the hold file is still there and the dump is untouched. Fix the cause and run
the whole block again: it starts from the dump each time. Until `accounts in the dump` appears, nothing
was removed. "unsupported version" means that a newer PostgreSQL made the dump, so it is not from before
the upgrade: choose another `D`.

5. Read the status: `running`, with release `P`. Sign in to Cockpit, and run `owner.sh check`.

This also works after a failed PostgreSQL **major** upgrade: PostgreSQL refuses to start on the files
of another major version, so the old data were not touched.

### Cut off and reverted

The hold file says that a release "was started and may have changed the database". The newer engine
may still run. Adopting it is the quickest way out:

1. `adopt` the newer release, the one the hold file names first.
2. Remove the hold file.
3. Put the upgrade back in `acc`. Until then the state stays `failed`: `acc` asks for an older
   version, and that is refused.

If `adopt` says that it is not healthy, go forward or back instead.

## Upgrading

**A patch or digest update** (2.1.5 to 2.1.6) comes as a Renovate pull request. It changes
`compose.yml` and `test/docker-compose.yml` together; the check is red when they differ. Merge it.
The reconciler does the rest, and the engine restarts.

### Old images

Nothing removes them. After an upgrade, look at the disk, the images, and what the releases on this VM use:

```sh
# VM, as root
df -h /
docker images --digests --filter reference=operaton/operaton --filter reference=postgres
grep -h ' image:' /opt/*/releases/*/compose.yml | sort -u    # keep these: Keycloak's are here too
```

Remove the ones whose digest is not in that list, one by one: `docker rmi <IMAGE ID>`. Without `-f` Docker
refuses an image that a container uses. Never `docker image prune -a`: it also takes Keycloak's and
CPRMV's.

### A new minor or major Operaton version

Renovate does not propose these. It is not established that Operaton upgrades its own database
schema, so do it deliberately:

1. Read Operaton's release notes and its migration guide. Do database steps have to be run by hand?
2. Change the image in `compose.yml` and `test/docker-compose.yml`. Run the [tests](#tests), and let
   CI pass. Do not merge yet.
3. Write the [hold file](#hold-hands-off).
4. Make your own dump. The reconciler makes one too, but only after your database steps:

```sh
# VM, as root
set -e
cd /opt/operaton-acc/backups
[ ! -e before-upgrade.manual ] || { echo 'there is a dump already'; exit 1; }
(umask 077 && docker exec operaton-acc-postgres \
  pg_dump -U operaton -Fc operaton > before-upgrade.new)
n=$(docker exec -i operaton-acc-postgres pg_restore -a -t act_id_user -f - < before-upgrade.new |
  awk '/^COPY /{on=1; next} /^\\\.$/{on=0} on{n++} END{print n+0}')
echo "accounts in the dump: $n"
[ "$n" -gt 0 ]
mv before-upgrade.new before-upgrade.manual
```

The dump is good when `before-upgrade.manual` exists. The block never overwrites it: after step 6
a new dump would hold the changed database. Is it from an earlier upgrade? Then delete it first.

5. Merge. The status says `held`, with the new release under `target`.
6. Run the database steps of the migration guide, if any, with the engine stopped
   (`docker stop operaton-acc`).
7. Remove the hold file and follow the status. When it fails: "Recovering after an image change",
   with **your** dump if you changed the database in step 6.
8. Delete `before-upgrade.manual` once all is well. The reconciler does not clean it up.

### A new PostgreSQL major version

Changing the tag alone does not work: PostgreSQL does not start on the files of another major
version. The data move through a dump, into a **new volume**, so the old data stay as they are.
Operaton documents support for PostgreSQL 14, 15 and 16 only (December 2026): check that first.
PostgreSQL 18 and later also keep their files in another directory of the container.

1. In one pull request: the new image, and a new `name:` for the volume (`operaton-acc-db-data-17`)
   under `volumes:` in `compose.yml`. Adapt `test/`. Do not merge yet.
2. Write the [hold file](#hold-hands-off). Then merge, and wait until `target.release` in the status
   is the new one. `running` has to name the old one.
3. Make the dump. This stops the engine:

```sh
# VM, as root
set -e
cd /opt/operaton-acc
O=$(jq -r .running.release state.json) N=$(jq -r .target.release state.json)
[ -e hold ] && [ "$O" != "$N" ] && [ -s "releases/$O/compose.yml" ] ||
  { echo 'no hold file, no running release, or already moved'; exit 1; }
[ ! -e "backups/postgres-major-$N.manual" ] || { echo 'there is a dump already'; exit 1; }
sudo -u operaton-acc sh -c "mkdir -p releases/$N && git -C repo show \
  $(jq -r .target.commit state.json):deployment/operaton-acc/compose.yml \
  > releases/$N/compose.new && mv releases/$N/compose.new releases/$N/compose.yml"
OLD="docker compose -p operaton-acc -f releases/$O/compose.yml --env-file .env"
NEW="docker compose -p operaton-acc -f releases/$N/compose.yml --env-file .env"
volume() { $1 config --format json | jq -r '.volumes[].name'; }
o=$(volume "$OLD") n=$(volume "$NEW")
[ -n "$n" ] && [ -n "$o" ] && [ "$o" != "$n" ] || { echo 'the volume has no new name'; exit 1; }
$NEW pull -q
$OLD stop operaton-acc
$OLD up -d --wait operaton-acc-postgres    # the old one, also when the new one ran
(umask 077 && docker exec operaton-acc-postgres \
  pg_dump -U operaton -Fc operaton > backups/postgres-major-$N.new)
in_db() { docker exec operaton-acc-postgres \
  psql -U operaton -d operaton -At -c "select count(*) from $1"; }
in_dump() { docker exec -i operaton-acc-postgres pg_restore -a -t "$1" -f - < backups/postgres-major-$N.new |
  awk '/^COPY /{on=1; next} /^\\\.$/{on=0} on{n++} END{print n+0}'; }
db="accounts $(in_db act_id_user), deployments $(in_db act_re_deployment)"
dump="accounts $(in_dump act_id_user), deployments $(in_dump act_re_deployment)"
echo "database: $db; dump: $dump"
[ "$db" = "$dump" ]
case $db in 'accounts 0,'* | 'accounts ,'*) echo 'no accounts: wrong database'; exit 1 ;; esac
echo "$db" > backups/postgres-major-$N.counts
mv backups/postgres-major-$N.new backups/postgres-major-$N.manual
```

**Write down the two numbers**, and compare them with what you expect. If it stops halfway, fix the
cause and run it again. "There is a dump already" means that this step is done.

4. Load the dump into the new volume, and start the engine:

```sh
# VM, as root
set -e
cd /opt/operaton-acc
N=$(jq -r .target.release state.json)
O=$(jq -r .running.release state.json)
[ -e hold ] && [ -e "backups/postgres-major-$N.manual" ] && [ "$O" != "$N" ] ||
  { echo 'no hold file, no dump, or already moved'; exit 1; }
NEW="docker compose -p operaton-acc -f releases/$N/compose.yml --env-file .env"
$NEW stop
$NEW up -d --wait operaton-acc-postgres
docker exec -i operaton-acc-postgres pg_restore -U operaton -d operaton --no-owner \
  --role=operaton --no-privileges --single-transaction --exit-on-error \
  < backups/postgres-major-$N.manual
in_db() { docker exec operaton-acc-postgres \
  psql -U operaton -d operaton -At -c "select count(*) from $1"; }
db="accounts $(in_db act_id_user), deployments $(in_db act_re_deployment)"
echo "now: $db; before: $(cat backups/postgres-major-$N.counts)"
[ "$db" = "$(cat backups/postgres-major-$N.counts)" ]
$NEW up -d --wait
sudo -u operaton-acc /usr/local/lib/operaton-acc/reconcile.sh adopt "$N"
rm hold
```

**If it stops halfway, start over.** The old volume still holds everything. This removes the new
volume and the dump, and refuses once the new release was adopted:

```sh
# VM, as root
set -e
cd /opt/operaton-acc
O=$(jq -r .running.release state.json) N=$(jq -r .target.release state.json)
[ -e hold ] && [ "$O" != "$N" ] || { echo 'no hold file, or already moved'; exit 1; }
sudo -u operaton-acc sh -c "mkdir -p releases/$N && git -C repo show \
  $(jq -r .target.commit state.json):deployment/operaton-acc/compose.yml \
  > releases/$N/compose.new && mv releases/$N/compose.new releases/$N/compose.yml"
OLD="docker compose -p operaton-acc -f releases/$O/compose.yml --env-file .env"
NEW="docker compose -p operaton-acc -f releases/$N/compose.yml --env-file .env"
volume() { $1 config --format json | jq -r '.volumes[].name'; }
o=$(volume "$OLD") n=$(volume "$NEW")
[ -n "$n" ] && [ -n "$o" ] && [ "$o" != "$n" ] ||
  { echo 'the volume has no new name: nothing removed'; exit 1; }
docker volume inspect "$o" > /dev/null
$NEW rm -s -f
docker volume rm -f "$n"
rm -f backups/postgres-major-$N.*
```

Then run step 3 and step 4 again. If only the last lines are left (the engine is healthy, but
`adopt` said "a run is busy", or `hold` is still there), do not start over:
[adopt](#retry-and-adopt) the release and remove the hold file.

5. Check, before anyone works with it: the status says `running` with the new release;
   `owner.sh check` passes; and in the Admin app and Cockpit you see the accounts and the number of
   deployments you wrote down.
6. Going back, as long as the old volume exists. What was done in the engine since step 3 is lost.
   Write the hold file and revert in `acc`. [Start the old release by hand](#retry-and-adopt), `adopt`
   it, and remove the hold file. Its images are older, but here that is safe: it has its own volume.
   To try the upgrade again later, begin with step 2, and start over as above before step 3.
7. Delete the old volume when you no longer want to go back. It is the only copy of the old data
   besides the dump, so **do step 5 again first**. This shows which volume is in use, and what is in it:

```sh
# VM, as root
docker inspect operaton-acc-postgres --format '{{.Config.Image}} {{range .Mounts}}{{.Name}}{{end}}'
docker exec operaton-acc-postgres psql -U operaton -d operaton -At \
  -c 'select count(*) from act_id_user' -c 'select count(*) from act_re_deployment'
cat /opt/operaton-acc/backups/postgres-major-*.counts
```

It has to be the new volume, with the accounts and deployments you expect. Only then:

```sh
# VM, as root
docker volume rm operaton-acc-db-data    # the OLD name
rm -f /opt/operaton-acc/backups/postgres-major-*
```

## The site

Caddy forwards requests for the public rules (reading definitions and deployments, evaluating a
decision) as the read-only account `publicReader`. Everything else needs the caller's own login.

| Path                            | Without a login                                                          |
| ------------------------------- | ------------------------------------------------------------------------ |
| `/engine-rest/deployment/count` | 200                                                                      |
| `/engine-rest/version`          | 401                                                                      |
| `/engine-rest/engine`           | 200. That is the engine's own behaviour; it only gives the engine's name |
| `/deploy-status.json`           | 200                                                                      |

Paths under `/engine-rest` with a `;`, `//`, or a `.` or `..` segment get 400, with a login or
without. So a process variable with a `;` in its name cannot be addressed through the site.

### Putting the site on the VM

For the first time, after a change to `operaton-acc.caddy`, and after a change to the reader file.
Let CI pass and merge first: the block takes the files from `acc`.

```sh
# VM, as root
cd /
d=$(mktemp -d)
git clone -q --depth 1 -b acc https://github.com/open-regels/ronl-business-api.git "$d"
rc=0
sh "$d/deployment/operaton-acc/vm/site.sh" "$d" || rc=$?
rm -rf "$d"
exit $rc
```

`site.sh` validates before it loads anything, puts the old file back when the reload fails, and
checks the public paths afterwards. The last line has to be `DONE`. When it says that the site is
loaded but a path answers something else, the certificate may still be on its way: run it again.

### Reloading Caddy by hand

Prefer `site.sh`. If you have to do it yourself, this Caddy also serves CPRMV and Keycloak:
**always validate first**.

**The output of `caddy validate` can hold `publicReader`'s credential.** Do not paste it anywhere
or write it to a log. This shows only the verdict:

```sh
# VM, as root
c() { docker exec cprmv-acc-caddy-1 caddy "$1" --config /etc/caddy/Caddyfile \
  --adapter caddyfile > /dev/null 2>&1; }
c validate && c reload && echo reloaded || echo 'NOT reloaded'
```

`site.sh` shows the message as well, with the credential masked. Did the output get out? Then
[change `publicReader`'s password](#publicreader).

**After every reload**, the public path must answer 200:

```sh
# Your machine
curl -s -o /dev/null -w '%{http_code}\n' \
  https://acc.operaton.open-regels.nl/engine-rest/deployment/count
```

A small mistake in the `public-reader` file passes validation and loads, but closes the public
paths (401 or 502). A missing or empty file does the same.

**A directory named `public-reader`** stops Caddy from loading, and CPRMV and Keycloak with it at
its next start. Remove it (`rmdir /etc/caddy/sites.d/operaton-acc/public-reader`) and
[write the file again](#publicreader). Keep no copies beside the file: every name that starts with
`public-reader` is loaded.

## Accounts and passwords

| Name in the password file | Account                      | Group            | Used by                                                     |
| ------------------------- | ---------------------------- | ---------------- | ----------------------------------------------------------- |
| `OPERATON_ADMIN_PASSWORD` | `demo`                       | `operaton-admin` | operators, scripts, the ACC e2e suite, `vm/accounts.sh`     |
| `PW_RBABACKENDACC`        | `rbaBackendAcc`              | `operaton-admin` | the App Service `ronl-business-api-acc`                     |
| `PW_LDEBACKENDACC`        | `ldeBackendAcc`              | `operaton-admin` | the App Service `ronl-linkeddata-backend-acc`               |
| `PUBLIC_READER_PASSWORD`  | `publicReader`               | none             | Caddy, through the `public-reader` file                     |
| `OPERATON_DB_PASSWORD`    | the database user `operaton` |                  | the engine and PostgreSQL, through `/opt/operaton-acc/.env` |

**There is no login lock** (#425). The account names are public, so with a lock anyone could keep
the backends out. Nothing slows down guessing either. So **every password is long and generated, a
colleague's too.** Never set one that somebody made up.

The engine still logs `ENGINE-27001`, "... is locked", for each wrong password. Nothing is locked.
Many of these lines mean that someone is guessing, or that a backend has an old password.

### Adding a colleague

1. Generate a password: `openssl rand -hex 20`.
2. Open `https://acc.operaton.open-regels.nl/operaton/app/admin/` and sign in as `demo` or as another
   member of `operaton-admin`.
3. Under Users, add the user. The id may only hold letters and digits.
4. Add the user to the group `operaton-admin`. That gives every right; without a group the account
   can do nothing.
5. Hand over the password through a password manager. Do not write the name or the id in this
   repository or in an issue.

When someone leaves, delete the user in the same place.

### Changing a password

First: put the new value in the password file, with an editor. Make it with `openssl rand -hex 20`.
`owner.sh` accepts only letters and digits, at least 32. When the file was deleted, make it again
with the five `NAME=value` lines from where the passwords are kept.

```sh
# Your machine, in ~/opacc
F=~/opacc/passwords
OWNER=<your checkout>/deployment/operaton-acc/owner.sh
```

"The Admin app" below is `https://acc.operaton.open-regels.nl/operaton/app/admin/`: Users, the
account, change its password. It asks for your own password too.

Restoring a dump brings back the passwords of that moment.

Did you stop one of the steps below halfway? Run it again, and check that no file `value` or
`new.json` is left in `~/opacc`: it holds a password.

#### demo

1. Change it in the Admin app.
2. Tell whoever runs scripts or the e2e suite as `demo`.

Leave `/opt/operaton-acc/.env` as it is. The engine reads the password there only when it creates
its database.

#### rbaBackendAcc and ldeBackendAcc

The backend cannot reach the engine between the two steps, so do them right after each other.

1. Change it in the Admin app.
2. Give it to the backend, which restarts: `bash "$OWNER" switch rba "$F"` or
   `bash "$OWNER" switch lde "$F"`.

`switch` may note that the present settings are neither the recorded nor the new ones. That is
expected here. It refuses once the `before` file is deleted. Then set it yourself:

```sh
# Your machine, in ~/opacc. For LDE: PW_LDEBACKENDACC, RONL-Preproduction,
# ronl-linkeddata-backend-acc
APP=(--subscription 'PDR - C1380' -g rg-ronl-acc -n ronl-business-api-acc)
( set -e
  umask 077
  trap 'rm -f new.json' EXIT
  value=$(sed -n 's/^PW_RBABACKENDACC=//p' "$F" | tr -d '\r')
  : "${value:?not in the password file}"
  printf '{"OPERATON_PASSWORD": "%s"}\n' "$value" > new.json
  az webapp config appsettings set "${APP[@]}" --settings @new.json --output none
  az webapp restart "${APP[@]}" )
```

#### publicReader

1. Change it in the Admin app. The public paths answer 401 until step 3 is done.
2. Write the new login on the VM. Save this block as `reader.sh`:

```sh
# VM, as root, with PUBLIC_READER_PASSWORD in the environment
set -eu
: "${PUBLIC_READER_PASSWORD:?is empty}"
umask 077
cd /etc/caddy/sites.d/operaton-acc
t=$(printf 'publicReader:%s' "$PUBLIC_READER_PASSWORD" | base64 | tr -d '\n')
printf 'header_up Authorization "Basic %s"\n' "$t" > .reader.new
mv -f .reader.new public-reader
```

```sh
# Your machine, in ~/opacc
(umask 077 && sed -n 's/^PUBLIC_READER_PASSWORD=//p' "$F" | tr -d '\r\n' > value)
vm_run reader.sh PUBLIC_READER_PASSWORD=@value
rm value
```

3. Run the [site block](#putting-the-site-on-the-vm). It validates, reloads, and checks that the
   public paths answer 200.
4. `bash "$OWNER" check "$F"`.

#### The database password

1. Write the [hold file](#hold-hands-off).
2. Save this block as `db.sh`. It restarts the engine and PostgreSQL:

```sh
# VM, as root, with OPERATON_DB_PASSWORD in the environment
set -eu
: "${OPERATON_DB_PASSWORD:?is empty}"
umask 077
cd /opt/operaton-acc
printf "alter user operaton password '%s';\n" "$OPERATON_DB_PASSWORD" |
  docker exec -i operaton-acc-postgres psql -U operaton -d operaton -q -v ON_ERROR_STOP=1
{ grep -v '^OPERATON_DB_PASSWORD=' .env
  printf 'OPERATON_DB_PASSWORD=%s\n' "$OPERATON_DB_PASSWORD"; } > .env.new
chown operaton-acc:operaton-acc .env.new
mv -f .env.new .env
docker compose -p operaton-acc -f current/compose.yml --env-file .env up -d --wait
```

```sh
# Your machine, in ~/opacc
(umask 077 && sed -n 's/^OPERATON_DB_PASSWORD=//p' "$F" | tr -d '\r\n' > value)
vm_run db.sh OPERATON_DB_PASSWORD=@value
rm value
```

If it stops halfway, the engine may not reach its database. Run it again, with the same password.

3. Remove the hold file. The status has to say `running`.

## Going live

Do the steps in this order. Up to step 6, nothing changes for ACC. Steps marked **owner** need the
password file.

You need: the pull request with this directory merged into `acc` (`send` clones `acc` on the VM);
`az`, signed in to "PDR - C1380" and to "Platform Regelbeheer 2025 - C1427"; bash 4 or later; an
up-to-date checkout of `acc`; `vm_run` from
["Running commands on the VM"](#running-commands-on-the-vm); and `jq` and `gh`, signed in to GitHub,
for steps 5, 6, 8 and 10. Git Bash has neither: `winget install jqlang.jq GitHub.cli`, then open a new
terminal.

```sh
# Your machine, in ~/opacc
F=~/opacc/passwords
OWNER=<your checkout>/deployment/operaton-acc/owner.sh
```

**Keep the password file and its `before` files in your own user profile**, never in a repository
or a shared folder. They get mode 0600, but on Windows that does nothing: only the profile protects
them.

**1. Passwords (owner).**

```sh
bash "$OWNER" generate "$F"
bash "$OWNER" send secrets "$F"
```

Expect `Done: secrets.sh succeeded on vm-cprmv-acc.` If it says `already done, nothing changed`, an
earlier run had finished. The same file is used for `send accounts` in step 3: do not generate a new
one in between.

**2. The reconciler.** First with the hold file, so it only reports:

```sh
# VM, as root
echo 'install: first look (#547)' > /opt/operaton-acc/hold
```

Then the [install block](#installing-or-updating-the-reconciler). It has to show `600 operaton-acc`
for `.env`. After two minutes:

```sh
# VM, as root
jq '{state, hold_reason, target, reconciler}' \
  /etc/caddy/sites.d/operaton-acc/status/deploy-status.json
docker ps --format '{{.Names}}: {{.Status}}'
free -m
```

Expect `held`, a `target`, and `matches_repo` `true`. Note how long CPRMV and Keycloak have been up.
Then let it start the engine:

```sh
# VM, as root
rm -f /opt/operaton-acc/hold
systemctl start operaton-acc-reconcile.service    # waits until the run is over
jq '{state, warning, running, last_attempt}' \
  /etc/caddy/sites.d/operaton-acc/status/deploy-status.json
docker ps --format '{{.Names}}: {{.Status}}'
free -m
```

Expect `running`. CPRMV and Keycloak must not have restarted, and there must be memory left.

`failed`? Then read `journalctl -u operaton-acc-reconcile.service -n 50 --no-pager` and
`docker logs --tail 50 operaton-acc`. If the cause is on the VM (a slow start, no `edge` network, port 8082
taken, too little memory), fix it and [retry](#retry-and-adopt) the `target` release. Only a fault in the
release itself needs a new commit.

**3. Accounts (owner).**

```sh
bash "$OWNER" send accounts "$F"
```

Expect `provision-accounts: done` in the output, and `Done: accounts.sh succeeded on vm-cprmv-acc.`

**4. DNS and the site.**

```sh
# Your machine
SUB='Platform Regelbeheer 2025 - C1427'
ZONE=(--subscription "$SUB" -g RG_PlatformRegelbeheer2025 -z open-regels.nl)
IP=$(az vm show -d --subscription "$SUB" -g RG-CPRMV-ACC -n vm-cprmv-acc \
  --query publicIps -o tsv | tr -d '\r')
[ -n "$IP" ] &&
  az network dns record-set a create "${ZONE[@]}" -n acc.operaton --ttl 3600 --output none &&
  az network dns record-set a add-record "${ZONE[@]}" -n acc.operaton \
    --ipv4-address "$IP" --output none || echo 'NOT done'
nslookup acc.operaton.open-regels.nl 1.1.1.1
```

When the name resolves to the VM, run the [site block](#putting-the-site-on-the-vm). The last line
has to be `DONE`. The other two sites on this Caddy still have to answer 200:

```sh
# Your machine
for u in acc.keycloak.open-regels.nl/realms/ronl acc.cprmv.open-regels.nl/health; do
  curl -s -o /dev/null -w "$u %{http_code}\n" "https://$u"
done
```

**5. From outside (owner).**

```sh
bash "$OWNER" check "$F"
A=https://acc.operaton.open-regels.nl
curl -s -o /dev/null -w '%{http_code}\n' $A/engine-rest/task/count    # expect 401
curl -s $A/deploy-status.json | jq .state                             # expect "running"
gh workflow run operaton-acc-status.yml -R open-regels/ronl-business-api
```

`check` ends with `Done: all checks as expected.` Also sign in to
`https://acc.operaton.open-regels.nl/operaton/app/cockpit/` as `demo`.

**6. Switch LDE (owner).** Not while a linked-data-explorer merge is being deployed, and merge
nothing there until this step is done. **During `switch` and `back` nobody else changes settings of
the two ACC App Services**: `az` reads all settings and writes them all back, so a change in between
is lost.

```sh
bash "$OWNER" switch lde "$F"
```

- Merge the ttl-editor pull request that changes `VITE_OPERATON_URL` for ACC at the same moment.
- Publish `examples/organizations/toeslagen/resultaat_zorgtoeslag_operaton_compat.dmn` from
  ttl-editor on ACC. Until then the fixture sync says `failed`.
- Wait until it says `in-sync`, at most 15 minutes:

```sh
# Your machine
curl -s https://acc.backend.linkeddata.open-regels.nl/v1/health |
  jq '{uptime, e2eFixtures}'
```

**7. The rest of the processes.** Merge the linked-data-explorer pull request with the nine RIP
fixtures, and wait for `in-sync` again. Then deploy by hand, once, what the design lists under
"What is deployed on it": three processes with their decisions through the LDE Modeler, and the
published decisions through ttl-editor.

**8. Switch RBA (owner).**

```sh
bash "$OWNER" switch rba "$F"
curl -s https://acc.api.open-regels.nl/v1/health |
  jq '.data | {uptime, operaton: .dependencies.operaton}'
```

The uptime has started again. Sign in on ACC: the Infra-board shows twelve deployed phases.

**9. The e2e suite (owner).** Merge this repository's follow-up pull request for the new engine
first. Then, in the checkout:

```sh
# Your machine, in the repository
FRONTEND_URL=https://acc.mijn.open-regels.nl BACKEND_URL=https://acc.api.open-regels.nl \
  KEYCLOAK_URL=https://acc.keycloak.open-regels.nl \
  OPERATON_URL=https://acc.operaton.open-regels.nl/engine-rest OPERATON_USERNAME=demo \
  OPERATON_PASSWORD="$(sed -n 's/^OPERATON_ADMIN_PASSWORD=//p' "$F" | tr -d '\r')" \
  npm run test:e2e --workspace=@ronl/frontend
```

**10. Close (owner).**

- Check that nothing from ACC was deployed on the old engine since the switch:

```sh
# Your machine
O=https://operaton.open-regels.nl/engine-rest/deployment
curl -s "$O?sortBy=deploymentTime&sortOrder=desc&maxResults=5" |
  jq -r '.[] | "\(.deploymentTime) \(.name)"'
```

- Store the five passwords in a password manager, then delete the password file.
- Keep the two `before` files as long as you may want to go back. They hold the **old** password.
  Then delete them too.
- Update the issues #547 and #585, and linked-data-explorer#263. Switching off the two ACC accounts
  on the old engine is a separate decision.

## Going back to the old engine

Possible as long as the `before` files exist, next to the password file. The password file itself
is not needed, but `F` has to be its path. RBA goes first:

```sh
# Your machine, in ~/opacc
bash "$OWNER" back rba "$F"
bash "$OWNER" back lde "$F"
```

Both backends restart with their recorded settings. Revert the ttl-editor pull request at the same
time, and this repository's follow-up pull request if it was merged.

**`back lde --rip-merged`** leaves the fixture sync off. Use it when the nine RIP fixtures are
merged in linked-data-explorer and you do not want the sync to deploy on the old engine:

```sh
bash "$OWNER" back lde --rip-merged "$F"
```

The old engine already has the RIP processes. Without the option, the sync may add its own copy of
each as a newer version. Cases started on the new engine are not visible on the old one.

If `switch` or `back` stops halfway, it says what may have changed. Repeat the same command.

## Changing things later

| What                        | How                                                                                                               |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `compose.yml`               | merge into `acc`; the reconciler deploys it within minutes. The engine restarts                                   |
| Operaton, PostgreSQL        | [Upgrading](#upgrading)                                                                                           |
| the site, `security.txt`    | merge into `acc`, then the [site block](#putting-the-site-on-the-vm)                                              |
| the reconciler, its units   | merge into `acc`, then the [install block](#installing-or-updating-the-reconciler)                                |
| the rules for who sees what | in `deployment/vm/caddy/operaton-engine-rest.caddy` **and** in `operaton-acc.caddy`: the harness holds them equal |

## Tests

CI runs all of them: `.github/workflows/operaton-acc-site.yml` and `operaton-acc-status.yml`. From
the root of the repository:

```sh
node --test scripts/check-operaton-acc-status.test.mjs
node --test deployment/operaton-acc/test/compose.test.mjs
node --test deployment/operaton-acc/test/workflow.test.mjs
bats deployment/operaton-acc/reconciler/test deployment/operaton-acc/test   # as root; v1.14.0
```

The harness runs the site file in front of a real engine. It needs a checkout of
`open-regels/cprmv`, branch `acc`. In Git Bash, put `MSYS_NO_PATHCONV=1` before
the `sh` of the second line, and only there: `check-site.sh` fails with it. The checkout is then a
Windows path (`C:/...`).

```sh
T=deployment/operaton-acc/test
sh $T/validate-with-cprmv.sh <cprmv checkout>
export CADDY_IMAGE=<the caddy_image that command printed>
docker compose -p opacc -f $T/docker-compose.yml up -d
sh $T/check-site.sh
docker compose -p opacc -f $T/docker-compose.yml down -v
```
