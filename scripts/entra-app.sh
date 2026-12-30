#!/usr/bin/env bash
# The Entra app registration that secures the MCP endpoint. Sourced by up.sh; safe to re-run.
#
#   entra_app        create or update the registration; sets ENTRA_APP_ID (saved in .deploy/entra.env)
#   entra_fic <oid>  trust the Function's on-behalf-of identity (object id) as a federated credential
#   entra_consent    grant the delegated Graph permission for the tenant (needs an admin; warns otherwise)
#
# What it sets on the registration, and why:
# - Application ID URI api://<app id>, one delegated scope user_impersonation, v2 access tokens.
# - Pre-authorized clients for that scope, so no consent prompt: the Azure CLI (our scripts) and
#   Microsoft 365 Copilot's token store (the declarative agent's Entra SSO).
# - The Teams consent redirect Copilot's SSO uses.
# - Microsoft Graph, delegated Files.ReadWrite (Graph's least permission for opening a sharing
#   link): import_documents reads a SharePoint file as the signed-in user.
# No client secret or certificate: the Function proves itself with a managed identity (entra_fic).
# Nothing tenant-specific is in the repo: the tenant is the signed-in one, the ids are looked up.

ENTRA_ENV="$STATE_DIR/entra.env"
COPILOT_TOKEN_STORE=ab3be6b7-f5df-413d-ac2d-abf1e3fd9c0b
AZURE_CLI=04b07795-8ddb-461a-bbee-02f9e1bf7b46
GRAPH_APP=00000003-0000-0000-c000-000000000000
TEAMS_CONSENT_REDIRECT=https://teams.microsoft.com/api/platform/v1.0/oAuthConsentRedirect

graph() { az rest --only-show-errors "$@"; }

entra_app() {
  [[ -f "$ENTRA_ENV" ]] && source "$ENTRA_ENV"
  local name="explore-mcp ($RG)"
  if [[ -z "${ENTRA_APP_ID:-}" ]]; then
    ENTRA_APP_ID=$(az ad app list --display-name "$name" --query '[0].appId' -o tsv 2>/dev/null || true)
  fi
  if [[ -z "${ENTRA_APP_ID:-}" || "$ENTRA_APP_ID" == "None" ]]; then
    ENTRA_APP_ID=$(az ad app create --display-name "$name" --sign-in-audience AzureADMyOrg --query appId -o tsv) \
      || die "couldn't create the app registration '$name'. You may not be allowed to here: ask an Entra admin for the Application Developer role, or to run ./scripts/up.sh's app step (scripts/entra-app.sh) once for you"
    ok "app registration created: $name"
  else
    ok "app registration: $name"
  fi
  local obj scope_id graph_scope
  obj=$(az ad app show --id "$ENTRA_APP_ID" --query id -o tsv)
  # Keep the scope's id across runs: it is what pre-authorizations and consents refer to.
  scope_id=$(az ad app show --id "$ENTRA_APP_ID" --query "api.oauth2PermissionScopes[?value=='user_impersonation'].id | [0]" -o tsv)
  [[ -z "$scope_id" || "$scope_id" == "None" ]] && scope_id=$(python3 -I -c 'import uuid; print(uuid.uuid4())')
  graph_scope=$(az ad sp show --id "$GRAPH_APP" --query "oauth2PermissionScopes[?value=='Files.ReadWrite'].id | [0]" -o tsv)
  [[ -n "$graph_scope" ]] || die "couldn't look up Microsoft Graph's Files.ReadWrite permission (is Microsoft Graph's service principal readable in this tenant?)"
  local fail="couldn't update the app registration (you need to own it, or be an Application Administrator)"

  # This update replaces the addresses, so keep the one Copilot's sign-in uses (scripts/copilot-up.sh).
  local copilot_uri=${COPILOT_APP_ID_URI:-}
  [[ -z "$copilot_uri" && -f "$STATE_DIR/copilot.env" ]] && copilot_uri=$(sed -n 's/^COPILOT_APP_ID_URI=//p' "$STATE_DIR/copilot.env")

  # Two steps: a scope must exist before anything may be pre-authorized for it.
  graph --method PATCH --url "https://graph.microsoft.com/v1.0/applications/$obj" --headers 'Content-Type=application/json' --body "$(python3 -I - "$ENTRA_APP_ID" "$scope_id" "$TEAMS_CONSENT_REDIRECT" "$GRAPH_APP" "$graph_scope" "$copilot_uri" <<'PY'
import json, sys
app, scope, redirect, graph, files, copilot = sys.argv[1:7]
print(json.dumps({
  "identifierUris": [f"api://{app}"] + ([copilot] if copilot else []),
  "api": {
    "requestedAccessTokenVersion": 2,
    "oauth2PermissionScopes": [{
      "id": scope, "value": "user_impersonation", "type": "User", "isEnabled": True,
      "adminConsentDisplayName": "Use the Explore tools", "adminConsentDescription": "Call the Explore MCP tools as the signed-in user.",
      "userConsentDisplayName": "Use the Explore tools", "userConsentDescription": "Call the Explore MCP tools as you.",
    }],
  },
  "web": {"redirectUris": [redirect]},
  "requiredResourceAccess": [{"resourceAppId": graph, "resourceAccess": [{"id": files, "type": "Scope"}]}],
}))
PY
)" || die "$fail"
  graph --method PATCH --url "https://graph.microsoft.com/v1.0/applications/$obj" --headers 'Content-Type=application/json' --body "$(python3 -I - "$scope_id" "$AZURE_CLI" "$COPILOT_TOKEN_STORE" <<'PY'
