#!/usr/bin/env bats
# Tests for deployment/operaton-acc/reconciler/install.sh. OPACC_PREFIX puts
# every path under a temporary directory; useradd, usermod, getent, chown and
# systemctl are the stubs in test/install-stubs/, which log to
# $STUB_DIR/calls.log. getent finds the user once useradd ran, or when
# $STUB_DIR/user_exists exists.

setup() {
  SRC="$(cd "$BATS_TEST_DIRNAME/.." && pwd)"
  export STUB_DIR="$BATS_TEST_TMPDIR/stub"
  mkdir -p "$STUB_DIR"
  export PATH="$SRC/test/install-stubs:$PATH"
  export OPACC_PREFIX="$BATS_TEST_TMPDIR/root"
  P=$OPACC_PREFIX
  mkdir -p "$P/opt/operaton-acc"
  printf 'OPERATON_ADMIN_PASSWORD=x\n' >"$P/opt/operaton-acc/.env"
  chmod 0644 "$P/opt/operaton-acc/.env"
}

install_it() { sh "$SRC/install.sh"; }
calls() { cat "$STUB_DIR/calls.log" 2>/dev/null || true; }
# absent <grep args>: no match. Not `! grep`: bats ignores a failing `!` line
# unless it is the last of its test.
absent() { if grep "$@"; then return 1; fi; }

@test "install creates the user once and adds it to docker" {
  run install_it
  [ "$status" -eq 0 ]
  calls | grep -q '^useradd --system .*operaton-acc$'
  calls | grep -q '^usermod -aG docker operaton-acc$'
  rm "$STUB_DIR/calls.log"
  run install_it
  [ "$status" -eq 0 ]
  absent '^useradd' "$STUB_DIR/calls.log"
  calls | grep -q '^usermod -aG docker operaton-acc$'
}

@test "install hands /opt/operaton-acc to the user and keeps .env 0600" {
  run install_it
  [ "$status" -eq 0 ]
  calls | grep -q "^chown -R operaton-acc:operaton-acc $P/opt/operaton-acc\$"
  [ "$(stat -c %a "$P/opt/operaton-acc/.env")" = 600 ]
}

@test "install creates backups 0700 and the status directory" {
  run install_it
  [ "$status" -eq 0 ]
  [ "$(stat -c %a "$P/opt/operaton-acc/backups")" = 700 ]
  [ -d "$P/etc/caddy/sites.d/operaton-acc/status" ]
  calls | grep -q "^chown operaton-acc:operaton-acc $P/etc/caddy/sites.d/operaton-acc/status\$"
}

@test "install puts the reconciler and the units in place and enables the timer" {
  run install_it
  [ "$status" -eq 0 ]
  cmp "$SRC/reconcile.sh" "$P/usr/local/lib/operaton-acc/reconcile.sh"
  [ "$(stat -c %a "$P/usr/local/lib/operaton-acc/reconcile.sh")" = 755 ]
  cmp "$SRC/operaton-acc-reconcile.service" "$P/etc/systemd/system/operaton-acc-reconcile.service"
  cmp "$SRC/operaton-acc-reconcile.timer" "$P/etc/systemd/system/operaton-acc-reconcile.timer"
  calls | grep -q '^systemctl daemon-reload$'
  calls | grep -q '^systemctl enable --now operaton-acc-reconcile.timer$'
}

@test "install refuses without /opt/operaton-acc/.env" {
  rm "$P/opt/operaton-acc/.env"
  run install_it
  [ "$status" -ne 0 ]
  [ -z "$(calls)" ]
  [ ! -e "$P/usr/local/lib/operaton-acc/reconcile.sh" ]
}

@test "the units run the installed reconciler as operaton-acc every 2 minutes" {
  grep -qx 'User=operaton-acc' "$SRC/operaton-acc-reconcile.service"
  grep -qx 'Type=oneshot' "$SRC/operaton-acc-reconcile.service"
  grep -qx 'ExecStart=/usr/local/lib/operaton-acc/reconcile.sh' "$SRC/operaton-acc-reconcile.service"
  grep -qx 'OnUnitActiveSec=2min' "$SRC/operaton-acc-reconcile.timer"
  grep -qx 'Unit=operaton-acc-reconcile.service' "$SRC/operaton-acc-reconcile.timer"
}
