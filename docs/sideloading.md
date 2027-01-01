# Sideloading Explore into Copilot

For anyone testing, developing or demonstrating Explore. It covers what sideloading is, how to join an install that exists, which tenant you need, and what it can and can't do.

- **Joining someone's install?** Go to [Joining an existing install](#joining-an-existing-install).
- **Building your own?** Follow [setup-microsoft-365.md](setup-microsoft-365.md). The package is its step 6.

## What it means

**Sideloading is installing an app's package directly for yourself, instead of getting it from a store or your organization's app catalog.** Microsoft's pages also call it "uploading a custom app".

The package is a small zip: a manifest, the agent's instructions, its icons, and the address of our tools. **None of our code runs from it, and nothing is installed on your laptop.** Copilot keeps the package for your account and calls the tools in Azure when you ask something.

| Part | Where it lives | Does sideloading change it? |
|---|---|---|
| The agent's package | Your account in the Microsoft 365 tenant | Yes, this is what you sideload |
| Copilot | Microsoft's service, in the same tenant | No |
| The tools, Foundry agents, maps and documents | Your Azure subscription | No |
| Sign-in (the app registration) | The Entra tenant | No |

## Joining an existing install

You don't need Azure access, this repo or a command line.

**What you need**

| You need | Who gives it |
|---|---|
| A work account in the **same Microsoft 365 tenant** as the install | Your admin |
| A Microsoft 365 Copilot licence. Microsoft's docs say Copilot Chat may do without one; not tested here | A Microsoft 365 admin |
| "Upload a custom app" allowed for you in Teams | A Teams admin: an app setup policy with "Upload custom apps" on. It can take a while to apply |
| The package, a `.zip` | Whoever runs the install |
| Tenant-wide consent for SharePoint access, for imports and reports only | Once for everyone, by an admin ([setup guide](setup-microsoft-365.md), step 2) |

**No access group or app assignment is needed.** The scripts don't ask for one, so anyone who can sign in to the tenant can use the tools and see every shared file.

**Steps.** Microsoft moves and renames these menus, so look for the goal of each step if the words differ.

0. **Updating?** Remove the old Explore first, from Copilot's list of agents or Teams' list of your apps. Uploading over it can leave the old version running.
1. In Teams: Apps > Manage your apps > Upload an app > **Upload a custom app**. Choose the zip. If you are only offered a way to submit it to your organization, stop: that is the catalog, where the tools don't load.
2. Open https://m365.cloud.microsoft/chat and pick **Explore sideload**.
3. Choose **Get started**. It says what this install holds, and suggests questions it can answer now. The first time, Copilot asks to connect to "Explore tools". Choose Allow.
4. Before an import, a share or a report, Copilot asks you to confirm.

**Not verified:** these steps for a second person. Only one account has used Explore inside Copilot. A second person has used the tools directly, and saw the shared files and none of the first person's private ones.

### For the person who runs the install

- **The zip is for your tenant only.** `copilot-up.sh` writes this install's address, app ID and Copilot sign-in registration into it, and the app registration accepts accounts from its own tenant only. Sent to another tenant, it installs at best and then can't sign in.
- **It holds no secret,** but it does hold those IDs. Send it privately and never commit it.
- **The Developer Portal registration must allow the package's app ID.** "Any Teams app" does. If it is limited to one app, a package with another ID can't use it.
- **Look at Get started yourself first.** It tells testers what the install holds and what to ask. By default, the data steward is whoever ran `up.sh`. If wells are waiting for a coordinate system, approve or reject that before you invite people: until then, those wells stay off the map.
- **An empty install** offers a public starter set, if the company profile matches one (`COMPANY_PROFILE=capel-faust` in `demo.env`). Only the data steward can add it. Explore shows its source, licence, size and cost first.
- **To limit who can use it:** Entra's "Assignment required" setting looks like the way, but we haven't tried it. It may also block Foundry's own identity, so test the advisor afterwards.
- **Send the new zip after each package change.** Everyone removes the old agent and uploads the new one in Teams; deploying doesn't update them. They have it when the first button matches the new package.
- **Send `explore-sideload.zip`.** `copilot-up.sh` builds two packages. This one finds its tools when it starts, and is the kind we have tested in Copilot. `explore-copilot.zip` has the tool list inside it, for the organization's catalog, where tools don't load yet.

### When it fails

