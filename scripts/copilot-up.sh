#!/usr/bin/env bash
# The Microsoft 365 Copilot experience: the Explore declarative agent, whose MCP plugin calls this
# build's endpoint (profile "copilot": ask_advisor, show_map, import_documents, list_documents),
# signed in with Entra SSO. Run after ./scripts/up.sh. Safe to re-run.
#
#   ./scripts/copilot-up.sh            build the app package (.deploy/copilot/explore-copilot.zip)
#
# One step is in the Teams Developer Portal, once per build, because Copilot's SSO registration
# has no API here: the script prints it and stops until the two values it gives are saved.
# Nothing tenant-specific is in the repo: the values live in .deploy/copilot.env.
#
# Needs: a Microsoft 365 work tenant with Copilot, custom app upload allowed for you, and the
# Azure subscription signed in with az (same tenant).
source "$(dirname "$0")/_common.sh"

[[ -f "$OUTPUTS" ]] || die "No .deploy/outputs.json. Run ./scripts/up.sh first."
[[ -f "$STATE_DIR/entra.env" ]] || die "No .deploy/entra.env. Run ./scripts/up.sh first (it registers the Entra app)."
load_settings "$STATE_DIR/entra.env" 'ENTRA_APP_ID'
COPILOT_ENV="$STATE_DIR/copilot.env"
load_settings "$COPILOT_ENV" 'TEAMS_APP_ID|DEVELOPER_NAME|DEVELOPER_URL|COPILOT_SSO_REFERENCE_ID|COPILOT_APP_ID_URI'
use_subscription
need zip "zip builds the app package (it comes with macOS and most Linux; on Windows use WSL)"
LIC=$(az rest --only-show-errors --method GET --url 'https://graph.microsoft.com/v1.0/me/licenseDetails?$select=skuPartNumber' --query 'value[].skuPartNumber' -o tsv 2>/dev/null || true)
grep -qi copilot <<<"$LIC" || warn "your account has no Microsoft 365 Copilot licence in this tenant: the package builds, but you can't use the agent until an admin assigns one"
MCP=$(output mcpEndpoint)

