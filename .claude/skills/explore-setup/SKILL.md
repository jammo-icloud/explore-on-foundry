---
name: explore-setup
description: Set up, check, run or tear down the Explore on Foundry demo (Foundry agents, MCP tools on Azure Functions, the map, documents, and the Microsoft 365 Copilot agent) in the user's own Azure subscription and tenant. Use when someone wants to stand the demo up, check their machine, subscription or tenant is ready, connect it to Copilot, show it, or remove it.
---

# Explore on Foundry: setup

The demo is Microsoft standard services only. It runs in **the user's own subscription and tenant, under their own sign-in**. Never use someone else's account, subscription or keys.

The scripts do the work. This skill puts them in order and explains failures. The references are `docs/setup-microsoft-365.md` (the full walkthrough, including what to ask an admin for) and the README.

## Steps

1. **Settings.** If there's no `demo.env`, have the user copy `demo.env.example` to `demo.env`. Ask for each value; don't guess one:
   - the tenant (`TENANT_ID`);
   - the subscription;
   - the resource group and region;
   - `DEVELOPER_URL`;
   - `COMPANY_PROFILE`: whose files it will read. `capel-faust` can add the public starter set; `otway` is the default.

   `demo.env` is never committed; never print it in full.
2. **Sign-in.** The user runs `az login --tenant <TENANT_ID>` and `az account set --subscription "<name or id>"` themselves. Don't pick a subscription or tenant for them.
3. **Check.** Run `./scripts/check.sh`, which creates nothing, and go through every `fail` and `warn` with the user:
   - **Tools.** Give them the install lines it prints, and let them install. On Windows, they need WSL.
   - **Wrong tenant.** `az login --tenant …` again.
   - **Roles.** Owner, or Contributor plus Role Based Access Control Administrator. Only their admin can grant these.
   - **Model quota.** Another `LOCATION`, or `MODEL_NAME`/`MODEL_SKU` they have quota for, in `demo.env`.
   - **Free AI Search slot taken.** The user decides: another subscription, or `SEARCH_SKU=basic` (about $75 a month).
   - **No Copilot licence, can't register apps, can't grant consent, custom app upload unknown.** These are for their admins. Offer the message in `docs/setup-microsoft-365.md`, step 2. The Azure side works without them.
4. **Confirm before creating anything.** Say which tenant, subscription, resource group and region will be used. Mention the costs: about 5 cents an hour idle (mostly private endpoints for storage, about $23 a month), a budget alert, and $75 a month if Basic search. Mention that an Entra app registration is created. Wait for a yes.
5. **Build Azure.** Run `./scripts/up.sh` in the background; it takes about 10 minutes and ends with the smoke test.
   - On `InsufficientResourcesAvailable`, change `LOCATION`, or `SEARCH_LOCATION` and `MAPS_LOCATION`, and re-run.
   - On "agent service never saw the project", re-run after a few minutes.
   - If it warns that it couldn't grant consent, give the user the admin command it prints.
6. **The Copilot agent.** Run `./scripts/copilot-up.sh`.
   - The first run prints one Teams Developer Portal step. The user does it, since it's their sign-in, and puts the two values it gives into `demo.env` (`COPILOT_SSO_REFERENCE_ID`, `COPILOT_APP_ID_URI`).
   - Run it again: it builds `.deploy/copilot/explore-sideload.zip`.
   - The user uploads the package in Teams (Apps > Manage your apps > Upload a custom app) and opens https://m365.cloud.microsoft/chat.
7. **Show it.** To show it from scratch, build a second, empty install with `INSTALL=demo` (the guide, "An empty install for a demo").
   - **In Copilot:** choose **Get started** first. On an empty install, the data steward can add the public starter set there, after seeing its source, licence, size and cost. Research goes through `ask_advisor` to the Foundry agent; the map appears in the chat; permits are imported from SharePoint links.
   - **Without Copilot:** `node scripts/demo.mjs`, or the viewer (`node viewer/server.mjs`, then http://127.0.0.1:8797).
   - **Documents:** the user downloads RRC PDFs by hand ([corpus/DOWNLOAD.md](../../../corpus/DOWNLOAD.md)) into a SharePoint library. Never fetch them with a robot.
8. **Take it down,** only when the user asks: `./scripts/down.sh --confirm`. It deletes everything in the group. The app registration, the Developer Portal registration and the uploaded app are removed by hand (the guide, step 8).

## Rules

- **Secrets** (API keys, a Mapbox token) follow the `store-secrets` skill. Never ask for, accept or write down a value.

- Never print or commit keys, tokens or `demo.env`'s values beyond what the user needs to see. The scripts never print tokens; keep it that way.
- `.deploy/` records which subscription, group, app registration and Copilot registration this checkout targets. Read it before acting on an existing build.
- Admin steps (licences, custom app upload, tenant-wide consent) are the user's to arrange. Prepare the request; don't attempt them.
- Running the demo is cheap, but a build costs money while it exists. Remind the user about `down.sh` when they're done.