| What you see | Likely cause | What to do |
|---|---|---|
| No "Upload a custom app" | The Teams policy isn't on for you, or hasn't applied yet | Ask the Teams admin. The [Agents Toolkit command](setup-microsoft-365.md#6-the-copilot-agent) is another way in |
| Explore opens, but says its tools aren't available | It came from the organization's catalog ([Microsoft's bug](https://github.com/OfficeDev/microsoft-365-agents-toolkit/issues/16643)), or from `explore-copilot.zip` | Remove it, and install `explore-sideload.zip` for yourself |
| Sign-in fails, or every tool call is refused | Another tenant, or a rebuilt install with a new address | Check the tenant; ask for a new zip |
| The first answer is slow or fails once | The app was asleep. An answer usually takes 10 to 60 seconds | Ask again |
| An import says it can't open the file | No consent yet, or you can't open that link yourself | Open the link in a browser; then ask about the consent |
| A file you imported isn't found | It is still being read | Ask "what documents do I have?" It also lists failures |
| A well isn't on the map | No source states its datum, and no steward has approved one | This is by design. The reply should say so |
| The map is missing, or has no background | Copilot's page policy, or the map token | Type `-developer on` in the chat, and note what the browser's console says |

### How to report a problem

Open an [issue](https://github.com/jammo-icloud/explore-on-foundry/issues) with what you asked, what you got, what you expected, the time in UTC, and whether it was Copilot in Teams or in a browser.

**The repo is public.** Leave out tenant and app IDs, names, company data and private file contents, and check screenshots for them. Send anything sensitive to whoever runs the install.

## Do you still need a demo tenant?

**You need a Microsoft 365 work tenant that holds all of those parts. It doesn't have to be one particular tenant.** Sideloading only skips the catalog. These still apply:

- **One tenant for everything.** The app registration accepts accounts from its own tenant only, and the tools read SharePoint and call Foundry as identities in that tenant. An account from another tenant can't sign in to the tools.
- **Permission to upload.** Microsoft's docs say an admin must allow custom app upload.
- **Rights to build it:** create Azure resources, register an app, and consent to the SharePoint permission.
- **Copilot for your account.** We tested with a Microsoft 365 Copilot licence. [Microsoft's prerequisites](https://learn.microsoft.com/en-us/microsoft-365-copilot/extensibility/prerequisites) say custom actions and MCP Apps also work in Copilot Chat without one. We haven't tried that.

A dedicated demo tenant is the easy place to have all of this: you control the admin settings, and nothing touches real company data. A company tenant would also work if its admins agree to each item. Moving means building again there, not only sideloading the package again.

A personal Microsoft account isn't an option for this design, because the app registration takes work accounts from one tenant.

## What it's good for

| Use | Sideloading | Notes |
|---|---|---|
| Developing | Yes | This is its main purpose |
| Demonstrating from your own account or screen | Yes | Real Copilot, real sign-in, real Azure |
| A few people trying it themselves | Possibly | Each needs an account in the tenant and their own install. We've only tested one account |
| Rolling it out to an organization | No | Use the organization's catalog |

Microsoft describes sideloading as [for development testing](https://learn.microsoft.com/en-us/microsoft-365-copilot/extensibility/build-api-plugins-existing-api), not general distribution.

**Why we sideload now:** the catalog is the proper route, but tools don't load in agents published that way. It matches an [open Microsoft bug](https://github.com/OfficeDev/microsoft-365-agents-toolkit/issues/16643). Our agent failed when published, and worked when sideloaded in the same tenant (2026-12-29).

## Working with a sideloaded copy

- **A change to the code** (the tools, the map) needs only `up.sh`. The installed agent uses it straight away.
- **A change to the package** (instructions, tool list, skill, icon) needs a new version number, a new package and another install.
- **Removing it** from Teams (Apps > Manage your apps) removes only the agent. Azure keeps running, and costing money, until `down.sh`.

## What to say in a demo

> This is running in Microsoft 365 Copilot, with the tools and data in our own Azure subscription. I've installed the agent just for my account, which is how you test one before release. For a rollout, an admin would publish it to the organization's catalog. Today that route has a Microsoft bug that stops the tools loading.

It's fair to claim that the experience, sign-in and data path are real. Don't claim that it's ready for organization-wide rollout: that waits on Microsoft's fix and a retest.
