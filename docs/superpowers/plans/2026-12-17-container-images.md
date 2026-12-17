# Container images on GHCR Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Publish `ghcr.io/open-regels/rba-backend` and `ghcr.io/open-regels/rba-frontend`, smoke-tested on every pull request and published with SBOM and signed provenance on every push to `acc` and `main` (#553).

**Architecture:** linked-data-explorer's image setup, adapted: two Dockerfiles (build context: the repository root), two smoke scripts, a shared tag script, one `images.yml`. The backend first loses its two defaults that call our ACC services, so a container without them refuses to start.

**Tech Stack:** Docker BuildKit, GitHub Actions (`docker/build-push-action`, `actions/attest-build-provenance`), Node 24 (`.nvmrc`), bash smoke scripts with `curl` and `jq`.

**Spec:** `docs/superpowers/specs/2026-12-17-container-images-design.md`

**Model files** (linked-data-explorer, read with `git -C ../linked-data-explorer show origin/acc:<path>`; on Git Bash prefix `MSYS_NO_PATHCONV=1`): `.dockerignore`, `packages/backend/Dockerfile`, `packages/frontend/Dockerfile`, `scripts/smoke-backend.sh`, `scripts/smoke-frontend.sh`, `scripts/image-tags.mjs` (+ `.test.mjs`, `.fingerprint.json`), `.github/workflows/images.yml`.

## Global Constraints

- Image names: `rba-backend`, `rba-frontend`, under `ghcr.io/open-regels/`; `linux/amd64` only.
- Tags: `sha-<commit>` on every push; `acc` on `acc`, `stable` on `main`; on `main` also the root `package.json` version (`YYYY.MM.N`), as tag and as label `org.opencontainers.image.version`.
- Base images pinned by digest: `node:24.23.0-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f` (as LDE); Docker Hub pulls in CI through `mirror.gcr.io`.
- Labels: `org.opencontainers.image.title`, `.version`, `.revision`, `.source=https://github.com/open-regels/ronl-business-api`, `.licenses=EUPL-1.2`.
- Both images run as `node`, listen on 8080; the application tree is root-owned (backend `logs/` and frontend `dist/` excepted).
- Tier hosts no served file may name: `acc.api.open-regels.nl,api.open-regels.nl,acc.keycloak.open-regels.nl,keycloak.open-regels.nl,acc.backend.linkeddata.open-regels.nl,backend.linkeddata.open-regels.nl`.
- Shared files are byte copies, never edited here: `serve.mjs` (+ test, fingerprint) from ttl-editor, `image-tags.mjs` (+ test, fingerprint) from linked-data-explorer.
- Actions pinned by commit SHA with the version in a comment; per-job permissions; `zizmor` clean.
- No Claude attribution; ask before every commit; never bypass hooks; never start or stop the owner's dev servers (the smoke scripts start and remove their own containers only).

## Review Focus

1. A container started without `LDE_API_URL` must exit non-zero and name the setting → backend smoke failure case (Task 2, Step 3).
2. A frontend deep link with and without a trailing slash (`/amsterdam`, `/amsterdam/`, `/pa/dossiers`) must return the app with `/config.js` → frontend smoke (Task 3, Step 4).
3. A placeholder host left in the bundle must fail the frontend image build, not only a tier host → `--forbid` includes `api.invalid,keycloak.invalid,lde.invalid` (Task 3, Step 3).
4. The runtime user must not be able to change the application → smoke asserts `docker inspect` user `node` and a failed write to `/app/dist` (backend) and `/app/serve.mjs` (frontend) (Tasks 2 and 3).
5. A re-run on `main` after the version tag exists must not move that tag → `image-tags.mjs`'s `--version-tag-exists` from a registry lookup, as LDE (Task 4, Step 3).

---

### Task 1: The backend drops its ACC defaults for `LDE_API_URL` and `CPRMV_URL`

**Files:**

