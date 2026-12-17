# The frontend reads its settings at start-up (#552)

Decided 17 December 2026. Step 1 of the RBA container images: #552, then the images (#553), then the change-aware E2E gate (#265).

## Intent

RBA is to publish its backend and frontend as container images on GHCR, each having passed the frontend E2E suite before it is published (#553, #265). The frontend image must be one build that serves every environment: ACC and PROD, an organisation's own stack, and the throwaway stack of a CI run.

Today it cannot be. Vite inlines the backend, Keycloak and LDE addresses into the JavaScript at build time, so a build made for ACC always talks to ACC. This step moves those addresses into a `config.js` that is written where the app runs, and changes nothing about how ACC and PROD behave on Azure.

## Goals

- One `dist/` serves any backend, Keycloak and LDE API by changing only the environment that writes `config.js`.
- ACC and PROD on Azure behave exactly as today, including their per-tier link-preview cards.
- The mechanism is the one the TTL editor and the Linked Data Explorer already use, not a third variant.

## Non-goals

- The image, its Dockerfile and its publish job: #553.
- Link-preview tags written at container start-up for an organisation's own domain: #554, not before an organisation asks for it.
- `pa-demo` and `public-site`: they keep their build-time settings.
- Build identity (`VITE_BUILD_SHA`, `VITE_BUILD_RUN`) and the PA mock defaults (`VITE_PA_*_MOCK`): they describe the build, not the environment, and stay build-time.

## Anti-goals

- A frontend that silently falls back to an ACC or PROD address when a setting is missing. A missing setting is refused, by name.
- Any tier hostname left in the bundle where a setting belongs.
- A change in what ACC or PROD users see.

## Approaches

| Approach                                                                                                                                                        | Trade-off                                                                                                      | Chosen  |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- | ------- |
| **The shared generator**: RBA becomes the third user of `runtime-config.mjs`, the `config.js` generator linked-data-explorer and ttl-editor share byte for byte | One generator for the dev server, the Azure build and the container; a fingerprint test keeps the copies equal | **Yes** |
| An RBA-only generator                                                                                                                                           | Simpler at first; drifts from the other two, and a fix in one is not a fix in the others                       | No      |
| Rebuild the app when the container starts                                                                                                                       | No app changes; a build toolchain and the source inside the image, and minutes per start                       | No      |

## The design

### Settings: `packages/frontend/runtime-config.json`

The app's descriptor, read by the shared generator. Global `__RBA_CONFIG__`.

| Key                | Variable             | Type | Default             | Replaces                                   |
| ------------------ | -------------------- | ---- | ------------------- | ------------------------------------------ |
| `apiUrl`           | `API_URL`            | url  | none                | `VITE_API_URL` (includes `/v1`, as today)  |
| `keycloakUrl`      | `KEYCLOAK_URL`       | url  | none                | `VITE_KEYCLOAK_URL`                        |
| `keycloakRealm`    | `KEYCLOAK_REALM`     | name | `ronl`              | the constant in `src/services/keycloak.ts` |
| `keycloakClientId` | `KEYCLOAK_CLIENT_ID` | name | `ronl-business-api` | the constant in `src/services/keycloak.ts` |
| `ldeApiUrl`        | `LDE_API_URL`        | url  | none                | `VITE_LDE_API_URL`                         |

The `.env.<mode>` files keep their `VITE_` names: the generator reads them with the `VITE_` prefix in dev and at build, and without it in the container, as in LDE.

### The shared generator: a third copy

`packages/frontend/scripts/runtime-config.mjs` is a byte-identical copy of linked-data-explorer's `packages/frontend/scripts/runtime-config.mjs`, apart from line endings. `runtime-config.fingerprint.json` records its hash, and a test fails when the copy differs, as in LDE and TTL. A change to the generator is made in all three repositories.

### The app side

- **`src/config.ts`**: `getConfig()`, `ConfigMissingError` and `notConfiguredMessage()`, ported from LDE's `src/config.ts`, reading `window.__RBA_CONFIG__`.
- **Start-up:** when `config.js` is missing or a required setting is absent, the app shows one sentence saying it is not configured, and does not start sign-in. RBA's existing `StartFailureNotice` is the place for it if it fits.
- **Readers:** `main.tsx` checks the configuration first and only then imports the app (`import('./App')`). Because `config.js` is a classic script that runs before the bundle, every module the app imports may read `getConfig()` when it loads. So the importers of `services/keycloak.ts` and `services/api.ts` (about 20 files) keep their imports, and the axios instances keep being created at module load. The builder's call, recorded here: it keeps the change to the readers below, and their test mocks unchanged. The readers:
  - `VITE_API_URL` in `services/api.ts`, `services/brp.api.ts` and the three `CaseworkerDashboard/Iou*Section.tsx` components;
  - `VITE_LDE_API_URL` in `services/api.ts` (the LDE client);
  - `services/keycloak.ts`: the URL, realm and client id. Its default export stays the Keycloak instance.
- **`pa-cockpit`** reads `VITE_API_URL` at module scope in `services/pa.api.ts` and `services/dossierbeheer.api.ts`. It gets the API base URL from its host instead: a new field on `PaCockpitServices`, set through `configurePaCockpit()` and read when a request is made. The frontend passes `getConfig().apiUrl`; `pa-demo`, which runs on mocks and has no API URL, passes none. This is the builder's call recorded here, so the package does not depend on which app it sits in.
- **Tests:** `vite.config.ts` takes LDE's function form (`({ mode, command })`), keeping RBA's `define`, `test` and `coverage` blocks. The plugin is registered in every command, Vitest's included: it computes nothing until a request or a build, so the test mode needs no settings. Vitest's setup sets the global to `.env.test`'s values before any import, so existing expectations do not move.

### Dev and Azure keep their `.env` files

The generator's Vite plugin serves `/config.js` in dev and writes `dist/config.js` at build from the mode's `VITE_` values. `index.html` loads `/config.js` before the bundle. ACC and PROD are built per tier, as now (`build:acc` with `.env.acceptance`, `build:prod` with `.env.production`), so their `config.js` names their own backend, Keycloak and LDE API.

The tenant landing pages are copies of `dist/index.html`, made in `vite-plugin-tenant-pages.ts`'s `closeBundle` after Vite has written the HTML, so they carry the same `<script src="/config.js">`. The path is absolute, so `/amsterdam/` loads the root `config.js`. A unit test asserts that every tenant page references it.

The E2E suite runs against the dev server (`e2e/playwright.config.ts` starts nothing), which serves `/config.js` from `.env.development`: no extra step.

### Link-preview tags

- **Azure builds:** unchanged. `index.html`, the tenant landing pages and `scripts/check-og.mjs` keep their per-tier canonical URL, Open Graph image, title prefix and `robots`.
- **A neutral build mode for the image:** a new mode (for example `image`, with `.env.image`) in which `robots` is `noindex, nofollow` and no site-specific canonical URL, `og:url` or `og:image` is written, in `index.html` and in every tenant landing page. Its `.env.image` carries placeholder addresses, as LDE's Dockerfile does: `VITE_API_URL=https://api.invalid/v1`, `VITE_KEYCLOAK_URL=https://keycloak.invalid`, `VITE_LDE_API_URL=https://lde.invalid/v1`. The build then emits a valid `config.js` with the shared generator unchanged; the container overwrites it at start-up. `--check-dist` on this build expects the placeholders and forbids the tier hostnames. `vite-plugin-tenant-pages.ts` accepts this mode without `VITE_SITE_URL`, and `check-og.mjs` gets a case for it. The Dockerfile that uses this mode is #553.

### The deploy gate

Both frontend workflows (`azure-frontend-acc.yml`, `azure-frontend-prod.yml`) get a "Shipped configuration" step after Build and before Deploy, as LDE's have:

- it runs `node scripts/runtime-config.mjs --check-dist dist --app runtime-config.json` from `packages/frontend`;
- it expects each tier's own `apiUrl`, `keycloakUrl` and `ldeApiUrl`, written in the workflow as `--expect` values, as LDE's are;
- it forbids in `dist/assets/`: `acc.api.open-regels.nl`, `api.open-regels.nl`, `acc.keycloak.open-regels.nl`, `keycloak.open-regels.nl`, `acc.backend.linkeddata.open-regels.nl`, `backend.linkeddata.open-regels.nl`.

`src/pages/changelog-data.ts`, which is bundled, names two of these as text: `acc.keycloak.open-regels.nl` once and `acc.api.open-regels.nl/v1/edocs` once. Those two changelog lines are reworded to name the tier instead of the hostname ("the ACC Keycloak", "the ACC API"), so the forbidden list is not shortened. This is the builder's call recorded here. Any other hit is a setting left inlined: the implementation stops and reports it.

The unit-test step also runs the fingerprint check.

## Done when

- The frontend's unit tests pass, the fingerprint test included, and the E2E suite passes locally against the dev stack.
- ACC deploys from a build that writes `config.js`, the "Shipped configuration" step passes, and ACC behaves as before: sign-in, the dashboards, the LDE bundle list, the tenant landing pages and their cards.
- A `dist/` built in the neutral mode serves a different backend, Keycloak and LDE API when only its `config.js` is rewritten, and carries `noindex` and no site-specific link-preview tags.
- With `config.js` missing a required setting, the app names the setting and does not start sign-in.

## Left to the builder

- How the start-up notice reads, within RBA's existing start-failure pattern.
- The name of the neutral mode and its env file.
- The order of the changes across commits, as long as ACC never deploys a half-moved frontend.
