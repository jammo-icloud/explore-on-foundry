# Setting up the demo in your own tenant, with Microsoft 365 Copilot

For anyone standing up Explore on Foundry from scratch, from an empty laptop to the agent answering in Copilot. It takes about 30 minutes, plus however long an admin takes to grant what's in step 2.

Everything runs as you, in your own Azure subscription and Microsoft 365 tenant. Nothing in this repo names a tenant, subscription or app: your values go in `demo.env`, which is never committed.

## What it builds

- **Azure (`./scripts/up.sh`):**
  - two Function apps with the MCP tools, one for Copilot and one for Foundry's agents;
  - Foundry, with the agents and models;
  - Azure Maps, Document Intelligence, AI Search and storage;
  - two managed identities;
  - Entra sign-in on the endpoint.
- **Entra:** one app registration, `explore-mcp (<resource group>)`, with no secret.
- **Microsoft 365 (`./scripts/copilot-up.sh`):** the Explore declarative agent, uploaded to your Teams.

## 1. One tenant for everything

Your Copilot users, the app registration and the Azure subscription must be in the **same Entra tenant**. The design has no keys: Foundry signs in with a managed identity, and the Function reads SharePoint as the user through a managed identity, and both only work within one tenant.

- **Use a demo or test tenant,** not a production one. The demo registers an app, grants a Graph consent and uploads a custom app.
- **The Azure subscription must be in that tenant.** If yours lives in another tenant, create one in the demo tenant, or ask for one to be moved there.
- **AI Search's Free tier allows one service per subscription.** A subscription that already has one (another build, for example) needs another subscription. Alternatively, set `SEARCH_SKU=basic` in `demo.env`, which costs about $75 a month while it exists.

## 2. What you need, and what to ask an admin for

| You need | Why | Who can grant it |
|---|---|---|
| Owner on the subscription, or Contributor plus Role Based Access Control Administrator | `up.sh` creates resources and role assignments | A subscription Owner |
| A Microsoft 365 Copilot licence on your account | The agent runs in Copilot. Microsoft's docs say Copilot Chat may do without one; not tested here | A Microsoft 365 admin |
| Custom app upload allowed for you | To upload the agent's package in Teams | A Teams admin (an app setup policy with "Upload custom apps" on) |
| The right to create app registrations | `up.sh` registers the app that secures the endpoint | Usually every user; otherwise an Entra admin grants Application Developer |
| Tenant-wide consent for Microsoft Graph `Files.ReadWrite` (delegated) on that app | The SharePoint import reads a file as the user; the exchange can't ask for consent itself | Cloud Application Administrator or Global Administrator: one command, below |
| Model quota for `gpt-5.4-mini` (DataZoneStandard, 20K TPM) and `text-embedding-3-small` (50K TPM) in your region | The agents and embeddings | Check with `check.sh`; pick another region or request quota |

`./scripts/check.sh` checks all of these except custom app upload, and says who fixes each gap.

**A message you can send an admin:**

> I'm setting up a demo of Microsoft Foundry agents in Microsoft 365 Copilot in the tenant `<tenant>`. Could you please:
> 1. assign me a Microsoft 365 Copilot licence;
> 2. allow me to upload custom apps in Teams;
> 3. after I've run the setup, grant tenant-wide consent for the app registration `explore-mcp (<resource group>)`. It needs one delegated Microsoft Graph permission, `Files.ReadWrite`, so it can open a SharePoint file the user points at, as that user. It has no secret. The command is `az ad app permission admin-consent --id <app id>`.

## 3. The laptop

- **macOS or Linux,** or Windows with **WSL** (Ubuntu). The scripts are bash.
- **Tools:**
  ```bash
  brew install azure-cli node && brew tap azure/functions && brew install azure-functions-core-tools@4
  az bicep install
  ```
  On WSL, install the same with apt and npm. You also need `python3` and `zip`; both come with macOS and Ubuntu.
- **The repo.** Clone it with an account that can read it:
  ```bash
  git clone <repo url> explore-on-foundry && cd explore-on-foundry && npm ci
  ```
- **Sign in to the right tenant and subscription:**
  ```bash
  az login --tenant <tenant id or domain>
  az account set --subscription <subscription name or id>
  ```

## 4. Settings

```bash
cp demo.env.example demo.env
```

Fill in at least these:
- **`TENANT_ID`:** every script refuses to run when you're signed in to a different tenant.
- **`SUBSCRIPTION`, `RG`, `LOCATION`.**
- **`COMPANY_PROFILE`:** whose files these are. Use `capel-faust` to start with a public set of two reports, which Explore offers on its first run.
- **`DEVELOPER_URL`:** an https page about the app; the package needs one.

