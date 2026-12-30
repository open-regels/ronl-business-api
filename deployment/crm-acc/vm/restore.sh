#!/bin/sh
# restore.sh RELEASE BACKUP: puts back a back-up of ACC's CRM on vm-cprmv-acc
# (#615) and starts RELEASE on it. BACKUP is the name of a dump in
# /opt/crm-acc/backups/, <time>-before-<release>.dump; the archive of the files
# beside it is restored with it. RELEASE is a directory in /opt/crm-acc/releases/
# with the EspoCRM and PostgreSQL that made the back-up. Everything done in the
# CRM since then is lost. See ../README.md, "Going back to a back-up".
#
# Runs as root through `az vm run-command`. Needs the hold file, so that the
# reconciler keeps its hands off; removes neither that nor the back-up.
# Env: CRACC_ROOT (default /opt/crm-acc), for the tests.
#
# Both files are read to the end before anything is removed. If it stops after
# that, run it again: it starts from the back-up each time. Ends with the line
# DONE on success only.
set -eu

root=${CRACC_ROOT:-/opt/crm-acc}

die() {
  echo "restore: $1" >&2
  exit 1
}

if [ $# -ne 2 ]; then die "usage: restore.sh RELEASE BACKUP"; fi
case $1 in '' | *[!0-9a-f]*) die "not a release id: $1" ;; esac
case $2 in
*/* | .*) die "give the name of the dump only, without a directory" ;;
*.dump) ;;
*) die "not a dump: $2" ;;
esac
file=$root/releases/$1/compose.yml
dump=$root/backups/$2
files=${dump%.dump}.files.tar.gz
[ -e "$root/hold" ] || die "write the hold file first ($root/hold). Nothing was changed"
for f in "$file" "$dump" "$files" "$root/.env"; do
  [ -s "$f" ] || die "no $f, or it is empty. Nothing was changed"
done

compose() { docker compose -p crm-acc -f "$file" --env-file "$root/.env" "$@"; }

gzip -t "$files" || die "$files is damaged. Nothing was changed"
tar -tzf "$files" | grep -qx 'data/config-internal.php' ||
  die "$files holds no data/config-internal.php. Nothing was changed"

compose stop crm-acc-jobs crm-acc
compose up -d --wait crm-acc-postgres
again="Nothing was removed; the CRM is stopped"
docker exec -i crm-acc-postgres pg_restore -f /dev/null <"$dump" ||
  die "the dump cannot be read (above). $again"

docker exec crm-acc-postgres dropdb -U crm --if-exists --force crm
docker exec crm-acc-postgres createdb -U crm crm
docker exec -i crm-acc-postgres pg_restore -U crm -d crm --no-owner --role=crm \
  --no-privileges --single-transaction --exit-on-error <"$dump"
echo "restored: the database"

# shellcheck disable=SC2016 # expanded in the container
compose run --rm --no-deps -T --entrypoint sh crm-acc-jobs -c 'set -e
cd /var/www/html
find data custom client/custom -mindepth 1 -delete
tar -xzf -' <"$files"
echo "restored: the files"

compose up -d --wait --wait-timeout 420
echo "started: release $1"

echo DONE
