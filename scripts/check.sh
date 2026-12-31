#!/usr/bin/env bash
# Preflight: can this machine, this subscription and this tenant run the demo? Creates nothing.
#
#   ./scripts/check.sh                      the settings in demo.env (see demo.env.example)
#   SUBSCRIPTION=<name or id> RG=… LOCATION=… ./scripts/check.sh
#
# Checks: tools, Azure sign-in and tenant, the roles up.sh needs, model quota in the region, the
# one free AI Search service a subscription may have, and, for Microsoft 365 Copilot, your
# Copilot licence, whether you can register the app and grant its Graph consent. Exits 1 if
# anything would stop up.sh; Copilot gaps are warnings, with who can fix them.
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
( find_func >/dev/null ) && ok "Azure Functions Core Tools: $(find_func)" || warn "Azure Functions Core Tools v4 not found; only needed to run the server on this machine (brew tap azure/functions && brew install azure-functions-core-tools@4)"
command -v zip >/dev/null && ok "zip" || bad "zip not found (it comes with macOS; on Linux: apt install zip)"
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
MODEL=$MODEL_NAME; SKU=$MODEL_SKU; CAP=$MODEL_CAPACITY
USAGE=$(az cognitiveservices usage list -l "$LOCATION" -o json 2>/dev/null || echo '[]')
quota() {  # $1 usage name, $2 capacity needed, $3 label
  python3 -I -c '
import json, sys
name, need, label = sys.argv[1], float(sys.argv[2]), sys.argv[3]
u = next((x for x in json.load(sys.stdin) if x["name"]["value"] == name), None)
if u is None: print(f"fail  {label}: no {name} quota in this region"); sys.exit(1)
free = u["limit"] - u["currentValue"]
note = f"needs {need:g}K" if need else "this build already holds its share"
mark, limit = "  ok" if free >= need else "fail", u["limit"]
print(f"{mark}  {label}: {free:g}K tokens/min free of {limit:g}K ({note})")
sys.exit(0 if free >= need else 1)' "$1" "$2" "$3" <<<"$USAGE"
}
# A re-run on a live build already holds its capacity, so only a new build needs it free.
NEW=1; [[ "$(az group exists -n "$RG")" == "true" ]] && NEW=0
wanted() { (( NEW )) && echo "$1" || echo 0; }
# A new subscription reports no quota at all until the provider is registered (up.sh registers it).
if [[ "$(az provider show -n Microsoft.CognitiveServices --query registrationState -o tsv 2>/dev/null)" != "Registered" ]]; then
  bad "can't read model quota yet: this subscription hasn't registered Microsoft.CognitiveServices (no cost): az provider register -n Microsoft.CognitiveServices --wait"
else
  QUOTA=1
  quota "OpenAI.$SKU.$MODEL" "$(wanted "$CAP")" "$MODEL ($SKU)" || QUOTA=0
  quota "OpenAI.DataZoneStandard.text-embedding-3-small" "$(wanted 50)" "text-embedding-3-small (DataZoneStandard)" || QUOTA=0
  (( QUOTA )) || { FAIL=1; warn "no quota: pick another region (LOCATION in demo.env), or another model (MODEL_NAME, MODEL_SKU)"; }
fi

step "AI Search ($SEARCH_SKU tier)"
if [[ "$SEARCH_SKU" == "basic" ]]; then ok "Basic: no free-slot limit (about \$75 a month while it exists)"; else
# az search service list needs a group, so ask Resource Manager across the subscription.
free=$(az resource list --resource-type Microsoft.Search/searchServices --query "[?sku.name=='free'].[name,resourceGroup]" -o tsv 2>/dev/null || true)
if [[ -z "$free" ]]; then ok "no free search service yet: up.sh can create one"
elif awk -v rg="$RG" '$2==rg' <<<"$free" | grep -q .; then ok "this build's: $(awk '{print $1}' <<<"$free")"
else bad "this subscription already has its free search service ($free); use another subscription, or SEARCH_SKU=basic in demo.env (about \$75 a month)"; fi
fi

