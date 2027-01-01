# Plan: the customer's data stays theirs (findings, 2026-12-04)

> **Background.** The current strategy is [strategy.md](strategy.md). This file holds the research and options behind it, as of 2026-12-07.
>
> **Since then:** Copilot's questions are no longer stored in Foundry (2026-12-30), and storage has private endpoints by default (2026-12-23). Where this file says Foundry holds the session, or that every endpoint is public, it describes the earlier build.

The question: when a customer uses the Explore agent, does it use only their datasets, their storage and their compute, in their own tenant, kept private? And is "Azure Containers for AI" the way to get there?

Sources are Microsoft's own pages, read on 2026-12-04. Each fact names its page and the page's date.

## Short answer

- **There's no product called "Azure Containers for AI".** The phrase matches four real things (below). None is part of the plan yet.
- **Most of the goal is already true.** Every resource is deployed in the customer's own subscription and tenant, every caller signs in with Entra ID, and model prompts aren't used for training.
- **Decision (2026-12-07): Foundry stays the orchestrator.** Customers don't have to write or run an agent loop, and Foundry's stored conversations are what make a research session, a scheduled check and a report possible ([plan-future-state.md](plan-future-state.md)). Customers already accept that a cloud AI service holds the session for a while. What must stay theirs is the documents and anything worth keeping.
- **Containers have one job here:** Azure Container Apps is Microsoft's tested host for a *private* MCP server. Foundry hosted agents and an agent loop of our own were both looked at and set aside (below).

## What's already true

