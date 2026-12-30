# The CRM on ACC, deployed by a reconciler

30 December 2026. Decided by the owner: the route, that module and deployment live in this repository,
and the address `acc.crm.open-regels.nl`.

## Intent

ACC gets the CRM at `acc.crm.open-regels.nl`, on `vm-cprmv-acc`, next to ACC CPRMV, Keycloak and
Operaton. It follows the pattern of `deployment/operaton-acc/`: a merge into
`acc` that changes the CRM runs on the VM within minutes, after a back-up, without anyone logging in.

## Does it fit

`vm-cprmv-acc` is a `Standard_B2ms`: 2 vCPU, 8 GB memory, a 30 GB Premium disk, 2 GB swap.

|        | VM now (24 to 30 December)                            | The CRM                                                                            | After                                                             |
| ------ | ----------------------------------------------------- | ---------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| CPU    | 5% on average, 45% at the highest; burst credits full | close to 0% at rest                                                                | fits                                                              |
| Memory | at least 5.3 GiB available                            | about 100 MB at rest plus PostgreSQL; limited to 1.5 GB in all                     | about 2 GB left when Operaton and the CRM both reach their limits |
| Disk   | 21 GB free on 24 December, before Operaton            | 1.1 GB image, twice that during an upgrade; 25 MB of data with the example records | expected to fit; measure first                                    |

Metrics from Azure Monitor; the CRM measured on a developer's machine without load. The free disk
space must be read on the VM before the first deploy. No larger VM is needed for ACC.

## Goals

- The CRM card on ACC's landing page opens this CRM, through ACC's Keycloak.
- What runs is readable from outside, in a public status file.
- No image of our own is deployed: the pinned EspoCRM image runs with IOU's module from the commit.
  `iou-crm` on GHCR stays for "Run IOU yourself".

## Non-goals

- PROD, the Flevoland pilot, Entra ID and real contact data.
- One shared reconciler (#585).

## Anti-goals: a failure even if it works

- Restarting or changing Keycloak, Operaton or CPRMV. Reloading Caddy is a manual, validated step.
- Real personal data before there are scheduled back-ups with a tested restore, and a data processing
  agreement.
- A password in a repository, the status file, a command's output or a chat.

## Design

### What runs

`deployment/crm-acc/compose.yml`, project `crm-acc`:

| Service            | Image                                           | Limits                                                                                    |
| ------------------ | ----------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `crm-acc`          | EspoCRM, the digest in `crm/Dockerfile`         | 768 MB, 1 CPU, at most 10 Apache workers; networks `default` and `edge`; `127.0.0.1:8083` |
| `crm-acc-jobs`     | the same                                        | 384 MB, 0.5 CPU                                                                           |
| `crm-acc-postgres` | `postgres:16-alpine`, the digest already pinned | 384 MB; network `default` only                                                            |

Its own PostgreSQL, for the reasons Operaton has one. Volumes on the OS disk. `start.sh`, the module
and the browser part are mounted read-only from the release. `/opt/crm-acc/.env` (mode 0600, VM only)
holds the database password, the password of `crmadmin` and the client secret, all generated there.

### The reconciler

A copy of Operaton's, with its own user, lock, directories, units and status file. What differs:

- **A release** is `deployment/crm-acc/compose.yml` plus `crm/` (`start.sh`, `module`,
  `client`). A merge that changes neither restarts nothing.
- **Verification**: all services healthy, the settings name IOU's login view, and `/api/v1/Account`
  without a login answers 401.
- **The back-up** before each deploy is the database and the three volumes together: EspoCRM keeps its
  keys and uploaded files in `data`. The newest five are kept.
- **Restore**: the previous release comes back only with the same EspoCRM image and PostgreSQL major.
  After another image, EspoCRM may have changed the database, so a person decides. No downgrades.
  `vm/restore.sh` puts a back-up back; the end-to-end test does so on every change.

### The site

`crm-acc.caddy`, loaded by CPRMV's Caddy: HTTPS, `security.txt`, the status file, and the rest to
`crm-acc:80`. Validated with every other site on that Caddy before a reload, and daily in a workflow.

### Keycloak

`crm/crm-realm.sh` run once against ACC's Keycloak, on the VM: the client `crm`,
the roles `crm-user` and `crm-admin`, the return address `https://acc.mijn.open-regels.nl/flevoland`
(to confirm), and the sign-out report to `http://crm-acc/` over the network `edge`. It changes nothing
that is there. Then the test users get a role.

### The card

`VITE_CRM_URL=https://acc.crm.open-regels.nl` in the frontend's `.env.acceptance`, by pull
request, after the CRM answers. It goes out with the existing frontend workflow. The E2E test that
expects "Vier borden" changes in the same pull request.

## Order

1. Merge the module and the card; no card shows yet.
2. Merge the deployment: compose file, reconciler, site, tests, runbook. Nothing runs yet.
3. On the VM, each step approved first: read the free disk space; secrets; install the reconciler; first
   deploy; check on `127.0.0.1:8083`.
4. DNS record `acc.crm` to the VM; Keycloak client; Caddy site.
5. Sign in, sign out and a refused user, on ACC.
6. The card.

## To check while building

- That the CRM's container reaches `https://acc.keycloak.open-regels.nl` from the VM itself. If not, the
  name is pointed at Caddy inside the network `edge`.
- The memory limits under some load. Checked by `test/end-to-end.sh`: 300 requests, 30 at a time, used
  far less than the limits. The VM itself still has to confirm it.
