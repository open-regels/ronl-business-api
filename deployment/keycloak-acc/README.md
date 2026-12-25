# ACC Keycloak on vm-cprmv-acc

ACC Keycloak (`acc.keycloak.open-regels.nl`, Keycloak 23, realm `ronl`) runs on `vm-cprmv-acc`,
next to ACC CPRMV, behind CPRMV's Caddy. This directory holds what goes on the VM, and this
README is its runbook: the reconciler that deploys it (#578 Phase 2, #196), and the record of
the move from the old VM `RONL-Operaton` (#434, tracking #578). Designs:
`docs/superpowers/specs/2026-12-22-keycloak-acc-move-design.md` and
`docs/superpowers/specs/2026-12-22-keycloak-acc-reconciler-design.md`.

| In this repository          | On the VM                                                   | Placed by      | What                                 |
| --------------------------- | ----------------------------------------------------------- | -------------- | ------------------------------------ |
| `compose.yml`               | `/opt/keycloak-acc/releases/<release>/compose.yml`          | the reconciler | Keycloak and its PostgreSQL          |
| `keycloak-themes/ronl/`     | `/opt/keycloak-acc/themes/ronl/`                            | the reconciler | the login theme                      |
| `.env.example`              | `/opt/keycloak-acc/.env` (mode 0600)                        | hand           | the two passwords                    |
| `keycloak-acc.caddy`        | `/etc/caddy/sites.d/keycloak-acc.caddy`                     | hand           | the site, with the admin gate (#551) |
| `reconciler/`               | `/usr/local/lib/keycloak-acc/`, `/etc/systemd/system/`      | `install.sh`   | the reconciler and its timer         |
| `test/`, `reconciler/test/` | (not on the VM)                                             |                | the harness, the tests, the CI check |
| (VM only)                   | `/etc/caddy/sites.d/keycloak-acc/admin-allow`               | hand           | the admin allowlist                  |
| (VM only)                   | `/etc/caddy/sites.d/keycloak-acc/static/`                   | hand           | `security.txt` and `gpg.asc`         |
| (VM only)                   | `/etc/caddy/sites.d/keycloak-acc/status/deploy-status.json` | the reconciler | the public status                    |
| (VM only)                   | `/opt/keycloak-acc/backups/`                                | the reconciler | dumps, the newest five               |

CPRMV's Caddy (container `cprmv-acc-caddy-1`) imports `/etc/caddy/sites.d/*.caddy` and reaches
Keycloak as `keycloak-acc:8080` on the Docker network `edge` (cprmv#106). Keycloak also listens
on `127.0.0.1:8081` on the VM, for checks over an SSH tunnel.

## The admin gate

The admin console, the admin API and the `master` realm answer only to the addresses in
`/etc/caddy/sites.d/keycloak-acc/admin-allow`, a file of one line:

```
remote_ip 198.51.100.7 203.0.113.0/24
```

Everyone else gets 403; paths with a `;` get 400 from everyone. With the file missing or empty,
nobody gets in: the gate fails closed. Sign-in to `ronl` is never gated.

`acc.keycloak` has only an A record, so clients reach it over **IPv4**, and the list must hold
your IPv4 address. A tool that answers over IPv6 shows another address: on 22 December 2026 the
list held the owner's IPv6 address and the admin console answered 403.

**Validate before every reload.** An invalid entry passes `caddy adapt` but fails
`caddy validate`, and a reload with it would fail. On the new VM:

```sh
sudo docker exec cprmv-acc-caddy-1 caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
sudo docker exec cprmv-acc-caddy-1 caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile
```

Scripts that use the admin API through `https://acc.keycloak.open-regels.nl` (for instance
`scripts/keycloak-add-entra-idp.sh`) only work from an address on the list.

## Getting onto the VMs

**New VM**, with your Entra account (the role "Virtual Machine Administrator Login" gives sudo):

```sh
# Owner's machine
az ssh vm --resource-group RG-CPRMV-ACC --name vm-cprmv-acc
```

For `scp` and tunnels, write an SSH config once per hour (the certificate in it expires):

```sh
# Owner's machine
az ssh config --file ~/.ssh/az-cprmv-acc --resource-group RG-CPRMV-ACC --name vm-cprmv-acc --overwrite
grep '^Host ' ~/.ssh/az-cprmv-acc     # the host names it defines; NEW below is the first one
NEW=<host name from that line>
```

**Old VM**, as before: `ssh <you>@<old VM>`. Its address, if needed:
`az vm list -d --subscription "PDR - C1380" --query "[?name=='RONL-Operaton'].publicIps" -o tsv`.

On the old VM the ACC project is in `~/keycloak/acc`, with containers `keycloak-acc` and
`keycloak-postgres-acc`. On the new VM the containers are `keycloak-acc` and
`keycloak-acc-postgres`.

## The reconciler

A merge into `acc` that changes `deployment/keycloak-acc/compose.yml` or `keycloak-themes/ronl/`
runs on the VM within a few minutes, without anyone logging in. A systemd timer runs
`/usr/local/lib/keycloak-acc/reconcile.sh` every 2 minutes as the system user `keycloak-acc`. It
fetches `acc` from GitHub (nothing connects in), and deploys when the **release** changed: the
content of those two, not the commit. Any other merge changes nothing on the VM.

- **Theme only**, while Keycloak runs `start-dev`: the theme is swapped in place. No restart,
  nobody signed out.
- **`compose.yml` changed** (or the theme, once Keycloak runs `start`): a dump of the database
  into `/opt/keycloak-acc/backups/` first, then `docker compose up -d --wait`. If Keycloak is
  recreated, **everyone is signed out of ACC**. If the dump fails, nothing is deployed.
- **Verification**: both services healthy, the discovery document names issuer
  `https://acc.keycloak.open-regels.nl/realms/ronl`, and the theme has `login/theme.properties`.
- **A failed deploy** puts back the release that ran before, but only when the Keycloak image
  is identical and PostgreSQL stays on the same major version. After any other image change,
  Keycloak may have migrated the database, so it restores nothing and writes the hold file
  itself (below).
- **It never touches CPRMV**, the site file or the allowlist. Those stay manual.

### The status

```sh
# Owner's machine
curl -s https://acc.keycloak.open-regels.nl/deploy-status.json | jq
```

`.github/workflows/keycloak-acc-status.yml` reads it daily and opens an issue when something is
off. On the VM: `sudo journalctl -u keycloak-acc-reconcile.service -n 50`.

| `state`                        | Meaning                                                                                                        | What to do                                                                |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| `running`                      | the release `acc` defines runs and is healthy                                                                  | nothing                                                                   |
| `waiting`                      | nothing deployed yet, or a fetch, a pull or the Docker daemon failed; retried every run                        | read `warning`                                                            |
| `failed`                       | `acc`'s release failed; `last_attempt` says how; it is not retried                                             | fix it in a new commit, or fix the VM and **retry** (below)               |
| `failed`, `reapply-failed`     | the running release turned unhealthy and re-applying it failed; it is tried again every run, never rolled back | read the journal; the cause is usually on the VM (disk, Docker, `.env`)   |
| `failed`, a theme change waits | the running release is unhealthy, so a theme change waits for it                                               | as `reapply-failed`                                                       |
| `failed`, with the hold file   | it failed after an image change; nothing restored                                                              | **Recovering after an image change** (below)                              |
| `broken`                       | the deploy failed and so did the restore; nothing is known to run                                              | look at `docker compose ps` and the logs; restore by hand, then **adopt** |
| `held`                         | the hold file exists; the reconciler deploys and restores nothing                                              | finish the manual work, then remove the file                              |

### Hands off: the hold file

Before any manual work on Keycloak or its database (a restore, #566's upgrade steps):

```sh
# New VM
echo 'manual work: <what, with an issue number>' | sudo tee /opt/keycloak-acc/hold
# ... the work ...
sudo rm /opt/keycloak-acc/hold
```

While the file exists a run only fetches and writes the status, with state `held` and the
file's first line as `hold_reason`. That line is **public** (it is in `deploy-status.json`):
an issue number, no names or addresses. A run already busy finishes first:
`systemctl is-active keycloak-acc-reconcile.service` says `inactive` when none is.

### Retry and adopt

Both run as the reconciler's user, so its lock keeps them apart from the timer. When a run is
busy they wait up to five minutes for it, and otherwise stop with `a run is busy` and exit 1:
nothing happened, run them again.

```sh
# New VM
R=/usr/local/lib/keycloak-acc/reconcile.sh
sudo -u keycloak-acc $R retry <release>   # take it off the failed list; the next run tries it again
sudo -u keycloak-acc $R adopt <release>   # record that <release>, brought up by hand, runs
```

`adopt` checks the release is healthy first, and refuses otherwise. Both take a release id from
the status. As long as `acc` still defines a failed release, the status says `failed` after an
adopt, with the adopted release under `running`; a new commit, or a retry, ends that.

### Recovering after an image change

The status says `failed`, `running` is `null`, `previous` names the release that ran before,
and the hold file names the dump taken just before the attempt. The new Keycloak may already
have migrated the database, so the reconciler now refuses any release with other images than
the failed one (its `warning` says so), until a release is adopted or deployed:

```sh
# New VM
sudo cat /opt/keycloak-acc/hold
sudo ls -l /opt/keycloak-acc/backups /opt/keycloak-acc/releases
```

Then either:

- **Forward**: fix the cause in a new commit that **keeps the new images** (for instance a
  setting), then `sudo rm /opt/keycloak-acc/hold`. The next run deploys it, with a new dump.
  **Never go back by reverting the image change in `acc`**: that would start the old Keycloak
  on a database the new one may have migrated. The reconciler refuses it; going back is the
  next procedure.
- **Back**: restore the dump with the previous release. Keycloak stays stopped while the
  database is replaced:

```sh
# New VM
P=<previous release>
D=<the dump the hold file names>
C="sudo docker compose -p keycloak-acc -f /opt/keycloak-acc/releases/$P/compose.yml --env-file /opt/keycloak-acc/.env"
$C stop keycloak-acc
$C up -d --wait keycloak-acc-postgres
sudo docker exec keycloak-acc-postgres dropdb -U keycloak --force keycloak
sudo docker exec keycloak-acc-postgres createdb -U keycloak keycloak
sudo cat "/opt/keycloak-acc/backups/$D" | sudo docker exec -i keycloak-acc-postgres \
  pg_restore -U keycloak -d keycloak --no-owner --role=keycloak --no-privileges --single-transaction --exit-on-error
$C up -d --wait
sudo -u keycloak-acc /usr/local/lib/keycloak-acc/reconcile.sh adopt "$P"
sudo rm /opt/keycloak-acc/hold
```

Check sign-in, as under "Checks after the switch". Then revert the failed change in `acc`: its
release is the adopted one, so nothing more happens on the VM.

### Installing it

Done once; running `install.sh` again later updates the reconciler (the status's
`reconciler.matches_repo` is `false` when the installed copy is behind `acc`'s). On the first
run the reconciler takes over the Keycloak that runs now: same `compose.yml` content, same
compose project, so compose should recreate nothing; if it does, everyone is signed out once.

**R1. The site file**, which now serves `/deploy-status.json`. As under "Changing things later":

```sh
# Owner's machine, in this repository on an up-to-date acc
scp -F ~/.ssh/az-cprmv-acc deployment/keycloak-acc/keycloak-acc.caddy "$NEW":/tmp/
# New VM
sudo install -m 0644 /tmp/keycloak-acc.caddy /etc/caddy/sites.d/keycloak-acc.caddy && rm /tmp/keycloak-acc.caddy
sudo docker exec cprmv-acc-caddy-1 caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
sudo docker exec cprmv-acc-caddy-1 caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile
```

**R2. Hold**, so the first run only reports what it would do:

```sh
# New VM
echo 'install: first look' | sudo tee /opt/keycloak-acc/hold
```

**R3. Install** from a fresh clone of `acc`:

```sh
# New VM
git clone -q --depth 1 -b acc https://github.com/open-regels/ronl-business-api.git /tmp/rba
sudo sh /tmp/rba/deployment/keycloak-acc/reconciler/install.sh
rm -rf /tmp/rba
```

**R4. Read the status** after a minute or two: `state` `held`, `target.release` and
`target.commit` filled in, `reconciler.matches_repo` `true`.

```sh
# Owner's machine
curl -s https://acc.keycloak.open-regels.nl/deploy-status.json | jq '{state, hold_reason, target, reconciler}'
```

**R5. Let it take over**: remove the hold file and follow the next run.

```sh
# New VM
sudo rm /opt/keycloak-acc/hold
sudo systemctl start keycloak-acc-reconcile.service    # or wait for the timer
sudo journalctl -u keycloak-acc-reconcile.service -n 20
sudo ls -l /opt/keycloak-acc/backups                   # the dump of this first run
```

The status should then say `running`, with the image digests under `running.images`. Check
sign-in, as under "Checks after the switch".

**R6. One source**: the compose file placed by hand in P3 is no longer used.

```sh
# New VM
sudo rm /opt/keycloak-acc/compose.yml
```

**R7. The repository secrets** `KEYCLOAK_VM_HOST`, `KEYCLOAK_VM_USER` and `KEYCLOAK_VM_SSH_KEY`
are not used by any workflow (#196). Delete them:

```sh
# Owner's machine
gh secret list | grep KEYCLOAK_VM_
gh secret delete KEYCLOAK_VM_HOST && gh secret delete KEYCLOAK_VM_USER && gh secret delete KEYCLOAK_VM_SSH_KEY
```

**R8. Run the daily check** once by hand; it closes the issue it may have opened before the
install:

```sh
# Owner's machine
gh workflow run keycloak-acc-status.yml
```

## The move

ACC does not have to stay available (owner, 22 December 2026): the cut-over can happen at any
time. What matters is the order: the database is copied and compared **before** DNS moves, and
Caddy loads the site **after** DNS moves, so its first certificate request does not fail.

### What runs on the old VM now

Read on 22 December 2026 (#578):

- image `quay.io/keycloak/keycloak:23.0@sha256:14e99d6f5dd0516a5bdc82537b732cb85469ecdb15ad7fe5f11ff67521544db8`,
  the digest `compose.yml` pins;
- environment and mounts as in `deployment/vm/keycloak/acc/docker-compose.yml`;
- **dropped**: the mounted `ronl-realm.json` and `--import-realm` (the realm comes from the dump),
  and the network `npm-network` (old VM only).

### Preparation

Nothing here touches the running ACC. It can be done days ahead.

**P1. Compare the theme.** The VM gets a copy of `keycloak-themes/ronl`; check whether the old VM
runs the same one (#497 changed `login.ftl`):

```sh
# Old VM
cd /opt/keycloak/themes && find ronl -type f | sort | xargs sha256sum
# Owner's machine, in this repository on an up-to-date acc
cd keycloak-themes && find ronl -type f | sort | xargs sha256sum
```

The repository's copy is the one that goes on the new VM; a difference only means the old VM ran
an older theme.

**P2. Copy the files to the new VM.**

```sh
# Owner's machine, in this repository
tar -C keycloak-themes -czf /tmp/ronl-theme.tgz ronl
scp -F ~/.ssh/az-cprmv-acc \
  deployment/keycloak-acc/compose.yml deployment/keycloak-acc/keycloak-acc.caddy \
  deployment/vm/caddy/static/keycloak/acc/.well-known/security.txt \
  deployment/vm/caddy/static/gpg.asc /tmp/ronl-theme.tgz "$NEW":/tmp/
```

**P3. Place them.** `sites.d` must hold nothing yet (cprmv#106 created it empty). The site file
goes in **under a name the glob does not match**, so Caddy does not load it yet.

```sh
# New VM
sudo ls -A /etc/caddy/sites.d                     # expect no output
sudo install -d -m 0755 /opt/keycloak-acc /opt/keycloak-acc/themes
sudo install -m 0644 /tmp/compose.yml /opt/keycloak-acc/compose.yml
sudo tar -C /opt/keycloak-acc/themes -xzf /tmp/ronl-theme.tgz
sudo install -d -m 0755 /etc/caddy/sites.d/keycloak-acc/static/.well-known
sudo install -m 0644 /tmp/security.txt /etc/caddy/sites.d/keycloak-acc/static/.well-known/security.txt
sudo install -m 0644 /tmp/gpg.asc /etc/caddy/sites.d/keycloak-acc/static/gpg.asc
sudo install -m 0644 /tmp/keycloak-acc.caddy /etc/caddy/sites.d/keycloak-acc/keycloak-acc.caddy.pending
rm /tmp/compose.yml /tmp/ronl-theme.tgz /tmp/security.txt /tmp/gpg.asc /tmp/keycloak-acc.caddy
```

**P4. The allowlist**, with the IPv4 address you administer from (the site has no IPv6
address, see "The admin gate"). An IPv6 address may be added after it, for the day it gets one:

```sh
# Owner's machine
curl -s -4 https://ifconfig.me; echo
# New VM
echo 'remote_ip <your IPv4 address>' | sudo tee /etc/caddy/sites.d/keycloak-acc/admin-allow
```

**P5. The `.env`.** `KEYCLOAK_ADMIN_PASSWORD` is the old VM's value (`~/keycloak/acc/.env`
there); `KC_DB_PASSWORD` is new (`openssl rand -base64 32`).

```sh
# New VM
sudo install -m 0600 /dev/null /opt/keycloak-acc/.env
sudo nano /opt/keycloak-acc/.env      # the two lines of .env.example, filled in
```

**P6. Validate the pending site together with CPRMV's Caddyfile**, in CPRMV's Caddy, without
loading it. The throwaway config lives only in the container's `/tmp`.

```sh
# New VM
sudo docker exec cprmv-acc-caddy-1 sh -c 'printf "import /etc/caddy/Caddyfile\nimport /etc/caddy/sites.d/keycloak-acc/keycloak-acc.caddy.pending\n" > /tmp/kc-validate && caddy validate --config /tmp/kc-validate --adapter caddyfile; rc=$?; rm -f /tmp/kc-validate; exit $rc'
```

Expect `Valid configuration`. Do not reload Caddy.

**P7. Start PostgreSQL only**, and confirm the network `edge` exists:

```sh
# New VM
sudo docker network inspect edge --format '{{.Name}}'    # expect: edge
cd /opt/keycloak-acc
sudo docker compose -p keycloak-acc up -d keycloak-acc-postgres
sudo docker compose -p keycloak-acc ps                   # keycloak-acc-postgres healthy
```

**P8. Record the signing keys** the clients know, to compare after the switch:

```sh
# Owner's machine
curl -s https://acc.keycloak.open-regels.nl/realms/ronl/protocol/openid-connect/certs |
  jq -r '.keys[].kid' | sort > /tmp/kids-before.txt; cat /tmp/kids-before.txt
```

### Cut-over

From C1, ACC sign-in is down until C9, and everyone signs in again afterwards (sessions live in
memory).

**C1. Stop Keycloak on the old VM**, leaving its PostgreSQL running:

```sh
# Old VM
docker stop keycloak-acc
```

**C2. Dump the database** and bring it to the new VM through the owner's machine. The dump holds
password hashes and client secrets: it stays in home directories, readable by you alone
(`umask 077`, `chmod 600`), never in a shared `/tmp`, and is deleted at the end (C6).

```sh
# Old VM
(umask 077 && docker exec keycloak-postgres-acc pg_dump -U keycloak -Fc keycloak > ~/keycloak-acc.dump)
ls -l ~/keycloak-acc.dump                      # -rw------- and not empty
# Owner's machine
scp <you>@<old VM>:keycloak-acc.dump ~/keycloak-acc.dump && chmod 600 ~/keycloak-acc.dump
scp -F ~/.ssh/az-cprmv-acc ~/keycloak-acc.dump "$NEW":keycloak-acc.dump
# New VM
chmod 600 ~/keycloak-acc.dump && ls -l ~/keycloak-acc.dump   # -rw-------
```

**C3. Restore it** into the new, still empty database, and start Keycloak:

```sh
# New VM
cd /opt/keycloak-acc
sudo docker exec keycloak-acc-postgres psql -U keycloak -d keycloak -c '\dt'   # expect: Did not find any relations.
sudo docker exec -i keycloak-acc-postgres pg_restore -U keycloak -d keycloak --no-owner --role=keycloak --no-privileges --single-transaction --exit-on-error < ~/keycloak-acc.dump
sudo docker exec keycloak-acc-postgres psql -U keycloak -d keycloak -c 'select count(*) from realm'   # at least 2: master and ronl
sudo docker compose -p keycloak-acc up -d
sudo docker compose -p keycloak-acc ps        # wait until keycloak-acc is healthy
sudo docker logs --tail 20 keycloak-acc       # "Keycloak 23.0... started"
```

Everything in the restored database belongs to `keycloak` (`--no-owner --role=keycloak`), so the
dump's grants are not needed, and `--no-privileges` leaves them out: the old database carried a
default-privileges entry for a role `postgres`, which this PostgreSQL does not have, and on
22 December 2026 the restore stopped on it. `--single-transaction` makes a failed restore leave
nothing behind.

If the restore stops with an error, nothing has been switched: drop the volume
(`sudo docker compose -p keycloak-acc down -v`), find the cause, and start again at P7.

**C4. Start the old Keycloak again, only for the comparison.** The script reads both instances
live. Anything that changed on the old one since the dump (a first Entra sign-in creates a user)
shows as a difference, never as a pass.

```sh
# Old VM
docker start keycloak-acc
```

**C5. Compare.** The new instance through a tunnel; leave the tunnel open in its own terminal.
`ssh -N` runs no command, so terminal 1 shows nothing while the tunnel is open; close it with
Ctrl+C after the comparison.

```sh
# Owner's machine, terminal 1
ssh -F ~/.ssh/az-cprmv-acc -N -L 18081:127.0.0.1:8081 "$NEW"
# Owner's machine, terminal 2, in this repository
OLD_URL=https://acc.keycloak.open-regels.nl NEW_URL=http://127.0.0.1:18081 \
  bash scripts/keycloak-compare-realms.sh
```

Both passwords are asked for; both are the old admin password. Expect
`realm ronl: no differences ... (keys, realm, users)` and exit 0. Exit 1 prints the differences;
exit 2 means a side could not be read. If a user was added on the old side after the dump, stop
the old Keycloak (C1) and repeat C2 to C5 with a fresh dump (drop the new volume first, as in C3).
Any other difference: find the cause before going on; the old database is untouched.

**C6. Stop the old Keycloak again**, and remove the dump copies:

```sh
# Old VM
docker stop keycloak-acc
shred -u ~/keycloak-acc.dump
# New VM
shred -u ~/keycloak-acc.dump
# Owner's machine
shred -u ~/keycloak-acc.dump
```

**C7. Point DNS at the new VM** (owner; zone `open-regels.nl` in resource group
`RG_PlatformRegelbeheer2025`, subscription "Platform Regelbeheer 2025 - C1427"). Old record first
removed, keeping the empty record set, then the new address added:

```sh
# Owner's machine
SUB="Platform Regelbeheer 2025 - C1427"
OLD_IP=$(az network dns record-set a show --subscription "$SUB" -g RG_PlatformRegelbeheer2025 \
  -z open-regels.nl -n acc.keycloak --query 'ARecords[0].ipv4Address' -o tsv)
NEW_IP=$(az vm show -d --subscription "$SUB" -g RG-CPRMV-ACC -n vm-cprmv-acc --query publicIps -o tsv)
echo "$OLD_IP -> $NEW_IP"
az network dns record-set a remove-record --subscription "$SUB" -g RG_PlatformRegelbeheer2025 \
  -z open-regels.nl -n acc.keycloak --ipv4-address "$OLD_IP" --keep-empty-record-set
az network dns record-set a add-record --subscription "$SUB" -g RG_PlatformRegelbeheer2025 \
  -z open-regels.nl -n acc.keycloak --ipv4-address "$NEW_IP"
```

Wait until public resolvers return the new address. The TTL is 3600, so this can take an hour:

```sh
# Owner's machine
dig +short acc.keycloak.open-regels.nl @1.1.1.1; dig +short acc.keycloak.open-regels.nl @8.8.8.8
```

**C8. Load the site**: move the file into the glob, validate, reload. Caddy asks for the
certificate at once.

```sh
# New VM
sudo mv /etc/caddy/sites.d/keycloak-acc/keycloak-acc.caddy.pending /etc/caddy/sites.d/keycloak-acc.caddy
sudo docker exec cprmv-acc-caddy-1 caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
sudo docker exec cprmv-acc-caddy-1 caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile
```

**C9. Wait for the certificate**:

```sh
# Owner's machine
curl -sS -o /dev/null -w '%{http_code}\n' https://acc.keycloak.open-regels.nl/realms/ronl    # expect 200
```

If it does not come within a few minutes, read Caddy's log on the new VM
(`sudo docker logs --since 10m cprmv-acc-caddy-1 2>&1 | grep -i -E 'acc.keycloak|error'`); roll
back only if the cause cannot be fixed.

### Checks after the switch

```sh
# Owner's machine
K=https://acc.keycloak.open-regels.nl
curl -s $K/realms/ronl/.well-known/openid-configuration | jq -r .issuer     # $K/realms/ronl
curl -s $K/realms/ronl/protocol/openid-connect/certs | jq -r '.keys[].kid' | sort |
  diff /tmp/kids-before.txt - && echo 'same kids'
# The login form shows no provider (#497): expect 0
curl -s "$K/realms/ronl/protocol/openid-connect/auth?client_id=account&response_type=code&scope=openid&redirect_uri=$K/realms/ronl/account/" |
  grep -c 'broker/entra-flevoland'
# The gate: 200 from an address on the list; run the same on the old VM for a 403
curl -s -o /dev/null -w '%{http_code}\n' $K/admin/master/console/
# A client-credentials token for each M2M client; the secret is asked for, not typed on the line
for c in operaton-mcp-client edocs-mcp-client copilot-studio-edocs; do
  read -rs -p "secret for $c: " s; echo
  printf '%s' "$s" | curl -s -d grant_type=client_credentials -d client_id=$c \
    --data-urlencode client_secret@- $K/realms/ronl/protocol/openid-connect/token |
    jq -r 'if .access_token then "'$c': token" else "'$c': \(.error)" end'
done
```

In a browser:

- sign in on RBA ACC (`https://acc.mijn.open-regels.nl`) with a password, and as Flevoland
  (`kc_idp_hint=entra-flevoland`); on LDE ACC and ttl-editor ACC; reload (silent sign-in) and
  sign out;

And:

- the ACC e2e suite, including the accessibility scans:
  ```sh
  FRONTEND_URL=https://acc.mijn.open-regels.nl BACKEND_URL=https://acc.api.open-regels.nl \
    KEYCLOAK_URL=https://acc.keycloak.open-regels.nl OPERATON_URL=https://acc.operaton.open-regels.nl/engine-rest \
    npm run test:e2e --workspace=@ronl/frontend
  ```
- the `security.txt` workflow against the live host: `gh workflow run security-txt.yml`, then
  `gh run list --workflow security-txt.yml --limit 1`.

### Rollback

At any point before the cleanup:

```sh
# Owner's machine: DNS back to the old VM (C7 with the two addresses swapped)
# Old VM: its Caddy still has the site and its certificate
docker start keycloak-acc
# New VM: take the site out of the glob, reload, stop Keycloak
sudo mv /etc/caddy/sites.d/keycloak-acc.caddy /etc/caddy/sites.d/keycloak-acc/keycloak-acc.caddy.pending
sudo docker exec cprmv-acc-caddy-1 caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile
sudo docker compose -p keycloak-acc -f /opt/keycloak-acc/compose.yml stop keycloak-acc
```

The old database is the one stopped at C6; anything changed on the new instance after the
switch is lost.

### Cleanup

Done on 22 December 2026, the day of the move; rollback to the old VM is no longer possible:

- On the old VM: `cd ~/keycloak/acc && docker compose down`. The volumes stay until the VM is
  removed, a separate task.
- In this repository: the `acc.keycloak.open-regels.nl` block left
  `deployment/vm/caddy/Caddyfile`, `deployment/vm/keycloak/acc/` went, and
  `deployment/vm/README.md` now covers PROD only. The theme tarball and
  `scripts/deploy-theme-to-acc.sh` were never in the repository (the script is gitignored); a
  local copy of the script targets the old VM and can be deleted.
- #567 closed as superseded, and #551, whose PROD part goes with PROD.

## Changing things later

- **The allowlist**: edit `/etc/caddy/sites.d/keycloak-acc/admin-allow`, then validate and reload
  (above).
- **The site file**: change it here, let CI pass (`.github/workflows/keycloak-acc-site.yml`),
  copy it to `/etc/caddy/sites.d/keycloak-acc.caddy`, validate, reload (R1 above).
- **The theme, `compose.yml`**: merge into `acc`. The reconciler deploys it (above).
- **The secrets in `.env`**: create the hold file, edit `/opt/keycloak-acc/.env`, then bring the
  running release up again with it and remove the hold file:
  `sudo docker compose -p keycloak-acc -f /opt/keycloak-acc/current/compose.yml --env-file /opt/keycloak-acc/.env up -d --wait`.
- **The reconciler**: merge into `acc`, then rerun `install.sh` from a fresh clone (R3).
- **Keycloak itself** (version, settings): #566, through the reconciler, with the hold file for
  any step done by hand.

## Tests

```sh
bats deployment/keycloak-acc/reconciler/test          # bats-core v1.14.0, as CI pins it
node --test scripts/check-keycloak-acc-status.test.mjs
node --test deployment/keycloak-acc/test/compose.test.mjs
sh deployment/keycloak-acc/test/validate-with-cprmv.sh ../cprmv     # a checkout of open-regels/cprmv, acc
export CADDY_IMAGE=<the caddy_image line the previous command prints>
docker compose -p kcacc -f deployment/keycloak-acc/test/docker-compose.yml up -d
sh deployment/keycloak-acc/test/check-site.sh
docker compose -p kcacc -f deployment/keycloak-acc/test/docker-compose.yml down -v
```
