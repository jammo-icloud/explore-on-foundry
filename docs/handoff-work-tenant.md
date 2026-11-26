# Handoff: the first build in a Microsoft 365 tenant

For the session that does the first deploy on the work laptop. Read this first, then
[setup-microsoft-365.md](setup-microsoft-365.md), which has the steps.

## Where things stand (2026-11-25)

- **The code is done; nothing is deployed in this tenant yet.** `main` at `8e37153` has the Copilot build
  (PR #1) and the setup anyone can repeat.
- **Earlier builds ran in a personal test tenant.** That tenant has no Copilot licences and its free
  AI Search slot is taken, so it can't run the Copilot half. Its `.deploy/` state stays on the other
  laptop and doesn't come with the clone. Start clean.
- **What Microsoft 365 Copilot adds:** Foundry stays the agent and Copilot is the experience. Copilot
  reaches the Function's MCP endpoint (`/api/mcp?profile=copilot`) with Entra SSO. It hands research to
  the Foundry agent through `ask_advisor`, and it calls these itself: `show_map` (the widget),
  `import_documents` (SharePoint links, read by on-behalf-of) and `list_documents`.
- **Tests:** `npm test` passes 40 locally.

## Ground rules for this session

- **Keep this repo generic.** It's an open Microsoft demo. Name no partner product or add-on in its
  code, docs or log; anything like that connects through the gateway hook ([gateway-hook.md](gateway-hook.md)).
- **No tenant, subscription or app IDs, and no keys or tokens, in committed files or in chat.** They go in
  `demo.env` (git-ignored) and `.deploy/` (git-ignored).
- **Ask before creating Azure resources:** `up.sh` and `copilot-up.sh` create them. `check.sh` creates nothing.
- **Don't add Azure or Microsoft 365 services without discussing it first.** The landscape is deliberate.
- **Plan before code:** list what you'll reuse and give a five-bullet plan, then wait for a yes.
- **Log decisions and findings in [plan-and-log.md](plan-and-log.md)**, newest first.

## The run, in order

1. **Prerequisites with the admin** (setup guide §1–2):
   - one tenant that holds the Copilot users, the app registration and the Azure subscription;
   - a Copilot licence for you;
   - custom app upload allowed;
   - someone who can grant the Graph `Files.ReadWrite` consent.
2. **The laptop** (§3): tools, clone, `npm ci`, `az login --tenant …`, `az account set …`.
3. **Settings** (§4): `cp demo.env.example demo.env`, then fill in `TENANT_ID`, `SUBSCRIPTION`, `RG`,
   `LOCATION` and `DEVELOPER_URL`. If the subscription's free AI Search slot is taken, set
   `SEARCH_SKU=basic` (about $75 a month).
4. **`./scripts/check.sh`.** Fix every fail and read every warn. Bring the output back before going on.
5. **`./scripts/up.sh`,** once the user confirms. It takes about 10 minutes and ends with the smoke test.
6. **`./scripts/copilot-up.sh`:**
   - the first run prints the Teams Developer Portal step;
   - put the registration ID and Application ID URI into `demo.env`;
   - run it again;
   - upload `.deploy/copilot/explore-copilot.zip` in Teams.
7. **Try it in Copilot:**
   - a research question;
   - "show me a map of wells near the latest earthquake";
   - an import from a SharePoint link (permit PDFs downloaded by hand; see §7).

## Check on the first deploy (unconfirmed until then)

| What | Why it's open | How to tell | If it's wrong |
|---|---|---|---|
| **Foundry's MCP connection audience** | `infra/connection.bicep` puts it in `metadata.audience` for `ProjectManagedIdentity`; not confirmed | the smoke test's agent call: a 401 from the endpoint means the token's audience is wrong | find where the connection takes the audience; fix `connection.bicep` |
| **Foundry's caller id** | `auth.bicep` allows the Foundry UAMI's client id; the token's `appid` may differ | Function logs: a refused call shows the caller | add the real id to the allowed client applications |
| **`ask_advisor` timeout** | the advisor takes 10–60 s; Copilot's tool timeout is unknown | a long question in Copilot fails or times out | shorter advisor answers, or a lower `max_output_tokens` |
| **The map widget in Copilot** | The widget now draws with Leaflet over Azure Maps raster tiles, with no workers (verified in VS Code 1.148). Copilot's sandbox isn't checked | the map draws with tiles; if not, Copilot developer mode (`-developer on`) and the browser console | a CSP error naming `atlas.microsoft.com`: Copilot didn't take the CSP from `resources/read`; a tile error 401/403: the SAS token |
| **Admin consent** | `up.sh` grants it only when you're an admin | `import_documents` fails with a consent error | the admin runs the command `up.sh` printed |

## Not this session

- Releasing or tagging a version for downstream repos that pin an older tag.
- Anything outside this repo.
