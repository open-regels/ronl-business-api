#!/usr/bin/env bash
# Adds LDE_API_URL and CPRMV_URL to the ACC backend's App Service settings.
#
# Why: since #553 the backend has no default for either. The defaults pointed
# at the ACC LDE backend and the ACC CPRMV, and ACC relied on them: it sets
# neither. Without these settings the ACC backend refuses to start after the
# #553 deploy. PROD already sets both.
#
# What it changes: on ronl-business-api-acc (rg-ronl-acc), it sets each of the
# two settings that is missing, to the value ACC used through the default. A
# setting that is already there is left alone, whatever its value. Nothing
# else changes. Run it once before the #553 pull request merges.
#
#   bash scripts/azure-acc-lde-cprmv-settings.sh --dry-run   # show, change nothing
#   bash scripts/azure-acc-lde-cprmv-settings.sh
#
# Needs: az, signed in to the subscription that holds rg-ronl-acc.
set -euo pipefail

APP=ronl-business-api-acc
RG=rg-ronl-acc
HEALTH=https://acc.api.open-regels.nl/v1/health

dry_run=false
case "${1:-}" in
  --dry-run) dry_run=true ;;
  '') ;;
  *) echo "Usage: $0 [--dry-run]" >&2; exit 2 ;;
esac

current() {
  az webapp config appsettings list -g "$RG" -n "$APP" \
    --query "[?name=='$1'].value | [0]" -o tsv
}

wanted_names=(LDE_API_URL CPRMV_URL)
wanted_values=(
  "https://acc.backend.linkeddata.open-regels.nl/v1"
  "https://acc.cprmv.open-regels.nl/mcp/"
)

to_set=()
for i in "${!wanted_names[@]}"; do
  name=${wanted_names[$i]}
  value=$(current "$name")
  if [ -n "$value" ]; then
    echo "$name is already set to $value: left alone"
  else
    echo "$name is missing: will set ${wanted_values[$i]}"
    to_set+=("$name=${wanted_values[$i]}")
  fi
done

if [ "${#to_set[@]}" -eq 0 ]; then
  echo "Nothing to do."
  exit 0
fi

if [ "$dry_run" = true ]; then
  echo "Dry run: nothing changed."
  exit 0
fi

uptime_before=$(curl -s --max-time 10 "$HEALTH" | sed -n 's/.*"uptime":\([0-9.]*\).*/\1/p' || true)

az webapp config appsettings set -g "$RG" -n "$APP" --settings "${to_set[@]}" -o none

# appsettings set often prints nothing: confirm with list.
for i in "${!wanted_names[@]}"; do
  name=${wanted_names[$i]}
  value=$(current "$name")
  [ -n "$value" ] || { echo "$name is still missing after the set" >&2; exit 1; }
  echo "$name = $value"
done

# The backend reads its settings at start-up only. Say whether it restarted.
sleep 20
uptime_after=$(curl -s --max-time 10 "$HEALTH" | sed -n 's/.*"uptime":\([0-9.]*\).*/\1/p' || true)
echo "uptime before: ${uptime_before:-unknown}, after: ${uptime_after:-unknown}"
if [ -n "$uptime_before" ] && [ -n "$uptime_after" ] \
  && awk -v a="$uptime_after" -v b="$uptime_before" 'BEGIN { exit !(a < b) }'; then
  echo "The backend restarted and runs with the new settings."
else
  echo "No restart seen. Until the #553 deploy restarts it, the running backend"
  echo "keeps using its defaults, which name the same addresses; nothing breaks."
  echo "To restart now: az webapp restart -g $RG -n $APP"
fi
