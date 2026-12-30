# The CRM as one image: EspoCRM with IOU's module (module/ and client/) and start script
# (start.sh), so that running it needs no checkout of this repository.
# linux/amd64 only. Build context: the repository root. Built by
# .github/workflows/images.yml.
#   docker build -f crm/Dockerfile -t iou-crm:local .
#
# The root docker-compose.yml shows the settings (service crm-web). The scheduled
# jobs run from the same image, with the entrypoint docker-daemon.sh (crm-jobs).
# Published for organisations that run IOU themselves, with
# linked-data-explorer's deploy/compose/compose.yaml.
FROM espocrm:10.0.11-apache@sha256:f20fbaad7d54771c1b6062bd6946d5cb50f4eb4cce232b8c7c4e08789f860e41
ARG VERSION_LABEL=unknown
ARG REVISION=unknown

LABEL org.opencontainers.image.title="iou-crm" \
      org.opencontainers.image.version="${VERSION_LABEL}" \
      org.opencontainers.image.revision="${REVISION}" \
      org.opencontainers.image.source="https://github.com/open-regels/ronl-business-api" \
      org.opencontainers.image.licenses="AGPL-3.0-or-later"

# Root-owned; start.sh copies the module into EspoCRM's folder at each start.
COPY crm/start.sh /iou-crm/start.sh
COPY crm/module /iou-crm/module
COPY crm/client /iou-crm/client

# Answers only after start.sh is done; the first start installs EspoCRM.
HEALTHCHECK --interval=30s --timeout=5s --start-period=180s --retries=4 \
  CMD ["php", "-r", "exit(@file_get_contents('http://127.0.0.1/') ? 0 : 1);"]
ENTRYPOINT ["sh", "/iou-crm/start.sh"]
