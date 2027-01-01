# Plan: the future state — sessions, projects, schedules, reports (2026-12-07)

> **Background.** The current strategy is [strategy.md](strategy.md). This file holds the research and options behind it, as of 2026-12-07.
>
> **Since then:** findings and reports are built, with our own code and not Code Interpreter. Copilot's questions are no longer stored in Foundry (2026-12-30), so the session design below, which relies on stored conversations, needs changing. The rest isn't built.

Where the solution is heading: a geophysicist picks the Explore agent and stays on one topic for a session. They set up a project, change a formula, ask to be flagged when a signal crosses a line, and at the end ask for a report of what was found.

This checks that the architecture can get there without a rewrite. Foundry stays the orchestrator ([plan-data-in-tenant.md](plan-data-in-tenant.md)). Nothing here was built at the time.

Sources are Microsoft's own pages, read on 2026-12-07. "Not documented" means the pages don't say.

## Two rules

1. **The conversation is working memory. Anything worth keeping is saved to the customer's own storage.** Foundry deletes a conversation after 60 days, and "deleted conversation data can't be recovered". Formulas, findings, flags and reports go to the customer's Tables, Blob storage or SharePoint as they're made.
2. **Scheduled work runs in Azure, not in Copilot.** A declarative agent can't start anything on its own: "Proactive interactions: not supported".

## What each capability can stand on

| Capability | Foundry has | Copilot has | We'd still build |
|---|---|---|---|
| **A session on one topic** | Conversations (GA): "durable objects" that "you can reuse … across sessions", 60 days | Its own chat history. **No chat id is documented as reaching our tools** | A session id that `ask_advisor` takes and returns, and a table that maps it to a Foundry conversation |
| **A project** | Nothing at the user level. Memory (public preview) can be scoped to any id | Workspaces, through the Frontier early-access programme. Attaching our agent: not documented | A `projects` table and tools to create, open and list one |
| **A scheduled check** | Routines (GA; SDKs still beta): a cron schedule (5 minutes or more) that calls a prompt agent, and can continue an existing conversation | Scheduled tasks that the user sets up, 10 active per user. With our agent and its sign-in, unattended: not documented | Tools to create, list and stop a routine. Somewhere for the results to land |
| **A report** | Code Interpreter writes Word, PDF, Excel and PowerPoint files. Its session lasts an hour | Its own Code Interpreter: files "available for download during the active session only" | Copy the file to the user's SharePoint straight away and return the link |
| **A notification** | None. A routine leaves only its run history | None for a declarative agent | Teams activity feed (Graph), a Teams Workflows webhook, or email |

