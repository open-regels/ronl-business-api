# The E2E gate (#265)

## Intent

On 28 September 26 of the 28 frontend E2E tests against ACC were failing, and had been for weeks: nothing ran the suite unless someone remembered to. This makes the suite a required check on every pull request into `acc`, run on a stack the job starts itself, so that every image published from `acc` (#553) has passed it. Decided on #265 on 17 December 2026: the gate builds what the pull request changed and takes the unchanged side from its `acc` image; one Keycloak realm, RBA's, with LDE's CI parts added (linked-data-explorer#470); required from the start (owner, 17 December 2026).

## Goals

- **A workflow `.github/workflows/e2e.yml`, job `E2E`,** on every pull request into `acc`. It is a required check on `acc`'s ruleset (`acc supply-chain gate`, 21741898), next to `audit`, `scan`, `build` and the deploy jobs.
- **Change-aware:**

  | The pull request changes                                                                                                                          | Frontend under test                               | Backend under test                               |
  | ------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- | ------------------------------------------------ |
  | `packages/frontend` or `packages/pa-cockpit` only                                                                                                 | built from the pull request                       | `ghcr.io/open-regels/rba-backend:acc`, by digest |
  | `packages/backend` only                                                                                                                           | `ghcr.io/open-regels/rba-frontend:acc`, by digest | built from the pull request                      |
  | both, or `packages/shared`, the root `package.json`, `package-lock.json`, `.dockerignore`, either Dockerfile, `config/keycloak/` or this workflow | built from the pull request                       | built from the pull request                      |
  | none of these                                                                                                                                     | not started: the job passes at once               |                                                  |

  The `acc` tag is resolved to a digest at the start of the run, and the digests under test are written to the job summary.

- **What is built is the image,** with the Dockerfiles of #553, so the gate tests what `images.yml` publishes.
- **The stack, on the runner's host network,** at the addresses the suite uses locally, so it runs as a local target (`isLocalTarget`: fixture process keys, the LDE precondition):
  - LDE's stack action (`open-regels/linked-data-explorer/.github/actions/lde-stack@261d9731ef0f12105ad85380c79e17a099893446`) with `realm: config/keycloak/ronl-realm.json`, `origins: http://localhost:5173`, `postgres: "true"`, `backend: "true"`: Keycloak on 8080, Operaton on 8081, the LDE backend (its stable image, the action's default) on 3001.
  - Postgres for RBA (database, audit log, PA tables) on 5433 and Redis on 6379, at the digests RBA's `docker-compose.yml` pins, pulled through the same mirrors as the smoke tests.
  - The RBA backend on 3002, `--network host`, with every external integration stubbed or off: `VALIDSIGN_STUB_MODE`, `EDOCS_STUB_MODE`, `DOCCLE_STUB_MODE`, `LLM_STUB_ENABLED`, `MCP_ENABLED=false`, a placeholder `ANTHROPIC_API_KEY`, `LDE_API_URL=http://localhost:3001/v1`, Keycloak and `JWT_ISSUER` at `http://localhost:8080/realms/ronl`, `CORS_ORIGIN=http://localhost:5173`.
  - The RBA frontend on 5173 (`serve.mjs --port 5173`), `--network host`, with `API_URL=http://localhost:3002`, `KEYCLOAK_URL=http://localhost:8080`, `LDE_API_URL=http://localhost:3001/v1`.
- **The process bundle** is deployed with `npm run e2e:deploy-fixtures` through the action's LDE backend, as the `lde-e2e` user the action outputs, from a checkout of linked-data-explorer at the action's commit (`LDE_PATH`).
- **The run:** Chromium installed, then `npm run test:e2e --workspace=@ronl/frontend` with `CI=true` (the config's two retries). The Playwright report and the containers' logs are uploaded as an artifact when the run fails.
- The required check is added to the `acc` ruleset only with the owner's yes at that moment, after the job has passed on this pull request.

## Non-goals

- Pull requests into `main`: the promotion carries what passed on `acc`.
- Any change to what a spec asserts, or to the specs' selection: all of them run, the writing journeys included, because the engine and data are thrown away.
- ACC, operaton.open-regels.nl or any other shared tier: never a target of the gate.
- Publishing from the gate. `images.yml` stays the publisher.

## Anti-goals

- A run that reaches anything outside the runner: ValidSign, eDOCS, Doccle, an LLM, the CPRMV, ACC.
- A pull request that touches neither side being blocked, or kept waiting on a stack it does not need.
- A failure whose cause is only in a container log that is not uploaded.

## Approaches

The approach was decided on #265 (the change-aware gate on the job's own stack, against `acc` images rather than `stable`, a preview or ACC). For the stack itself:

- **Chosen: LDE's stack action, plus RBA's own Postgres, Redis, backend and frontend as containers.** One Keycloak, one Operaton, the action's pins and failure logs.
- RBA's `docker-compose.yml` in the job: it starts the engine with authentication and the local users of #415, a second Keycloak setup, and no LDE backend.
- The dev servers (`npm run dev`) in the job, as pa-demo does: tests source, not the images that are published.

## Settled during the builder check

- **The required check never waits on a filter.** The workflow has no `paths:` trigger: it runs on every pull request into `acc` and decides inside the job, so `E2E` always reports.
- **The fixtures need ttl-editor too.** LDE's `deploy-e2e-fixtures.mjs` reads the zorgtoeslag decision from `TTL_EDITOR_REPO`. The job checks out `open-regels/ttl-editor` at a pinned commit, as LDE's own `e2e.yml` does, next to linked-data-explorer at the action's commit; both with `persist-credentials: false`. (Builder's call.)
- **The LDE backend stays the action's default** (the stable image) while the fixtures come from the action's commit: the same pairing LDE's own TTL journeys run, and the fixtures go through the backend's published API. (Builder's call.)
- **The unchanged side** is the `acc` tag of the moment, which lags a merge by the length of the `images.yml` run: accepted on #265. Both `acc` tags exist (published from `0036b94`, #558) and both packages are public, so pulling needs no login. A missing tag fails the job, naming it; there is no fallback to building.
- **RBA's Postgres** is one container with database `audit_logs` and user `audit_user`, as the smoke test of #553 starts it; the backend creates its tables at start-up. No init SQL is mounted. (Builder's call.)
- **The realm** is the one local development uses, with the same audience and `test-*` users the suite signs in as locally. The first run of the job on its own pull request is the proof; ports on this machine are taken by the owner's stack, so there is no local dry run. (Builder's call.)
- **The HTML reporter** does not try to open a browser in CI (`open: 'never'` when `CI` is set). (Builder's call.)

## Left to the builder

- The exact path filter, shared with the job summary.
- How the images are built (buildx with the GitHub Actions cache, as `images.yml`), and the timeout of each wait.
- The backend's remaining settings, taken from `.env.example` and the smoke test of #553.
- Where the stack's start-up lives: in the workflow, or in a script under `scripts/` that can also be read and run by hand.
- What a first run shows about the accessibility baseline on Keycloak's default form; a spec found to need the deployed tier is reported to the owner, not skipped.
