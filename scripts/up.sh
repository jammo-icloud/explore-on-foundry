#!/usr/bin/env bash
# Part A: provision the whole Explore-on-Foundry demo and publish the MCP server.
# Microsoft services only. An MCP gateway can be put in front of the tools later (docs/gateway-hook.md).
# Safe to re-run: Bicep deployments are incremental, and publish replaces the package.
# Run ./scripts/check.sh first on a new subscription.
#
#   ./scripts/up.sh            provision + build + publish + smoke test
#   ./scripts/up.sh --no-smoke skip the smoke test at the end
source "$(dirname "$0")/_common.sh"

SMOKE=1
[[ "${1:-}" == "--no-smoke" ]] && SMOKE=0

# Keep a Mac awake until this script ends.
command -v caffeinate >/dev/null && { caffeinate -i -w $$ & }

step "Checking tools"
need node "Install with: brew install node"
need npm  "Install with: brew install node"
need zip "It comes with macOS; on Linux: apt install zip"
use_subscription

step "Registering resource providers (no cost)"
for p in Microsoft.Web Microsoft.Storage Microsoft.Insights Microsoft.OperationalInsights Microsoft.CognitiveServices Microsoft.Search Microsoft.Maps Microsoft.ManagedIdentity Microsoft.Network Microsoft.App Microsoft.Consumption $([[ $KEY_VAULT == true ]] && echo Microsoft.KeyVault); do
  state=$(az provider show -n "$p" --query registrationState -o tsv)
  if [[ "$state" != "Registered" ]]; then az provider register -n "$p" --wait; fi
  ok "$p"
done

step "Resource group $RG in $LOCATION"
# Names carry a per-build id, stored as the group's buildId tag. A re-run on a live
# group keeps its id, so its names. A new group (after down.sh) gets a new id, so
# the Foundry account never reuses a purged name (see notes, Phase 1 log, point 9).
# A live group from before build ids existed has no tag and keeps its old names.
if [[ "$(az group exists -n "$RG")" == "true" ]]; then
  BUILD_ID=$(az group show -n "$RG" --query "tags.buildId" -o tsv 2>/dev/null || true)
  [[ "$BUILD_ID" == "None" ]] && BUILD_ID=""
else
  BUILD_ID=$(date -u +%y%m%d%H%M%S)
fi
az group create -n "$RG" -l "$LOCATION" --tags "${TAGS[@]}" ${BUILD_ID:+buildId=$BUILD_ID} -o none
ok "$RG (build id: ${BUILD_ID:-none, original names})"
save_settings

step "Deploying infra/main.bicep (two Function apps, Foundry account, project, model, budget)"
mkdir -p "$STATE_DIR"
USER_ID=$(az ad signed-in-user show --query id -o tsv 2>/dev/null || true)
[[ -z "$USER_ID" ]] && warn "couldn't read your user id; skipping the Foundry User role assignment"
# While an MCP gateway is on (docs/gateway-hook.md), the project allows MCP only at the gateway.
ALLOWED_MCP=""
if [[ -f "$STATE_DIR/mcp-gateway/on" && -f "$STATE_DIR/mcp-gateway/gateway.json" ]]; then
  ALLOWED_MCP=$(python3 -I -c 'import json,sys; print(json.load(open(sys.argv[1]))["url"])' "$STATE_DIR/mcp-gateway/gateway.json")
  ok "an MCP gateway is on: toolControls allows only $ALLOWED_MCP"
fi
step "Entra app registration for the MCP endpoint (scripts/entra-app.sh)"
source "$PROJECT_DIR/scripts/entra-app.sh"
entra_app
deploy_main() {
  az deployment group create -g "$RG" -n explore-demo \
    -f "$PROJECT_DIR/infra/main.bicep" \
    -p "$PROJECT_DIR/infra/main.bicepparam" \
    -p userPrincipalId="$USER_ID" buildId="$BUILD_ID" allowedMcpServerUrl="$ALLOWED_MCP" entraClientId="$ENTRA_APP_ID" \
       modelName="$MODEL_NAME" modelVersion="$MODEL_VERSION" modelSku="$MODEL_SKU" modelCapacity="$MODEL_CAPACITY" \
       budgetAmount="$BUDGET" searchLocation="$SEARCH_LOCATION" searchSku="$SEARCH_SKU" mapsLocation="$MAPS_LOCATION" \
       privateStorage="$PRIVATE_STORAGE" \
       companyProfile="$COMPANY_PROFILE" mapEngine="$MAP_ENGINE" reportBackground="$REPORT_BACKGROUND" exploreUrl="$EXPLORE_URL" keyVault="$KEY_VAULT" appMemoryMB="$APP_MEMORY_MB" \
    --query properties.outputs -o json > "$OUTPUTS" 2> "$STATE_DIR/deploy.err"
}
# ARM sometimes refuses a brand-new Function app's identity with "Conflict ...
# pending delete" (seen 2026-11-18 on a name that had never existed), or its subnet while another app
# is joining it (2027-01-01). One retry fixes it.
if ! deploy_main; then
  if grep -q 'pending delete\|FailedIdentityOperation\|ServiceAssociationLink' "$STATE_DIR/deploy.err"; then
    warn "Azure refused a new resource for the moment; retrying the deployment in 60s"
    sleep 60
    deploy_main || { cat "$STATE_DIR/deploy.err"; die "infra deployment failed twice"; }
  else
    cat "$STATE_DIR/deploy.err"; die "infra deployment failed"
  fi