Sources: [conversations](https://learn.microsoft.com/en-us/azure/foundry/agents/concepts/runtime-components) (2026-11-18), [memory](https://learn.microsoft.com/en-us/azure/foundry/agents/concepts/what-is-memory) (2026-11-30), [routines](https://learn.microsoft.com/en-us/azure/foundry/agents/concepts/routines) (2026-12-06), [Code Interpreter](https://learn.microsoft.com/en-us/azure/foundry/agents/how-to/tools/code-interpreter) (2026-12-06), [MCP Apps in Copilot](https://learn.microsoft.com/en-us/plugins/plugin-mcp-apps) (2026-12-04), [Copilot Code Interpreter](https://learn.microsoft.com/en-us/plugins/code-interpreter) (2026-11-09), [scheduled tasks](https://learn.microsoft.com/en-us/copilot/manage/scheduled-prompts) (2026-11-03), [agents overview](https://learn.microsoft.com/en-us/plugins/agents-overview) (2026-11-16), [activity feed notifications](https://learn.microsoft.com/en-us/graph/teams-send-activityfeednotifications) (2026-11-19).

## 1. A session on one topic

**Today:** `ask_advisor` sends each question on its own (`src/lib/advisor.ts`). The Foundry agent remembers nothing between questions. Only Copilot does, and it re-tells the advisor what it thinks matters.

**Design:**
- `ask_advisor` takes an optional `session` and returns one. With none, it starts a Foundry conversation and returns its session id. Copilot's instructions say to pass it back on every later question in the chat.
- A `sessions` table in the customer's storage: session id, the user (from the Entra token), the Foundry conversation id, the project if any, when it started. A user can only continue their own.
- Findings are saved as they happen (rule 1): each answer's cited facts go to a `findings` table under the session. The report reads that table, so it doesn't depend on the model recalling a long conversation.

**Limits to design for:**
- When a conversation outgrows the model's context, Foundry uses "only a subset of it". Microsoft's advice is to "rotate to new threads when conversations become very long". The findings table is what survives a rotation.
- After 60 days the conversation returns 404. The session row and its findings remain. A new conversation starts from the findings.

## 2. A project

A project is a row the customer owns, not a Foundry or Copilot feature:

| Field | Example |
|---|---|
| Name and owner | "Northern Culberson seismicity", the user's Entra id |
| Area and wells | A point and radius, or a list of well ids |
| Formulas | The formula ids and versions in use, with their parameters ([plan-screen-wells.md](plan-screen-wells.md)) |
| Sessions and findings | Links to the rows above |
| Schedules | The routines it owns |

Tools: `create_project`, `open_project` (returns its settings and latest findings, and makes it the active one), `list_projects`.

Foundry's memory feature could later carry a user's preferences across projects. It's a public preview, its data sits in a store Microsoft manages, and it doesn't work in a private network, so nothing should depend on it.

## 3. "I've changed the formula. Flag anything above X."

**The pieces:**
1. **A formula the customer owns.** A new version of a registered formula, with their parameters, saved to their table and live only after an approval. This moves up from "later" in the screen_wells plan.
2. **A watch.** A row: the project, the formula version, the threshold, how often.
3. **A Foundry routine** on that schedule. It calls the advisor with a fixed instruction: run this watch. The advisor calls a `run_watch` tool, which runs `screen_wells` and writes any well over the threshold to a `flags` table, with the working behind it.
4. **A notification** to the owner, sent by `run_watch` itself.
5. **In Copilot:** "What was flagged this week?" reads the `flags` table. The answer comes with a map.

**Why a routine, and what to watch for:**
- It's Foundry's own scheduler, so there's no second orchestrator.
- **A routine runs as the agent's identity, never as the user.** "You can't supply an arbitrary end-user identity at dispatch time." A watch can therefore only read what the agent may read. That's fine for wells, earthquakes and already-imported documents. It rules out reading SharePoint on a schedule.
- **A "successful" routine run only means Foundry accepted the request.** The result must be written by the tool, which is why `run_watch` writes the flags and doesn't leave them in a response.
- The maths stays in `screen_wells`. The routine only decides when.

**The fallback** is a timer on the customer's own Function that calls `run_watch` directly. It's simpler and needs no model call. Use it if routines prove awkward, or to keep scheduled runs off the model bill.

## 4. A report

**Design:** a `create_report` tool.
- It reads the session's (or project's) findings table: the facts, their citations and verification status, the screens that were run, the flags.
- The advisor writes the narrative. A Word file is built from it, with every figure carrying its source.
- The file is saved to the user's OneDrive or a SharePoint folder they name, as the user. The Graph `Files.ReadWrite` permission is already granted for imports.
- The tool returns a link. Copilot shows it.

**Two ways to build the file, to be decided by trying both:**
- **Foundry's Code Interpreter.** The agent writes the document itself. Flexible, but the file lives in a one-hour sandbox that isn't isolated per user within a project, so it must be copied out at once and the container id treated as sensitive.
- **Our own template in the tool.** The same layout every time and nothing left in a sandbox. Less flexible.

Copilot's own Code Interpreter isn't the route: it can't see the Foundry session, and its files vanish when the chat ends.

## 5. A notification

Declarative agents can't push a message, and in Copilot neither can custom engine agents. The options that need no bot:

| Option | Needs | Fit |
|---|---|---|
| **Teams activity feed** (Graph) | Our Teams app installed for the user, which it already is as the agent's package | Best: it arrives in Teams and can link back to the agent |
| **Teams Workflows webhook** | A workflow the customer sets up in a channel | Good for a team channel |
| **Email** (Graph) | A mail permission and a sender | Simplest, least integrated |

## What the architecture must not rule out

These are the reasons for the choices in [plan-data-in-tenant.md](plan-data-in-tenant.md):

- **Foundry prompt agents stay.** Conversations, routines and Code Interpreter all hang off them. Routines "support prompt agents and hosted agents" only.
- **Stored conversations stay on.** Sessions, routines that continue a conversation, and approvals all need them.
- **State we own goes in Tables from the start:** sessions, findings, projects, formulas, watches, flags. It's the same pattern as `wellactions` and `documents`.
- **Every tool that writes on a schedule runs as the app, and says so.** Anything that must run as the user (SharePoint import, saving a report) stays interactive.

## Order of proof

1. **Sessions:** `ask_advisor` with a session id, and the `sessions` and `findings` tables. Everything else depends on it.
2. **`screen_wells`** with `headroom-v1`.
3. **Reports** from a session's findings.
4. **Projects.**
5. **Customer-owned formulas, watches and flags,** with a routine and a notification.
6. **Cowork or Autopilot** driving any of the above. Microsoft says Cowork will "invoke the declarative agents a company has already built", in private preview through Frontier. A proof point for later.

## To find out by testing, because the docs don't say

- What Copilot really sends our MCP server with each call (headers, `Mcp-Session-Id`, `_meta`), and whether the model reliably passes a session id back.
- Whether a routine can call a prompt agent whose tools are on our MCP server, signed in as the agent's identity, end to end.
- Whether Copilot's scheduled tasks can run our agent unattended. If so, it's a no-code alternative for simple checks.
- How long a conversation stays useful before it needs rotating, with real tool results in it.
