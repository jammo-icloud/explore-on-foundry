# The path (2026-12-07)

> **Background since 2027-01-01.** The current strategy, status and order of work are in [strategy.md](strategy.md).

## Thesis

The next step in AI at work is the harness: the place where a person talks to an agent and sees what it found. If every new need becomes a new web app, IT ends up with an explosion of apps to build, secure and keep alive.

The other way: the experience lives **inside the Microsoft 365 Copilot conversation**. The agent brings its own tools, its own views and its own know-how, and the customer's data stays in the customer's Azure.

## What the prototype proves

A geophysicist picks the Explore agent in Copilot and, without leaving the chat:

1. **Sees a map with a time scrubber** of wells and earthquakes, drawn in the conversation.
2. **Brings in documents** from SharePoint. They're read, identified, checked against the regulator's data and indexed.
3. **Sees the piece of the document behind an answer** (the page, the figure, the fact) inline, with its citation.

If those three work in Copilot, a specialist experience no longer needs its own web app.

## Architecture

![The experience lives in the Copilot conversation](architecture-path.svg)

A PNG for reports: [architecture-path.png](architecture-path.png).

## The path

- **Copilot is the harness.** A declarative agent: instructions, conversation starters and skills. Nothing to install.
- **One MCP server is the whole integration.** It carries the tools, the views (MCP Apps widgets) and reaches the data. Any other MCP harness can use the same server.
- **Foundry is the orchestrator.** Prompt agents do the research and the governed actions, so the customer writes no agent loop. Its conversations could hold the session, but Copilot's questions are no longer stored there (2026-12-30), so a session will have to live in the company's storage. Its routines could run schedules, and its Code Interpreter is there for calculations; neither is used yet. Report files are written by our own code, so what a report quotes never passes through a model.
- **The customer's Azure holds the data.** Documents, the index and every record sit in their subscription. Every caller signs in with Entra ID.
- **Anything worth keeping is saved to the customer's storage as it's made:** findings, formulas, flags, reports. The conversation is working memory.
- **Scheduled work runs in Azure,** and its results are waiting in the chat.

## Where it stands

| Piece | State |
|---|---|
| Explore agent package, with the permit-review skill | Built |
| MCP server: research, map, import, document list | Built, tested locally |
| Map and scrubber widget | Built. Draws in Copilot (2026-12-29) and VS Code |
| Import from SharePoint as the user | Built. Works in Copilot from a OneDrive link (2026-12-30) |
| Document pieces inline (`show_document`, a viewer widget) | Next |
| A session that remembers (`ask_advisor` with a session) | Next |
| Findings and reports | Built. Reports work in Copilot (2026-12-30) |
| `screen_wells`, projects, scheduled flags | After that |

**The map and the advisor run in Copilot** (2026-12-29), installed for one account ([sideloading.md](sideloading.md)). Import and reports followed on 2026-12-30.

**The plan for documents, well logs, seismic, core, reports and more map engines:** [plan-ingestion.md](plan-ingestion.md).

## Next steps

1. **Done:** deploy to a tenant with Copilot and show proofs 1 and 2 in the chat ([setup-microsoft-365.md](setup-microsoft-365.md)).
2. **Build proof 3:** a `show_document` tool and a viewer widget that shows the page region, figure or fact behind an answer.
3. **Make the session remember:** `ask_advisor` carries earlier turns, kept in the company's storage. Findings are already saved by topic.
4. **Then:** `screen_wells` ([plan-screen-wells.md](plan-screen-wells.md)), projects, and scheduled flags.

## Open questions, to settle by testing

- Can Copilot draw several maps in one answer? (It draws one: 2026-12-29.)
- What does Copilot send our server with each call, and can it carry a session id?
- Can a Foundry routine call our tools end to end?

## Background

The research and the options behind this path: [plan-data-in-tenant.md](plan-data-in-tenant.md) and [plan-future-state.md](plan-future-state.md). The running log: [plan-and-log.md](plan-and-log.md).
