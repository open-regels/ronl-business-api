# The frontend reads its settings at start-up (#552) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One `packages/frontend` build serves any backend, Keycloak and LDE API, read from a `config.js` written where the app runs, while ACC and PROD on Azure behave exactly as today.

**Architecture:** RBA becomes the third user of the `config.js` generator linked-data-explorer and ttl-editor share byte for byte (`runtime-config.mjs`), with its own descriptor `runtime-config.json`. The app reads the settings through one `src/config.ts`; `main.tsx` checks them before it imports the app, so modules may read them at load. A neutral `image` build mode prepares #553; both Azure workflows gain a "Shipped configuration" gate.

**Tech Stack:** React 19, Vite, Vitest, TypeScript strict, Node 24.23.0, GitHub Actions, Azure Static Web Apps.

**Spec:** `docs/superpowers/specs/2026-12-17-frontend-runtime-config-design.md`

## Global Constraints

- Global name: `__RBA_CONFIG__`. Settings, in this order: `apiUrl`/`API_URL` (url), `keycloakUrl`/`KEYCLOAK_URL` (url), `keycloakRealm`/`KEYCLOAK_REALM` (name, default `ronl`), `keycloakClientId`/`KEYCLOAK_CLIENT_ID` (name, default `ronl-business-api`), `ldeApiUrl`/`LDE_API_URL` (url).
- `apiUrl` and `ldeApiUrl` include `/v1`, as `VITE_API_URL` and `VITE_LDE_API_URL` do today.
- `scripts/runtime-config.mjs` is linked-data-explorer's `packages/frontend/scripts/runtime-config.mjs`, unchanged (sha256 of its LF-normalised text `f98052fd1031582bd148e249d431d933179c3260811bad3af00d3eff0d34679a`). Never edit it here.
- The `.env.<mode>` files keep their `VITE_` names.
- Build identity (`VITE_BUILD_SHA`, `VITE_BUILD_RUN`) and `VITE_PA_*_MOCK` stay build-time. `pa-demo` and `public-site` are not touched.
- ACC and PROD cards stay as today: `scripts/check-og.mjs acceptance|production` must keep passing unchanged in its expectations.
- Forbidden in `dist/assets/` of every Azure build: `acc.api.open-regels.nl`, `api.open-regels.nl`, `acc.keycloak.open-regels.nl`, `keycloak.open-regels.nl`, `acc.backend.linkeddata.open-regels.nl`, `backend.linkeddata.open-regels.nl`. The list is not shortened; a hit other than the changelog line of Task 5 stops the work and is reported.
- Interface copy is Dutch; code, comments and commit messages English. Commits need a body, no attribution, no `--no-verify`.
- Every commit in the plan is proposed to the owner first (stage, report, stop).

## Review Focus

1. **A setting present but empty** (`API_URL=` in a container env): the generator gives a url no default, so it is refused by name; the app must never start with `apiUrl: ''`. Pinned in Task 2 (`getConfig` refuses an empty string).
2. **`config.js` absent** (a host that serves `index.html` but not `config.js`): one Dutch sentence, no Keycloak redirect, no network call to `undefined/...`. Pinned in Task 2 (`startApp` test).
3. **A tenant landing page** (`/amsterdam/`) loads `config.js` by its absolute path, not `amsterdam/config.js`. Pinned in Task 4 (`check-og.mjs` checks every page for `<script src="/config.js">`).
4. **A module that still inlines an address** (a reader missed, or a new one added later): the bundle carries a tier hostname. Pinned in Task 5 by the forbidden list, and in Task 2 by removing the three names from `ImportMetaEnv`, so `tsc` fails on any reader left.
5. **pa-cockpit in mock mode without an API URL** (`pa-demo`): must keep working with no `apiUrl`. Pinned in Task 3.

---

### Task 1: The shared generator and RBA's descriptor

**Files:**

