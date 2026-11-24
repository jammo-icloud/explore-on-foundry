---
name: explore-setup
description: Set up, check, run or tear down the Explore on Foundry demo (Foundry agents, MCP tools on Azure Functions, the map, documents) in the user's own Azure subscription. Use when someone wants to stand the demo up, check their machine or subscription is ready, show it, or remove it.
---

# Explore on Foundry: setup

The demo is Microsoft standard services only. It runs in **the user's own subscription, under their own sign-in**. Never use someone else's account, subscription or keys.

The scripts do the work. This skill puts them in order and explains failures. The README's "Run it" section is the reference.

## Steps

1. **Tools.** Run `./scripts/check.sh`. If it reports missing tools, give the user the `brew install …` lines it prints and let them install. Don't install software without asking.
2. **Sign-in.** If check.sh says "Not signed in", the user runs `az login` themselves. Then ask which subscription to use, and have them run `az account set --subscription "<name or id>"`, or pass `SUBSCRIPTION=…`. Don't pick a subscription for them.
3. **Read check.sh's result** and resolve each `fail` with the user:
   - **Roles.** They need Owner, or Contributor plus Role Based Access Control Administrator. Only their admin can grant these.
   - **Model quota.** Suggest another `LOCATION` (re-run check.sh with it), or a model they do have quota for, set in `infra/main.bicepparam`.
   - **The free AI Search slot is taken.** The user decides: delete the existing free service, or use another subscription.
4. **Confirm before creating anything.** Say which subscription, resource group (`RG`, default `rg-explore-foundry`) and region will be used. Mention the costs from the README: pennies an hour idle, plus a $20 budget alert. Wait for a yes.
5. **Bring it up.** Run `./scripts/up.sh` in the background; it takes about 10 minutes, and its last step is the smoke test.
   - On `InsufficientResourcesAvailable`, re-run with another `LOCATION`. For AI Search only, edit the `searchLocation` param.
   - On "agent service never saw the project", re-run `up.sh` after a few minutes.
6. **Show it.** Run `node scripts/demo.mjs`. The viewer is `node viewer/server.mjs`, then open http://127.0.0.1:8797.
   - For documents, the user downloads RRC PDFs by hand ([corpus/DOWNLOAD.md](../../../corpus/DOWNLOAD.md)) into `local/inbox/`. Never fetch them with a robot.
   - Then run `node scripts/import.mjs` and `node scripts/docs.mjs import all`.
7. **Take it down.** Only when the user asks, run `./scripts/down.sh --confirm`. It deletes everything in the group.

## Rules

- Never print or commit keys or tokens. The scripts never print them; keep it that way.
- `.deploy/settings.env` records which subscription and group this checkout targets. Read it before acting on an existing build.
- Running the demo is cheap, but a build costs money while it exists. Remind the user about `down.sh` when they're done.
