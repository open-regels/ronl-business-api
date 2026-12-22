#!/bin/sh
# Installs or updates the ACC Keycloak reconciler on vm-cprmv-acc (#578). Run
# with sudo from a checkout of this repository, as the runbook says
# (deployment/keycloak-acc/README.md). Running it again updates the installed
# reconciler and units; deploy-status.json says when the installed copy is
# behind the one in acc.
#
# It creates the system user keycloak-acc (in the docker group, which is
# root-equivalent, as CPRMV's cprmv user is), hands it /opt/keycloak-acc
# (including .env, kept 0600), creates backups/ (0700) and the status directory
# that Caddy serves, installs reconcile.sh and the two units, and enables the
# timer. The first run follows within about a minute.
#
# Env: KCACC_PREFIX (default empty) puts every path under it, for the tests.
set -eu

p=${KCACC_PREFIX:-}
here=$(cd "$(dirname "$0")" && pwd)
user=keycloak-acc
root=$p/opt/keycloak-acc
status_dir=$p/etc/caddy/sites.d/keycloak-acc/status

if [ -z "$p" ] && [ "$(id -u)" -ne 0 ]; then
  echo "run as root: sudo sh $0" >&2
  exit 1
fi
if [ ! -f "$root/.env" ]; then
  echo "$root/.env is missing: the reconciler needs the secrets there (see the runbook)" >&2
  exit 1
fi

if ! getent passwd "$user" >/dev/null; then
  useradd --system --create-home --home-dir /var/lib/keycloak-acc --shell /usr/sbin/nologin "$user"
fi
usermod -aG docker "$user"

install -d -m 0755 "$root" "$root/releases" "$root/themes"
install -d -m 0700 "$root/backups"
chown -R "$user:$user" "$root"
chmod 0600 "$root/.env"

install -d -m 0755 "$status_dir"
chown "$user:$user" "$status_dir"

install -D -m 0755 "$here/reconcile.sh" "$p/usr/local/lib/keycloak-acc/reconcile.sh"
install -D -m 0644 "$here/keycloak-acc-reconcile.service" "$p/etc/systemd/system/keycloak-acc-reconcile.service"
install -D -m 0644 "$here/keycloak-acc-reconcile.timer" "$p/etc/systemd/system/keycloak-acc-reconcile.timer"

systemctl daemon-reload
systemctl enable --now keycloak-acc-reconcile.timer
echo "installed; the first run follows within about a minute: sudo journalctl -u keycloak-acc-reconcile.service"
