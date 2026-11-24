#!/usr/bin/env bash
# Part A preflight: can this machine and this subscription run the demo? Creates nothing.
#
#   ./scripts/check.sh                      the signed-in subscription
#   SUBSCRIPTION=<name or id> RG=… LOCATION=… ./scripts/check.sh
#
# Checks: tools, Azure sign-in, the roles up.sh needs, model quota in the region, and the one
# free AI Search service a subscription may have. Exits 1 if anything would stop up.sh.
source "$(dirname "$0")/_common.sh"

FAIL=0
bad() { printf '%sfail%s  %s\n' "$R" "$N" "$*"; FAIL=1; }

step "Tools"
command -v az >/dev/null && ok "Azure CLI $(az version --query '"azure-cli"' -o tsv 2>/dev/null)" || bad "Azure CLI not found (brew install azure-cli)"
az bicep version >/dev/null 2>&1 && ok "Bicep" || bad "Bicep not installed (az bicep install)"
if command -v node >/dev/null; then
  major=$(node -p 'process.versions.node.split(".")[0]')
  (( major >= 22 )) && ok "Node $(node -v)" || bad "Node $(node -v); 22 or later is needed"
else bad "Node not found (brew install node)"; fi
( find_func >/dev/null ) && ok "Azure Functions Core Tools: $(find_func)" || bad "Azure Functions Core Tools v4 not found (brew tap azure/functions && brew install azure-functions-core-tools@4)"
command -v python3 >/dev/null && ok "python3" || bad "python3 not found (the scripts use it to read JSON)"
command -v az >/dev/null || exit 1

step "Azure sign-in"
use_subscription
ME=$(az ad signed-in-user show --query id -o tsv 2>/dev/null || true)
[[ -n "$ME" ]] && ok "signed in as a user ($(az account show --query user.name -o tsv))" \
  || warn "not signed in as a user (a service principal?); up.sh skips your Foundry User role, so the portal and scripts/agent.mjs won't work as you"

step "Roles on the subscription"
# up.sh creates role assignments (the Function's identity on storage, Foundry, Search and Maps),
# so it needs Owner, or Contributor plus User Access Administrator / Role Based Access Control Administrator.
roles=$(az role assignment list --assignee "${ME:-none}" --include-inherited --include-groups --scope "/subscriptions/$SUBSCRIPTION" --query '[].roleDefinitionName' -o tsv 2>/dev/null | sort -u | tr '\n' ',')
if [[ "$roles" == *Owner,* ]] || { [[ "$roles" == *Contributor,* ]] && [[ "$roles" == *"Access Administrator"* || "$roles" == *"Role Based Access Control Administrator"* ]]; }; then
  ok "${roles%,}"
elif [[ -z "$roles" ]]; then
  warn "couldn't list your roles (it may be granted through a group or a management group); up.sh needs to create resources and role assignments"
else
  bad "your roles (${roles%,}) can't create role assignments; up.sh needs Owner, or Contributor plus Role Based Access Control Administrator"
fi

step "Model quota in $LOCATION"
PARAMS="$PROJECT_DIR/infra/main.bicepparam"
p() { sed -n "s/^param $1 = '\{0,1\}\([^']*\)'\{0,1\}$/\1/p" "$PARAMS"; }
MODEL=$(p modelName); SKU=$(p modelSku); CAP=$(p modelCapacity)
USAGE=$(az cognitiveservices usage list -l "$LOCATION" -o json 2>/dev/null || echo '[]')
quota() {  # $1 usage name, $2 capacity needed, $3 label
  python3 -I -c '
import json, sys
name, need, label = sys.argv[1], float(sys.argv[2]), sys.argv[3]
u = next((x for x in json.load(sys.stdin) if x["name"]["value"] == name), None)
if u is None: print(f"fail  {label}: no {name} quota in this region"); sys.exit(1)
free = u["limit"] - u["currentValue"]
note = f"needs {need:g}K" if need else "this build already holds its share"
print(f"{"  ok" if free >= need else "fail"}  {label}: {free:g}K tokens/min free of {u["limit"]:g}K ({note})")
sys.exit(0 if free >= need else 1)' "$1" "$2" "$3" <<<"$USAGE"
}
# A re-run on a live build already holds its capacity, so only a new build needs it free.
NEW=1; [[ "$(az group exists -n "$RG")" == "true" ]] && NEW=0
wanted() { (( NEW )) && echo "$1" || echo 0; }
quota "OpenAI.$SKU.$MODEL" "$(wanted "$CAP")" "$MODEL ($SKU)" || FAIL=1
quota "OpenAI.DataZoneStandard.text-embedding-3-small" "$(wanted 50)" "text-embedding-3-small (DataZoneStandard)" || FAIL=1
(( FAIL )) && warn "no quota: pick another region (LOCATION=…), or change the model in infra/main.bicepparam"

step "AI Search (free tier, one per subscription)"
# az search service list needs a group, so ask Resource Manager across the subscription.
free=$(az resource list --resource-type Microsoft.Search/searchServices --query "[?sku.name=='free'].[name,resourceGroup]" -o tsv 2>/dev/null || true)
if [[ -z "$free" ]]; then ok "no free search service yet: up.sh can create one"
elif awk -v rg="$RG" '$2==rg' <<<"$free" | grep -q .; then ok "this build's: $(awk '{print $1}' <<<"$free")"
else bad "this subscription already has its free search service ($free); delete it, or use another subscription"; fi

step "Result"
if (( FAIL )); then die "fix the items above, then run ./scripts/up.sh"; fi
cat <<EOF
  ok  ready for ./scripts/up.sh (about 10 minutes)
      Resource group $RG in $LOCATION; AI Search in eastus. Costs: pennies an hour idle, a \$20 budget alert.
      Region capacity can still run out mid-deploy ("InsufficientResourcesAvailable"); re-run with another LOCATION.
EOF
