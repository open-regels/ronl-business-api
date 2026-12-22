#!/usr/bin/env bats
# Tests for deployment/keycloak-acc/reconciler/install.sh. KCACC_PREFIX puts
# every path under a temporary directory; useradd, usermod, getent, chown and
# systemctl are the stubs in test/install-stubs/, which log to
# $STUB_DIR/calls.log. getent finds the user once useradd ran, or when
# $STUB_DIR/user_exists exists.

setup() {
  SRC="$(cd "$BATS_TEST_DIRNAME/.." && pwd)"
  export STUB_DIR="$BATS_TEST_TMPDIR/stub"
  mkdir -p "$STUB_DIR"
  export PATH="$SRC/test/install-stubs:$PATH"
  export KCACC_PREFIX="$BATS_TEST_TMPDIR/root"
  P=$KCACC_PREFIX
  mkdir -p "$P/opt/keycloak-acc/themes/ronl"
  printf 'KEYCLOAK_ADMIN_PASSWORD=x\n' >"$P/opt/keycloak-acc/.env"
  chmod 0644 "$P/opt/keycloak-acc/.env"
}

install_it() { sh "$SRC/install.sh"; }
calls() { cat "$STUB_DIR/calls.log" 2>/dev/null || true; }

@test "install creates the user once and adds it to docker" {
  run install_it
  [ "$status" -eq 0 ]
  calls | grep -q '^useradd --system .*keycloak-acc$'
  calls | grep -q '^usermod -aG docker keycloak-acc$'
  rm "$STUB_DIR/calls.log"
  run install_it
  [ "$status" -eq 0 ]
  ! calls | grep -q '^useradd'
  calls | grep -q '^usermod -aG docker keycloak-acc$'
}

@test "install hands /opt/keycloak-acc to the user and keeps .env 0600" {
  run install_it
  [ "$status" -eq 0 ]
  calls | grep -q "^chown -R keycloak-acc:keycloak-acc $P/opt/keycloak-acc\$"
  [ "$(stat -c %a "$P/opt/keycloak-acc/.env")" = 600 ]
}

@test "install creates backups 0700 and the status directory" {
  run install_it
  [ "$status" -eq 0 ]
  [ "$(stat -c %a "$P/opt/keycloak-acc/backups")" = 700 ]
  [ -d "$P/etc/caddy/sites.d/keycloak-acc/status" ]
  calls | grep -q "^chown keycloak-acc:keycloak-acc $P/etc/caddy/sites.d/keycloak-acc/status\$"
}

@test "install puts the reconciler and the units in place and enables the timer" {
  run install_it
  [ "$status" -eq 0 ]
  cmp "$SRC/reconcile.sh" "$P/usr/local/lib/keycloak-acc/reconcile.sh"
  [ "$(stat -c %a "$P/usr/local/lib/keycloak-acc/reconcile.sh")" = 755 ]
  cmp "$SRC/keycloak-acc-reconcile.service" "$P/etc/systemd/system/keycloak-acc-reconcile.service"
  cmp "$SRC/keycloak-acc-reconcile.timer" "$P/etc/systemd/system/keycloak-acc-reconcile.timer"
  calls | grep -q '^systemctl daemon-reload$'
  calls | grep -q '^systemctl enable --now keycloak-acc-reconcile.timer$'
}

@test "install refuses without /opt/keycloak-acc/.env" {
  rm "$P/opt/keycloak-acc/.env"
  run install_it
  [ "$status" -ne 0 ]
  [ -z "$(calls)" ]
  [ ! -e "$P/usr/local/lib/keycloak-acc/reconcile.sh" ]
}

@test "the units run the installed reconciler as keycloak-acc every 2 minutes" {
  grep -qx 'User=keycloak-acc' "$SRC/keycloak-acc-reconcile.service"
  grep -qx 'Type=oneshot' "$SRC/keycloak-acc-reconcile.service"
  grep -qx 'ExecStart=/usr/local/lib/keycloak-acc/reconcile.sh' "$SRC/keycloak-acc-reconcile.service"
  grep -qx 'OnUnitActiveSec=2min' "$SRC/keycloak-acc-reconcile.timer"
  grep -qx 'Unit=keycloak-acc-reconcile.service' "$SRC/keycloak-acc-reconcile.timer"
}
