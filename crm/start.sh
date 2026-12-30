#!/bin/sh
# start.sh: starts EspoCRM with the IOU settings, as the service crm-web. It
#
#   1. puts the module Iou (crm/module, and crm/client for the browser) in
#      EspoCRM's folders for customizations;
#   2. runs the image's own entrypoint, which installs EspoCRM on the first start
#      and upgrades the database after a new image version;
#   3. rebuilds, which adds the module's fields to the database, and runs the
#      module's command iou-setup: address, sign-in, teams and roles;
#   4. starts the web server.
#
# The module is copied, not mounted in place: the entrypoint changes the owner of
# everything in those folders, which fails on a read-only mount and would change the
# files of this checkout on a writable one.
set -eu

modules=/var/www/html/custom/Espo/Modules
mkdir -p "$modules"
rm -rf "$modules/Iou"
cp -R /iou-crm/module/Iou "$modules/Iou"

client=/var/www/html/client/custom/modules
mkdir -p "$client"
rm -rf "$client/iou"
cp -R /iou-crm/client/iou "$client/iou"

# Optional: at most this many requests at the same time, for a container with a
# memory limit. Apache's own limit is 150 processes.
if [ -n "${CRM_MAX_WORKERS:-}" ]; then
  case $CRM_MAX_WORKERS in
    *[!0-9]* | 0*)
      echo "start.sh: CRM_MAX_WORKERS is not a number above 0: $CRM_MAX_WORKERS" >&2
      exit 1
      ;;
  esac
  echo "MaxRequestWorkers $CRM_MAX_WORKERS" >/etc/apache2/conf-enabled/iou-workers.conf
fi

# The entrypoint installs and upgrades only for a command whose name starts with
# "apache2", and runs that command last. This one does steps 3 and 4.
cat > /usr/local/bin/apache2-iou <<'SH'
#!/bin/sh
set -eu
bin/command rebuild
bin/command iou-setup
chown -R www-data:www-data data custom client/custom
exec apache2-foreground
SH
chmod 755 /usr/local/bin/apache2-iou

exec docker-entrypoint.sh apache2-iou