The comments in `demo.env.example` explain every setting. For a second install beside this one, see [An empty install for a demo](#an-empty-install-for-a-demo).

## 5. Check, then build Azure

```bash
./scripts/check.sh     # creates nothing; fix every "fail"; read every "warn"
./scripts/up.sh        # about 10 minutes; ends with the smoke test
```

What `up.sh` does, in order:
1. It registers the app and records its id in `.deploy/entra.env`.
2. It deploys `infra/main.bicep`, then trusts the Function's identity on the app (a federated credential).
3. It grants the Graph consent, if you're an admin; otherwise it prints the command for one.
4. It publishes the code and turns on Entra sign-in (`infra/auth.bicep`).
5. It connects Foundry by managed identity and deploys the agents.
6. It runs the smoke test: no token is refused, a signed-in call works, every tool is labelled, and the agents answer.

If you're not an admin, send the consent command now (step 2).

## 6. The Copilot agent

```bash
./scripts/copilot-up.sh
```

The first run stops and prints one step for the **Teams Developer Portal** (https://dev.teams.microsoft.com/tools, Microsoft Entra SSO client ID registration):

| Field | Value |
|---|---|
| Base URL | the MCP endpoint, as printed |
| Client ID | the app registration's, as printed |
| Restrict usage | any Teams app. The two packages have different app IDs |

Save it. Copy the **registration ID** and the **Application ID URI** it gives into `demo.env`, as `COPILOT_SSO_REFERENCE_ID` and `COPILOT_APP_ID_URI`. Then run `./scripts/copilot-up.sh` again. It:
- adds the URI to the app registration;
- lets the endpoint accept it;
- builds `.deploy/copilot/explore-sideload.zip`.

**Don't publish it through the Microsoft 365 admin center for now:** a [Microsoft bug](https://github.com/OfficeDev/microsoft-365-agents-toolkit/issues/16643) stops the tools loading in agents published that way. A personal install works; [sideloading.md](sideloading.md) explains what that means and what it's good for. If Teams doesn't offer "Upload a custom app", the [Agents Toolkit CLI](https://learn.microsoft.com/en-us/microsoftteams/platform/toolkit/microsoft-365-agents-toolkit-cli) can do it: `atk auth login m365`, then `atk install --file-path .deploy/copilot/explore-sideload.zip --scope Personal`. That is how we installed the copy we tested.

**Upload it:** in Teams, go to Apps > Manage your apps > Upload an app > Upload a custom app. Then open https://m365.cloud.microsoft/chat and pick **Explore sideload**.

**For each new package, remove the old agent first, then upload the new zip.** Uploading over it left the old version running for us. Deploying to Azure doesn't update the one you installed either. Uploading the zip under **Apps in the Developer Portal doesn't either:** it makes a separate copy with another app ID.

## 7. The demo's documents

1. Download a few RRC permit PDFs by hand ([corpus/DOWNLOAD.md](../corpus/DOWNLOAD.md) lists the wells). The RRC site doesn't allow automated downloads.
2. Put them in a SharePoint library your demo users can open, and note it as `SHAREPOINT_URL` in `demo.env`.
3. In Copilot: "Import this permit and check it against the regulator: <link>". A minute later: "What are SWD-034's permitted injection interval and maximum pressure, and are they verified?"

## An empty install for a demo

Get started is at its best on an install with no documents: someone sees it's empty, approves a public set, and asks about it. Build a second install for that, beside the first:

1. Copy `demo.env.example` to `demo.demo.env`. Give it its own `RG`, `COMPANY_PROFILE=capel-faust`, `SEARCH_SKU=basic` (the free search is taken by the first) and `AGENT_NAME="Explore demo"`.
2. Put `INSTALL=demo` in front of every command: `INSTALL=demo ./scripts/up.sh`, `INSTALL=demo ./scripts/copilot-up.sh`, and so on. Its state is in `.deploy-demo/`. Two installs can't share a resource group.
3. Do the Developer Portal step again for it, with its own two values in `demo.demo.env`. Then upload `.deploy-demo/copilot/explore-sideload.zip`.

It costs about $3 a day while it exists. Once the set is approved, its text can be searched after about 10 minutes, so for a live demo start it early or keep a loaded install ready. Take it down with `INSTALL=demo ./scripts/down.sh --confirm`.

## 8. Take it down

```bash
./scripts/down.sh --confirm
```

It deletes the resource group and its soft-deleted leftovers. The app registration, the Developer Portal registration and the uploaded app stay. Remove them by hand:
- `az ad app delete --id <app id>`;
- the Developer Portal's Tools page;
- Teams' Manage your apps.

**To bring it back,** keep those three and run `./scripts/up.sh`, then `./scripts/copilot-up.sh`. The build gets a new address, so `copilot-up.sh` stops once and says what to change in the Developer Portal. Then remove the old Explore from Teams, install the new package, and allow the connection again. Imported documents, records and well actions are gone for good, so import the documents again.

## When something fails

| Symptom | Likely cause | Fix |
|---|---|---|
| `signed in to tenant X, but TENANT_ID is Y` | The Azure CLI is on another tenant | `az login --tenant Y`, then `az account set` |
| `couldn't create the app registration` | App creation is restricted in this tenant | An Entra admin grants Application Developer, or runs `up.sh` once |
| `this subscription already has its free search service` | Free tier: one per subscription | Another subscription, or `SEARCH_SKU=basic` (step 1) |
| The endpoint answers 401 to Copilot | Copilot's Application ID URI isn't an accepted audience | Re-run `copilot-up.sh` with both values set |
| A SharePoint import says it can't open the file | No Graph consent yet, or the user can't open that link | The admin consent command in step 2; check the link opens for that user |
| The map draws wells and earthquakes but no base map | The tile requests to `atlas.microsoft.com` were refused (the CSP) or failed (the SAS token) | The browser console (Copilot developer mode: `-developer on`). See the plan and log, "The map without workers" |