- Modify: `packages/backend/src/utils/config.ts` (`lde.apiUrl` line ~439, `cprmv.url` line ~433, `validateConfig`)
- Modify: `packages/backend/src/utils/config.test.ts` (`loadConfig` minimum env, the "defaults every MCP provider to disabled" expectations at ~269-273)
- Modify: `packages/backend/scripts/jest-setup-env.cjs`, `packages/backend/.env.example`
- Create: `scripts/azure-acc-lde-cprmv-settings.sh`

**Interfaces:**

- Produces: `config.lde.apiUrl: string` and `config.cprmv.url: string`, `''` when unset; start-up error lines `LDE_API_URL is required` and `CPRMV_URL is required when CPRMV_MCP_ENABLED=true`.

- [x] **Step 1: Write the failing tests** in `config.test.ts`:

```ts
it('refuses to start without LDE_API_URL', () => {
  expect(() => loadConfig({ LDE_API_URL: '' })).toThrow(/LDE_API_URL is required/);
});
it('refuses to start without CPRMV_URL while the CPRMV source is on', () => {
  expect(() => loadConfig({ CPRMV_MCP_ENABLED: 'true' })).toThrow(
    /CPRMV_URL is required when CPRMV_MCP_ENABLED=true/
  );
});
it('starts without CPRMV_URL while the CPRMV source is off', () => {
  expect(loadConfig({}).cprmv).toEqual({ enabled: false, url: '' });
});
```

`loadConfig`'s minimum env gains `LDE_API_URL: 'https://lde.test/v1'` beside `ANTHROPIC_API_KEY`; the defaults test expects `cprmv.url` `''` and `lde.apiUrl` `'https://lde.test/v1'`. `jest-setup-env.cjs` gains `process.env.LDE_API_URL ??= 'https://lde.test/v1';`.

- [x] **Step 2: Run them to see them fail**

Run: `npm test --workspace=@ronl/backend -- src/utils/config.test.ts`
Expected: the three new tests FAIL (defaults still present).

- [x] **Step 3: Implement** in `config.ts`: `apiUrl: process.env.LDE_API_URL ?? ''`; `url: process.env.CPRMV_URL ? withTrailingSlash(process.env.CPRMV_URL) : ''`; two `errors.push` checks in `validateConfig`, in every environment. Rewrite the comments that mention the old defaults. `.env.example`: `LDE_API_URL=` and `CPRMV_URL=` with a line each on what they are for and that the backend refuses to start without them.

- [x] **Step 4: Run the backend suite**

Run: `npm test --workspace=@ronl/backend` then `npm run lint --workspace=@ronl/backend` and `npx tsc --noEmit -p packages/backend`
Expected: all pass. `grep -rn "acc.backend.linkeddata\|acc.cprmv" packages/backend/src --include=*.ts | grep -v test` lists nothing in `config.ts`.

- [x] **Step 5: Write `scripts/azure-acc-lde-cprmv-settings.sh`**: `set -euo pipefail`, `--dry-run`, a comment block on what it changes. For `ronl-business-api-acc` in `rg-ronl-acc`: read current values with `az webapp config appsettings list`; set only the missing ones of `LDE_API_URL=https://acc.backend.linkeddata.open-regels.nl/v1` and `CPRMV_URL=https://acc.cprmv.open-regels.nl/mcp/`; confirm with `list` afterwards; print whether the app restarted (`/v1/health` `uptime`) and the restart command if not. Run it with `--dry-run` yourself; the owner runs it for real.

Expected: `bash scripts/azure-acc-lde-cprmv-settings.sh --dry-run` prints the two settings it would add and changes nothing.

- [x] **Step 6: Commit** `fix(backend): require LDE_API_URL and CPRMV_URL instead of defaulting to ACC (#553)` (body per the global rules; it names the owner step).

### Task 2: The backend image

**Files:**

