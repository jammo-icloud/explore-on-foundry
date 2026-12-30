# Sideloading Explore into Copilot

For anyone developing or demonstrating Explore. It covers what sideloading is, which tenant you need, and what it can and can't do. The install steps are in [setup-microsoft-365.md](setup-microsoft-365.md), step 6.

## What it means

**Sideloading is installing an app's package directly for yourself, instead of getting it from a store or your organization's app catalog.** Microsoft's pages also call it "uploading a custom app".

The package is a small zip: a manifest, the agent's instructions, its icons, and the address of our tools. **None of our code runs from it, and nothing is installed on your laptop.** Copilot keeps the package for your account and calls the tools in Azure when you ask something.

| Part | Where it lives | Does sideloading change it? |
|---|---|---|
| The agent's package | Your account in the Microsoft 365 tenant | Yes, this is what you sideload |
| Copilot | Microsoft's service, in the same tenant | No |
| The tools, Foundry agents, maps and documents | Your Azure subscription | No |
| Sign-in (the app registration) | The Entra tenant | No |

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