| | Where it lives today |
|---|---|
| Agents, models, documents, index, tables, map, logs | Resources in the customer's subscription, created by `up.sh` |
| Who can call the tools | Entra ID only: Copilot SSO, Foundry's managed identity, the Azure CLI. No keys |
| SharePoint import | As the signed-in user (on-behalf-of), so it sees only what that user can see |
| Model data | Not used to train models, and not shared with OpenAI or other customers. DataZoneStandard processes prompts within the US (or EU) data zone ([data privacy](https://learn.microsoft.com/en-us/azure/foundry/responsible-ai/openai/data-privacy), 2026-05-18) |

## What isn't true yet

1. **Agent conversation state** (conversations, stored responses, run state) is kept for 60 days in "Microsoft-managed multitenant storage, with logical separation", in the endpoint's region, under Microsoft-managed keys only. The customer can delete it but can't change the 60 days ([architecture](https://learn.microsoft.com/en-us/azure/foundry/concepts/architecture), 2026-08-21; [FAQ](https://learn.microsoft.com/en-us/azure/foundry/agents/faq), 2026-11-18; [customer-managed keys](https://learn.microsoft.com/en-us/azure/foundry/concepts/customer-managed-keys), 2026-11-05).
2. **No private network.** Every endpoint is public, protected by Entra sign-in.
3. **Copilot reaches the MCP server over the internet.** Copilot builds a query from the user's prompt and sends it to the agent's endpoint ([Copilot privacy](https://learn.microsoft.com/en-us/copilot/plan/microsoft-365-copilot-privacy), 2026-07-09). Here that endpoint is the customer's own Function app, so the data lands in their subscription. It's outside Microsoft 365's own compliance boundary, though: the EU Data Boundary covers Microsoft 365 only.
4. **Abuse monitoring.** Flagged prompts may be stored in the resource's geography and reviewed by Microsoft staff, unless the customer is approved for modified abuse monitoring. From 2026-11-17, Microsoft says that option will end for models released on or after 2026-11-01, with at least 30 days' notice ([data privacy](https://learn.microsoft.com/en-us/azure/foundry/responsible-ai/openai/data-privacy), change log 2026-11-17).

## The four things "containers for AI" could mean

| Candidate | What it is | Keeps data or compute in the customer's subscription? | Status | Use it here? |
|---|---|---|---|---|
| **Foundry Agent Service Standard setup + private networking** | Agent files in the customer's Storage, vectors in their AI Search, conversations and agent metadata in their Cosmos DB. VNet, delegated subnet, private endpoints, public access off ([standard setup](https://learn.microsoft.com/en-us/azure/foundry/agents/concepts/standard-agent-setup), 2026-07-09; [virtual networks](https://learn.microsoft.com/en-us/azure/foundry/agents/how-to/virtual-networks), 2026-11-17) | **Data: yes, all at rest** | Agent Service GA. The capability-settings API is `2026-07-15-preview` | Only if Foundry must keep the conversations: it needs Cosmos DB (see the next section) |
| **Azure Container Apps** for the MCP server | Internal-only ingress on a dedicated MCP subnet. "The tested configuration for private MCP servers", where Functions "might work but aren't internally validated". Private MCP needs Standard setup with private networking ([MCP tool](https://learn.microsoft.com/en-us/azure/foundry/agents/how-to/tools/model-context-protocol), 2026-11-17) | Yes | GA | **Yes, for the Foundry-to-tools path** |
| **Foundry hosted agents** | Your own agent code as a container image. Runs in a per-session sandbox on Microsoft-managed compute, with outbound traffic through the customer's VNet ([hosted agents](https://learn.microsoft.com/en-us/azure/foundry/agents/concepts/hosted-agents), 2026-11-30). **BYO-AKS** runs it on the customer's own AKS cluster ([Ignite 2026](https://devblogs.microsoft.com/foundry/hosted-agents-foundry-agent-service-ignite-2026/), 2026-11-18) | Image: yes. Compute: only with BYO-AKS | GA. BYO-AKS limited preview, public preview "targeted for early December" (unconfirmed) | Not needed: the agents are prompt agents |
| **Foundry Tools containers** (formerly Azure AI services containers) | Docker images that run Document Intelligence, Language, Speech and others on the customer's own hosts. Connected containers send billing metering to Microsoft. Document Intelligence v4 offers Read and Layout only, and Layout needs 8 cores and 16 GB ([containers](https://learn.microsoft.com/en-us/azure/ai-services/cognitive-services-container-support), 2026-12-02; [DI containers](https://learn.microsoft.com/en-us/azure/ai-services/document-intelligence/containers/install-run), 2026-08-15) | Yes, documents never reach the shared service | Mostly GA | Only if a customer needs OCR on their own hosts. The demo's Document Intelligence resource is already theirs |

Also seen, and not needed for this goal: Container Apps dynamic sessions (sandboxed code, MCP endpoint in preview) and serverless GPUs (self-hosting open models instead of `gpt-5.4-mini`).

## Where the agent runs, and where session state lives (2026-12-07)

Two things have to be private: **the stored documents** and **the user's session** (prompts, conversation history, run state).

- **Documents are theirs in every option:** the customer's own Storage and AI Search.
- **The session is held by Foundry, on purpose.** A conversation is working memory for 60 days. The rule that goes with it: **anything worth keeping is saved to the customer's own storage** as it's made (formulas, flags, project settings, reports). Then nothing of lasting value depends on Microsoft's copy, and its expiry doesn't matter.

| | **Prompt agents, basic (the plan)** | Prompt agents, Standard setup | Foundry hosted agents | Our own agent loop on Container Apps |
|---|---|---|---|---|
| **Who writes the orchestrator** | Microsoft | Microsoft | We write the agent code, Microsoft runs it | We write and run all of it |
| **Session state** | Microsoft-managed storage, 60 days | The customer's Cosmos DB, 60 days by default, theirs to change | As the two columns to the left, plus a session filesystem on platform storage: 30 days, no customer key, "can't currently be disabled" | Wherever our code puts it |
| **Compute** | Microsoft's | Microsoft's | Microsoft's sandbox. The customer's AKS only in preview (opened 2026-12-04) | The customer's |
| **Sessions, schedules, file output** | Conversations, routines and Code Interpreter, built in | The same | The same, plus a reminder tool (preview) | **All ours to build** |
| **Extra services** | None | Cosmos DB (the only store supported), and a rebuilt Foundry account | A container registry | A state store, a scheduler, an approval step |
| **Status** | GA | GA | GA; own-AKS preview | Container Apps GA |

Sources: [architecture](https://learn.microsoft.com/en-us/azure/foundry/concepts/architecture) (2026-08-21), [standard setup](https://learn.microsoft.com/en-us/azure/foundry/agents/concepts/standard-agent-setup) (2026-07-09), [capability hosts](https://learn.microsoft.com/en-us/azure/foundry/agents/concepts/capability-hosts) (2026-08-21), [hosted agents](https://learn.microsoft.com/en-us/azure/foundry/agents/concepts/hosted-agents) (2026-12-06), [hosted agents on your own AKS](https://learn.microsoft.com/en-us/azure/foundry/agents/concepts/hosted-agent-own-aks) (2026-12-03), [routines](https://learn.microsoft.com/en-us/azure/foundry/agents/concepts/routines) (2026-12-06).

### Why the others were set aside

- **Foundry hosted agents:** we'd write agent code to get what prompt agents already do, and the session is less private, not more (the platform-kept filesystem). Worth another look only if a formula ever needs custom code inside the agent itself.
- **Our own loop on Container Apps:** the most private, and no Cosmos DB. But the customer would own an orchestrator, and we'd rebuild conversations, scheduling and approvals that Foundry ships. It fails the future state the solution is aiming at. Keep it as the answer only for a customer who can't let any session state rest at Microsoft.
- **Standard setup:** the right answer for a customer who needs the conversations in their own database, with their own keys and retention. It means Cosmos DB. That database would hold only agent state (never wells, documents or the index), so no one queries it by hand. The docs disagree on its minimum size ("at least 3000 RU/s", or 1,000 RU/s for each of five containers, with serverless allowed).

### What stays with Microsoft, said plainly

- **The Foundry conversation:** 60 days, Microsoft-managed keys, in the project's region. The customer can delete it at any time.
- **The Copilot chat:** in the customer's Microsoft 365 tenant, under Microsoft 365's terms.
- **Model inference:** prompts go to the model deployment in the customer's Foundry resource. They aren't used for training. Flagged prompts may be kept for abuse review.

## A private variant, if a customer asks for one

Two paths, because Copilot and Foundry reach the tools differently:

```
Copilot (Microsoft 365 cloud) ──Entra SSO──▶ public MCP front end ─┐
                                                                   ├──▶ MCP tools (Container Apps, internal) ──▶ Storage, Search, Cosmos DB (private endpoints)
Foundry agents (VNet-injected) ───────────────private──────────────┘
```

- **Foundry path, fully private:** a VNet-injected Foundry account with Standard setup (which brings Cosmos DB), the MCP server on Container Apps with internal ingress, and private endpoints and DNS for everything. Private MCP needs Standard setup; basic doesn't support it.
- **Copilot path stays public, behind Entra:** a declarative agent calls the MCP server from Microsoft's cloud. Microsoft has no documented way for it to reach a private-only endpoint (one Microsoft Q&A answer says so; no official page does). So keep a public, Entra-protected front end, for example the current Function, or an API Management gateway ([gateway-hook.md](gateway-hook.md)) that forwards into the VNet.
- **Abuse monitoring:** the customer applies for modified abuse monitoring, if they qualify and if the model still allows it.

**What it costs and changes:**
- Cosmos DB, which Standard setup requires.
- AI Search above Free. Free tier very likely has no private endpoints; not yet checked in the docs.
- A Container Apps environment (Microsoft suggests at least one replica for interactive MCP), a VNet, private endpoints and DNS.
- **With Standard setup, the Foundry account and project have to be recreated:** VNet injection and capability settings can't be added to an existing one.
- The single `up.sh` gains a `--private` mode, or a second template.

## Recommendation

- **The plan:** Foundry prompt agents on the basic setup, as today. Build the future state on Foundry's conversations, routines and Code Interpreter, and save everything worth keeping to the customer's own storage ([plan-future-state.md](plan-future-state.md)).
- **For a customer who needs a private network, or the conversations in their own database:** the private variant above. It costs a Cosmos DB and a rebuilt Foundry account, so offer it when asked, not by default.
- **Set aside:** Foundry hosted agents, an agent loop of our own, and Foundry Tools containers.

## Still to check

- Whether AI Search Free supports private endpoints.
- Whether `gpt-5.4-mini` was released before 2026-11-01, which decides whether modified abuse monitoring stays available for it.
- Who at Microsoft can read basic-setup agent state. The docs cover only the model's abuse monitoring.
- Whether Microsoft documents a private path from Copilot to an MCP server.
