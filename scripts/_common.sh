# Shared settings and helpers for the scripts. Source, don't run.
#
# Settings, highest first: the environment; demo.env (or the file DEMO_ENV names); what an earlier
# run saved in .deploy/settings.env; then defaults. demo.env.example lists every setting.
#   RG=rg-explore-demo LOCATION=swedencentral ./scripts/up.sh

set -euo pipefail
export PYTHONWARNINGS=ignore   # silences Azure CLI's Python SyntaxWarnings

PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# More than one install from one checkout: INSTALL=demo keeps its state in .deploy-demo and its settings in
# demo.demo.env. Without INSTALL, it is .deploy and demo.env.
INSTALL="${INSTALL:-}"
[[ -z "$INSTALL" || "$INSTALL" =~ ^[a-z0-9-]{1,20}$ ]] || { echo "INSTALL must be lower-case letters, digits and dashes, not '$INSTALL'" >&2; exit 1; }
export INSTALL
STATE_DIR="$PROJECT_DIR/.deploy${INSTALL:+-$INSTALL}"
OUTPUTS="$STATE_DIR/outputs.json"
SETTINGS="$STATE_DIR/settings.env"   # written by up.sh on its first run, so every later script targets the same build
DEMO_ENV="${DEMO_ENV:-$PROJECT_DIR/${INSTALL:+$INSTALL.}demo.env}"
SETTING_KEYS='TENANT_ID|SUBSCRIPTION|RG|LOCATION|SEARCH_LOCATION|SEARCH_SKU|MAPS_LOCATION|PRIVATE_STORAGE|COMPANY_PROFILE|MAP_ENGINE|REPORT_BACKGROUND|EXPLORE_URL|KEY_VAULT|APP_MEMORY_MB|MODEL_NAME|MODEL_VERSION|MODEL_SKU|MODEL_CAPACITY|BUDGET|DEVELOPER_NAME|DEVELOPER_URL|COPILOT_SSO_REFERENCE_ID|COPILOT_APP_ID_URI|SHAREPOINT_URL|AGENT_NAME'