- Create: `packages/frontend/scripts/runtime-config.mjs` (copy of LDE's, byte for byte)
- Create: `packages/frontend/scripts/runtime-config.d.mts` (copy of LDE's)
- Create: `packages/frontend/scripts/runtime-config.fingerprint.json` (copy of LDE's)
- Create: `packages/frontend/runtime-config.json`
- Create: `packages/frontend/scripts/runtime-config.app.test.mjs`
- Modify: `packages/frontend/vite.config.ts` (register the plugin)
- Modify: `packages/frontend/tsconfig.node.json` (include the `.d.mts` if `tsc` needs it)
- Modify: `packages/frontend/package.json` (`test`, `test:serial`)

**Interfaces:**

- Produces: `runtime-config.json` (read by Task 2's `config.ts` and by `--check-dist` in Task 5); `/config.js` served in dev and `dist/config.js` emitted at build, setting `window.__RBA_CONFIG__`; `<script src="/config.js">` prepended to `<head>` of `index.html` by the plugin.

- [x] **Step 1: Copy the three generator files from `../linked-data-explorer/packages/frontend/scripts/`** (`runtime-config.mjs`, `runtime-config.d.mts`, `runtime-config.fingerprint.json`) with `cp`, never by retyping.

- [x] **Step 2: Write the failing app test `scripts/runtime-config.app.test.mjs`**, self-contained like LDE's (no runner; `check(label, actual, expected)`, prints a PASS count, exits 1 on any failure). Checks:
  - the descriptor: `[global, settings.map(s => [key, variable, type, default ?? null])]` equals `['__RBA_CONFIG__', [['apiUrl','API_URL','url',null], ['keycloakUrl','KEYCLOAK_URL','url',null], ['keycloakRealm','KEYCLOAK_REALM','name','ronl'], ['keycloakClientId','KEYCLOAK_CLIENT_ID','name','ronl-business-api'], ['ldeApiUrl','LDE_API_URL','url',null]]]`;
  - `configFromEnv` of `.env.acceptance`'s three `VITE_` values with `{ prefix: 'VITE_' }` gives `{ apiUrl: 'https://acc.api.open-regels.nl/v1', keycloakUrl: 'https://acc.keycloak.open-regels.nl', keycloakRealm: 'ronl', keycloakClientId: 'ronl-business-api', ldeApiUrl: 'https://acc.backend.linkeddata.open-regels.nl/v1' }`, and the same for `.env.production` (`https://api.open-regels.nl/v1`, `https://keycloak.open-regels.nl`, `https://backend.linkeddata.open-regels.nl/v1`); read the files with Vite's `loadEnv(mode, root, 'VITE_')`;
  - `configFromEnv` without `VITE_LDE_API_URL` throws `RuntimeConfigError` whose `problems` name `VITE_LDE_API_URL`, and `VITE_API_URL=''` is refused the same way;
  - the fingerprint: `sha256` of `runtime-config.mjs` with CRLF turned into LF equals `runtime-config.fingerprint.json`'s `sha256`, failing with `runtime-config.mjs differs from the copy recorded in runtime-config.fingerprint.json`.

- [x] **Step 3: Run it to see it fail**

Run: `node scripts/runtime-config.app.test.mjs` (from `packages/frontend`)
Expected: FAIL, `runtime-config.json` not found.

- [x] **Step 4: Write `runtime-config.json`** with the five settings exactly as in Global Constraints.

- [x] **Step 5: Run the app test**

Run: `node scripts/runtime-config.app.test.mjs`
Expected: all checks PASS, exit 0.

- [x] **Step 6: Register the plugin in `vite.config.ts`**: `runtimeConfigPlugin({ descriptor: loadDescriptor(fileURLToPath(new URL('./runtime-config.json', import.meta.url))) })` in `plugins`, before `tenantPages()`, in every command (Vitest's included: it computes nothing until a request or a build). The config stays an object literal: nothing in it reads `mode`. Chain the app test in front of Vitest in `test` and `test:serial`: `node scripts/runtime-config.app.test.mjs && vitest run --coverage …`.

- [x] **Step 7: Verify the build emits `config.js`**

Run: `npm run build:acc && node scripts/runtime-config.mjs --check-dist dist --app runtime-config.json --expect apiUrl=https://acc.api.open-regels.nl/v1 --expect keycloakUrl=https://acc.keycloak.open-regels.nl --expect ldeApiUrl=https://acc.backend.linkeddata.open-regels.nl/v1`
Expected: build succeeds; the check passes (no `--forbid` yet: the bundle still inlines the addresses until Task 2). `grep -c 'src="/config.js"' dist/index.html` prints `1`.

- [x] **Step 8: Run `npm run lint` and `npx tsc -p tsconfig.node.json --noEmit`.** If ESLint flags the shared copy, add `scripts/runtime-config.mjs` to the ESLint ignores with a comment that it is a byte-identical copy owned by ttl-editor; never edit it.

- [x] **Step 9: Commit** `feat(frontend): the shared config.js generator, with RBA's descriptor (#552)`.

---

### Task 2: The app reads its settings from `config.js`

**Files:**

- Create: `packages/frontend/src/config.ts`, `src/config.test.ts`
- Create: `packages/frontend/src/startApp.tsx`, `src/startApp.test.tsx`
- Create: `packages/frontend/src/test/runtimeConfig.ts`
- Modify: `src/main.tsx`, `src/test/setup.ts`, `src/vite-env.d.ts`
- Modify (readers): `src/services/api.ts:18,698`, `src/services/brp.api.ts:6`, `src/services/keycloak.ts:4,13-17`, `src/components/CaseworkerDashboard/IouFeedbackSection.tsx:5`, `IouGebruiksscenarioSection.tsx:8`, `IouZakenSection.tsx:5`
- Modify (tests): `src/services/api.test.ts:751`, `src/services/brp.api.test.ts:139`
- Modify: `packages/frontend/README.md` (the settings section)

**Interfaces:**

- Consumes: `runtime-config.json` (Task 1).
- Produces:
  - `interface RbaConfig { readonly apiUrl: string; readonly keycloakUrl: string; readonly keycloakRealm: string; readonly keycloakClientId: string; readonly ldeApiUrl: string }`
  - `getConfig(): RbaConfig` — throws `ConfigMissingError`
  - `class ConfigMissingError extends Error { missing: string[]; absent: boolean }`
  - `notConfiguredMessage(error: ConfigMissingError): string`
  - `startApp(rootElement: HTMLElement): Promise<void>`
  - `TEST_CONFIG: Readonly<RbaConfig>` in `src/test/runtimeConfig.ts`

- [x] **Step 1: Write the failing `src/config.test.ts`** (node environment):
  - with `globalThis.__RBA_CONFIG__ = TEST_CONFIG`, `getConfig()` returns it;
  - with the global deleted, `getConfig()` throws `ConfigMissingError` with `absent: true` and `missing` all five keys in descriptor order;
  - with `ldeApiUrl: ''`, it throws with `absent: false`, `missing: ['ldeApiUrl']`;
  - `notConfiguredMessage` for the absent case is exactly `De werkomgeving is niet ingesteld: config.js is niet geladen. Controleer of het naast index.html wordt aangeboden.`;
  - for `missing: ['apiUrl', 'ldeApiUrl']` it is exactly `De werkomgeving is niet ingesteld: apiUrl, ldeApiUrl ontbreekt. Stel dit in waar de werkomgeving draait.`
    Each test restores `TEST_CONFIG` afterwards.

- [x] **Step 2: Run it to see it fail**

Run: `npx vitest run src/config.test.ts`
Expected: FAIL, cannot resolve `./config`.

- [x] **Step 3: Implement `src/config.ts`**, a port of LDE's `src/config.ts` with one difference: it reads `globalThis[descriptor.global]`, not `window[...]`. `config.js` sets `window.__RBA_CONFIG__`, which is `globalThis` in a browser, and RBA's tests run in the `node` environment by default, where there is no `window`. Keys and the global come from `../runtime-config.json`; the global is read on every call, never cached. Write `src/test/runtimeConfig.ts` with `TEST_CONFIG` = `.env.test`'s values: `apiUrl: 'http://localhost:3002/v1'`, `keycloakUrl: 'http://localhost:8080'`, `keycloakRealm: 'ronl'`, `keycloakClientId: 'ronl-business-api'`, `ldeApiUrl: 'http://localhost:3001/v1'`; and set `globalThis.__RBA_CONFIG__ = TEST_CONFIG` in `src/test/setup.ts`, so every test file sees it before its imports.

- [x] **Step 4: Run it to see it pass**

Run: `npx vitest run src/config.test.ts`
Expected: PASS.

- [x] **Step 5: Write the failing `src/startApp.test.tsx`** (jsdom):
  - with the global deleted, `await startApp(root)` renders one `role="alert"` with the absent message, and `./App` is never imported (mock `./App` with `vi.mock` and assert its factory was not called) and `services/keycloak` is never imported;
  - with `TEST_CONFIG` present it renders the mocked App.
    Run it with axe as the repo's component tests do.

- [x] **Step 6: Run it to see it fail**

Run: `npx vitest run src/startApp.test.tsx`
Expected: FAIL, cannot resolve `./startApp`.

- [x] **Step 7: Implement `startApp(rootElement)`**: `getConfig()` first; on `ConfigMissingError` render `<p role="alert">{notConfiguredMessage(error)}</p>` and return; otherwise `const { default: App } = await import('./App')` and render it as `main.tsx` does now. `main.tsx` keeps `import './index.css'`, drops the static `App` import and calls `void startApp(root)`. The dynamic import is what lets every module under `App` read `getConfig()` at load.

- [x] **Step 8: Run it to see it pass**

Run: `npx vitest run src/startApp.test.tsx`
Expected: PASS.

- [x] **Step 9: Move the readers.** Remove `VITE_API_URL`, `VITE_KEYCLOAK_URL` and `VITE_LDE_API_URL` from `ImportMetaEnv` in `src/vite-env.d.ts`, so `tsc` lists every reader left. Replace each with `getConfig().apiUrl` / `.keycloakUrl` / `.ldeApiUrl` at the same place (module scope stays allowed). In `keycloak.ts`, `realm` and `clientId` come from `getConfig().keycloakRealm` / `.keycloakClientId`; the default export stays the Keycloak instance. The two `getBaseUrl()` tests expect `TEST_CONFIG.apiUrl`. In the README, the settings section says the three addresses reach the app through `config.js` (dev and build from `.env.<mode>`, a container from `API_URL`, `KEYCLOAK_URL`, `LDE_API_URL`, `KEYCLOAK_REALM`, `KEYCLOAK_CLIENT_ID`).

- [x] **Step 10: Run the frontend checks**

Run: `npm test` and `npm run lint` (from `packages/frontend`), and `npx tsc --noEmit -p tsconfig.json`
Expected: all green; the test count is the previous count plus the new tests.

- [x] **Step 11: Verify no reader was missed**

Run: `grep -rn "VITE_API_URL\|VITE_KEYCLOAK_URL\|VITE_LDE_API_URL" src --include=*.ts --include=*.tsx | grep -v changelog-data`
Expected: only test names or comments, no `import.meta.env` read.

- [x] **Step 12: Commit** `feat(frontend): read the addresses from config.js at start-up (#552)`.

---

### Task 3: pa-cockpit takes its API URL from its host

**Files:**

- Modify: `packages/pa-cockpit/src/host.ts`, `src/host.test.ts`
- Modify: `packages/pa-cockpit/src/services/pa.api.ts:23`, `src/services/dossierbeheer.api.ts:33` and their tests
- Modify: `packages/pa-cockpit/src/vite-env.d.ts`
- Modify: `packages/frontend/src/pages/pa-cockpit-host.tsx:22`

**Interfaces:**

- Consumes: `getConfig().apiUrl` (Task 2).
- Produces: `PaCockpitServices.apiUrl?: string`; `getPaCockpitApiUrl(): string`.

- [x] **Step 1: Write the failing tests** in `host.test.ts`:
  - after `configurePaCockpit({ auth, tenant, apiUrl: 'http://api.test/v1' })`, `getPaCockpitApiUrl()` returns `'http://api.test/v1'`;
  - configured without `apiUrl`, it throws an error matching `/apiUrl/`;
  - unconfigured, it throws matching `/configurePaCockpit/`.
    In `pa.api.test.ts` and `dossierbeheer.api.test.ts`, `hostConfig()` passes `apiUrl: 'http://api.test/v1'`, and one live-mode test per file asserts the axios call's URL starts with `http://api.test/v1/`. One mock-mode test in `pa.api.test.ts` configures the host without `apiUrl` and still gets fixtures.

- [x] **Step 2: Run them to see them fail**

Run: `npm test --workspace=@ronl/pa-cockpit`
Expected: FAIL, `getPaCockpitApiUrl` is not exported.

- [x] **Step 3: Implement.** `apiUrl` is optional on `PaCockpitServices` (pa-demo runs on mocks and passes none); `getPaCockpitApiUrl()` throws `PA-Cockpit has no API URL: pass apiUrl to configurePaCockpit.` when it is absent. `pa.api.ts` and `dossierbeheer.api.ts` call it when a request is made, not at module load. Remove `VITE_API_URL` from pa-cockpit's `ImportMetaEnv`. The frontend's `pa-cockpit-host.tsx` passes `apiUrl: getConfig().apiUrl`.

- [x] **Step 4: Run them to see them pass**

Run: `npm test --workspace=@ronl/pa-cockpit`, then `npm test --workspace=@ronl/pa-demo` and `npm test` in `packages/frontend`
Expected: all PASS.

- [x] **Step 5: Commit** `feat(pa-cockpit): take the API URL from the host (#552)`.

---

### Task 4: A neutral `image` build mode

**Files:**

- Create: `packages/frontend/.env.image`
- Modify: `packages/frontend/vite-plugin-tenant-pages.ts`, `vite-plugin-tenant-pages.test.ts`
- Modify: `packages/frontend/scripts/check-og.mjs`
- Modify: `packages/frontend/src/indexHtml.test.ts`
- Modify: `packages/frontend/package.json` (`build:image`)

**Interfaces:**

- Produces: `npm run build:image` (`tsc && vite build --mode image`), used by #553's Dockerfile; `PageEnv.siteUrl: string | null` (null = neutral); `stripSiteTags(html: string): string`; `node scripts/check-og.mjs image`.

- [x] **Step 1: Write the failing tests** in `vite-plugin-tenant-pages.test.ts`:
  - `stripSiteTags` removes `<link rel="canonical" …/>`, `og:url`, `og:image`, `og:image:type`, `og:image:width`, `og:image:height`, `og:image:alt` and `twitter:image` if present, and leaves `og:title`, `og:description`, `robots` and `<script src="/config.js">` untouched;
  - `renderTenantPage(html, tenant, { siteUrl: null, titlePrefix: '', cardEnv: 'acc' })` on stripped html sets the tenant's title, description and `og:title`, writes no canonical, `og:url` or `og:image`, and keeps `<script src="/config.js">`;
  - `renderTenantPage` with a site URL keeps `<script src="/config.js">` (the tenant pages are copies of `dist/index.html`).
    In `indexHtml.test.ts`, add `image` beside the existing modes: `robots` is `noindex, nofollow`, the title has no prefix, and no `%VITE_` is left except inside the tags `stripSiteTags` removes.

- [x] **Step 2: Run them to see them fail**

Run: `npx vitest run vite-plugin-tenant-pages.test.ts src/indexHtml.test.ts`
Expected: FAIL, `stripSiteTags` is not exported and `.env.image` is missing.

- [x] **Step 3: Implement.** `.env.image`:

  ```
  # The container image (#553): neutral. config.js is overwritten at start-up;
  # link-preview tags for an organisation's own domain are #554.
  VITE_API_URL=https://api.invalid/v1
  VITE_KEYCLOAK_URL=https://keycloak.invalid
  VITE_LDE_API_URL=https://lde.invalid/v1
  VITE_PA_SIGNALS_MOCK=false
  VITE_PA_DOSSIERS_MOCK=false
  VITE_PA_AGENDA_MOCK=false
  VITE_OG_TITLE_PREFIX=""
  VITE_ROBOTS=noindex, nofollow
  ```

  No `VITE_SITE_URL`. The tenant plugin accepts a missing `VITE_SITE_URL` only in mode `image` (still throws for any other mode); with `siteUrl: null` its `closeBundle` runs `stripSiteTags` on `dist/index.html` before writing the tenant pages, and `renderTenantPage` skips the canonical, `og:url` and `og:image` writes. Add `build:image`.

- [x] **Step 4: Run them to see them pass**

Run: `npx vitest run vite-plugin-tenant-pages.test.ts src/indexHtml.test.ts`
Expected: PASS.

- [x] **Step 5: Extend `check-og.mjs`**: an `image` entry (no url, no image: both tags must be absent; `robots` `noindex, nofollow`; title without prefix), and for every mode a check that `dist/index.html` and each `dist/<id>/index.html` contain `<script src="/config.js">` exactly once.

- [x] **Step 6: Verify on real builds**

Run: `npm run build:image && node scripts/check-og.mjs image && node scripts/runtime-config.mjs --check-dist dist --app runtime-config.json --expect apiUrl=https://api.invalid/v1 --expect keycloakUrl=https://keycloak.invalid --expect ldeApiUrl=https://lde.invalid/v1 --forbid acc.api.open-regels.nl,api.open-regels.nl,acc.keycloak.open-regels.nl,keycloak.open-regels.nl,acc.backend.linkeddata.open-regels.nl,backend.linkeddata.open-regels.nl`, then `npm run build:acc && node scripts/check-og.mjs acceptance` and `npm run build:prod && node scripts/check-og.mjs production`
Expected: every check passes, except the `--forbid` of the image build, which fails on the changelog line only until Task 5 (record the hit; Task 5 re-runs it).

- [x] **Step 7: Prove the image build is environment-free**: rewrite `dist/config.js` with `API_URL=http://localhost:3002/v1 KEYCLOAK_URL=http://localhost:8080 LDE_API_URL=http://localhost:3001/v1 node scripts/runtime-config.mjs --write dist/config.js --app runtime-config.json`, then `grep -c "api.invalid" dist/assets/*.js`
      Expected: `0` in every asset: the placeholders live only in `config.js`.

- [x] **Step 8: Commit** `feat(frontend): a neutral image build mode (#552)`.

---

### Task 5: The deploy gate

**Files:**

- Modify: `.github/workflows/azure-frontend-acc.yml`, `.github/workflows/azure-frontend-prod.yml`
- Modify: `packages/frontend/src/pages/changelog-data.ts:10739`

**Interfaces:**

- Consumes: `--check-dist` (Task 1), `check-og.mjs` (Task 4).

- [x] **Step 1: Reword the changelog line** so it names the tier, not the host: `'OAuth 2.0 connection verified end-to-end on ACC: token obtained from the ACC Keycloak, Bearer token accepted by the ACC API\'s /v1/edocs endpoints'`.

- [x] **Step 2: Verify the forbidden list now holds**

Run: `npm run build:acc && node scripts/runtime-config.mjs --check-dist dist --app runtime-config.json --expect apiUrl=https://acc.api.open-regels.nl/v1 --expect keycloakUrl=https://acc.keycloak.open-regels.nl --expect ldeApiUrl=https://acc.backend.linkeddata.open-regels.nl/v1 --forbid acc.api.open-regels.nl,api.open-regels.nl,acc.keycloak.open-regels.nl,keycloak.open-regels.nl,acc.backend.linkeddata.open-regels.nl,backend.linkeddata.open-regels.nl`; the same for `build:prod` with PROD's three values; and the image build of Task 4, Step 6
Expected: all three pass. Any other hit: stop and report it.

- [x] **Step 3: Add a "Shipped configuration" step** to both workflows, after the build step and before the deploy step, with `working-directory: packages/frontend`, running the command of Step 2 for that tier, the expected values written as `--expect` values. A comment says why: `config.js` must name this tier, and no tier hostname may be inlined in the bundle.

- [x] **Step 4: Run the whole frontend gate locally**

Run: `npm run lint`, `npm test` (frontend, pa-cockpit, pa-demo) and `npm run test:e2e` in `packages/frontend` against the owner's running dev stack (never start or stop it)
Expected: all green; E2E 28 passed.

- [x] **Step 5: Commit** `ci(frontend): check the shipped config.js before deploying (#552)`.

- [ ] **Step 6: After the pull request**, the owner checks ACC after its deploy: sign-in, the dashboards, the LDE bundle list, a tenant landing page and its card.

## Execution notes

Deviations from the steps above, made while building (17 December 2026):

- **Task 2:** `tsc` cannot catch a leftover reader: Vite's `ImportMetaEnv` has an index signature. An ESLint `no-restricted-syntax` error on `import.meta.env.VITE_API_URL`, `VITE_KEYCLOAK_URL` and `VITE_LDE_API_URL`, in the frontend and pa-cockpit, does that job instead; it failed on the nine reads before they moved.
- **Task 2:** `logoutTo` had the realm and client hard-coded; it now uses the configured ones.
- **Task 2:** `startApp` loads `src/appEntry.ts` (App, then `index.css`), not `./App`: a dynamic `./App` would have loaded `index.css` before App's stylesheets. The 20 stylesheets load in the same order as on `acc`. `scripts/css-colour/check-move.mjs` reads the frontend's order from `appEntry.ts`.
- **Task 2:** no axe in `startApp.test.tsx`: RBA's component tests use none.
- **Task 3:** `getPaCockpitApiUrl` is exported, so the frontend's `pa-cockpit-host.test.ts` can check that the address is wired.
- **Task 4:** the image case in `src/indexHtml.test.ts` does not import `stripSiteTags` (`src/` may not import the node project); the stripping is tested in `vite-plugin-tenant-pages.test.ts`.
- **Task 5:** the PA cockpit's reload helper in `e2e/pa-mock-journey.spec.ts` and `e2e/pa-live-authoring.spec.ts` waits for the sign-in button with `waitFor` instead of `isVisible`, which ignores its timeout: the app now renders a moment after the reload's load event.