step "Microsoft 365 Copilot and Entra (tenant $(az account show --query tenantDefaultDomain -o tsv 2>/dev/null))"
# Read-only Graph calls as you, through the Azure CLI. Gaps here don't stop up.sh (the Azure side
# works without Copilot); each says who can fix it.
graph_get() { az rest --only-show-errors --method GET --url "https://graph.microsoft.com/v1.0/$1" -o json 2>/dev/null; }
LICENCES=$(graph_get 'me/licenseDetails' || true)
LIC=$(python3 -I -c 'import json,sys; print(" ".join(s["skuPartNumber"] for s in json.load(sys.stdin).get("value", [])))' 2>/dev/null <<<"$LICENCES" || true)
# Copilot is its own licence, or part of a suite (Microsoft 365 E7), so look for its service plan.
COPILOT=$(python3 -I -c 'import json,sys
print(next((s["skuPartNumber"] for s in json.load(sys.stdin).get("value", []) for p in s["servicePlans"]
  if p["servicePlanName"] == "M365_COPILOT_BUSINESS_CHAT" and p["provisioningStatus"] == "Success"), ""))' 2>/dev/null <<<"$LICENCES" || true)
if [[ -n "$COPILOT" ]]; then ok "Microsoft 365 Copilot licence (in $COPILOT)"
elif [[ -n "$LIC" ]]; then warn "no Microsoft 365 Copilot licence on your account ($LIC). Ask your Microsoft 365 admin to assign one; the Azure side still works"
else warn "no Microsoft 365 licences on your account in this tenant: no Copilot here. Use a tenant with Microsoft 365 Copilot (docs/setup-microsoft-365.md)"; fi

ROLES=$(graph_get 'me/memberOf/microsoft.graph.directoryRole?$select=displayName' | python3 -I -c 'import json,sys; print("|".join(r["displayName"] for r in json.load(sys.stdin).get("value", [])))' 2>/dev/null || true)
CAN_CREATE=$(graph_get 'policies/authorizationPolicy?$select=defaultUserRolePermissions' | python3 -I -c 'import json,sys; d=json.load(sys.stdin); d=d.get("value",[d])[0] if "value" in d else d; print(str(d["defaultUserRolePermissions"]["allowedToCreateApps"]).lower())' 2>/dev/null || true)
if [[ -f "$STATE_DIR/entra.env" ]]; then ok "app registration: this build's ($(sed -n 's/^ENTRA_APP_ID=//p' "$STATE_DIR/entra.env"))"
elif [[ "$ROLES" =~ (Global Administrator|Application Administrator|Cloud Application Administrator|Application Developer) ]]; then ok "you can register the app (${BASH_REMATCH[1]})"
elif [[ "$CAN_CREATE" == "true" ]]; then ok "you can register the app (users may create app registrations here)"
else bad "you can't create app registrations here. Ask an Entra admin for the Application Developer role, or to run up.sh's app step for you (scripts/entra-app.sh)"; fi
if [[ "$ROLES" =~ (Global Administrator|Privileged Role Administrator|Cloud Application Administrator|Application Administrator) ]]; then
  ok "you can grant the Graph consent the SharePoint import needs (${BASH_REMATCH[1]})"
else
  warn "you can't grant tenant-wide consent. After up.sh, an Entra admin runs: az ad app permission admin-consent --id <the app id up.sh prints> (Graph Files.ReadWrite, delegated). Without it, SharePoint import fails; the rest works"
fi
warn "custom app upload can't be checked from here: in Teams, Apps > Manage your apps should offer 'Upload an app'. If not, a Teams admin allows custom apps for you (an app setup policy)"

step "Storage network"
if [[ "$PRIVATE_STORAGE" == true ]]; then ok "private: the Function reaches storage through private endpoints (about \$23 a month while the build exists)"
else warn "public endpoint on (PRIVATE_STORAGE=false). A tenant policy that turns public access off would stop the Function from starting"; fi

step "Result"
if (( FAIL )); then die "fix the items above, then run ./scripts/up.sh"; fi
cat <<EOF
  ok  ready for ./scripts/up.sh (about 10 minutes)
      Resource group $RG in $LOCATION; AI Search in $SEARCH_LOCATION. Costs: about 5 cents an hour idle, a \$$BUDGET budget alert.
      Region capacity can still run out mid-deploy ("InsufficientResourcesAvailable"); re-run with another LOCATION.
EOF
