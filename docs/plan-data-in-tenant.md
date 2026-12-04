# Plan: the customer's data stays theirs (findings, 2026-12-04)

The question: when a customer uses the Explore agent, does it use only their datasets, their storage and their compute, in their own tenant, kept private? And is "Azure Containers for AI" the way to get there?

Sources are Microsoft's own pages, read on 2026-12-04. Each fact names its page and the page's date.

## Short answer

- **There's no product called "Azure Containers for AI".** The phrase matches four real things (below). None is part of the plan yet.
- **Most of the goal is already true.** Every resource is deployed in the customer's own subscription and tenant, every caller signs in with Entra ID, and model prompts aren't used for training.
- **What closes the gap isn't mainly containers.** It's Foundry Agent Service's **Standard setup** (agent state in the customer's own Cosmos DB, Storage and AI Search) with **private networking**. Containers come in for one piece: Microsoft's tested host for a *private* MCP server is **Azure Container Apps**, not Functions.

## What's already true

| | Where it lives today |
|---|---|
| Agents, models, documents, index, tables, map, logs | Resources in the customer's subscription, created by `up.sh` |
| Who can call the tools | Entra ID only: Copilot SSO, Foundry's managed identity, the Azure CLI. No keys |
| SharePoint import | As the signed-in user (on-behalf-of), so it sees only what that user can see |
| Model data | Not used to train models, and not shared with OpenAI or other customers. DataZoneStandard processes prompts within the US (or EU) data zone ([data privacy](https://learn.microsoft.com/en-us/azure/foundry/responsible-ai/openai/data-privacy), 2026-05-18) |

## What isn't true yet

1. **Agent conversation state** (threads, run state) is stored in the customer's Foundry resource and geography, but in storage Microsoft manages, not in a database the customer owns.
2. **No private network.** Every endpoint is public, protected by Entra sign-in.
3. **Copilot reaches the MCP server over the internet.** Copilot builds a query from the user's prompt and sends it to the agent's endpoint ([Copilot privacy](https://learn.microsoft.com/en-us/copilot/plan/microsoft-365-copilot-privacy), 2026-07-09). Here that endpoint is the customer's own Function app, so the data lands in their subscription. It's outside Microsoft 365's own compliance boundary, though: the EU Data Boundary covers Microsoft 365 only.
4. **Abuse monitoring.** Flagged prompts may be stored in the resource's geography and reviewed by Microsoft staff, unless the customer is approved for modified abuse monitoring. From 2026-11-17, Microsoft says that option will end for models released on or after 2026-11-01, with at least 30 days' notice ([data privacy](https://learn.microsoft.com/en-us/azure/foundry/responsible-ai/openai/data-privacy), change log 2026-11-17).

## The four things "containers for AI" could mean

| Candidate | What it is | Keeps data or compute in the customer's subscription? | Status | Use it here? |
|---|---|---|---|---|
| **Foundry Agent Service Standard setup + private networking** | Agent files in the customer's Storage, vectors in their AI Search, conversations and agent metadata in their Cosmos DB. VNet, delegated subnet, private endpoints, public access off ([standard setup](https://learn.microsoft.com/en-us/azure/foundry/agents/concepts/standard-agent-setup), 2026-07-09; [virtual networks](https://learn.microsoft.com/en-us/azure/foundry/agents/how-to/virtual-networks), 2026-11-17) | **Data: yes, all at rest** | Agent Service GA. The capability-settings API is `2026-07-15-preview` | **Yes: the core of a private variant** |
| **Azure Container Apps** for the MCP server | Internal-only ingress on a dedicated MCP subnet. "The tested configuration for private MCP servers", where Functions "might work but aren't internally validated". Private MCP needs Standard setup with private networking ([MCP tool](https://learn.microsoft.com/en-us/azure/foundry/agents/how-to/tools/model-context-protocol), 2026-11-17) | Yes | GA | **Yes, for the Foundry-to-tools path** |
| **Foundry hosted agents** | Your own agent code as a container image. Runs in a per-session sandbox on Microsoft-managed compute, with outbound traffic through the customer's VNet ([hosted agents](https://learn.microsoft.com/en-us/azure/foundry/agents/concepts/hosted-agents), 2026-11-30). **BYO-AKS** runs it on the customer's own AKS cluster ([Ignite 2026](https://devblogs.microsoft.com/foundry/hosted-agents-foundry-agent-service-ignite-2026/), 2026-11-18) | Image: yes. Compute: only with BYO-AKS | GA. BYO-AKS limited preview, public preview "targeted for early December" (unconfirmed) | Not needed: the agents are prompt agents |
| **Foundry Tools containers** (formerly Azure AI services containers) | Docker images that run Document Intelligence, Language, Speech and others on the customer's own hosts. Connected containers send billing metering to Microsoft. Document Intelligence v4 offers Read and Layout only, and Layout needs 8 cores and 16 GB ([containers](https://learn.microsoft.com/en-us/azure/ai-services/cognitive-services-container-support), 2026-12-02; [DI containers](https://learn.microsoft.com/en-us/azure/ai-services/document-intelligence/containers/install-run), 2026-08-15) | Yes, documents never reach the shared service | Mostly GA | Only if a customer needs OCR on their own hosts. The demo's Document Intelligence resource is already theirs |

Also seen, and not needed for this goal: Container Apps dynamic sessions (sandboxed code, MCP endpoint in preview) and serverless GPUs (self-hosting open models instead of `gpt-5.4-mini`).

## A private variant, if a customer asks for one

Two paths, because Copilot and Foundry reach the tools differently:

```
Copilot (Microsoft 365 cloud) ──Entra SSO──▶ public MCP front end ─┐
                                                                   ├──▶ MCP tools (Container Apps, internal) ──▶ Storage, Search, Cosmos DB (private endpoints)
Foundry agents (VNet-injected) ───────────────private──────────────┘
```

- **Foundry path, fully private:** VNet-injected Foundry account, Standard setup on the existing Storage and AI Search plus a new Cosmos DB, the MCP server on Container Apps with internal ingress, private endpoints and DNS for everything.
- **Copilot path stays public, behind Entra:** a declarative agent calls the MCP server from Microsoft's cloud. Microsoft has no documented way for it to reach a private-only endpoint (one Microsoft Q&A answer says so; no official page does). So keep a public, Entra-protected front end, for example the current Function, or an API Management gateway ([gateway-hook.md](gateway-hook.md)) that forwards into the VNet.
- **Abuse monitoring:** the customer applies for modified abuse monitoring, if they qualify and if the model still allows it.

**What it costs and changes:**
- Cosmos DB (3,000 RU/s minimum, or serverless).
- AI Search above Free. Free tier very likely has no private endpoints; not yet checked in the docs.
- A Container Apps environment (Microsoft suggests at least one replica for interactive MCP), a VNet, private endpoints and DNS.
- **The Foundry account and project have to be recreated:** VNet injection and capability settings can't be added to an existing one.
- The single `up.sh` gains a `--private` mode, or a second template.

## Recommendation

- **For the demo:** no change. Tell the story as it is: everything in the customer's own subscription, Entra everywhere, no training on their data. Name the four gaps above honestly.
- **For a customer who needs it:** the private variant above, Standard setup plus Container Apps for the tools, with the Copilot front end kept public behind Entra.
- **Not worth it now:** hosted agents, BYO-AKS and Foundry Tools containers. Each solves a problem this solution doesn't have yet.

## Still to check

- Whether AI Search Free supports private endpoints.
- Whether `gpt-5.4-mini` was released before 2026-11-01, which decides whether modified abuse monitoring stays available for it.
- Whether BYO-AKS public preview has opened.
- Whether Microsoft documents a private path from Copilot to an MCP server.