# Read KEY=value lines from a file into unset variables. Parsed, never executed: only the keys
# above, quotes stripped, a " #" comment dropped.
load_settings() {  # $1 file, $2 keys (a regex alternation)
  [[ -f "$1" ]] || return 0
  local k v
  while IFS= read -r line || [[ -n "$line" ]]; do
    [[ "$line" =~ ^[[:space:]]*([A-Z_]+)=(.*)$ ]] || continue
    k=${BASH_REMATCH[1]}; v=${BASH_REMATCH[2]}
    [[ "$k" =~ ^($2)$ ]] || continue
    v=${v%%[[:space:]]#*}; v=${v%"${v##*[![:space:]]}"}; v=${v#\"}; v=${v%\"}; v=${v#\'}; v=${v%\'}
    [[ -z "${!k:-}" && -n "$v" ]] && printf -v "$k" '%s' "$v"
  done < "$1"
  return 0
}
load_settings "$DEMO_ENV" "$SETTING_KEYS"
load_settings "$SETTINGS" 'SUBSCRIPTION|RG|LOCATION|TENANT_ID'
# A named install must say where it lives, and no two installs may share a resource group: one would overwrite the other.
[[ -z "$INSTALL" || -n "${RG:-}" ]] || { echo "INSTALL=$INSTALL needs its own RG in $DEMO_ENV" >&2; exit 1; }
: "${RG:=rg-explore-foundry}"
: "${LOCATION:=eastus2}"
export RG LOCATION
for other in "$PROJECT_DIR"/.deploy*/settings.env; do
  [[ -f "$other" && "$other" != "$SETTINGS" ]] || continue
  if grep -qixF "RG=$RG" "$other"; then echo "resource group $RG already holds another install ($(dirname "$other"))" >&2; exit 1; fi
done

# The model and the other build parameters: demo.env, else infra/main.bicepparam's values.
param_default() { sed -n "s/^param $1 = '\{0,1\}\([^']*\)'\{0,1\}$/\1/p" "$PROJECT_DIR/infra/main.bicepparam"; }
: "${MODEL_NAME:=$(param_default modelName)}"
: "${MODEL_VERSION:=$(param_default modelVersion)}"
: "${MODEL_SKU:=$(param_default modelSku)}"
: "${MODEL_CAPACITY:=$(param_default modelCapacity)}"
: "${BUDGET:=$(param_default budgetAmount)}"
: "${SEARCH_LOCATION:=eastus}"
: "${SEARCH_SKU:=free}"
: "${MAPS_LOCATION:=eastus}"
: "${PRIVATE_STORAGE:=true}"
: "${COMPANY_PROFILE:=otway}"
: "${MAP_ENGINE:=leaflet}"
: "${REPORT_BACKGROUND:=usgs}"
: "${EXPLORE_URL:=https://m365.cloud.microsoft/chat}"
: "${KEY_VAULT:=false}"
: "${APP_MEMORY_MB:=512}"
: "${AGENT_NAME:=Explore sideload}"   # what testers see in Copilot; at most 30 characters
[[ -f "$PROJECT_DIR/profiles/$COMPANY_PROFILE.json" ]] || { echo "COMPANY_PROFILE must name a file in profiles/, not '$COMPANY_PROFILE'" >&2; exit 1; }
export COMPANY_PROFILE
[[ "$APP_MEMORY_MB" =~ ^(512|2048|4096)$ ]] || { echo "APP_MEMORY_MB must be 512, 2048 or 4096, not '$APP_MEMORY_MB'" >&2; exit 1; }
[[ "$KEY_VAULT" == true || "$KEY_VAULT" == false ]] || { echo "KEY_VAULT must be true or false, not '$KEY_VAULT'" >&2; exit 1; }
[[ "$MAP_ENGINE" == leaflet || "$MAP_ENGINE" == cesium ]] || { echo "MAP_ENGINE must be leaflet or cesium, not '$MAP_ENGINE'" >&2; exit 1; }
[[ "$REPORT_BACKGROUND" == none || "$REPORT_BACKGROUND" == usgs ]] || { echo "REPORT_BACKGROUND must be none or usgs, not '$REPORT_BACKGROUND'" >&2; exit 1; }
[[ "$EXPLORE_URL" == https://* ]] || { echo "EXPLORE_URL must be an https address, not '$EXPLORE_URL'" >&2; exit 1; }
[[ "$PRIVATE_STORAGE" == true || "$PRIVATE_STORAGE" == false ]] || { echo "PRIVATE_STORAGE must be true or false, not '$PRIVATE_STORAGE'" >&2; exit 1; }
TAGS=(purpose=foundry-demo demo=explore-on-foundry)

if [[ -t 1 ]]; then B=$'\033[1m'; G=$'\033[32m'; R=$'\033[31m'; Y=$'\033[33m'; N=$'\033[0m'; else B= G= R= Y= N=; fi
step() { printf '\n%s==> %s%s\n' "$B" "$*" "$N"; }
ok()   { printf '%s  ok%s  %s\n' "$G" "$N" "$*"; }
warn() { printf '%swarn%s  %s\n' "$Y" "$N" "$*"; }
die()  { printf '%sfail%s  %s\n' "$R" "$N" "$*" >&2; exit 1; }

need() { command -v "$1" >/dev/null 2>&1 || die "$1 not found. $2"; }

# Functions Core Tools: on PATH, or the unlinked Homebrew keg.
find_func() {
  if command -v func >/dev/null 2>&1; then command -v func; return; fi
  local f
  f=$(ls -d /opt/homebrew/Cellar/azure-functions-core-tools@4/*/bin/func 2>/dev/null | sort -V | tail -1 || true)
  [[ -n "$f" ]] && { echo "$f"; return; }
  die "Azure Functions Core Tools not found. brew tap azure/functions && brew install azure-functions-core-tools@4"
}

use_subscription() {
  need az "Install with: brew install azure-cli"
  az account show >/dev/null 2>&1 || die "Not signed in. Run: az login (then az account set --subscription <name or id>)"
  if [[ -n "${SUBSCRIPTION:-}" ]]; then
    az account set --subscription "$SUBSCRIPTION" >/dev/null || die "Can't select subscription '$SUBSCRIPTION'. Set SUBSCRIPTION=<name or id>."
  fi
  SUBSCRIPTION=$(az account show --query id -o tsv); export SUBSCRIPTION
  local tenant domain
  tenant=$(az account show --query tenantId -o tsv); domain=$(az account show --query tenantDefaultDomain -o tsv 2>/dev/null || true)
  if [[ -n "${TENANT_ID:-}" && "$TENANT_ID" != "$tenant" && "$TENANT_ID" != "$domain" ]]; then
    die "signed in to tenant ${domain:-$tenant}, but TENANT_ID is $TENANT_ID. Run: az login --tenant $TENANT_ID (then az account set --subscription <one in it>)"
  fi
  TENANT_ID=$tenant; export TENANT_ID
  ok "subscription: $(az account show --query name -o tsv), tenant ${domain:-$tenant} (resource group $RG, region $LOCATION)"
}

# Remember where this build lives (up.sh calls it once the group exists).
save_settings() {
  mkdir -p "$STATE_DIR"
  printf 'SUBSCRIPTION=%s\nRG=%s\nLOCATION=%s\nTENANT_ID=%s\nCOMPANY_PROFILE=%s\n' "$SUBSCRIPTION" "$RG" "$LOCATION" "$TENANT_ID" "$COMPANY_PROFILE" > "$SETTINGS"
}

output() { python3 -I -c 'import json,sys; print(json.load(open(sys.argv[1]))[sys.argv[2]]["value"])' "$OUTPUTS" "$1"; }

# Foundry's direct connection explore-mcp to the tools app's MCP endpoint: Foundry signs in with the
# project's own managed identity, for the endpoint's audience. No key.
connect_direct() {
  az deployment group create -g "$RG" -n explore-connection \
    -f "$PROJECT_DIR/infra/connection.bicep" \
    -p foundryAccountName="$(output foundryAccountName)" projectName="$(output foundryProjectName)" \
       mcpEndpoint="$(output toolsEndpoint)" authType=ProjectManagedIdentity audience="$(output mcpAudience)" -o none
  ok "project connection explore-mcp (Microsoft Entra, project managed identity, audience $(output mcpAudience))"
}

# The app id of the Foundry project's managed identity, which the endpoint's sign-in must allow.
# Entra can take a minute to show a new identity.
foundry_caller() {
  local id
  for _ in 1 2 3 4 5 6; do
    id=$(az ad sp show --id "$(output foundryProjectPrincipalId)" --query appId -o tsv 2>/dev/null || true)
    [[ -n "$id" ]] && { echo "$id"; return; }
    sleep 10
  done
  die "couldn't look up the Foundry project's identity in Entra"
}

# An Entra access token for the MCP endpoint, as the signed-in user, through the Azure CLI (a
# pre-authorized client of the app registration). Printed to stdout for a caller to capture; never echoed.
mcp_token() {
  local aud; aud=$(output mcpAudience)
  [[ -n "$aud" ]] || return 1
  az account get-access-token --scope "$aud/user_impersonation" --query accessToken -o tsv
}

# Sign-in for the two MCP endpoints (infra/auth.bicep). Each accepts only its own caller, and the Azure
# CLI. $1: Copilot's Application ID URI, or empty before the agent is set up. Needs ENTRA_APP_ID.
sign_in() {
  local caller; caller=$(foundry_caller)
  local auth=(az deployment group create -g "$RG" -f "$PROJECT_DIR/infra/auth.bicep" -o none)
  "${auth[@]}" -n explore-auth -p functionAppName="$(output functionAppName)" clientId="$ENTRA_APP_ID" allowCopilot=true \
    extraAudiences="$(python3 -I -c 'import json,sys; print(json.dumps([a for a in sys.argv[1:] if a]))' "${1:-}")"
  "${auth[@]}" -n explore-auth-tools -p functionAppName="$(output toolsAppName)" clientId="$ENTRA_APP_ID" foundryCallerClientId="$caller"
}
