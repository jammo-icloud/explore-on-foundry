# Explore on Foundry

Oil and gas operations advisors, built as Microsoft Foundry prompt agents, from Microsoft standard services only. Their MCP tools run on Azure Functions. It has:
- agents that read live earthquakes and a disposal-well fleet, and can change wells, with a Foundry approval on every action;
- an interactive map, served as an MCP Apps widget on Azure Maps, over two data shapes: Location and TimeSeries;
- documents a customer imports and searches, with citations, figures described, and facts checked against the regulator's data;
- **Microsoft 365 Copilot as the experience:** a declarative agent asks the Foundry research agent, shows the map in the chat, and imports permits from SharePoint as the signed-in user (see "In Microsoft 365 Copilot" below).

Foundry is the agent; Copilot, or any MCP client, is where people use it. Every caller signs in with Microsoft Entra ID: no keys.

Everything is reproducible from this repo, and nothing in Azure is created by hand.

- **Architecture:** [docs/architecture.svg](docs/architecture.svg).
- **Plan, results and learnings:** [docs/plan-and-log.md](docs/plan-and-log.md).
- **Secrets:** none are needed by default. A Mapbox token is the only one Explore can use. It goes in the install's own Key Vault, made with `KEY_VAULT=true` and filled with `node scripts/secrets.mjs set mapbox-secret-token`. The skill `store-secrets` explains it, to Claude Code and to the Copilot agent.
- **With Claude Code:** the project skill `explore-setup` walks through the steps below, checks what's missing, and runs the scripts. It lives in `.claude/skills/`.
- **A gateway in front of the tools:** any MCP gateway can be put between Foundry and its tools app without changing this code. See [docs/gateway-hook.md](docs/gateway-hook.md).

| | Microsoft standard | This repo |
|---|---|---|
| Agents | Foundry prompt agents, Responses API, Foundry approvals | Instructions and question sets (`agents/`, `evals/`) |
| Experience | Microsoft 365 Copilot declarative agent, MCP Apps in Copilot | The agent package (`copilot/`) |
| Tools | Azure Functions (HTTP trigger), the official MCP SDK | The MCP server (`src/`), the map widget (`widget/`) |
| Identity | Microsoft Entra ID: App Service authentication, Copilot SSO, managed identities, on-behalf-of to Microsoft Graph | The app registration script (`scripts/entra-app.sh`), `infra/auth.bicep` |
| Data | Azure Maps, Document Intelligence, AI Search, Azure OpenAI embeddings, Table and Blob storage | Wells (RRC locations), the regulator's permit data (`corpus/`), USGS calls |
| Governance | toolControls, Azure Policy, RBAC | The scripts that set them |
| Glue | | The map viewer (`viewer/`), for Foundry on its own |

---

## Run it

### Before you start

**Setting it up in a new tenant, with Microsoft 365 Copilot?** Follow [docs/setup-microsoft-365.md](docs/setup-microsoft-365.md): what you need, what to ask an admin for, and every step. [docs/sideloading.md](docs/sideloading.md) explains why the agent is installed per person for now. Your settings go in `demo.env` (copy `demo.env.example`), which is never committed.


You need an **Azure subscription where you are Owner**, or Contributor plus Role Based Access Control Administrator, because `up.sh` creates role assignments. Each person uses their own subscription and their own sign-in. Nothing here relies on anyone else's account.

```bash
brew install azure-cli node && brew tap azure/functions && brew install azure-functions-core-tools@4
az login                                     # your account
az account set --subscription "<name or id>" # the subscription to use
az bicep install
./scripts/check.sh                           # tools, sign-in, roles, model quota, free search slot; creates nothing
```

What `check.sh` looks for, and what to do when it fails:

- **Model quota in the region.** The agents use `gpt-5.4-mini` with DataZoneStandard at 20K tokens a minute, and embeddings use `text-embedding-3-small`. If either has no quota, set `LOCATION=` to another region, or change the model in `infra/main.bicepparam`.
- **The free AI Search service.** A subscription can have only one. If yours is already taken, delete that service or use another subscription.
- **Region capacity.** A region can still run out mid-deploy ("InsufficientResourcesAvailable"). This can't be checked in advance. Re-run with another `LOCATION`.

Settings come from the environment: `SUBSCRIPTION`, `RG` (default `rg-explore-foundry`) and `LOCATION` (default `eastus2`). The first `up.sh` saves them to `.deploy/settings.env`, and every later script uses that build.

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


Each file is then read, identified (which well, which form), checked against the regulator's data, and indexed. The agent answers with the file name and page. `node scripts/docs.mjs list | search "…" | get <doc_id>` does the same from the command line.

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

## The map: an MCP Apps widget on Azure Maps

`show_map` is a read-only tool. Any host that supports MCP Apps draws its result as an interactive map: the tool's `_meta.ui.resourceUri` names a `ui://` HTML resource, and the host runs it in a sandboxed frame.

- **What the agent decides:** what goes on the map. That's a point and radius, named wells, or a focus well, plus how many months.
- **What the model gets:** a few lines of summary and a reference, kept small on purpose. Foundry hands a tool's entire result to the model, `structuredContent` included. The full map (100+ KB) blew through the 20K tokens-a-minute cap.
- **What the widget gets:** it calls `map_data`, an app-only tool (`_meta.ui.visibility: ["app"]`, never given to the agent), and receives:
  - locations, with wells and earthquakes in the Location shape;
  - the box around them, so the map fits them automatically;
  - the time span and a starting window;
  - monthly injection in the TimeSeries shape (`src/lib/ontology.ts`);
  - a 30-minute Azure Maps SAS token.
