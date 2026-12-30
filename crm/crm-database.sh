#!/bin/sh
# crm-database.sh: the login role crm and the database crm, owned by it, in the
# own profile's PostgreSQL, for the CRM (profile crm). EspoCRM creates its tables
# itself.
#
# Run by the one-shot service crm-database on every start with --profile crm, so
# an installation whose data volume existed before the CRM was switched on gets
# them too. Idempotent: creates only what is missing, and never changes an
# existing role's password.
#
#   PGHOST             the stack's PostgreSQL service (postgres)
#   PGUSER             its superuser (postgres)
#   PGPASSWORD         that superuser's password (POSTGRES_PASSWORD)
#   CRM_DB_PASSWORD    the password for a NEW role crm

set -eu

: "${PGHOST:?PGHOST is required}"
: "${PGPASSWORD:?PGPASSWORD is required}"
: "${CRM_DB_PASSWORD:?CRM_DB_PASSWORD is required}"
export PGUSER="${PGUSER:-postgres}"
export PGDATABASE=postgres

q() { psql -v ON_ERROR_STOP=1 -X -q -t -A "$@"; }

added=0

if [ -z "$(q -c "SELECT 1 FROM pg_roles WHERE rolname = 'crm'")" ]; then
  q -v crm_password="$CRM_DB_PASSWORD" <<'SQL'
CREATE ROLE crm LOGIN PASSWORD :'crm_password';
SQL
  echo "crm-database: added role crm"
  added=$((added + 1))
fi

# CREATE DATABASE cannot run inside a transaction block, so on its own.
if [ -z "$(q -c "SELECT 1 FROM pg_database WHERE datname = 'crm'")" ]; then
  q -c 'CREATE DATABASE crm OWNER crm'
  echo "crm-database: added database crm"
  added=$((added + 1))
fi

if [ "$added" = 0 ]; then
  echo "crm-database: nothing to add, role crm and database crm are there"
fi
