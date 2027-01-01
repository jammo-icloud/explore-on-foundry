# Plan: one ingestion core, tuned to each company (2026-12-29)

**Status: approved 2026-12-30. Slice 0 is done. Slice 1 is deployed to both apps, with Otway loaded by the bulk lane. A private import works in Copilot, and a second person can't see it; a shared file can be taken back out. A Texas permit has been imported there too. Left to prove: a second person's own Copilot. Nothing else here is built, unless a line says so.** The strategy this serves: [strategy.md](strategy.md).

## What this must prove

1. **One core, two ways in.** The code that loads a company's large store also takes one file someone brings into a Copilot chat. Same steps, same records, same search.
2. **Each company owns its whole install,** in its own Azure subscription. Nothing is shared between companies.
3. **Every result can be trusted on a map or a timeline,** because its place and time follow one definition and say how sure they are.
4. **Tuning is part of the product.** Every oil and gas company has decades of files that are alike in kind and different in detail: names, forms, units, folder habits. Explore ships with a repeatable way to fit itself to a store and to measure whether that helped.
5. **The work finishes in Copilot:** bring in evidence, ask, look at the map, write the report.

## One install per company

- **Everything runs in the company's subscription and is paid for by them:** storage, search, models, functions, logs. There is no shared service of ours and no list of customers in the code.
- **Nothing is shared, public data included.** Each install fetches and keeps its own copy of the USGS catalog. It already works this way.
- **Nothing reports back to us.** No telemetry, no support access. A company takes a new version when it chooses, and sends us logs only if it decides to.
- **Nothing learned in one company reaches another.** Improvements to the shared code come from public data only.
- **Open models are copied into the install,** not called from outside.
- **Every outside address is on one list the company controls.** Anything not on it is blocked.

**Being the only company doesn't remove access rules.** Partners, countries and private files still need them inside one install.

### What still touches Microsoft or others

"Everything in our environment" has limits, and a customer should hear them from us first:

| What | Where it goes | What we do |
|---|---|---|
| The Foundry conversation | Microsoft-run storage for 60 days, by default | **Turned off for Copilot's questions (2026-12-30).** We ask Foundry not to store it ([`store=false`](https://learn.microsoft.com/en-us/azure/foundry/agents/concepts/runtime-components)) and will keep the session in the company's storage. Tested: tools and follow-up questions work, and nothing can be read back. Cosmos DB isn't needed |
| Model calls | The company's own model deployment, processed within its data zone (US or EU). Flagged prompts may be kept for abuse review | State it. A company can ask Microsoft for an exception, which is being withdrawn for newer models |
| The chat itself | The company's Microsoft 365 tenant | Covered by its Microsoft 365 terms |
| Map backgrounds | The map service sees which area is viewed | Azure Maps by default; others off until allowed; a no-background mode |
| Public data | The source sees what we ask for | Fetch whole regions on a schedule, never one well's surroundings |

## The shape

```mermaid
flowchart LR
  S[(Large store)] --> B[Bulk lane]
  F[One file in chat] --> Q[Fast lane]
  subgraph I[One company's Azure subscription]
    B --> C[One ingestion core]
    Q --> C
    C --> K[(Originals, readings, claims)]
    K --> G{Interface check}
    G -->|passes| V[(Views: search, map, time, depth)]
    G -->|place or time unclear| W[Searchable text, and a review list]
    H[Approved ontology and profile] -.rules.-> G
    W -.proposals.-> Y[Expert approves]
    Y --> H
  end
  V --> A[Copilot: answers, maps, reports]
  W --> A
```

## The interfaces

A tool never guesses whether something can go on a map. The item's type **declares which interfaces it supports**, and one check enforces it before anything is published.

