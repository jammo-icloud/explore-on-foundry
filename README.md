# Explore on Foundry

Ask a question about the subsurface in Microsoft 365 Copilot. Get an answer with its sources, see the evidence on a map, and leave with a report.

**What this is and why.** Explore tests one idea: specialist oil and gas work can happen inside a Copilot conversation instead of in another web app. Copilot is the experience, Microsoft Foundry does the research, and the data and tools stay in the company's own Azure. It is for geoscientists and engineers, and it's a prototype: no users yet, and not for production.

- **Reviewing the design?** Start with [docs/strategy.md](docs/strategy.md): what we want, why it's built this way, where it's weak, and what we'd like you to attack.
- **Trying it?** Go to [Test it in Microsoft 365 Copilot](#test-it-in-microsoft-365-copilot).
- **Showing it?** Follow the [demo script](docs/demo-script.md).
- **Building it?** Go to [Run it](#run-it).

It has:
- a **Copilot agent** that passes research to a Foundry agent, shows the map in the chat, and imports files from SharePoint as the signed-in user;
- a **first run that shows what it can do:** Get started says what the install holds and suggests only questions it can answer. An empty install can add a public starter set;
- an **interactive map** of wells, earthquakes, survey lines and seismic sections, and of surfaces and faults underground. Ask for the look you want, and save it as a style;
- **documents a person brings** (PDF, LAS well logs, GOCAD surfaces), searched with citations and private until shared;
- **reports** in Word, PDF, HTML, and Markdown with SVG figures;
- **Foundry agents for a disposal-well fleet** in Texas, the first example. One of them can change wells, with a Foundry approval on every action.

Every caller signs in with Microsoft Entra ID: no keys. The Azure build is made by scripts in this repo. The Copilot sign-in registration and the app upload are done by hand.

- **Plan, results and learnings:** [docs/plan-and-log.md](docs/plan-and-log.md). The current work is [docs/plan-capel-faust.md](docs/plan-capel-faust.md).
- **Secrets:** none are needed by default. A Mapbox token is the only one Explore can use. It goes in the install's own Key Vault, made with `KEY_VAULT=true` and filled with `node scripts/secrets.mjs set mapbox-secret-token`. Mapbox maps can't be chosen yet. The skill `store-secrets` explains it, to Claude Code and to the Copilot agent.
- **With Claude Code:** the project skill `explore-setup` walks through the steps below, checks what's missing, and runs the scripts. It lives in `.claude/skills/`.
- **A gateway in front of the tools:** any MCP gateway can be put between Foundry and its tools app without changing this code. See [docs/gateway-hook.md](docs/gateway-hook.md).

| | Microsoft standard | This repo |
|---|---|---|
| Agents | Foundry prompt agents, Responses API, Foundry approvals | Instructions and question sets (`agents/`, `evals/`) |
| Experience | Microsoft 365 Copilot declarative agent, MCP Apps in Copilot | The agent package (`copilot/`) |
| Tools | Azure Functions (HTTP trigger), the official MCP SDK | The MCP server (`src/`), the map widget (`widget/`) |
| Identity | Microsoft Entra ID: App Service authentication, Copilot SSO, managed identities, on-behalf-of to Microsoft Graph | The app registration script (`scripts/entra-app.sh`), `infra/auth.bicep` |
| Data | Azure Maps, Document Intelligence, AI Search, Azure OpenAI embeddings, Table and Blob storage | The ingestion core (`src/core/`) and company profiles (`profiles/`), wells (RRC locations), the regulator's permit data (`corpus/`), USGS calls |
| Governance | toolControls, Azure Policy, RBAC | The scripts that set them |
| Glue | | The map viewer (`viewer/`), for Foundry on its own |

---

## Test it in Microsoft 365 Copilot

There are two ways in. Pick one first, because they need different things.

| | **A. Join an existing install** | **B. Stand up your own** |
|---|---|---|
| For | Someone whose colleague already runs Explore | Someone with their own Azure subscription and tenant |
| Tenant | The same Microsoft 365 tenant as the install | Yours. Use a demo or test tenant |
| You need | The zip from whoever runs the install, a Copilot licence, and custom app upload allowed for you | The same licence and upload right, plus rights to create Azure resources, register an app and get admin consent |
| Cost | None to you | About $23 a month for the private network while it exists, plus use |
| Full steps | [docs/sideloading.md](docs/sideloading.md#joining-an-existing-install) | [docs/setup-microsoft-365.md](docs/setup-microsoft-365.md) |

**A zip can't be shared between tenants.** It holds one install's address, app ID and sign-in registration, and the sign-in accepts accounts from that tenant only.

### A. Join an existing install

1. Get `explore-sideload.zip` from whoever runs the install. Ask them which files are shared in it.
2. In Teams: Apps > Manage your apps > Upload an app > **Upload a custom app**. Choose the zip. Don't submit it to your organization's catalog: tools don't load from there.
3. Open https://m365.cloud.microsoft/chat and pick **Explore sideload**.
4. Choose **Get started**, and **Allow** when Copilot asks to connect to "Explore tools".

No access group or app assignment is needed by default. Anyone who can sign in to the tenant can use the tools and see the shared files.

### B. Stand up your own

1. Fill in `demo.env` (copy `demo.env.example`), then run `./scripts/check.sh` and fix what fails.
2. `./scripts/up.sh` builds Azure, in about 10 minutes.
3. `./scripts/copilot-up.sh` stops and prints one step for the Teams Developer Portal. Do it, save the two values it gives in `demo.env`, and run the script again.
4. Upload `.deploy/copilot/explore-sideload.zip` in Teams, and carry on from step 2 above.

The script also builds `explore-copilot.zip`, for an organization's catalog. Don't use that one yet: tools don't load from there.

**Not verified:** nobody but us has built an install from these steps.

### What data is in it

| Data | In a new install? |
|---|---|
| 300 Texas disposal wells. Real locations, a fictional operator, invented rates | Yes |
| USGS earthquakes for the Permian Basin, two years, copied about once a day | Yes |
| Permits, well logs, reports | No. Someone imports or loads them |
| Public starter set: two Geoscience Australia reports on the Capel and Faust basins | When a data steward approves it in Get started, on an install with `COMPANY_PROFILE=capel-faust`. Not yet tried in Azure |
| Otway Basin, Australia: 28 well logs and 2 PDFs | Only in our own live install |
| Capel and Faust basins: reports, sections, surfaces and faults | No, and not in our live install either. Only run on a laptop |

### What to try

Use public or invented files. This is a prototype, so don't import anything confidential.

| Try | A good result |
|---|---|
| "Get started" | What this install holds, and questions it can answer. Each one you pick gets a real answer |
| "How many M2+ earthquakes were within 15 km of SWD-087 over the last 24 months, and what was the largest?" | A count with its radius, period and smallest magnitude, and the largest event |
| "Show SWD-087 on a map with M2+ earthquakes within 15 km over the last 24 months." | A map in the chat with a time scrubber. Its count and largest event agree with the answer above |
| "Make the earthquakes blue, color them by magnitude from #440000 to #AA0040, and save it as my style." | The map redrawn that way, with a legend that matches. The next map can use it by name |
| "Which disposal wells are closest to the largest earthquake in the last 30 days near 31.9, -103.5?" | Wells near the event it names, not near the point you gave |
| "Import this, just for me: `<SharePoint or OneDrive link>`" (PDF, LAS or `.ts`, 50 MB at most) | A Confirm, then a note that it's being read. Ask again in a minute or two |
| A question only that file can answer | The answer cites the file and page, or the curve, and says the file is private to you |
| "Show the wells from our subsurface files on a map." | Wells with an established location, and how many were left off and why |
| "Write me a report on what we found about SWD-087." | A Confirm, then links to a new folder in your OneDrive. Statements with no source are marked |
| Something it can't know, such as what caused an earthquake | It says what the sources do and don't say, and doesn't invent an answer |

### Not working, or not tested

- **Only one person has used Explore inside Copilot.** You may be the second.
- **Answers can miss things.** On 29 test questions about two Australian basins, the agent gave 67% of what we expected ([how we measured](docs/strategy.md#what-a-good-answer-is)). It is weakest at derived values and at bringing several sources together.
- **Saving a map style** hasn't been tried in Copilot. Changing colors works.
- **Read permit figures yourself.** A number read from a picture can be marked as confirmed when it isn't.
- **Each research question stands alone.** The Foundry agent doesn't remember the last one, so give the well, place and dates again.
- **Large section pictures and surfaces** haven't been tried in Copilot, nor has a phone.

### If something goes wrong

- **No "Upload a custom app":** a Teams admin has to allow it for you.
- **Explore opens but has no tools:** it was probably installed from the catalog, or from `explore-copilot.zip`.
- **The first answer is slow:** 10 to 60 seconds is normal. If it fails, ask once more.
- **An import can't open the file:** check that you can open the link, then ask whether an admin has given the consent.

More causes and fixes are in [docs/sideloading.md](docs/sideloading.md#when-it-fails), and for your own build in [docs/setup-microsoft-365.md](docs/setup-microsoft-365.md#when-something-fails).

**Report a problem** as an [issue](https://github.com/jammo-icloud/explore-on-foundry/issues): what you asked, what you got, what you expected, and the time in UTC. The repo is public, so leave out tenant and app IDs, names, company data and private file contents, and check your screenshots.

---

## Run it

### Before you start

**Setting it up in a new tenant, with Microsoft 365 Copilot?** Follow [docs/setup-microsoft-365.md](docs/setup-microsoft-365.md): what you need, what to ask an admin for, and every step. [docs/sideloading.md](docs/sideloading.md) explains why the agent is installed per person for now. Your settings go in `demo.env` (copy `demo.env.example`), which is never committed.

You need an **Azure subscription where you are Owner**, or Contributor plus Role Based Access Control Administrator, because `up.sh` creates role assignments. Each person uses their own subscription and their own sign-in. Nothing here relies on anyone else's account.

```bash
brew install azure-cli node                  # Core Tools too, only to run the server locally (Develop locally, below)
az login                                     # your account
az account set --subscription "<name or id>" # the subscription to use
az bicep install
./scripts/check.sh                           # tools, sign-in, roles, model quota, free search slot; creates nothing
```

What `check.sh` looks for, and what to do when it fails:

- **Model quota in the region.** The agents use `gpt-5.4-mini` with DataZoneStandard at 20K tokens a minute, and embeddings use `text-embedding-3-small`. If either has no quota, set `LOCATION=` to another region, or change the model in `infra/main.bicepparam`.
- **The free AI Search service.** A subscription can have only one. If yours is already taken, delete that service or use another subscription.
- **Region capacity.** A region can still run out mid-deploy ("InsufficientResourcesAvailable"). This can't be checked in advance. Re-run with another `LOCATION`.

Settings come from the environment, then `demo.env`: `SUBSCRIPTION`, `RG` (default `rg-explore-foundry`) and `LOCATION` (default `eastus2`). The first `up.sh` saves them to `.deploy/settings.env`, and every later script uses that build. `INSTALL=demo` in front of a command works on a second install, with its own settings and state ([an empty install for a demo](docs/setup-microsoft-365.md#an-empty-install-for-a-demo)).

### Bring it up, check it, take it down

```bash
./scripts/up.sh               # provision, build, test, publish, smoke test (about 10 minutes)
./scripts/smoke.sh            # re-run the checks at any time
./scripts/down.sh --confirm   # delete everything in the group, including soft-deleted leftovers
```

**What `up.sh` creates** (one resource group, tagged `demo=explore-on-foundry`):

| Resource | Why | Cost control |
|---|---|---|
| Two Function apps, Flex Consumption, Node 24 | The same MCP server twice: `explore-mcp-*` for Copilot (with `ask_advisor` and the import worker), `explore-tools-*` for Foundry's agents. Apart, so a question can't take the request slots its own tools need | Scale to zero; at most 10 instances of 512 MB each (`maxInstances` in `infra/main.bicep`) |
| Storage account | Function package and state; tables `wellactions`, `documents`, `wellrecords`, and the ingestion core's `core…`; blob containers `documents`, `core`, `store`; the `ingest` queue | No shared keys; the app uses its managed identity |
| Virtual network, three private endpoints, three private DNS zones | The Function reaches storage privately; storage has no public access | About $23 a month. `PRIVATE_STORAGE=false` in `demo.env` leaves them out |
| Log Analytics + Application Insights | Function and agent traces, linked by operation id | Ingestion capped at 0.1 GB a day |
| Foundry account (AI Services) + project `explore` | Where the agents live | No platform fee for prompt agents. Entra only, with no account keys |
| Model deployments `gpt-5.4-mini` and `text-embedding-3-small` | The agents' model; document embeddings | 20K and 50K tokens a minute |
| Entra app registration `explore-mcp (<group>)` | Secures the MCP endpoint: scope `user_impersonation`, the Azure CLI and Copilot pre-authorized, Graph `Files.ReadWrite` (delegated) for SharePoint import | No secret: the Function proves itself with a managed identity (`scripts/entra-app.sh`) |
| Key Vault `kv-explore-*`, only with `KEY_VAULT=true` | Holds secrets you supply (`infra/secrets.json`). Only the Copilot app can read them | About $8 a month for its private endpoint, when storage is private |
| User-assigned identity `id-explore-obo-*` | The Function's credential for reading SharePoint as the user | Free |
| Project connection `explore-mcp` | Lets the agents call the tools app, signed in as the Foundry project's own identity (Microsoft Entra, project managed identity) | Created after publish (`infra/connection.bicep`) |
| Agents `seismic-advisor`, `operator-advisor` and `explore-advisor` | Earthquakes only; wells, map and documents, with a Foundry approval on every action; read-only research for `ask_advisor` (`scripts/agent.mjs`) | Pay per token only |
| Azure Maps account (Gen2), plus a signing identity | Map tiles for the widget, through short-lived SAS tokens | 5,000 free base-map transactions a month |
| Document Intelligence (S0) | Reads imported PDFs (prebuilt-layout) | About $0.01 a page, only when importing |
| AI Search, Free tier (East US) | Hybrid search over document passages | Free |
| Budget, $50 a month | Alerts at 50% and 80% actual, and 100% forecast | Emails the subscription Owner role |

You get the Foundry User role on the account, so you can also build agents in the portal at https://ai.azure.com (see [docs/phase1-portal.md](docs/phase1-portal.md)).

**What the smoke test proves:**
- Each MCP endpoint offers only its own tools.
- Each refuses a caller with no token, or with a token for another audience, and says how to sign in.
- Each answers a signed-in caller, every tool says whether it is read-only, and the widget's CSP comes back on read.
- The model deployment is up.
- `ask_advisor` answers through Foundry and the tools app.
- `seismic-advisor` answers by calling `search_earthquakes`.
- It refuses the two well actions in the question set without calling a tool.

### Show it

```bash
node scripts/demo.mjs                                    # the presenter's script: a read, a cited document answer, a reasonable and an unreasonable action
node viewer/server.mjs                                   # http://127.0.0.1:8797 : ask the agent, see its map
node scripts/agent.mjs ask "Any M3+ quakes near Pecos this month?"   # one question; prints each MCP call
```

**Documents.** The customer brings their own files, which is part of the story:

1. Download RRC documents for the demo wells by hand. [corpus/DOWNLOAD.md](corpus/DOWNLOAD.md) lists the wells and the links. The RRC site doesn't allow automated downloads.
2. Put them in a SharePoint or OneDrive library.
3. In Copilot, give the agent their links and ask it to import them.

Imported files are private to whoever imported them until they share them. A shared file can be taken back out by the person who shared it or by a data steward. After a steward removes one, later loads skip it, and only a steward can share it again.

**A whole collection.** The data steward (whoever ran `up.sh`, unless `dataStewards` in `infra/main.bicep` says otherwise) loads it from the company's store. Everyone in the company can then see it:

```bash
node scripts/store.mjs put <folder> "<collection>"      # .las, .pdf and .ts (GOCAD surface) files
node scripts/store.mjs status "<collection>"            # what loading would involve
node scripts/store.mjs start "<collection>"
```

Each file is then read, identified and indexed. Permits are also checked against the regulator's data. The agent answers with the file name and page.

**The company profile** says how to read a company's files. It also tells the research agent what those files cover, and holds the questions Get started suggests. Choose one with `COMPANY_PROFILE` in `demo.env`: `otway` (the default), `capel-faust` or `midland`. A file the profile doesn't describe can still be searched, but no facts are taken from it.

**From the command line:** `node scripts/docs.mjs list | search "…" | get <doc_id>` looks things up too.

**Agent lifecycle in code:**
- `node scripts/agent.mjs chat "q1" "q2"`: one conversation, then what Foundry stored.
- `agent.mjs versions` lists every version of an agent.
- `--version N` pins a version.
- `node scripts/eval.mjs --set evals/operator.json` runs a question set with deterministic checks. This set resets the wells first, so it needs `PRIVATE_STORAGE=false`.
- `node scripts/foundry-eval.mjs` runs Foundry's LLM-judge evaluators.

Editing an agent's instructions and running `node scripts/agent.mjs deploy` adds a new version.

### Notes

- **Names change on each build.** Resource names end in a suffix taken from the resource group id and a build id, which is stored as the group's `buildId` tag.
  - Re-running `up.sh` keeps the names.
  - After `down.sh`, the next `up.sh` gets new names.

  This is because Foundry answered `404 Project not found` for 40+ minutes on a rebuild that reused a purged account name ([known issue](https://github.com/orgs/microsoft-foundry/discussions/326)).
- **`down.sh` does more than delete the group.** It purges soft-deleted Foundry accounts and Key Vaults, force-deletes Log Analytics, and removes the budget. It is safe to re-run.
- **The model is small on purpose.** `gpt-5.4-nano` would be cheaper where you have quota for it: edit `infra/main.bicepparam`.

---

## Put a gateway in front of the tools

The demo reads one folder, `.deploy/mcp-gateway/`, that a gateway's own scripts fill in: the gateway's MCP address, the Foundry connection that holds Foundry's token, a token per caller, and an `on` marker. While it is on:
- `up.sh` limits the project's MCP tools to the gateway (toolControls) and retires the direct connection;
- the scripts and the viewer call the tools through the gateway;
- `demo.mjs` and `eval.mjs` run the gateway's operator agent, if it names one, and say who decided each call;
- `smoke.sh` runs the gateway's own checks instead of the direct ones.

Nothing in this repo depends on a particular gateway. The contract is [docs/gateway-hook.md](docs/gateway-hook.md).

---

## The map: an MCP Apps widget

`show_map` is a read-only tool. Any host that supports MCP Apps draws its result as an interactive map: the tool's `_meta.ui.resourceUri` names a `ui://` HTML resource, and the host runs it in a sandboxed frame.

- **What the agent decides:** what goes on the map. That's a point and radius, named wells, or a focus well, plus how many months. Or it's what the subsurface files place: wells, survey lines, sections and surfaces.
- **What the model gets:** a few lines of summary and a reference, kept small on purpose. Foundry hands a tool's entire result to the model, `structuredContent` included. The full map (100+ KB) blew through the 20K tokens-a-minute cap.
- **What the widget gets:** it calls `map_data`, an app-only tool (`_meta.ui.visibility: ["app"]`, never given to the agent), and receives:
  - locations, with wells and earthquakes in the Location shape;
  - the box around them, so the map fits them automatically;
  - the time span and a starting window;
  - monthly injection in the TimeSeries shape (`src/lib/ontology.ts`);
  - a 30-minute Azure Maps SAS token.
- **The widget** (`widget/`, built into one HTML file): drag the time window to scrub, drag either edge to resize it, or press play. Earthquakes outside the window are hidden, and each well is sized by its injection inside the window.
- **How it's built:** one map core that several engines can draw ([docs/plan-maps.md](docs/plan-maps.md)).
- **How it draws:** Leaflet by default, or Cesium for a 3D view underground (`MAP_ENGINE=cesium` in `demo.env`). If Cesium can't start, Leaflet takes over. Mapbox is built but can't be chosen yet.
- **What it loads:** the engine is bundled in, and nothing comes from a CDN. The background is Azure Maps raster tiles, fetched with the SAS token in a header, so the page's CSP needs only `connect-src` for `https://atlas.microsoft.com`. Leaflet starts no web workers, which VS Code refuses. Copilot allows them, and Cesium needs them.

Foundry's playground doesn't render MCP Apps, so `viewer/` is a small host.
- It sends your question to the agent.
- When the agent calls `show_map`, it runs the widget on a second origin under the CSP the resource declares, as strictly as VS Code does: no `blob:` and no workers.
- It makes the widget's `map_data` call itself: directly, or through a gateway while one is on, as principal `viewer-mcp`.
- The Functions host returns the widget's CSP on `resources/list` but not on `resources/read`, so the viewer falls back to the listing.

## In Microsoft 365 Copilot

The same tools, with Copilot as the experience and Foundry as the agent:
1. **Research.** Copilot hands the question to `ask_advisor`, which runs the Foundry `explore-advisor` agent. That agent reads the wells, earthquakes and documents with its own tools and answers with citations.
2. **Map.** Copilot calls `show_map` itself, and the interactive map opens in the chat.
3. **Import.** The user gives a SharePoint link to a permit, a well log (LAS) or a well report. `import_documents` fetches it through Microsoft Graph, on the user's behalf. It stays private to them until they share it.
4. **Ask.** If your file leaves out its datum, what its depths are measured from, or what a curve means, Explore asks you and uses your answer at once, for your copy only (`file_questions`, `answer_question`).
5. **Approve.** The data steward answers questions about the data in the chat (`review_data`, `approve_rule`), such as which coordinate system a collection uses.
5. **Report.** `create_report` writes a cited report into the user's own OneDrive.

Copilot's plugin uses the endpoint's `copilot` profile (`PROFILES` in `src/mcp/server.ts`). The actions on wells stay with the Foundry operator agent, where each one needs an approval.

The package carries four skills that Copilot reads when they're needed: `get-started`, `map-style`, `permit-review` and `store-secrets` (`copilot/appPackage/skills/`).

With Claude Code, the skill `explore-test` walks a tester through it. To install it yourself, see [Test it in Microsoft 365 Copilot](#test-it-in-microsoft-365-copilot).

**Where the map has been seen:** in Microsoft 365 Copilot, with Leaflet (2026-12-29) and Cesium (2026-12-31), and in VS Code 1.148 with Leaflet. Microsoft doesn't document what Copilot's page allows, so that can change.

## Tools

| Tool | What it does |
|---|---|
| `search_earthquakes`, `get_earthquake` | USGS catalog search for the Permian Basin (M1.5 and up, two years), by point and radius or by box; one event by id. From a saved copy, fetched at most once every 25 hours |
| `get_well`, `wells_near` (around an earthquake's id, or a point) | Mesquite Basin Operating's disposal wells (a fictional operator at 300 real RRC locations, `src/lib/wells.ts`) |
| `reduce_injection_rate`, `increase_injection_rate`, `shut_in_well` | Actions that change a well, recorded in Table storage (`node scripts/wells.mjs log`, with `PRIVATE_STORAGE=false`) |
| `show_map` (+ app-only `map_data`, `map_picture`, `map_mesh`) | The interactive map: wells and earthquakes with a time scrubber, or survey lines, seismic sections from reports, and surfaces and faults from a 3D model. Its look can be changed in plain words: colors, gradients, sizes, icons, layers, background, legend ([map styles](docs/plan-maps.md#map-styles)) |
| `save_map_style`, `list_map_styles`, `delete_map_style` | The user's own map styles, kept by name; each can be given to someone else as a JSON file |
| `list_documents`, `search_documents`, `get_document` | Imported documents: hybrid search with file, page and box citations; facts and their checks |
| `search_subsurface`, `subsurface_wells` | Well logs and reports, each item with its place, depth, time and meaning, or why it has none. Searches up to four wordings at once |
| `read_pages`, `calculate` | For the research agent: read whole pages of a report, and do arithmetic exactly |
| `remove_shared_document` | Takes a shared file out of the store for everyone, with a reason that's logged; for a data steward or the person who shared it |
| `import_documents`, `share_document`, `delete_document` | Imports PDF, LAS and GOCAD surface (.ts) files from SharePoint or OneDrive links as the signed-in user, private until shared; at most 10 a request, read by a queue worker. A report is searchable first; its figures are then looked at in the background, one by one |
| `create_report` | Writes a cited report from saved findings into the user's own OneDrive: Word, PDF, HTML, and a zip of Markdown with SVG figures |
| `save_findings`, `list_findings`, `delete_findings` | The user's own findings with their sources, kept by topic between chats |
| `file_questions`, `answer_question` | What your own file leaves out, and your answers |
| `review_data`, `approve_rule`, `undo_rule`, `load_status`, `load_store` | The data steward's work |
| `get_started` | For someone new: what this install holds, questions it can answer now, and public starter sets |
| `add_starter_set` | A data steward adds a public set from a fixed, checked list ([profiles/starter-sets.json](profiles/starter-sets.json)) |
| `ask_advisor` | Hands a research question to the Foundry `explore-advisor` agent and returns its cited answer |
| `publish_well_record` | Writes a curated record of a well's verified facts (an action) |

**USGS is never queried per question.** `src/lib/quake-cache.ts` keeps one copy of the region's catalog in your storage, shared by every instance and refreshed at most once every 25 hours.

Every data source we use is public: USGS; the Texas RRC's open data (data.texas.gov) and documents, used non-commercially with acknowledgment; and Geoscience Australia (CC BY 4.0), whose files aren't in this repo.

## Develop locally

```bash
npm install
npm test           # unit tests; starts its own storage emulator, and ends with what was skipped (two tests need real data)
npm run azurite    # terminal 1: storage emulator
npm start          # terminal 2: MCP endpoint at http://localhost:7071/api/mcp
```

Core Tools is only for running the server on your own machine; `up.sh` deploys with the Azure CLI. Homebrew installs it as `azure-functions-core-tools@4`. The transport is streamable HTTP (protocol `2025-06-18`). Locally there is no sign-in. Deployed, App Service authentication requires an Entra token for `api://<app id>` from an allowed client, and the endpoint refuses everything if that authentication is off.

**Layout:**
- `src/lib/`: the logic, without Functions dependencies (USGS, wells, the map view, the ontology shapes, documents, the Azure AI clients).
- `src/core/`, `src/components/`, `profiles/`: the ingestion core, one component per kind of file, and company profiles ([the plan](docs/plan-ingestion.md)).
- `src/mcp/`: the MCP server (official MCP SDK): the tools, their read-only labels, the widget resource, the profiles.
- `src/functions/`: the HTTP trigger that serves it, and the ingest queue worker.
- `copilot/`: the Microsoft 365 Copilot declarative agent and its MCP plugin (placeholders filled by `scripts/copilot-up.sh`).
- `src/map/`, `widget/`: what the map shows, and the page and engines that draw it ([the design](docs/plan-maps.md)).
- `src/report/`: reports, in four formats.
- `viewer/`: the local MCP Apps host.
- `infra/`: Bicep.
- `scripts/`: up, check, smoke, down, the clients, and `gateway-hook.mjs`.
- `test/`: unit tests on recorded fixtures.

**Never committed:**
- `.deploy/` holds outputs, settings, the app registration's id, Copilot's registration values and package, and a gateway's hook folder with its tokens.
- `local/` holds your downloaded PDFs and working files.

## License

MIT ([LICENSE](LICENSE)). The data sources keep their own terms: USGS (public domain; ground heights: data available from U.S. Geological Survey, National Geospatial Program), and the Texas RRC's open data and documents, used non-commercially with acknowledgment.
