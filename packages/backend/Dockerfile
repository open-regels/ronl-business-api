# RONL Business API backend container image (#553). linux/amd64 only. Build
# context: the repository root. Built by .github/workflows/images.yml; after
# linked-data-explorer's lde-backend image.
#   docker build -f packages/backend/Dockerfile -t rba-backend:local .
#
# Every address arrives at start-up through the environment; the image names
# no open-regels.nl tier host. docs/container-images.md lists the settings.

# ---- build ------------------------------------------------------------------
FROM node:24.23.0-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f AS build
WORKDIR /src

# npm ci with workspaces needs every workspace manifest the lockfile names.
# Install scripts are not needed: no dependency of the backend compiles, and
# the root ones (husky, the deps marker) are for development checkouts.
COPY package.json package-lock.json ./
COPY packages/backend/package.json ./packages/backend/
COPY packages/frontend/package.json ./packages/frontend/
COPY packages/pa-cockpit/package.json ./packages/pa-cockpit/
COPY packages/pa-demo/package.json ./packages/pa-demo/
COPY packages/public-site/package.json ./packages/public-site/
COPY packages/shared/package.json ./packages/shared/
RUN npm ci --ignore-scripts

COPY packages/shared ./packages/shared
COPY packages/backend ./packages/backend
# @ronl/shared first: the backend compiles against its dist. The backend's
# prebuild writes openapi/openapi.json.
RUN npm run build --workspace=@ronl/shared \
 && npm run build --workspace=@ronl/backend \
 && test -f packages/backend/dist/index.js

# Production dependencies only, staged exactly as azure-backend-acc.yml's
# "Prepare deployment package" stages them, so the image and the Azure artifact
# hold the same tree: the root manifest and lockfile and the backend's and
# shared's manifests, both prepare scripts dropped (husky and tsc are dev
# dependencies), installed for the backend workspace from the lockfile.
WORKDIR /prod
RUN mkdir -p packages/backend packages/shared \
 && cp /src/package.json /src/package-lock.json ./ \
 && cp /src/packages/backend/package.json packages/backend/ \
 && cp /src/packages/shared/package.json packages/shared/ \
 && npm pkg delete scripts.prepare scripts.postinstall \
 && npm pkg delete scripts.prepare --workspace=@ronl/shared \
 && npm ci --omit=dev --ignore-scripts --workspace=@ronl/backend --no-audit --no-fund

# A package the lockfile records under packages/backend/node_modules belongs in
# the backend's own node_modules, which in /app is the top level. A package
# that is also hoisted cannot live there twice: fail rather than guess, as the
# Azure workflow does. Then @ronl/shared replaces the workspace link with its
# real content.
RUN set -e; nested=packages/backend/node_modules; pkgs=""; \
    if [ -d "$nested" ]; then \
      for entry in "$nested"/[!.]*; do \
        [ -e "$entry" ] || continue; n=$(basename "$entry"); \
        case "$n" in @*) for s in "$entry"/*; do pkgs="$pkgs $n/$(basename "$s")"; done ;; *) pkgs="$pkgs $n" ;; esac; \
      done; \
    fi; \
    echo "packages/backend/node_modules holds:${pkgs:- nothing}"; \
    for p in $pkgs; do \
      if [ -e "node_modules/$p" ]; then echo "$p is installed both hoisted and under packages/backend" >&2; exit 1; fi; \
      mkdir -p "node_modules/$(dirname "$p")"; cp -r "$nested/$p" "node_modules/$p"; \
    done; \
    rm -rf node_modules/@ronl; \
    mkdir -p node_modules/@ronl/shared; \
    cp -r /src/packages/shared/dist /src/packages/shared/package.json node_modules/@ronl/shared/; \
    echo "Production dependencies: $(ls node_modules | wc -l) top-level entries"

ARG BUILD_SHA=unknown
ARG BUILD_RUN=0
ARG BUILD_RUN_ID=0
# Same file, same shape as the Azure artifact's: /v1/health's `build` block.
ENV BUILD_SHA=$BUILD_SHA BUILD_RUN=$BUILD_RUN BUILD_RUN_ID=$BUILD_RUN_ID

# Assemble the runtime tree and check it, as the deploy package does. tsc
# compiles the test files too (86 of them); they have no place in an image.
# The tier-host check covers the code and the OpenAPI document, whose server
# and OAuth URLs are placeholders filled in per response (src/openapi/servers.ts).
WORKDIR /src/packages/backend
RUN find dist \( -name '*.test.js' -o -name '*.test.js.map' -o -name '*.test.d.ts' -o -name '*.test.d.ts.map' \) -delete \
 && node -e "require('fs').writeFileSync('build-info.json', JSON.stringify({sha: process.env.BUILD_SHA, run: process.env.BUILD_RUN, runId: process.env.BUILD_RUN_ID}))" \
 && mkdir -p /app/openapi \
 && cp -r dist package.json build-info.json /app/ \
 && cp openapi/openapi.json /app/openapi/ \
 && cp -r /prod/node_modules /app/node_modules \
 && cd /app \
 && node -e "require.resolve('@ronl/shared', { paths: ['/app'] })" \
 && test -s openapi/openapi.json \
 && test -f node_modules/operaton-mcp/dist/index.js \
 && { grep -rlE 'acc\.api\.open-regels\.nl|(^|[^.a-z0-9-])api\.open-regels\.nl|acc\.keycloak\.open-regels\.nl|(^|[^.a-z0-9-])keycloak\.open-regels\.nl|acc\.backend\.linkeddata\.open-regels\.nl|(^|[^.a-z0-9-])backend\.linkeddata\.open-regels\.nl' dist openapi; [ $? -eq 1 ] || { echo "A tier hostname is in the files above (or grep failed)" >&2; exit 1; }; }

# ---- run --------------------------------------------------------------------
FROM node:24.23.0-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f
ARG VERSION_LABEL=unknown
ARG REVISION=unknown

LABEL org.opencontainers.image.title="rba-backend" \
      org.opencontainers.image.version="${VERSION_LABEL}" \
      org.opencontainers.image.revision="${REVISION}" \
      org.opencontainers.image.source="https://github.com/open-regels/ronl-business-api" \
      org.opencontainers.image.licenses="EUPL-1.2"

# The application tree stays root-owned: read-only to the runtime user. The one
# exception is logs/, which the logger writes relative to the working directory.
# The working directory is /app: the MCP providers start dist/mcp-servers/*
# relative to it.
COPY --from=build /app /app
WORKDIR /app
RUN mkdir logs && chown node:node logs

USER node
# /live, not /ready or /v1/health: those depend on Operaton (and Keycloak),
# which this container's own health should not.
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD ["node","-e","fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/v1/health/live').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
ENV NODE_ENV=production PORT=8080 HOST=0.0.0.0
EXPOSE 8080
CMD ["node", "dist/index.js"]
