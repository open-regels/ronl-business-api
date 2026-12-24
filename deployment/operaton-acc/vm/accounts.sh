#!/bin/sh
# accounts.sh CHECKOUT: create the accounts of ACC's Operaton engine (#547),
# with deployment/vm/operaton/provision-accounts.sh from that checkout of this
# repository, then check that the engine is closed. Run after the reconciler
# has started the engine; safe to repeat (an existing password is not changed).
#
# Runs as root through `az vm run-command`.
# Env: OPERATON_ADMIN_PASSWORD (demo's, as given to secrets.sh),
# PW_RBABACKENDACC, PW_LDEBACKENDACC, PUBLIC_READER_PASSWORD (as given to
# secrets.sh). Each at least 24 characters.
#
# Passes on the output of provision-accounts.sh with every password masked.
# Ends with the line DONE on success only.
set -eu
LC_ALL=C
export LC_ALL

URL=http://127.0.0.1:8082/engine-rest
SECRETS='OPERATON_ADMIN_PASSWORD PW_RBABACKENDACC PW_LDEBACKENDACC PUBLIC_READER_PASSWORD'

die() {
  echo "accounts: $1" >&2
  exit 1
}

# A password ends up in JSON, where quotes and backslashes change its meaning.
for name in $SECRETS; do
  eval "value=\${$name:-}"
  [ -n "$value" ] || die "$name is missing or empty"
  [ "${#value}" -ge 24 ] || die "$name is shorter than 24 characters"
  case $value in
    *[!A-Za-z0-9+/=_-]*) die "$name holds a character outside A-Z a-z 0-9 + / = _ -" ;;
  esac
  export "${name?}"
done

[ $# -eq 1 ] || die "usage: accounts.sh CHECKOUT"
provision=$1/deployment/vm/operaton/provision-accounts.sh
[ -f "$provision" ] || die "no $provision"

# Replaces every password in the input by ***, the longest first. awk reads them
# from the environment: an argument would show in `ps`.
mask() {
  SECRETS=$SECRETS awk '
    BEGIN {
      n = split(ENVIRON["SECRETS"], name, " ")
      for (i = 1; i <= n; i++) secret[i] = ENVIRON[name[i]]
      for (i = 2; i <= n; i++)
        for (j = i; j > 1 && length(secret[j]) > length(secret[j - 1]); j--) {
          t = secret[j]; secret[j] = secret[j - 1]; secret[j - 1] = t
        }
    }
    {
      for (i = 1; i <= n; i++)
        while ((at = index($0, secret[i])) > 0)
          $0 = substr($0, 1, at - 1) "***" substr($0, at + length(secret[i]))
      print
    }'
}

export OPERATON_URL="$URL" OPERATON_ADMIN_USER=demo
export SERVICE_ACCOUNTS='rbaBackendAcc ldeBackendAcc'
export EXISTING_ADMIN_MEMBERS=

# Not piped straight into mask: the exit code would be mask's.
status=0
output=$(sh "$provision" 2>&1) || status=$?
printf '%s\n' "$output" | mask
if [ "$status" -ne 0 ]; then
  echo "accounts: provision-accounts.sh failed (exit $status)" >&2
  exit "$status"
fi

code() { curl -s -o /dev/null -w '%{http_code}' -m 30 "$@" || true; }

got=$(code -u demo:demo "$URL/version")
[ "$got" = 401 ] ||
  die "NOT CLOSED: demo with the default password demo answered $got on $URL/version, expected 401"
# The right password still has to work, straight after the wrong one. It goes to
# curl on stdin, not as an argument.
got=$(printf 'user = "demo:%s"\n' "$OPERATON_ADMIN_PASSWORD" | code -K - "$URL/version")
[ "$got" = 200 ] ||
  die "the engine refused the right password right after a wrong one (answered $got on $URL/version, expected 200), so its login lock is probably on: deployment/operaton-acc/compose.yml switches it off with loginMaxAttempts and loginDelayBase"
got=$(code "$URL/version")
[ "$got" = 401 ] ||
  die "NOT CLOSED: a request without a login answered $got on $URL/version, expected 401"
echo "checked: demo:demo and a request without a login are refused (401), demo's password works"

echo DONE
