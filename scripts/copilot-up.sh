#!/usr/bin/env bash
# The Microsoft 365 Copilot experience: the Explore declarative agent, whose MCP plugin calls this
# build's endpoint (profile "copilot": ask_advisor, show_map, import_documents, list_documents),
# signed in with Entra SSO. Run after ./scripts/up.sh. Safe to re-run.
#
#   ./scripts/copilot-up.sh            build two app packages in .deploy/copilot/:
#                                        explore-sideload.zip  to install for yourself (this is the one that works today)
#                                        explore-copilot.zip   for the organization's catalog, once Microsoft's bug is fixed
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
# The registration the last run used, and the address it was made for (COPILOT_BASE_URL).
SAVED_REF=""
if [[ -f "$COPILOT_ENV" ]]; then SAVED_REF=$(sed -n 's/^COPILOT_SSO_REFERENCE_ID=//p' "$COPILOT_ENV"); fi
load_settings "$COPILOT_ENV" 'TEAMS_APP_ID|SIDELOAD_APP_ID|DEVELOPER_NAME|DEVELOPER_URL|COPILOT_SSO_REFERENCE_ID|COPILOT_APP_ID_URI|COPILOT_BASE_URL'
use_subscription
need zip "zip builds the app package (it comes with macOS and most Linux; on Windows use WSL)"
# Copilot is its own licence, or part of a suite (Microsoft 365 E7), so look for its service plan.
PLANS=$(az rest --only-show-errors --method GET --url 'https://graph.microsoft.com/v1.0/me/licenseDetails' --query "value[].servicePlans[] | [?provisioningStatus=='Success'].servicePlanName" -o tsv 2>/dev/null || true)
grep -q '^M365_COPILOT_BUSINESS_CHAT$' <<<"$PLANS" || warn "your account has no Microsoft 365 Copilot licence in this tenant: the package builds, but you can't use the agent until an admin assigns one"
MCP=$(output mcpEndpoint)

