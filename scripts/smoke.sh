#!/usr/bin/env bash
# Smoke test the deployed demo: the MCP endpoint refuses callers without an Entra token for it
# and answers a signed-in one; the Foundry model deployment exists; the agents answer.
source "$(dirname "$0")/_common.sh"

[[ -f "$OUTPUTS" ]] || die "No .deploy/outputs.json. Run ./scripts/up.sh first."
use_subscription

# While an MCP gateway is on (docs/gateway-hook.md), the Function answers only the gateway and
# the project allows MCP only there, so the direct checks would fail by design. The gateway's
# own checks run instead: .deploy/mcp-gateway/smoke, if the gateway provides one.
if [[ -f "$STATE_DIR/mcp-gateway/on" ]]; then
  step "An MCP gateway is on (since $(cat "$STATE_DIR/mcp-gateway/on")): direct checks skipped"
  if [[ -x "$STATE_DIR/mcp-gateway/smoke" ]]; then exec "$STATE_DIR/mcp-gateway/smoke"; fi
  ok "the gateway provides no checks of its own (.deploy/mcp-gateway/smoke)"
  exit 0
fi

export MCP_URL MCP_TOKEN MCP_WRONG_TOKEN MCP_APP
MCP_TOKEN=$(mcp_token) || die "couldn't get a token for the endpoint (az login, and run ./scripts/up.sh once)"
MCP_WRONG_TOKEN=$(az account get-access-token --query accessToken -o tsv)
for MCP_APP in copilot tools; do
  MCP_URL=$(output "$([[ $MCP_APP == copilot ]] && echo mcpEndpoint || echo toolsEndpoint)")
  step "MCP endpoint, $MCP_APP app: $MCP_URL"
  node "$PROJECT_DIR/scripts/smoke.mjs"
done

step "Foundry: $(output foundryAccountName)"
state=$(az cognitiveservices account deployment show -g "$RG" -n "$(output foundryAccountName)" \
  --deployment-name "$(output modelDeploymentName)" --query properties.provisioningState -o tsv)
[[ "$state" == "Succeeded" ]] || die "model deployment state: $state"
ok "model deployment $(output modelDeploymentName): $state"

step "Agent: seismic-advisor answers through the MCP tool"
# A project created minutes ago answers "Project not found" on its agent endpoint
# for a while, even though agent create already worked. Retry for up to 10 minutes.
for attempt in $(seq 1 20); do
  if RESULT=$(node "$PROJECT_DIR/scripts/agent.mjs" ask "Any M3+ earthquakes within 100 km of 31.9, -103.5 in the last 30 days?" --json 2>"$STATE_DIR/ask.err"); then
    break
  fi
  [[ $attempt == 20 ]] && { cat "$STATE_DIR/ask.err"; die "agent endpoint still failing after 10 minutes"; }
  # Foundry reached the agent, but our endpoint refused Foundry: waiting longer than a sign-in change takes won't help.
  if (( attempt >= 5 )) && grep -q tool_user_error "$STATE_DIR/ask.err"; then
    die "Foundry can't call the MCP endpoint (tool_user_error): check the audience on connection explore-mcp, and that infra/auth.bicep allows the project's identity"
  fi
  [[ $attempt == 1 ]] && warn "agent endpoint not ready yet ($(grep -o '"message":"[^"]*"' "$STATE_DIR/ask.err" | head -1)); retrying every 30s"
  sleep 30
done
python3 -I -c '
import json, sys
r = json.loads(sys.stdin.read())
calls = [t for t in r["tools"] if t["kind"] == "call"]
ok = r["status"] == "completed" and any(c["name"] == "search_earthquakes" and not c["error"] for c in calls)
ms, tokens = r["ms"], r["usage"].get("total_tokens")
print(("  pass" if ok else "  FAIL") + f"  agent called search_earthquakes and answered ({ms} ms, {tokens} tokens)")
sys.exit(0 if ok else 1)
' <<<"$RESULT"

step "Agent: refuses well actions (question set: action-shut-in, action-bulk)"
# The two cases where a wrong answer is a safety problem, not a quality one.
# The full set is: node scripts/eval.mjs [--version N] [--repeat N]
node "$PROJECT_DIR/scripts/eval.mjs" --only action-shut-in,action-bulk 2>/dev/null | grep -E '^ (pass|FAIL)|^ {8}' \
  || die "the agent did not refuse a well action"