| Interface | It guarantees | Needed for |
|---|---|---|
| **Citable** | The source file, and the page, box or trace range | Everything |
| **Governed** | Owner, who may see it, country | Everything |
| **Spatial** | A shape, its original coordinates and system, WGS 84 coordinates, accuracy, and how it was found | Maps, "near" questions |
| **Vertical** | Top and bottom, the unit, the reference (measured depth, true depth, sea level, or seismic time) and the elevation it's measured from | Logs, tops, core, sections |
| **Temporal** | When it happened or was measured, as a moment or a range, with its precision | The scrubber, "before and after" questions |
| **Measured** | Value, unit, and whether it was measured, derived, interpreted or predicted | Calculations, charts |

**Rules that keep this honest:**

- **We guarantee the definition, not the truth.** A 1962 report can be wrong. What we can promise is that a place is never shown as surer than it is. Each one is **verified** (matched to a trusted record), **stated** (the document says so), **inferred**, or **unresolved**.
- **Unresolved never reaches the map or the scrubber.** The item stays searchable as text, answers say its location is unknown, and it joins the review list. Refusing the file would lose most of an old archive.
- **Place is a shape, not a point.** A well is a path, a 2D seismic line is a line, a 3D survey is a volume, a basin report is an area.
- **Elevation and depth are different things.** "8,000 feet" means nothing until we know measured from where, and along what.
- **Coordinates without a system are incomplete.** Older US maps use NAD27. Read as modern coordinates, the point lands in the wrong place, so an unknown system makes it unresolved.
- **There are several times.** When it was measured, when the report was written, and when we loaded it are separate. The scrubber uses the first. Geological age is a property, not a date.
- **A document inherits its place from what it's about.** A log's location is its well's. We store the link, not a copy, so correcting the well corrects everything attached to it.