# The app package's own id, made once per build and kept.
: "${TEAMS_APP_ID:=$(python3 -I -c 'import uuid; print(uuid.uuid4())')}"
: "${SIDELOAD_APP_ID:=$(python3 -I -c 'import uuid; print(uuid.uuid4())')}" # its own, so both can be installed
: "${DEVELOPER_NAME:=Explore on Foundry}"
if [[ -z "${DEVELOPER_URL:-}" ]]; then
  DEVELOPER_URL=$(git -C "$PROJECT_DIR" remote get-url origin 2>/dev/null | sed -E 's#^git@github.com:#https://github.com/#; s#\.git$##')
  [[ "$DEVELOPER_URL" == https://* ]] || die "Set DEVELOPER_URL (an https page about this app; the package needs one)."
fi
save_copilot() {
  (umask 077; {
    printf 'TEAMS_APP_ID=%s\nSIDELOAD_APP_ID=%s\nDEVELOPER_NAME="%s"\nDEVELOPER_URL=%s\n' "$TEAMS_APP_ID" "$SIDELOAD_APP_ID" "$DEVELOPER_NAME" "$DEVELOPER_URL"
    [[ -n "${COPILOT_SSO_REFERENCE_ID:-}" ]] && printf 'COPILOT_SSO_REFERENCE_ID=%s\n' "$COPILOT_SSO_REFERENCE_ID"
    [[ -n "${COPILOT_APP_ID_URI:-}" ]] && printf 'COPILOT_APP_ID_URI=%s\n' "$COPILOT_APP_ID_URI"
    [[ -n "${COPILOT_BASE_URL:-}" ]] && printf 'COPILOT_BASE_URL=%s\n' "$COPILOT_BASE_URL"
    true # blank values on the first run must not stop the script (set -e)
  } > "$COPILOT_ENV")
}

step "Copilot's Entra SSO registration (Teams Developer Portal)"
if [[ -z "${COPILOT_SSO_REFERENCE_ID:-}" || -z "${COPILOT_APP_ID_URI:-}" ]]; then
  save_copilot
  cat <<EOF
  Once per build, in https://dev.teams.microsoft.com/tools : Microsoft Entra SSO client ID registration, New:
    Registration name:   Explore ($RG)
    Base URL:            $MCP
    Restrict usage:      Any Teams app (the two packages have different ids)
    Client ID:           $ENTRA_APP_ID
  Save it. The portal shows a registration ID and an Application ID URI. Then run:
    COPILOT_SSO_REFERENCE_ID=<registration id> COPILOT_APP_ID_URI=<application id uri> ./scripts/copilot-up.sh
EOF
  exit 0
fi
# A rebuild (down.sh, then up.sh) gets a new address, but these values outlive it. With the old
# registration Copilot would sign in for an address that is gone, so stop until it is updated.
# A registration not seen before was just made from the values above, so it is for this address.
if [[ "$COPILOT_SSO_REFERENCE_ID" == "$SAVED_REF" && "${COPILOT_BASE_URL:-}" != "$MCP" ]]; then
  warn "the saved registration is for ${COPILOT_BASE_URL:-an unrecorded address}, and this build is at $MCP"
  cat <<EOF
  In https://dev.teams.microsoft.com/tools , Microsoft Entra SSO client ID registration, do one of these:
    - Open the saved one ($COPILOT_SSO_REFERENCE_ID), set its Base URL to the address below, and run:
        COPILOT_BASE_URL=$MCP ./scripts/copilot-up.sh
    - If the portal won't let you change it, make a new one, put its two values in demo.env, and re-run this:
        Base URL:            $MCP
        Restrict usage:      Any Teams app (the two packages have different ids)
        Client ID:           $ENTRA_APP_ID
  Then remove the installed Explore (Teams: Apps > Manage your apps) before installing the new package.
EOF
  exit 1
fi
COPILOT_BASE_URL=$MCP
save_copilot
ok "registration $COPILOT_SSO_REFERENCE_ID, for $MCP"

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
sign_in "$COPILOT_APP_ID_URI"
ok "audiences api://$ENTRA_APP_ID and $COPILOT_APP_ID_URI"

step "Building the app package"
OUT="$STATE_DIR/copilot"
STAGE=$(mktemp -d); trap 'rm -rf "$STAGE"' EXIT
mkdir -p "$OUT"
# The tools travel in the package (plugin manifest 2.4, mcp_tool_description), read from the live endpoint.
# Left to discover them, Copilot never called the endpoint at all (docs/plan-and-log.md, "Two apps").
# So a changed tool needs a new package: raise the version in manifest.json and re-run this.
TOKEN=$(mcp_token) || die "couldn't get a token for the endpoint"
curl -sf -m 90 -X POST "$MCP" -H @<(printf 'Authorization: Bearer %s' "$TOKEN") -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' > "$STATE_DIR/copilot-tools.json" \
  || die "the endpoint didn't list its tools ($MCP)"
python3 -I - "$PROJECT_DIR/copilot/appPackage" "$STAGE" "$TEAMS_APP_ID" "$DEVELOPER_NAME" "$DEVELOPER_URL" "$COPILOT_SSO_REFERENCE_ID" "$MCP" "$STATE_DIR/copilot-tools.json" <<'PY'
import json, pathlib, shutil, sys
src, dst, app_id, dev_name, dev_url, ref_id, mcp, tools_file = sys.argv[1:9]
src, dst = pathlib.Path(src), pathlib.Path(dst)
values = {"TEAMS_APP_ID": app_id, "DEVELOPER_NAME": dev_name, "DEVELOPER_URL": dev_url, "COPILOT_SSO_REFERENCE_ID": ref_id, "MCP_ENDPOINT": mcp}
tools = json.loads(pathlib.Path(tools_file).read_text())["result"]["tools"]
assert {"ask_advisor", "show_map"} <= {t["name"] for t in tools}, "the endpoint isn't offering Copilot's tools"
def fill(text):
    for k, v in values.items(): text = text.replace("${{%s}}" % k, v)
    assert "${{" not in text, "unfilled placeholder"
    return text
for name in ["manifest.json", "ai-plugin.json", "declarativeAgent.json"]:
    doc = json.loads(fill((src / name).read_text()))
    if name == "declarativeAgent.json":
        doc["instructions"] = (src / "instructions.txt").read_text().strip()
        assert len(doc["instructions"]) <= 8000, "instructions are over Copilot's 8,000 characters"
    if name == "manifest.json":
        assert not doc["version"].startswith("0"), "the upload check rejects an app version that starts with 0"
    if name == "ai-plugin.json": # the upload check rejects longer ones
        assert len(doc["description_for_human"]) <= 100, "description_for_human is over 100 characters"
        assert len(doc["name_for_human"]) <= 20, "name_for_human is over 20 characters"
        names = [t["name"] for t in tools]
        # Learn calls description optional; the upload check requires it.
        doc["functions"] = [{"name": t["name"], "description": t["description"]} for t in tools]
        doc["runtimes"][0]["run_for_functions"] = names
        doc["runtimes"][0]["spec"]["mcp_tool_description"] = {"file": "mcp-tools.json"}
        (dst / "mcp-tools.json").write_text(json.dumps({"tools": tools}, indent=2))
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
# -D: files only. The upload check said it couldn't find SKILL.md when the zip had folder entries and
# the manifest said "./skills/...", so neither is used now.
(cd "$STAGE" && zip -q -X -D -r "$OUT/explore-copilot.zip" manifest.json declarativeAgent.json ai-plugin.json mcp-tools.json color.png outline.png $(ls -d skills 2>/dev/null))
ok "$OUT/explore-copilot.zip"

# The same agent, finding its tools when it starts. Installed for one person, this is the one that works in Copilot.
python3 -I - "$STAGE" "$SIDELOAD_APP_ID" "$AGENT_NAME" <<'PY'
import json, pathlib, sys
dst, app_id, name = pathlib.Path(sys.argv[1]), sys.argv[2], sys.argv[3]
if not 1 <= len(name) <= 30: sys.exit('AGENT_NAME must be 1 to 30 characters')
def edit(name, change):
    doc = json.loads((dst / name).read_text()); change(doc); (dst / name).write_text(json.dumps(doc, indent=2))
def manifest(d):
    d["id"] = app_id; d["name"] = {"short": name, "full": f"{name}: personal sideload"}
    d["copilotAgents"]["declarativeAgents"][0]["id"] = "exploreSideloadAgent"
def plugin(d):
    d["functions"] = []; d["runtimes"][0]["run_for_functions"] = ["*"]; del d["runtimes"][0]["spec"]["mcp_tool_description"]
edit("manifest.json", manifest); edit("ai-plugin.json", plugin)
edit("declarativeAgent.json", lambda d: d.update(name=name))
(dst / "mcp-tools.json").unlink()
PY
rm -f "$OUT/explore-sideload.zip"
(cd "$STAGE" && zip -q -X -D -r "$OUT/explore-sideload.zip" manifest.json declarativeAgent.json ai-plugin.json color.png outline.png $(ls -d skills 2>/dev/null))
ok "$OUT/explore-sideload.zip"

step "Next: upload it"
cat <<EOF
  Teams: Apps > Manage your apps > Upload an app > Upload a custom app, and choose
    $OUT/explore-sideload.zip
  (or Microsoft 365 Agents Toolkit: Provision, with this folder's package). Then open
  https://m365.cloud.microsoft/chat and pick "$AGENT_NAME" in the agents list.

  If the map doesn't draw, look at the CSP Copilot really applies: type "-developer on" in the chat, then open the browser's developer tools on the widget.
EOF