fi
APP=$(output functionAppName)
TOOLS_APP=$(output toolsAppName)
ok "function apps: $APP (Copilot), $TOOLS_APP (Foundry's tools)"
[[ "$PRIVATE_STORAGE" == true ]] && ok "storage: private endpoints only, no public access" || warn "storage: public endpoint on (PRIVATE_STORAGE=false), Entra sign-in required"
entra_fic "$(output oboIdentityPrincipalId)"
entra_consent
ok "foundry:      $(output foundryAccountName) / project $(output foundryProjectName) / model $(output modelDeploymentName)"

step "Building and testing the MCP server"
cd "$PROJECT_DIR"
npm ci --no-audit --no-fund --silent
# The storage tests need Azurite. npm test starts it, and fails when it can't, so nothing is published without them.
npm test --silent > "$STATE_DIR/tests.log" 2>&1 || { cat "$STATE_DIR/tests.log"; die "unit tests failed"; }
sed -n '/^NOT RUN:/,$p' "$STATE_DIR/tests.log" | while IFS= read -r line; do warn "tests $line"; done
# npm test compiles the server only; a fresh clone has no map widget yet.
npm run build:widget --silent > "$STATE_DIR/widget.log" 2>&1 || { cat "$STATE_DIR/widget.log"; die "the map widget didn't build"; }
[[ -f dist/widget/map.html ]] || die "the map widget is missing (dist/widget/map.html)"
ok "build, unit tests and map widget"

step "Staging a production-only package"
STAGE=$(mktemp -d)
trap 'rm -rf "$STAGE"' EXIT
PKG="$STAGE/package"; mkdir "$PKG"
cp host.json package.json package-lock.json "$PKG/"
mkdir -p "$PKG/dist" && cp -R dist/src dist/data dist/widget dist/corpus dist/profiles "$PKG/dist/"   # dist/data: RRC well sample; dist/widget: map widget; dist/corpus: the regulator data facts are checked against
(cd "$PKG" && npm ci --omit=dev --no-audit --no-fund --silent)
ok "staged $(du -sh "$PKG" | cut -f1) (no TypeScript, Azurite or tests)"

step "Publishing to both apps"
# The Azure CLI's zip deployment: Core Tools' own publish hung on dropped connections (2026-12-30).
# Stopped after 6 minutes and tried again if it sticks; a normal one takes about four.
(cd "$PKG" && zip -qr "$STAGE/package.zip" .)
publish() {  # $1 app, $2 log
  az functionapp deployment source config-zip -g "$RG" -n "$1" --src "$STAGE/package.zip" --timeout 330 -o none > "$2" 2>&1 &
  local pid=$! start=$SECONDS
  while kill -0 "$pid" 2>/dev/null; do
    if (( SECONDS - start > 360 )); then
      warn "$1: the upload has been stuck for 6 minutes; stopping it"
      kill "$pid" 2>/dev/null; wait "$pid" 2>/dev/null || true; return 1
    fi
    sleep 2
  done
  wait "$pid"
}
# A fresh app's managed identity can take a few minutes to get its storage roles,
# so the first publish may fail. Retry rather than fail the whole run.
publish_app() {
  local app=$1 log="$STATE_DIR/publish-$1.log" attempt
  for attempt in 1 2 3 4 5 6; do
    if publish "$app" "$log"; then ok "$app published (attempt $attempt)"; return 0; fi
    [[ $attempt == 6 ]] && { tail -20 "$log"; return 1; }
    warn "$app: publish attempt $attempt failed; waiting 30s for role assignments to propagate"
    sleep 30
  done
}
publish_app "$APP" & P1=$!
publish_app "$TOOLS_APP" & P2=$!
PUBLISHED=1; wait $P1 || PUBLISHED=0; wait $P2 || PUBLISHED=0
[[ $PUBLISHED == 1 ]] || die "publish failed; full logs in .deploy/publish-*.log"

