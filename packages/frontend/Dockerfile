# RONL Business API frontend container image (#553): the neutral image build
# (#552) plus the small static server ttl-editor and linked-data-explorer share,
# which writes config.js from the environment at start-up, so one image serves
# every organisation. linux/amd64 only. Build context: the repository root.
# Built by .github/workflows/images.yml; after linked-data-explorer's
# lde-frontend image.
#   docker build -f packages/frontend/Dockerfile -t rba-frontend:local .
#
# Tenant paths such as /amsterdam get the root index.html, not the tenant's own
# page: the app picks the tenant from the path, but a shared link shows the
# generic title (#554).

# ---- build ------------------------------------------------------------------
FROM node:24.23.0-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f AS build
WORKDIR /src

# npm ci with workspaces needs every workspace manifest the lockfile names.
# Install scripts are not needed: nothing the frontend build uses compiles.
COPY package.json package-lock.json ./
COPY packages/backend/package.json ./packages/backend/
COPY packages/frontend/package.json ./packages/frontend/
COPY packages/pa-cockpit/package.json ./packages/pa-cockpit/
COPY packages/pa-demo/package.json ./packages/pa-demo/
COPY packages/public-site/package.json ./packages/public-site/
COPY packages/shared/package.json ./packages/shared/
RUN npm ci --ignore-scripts

# The frontend and the two workspaces it imports: @ronl/shared (built first,
# the frontend reads its dist) and @ronl/pa-cockpit (source). Of the committed
# .env files only .env.image is in the context (.dockerignore).
COPY packages/shared ./packages/shared
COPY packages/pa-cockpit ./packages/pa-cockpit
COPY packages/frontend ./packages/frontend
RUN npm run build --workspace=@ronl/shared

ARG VITE_BUILD_SHA=unknown
ARG VITE_BUILD_RUN=0
ENV VITE_BUILD_SHA=$VITE_BUILD_SHA \
    VITE_BUILD_RUN=$VITE_BUILD_RUN
# Placeholder addresses only (.env.image): the real ones arrive at start-up
# through config.js. The .invalid TLD never resolves, so a leaked placeholder
# fails loudly.
RUN npm run build:image --workspace=@ronl/frontend

WORKDIR /src/packages/frontend
# config.js must carry the placeholders, and the bundle must hold neither a
# tier host nor a placeholder: only config.js may name an address.
RUN node scripts/runtime-config.mjs --check-dist dist --app runtime-config.json \
    --expect apiUrl=https://api.invalid/v1 \
    --expect keycloakUrl=https://keycloak.invalid \
    --expect ldeApiUrl=https://lde.invalid/v1 \
    --expect operatonUrl=https://operaton.invalid \
    --forbid acc.api.open-regels.nl,api.open-regels.nl,acc.keycloak.open-regels.nl,keycloak.open-regels.nl,acc.backend.linkeddata.open-regels.nl,backend.linkeddata.open-regels.nl,acc.operaton.open-regels.nl,operaton.open-regels.nl,api.invalid,keycloak.invalid,lde.invalid,operaton.invalid \
 && node scripts/check-og.mjs image \
 && rm dist/staticwebapp.config.json

# ---- run --------------------------------------------------------------------
FROM node:24.23.0-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f
ARG VERSION_LABEL=unknown
ARG REVISION=unknown

LABEL org.opencontainers.image.title="rba-frontend" \
      org.opencontainers.image.version="${VERSION_LABEL}" \
      org.opencontainers.image.revision="${REVISION}" \
      org.opencontainers.image.source="https://github.com/open-regels/ronl-business-api" \
      org.opencontainers.image.licenses="EUPL-1.2"

WORKDIR /app
# dist stays root-owned: read-only to the runtime user, so a compromised server
# cannot change the page or the bundle every visitor loads. The one exception is
# config.js, which serve.mjs rewrites in place at start-up (writeFile on the
# existing file: it needs that file, not the directory).
COPY --from=build /src/packages/frontend/dist ./dist
RUN chown node:node dist/config.js
# The server and its settings file stay root-owned: read-only to the runtime
# user. No --headers module: RBA's frontend sends no Content-Security-Policy on
# Azure either.
COPY --from=build /src/packages/frontend/scripts/serve.mjs \
     /src/packages/frontend/scripts/runtime-config.mjs \
     /src/packages/frontend/runtime-config.json ./

USER node
# serve.mjs takes its port from --port only, not from PORT: 8080 is fixed here.
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD ["node","-e","fetch('http://127.0.0.1:8080/config.js').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
ENV NODE_ENV=production
EXPOSE 8080
CMD ["node", "serve.mjs", "--root", "dist", "--app", "runtime-config.json"]