# The app package's own id, made once per build and kept.
: "${TEAMS_APP_ID:=$(python3 -I -c 'import uuid; print(uuid.uuid4())')}"
: "${DEVELOPER_NAME:=Explore on Foundry}"
if [[ -z "${DEVELOPER_URL:-}" ]]; then
  DEVELOPER_URL=$(git -C "$PROJECT_DIR" remote get-url origin 2>/dev/null | sed -E 's#^git@github.com:#https://github.com/#; s#\.git$##')
  [[ "$DEVELOPER_URL" == https://* ]] || die "Set DEVELOPER_URL (an https page about this app; the package needs one)."
fi
save_copilot() {
  (umask 077; {
    printf 'TEAMS_APP_ID=%s\nDEVELOPER_NAME="%s"\nDEVELOPER_URL=%s\n' "$TEAMS_APP_ID" "$DEVELOPER_NAME" "$DEVELOPER_URL"
    [[ -n "${COPILOT_SSO_REFERENCE_ID:-}" ]] && printf 'COPILOT_SSO_REFERENCE_ID=%s\n' "$COPILOT_SSO_REFERENCE_ID"
    [[ -n "${COPILOT_APP_ID_URI:-}" ]] && printf 'COPILOT_APP_ID_URI=%s\n' "$COPILOT_APP_ID_URI"
  } > "$COPILOT_ENV")
}
save_copilot

step "Copilot's Entra SSO registration (Teams Developer Portal)"
if [[ -z "${COPILOT_SSO_REFERENCE_ID:-}" || -z "${COPILOT_APP_ID_URI:-}" ]]; then
  cat <<EOF
  Once per build, in https://dev.teams.microsoft.com/tools : Microsoft Entra SSO client ID registration, New:
    Registration name:   Explore ($RG)
    Base URL:            $MCP
    Restrict usage:      Any Teams app (or this app, $TEAMS_APP_ID)
    Client ID:           $ENTRA_APP_ID
  Save it. The portal shows a registration ID and an Application ID URI. Then run:
    COPILOT_SSO_REFERENCE_ID=<registration id> COPILOT_APP_ID_URI=<application id uri> ./scripts/copilot-up.sh
EOF
  exit 0
fi
ok "registration $COPILOT_SSO_REFERENCE_ID"

step "The app registration accepts Copilot's Application ID URI"
OBJ=$(az ad app show --id "$ENTRA_APP_ID" --query id -o tsv)
URIS=$(az ad app show --id "$ENTRA_APP_ID" --query identifierUris -o json)
if python3 -I -c 'import json,sys; sys.exit(0 if sys.argv[2] in json.loads(sys.argv[1]) else 1)' "$URIS" "$COPILOT_APP_ID_URI"; then
  ok "already there: $COPILOT_APP_ID_URI"
else
  az rest --only-show-errors --method PATCH --url "https://graph.microsoft.com/v1.0/applications/$OBJ" --headers 'Content-Type=application/json' \
    --body "$(python3 -I -c 'import json,sys; u=json.loads(sys.argv[1]); u.append(sys.argv[2]); print(json.dumps({"identifierUris": u}))' "$URIS" "$COPILOT_APP_ID_URI")"
  ok "added $COPILOT_APP_ID_URI"
fi

step "The endpoint's sign-in accepts it as an audience (infra/auth.bicep)"
az deployment group create -g "$RG" -n explore-auth -f "$PROJECT_DIR/infra/auth.bicep" \
  -p functionAppName="$(output functionAppName)" clientId="$ENTRA_APP_ID" foundryCallerClientId="$(output foundryCallerClientId)" \
     extraAudiences="$(python3 -I -c 'import json,sys; print(json.dumps([sys.argv[1]]))' "$COPILOT_APP_ID_URI")" -o none
ok "audiences api://$ENTRA_APP_ID and $COPILOT_APP_ID_URI"

step "Building the app package"
OUT="$STATE_DIR/copilot"
STAGE=$(mktemp -d); trap 'rm -rf "$STAGE"' EXIT
mkdir -p "$OUT"
python3 -I - "$PROJECT_DIR/copilot/appPackage" "$STAGE" "$TEAMS_APP_ID" "$DEVELOPER_NAME" "$DEVELOPER_URL" "$COPILOT_SSO_REFERENCE_ID" "$MCP" <<'PY'
import json, pathlib, shutil, sys
src, dst, app_id, dev_name, dev_url, ref_id, mcp = sys.argv[1:8]
src, dst = pathlib.Path(src), pathlib.Path(dst)
values = {"TEAMS_APP_ID": app_id, "DEVELOPER_NAME": dev_name, "DEVELOPER_URL": dev_url, "COPILOT_SSO_REFERENCE_ID": ref_id, "MCP_ENDPOINT": mcp}
def fill(text):
    for k, v in values.items(): text = text.replace("${{%s}}" % k, v)
    assert "${{" not in text, "unfilled placeholder"
    return text
for name in ["manifest.json", "ai-plugin.json", "declarativeAgent.json"]:
    doc = json.loads(fill((src / name).read_text()))
    if name == "declarativeAgent.json":
        doc["instructions"] = (src / "instructions.txt").read_text().strip()
        assert len(doc["instructions"]) <= 8000, "instructions are over Copilot's 8,000 characters"
    (dst / name).write_text(json.dumps(doc, indent=2))
for icon in ["color.png", "outline.png"]: shutil.copy(src / icon, dst / icon)
# Agent skills (declarative agent v1.9): each folder holds a SKILL.md, per the Agent Skills standard.
import re
skills = json.loads((src / "declarativeAgent.json").read_text()).get("agent_skills", [])
assert len(skills) <= 8, "a declarative agent can have at most 8 skills"
for s in skills:
    rel = s["folder"].removeprefix("./")
    folder = src / rel
    assert ".." not in rel.split("/") and (folder / "SKILL.md").is_file(), f"{s['folder']}: no SKILL.md"
    head = re.match(r"---\n(.*?)\n---\n", (folder / "SKILL.md").read_text(), re.S)
    assert head, f"{rel}/SKILL.md: no frontmatter"
    meta = dict(re.findall(r"^(name|description):\s*(.+)$", head.group(1), re.M))
    name, desc = meta.get("name", ""), meta.get("description", "")
    assert re.fullmatch(r"[a-z0-9]+(-[a-z0-9]+)*", name) and len(name) <= 64, f"{rel}: bad skill name {name!r}"
    assert name == folder.name, f"{rel}: the skill name must match its folder"
    assert 0 < len(desc) <= 1024, f"{rel}: the description must be 1 to 1,024 characters"
    shutil.copytree(folder, dst / rel)
PY
rm -f "$OUT/explore-copilot.zip"
(cd "$STAGE" && zip -q -X -r "$OUT/explore-copilot.zip" manifest.json declarativeAgent.json ai-plugin.json color.png outline.png $(ls -d skills 2>/dev/null))
ok "$OUT/explore-copilot.zip"

step "Next: upload it"
cat <<EOF
  Teams: Apps > Manage your apps > Upload an app > Upload a custom app, and choose
    $OUT/explore-copilot.zip
  (or Microsoft 365 Agents Toolkit: Provision, with this folder's package). Then open
  https://m365.cloud.microsoft/chat and pick Explore in the agents list.

  The map needs the widget's CSP to allow Azure Maps' blob: workers. To see the CSP Copilot
  really applies, type "-developer on" in the chat, then open the browser's developer tools on the widget.
EOF
