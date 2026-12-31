#!/usr/bin/env bash
# Tear down the whole demo: every resource in the resource group, plus the parts
# that outlive a resource-group delete.
#
#   ./scripts/down.sh --confirm
#
# Idempotent: safe to re-run after an interruption, and safe when nothing exists.
#
# Why more than "az group delete":
#   - Foundry (AI Services) accounts are soft-deleted for 48 hours. Until purged, the
#     name stays reserved and the account counts against the subscription's limits.
#   - Log Analytics workspaces are soft-deleted for 14 days unless force-deleted.
#   - A budget scoped to the resource group is removed explicitly first.
source "$(dirname "$0")/_common.sh"

if [[ "${1:-}" != "--confirm" ]]; then
  cat <<EOF
This deletes resource group '$RG' and everything in it, in subscription '$SUBSCRIPTION',
then purges any soft-deleted Foundry accounts from that group. It can't be undone.

  Re-run with:  ./scripts/down.sh --confirm
EOF
  exit 1
fi

use_subscription
SUB_ID=$(az account show --query id -o tsv)

if [[ "$(az group exists -n "$RG")" == "true" ]]; then
  step "Inventory of $RG"
  az resource list -g "$RG" --query "[].[name, type]" -o tsv | column -t

  FOUNDRY=$(az cognitiveservices account list -g "$RG" --query "[].name" -o tsv)

  step "Removing budgets scoped to $RG"
  BUDGETS=$(az rest --method get \
    --url "https://management.azure.com/subscriptions/$SUB_ID/resourceGroups/$RG/providers/Microsoft.Consumption/budgets?api-version=2023-11-01" \
    --query "value[].name" -o tsv 2>/dev/null || true)
  for b in $BUDGETS; do
    az rest --method delete \
      --url "https://management.azure.com/subscriptions/$SUB_ID/resourceGroups/$RG/providers/Microsoft.Consumption/budgets/$b?api-version=2023-11-01" -o none
    ok "budget $b"
  done
  [[ -z "$BUDGETS" ]] && ok "none"

  step "Force-deleting Log Analytics workspaces (skips the 14-day soft delete)"
  WS=$(az monitor log-analytics workspace list -g "$RG" --query "[].name" -o tsv)
  for w in $WS; do
    az monitor log-analytics workspace delete -g "$RG" -n "$w" --force true --yes -o none
    ok "workspace $w"
  done
  [[ -z "$WS" ]] && ok "none"

  step "Deleting resource group $RG (takes a few minutes)"
  az group delete -n "$RG" --yes
  ok "deleted $RG"
else
  ok "resource group $RG doesn't exist"
  FOUNDRY=""
fi

step "Purging soft-deleted Foundry accounts from $RG"
# Includes accounts from an earlier, interrupted run.
DELETED=$(az cognitiveservices account list-deleted \
  --query "[?contains(id, '/resourceGroups/$RG/')].{n:name, l:location}" -o tsv)
if [[ -z "$DELETED" ]]; then
  ok "none"
else
  while read -r name loc; do
    az cognitiveservices account purge -g "$RG" -n "$name" -l "$loc" -o none
    ok "purged $name ($loc)"
  done <<<"$DELETED"
fi

step "Purging soft-deleted Key Vaults from $RG (any a gateway added to the group)"
VAULTS=$(az keyvault list-deleted --resource-type vault \
  --query "[?contains(properties.vaultId, '/resourceGroups/$RG/')].name" -o tsv 2>/dev/null || true)
for v in $VAULTS; do
  az keyvault purge -n "$v" -o none
  ok "purged $v"
done
[[ -z "$VAULTS" ]] && ok "none"

rm -f "$OUTPUTS"
rm -rf "$STATE_DIR/mcp-gateway"
step "Done. Nothing from the demo is left in '$SUBSCRIPTION'."
if [[ -f "$STATE_DIR/copilot.env" ]]; then ok "to rebuild: ./scripts/up.sh, then ./scripts/copilot-up.sh, which says what to change for the new address"; fi
