# Shared settings and helpers for up.sh, smoke.sh and down.sh. Source, don't run.
#
# Override any of these from the environment, for example:
#   RG=rg-explore-demo LOCATION=swedencentral ./scripts/up.sh

set -euo pipefail
export PYTHONWARNINGS=ignore   # silences Azure CLI's Python SyntaxWarnings

PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
STATE_DIR="$PROJECT_DIR/.deploy"
OUTPUTS="$STATE_DIR/outputs.json"
SETTINGS="$STATE_DIR/settings.env"   # written by up.sh on its first run, so every later script targets the same build

# Settings: the environment first, then .deploy/settings.env, then defaults.
# SUBSCRIPTION has no default: it is whatever `az account show` says, unless you set it.
if [[ -f "$SETTINGS" ]]; then
  while IFS='=' read -r k v; do
    [[ "$k" =~ ^(SUBSCRIPTION|RG|LOCATION)$ && -z "${!k:-}" ]] && printf -v "$k" '%s' "$v"
  done < "$SETTINGS"
fi
: "${RG:=rg-explore-foundry}"
: "${LOCATION:=eastus2}"
export RG LOCATION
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
  ok "subscription: $(az account show --query name -o tsv) (resource group $RG, region $LOCATION)"
}

# Remember where this build lives (up.sh calls it once the group exists).
save_settings() {
  mkdir -p "$STATE_DIR"
  printf 'SUBSCRIPTION=%s\nRG=%s\nLOCATION=%s\n' "$SUBSCRIPTION" "$RG" "$LOCATION" > "$SETTINGS"
}

output() { python3 -I -c 'import json,sys; print(json.load(open(sys.argv[1]))[sys.argv[2]]["value"])' "$OUTPUTS" "$1"; }

# Foundry's direct connection explore-mcp to the MCP endpoint: Foundry signs in with its managed
# identity (the Foundry caller identity, infra/main.bicep) for the endpoint's audience. No key.
connect_direct() {
  az deployment group create -g "$RG" -n explore-connection \
    -f "$PROJECT_DIR/infra/connection.bicep" \
    -p foundryAccountName="$(output foundryAccountName)" projectName="$(output foundryProjectName)" \
       mcpEndpoint="$(output mcpEndpoint)" authType=ProjectManagedIdentity audience="$(output mcpAudience)" -o none
  ok "project connection explore-mcp (Microsoft Entra, project managed identity, audience $(output mcpAudience))"
}

# An Entra access token for the MCP endpoint, as the signed-in user, through the Azure CLI (a
# pre-authorized client of the app registration). Printed to stdout for a caller to capture; never echoed.
mcp_token() {
  local aud; aud=$(output mcpAudience)
  [[ -n "$aud" ]] || return 1
  az account get-access-token --scope "$aud/user_impersonation" --query accessToken -o tsv
}
