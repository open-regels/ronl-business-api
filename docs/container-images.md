# Container images

RBA publishes its backend, its frontend and the optional CRM as container images on GHCR, for organisations that run RBA themselves and, the first two, for the E2E gate (#265). ACC, PROD and the pull-request previews stay on Azure; these images are an extra channel (#553).

| Image                              | Contents                                                                                                                                | Port |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| `ghcr.io/open-regels/rba-backend`  | `@ronl/backend` built, production dependencies only, with `@ronl/shared`                                                                | 8080 |
| `ghcr.io/open-regels/rba-frontend` | `@ronl/frontend`'s neutral image build (#552), served by a small static server that writes `config.js` from the environment at start-up | 8080 |
| `ghcr.io/open-regels/iou-crm`      | EspoCRM (AGPL-3.0) with IOU's module, `crm/`; the root `docker-compose.yml` shows its settings                                          | 80   |

All are for `linux/amd64`. The backend and frontend run as the unprivileged `node` user; the CRM's Apache starts as root and serves as `www-data`. `.github/workflows/images.yml` builds and smoke-tests them on every pull request into `acc` and `main`, and on every push to those branches publishes them with an SBOM and a signed build-provenance attestation, then pulls each back by digest and smoke-tests it again.

## Tags

| Tag                       | Set by                                                         | Moves                       |
| ------------------------- | -------------------------------------------------------------- | --------------------------- |
| `sha-<commit>`            | every push to `acc` and `main`                                 | never                       |
| `acc`                     | every push to `acc`                                            | to the newest `acc` commit  |
| `stable`                  | every push to `main`                                           | to the newest `main` commit |
| `<version>` (`YYYY.MM.N`) | the first push to `main` with that root `package.json` version | never                       |

Pin a deployment by digest: `ghcr.io/open-regels/rba-backend:2026.12.2@sha256:<digest>`. Verify what you pulled came from this repository's workflow:

```sh
gh attestation verify oci://ghcr.io/open-regels/rba-backend@sha256:<digest> -R open-regels/ronl-business-api
```

## The backend's settings

Every address arrives through the environment; the image names no open-regels.nl tier host. `packages/backend/src/utils/config.ts` is the source; `packages/backend/.env.example` describes each setting.

### Required

The backend refuses to start without these, and names the one that is missing.

| Setting                                                       | What it is                                                                                                                                       |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `DATABASE_URL`                                                | Postgres for the audit log, the PA data and the dossiers; the backend creates its tables at start-up                                             |
| `OPERATON_BASE_URL`, `OPERATON_USERNAME`, `OPERATON_PASSWORD` | The Operaton engine-rest API and its account                                                                                                     |
| `ANTHROPIC_API_KEY`                                           | The assistant's model; any non-placeholder value starts the backend, and with `LLM_STUB_ENABLED=true` (not in production) a stub answers instead |
| `LDE_API_URL`                                                 | The Linked Data Explorer backend API, for the LDE bundle list (no default since #553)                                                            |
| `CPRMV_URL`                                                   | The CPRMV MCP endpoint, while `MCP_ENABLED` and `CPRMV_MCP_ENABLED` are both `true` (no default since #553)                                      |

### Set these too

They have defaults, but the defaults suit a developer's machine, not a container.

| Setting                                                | Default                                                  | What to set                                                                                                |
| ------------------------------------------------------ | -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `KEYCLOAK_URL`, `KEYCLOAK_REALM`, `KEYCLOAK_CLIENT_ID` | `http://localhost:8080`, `ronl`, `ronl-business-api`     | Your Keycloak and the realm and client the frontend signs in with                                          |
| `JWT_ISSUER`, `JWT_AUDIENCE`                           | `http://localhost:8080/realms/ronl`, `ronl-business-api` | The issuer and audience of the tokens the frontend sends                                                   |
| `CORS_ORIGIN`                                          | the localhost dev servers                                | The frontend's origin (comma-separated for several)                                                        |
| `DEPLOYMENT_ENV`                                       | `NODE_ENV`, so `production`                              | The tier label `/v1/health` reports; `production` switches on production-only refusals                     |
| `REDIS_URL`                                            | `redis://localhost:6379`                                 | Your Redis, or leave it: `/v1/health` reports the cache as down and the backend works without it           |
| `TRUST_PROXY`, `SECURE_COOKIES`                        | `false`                                                  | `true` behind a TLS-terminating proxy                                                                      |
| `PUBLIC_URL`                                           | each request's Host and `X-Forwarded-Proto`              | The origin clients reach the API at, when a proxy rewrites Host: `/v1/openapi.json` lists it as its server |

### Optional integrations

Each stays off, or runs as a stub, unless it is switched on with its settings.

| Integration                                             | Switch                                                                                                                                                                                                                                     | Without it                                              |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------- |
| ValidSign signing                                       | `VALIDSIGN_STUB_MODE=false` with `VALIDSIGN_API_KEY`, `VALIDSIGN_CALLBACK_SECRET` and a tier in `VALIDSIGN_LIVE_TIERS`                                                                                                                     | Stub: signatures complete at once                       |
| eDOCS archive                                           | `EDOCS_STUB_MODE=false` with `EDOCS_USER_ID`, `EDOCS_PASSWORD` and `ENTRA_TENANT_ID`, `ENTRA_CLIENT_ID`, `ENTRA_CLIENT_SECRET`                                                                                                             | Stub archive                                            |
| Doccle                                                  | `DOCCLE_STUB_MODE=false` with `DOCCLE_USERNAME`, `DOCCLE_PASSWORD`                                                                                                                                                                         | Stub                                                    |
| MCP sources for the assistant                           | `MCP_ENABLED=true`, then per source `EDOCS_MCP_ENABLED`, `TRIPLYDB_MCP_ENABLED` (with `TRIPLYDB_ENDPOINT`), `CPRMV_MCP_ENABLED` (with `CPRMV_URL`), `LDE_MCP_ENABLED` (with `LDE_DATABASE_URL`); Operaton's source runs whenever MCP is on | No MCP sources; a source that cannot connect is skipped |
| OpenAI as a second model                                | `OPENAI_API_KEY`                                                                                                                                                                                                                           | Anthropic only                                          |
| GitLab use cases                                        | `GITLAB_TOKEN`, `GITLAB_BASE_URL`, `GITLAB_PROJECT_PATH`                                                                                                                                                                                   | No use cases from GitLab                                |
| PA monitoring sources                                   | `EU_SOURCE_ENABLED` (on), `MEDIA_SOURCE_ENABLED` with `MEDIA_AGGREGATOR_BASE`, `MEDIA_AGGREGATOR_API_KEY`                                                                                                                                  | EU and Tweede Kamer only                                |
| Proof-of-work spam protection on public write endpoints | `ALTCHA_HMAC_KEY` (a long random secret)                                                                                                                                                                                                   | Public writes are accepted without a proof of work      |

Logging, rate limits, cache lifetimes, the audit log and the database pool have working defaults; `.env.example` lists them. Logs go to stdout and to `/app/logs`, the one directory the runtime user can write.

The smoke test in `scripts/smoke-backend.sh` is a working minimal environment: Postgres, the required settings, every integration stubbed.

## The frontend's settings

`API_URL`, `KEYCLOAK_URL`, `LDE_API_URL` and `OPERATON_URL` are required; `KEYCLOAK_REALM`, `KEYCLOAK_CLIENT_ID` and `CRM_URL` are optional. The container refuses to start, naming the setting, when one is missing or not a valid address. `packages/frontend/README.md` ("Production Configuration") describes them. `OPERATON_URL` was added after v2026.12.4 (#547): the address of the engine's web apps as a browser reaches it, without `/engine-rest`. Set it before taking a newer image. `CRM_URL` is the address of the CRM; with it, Flevoland's landing page shows a CRM card.

Tenant paths such as `/amsterdam` open the right tenant, but the image serves them the root page: a shared link shows the generic title and description, not the tenant's (#554).
