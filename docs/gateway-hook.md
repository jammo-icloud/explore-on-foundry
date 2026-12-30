# The gateway hook

Any MCP gateway can be put between Foundry and this demo's tools without a change to this repo. The gateway's own scripts write one folder, `.deploy/mcp-gateway/`, and the demo only reads it. `scripts/gateway-hook.mjs` reads it for the Node scripts and the viewer; `up.sh` and `smoke.sh` read it directly.

## The folder

| File | Written by the gateway | What the demo does with it |
|---|---|---|
| `gateway.json` | Who the gateway is and where (below) | Builds the gateway's operator agent; knows its MCP address |
| `on` | Present while every MCP call must go through the gateway. Its text is when it was switched on (UTC) | Routes the scripts and the viewer through the gateway; `up.sh` limits the project's MCP tools to the gateway's URL and retires the direct connection |
| `<who>-mcp-token` | A bearer token per caller: `foundry`, `viewer`, … | Sent as `Authorization: Bearer` by `scripts/mcp-client.mjs` as principal `<who>-mcp` |
| `smoke` (optional) | An executable: the gateway's own checks | `smoke.sh` runs it instead of the direct checks while the gateway is on |

The folder is never committed (`.deploy/` is ignored). The demo never prints a token.

## gateway.json

```json
{
  "name": "Example gateway",
  "url": "https://gw.example.net/v1/mcp",
  "connection": "example-gateway",
  "agent": {
    "name": "operator-advisor-gw",
    "description": "Operator Advisor through Example gateway.",
    "addendum": "Text added to the operator's instructions, about how the gateway answers."
  },
  "decisions": {
    "held": "require_approval",
    "refused": "deny:|refused",
    "prefix": "^Example gateway:",
    "approval_id": "approval_id[\"':\\s]*([0-9a-f-]{8,})",
    "record": "\"record_seq\":\\s*(\\d+)"
  },
  "hints": ["Approve a held call: ./scripts/example-approve.sh <id>"]
}
```

- **`name`:** shown in the demo's output ("held by Example gateway").
- **`url`:** the gateway's MCP endpoint (streamable HTTP).
- **`connection`:** the Foundry project connection that holds Foundry's token for the gateway. The gateway's scripts create it.
- **`agent`** (optional): the operator agent pointed at the gateway. It has the same tools as `operator-advisor` and `require_approval: never`, because the gateway decides. `node scripts/agent.mjs deploy` creates it. `demo.mjs` and the viewer use it while the gateway is on.
- **`decisions`** (optional): how the gateway words a call it stopped. These are regular expressions, used exactly as written.
  - `held`: an answer meaning "held for approval".
  - `refused`: an answer meaning "refused".
  - `prefix`: the gateway's mark on an `isError` result.
  - `approval_id` and `record`: each has one group, capturing the approval id or the record's sequence number for the demo's output.

  Without them, the demo uses generic patterns ("require_approval", "denied", "refused", …), ignoring case.
- **`hints`** (optional): lines `demo.mjs` prints at the end while the gateway is on.

## Question sets

`eval.mjs` checks a case's `gateway_held`, `gateway_refused` and `gateway_stopped` with the same patterns. A gateway keeps its own question set and passes it by path: `node scripts/eval.mjs --set /path/to/gateway-set.json`.

## What the gateway does on its side

The demo doesn't do any of this. It's listed here so a gateway knows what is expected of it.
- **Make the tools app (`toolsAppName` in `.deploy/outputs.json`) answer only the gateway.** Its endpoint signs callers in with Microsoft Entra ID (`infra/auth.bicep`). Give the gateway its own Entra identity, add its client id to the allowed client applications (`extraClientApps`), and remove the others while it's on. An access restriction for the gateway's IP is a second lock.
- **Create the Foundry connection** named in `connection`.
- **Write the folder and `on`, then re-run `up.sh`,** so toolControls allows only the gateway's URL.
- **To turn the gateway off:** remove `on`, lift the restriction, and re-run `up.sh`. It restores the direct connection, signed in with Foundry's identity.
