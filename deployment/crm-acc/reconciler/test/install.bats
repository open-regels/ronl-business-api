#!/usr/bin/env bats
# Tests for deployment/crm-acc/reconciler/install.sh. CRACC_PREFIX puts
# every path under a temporary directory; useradd, usermod, getent, chown and
# systemctl are the stubs in test/install-stubs/, which log to
# $STUB_DIR/calls.log. getent finds the user once useradd ran, or when
# $STUB_DIR/user_exists exists.

setup() {
  SRC="$(cd "$BATS_TEST_DIRNAME/.." && pwd)"
  export STUB_DIR="$BATS_TEST_TMPDIR/stub"
  mkdir -p "$STUB_DIR"
  export PATH="$SRC/test/install-stubs:$PATH"
  export CRACC_PREFIX="$BATS_TEST_TMPDIR/root"
  P=$CRACC_PREFIX
  mkdir -p "$P/opt/crm-acc"
  printf 'CRM_ADMIN_PASSWORD=x\n' >"$P/opt/crm-acc/.env"
  chmod 0644 "$P/opt/crm-acc/.env"
}

install_it() { sh "$SRC/install.sh"; }
calls() { cat "$STUB_DIR/calls.log" 2>/dev/null || true; }
# absent <grep args>: no match. Not `! grep`: bats ignores a failing `!` line
# unless it is the last of its test.
absent() { if grep "$@"; then return 1; fi; }

@test "install creates the user once and adds it to docker" {
  run install_it
  [ "$status" -eq 0 ]
  calls | grep -q '^useradd --system .*crm-acc$'
  calls | grep -q '^usermod -aG docker crm-acc$'
  rm "$STUB_DIR/calls.log"
  run install_it
  [ "$status" -eq 0 ]
  absent '^useradd' "$STUB_DIR/calls.log"
  calls | grep -q '^usermod -aG docker crm-acc$'
}

@test "install hands /opt/crm-acc to the user and keeps .env 0600" {
  run install_it
  [ "$status" -eq 0 ]
  calls | grep -q "^chown -R crm-acc:crm-acc $P/opt/crm-acc\$"
  [ "$(stat -c %a "$P/opt/crm-acc/.env")" = 600 ]
}

@test "install creates backups 0700 and the status directory" {
  run install_it
  [ "$status" -eq 0 ]
  [ "$(stat -c %a "$P/opt/crm-acc/backups")" = 700 ]
  [ -d "$P/etc/caddy/sites.d/crm-acc/status" ]
  calls | grep -q "^chown crm-acc:crm-acc $P/etc/caddy/sites.d/crm-acc/status\$"
}

@test "install puts the reconciler and the units in place and enables the timer" {
  run install_it
  [ "$status" -eq 0 ]
  cmp "$SRC/reconcile.sh" "$P/usr/local/lib/crm-acc/reconcile.sh"
  [ "$(stat -c %a "$P/usr/local/lib/crm-acc/reconcile.sh")" = 755 ]
  cmp "$SRC/crm-acc-reconcile.service" "$P/etc/systemd/system/crm-acc-reconcile.service"
  cmp "$SRC/crm-acc-reconcile.timer" "$P/etc/systemd/system/crm-acc-reconcile.timer"
  calls | grep -q '^systemctl daemon-reload$'
  calls | grep -q '^systemctl enable --now crm-acc-reconcile.timer$'
}

@test "install refuses without /opt/crm-acc/.env" {
  rm "$P/opt/crm-acc/.env"
  run install_it
  [ "$status" -ne 0 ]
  [ -z "$(calls)" ]
  [ ! -e "$P/usr/local/lib/crm-acc/reconcile.sh" ]
}

@test "the units run the installed reconciler as crm-acc every 2 minutes" {
  grep -qx 'User=crm-acc' "$SRC/crm-acc-reconcile.service"
  grep -qx 'Type=oneshot' "$SRC/crm-acc-reconcile.service"
  grep -qx 'ExecStart=/usr/local/lib/crm-acc/reconcile.sh' "$SRC/crm-acc-reconcile.service"
  grep -qx 'OnUnitActiveSec=2min' "$SRC/crm-acc-reconcile.timer"
  grep -qx 'Unit=crm-acc-reconcile.service' "$SRC/crm-acc-reconcile.timer"
}
