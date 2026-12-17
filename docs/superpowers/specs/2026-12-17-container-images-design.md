# RBA as container images on GHCR (#553)

## Intent

RBA publishes its backend and frontend as container images on GHCR, as linked-data-explorer (`lde-backend`, `lde-frontend`) and ttl-editor (`ttl-editor`) already do. Two uses:

- **The change-aware E2E gate (#265)** builds what a pull request changed and takes the unchanged side from its `acc` image, pinned by digest. Without images the gate can only build both, every time.
- **A distribution channel.** An organisation can run RBA from published, provenance-signed images. Azure keeps serving ACC, PROD and the previews; nothing moves.

The images must carry nothing that ties them to open-regels.nl: every address arrives at start-up.

## Goals

- `ghcr.io/open-regels/rba-backend` and `ghcr.io/open-regels/rba-frontend` (names approved 17 December 2026), built and smoke-tested on every pull request into `acc` and `main`, published on every push to `acc` and `main`.
- **Tags:** `sha-<commit>` on every push; `acc` on `acc`, `stable` on `main`; on `main` also the release version (root `package.json`, `YYYY.MM.N`) as a tag and as the OCI label `org.opencontainers.image.version`.
- **Supply chain:** BuildKit SBOM, signed build provenance (`actions/attest-build-provenance`), Docker Hub pulls through `mirror.gcr.io` (linked-data-explorer#459), every base image pinned by digest. Each published image is pulled back by digest and smoke-tested again.
- The settings the backend reads are documented: required, and optional integrations that stay off or stubbed without them.
- `SECURITY-PIPELINE.md` records the images, their base images and the publish job.

## Non-goals

- Moving ACC or PROD to the images.
- Images for `pa-cockpit`, `pa-demo` and `public-site`.
- A compose stack for RBA (in linked-data-explorer's `deploy/compose/` or here).
- The E2E gate itself (#265) and the LDE stack action's `realm` input.
- Tenant landing pages in the frontend image (below).

## Anti-goals

- An image that names an open-regels.nl host anywhere in what it serves.
- A published image that was not smoke-tested by digest, or whose provenance does not verify.
- A second copy of the shared scripts that drifts: `runtime-config.mjs` and `serve.mjs` stay byte copies of ttl-editor's, checked by fingerprint.

## Decisions

| Decision                                    | Choice                                                                                                                                                                                                                                                                                                                  |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Image names                                 | `rba-backend`, `rba-frontend` (owner, 17 December 2026)                                                                                                                                                                                                                                                                 |
| Model                                       | linked-data-explorer's `images.yml`, Dockerfiles and smoke scripts, adapted                                                                                                                                                                                                                                             |
| Tenant pages in the image                   | Not served: `/amsterdam` and the other tenant paths get the root `index.html`. The app still opens the tenant; a shared link shows the generic title. Recorded on #554, to settle with start-up link-preview tags (owner, 17 December 2026)                                                                             |
| Content-Security-Policy                     | None: RBA's Azure frontend sends none today, so the image adds none (no `--headers` module)                                                                                                                                                                                                                             |
| Platform                                    | `linux/amd64` only, as LDE                                                                                                                                                                                                                                                                                              |
| Backend defaults that call our own services | Dropped: `LDE_API_URL` (default `https://acc.backend.linkeddata.open-regels.nl/v1`) becomes required, `CPRMV_URL` (default `https://acc.cprmv.open-regels.nl/mcp/`) becomes required when `CPRMV_MCP_ENABLED` is on. A container without them refuses to start instead of quietly calling ACC (owner, 17 December 2026) |

## Approaches

1. **LDE's pattern, adapted (chosen).** One `images.yml` with a two-image matrix: build and smoke on pull requests, publish and re-smoke by digest on pushes. The backend's production install is staged exactly as `azure-backend-acc.yml` stages it, so the image and the Azure artifact hold the same dependency tree.
2. **Publish from the Azure workflows.** Add an image step to `azure-backend-acc.yml` and `azure-frontend-acc.yml`. Rejected: those workflows are path-filtered, so the `acc` tag would stop naming the branch head, and the image would follow Azure's deploy rules rather than its own.
3. **One image for both.** Rejected: #265 needs to swap one side for the other's `acc` image.

## The backend image

- **Build stage** (`node` from `.nvmrc`, slim, by digest): `npm ci` with every workspace manifest the lockfile names; build `@ronl/shared`, then `@ronl/backend` (`tsc && tsc-alias`; its `prebuild` writes `openapi/openapi.json`).
- **Production dependencies:** the staging of `azure-backend-acc.yml`'s "Prepare deployment package" step, reproduced: root manifest and lockfile, the backend's and shared's manifests, both `prepare` scripts deleted, `npm ci --omit=dev --workspace=@ronl/backend`, packages nested under `packages/backend/node_modules` merged in (failing on a package that is both hoisted and nested), `@ronl/shared`'s `dist` and manifest copied in, and `require.resolve('@ronl/shared')` checked.
- **Runtime tree** `/app`: `dist/`, `package.json`, `openapi/openapi.json`, `build-info.json` (`{sha, run, runId}`, as the Azure artifact writes it), `node_modules/`. `logs/` is writable by the `node` user; the rest is root-owned and read-only to it. The working directory is `/app`: the MCP providers start `dist/mcp-servers/*/index.js` relative to it, and on Linux the Operaton MCP server runs from `node_modules/operaton-mcp` (not `npx`, so #557 does not apply).
- **Forbidden hosts:** the build fails if `dist/` or `openapi/` names `acc.api`, `api`, `acc.keycloak`, `keycloak`, `acc.backend.linkeddata` or `backend.linkeddata` under `open-regels.nl`.
- **Run:** `USER node`, `NODE_ENV=production`, `PORT=8080`, `HOST=0.0.0.0`, `CMD node dist/index.js`. `HEALTHCHECK` on `/v1/health/live`: `/ready` and `/v1/health` depend on Operaton (and Keycloak), which a container's own health should not.
- **At start-up the backend needs Postgres** (`initDb`, `initPaDb`, `initDossiersDb`) and refuses to start without `ANTHROPIC_API_KEY` (any non-placeholder value; with `LLM_STUB_ENABLED` the stub answers instead).
- **`/v1/health`'s `version`** is the backend's `package.json` version, which the image copies; its `build` block is `build-info.json`, written from build arguments `BUILD_SHA`, `BUILD_RUN`, `BUILD_RUN_ID`. The smoke check compares both (builder's call, from `health.routes.ts`).
- **MCP in the container:** off unless `MCP_ENABLED` is set (default false). A provider that fails to connect is logged and skipped, so the backend stays up without a live Operaton either way; the smoke check runs with MCP off (builder's call).

## The backend change: two defaults dropped

- `src/utils/config.ts`: no default for `lde.apiUrl` and `cprmv.url`. `validateConfig` refuses to start, naming the setting, when `LDE_API_URL` is missing (it is always used: `lde.service.ts` reads the LDE bundle list from it) and when `CPRMV_URL` is missing while `CPRMV_MCP_ENABLED` is on. In every environment, not only production: the old defaults applied everywhere. Tests cover both refusals and the trailing-slash handling of `CPRMV_URL`.
- `.env.example` gains both settings, with what they are for.
- Other open-regels.nl names in the backend stay: links shown to people (`health.routes.ts`, `public.routes.ts`, `nieuws.service.ts`), the BRP mock's address, and the standards and CPRMV links of the TriplyDB server and the regelcatalogus. None of them is a service the backend calls in place of a missing setting. The backend image's host check forbids the six tier hosts (the forbidden-hosts bullet above); with the `LDE_API_URL` default gone, none of them is left in `dist/`.
- **Before the pull request merges**, ACC's App Service (`ronl-business-api-acc`) gets `LDE_API_URL=https://acc.backend.linkeddata.open-regels.nl/v1` and `CPRMV_URL=https://acc.cprmv.open-regels.nl/mcp/`, the values it uses now through the defaults. The builder writes the script (`scripts/`, idempotent, `--dry-run`); the owner runs it. PROD already sets both.
- The owner's local `packages/backend/.env.development` (untracked) needs `LDE_API_URL`, and `CPRMV_URL` while the CPRMV source is on; without them the dev backend stops at start-up with the setting named.

## The frontend image

- **Build stage:** `npm ci`, then `npm run build:image --workspace=@ronl/frontend` (#552's neutral build: placeholder addresses, no canonical, `og:url` or card images).
- **Checks in the build:** `runtime-config.mjs --check-dist dist --app runtime-config.json` with `--expect` for the three placeholders (`https://api.invalid/v1`, `https://keycloak.invalid`, `https://lde.invalid/v1`) and `--forbid` for the six tier hosts plus `api.invalid,keycloak.invalid,lde.invalid` (the #552 review's carried item: the bundle must hold no placeholder either, only `config.js` may). `check-og.mjs`'s image case runs too. `staticwebapp.config.json` is removed.
- **Run stage:** `dist/` owned by `node` (start-up rewrites `config.js`); `serve.mjs`, `runtime-config.mjs` and `runtime-config.json` root-owned. `serve.mjs` is a byte copy of ttl-editor's, with its test and fingerprint, as in linked-data-explorer. `USER node`, port 8080, `HEALTHCHECK` on `/config.js`, `CMD node serve.mjs --root dist --app runtime-config.json`.
- **At start-up** `serve.mjs` writes `config.js` from `API_URL`, `KEYCLOAK_URL`, `LDE_API_URL` (and optionally `KEYCLOAK_REALM`, `KEYCLOAK_CLIENT_ID`) and refuses to start, naming the setting, when one is missing or invalid.

## The workflow (`.github/workflows/images.yml`)

- **Triggers:** `pull_request` and `push` on `acc` and `main`; no paths filter on push (the `acc` and `stable` tags must always name the branch head); no `workflow_dispatch`.
- **Job 1, on pull requests:** per image, build loaded locally, run its smoke script. Nothing is pushed.
- **Job 2, on pushes:** per image, build and push with SBOM and provenance, attest, pull back by digest, run the smoke script against the digest. Tags computed by a small script after LDE's `scripts/image-tags.mjs`.
- **Smoke, backend:** a Postgres container and the image on one Docker network, with every external integration stubbed or pointed at `.invalid` hosts. Passes when `/v1/health/live` answers 200 and `/v1/health` (503 without Operaton and Keycloak, with its body) reports the expected `build.sha` and `version`.
- **Smoke, frontend:** started with test addresses: `/config.js` names them; `/` and a client route (`/amsterdam`) return `index.html` with `<script src="/config.js">`; an asset from `dist/assets/` is served; started without `API_URL`, the container exits non-zero naming it.
- Permissions per job, actions pinned by commit SHA, as RBA's other workflows (`zizmor` passes).

## Settings documentation

A section in the backend README (or `docs/container-images.md`; the builder's call, linked from the root README): a table of every setting the backend reads, marked required where `validateConfig` refuses to start without it in production (`DATABASE_URL`, `OPERATON_BASE_URL` with `OPERATON_USERNAME` and `OPERATON_PASSWORD`, `ANTHROPIC_API_KEY`), and "set it" where a default exists that is useless in a container (`KEYCLOAK_URL` defaults to `http://localhost:8080`; `KEYCLOAK_REALM` defaults to `ronl`). No new start-up check is added for those (builder's call) or optional with what happens without it (Redis, the LDE backend, ValidSign `VALIDSIGN_STUB_MODE`, eDOCS `EDOCS_STUB_MODE`, the LLM `LLM_STUB_ENABLED`, GitLab, TriplyDB, Entra, the media aggregator). The list is taken from `src/utils/config.ts`, not from memory. The frontend's settings are already in its README (#552).

## Owner steps

- Before the merge: run the script that adds `LDE_API_URL` and `CPRMV_URL` to ACC's App Service; add both to the local `.env.development`.

- After the first publish, set both packages to public under `open-regels` and link them to the repository (GitHub's package settings), as was done for LDE.
- The owner checks the first `acc` publish: both packages listed, `gh attestation verify` passing.

## Left to the builder

- Script names and where the tag script lives. The tag script reads the release version from the root `package.json` and fails the job unless it is `YYYY.MM.N`, as LDE's does.
- Whether the backend needs build tools for a native module (LDE's `libxmljs2` did); find out from the first build.
- The exact stub settings for the backend smoke.

## Done when

- Both images publish on pushes to `acc` and `main`, pass their smoke check by digest, and their provenance verifies (`gh attestation verify`).
- A released image can be pulled as `<version>@sha256:<digest>`.
- `SECURITY-PIPELINE.md` records the images, their base images and the publish job.
- No served file in either image names an open-regels.nl host.
