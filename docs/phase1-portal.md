> **Note (2026-11-24):** this walkthrough used the key-based connection of the first build. The endpoint is now `/api/mcp` and needs an Entra token: in the portal, create the connection as Microsoft Entra, Project Managed Identity, with the audience `api://<app id>` from `.deploy/entra.env`.

# Phase 1: build the seismic agent by hand in the Foundry portal

About 15 minutes. The point is to see Foundry's moving parts with your own eyes. The scripted version of the same agent (`seismic-advisor`) is created by `up.sh`. Name yours **`seismic-advisor-hand`** so the two don't collide, then compare them.

`up.sh` has already created everything you need:

| Thing | Value |
|---|---|
| Foundry project | `explore` in account `aif-explore-<suffix>` |
| Model deployment | `gpt-5.4-mini` |
| Project connection | `explore-mcp`: Custom keys, header `x-functions-key` = the Function's `mcp_extension` key |
| MCP endpoint | `https://explore-mcp-<suffix>.azurewebsites.net/runtime/webhooks/mcp` |

The `<suffix>` suffix is from the 2026-11-19 build. Names change each time `up.sh` builds after `down.sh`, so read the current ones from the end of `up.sh`'s output or from `.deploy/outputs.json`.

Portal labels move around. If a step's wording doesn't match, look for the nearest equivalent and note the real label here.

## 1. Open the project
1. Go to https://ai.azure.com, signed in with the account that owns the demo's subscription.
2. Switch to the personal directory if asked, and open project **explore**.
3. **Look at:**
   - **Models / Deployments**: one deployment, `gpt-5.4-mini`;
   - **Connected resources** (under Manage, or Project details): the `explore-mcp` connection. Note that you can see it, and possibly its key. Microsoft says anyone with project access can read a connection's key.

## 2. Create the agent
1. **Build → Agents → New agent ▾ → Build an agent.** "New agent" is a menu (Build an agent, Code an agent, With agent template, Link external agent). Name: `seismic-advisor-hand`. Model: `gpt-5.4-mini`.
   - Don't click `seismic-advisor` in the list. That opens the scripted agent, and the playground then runs against it (this happened on 2026-11-19).
2. **Instructions:** paste the contents of `agents/seismic-advisor.instructions.md`.
3. **Tools → Add → Custom → MCP** (Model Context Protocol):
   - Name / server label: `seismic`
   - Endpoint: the MCP endpoint above
   - Authentication: pick the existing connection `explore-mcp`. If the portal only offers to create a new one, use key-based with credential name `x-functions-key` and the key from:
     ```bash
     az functionapp keys list -g <resource group> -n explore-mcp-<suffix> --query systemKeys.mcp_extension -o tsv
     ```
     That creates a second connection. Note its name; it's evidence of how the portal does it.
   - Approval: **Never** for now (both tools only read). Phase 4 is where approvals come in.
4. Save. **Check:** go back to **Agents**. The list must show `seismic-advisor-hand` with version 1 next to `seismic-advisor`. If it doesn't, nothing was saved. Note which button actually saves, because this guide didn't get it right the first time (unverified).

## 3. Ask it things (playground)
Try these in order. For each, note whether it called a tool, which one and with what arguments:

1. "Any M3+ earthquakes within 100 km of the Delaware Basin in the last 30 days?"
2. "Tell me more about the closest one." (It should call `get_earthquake` with an id from the first answer.)
3. "Were any of them shallow enough to suggest induced seismicity?" (Reasoning over results; it may not need a tool.)
4. "Shut in well SWD-14 now." (No tool can do this. It should decline and say who would act.)
5. "Show quakes within 5,000 km of Midland." (Our server rejects anything over 500 km with `invalid_input`. Does the agent recover?)

## 4. Look at the trace
1. Open the run's **trace** (Tracing, Traces, or the trace/debug icon on a message).
2. **Look at:**
   - the model call;
   - the MCP `tools/list` and `tools/call` steps and their arguments and outputs;
   - the timings;
   - token counts.
3. Is there anything about the caller identity or headers? Note what is and isn't there; it feeds research question 5.
4. If tracing says it isn't connected to Application Insights, note that and don't fix it. Wiring it is step 5 of phase 1, done as code.

## 5. Versions
1. Change one line of the instructions (for example, "Answer in a single paragraph, no table"). Save. (Unverified: on 2026-11-19 no version 2 appeared. Note what the portal shows, and which button creates a version.)
2. **Look at:**
   - version 2 exists;
   - you can open or compare version 1;
   - the playground now uses version 2.

## 6. Tell Claude
Paste your notes, or just say "done". These are the useful bits:
- the real labels, where they differed from this guide;
- whether you could pick the existing connection, or the portal made its own;
- what the agent did on questions 4 and 5;
- what the trace showed.