step "Sign-in for both MCP endpoints (infra/auth.bicep)"
# COPILOT_APP_ID_URI: the Application ID URI the declarative agent's Entra SSO registration gives
# (scripts/copilot-up.sh), accepted as a second audience. Empty until the agent is set up.
COPILOT_AUD=${COPILOT_APP_ID_URI:-}
[[ -z "$COPILOT_AUD" && -f "$STATE_DIR/copilot.env" ]] && COPILOT_AUD=$(sed -n 's/^COPILOT_APP_ID_URI=//p' "$STATE_DIR/copilot.env")
sign_in "$COPILOT_AUD"
ok "Entra sign-in required: audience api://$ENTRA_APP_ID${COPILOT_AUD:+ and $COPILOT_AUD}; Copilot may call one app, the Foundry project's identity the other, the Azure CLI both"

step "Waiting for both MCP endpoints"
INIT='{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"up.sh","version":"1"}}}'
for url in "$(output mcpEndpoint)" "$(output toolsEndpoint)"; do
for i in $(seq 1 30); do
  TOKEN=$(mcp_token 2>/dev/null || true)
  anon=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$url" -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' -d "$INIT" || true)
  code=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$url" -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' \
    -H "Authorization: Bearer $TOKEN" -d "$INIT" || true)
  unset TOKEN
  [[ "$anon" == "401" && "$code" == "200" ]] && { ok "$url answering a signed-in caller, and refusing others (401)"; break; }
  # Locked to a gateway: the Function refuses this laptop by IP (403), which means it is up.
  [[ "$code" == "403" && -n "$ALLOWED_MCP" ]] && { ok "$url up (403 here: locked to the gateway's IP)"; break; }
  [[ $i == 30 ]] && die "$url not ready after 5 minutes (last: $anon without a token, $code with one)"
  sleep 10
done
done

if [[ -n "$ALLOWED_MCP" ]]; then
  step "Direct connection explore-mcp: retired while an MCP gateway is on (turning the gateway off restores it)"
else
step "Connecting the Foundry project to the MCP server"
connect_direct
fi

step "Document search index"
node "$PROJECT_DIR/scripts/search-index.mjs" > "$STATE_DIR/search-index.log" 2>&1 \
  || { cat "$STATE_DIR/search-index.log"; die "couldn't create the search index"; }
ok "$(cat "$STATE_DIR/search-index.log")"

step "Foundry agents"
# The agent service can lag a new project by minutes, and the Foundry User role
# can take a minute to apply. Fails with a clear message after 15 minutes.
node "$PROJECT_DIR/scripts/agent.mjs" wait 15 > "$STATE_DIR/agent-wait.log" 2>&1 \
  || { cat "$STATE_DIR/agent-wait.log"; die "Foundry's agent service never saw the project"; }
ok "$(cat "$STATE_DIR/agent-wait.log")"
# A fresh role assignment can take a minute or two to reach the Foundry data plane.
for attempt in 1 2 3 4 5 6; do
  if node "$PROJECT_DIR/scripts/agent.mjs" deploy > "$STATE_DIR/agent.log" 2>&1; then ok "$(cat "$STATE_DIR/agent.log")"; break; fi
  [[ $attempt == 6 ]] && { cat "$STATE_DIR/agent.log"; die "agent deploy failed"; }
  warn "agent deploy attempt $attempt failed; waiting 30s for the Foundry User role to propagate"
  sleep 30
done

if [[ $SMOKE == 1 ]]; then
  "$PROJECT_DIR/scripts/smoke.sh"
fi

step "Ready"
cat <<EOF
  MCP for Copilot:   $(output mcpEndpoint)
  MCP for Foundry:   $(output toolsEndpoint)
  Foundry project:   $(output foundryProjectEndpoint)
  Model deployment:  $(output modelDeploymentName)
  Portal:            https://ai.azure.com  (project "$(output foundryProjectName)")

  Both need an Entra token for api://$ENTRA_APP_ID. From this machine:
    az account get-access-token --scope api://$ENTRA_APP_ID/user_impersonation --query accessToken -o tsv
  Microsoft 365 Copilot: ./scripts/copilot-up.sh

  Tear everything down with:  ./scripts/down.sh --confirm
EOF