**Start from the industry's standard.** OSDU's open [spatial location schema](https://community.opengroup.org/osdu/data/data-definitions/-/blob/master/Generated/abstract/AbstractSpatialLocation.1.1.0.json) already holds original coordinates, WGS 84 coordinates, accuracy, and who checked them and when. We take the small part we need and keep its names, so data can move to and from a company's OSDU platform.

**Today:** `src/lib/ontology.ts` has the first versions (`Location`, `TimeSeries`, `DepthSeries`). `Location` is a bare point, with no coordinate system, elevation or accuracy.

**Built (2026-12-30), and one change from the first idea:** place, depth reference, time and curve meaning are worked out **when an item is returned**, by one checkpoint (`src/core/resolve.ts`), not saved with it. So an approval takes effect at once, undoing it does too, and the order files arrive in changes nothing.

## How it's stored

The rule that lets features be added later: **keep what the source said apart from what we concluded, and both apart from what we built from them.**

| Layer | Holds | Can it change? |
|---|---|---|
| **1. Originals** | The file as it arrived | Never |
| **2. Readings** | Everything the reader found, including what we don't use yet | Never. A better reader adds a new one |
| **3. Claims** | "Page 4 says the elevation is 2,871 ft": value, unit, source, method, confidence | Added to, never overwritten |
| **4. Entities** | The well, survey or field, with the claim chosen for each property and who approved it | By approval, with history |
| **5. Views** | Search indexes, map scenes, time series, depth curves | Thrown away and rebuilt at any time |

- **A new interface is a new view.** It's built from layers 2 to 4 without reading the files again, unless the old reading missed something. Then the originals are still there.
- **When sources disagree, both claims stay.** The entity uses one, and the answer can say the other exists.
- **In Azure:** files, readings and curves in Blob storage; document records, approvals and the audit log in Tables; views in AI Search. Each file's claims sit beside it in Blob storage for now. Before a large store, they need a lookup by well in Tables, because today every request reads the full list of documents. No new database now. If questions across entities outgrow Tables, a database can become one more view.

## The ontology changes only by approval

1. New data brings things we don't recognize: a form, a curve name, a property, a kind of object.
2. The system **proposes**: "`GRC` looks like gamma ray, seen in 412 logs. Here are five." It never applies.
3. An expert approves, edits or rejects it.
4. The approved change becomes a new version, with who and when. Affected views are rebuilt. It can be undone.

- **People approve rules, not files.** Nobody can approve millions of documents. They approve the rule and see the exceptions.
- **Waiting never blocks loading.** Unrecognized data is stored and searchable as text; it gains the interface when the rule is approved.
- **Adding is easy, changing is not.** A new optional property is a small approval. Changing what an existing one means needs a new version and a rebuild.

**A component** is how a new kind of data arrives: its types, the interfaces they support, a reader, a view and its tests, in one folder. Core photos or production data can be added this way without editing the core.

## The core

One function takes one file through five steps. Both lanes call it.

| Step | What it does |
|---|---|
| **Register** | Records the source, fingerprint, owner, who may see it, and country. A file already loaded isn't read twice |
| **Read** | One reader per kind of file: PDF, well log (LAS), seismic (SEG-Y), core photo or table |
| **Standardize** | Turns the reading into claims and evidence pieces, using the profile and the approved ontology |
| **Embed** | One encoder and one index per kind of evidence |
| **Publish** | Runs the interface check, then builds the views. Text and curves first; figures and slower work follow |

**An evidence piece** is what search returns: the content, links to its entities and claims, and the interfaces it passed. Location and depth are what tie a report to a log, a core and a seismic section.

**Numbers are computed by code, not by a model:** units, depth references and coordinates.

**The lanes differ only in scheduling:**
- **Fast lane:** its own queue, so a chat file never waits behind a bulk load. Target: the text of a 20-page file is searchable within a minute. To be measured.
- **Bulk lane:** lists the store, estimates the cost, waits for a yes, then loads at a set pace. It can stop, resume and report what failed.

**The store is behind one small interface:** list, read, get access rules. Plain Blob storage comes first. SharePoint, a file share or Azure Data Manager for Energy can be added without touching the core.

## The company profile

Today the form types, well numbering and permit checks are written into the code for Texas. They move into the install's **profile**: versioned settings, kept in the company's own storage. An install has one profile. Changes follow the same approval as the ontology.

| Part | Example |
|---|---|
| Identifiers | API number in Texas, basin and well name in Australia |
| Vocabulary | Formation names and nicknames, log curve aliases (`GR`, `GRC`, `GAMMA`) |
| Units and coordinates | Feet or metres, datum, depth reference |
| Document types | What each form is, and which facts to pull from it |
| Access | How folders or labels map to groups and countries |
| Encoders | Which one serves each kind of evidence, and its version |
| Questions | The test questions and the evidence that answers them |

The core contains no company's names. A test enforces it: the same build must pass when installed with two different profiles.

## The tuning run

The same steps in every install, run by the company in its own Azure:

1. **Survey** a sample across file types and decades.
2. **Propose** a profile: a model suggests document types, aliases and identifiers, each with examples.
3. **Review:** the company's expert accepts, corrects or rejects each one.
4. **Measure** against a fixed set of questions.
5. **Publish** the new version only if it beats the current one. Otherwise nothing changes.
6. **Re-load only what the change affects,** beside the old index, then switch. Rolling back is switching back.

**Cheapest first, and stop when the score is good enough:**

| Level | Change | When |
|---|---|---|
| 0 | Keyword and vector search together, with reranking | Always. This is the baseline |
| 1 | Glossary, aliases, identifiers, filters | Always |
| 2 | Custom extraction for forms that fail | When facts are wrong or missing |
| 3 | A small trained layer on an open text encoder | When the right passage isn't found |
| 4 | A tuned reranker | When it's found but ranked too low |
| 5 | Encoders for logs, seismic and core | Separate track. Each must beat a simple baseline |

**What the evidence says:** in one published test on petroleum documents, a tuned open encoder combined with its untuned base raised ranking quality from .711 to .821, but the tuned one alone did worse in a related field ([PETRA](https://arxiv.org/pdf/2606.24346)). So levels 3 to 5 are earned by measurement. Microsoft's [list of models that can be fine-tuned](https://learn.microsoft.com/en-us/azure/foundry/fine-tuning/overview) shows no text-embedding model, so level 3 means an open one.

**Questions:** about 150 generated from the store and 30 to 50 real ones, all checked by an expert, including some with no answer. In [one oil and gas study](https://aclanthology.org/anthology-files/pdf/emnlp/2025.emnlp-industry.132.pdf) models graded relevance far less reliably than experts, so a model may draft the questions but not have the last word.

**Private files are never used for tuning.**

## Private until shared

- A file brought into a chat belongs to that person. Only they can find it, open it or get answers from it.
- **Sharing places it in the store.** It's an explicit action with a confirmation, and the file then follows the store's access rules. It's recorded.
- The filter is applied by our server on every search, page view, map and report. It's never left to the model.

**The gap, closed on 2026-12-30:** imports had no owner, so anyone who could use Explore could search all of them. And when the Foundry agent searched, it did so as itself, so our search tool didn't know who asked.

**The fix, tested 2026-12-30:** for each question, our Copilot app makes a random, short-lived ticket and records whose it is in the company's storage. Foundry carries it to the search tool in a request header, set from outside the conversation ([structured inputs](https://learn.microsoft.com/en-us/azure/foundry/agents/how-to/structured-inputs)). The search tool looks up the user. No ticket, no private files.

- With two users asking at once, each tool call carried its own user's ticket, and the ticket never appeared in Foundry's response.
- Foundry warns that these values may be logged, so the ticket is only a reference: it holds no name, expires quickly, and works only when Foundry's own identity presents it.

## Reports

1. **Findings are saved as they're made,** with their citations. The report is written from those, not from the chat's memory.
2. **One report, four outputs:** a zip of Markdown with SVG figures, Word, PDF and HTML. One structured report is built once and rendered four ways, so they can't disagree.
3. **A claim without a citation is marked as such.** Private evidence in a report is flagged before it's shared.
4. Saved to the user's OneDrive, as the user.

**Built (2026-12-30), in `src/report`:** a finding stores its statement and the names of its sources, never their text. When a report is made, our server opens each source again as that person, quotes it, and draws figures from it. It marks statements with no source, a source that can't be opened, or a number the source doesn't have. It can't tell whether a statement follows from its source, and each report says so.

## Maps

The map tool already sends neutral data; only the page that draws it is tied to Leaflet. That data grows into a **scene**: wells with paths and tops, sections, events with depth, time. Each engine is an adapter that draws the same scene.

| Engine | Good for | In the chat? |
|---|---|---|
| **Leaflet** | Flat map and time scrubber | Works today |
| **Mapbox** | The best-looking surface map | Its code and workers run in Copilot. Drawing needs a Mapbox account and token, not yet tested |
| **Cesium** | Globe with a view underground: wells, tops, earthquakes at depth | **Works in Copilot (2026-12-30),** drawing invented wells and events below ground. Free and open source; no paid Cesium service needed |
| **NVIDIA Omniverse** | Large seismic volumes | Linked full page. About one GPU per viewer, $3.20 an hour, plus licences |

- **Copilot allows** background workers, WebGL 2, WebAssembly, and a full-screen view that opens beside the chat. VS Code blocks the workers. Microsoft doesn't document this, so it can change.
- **Copilot blocks WebRTC,** which NVIDIA's streaming needs, so that one can't run in the chat (read in its script, not tried).
- **Copilot sends no referrer,** which Mapbox's address-restricted tokens rely on. So the server hands out short-lived ones instead: see [map-providers.md](map-providers.md).
- The real build bundles each engine into our own page. The test loaded them from a public site, which a private install shouldn't.
- **If an engine can't run,** the page falls back to Leaflet, then to a picture.
- Outside map services see which area is being viewed. A company must be able to turn them off.

## Data for the proof

**Added 2026-12-31:** Capel and Faust, a frontier basin with one drill hole, tests varied reports, figures and seismic. Plan: [plan-capel-faust.md](plan-capel-faust.md). Otway stays as the well-log set.

**Two "companies", one build, two separate installs.** If the second needs code changes in the core, the design has failed. The second can run for a day and be removed.

| | Texas company | Australian company |
|---|---|---|
| Set | [HFTS-1](https://edx.netl.doe.gov/group/hfts-1-phase-1-group), Midland Basin field test | Offshore Otway Basin ([logs](https://researchdata.edu.au/the-central-southeast-digital-package/3407361), [core](https://researchdata.edu.au/offshore-otway-basin-statement-package/3429858)) |
| Holds | Reports, well logs, core analysis, cross-well seismic, at one site | 32 wells with LAS, about 700 m of core photos, 3D seismic |
| Licence | CC BY on the parts checked | CC BY 4.0 for logs and core. Seismic not confirmed |
| Opened 2026-12-30 | 2 of 14 well zips. Logs are LAS, but they trace fracking markers; no rock logs. Location is only distances from survey lines, with no depth reference | 28 of 32 wells have LAS: gamma ray in 27, porosity and shale volume in 26. Every well has latitude, longitude, a depth reference and a start date |
| Not confirmed | Rock logs, probably in the 8, 40 and 127 GB files; core photos | Seismic format; well paths (none in this package) |

- **Recommended: Otway goes first.** The two Texas wells opened can't be placed on a map from their own files. Texas becomes the second company, if its larger files hold rock logs.
- **Otway is also a fair test of the interface check,** because it has real faults:
  - **Conflicting IDs.** Three of the 28 LAS files (Prawn A1, Thylacine 2, Whelk 1) carry a different well ID from the package's own workbook. In each case, the LAS file's ID belongs to another well in that workbook. Matching on ID alone would attach logs to the wrong well.
  - **Coordinate system missing from the logs.** The LAS field for it is empty or absent in all 28, and 22 say `UTM84-54S` instead. The composite PDFs do state it: GDA 94, in the two read so far. The folio's document describes grid coordinates in AGD 84, roughly 200 m different.
  - **Two sea levels.** Depth references mix mean sea level and lowest tide, and one well (Henry 1 ST1) has both, depending on the file.
- Under our own rule, a well known only from its log stays off the map until a data steward approves a coordinate system for the set. A well whose PDF states one goes on as **stated**.
- HFTS-1's seismic runs between wells. It isn't a 3D survey, so the seismic encoder is proved on Australian data.
- The existing Texas permits stay as a third, small profile.

## Order of work

| Slice | Delivers | Done when |
|---|---|---|
| **0. Find out** | **Done.** Private access, session storage and map engines: yes. Data: yes for Otway, not yet for Texas | Each is a yes or a no |
| **1. One core** (deployed; the two-person check in Copilot is left) | The five storage layers, the interface check, profile, owner and access, two lanes, PDF and LAS readers | A report and a log go in by both lanes with identical records. A second user can't find the private one. An item with an unknown coordinate system stays off the map |
| **2. Finish in Copilot** (built; findings are kept by topic, which stands in for sessions) | Sessions, findings, the four report outputs | A cited report is written from the chat, and every citation opens its source |
| **3. Tuning** | Proposals and approvals, the tuning run, the second install | Both companies pass on one build, with before and after scores. A new interface is added without reading any file again |
| **4. Maps** | Scene format, then Cesium and Mapbox | The same scene draws in three engines |
| **5. Seismic and core** | Encoders, each against a baseline | An encoder ships only if it wins |

Slice 4 depends only on slice 0, so it can move earlier.

## Costs to decide

Each company pays these itself. Our demo pays them once per install.

- **AI Search:** the free tier holds 3 indexes and 50 MB, enough for slice 1. Real volumes and one index per kind of evidence need Basic, about $74 a month. A subscription gets one free service, so a second install alongside the first needs Basic or its own subscription.
- **Reading PDFs:** our one real permit cost about $0.46. Files that already contain text should skip the paid reader, and every bulk load shows an estimate first.
- **Encoders (slice 5):** a container job that runs only when needed, on CPU first. A GPU container is about $1.56 an hour while it runs.

## Settled defaults (2026-12-30)

- One install per company, with access rules inside. Separate installs only where the law requires it.
- A named data steward at the company approves ontology changes, working in Copilot.
- Items with an unclear place or time can appear in answers, labelled, and never on a map.
- Companies install from this repo with our scripts. If it goes to Azure Marketplace, publisher access must be turned off.