- **The widget** (`widget/`, built into one HTML file): drag the time window to scrub, drag either edge to resize it, or press play. Earthquakes outside the window are hidden, and each well is sized by its injection inside the window.
- **How it's built:** one map core that several engines can draw ([docs/plan-maps.md](docs/plan-maps.md)).
- **How it draws:** Leaflet (bundled in) over Azure Maps raster tiles. The widget fetches each tile with the SAS token in a header and draws it on a canvas. It starts no web workers and loads nothing from a CDN, so its CSP needs only `connect-src` for `https://atlas.microsoft.com`. MCP Apps hosts give a widget no `worker-src`, and the Azure Maps web SDK, which needs `blob:` workers, stays black in them.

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

4. **Approve.** The data steward answers questions about the data in the chat (`review_data`, `approve_rule`), such as which coordinate system a collection uses.

Copilot's plugin uses the endpoint's `copilot` profile (`PROFILES` in `src/mcp/server.ts`). The actions on wells stay with the Foundry operator agent, where each one needs an approval.

```bash
./scripts/up.sh             # the build, with Entra sign-in on the endpoint
./scripts/copilot-up.sh     # prints one step in the Teams Developer Portal (Copilot's SSO registration), then builds the agent package
```

Then upload `.deploy/copilot/explore-copilot.zip` in Teams (Apps > Manage your apps > Upload a custom app), and pick Explore at https://m365.cloud.microsoft/chat.

**Needs:**
- a Microsoft 365 work tenant with Copilot licences;
- custom app upload allowed for you;
- the Azure subscription in the same Entra tenant;
- tenant-wide consent for Graph `Files.ReadWrite`, which `up.sh` grants if you're an admin.

**The map in an MCP Apps host.** Verified in VS Code 1.148 (GitHub Copilot, the local agent): the widget draws in the chat, under VS Code's CSP from `resources/read`. Microsoft 365 Copilot isn't checked yet. The widget needs no workers, so its sandbox should be enough. See the plan and log, "The map without workers".

## Tools

| Tool | What it does |
|---|---|
| `search_earthquakes`, `get_earthquake` | USGS catalog search for the Permian Basin (M1.5 and up, two years), by point and radius or by box; one event by id. From a saved copy, fetched at most once every 25 hours |
| `get_well`, `wells_near` (around an earthquake's id, or a point) | Mesquite Basin Operating's disposal wells (a fictional operator at 300 real RRC locations, `src/lib/wells.ts`) |
| `reduce_injection_rate`, `increase_injection_rate`, `shut_in_well` | Actions that change a well, recorded in Table storage (`node scripts/wells.mjs log`, with `PRIVATE_STORAGE=false`) |
| `show_map` (+ app-only `map_data`, `map_picture`, `map_mesh`) | The interactive map: wells and earthquakes with a time scrubber, or survey lines, seismic sections from reports, and surfaces and faults from a 3D model |
| `list_documents`, `search_documents`, `get_document` | Imported documents: hybrid search with file, page and box citations; facts and their checks |
| `search_subsurface`, `subsurface_wells` | Well logs and reports, each item with its place, depth, time and meaning, or why it has none |
| `remove_shared_document` | Takes a shared file out of the store for everyone, with a reason that's logged; for a data steward or the person who shared it |
| `import_documents`, `share_document`, `delete_document` | Imports PDF, LAS and GOCAD surface (.ts) files from SharePoint or OneDrive links as the signed-in user, private until shared; at most 10 a request, read by a queue worker. A report is searchable first; its figures are then looked at in the background, one by one |
| `create_report` | Writes a cited report from saved findings into the user's own OneDrive: Word, PDF, HTML, and a zip of Markdown with SVG figures |
| `save_findings`, `list_findings`, `delete_findings` | The user's own findings with their sources, kept by topic between chats |
| `review_data`, `approve_rule`, `undo_rule`, `load_status`, `load_store` | The data steward's work |
| `ask_advisor` | Hands a research question to the Foundry `explore-advisor` agent and returns its cited answer |
| `publish_well_record` | Writes a curated record of a well's verified facts (an action) |

**USGS is never queried per question.** `src/lib/quake-cache.ts` keeps one copy of the region's catalog in your storage, shared by every instance and refreshed at most once every 25 hours.

Every data source is public: USGS, the Texas RRC's open data (data.texas.gov) and documents, used non-commercially with acknowledgment.

## Develop locally

```bash
npm install
npm test           # unit tests, no network; starts its own storage emulator, and ends with what was skipped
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
- `widget/`: the map app.
- `viewer/`: the local MCP Apps host.
- `infra/`: Bicep.
- `scripts/`: up, check, smoke, down, the clients, and `gateway-hook.mjs`.
- `test/`: unit tests on recorded fixtures.

**Never committed:**
- `.deploy/` holds outputs, settings, the app registration's id, Copilot's registration values and package, and a gateway's hook folder with its tokens.
- `local/` holds your downloaded PDFs and working files.

## License

MIT ([LICENSE](LICENSE)). The data sources keep their own terms: USGS (public domain; ground heights: data available from U.S. Geological Survey, National Geospatial Program), and the Texas RRC's open data and documents, used non-commercially with acknowledgment.