import json, sys
scope, *clients = sys.argv[1:]
print(json.dumps({"api": {"preAuthorizedApplications": [{"appId": c, "delegatedPermissionIds": [scope]} for c in clients]}}))
PY
)" || die "$fail"
  az ad sp show --id "$ENTRA_APP_ID" -o none 2>/dev/null || az ad sp create --id "$ENTRA_APP_ID" -o none || die "couldn't create the app's service principal"
  printf 'ENTRA_APP_ID=%s\n' "$ENTRA_APP_ID" > "$ENTRA_ENV"
  export ENTRA_APP_ID
  ok "api://$ENTRA_APP_ID: scope user_impersonation; Azure CLI and Copilot pre-authorized; Graph Files.ReadWrite (delegated)"
}

entra_fic() {  # $1: the on-behalf-of identity's object (principal) id
  local obj tenant old action=create which=()
  obj=$(az ad app show --id "$ENTRA_APP_ID" --query id -o tsv)
  tenant=$(az account show --query tenantId -o tsv)
  if [[ -n "$(az ad app federated-credential list --id "$obj" --query "[?subject=='$1'].id | [0]" -o tsv 2>/dev/null)" ]]; then
    ok "federated credential: the Function's identity is trusted"; return
  fi
  # The app registration outlives down.sh, so after a rebuild this entry still trusts the deleted
  # build's identity. Its name can't be used twice: point it at the new identity instead.
  old=$(az ad app federated-credential list --id "$obj" --query "[?name=='function-obo'].id | [0]" -o tsv)
  if [[ -n "$old" && "$old" != "None" ]]; then action=update; which=(--federated-credential-id "$old"); fi
  az ad app federated-credential "$action" --id "$obj" ${which[@]+"${which[@]}"} -o none --parameters "$(python3 -I - "$tenant" "$1" <<'PY'
import json, sys
tenant, subject = sys.argv[1:3]
print(json.dumps({"name": "function-obo", "issuer": f"https://login.microsoftonline.com/{tenant}/v2.0", "subject": subject, "audiences": ["api://AzureADTokenExchange"], "description": "The MCP Function's user-assigned identity, for the on-behalf-of exchange to Microsoft Graph."}))
PY
)" || die "couldn't $action the federated credential to the app registration (you need to own it, or be an Application Administrator)"
  local note=""; if [[ $action == update ]]; then note=", in place of an earlier build's"; fi
  ok "federated credential: the Function's identity is trusted (no secret)$note"
}

entra_consent() {
  if az ad app permission admin-consent --id "$ENTRA_APP_ID" -o none 2>/dev/null; then
    ok "Graph Files.ReadWrite consented for the tenant"
  elif [[ -n "$(graph --method GET --url "https://graph.microsoft.com/v1.0/servicePrincipals(appId='$ENTRA_APP_ID')/oauth2PermissionGrants" --query "value[?consentType=='AllPrincipals' && contains(scope, 'Files.ReadWrite')].id | [0]" -o tsv 2>/dev/null)" ]]; then
    ok "Graph Files.ReadWrite already consented for the tenant"
  else
    warn "couldn't grant tenant-wide consent for Graph Files.ReadWrite (needs an admin). Each user is asked the first time they import from SharePoint, or an admin runs: az ad app permission admin-consent --id $ENTRA_APP_ID"
  fi
}
