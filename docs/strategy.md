# Strategy: what Explore is for, and how it is built (2027-01-01)

For someone asked to criticise the architecture and design. Read this first. It says what we believe, what exists, and where we think it is weak. The questions we most want attacked are at the end. Decisions, results and mistakes are in [plan-and-log.md](plan-and-log.md), by date; to try it, see [the README](../README.md#test-it-in-microsoft-365-copilot).

**Explore is a prototype.** It has no users yet and isn't for production.

## What we are trying to achieve

**For:** qualified geoscientists and engineers at any oil and gas company. They know what they are investigating and don't need teaching. They need complete evidence, each piece with its source.

**The job:** ask a question in Microsoft 365 Copilot, get an answer from the company's own reports, logs, models and public data, see it on a map, check the sources, and leave with a report.

**The thesis:** the next step in AI is the harness, the place where a person works with an agent. Specialist work can happen inside a Copilot conversation instead of in another web app that IT has to build, secure and keep alive ([plan-path.md](plan-path.md)). Copilot is the experience, Foundry orchestrates, and the data and tools stay in the customer's own Azure.

**If the thesis is wrong,** because Copilot can't hold this work, the tools are still a standard MCP server that another harness can use.

## Principles

These are decisions, each with its reason.

| Principle | Why |
|---|---|
| **Research starts from a question** | That's how the user works |
| **The map is evidence, not the way in** | It shows what was found, where, how deep and how sure. We invest in it heavily, for that |
| **One map design, several engines that only draw** | Leaflet, Cesium and Mapbox can't then disagree about what a mark means |
| **Nothing missing is guessed** | A wrong place looks as sure as a right one. An unstated datum keeps a thing off the map. Travel time is never shown as depth |
| **People approve rules, not files** | Nobody can check millions of files. A data steward approves a rule, such as a collection's datum, and can undo it |
| **Private until shared** | People will only bring in working files if nobody else can find them. Our server applies the filter, never a model |
| **One install per company, nothing shared** | Each company holds its own data, pays its own bill and chooses when to update. Explore is sold at the subscription and isn't multi-tenant |
| **General, tuned by a profile** | Companies' files are alike in kind and different in detail. This isn't a disposal-well product |
| **Swappable storage and services, plain storage for now** | We don't yet know which platform each company will want |
| **Keep what a source said apart from what we concluded** | Better rules and new views then don't need the files read again |

## How an answer is produced

```mermaid
flowchart LR
  P[Person] <--> C[Microsoft 365 Copilot<br/>Explore agent]
  subgraph AZ[One company's Azure subscription]
    M[Copilot tools app<br/>map, import, reports, stewarding]
    F[Foundry<br/>explore-advisor agent]
    T[Foundry tools app<br/>read-only for this agent]
    D[(Storage and AI Search)]
    W[Queue worker<br/>reads files, describes figures]
  end
  C -->|signed in as the person| M
  M -->|question and a ticket| F
  F -->|ticket| T
  T --> D
  M --> D
  M --> W --> D
  M -. map page .-> C
  M <-->|as the person| O[SharePoint and OneDrive]
```

1. **Copilot's model** decides which tool to use. It is told to pass research questions to `ask_advisor` in the person's words.
2. **The Copilot tools app** makes a random ticket that stands for the person, good for three minutes, and calls the Foundry agent. Foundry is asked not to store the exchange.
3. **The Foundry agent** searches with read-only tools. They turn the ticket back into the person and return only what that person may see.
4. **One checkpoint** (`src/core/resolve.ts`) works out place, depth, time and meaning for subsurface files as they are returned. It gives each a status, or a reason why it has none.
5. **The agent writes the answer** with file and page. Copilot is told to repeat it faithfully.
6. **Copilot calls `show_map`** when the answer is about where or when. The map page fetches its own data.
7. **For a report,** our code opens every source again as that person, quotes it, and marks a number the source doesn't have.

Steps 1, 3, 5 and 6 rely on a model following instructions. Steps 2, 4 and 7 are code, and so is the access filter in step 3.

## The pieces, and what each was chosen over

| Piece | Does | Chosen over, and why |
|---|---|---|
| **Declarative agent in Copilot** | The experience | Publishing the Foundry agent to Copilot: that adds a Bot Service, and couldn't show the map or citations. A web app: see the thesis |
| **Foundry prompt agent** | Research, with its own instructions, versions and evaluations | Our own agent loop, or hosted agents: both mean code the customer would own. [The comparison](plan-data-in-tenant.md) |
| **MCP server on Azure Functions** | Tools and the map page | The Functions MCP extension: it dropped the labels and page policy Copilot needs. Container Apps: only needed for a private network |
| **Two apps from one package** | One for Copilot, one for Foundry | One app: a question could use up the request slots its own tools needed |
| **Document Intelligence, then code** | Reads PDFs; code extracts the facts | A text reader for PDFs that already hold text. We think it should go first, but it isn't built |
| **AI Search, keywords and vectors together** | Finds passages, with the access rule inside the query | A tuned encoder: only if it measurably wins ([plan-ingestion.md](plan-ingestion.md)) |
| **Blob and Table storage** | Originals, readings, claims, approvals | A database: not until questions outgrow tables |
| **Leaflet by default, Cesium as a setting** | The map | The Azure Maps web SDK: it needs workers that VS Code refuses. Mapbox is built but can't be chosen yet |
| **Our own report writer** | One report as Markdown with SVG (zip), Word, PDF and HTML | Code Interpreter: a model would then handle the quotes |

[Map design](plan-maps.md). [Map providers' terms](map-providers.md). [architecture.svg](architecture.svg) shows an early build, before Copilot, and is out of date.

## What a good answer is

> **A proposal, not yet agreed.** It was suggested on 2027-01-01 and the owner hasn't accepted it.

Sort each part of an answer by who owns the judgment:

| Part | Who decides | Judged on |
|---|---|---|
| **Evidence:** what the sources say | The agent finds and cites it | Completeness |
| **Derived values:** a distance, a count, a depth from travel time | The agent computes it and shows the working | Correctness, and stated assumptions |
| **Interpretation:** what it means | The geoscientist. The agent sets out what each source says, where they conflict, and what would settle it | Fairness and coverage, not a verdict |

An example is the Capel and Faust basement. Seismic, gravity and magnetics each place it differently, so a good answer shows all three.

**How we measure it today:**
- Small question sets with fixed checks (`evals/`), nearly all about Texas wells and earthquakes.
- 58 questions with expected answers from the five Capel and Faust reports. An AI wrote them, and no human expert has reviewed them, so they aren't in the repo.

**Baseline on the 58 questions (2027-01-01): about 34%, in each of two runs.** An answer scores the share of expected facts it gets right, and zero if it says something the key rules out or plainly contradicts.

| Kind of question | Questions | Run 1 | Run 2 |
|---|---|---|---|
| Stated in a report | 29 | 34% | 37% |
| Derived | 13 | 30% | 27% |
| Interpretation | 7 | 46% | 45% |
| Can't be answered from the reports | 9 | 31% | 21% |

- **It stops looking too soon.** It searched once for about 7 questions in 10. Where no search returned an expected page, answers scored 11 to 16%. Where half or more came back, 46 to 49%, so finding the page isn't enough either.
- **It does arithmetic in its head.** One answer gave 250 × 1.5² + 869 × 1.5 as 3,148. It is 1,866.
- **Texas leaks in.** Seven answers in each run mention the Texas operator or basins. Asked what was likely to be mature, it looked for earthquakes.
- **It doesn't correct a false premise,** such as a well that was never drilled. It rarely invents a result for one either.
- **How far to trust this:** an AI wrote the expected answers and other AIs did the scoring. The run used the live agent's model and instructions, with our tools and a copy of the search method on a laptop, not the deployed install. Some questions also expect facts nobody asked for, so short answers score low.

**With the new agent (step 5, 2027-01-01): 67%, on 29 questions it was never tuned on.** The old agent's two runs scored 37% and 38% on the same 29. Graders saw all three answers mixed, without labels. The new agent did better on 24 questions, worse on 4. The gain is probably between 19 and 41 points.

| Kind of question | Questions | Old agent, two runs | New agent |
|---|---|---|---|
| Stated in a report | 16 | 38%, 41% | 73% |
| Derived | 6 | 42%, 35% | 49% |
| Interpretation | 3 | 33%, 42% | 62% |
| Can't be answered from the reports | 4 | 27%, 25% | 73% |

- **What changed:** neutral instructions, several wordings in one search, whole passages instead of halves, reading full pages, a calculator, and a little more thinking by the model. They were tested together, so we can't say how much each one gave.
- **Still weak:** derived values, and bringing several sources together. One answer gave a water depth of up to 6,000 m, which is wrong.
- **What it costs:** about 29,000 tokens a question, and typically 18 seconds, 51 at most.
- **How far to trust it:** one run, small groups, and the same AI-written questions and AI graders as above. Some of the gain is from no longer answering about Texas.
- **Nothing lost on Texas:** the deployed agent passes its six questions about Texas wells and earthquakes, three times each.
- **Not done:** the text-only comparison.

## Where it stands

**Built and deployed** (last deployed 2027-01-01, with the Otway profile):
- research, the map and its time scrubber, in Copilot;
- private import from OneDrive, sharing and removal;
- the data steward's approvals, and bulk loading;
- cited reports in the four formats;
- survey lines, figures and sections underground. This code is deployed, but no Capel and Faust file is loaded there. The background job that looks at figures hasn't yet run on a file in Azure.

- surfaces and faults from a 3D model, the new research agent, Get started, map styles, and deletions that finish. Get started, the map of all 28 wells and map styles have been used in Copilot; surfaces and faults haven't.

**Built, not run in Azure:** adding a public starter set.

The code passes 191 tests, with none skipped when both real data sets are present.

**Planned:** everything in the next section.

## What comes next, in order

1. **Answers** (step 5 of [plan-capel-faust.md](plan-capel-faust.md)): a neutral research agent with no Texas operator in its instructions. It should say what was measured, derived or interpreted, and show conflicts and ranges. It should search more than once, calculate with a tool and correct false premises. Built, and it beats the old agent (above); the comparison with a text-only baseline is still to do.
2. **A second install** (step 6): the same build with another profile and no change to the core. This is the test of "general purpose".
3. **An ontology that builds itself:** notice what the profile can't explain, propose a rule with examples, have a steward approve it, measure, and keep it only if it wins. The first test is to start from an empty profile and see how much of the handwritten Capel and Faust one it finds ([plan-ingestion.md](plan-ingestion.md)). It starts with [ingestion that asks](plan-questions.md): when a file leaves something out, ask the person who brought it.
4. **Seismic and core encoders** (step 7 and after): each ships only if it beats a simple baseline.
5. **Later, with no order agreed between them:** showing the page or figure behind an answer in the chat, sessions that remember, formulas over all wells, projects and scheduled flags ([plan-future-state.md](plan-future-state.md)).

**This document is a gate.** It is to be reviewed before work goes past step 6.

## Where it is weakest

**The idea**
- **No user has tried it.** What geoscientists need is our belief, not a finding.
- **We depend on Copilot behaving in ways Microsoft doesn't document.** That covers what its map frame allows and how long it waits for a tool. Agents published through the admin center don't load their tools ([Microsoft's bug](https://github.com/OfficeDev/microsoft-365-agents-toolkit/issues/16643)), so there is no working way to roll out to a whole company.
- **Foundry's role is thinner than planned.** It was chosen partly for stored conversations and schedules. We turned storage off for privacy, and schedules aren't built. So each question reaches the agent with no memory of the last, except what Copilot retells.

**The answers**
- **Two models sit between the evidence and the reader.** Copilot can shorten the agent's answer or lose a citation. Only reports are checked by code; chat answers aren't.
- **Answers are incomplete.** The new agent still misses about a third of what we expect. A search returns a few passages, ranked by wording. It doesn't know which is deepest, and the answer may not say what was missed.
- **A permit figure's value is called "confirmed" too easily.** The check looks for the digits anywhere in the text, so 150 matches 13150.
- **Few pictures can be placed.** Of 54 seismic sections found, 7 sit on a line and 3 hang underground.

**Privacy and access**
- **Deletion has two small gaps.** When the hourly job finishes removing a shared file, the company's log doesn't say so. And a file removed just as a bulk load starts on it can still be loaded.
- **Sharing is all or nothing.** Groups don't arrive at sign-in yet, so a shared file is open to everyone in the company who can use Explore. By default that is anyone who can sign in to the tenant.
- **Country is recorded but never enforced.**
- **The tools' address is on the public internet,** behind Entra sign-in. We know of no documented private route from Copilot.

**Generality and scale**
- **Explore doesn't learn a new kind of data by itself.** It asks about three things: a missing coordinate system or grid, what depths are measured from, and an unknown curve name. It asks the person who brought the file first, then the steward. Document types, naming patterns and facts are written by hand in the profile. We want it to notice what it can't recognize, propose a rule with examples, test it, and ask.
- **"General purpose" isn't proved.** Three profiles exist, but only one install has run. The permit reader, wells and earthquakes are specific to Texas.
- **It hasn't been tried at size.** Most requests read the whole list of documents. The free search tier holds 50 MB. A 110 MB report needs about all the memory the app has.
- **Large pictures and surfaces in Copilot are untested:** sections of about 1 MB and surfaces of up to 0.6 MB.

## Questions for reviewers

1. **Is Copilot the right place for this work?** What would a geoscientist need that a chat can't hold? What evidence should make us give up on it?
2. **Does Foundry earn its place?** With no stored conversations and no schedules, what does it give us that one model calling the tools wouldn't?
3. **Is it safe to have one model retell another's cited answer?** Should code check citations in the chat too, or should the evidence be shown without a model in between?
4. **How would you prove that an answer is complete?** What should it say about what it didn't find?
5. **Is the three-part split of an answer right?** Where would a working geoscientist draw the lines differently?
6. **Are we too strict about missing information?** If most of an old archive states no datum, is an empty map more useful than one marked as doubtful?
7. **Can one data steward approve rules for a whole company?** What happens when the rule is wrong?
8. **Will a profile really be enough** for a second company, or will it grow into a programming language? What would you load to break it?
9. **Is the ticket a sound way to carry a person's identity through Foundry?** How would you attack it?
10. **What breaks first at 100,000 files?** Is deferring a database a saving or a debt?
11. **Is one install per company workable** when there are 20 to keep updated, and we can see none of them?
12. **Is the map worth what we spend on it,** given that it isn't the way in?

Please raise criticism as an [issue](https://github.com/jammo-icloud/explore-on-foundry/issues). The repo is public, so leave out company data and tenant details.