- Create: `.dockerignore` (after LDE's: `node_modules`, `**/dist`, `**/coverage`, `**/.env*` except `packages/frontend/.env.image`, `.git`, `docs`, `logs`), `packages/backend/Dockerfile`, `scripts/smoke-backend.sh`

**Interfaces:**

- Produces: `docker build -f packages/backend/Dockerfile --build-arg BUILD_SHA=<sha> --build-arg BUILD_RUN=<n> --build-arg BUILD_RUN_ID=<id> --build-arg VERSION_LABEL=<v> --build-arg REVISION=<sha> .`; `scripts/smoke-backend.sh <image-ref> <expected-sha> <expected-version>` (exit 0 = pass).

- [x] **Step 1: Write `scripts/smoke-backend.sh`** after LDE's: its own network, a Postgres container (`postgres:16-alpine` at the digest in `docker-compose.yml`), the image on `127.0.0.1:18082:8080`, cleanup on exit. Environment: `NODE_ENV=production`, `DEPLOYMENT_ENV` a non-production value the config accepts, `DATABASE_URL` to the smoke Postgres, `OPERATON_BASE_URL=https://operaton.invalid/engine-rest`, `OPERATON_USERNAME`/`OPERATON_PASSWORD=smoke`, `ANTHROPIC_API_KEY=sk-smoke-not-a-real-key`, `KEYCLOAK_URL=https://keycloak.invalid`, `LDE_API_URL=https://lde.invalid/v1`, `VALIDSIGN_STUB_MODE=true`, `EDOCS_STUB_MODE=true`, `MCP_ENABLED=false`. Checks:
  - `/v1/health/live` answers 200 within 90 s;
  - `/v1/health` (503) reports `.build.sha` = expected sha and `.version` = expected version (read the JSON paths from `health.routes.ts`: the body may be problem details with the report nested);
  - `docker inspect` user is `node`; `docker exec <c> touch /app/dist/x` fails;
  - a second container with the same env minus `LDE_API_URL` exits non-zero within 30 s and its log contains `LDE_API_URL is required`.

- [x] **Step 2: Write `packages/backend/Dockerfile`** per the spec's "The backend image": build stage installs, builds `@ronl/shared` then `@ronl/backend`; production dependencies staged exactly as `azure-backend-acc.yml`'s "Prepare deployment package" (same `prepare` deletions, nested-package merge with the hoisted-collision failure, `@ronl/shared` copied in, `require.resolve` check); `build-info.json` from the build args; runtime tree `/app` with `dist/`, `package.json`, `openapi/openapi.json`, `build-info.json`, `node_modules/`; the forbidden-host grep over `dist` and `openapi` (fails on a match or a grep error, as LDE's); run stage per Global Constraints, `HEALTHCHECK` on `/v1/health/live`, `CMD ["node","dist/index.js"]`. If a dependency compiles at install, add build tools to the build stage only, with a comment naming the package.

- [x] **Step 3: Build and smoke locally**

Run: `docker build -f packages/backend/Dockerfile --build-arg BUILD_SHA=$(git rev-parse HEAD) --build-arg VERSION_LABEL=local -t rba-backend:local .` then `bash scripts/smoke-backend.sh rba-backend:local $(git rev-parse HEAD) $(node -p "require('./packages/backend/package.json').version")`
Expected: build succeeds; smoke prints every check passed and exits 0; `docker ps -a` shows no smoke containers left.

- [x] **Step 4: Commit** `build(backend): add the rba-backend container image (#553)`.

### Task 3: The frontend image

**Files:**

- Create: `packages/frontend/scripts/serve.mjs`, `serve.test.mjs`, `serve.fingerprint.json` (byte copies of ttl-editor `origin/acc:scripts/serve*.{mjs,json}`), `packages/frontend/Dockerfile`, `scripts/smoke-frontend.sh`
- Modify: `packages/frontend/package.json` (`test` and `test:serial` run `node scripts/serve.test.mjs` after the runtime-config test), `packages/frontend/vite.config.ts` (test exclude `scripts/serve.test.mjs`)

**Interfaces:**

- Consumes: `npm run build:image` and `scripts/runtime-config.mjs` from #552.
- Produces: `scripts/smoke-frontend.sh <image-ref>` (exit 0 = pass).

- [x] **Step 1: Copy the three serve files** and check them: `sha256` of the LF-normalised `serve.mjs` is `b1790a6b68e4337a953a8772902133af38b766dcd9d328f2a00f95198291e76a`.

Run: `node packages/frontend/scripts/serve.test.mjs`
Expected: all PASS, including its fingerprint check.

- [x] **Step 2: Write `scripts/smoke-frontend.sh`** after LDE's, image on `127.0.0.1:18083:8080` with `API_URL=https://api.smoke.test/v1`, `KEYCLOAK_URL=https://keycloak.smoke.test`, `LDE_API_URL=https://lde.smoke.test/v1`. Checks:
  - `/config.js` names those three, realm `ronl`, client `ronl-business-api`;
  - `/`, `/amsterdam`, `/amsterdam/` and `/pa/dossiers` answer 200 with `<script src="/config.js"></script>` once;
  - the first `/assets/*.js` named in `index.html` answers 200;
  - `docker inspect` user `node`; `docker exec <c> sh -c 'echo x >> /app/serve.mjs'` fails;
  - a container without `API_URL` exits non-zero within 15 s and its log names `API_URL`.

- [x] **Step 3: Write `packages/frontend/Dockerfile`** after LDE's: build stage `npm ci --ignore-scripts` with every workspace manifest, copy `packages/shared` and `packages/frontend` (and what `build:image` reads outside them, e.g. `packages/pa-cockpit`), `npm run build:image --workspace=@ronl/frontend`; then in `packages/frontend`:
  - `node scripts/runtime-config.mjs --check-dist dist --app runtime-config.json --expect apiUrl=https://api.invalid/v1 --expect keycloakUrl=https://keycloak.invalid --expect ldeApiUrl=https://lde.invalid/v1 --forbid <six tier hosts>,api.invalid,keycloak.invalid,lde.invalid`;
  - `node scripts/check-og.mjs image` (its image case);
  - `rm dist/staticwebapp.config.json`.
    Run stage: `dist/` chowned to `node`; `serve.mjs`, `runtime-config.mjs`, `runtime-config.json` root-owned; `HEALTHCHECK` on `/config.js`; `CMD ["node","serve.mjs","--root","dist","--app","runtime-config.json"]`.

- [x] **Step 4: Build and smoke locally**

Run: `docker build -f packages/frontend/Dockerfile -t rba-frontend:local .` then `bash scripts/smoke-frontend.sh rba-frontend:local`
Expected: the build's `--check-dist` prints `dist is consistent`; smoke exits 0; no smoke containers left. `npm test --workspace=@ronl/frontend` passes.

- [x] **Step 5: Commit** `build(frontend): add the rba-frontend container image (#553)`.

### Task 4: Publish workflow, tags and records

**Files:**

- Create: `scripts/image-tags.mjs`, `image-tags.test.mjs`, `image-tags.fingerprint.json` (byte copies of linked-data-explorer's), `.github/workflows/images.yml`, `docs/container-images.md`
- Modify: `SECURITY-PIPELINE.md`, `README.md` (link to `docs/container-images.md`)

**Interfaces:**

- Consumes: both Dockerfiles' build args (Task 2 Interfaces; the frontend takes `VERSION_LABEL`, `REVISION`), both smoke scripts.

- [x] **Step 1: Copy the tag script trio and run its test**

Run: `node scripts/image-tags.test.mjs`
Expected: all PASS, fingerprint included.

- [x] **Step 2: Write `.github/workflows/images.yml`** from LDE's, renamed (`rba-backend`, `rba-frontend`; backend smoke gets sha and backend version, frontend smoke the image only): triggers `pull_request` and `push` on `acc` and `main`, no paths filter, no `workflow_dispatch`; job `build` (pull requests: build loaded, smoke, push nothing); job `publish` (pushes: version check, `image-tags.mjs` with `--version-tag-exists` from a registry lookup, build and push with `sbom: true` and `provenance`, `actions/attest-build-provenance` with `push-to-registry: true`, pull back by digest, smoke the digest, step summary with `<image>@<digest>`); `packages: write`, `id-token: write`, `attestations: write` on `publish` only; Docker Hub through `mirror.gcr.io` as LDE configures it.

- [x] **Step 3: Lint the workflow**

Run: `zizmor .github/workflows/images.yml` (the way `zizmor.yml` runs it) and `npx prettier --check .github/workflows/images.yml`
Expected: no findings; formatted.

- [x] **Step 4: Write `docs/container-images.md`**: the two images, their tags, how to verify (`gh attestation verify oci://ghcr.io/open-regels/rba-backend@<digest> -R open-regels/ronl-business-api`); the backend settings table from `src/utils/config.ts` (required: `DATABASE_URL`, `OPERATON_BASE_URL`, `OPERATON_USERNAME`, `OPERATON_PASSWORD`, `ANTHROPIC_API_KEY`, `LDE_API_URL`, `CPRMV_URL` when its source is on; set: `KEYCLOAK_URL`, `KEYCLOAK_REALM`; optional with what happens without them: Redis, ValidSign, eDOCS, LLM stub, GitLab, TriplyDB, Entra, media aggregator, MCP); the frontend's settings by link to its README; the tenant-page limit with #554. `SECURITY-PIPELINE.md`: the images, base images and digests, the publish job, SBOM and provenance. `README.md`: one link.

- [x] **Step 5: Commit** `ci: publish rba-backend and rba-frontend to GHCR (#553)`; tick the plan's boxes in the same commit.

- [ ] **Step 6: After the push**, the pull request's `build` job builds and smokes both images. After the merge into `acc` (and the owner's ACC settings script first): the owner sets both packages public and linked to the repository; the `acc` push's `publish` job passes; `gh attestation verify` passes for both digests.

## Execution notes

Deviations from the steps above, made while building (17 December 2026):

- **Commits:** none per task; the owner approves every commit, so the work was committed together at the end.
- **Task 2:** `tsc` emits the compiled tests into `dist/` (86 files; the Azure artifact ships them too). The image deletes them.
- **Task 2 (agreed with the owner):** `/v1/openapi.json` is served, so it may name no tier host either. The stored document holds placeholders (`https://api.example.invalid/v1`, `https://keycloak.example.invalid/realms/ronl/…`); `src/openapi/servers.ts` (after linked-data-explorer's) fills in the instance per response: `PUBLIC_URL` (new, optional) or the request's Host and `X-Forwarded-Proto`, and `KEYCLOAK_URL` with `KEYCLOAK_REALM` for the OAuth token URL. The image's host check covers `dist/` and `openapi/`.
- **Tasks 2 and 3:** smoke ports are 18083 and 18084 (linked-data-explorer's frontend smoke uses 18082). `smoke-frontend.sh` takes the expected sha too: the frontend bakes its build id in (`VITE_BUILD_SHA`).
- **Task 3 (final review):** `dist/` is root-owned in the frontend image; only `dist/config.js` belongs to `node`, which `serve.mjs` rewrites in place. The smoke checks that the page, a tenant page, an asset and new files cannot be written.
- **Task 1 (final review):** `CPRMV_URL` is required only while `MCP_ENABLED` and `CPRMV_MCP_ENABLED` are both on: the source never runs otherwise.
- **Task 4:** `images.yml` uses RBA's own `setup-node` pin (v7.1.0); `SECURITY-PIPELINE.md`'s register was updated because `check-supply-chain` requires it.
