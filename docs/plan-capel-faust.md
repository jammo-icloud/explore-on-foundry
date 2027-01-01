# Plan: Capel and Faust, a frontier basin (2026-12-31)

**Status (2027-01-01): steps 1 to 4 are built and pass on a Mac with the real reports. The code for steps 1 to 3 is deployed, with the background figure job; step 4's is not. None of these files is loaded into Azure. Steps 5 to 7 are not started.** The thinking behind the whole product, for reviewers: [strategy.md](strategy.md).

## Why this set

It proves that an install takes a company's varied reports, not only wells. The area has one shallow drill hole, so the evidence is survey lines, surfaces, faults, seismic pictures, charts and maps. Otway stays as the well-log set.

**The map is evidence, not the way in.** A researcher asks a question in Copilot. The map shows what the investigation found, where, how deep, how sure it is, and which page says so.

## What we have

Five Geoscience Australia Records, 402 pages, with about 130 numbered figures. Kept in `local/data/capel-faust`, which git ignores.

| Record | About | Pages | Most useful for |
|---|---|---|---|
| [2010/06](https://pid.geoscience.gov.au/dataset/ga/69190) | Seismic interpretation | 64 | Horizons, faults, seismic pictures |
| [2010/03](https://pid.geoscience.gov.au/dataset/ga/69470) | Seismic velocity | 73 | **Where each line runs**, time to depth |
| [2011/01](https://pid.geoscience.gov.au/dataset/ga/70174) | 3D geology | 75 | Structure, fault directions |
| [2011/13](https://pid.geoscience.gov.au/dataset/ga/70618) | Gravity models | 162 | A second basement estimate, with 90% bounds |
| [2011/42](https://pid.geoscience.gov.au/dataset/ga/71844) | Magnetic basement | 28 | A third basement estimate |

- **Licence:** the catalogue lists all five as CC BY 4.0. Two PDFs print an older notice that forbids copying. We rely on the catalogue, credit Geoscience Australia, and record both.
- **Checked:** Record 2010/03, Table 2 gives both ends of all 23 survey lines. Every length agrees with its coordinates within 1.4 km and every heading within 0.2 degrees. Line 302-09 passes within 200 m of the drill hole, DSDP 208.

**The 3D model's second archive** ([2.0 GB](https://pid.geoscience.gov.au/dataset/ga/70174), index read, files not opened) holds much more, in WGS 84 / UTM zone 57S:
- horizon and fault surfaces as text meshes, in time and in depth, and the seafloor;
- the Australia–New Zealand and Australia–France treaty boundaries;
- a file for each seismic line, in time and depth. Their sizes fit about 2,030 values per shot, so they look like full sections, not pictures.

The useful surfaces and boundaries are about 27 MB, and can be fetched without the rest.

## What these reports test

- **Three answers to one question.** Seismic, gravity and magnetics each place the basement differently. In places the seismic basement falls outside the gravity result's 90% range. An answer must show all three, not pick one.
- **Time is not depth.** Sections are in two-way time. The velocity record gives four conversions. At 3 seconds below the seafloor they give **4,857 to 5,709 m**. We show the range.
- **A report can disagree with itself.** In Record 2011/42, Figure 8's axis says depth in km, and its caption says the basement was converted to travel time. That goes to the review list.
- **Totals differ.** The survey is 5,920 km in three records and 6,023 km in another. Table 2 adds up to 6,011 km. Both claims stay, with their sources.
- **A hole that doesn't reach.** DSDP 208 stops at 594 m, far above the deep targets. An answer must say so.
- **A table whose text is scrambled.** In Table 2, one column comes out of the PDF in the wrong place. Our reader has to get it right, and the lengths let code prove it.

**What they can't answer:** these records map the Australian side. Any statement about geology farther east needs other sources, and Explore must say so.

## Changes to the core

Today every place is a point, and a PDF's facts are kept only when they belong to one well.

| Change | Detail |
|---|---|
| **More than wells** | Survey, survey line, basin, surface and fault join well as things evidence can be about. A piece can be about several |
| **Place is a shape** | Point, line or area. UTM converted in code, and refused when the datum isn't stated |
| **Two-way time** | A vertical reference of its own, never shown as depth without naming the conversion |
| **Shot numbers** | A locator: line, and first and last shot. It turns a picture into a place |
| **Nature, for everything** | Measured, derived, interpreted or predicted. Today only log curves have it |
| **Country** | It is stored but not enforced. Add it to the access rule and the search filter, with tests |
| **Texas wording** | Moves from the agents' instructions and map text into the profile |

## Figures as evidence

Each figure is one piece: picture, caption, the text that mentions it, page and box.

1. **Find** it with the reader. The box never comes from a model.
2. **Name its kind:** seismic section, map, chart, diagram, log, photo.
3. **Pull what that kind has:**

| Kind | Also extracted | On the map |
|---|---|---|
| Seismic section | Line, shots, horizons, time or depth, exaggeration | Hung underground on its line |
| Map | Area, grid system, legend | Its outline; the picture laid flat when its grid can be read |
| Chart | Axes, units, series; values marked as read from a picture | Nothing, unless it is about a place |
| Diagram, workflow | Parts and labels | Nothing |

4. **Embed** a text description with the caption. Then test an image embedding beside it, and keep it only if it finds more.

**A seismic picture in a report is an interpretation.** It is never presented as the measurement.

## The map

Built once in the scene, then drawn by each engine. Leaflet and Mapbox draw the flat parts. Cesium draws all of it.

| New in the scene | Shows | Source |
|---|---|---|
| **Line** | The 23 survey lines, with shot numbers | Table 2 |
| **Section** | A seismic picture standing under its line, at the right shots | Figures with a line and shots |
| **Surface** | Seafloor, basement and horizons, each switched on or off | The 3D model |
| **Fault** | Fault surfaces and traces | The 3D model |
| **Area and boundary** | Basin outline, treaty boundaries | The 3D model |

- **Picking one opens its evidence:** page, figure and nature.
- **Three basements together,** each its own colour, with the gravity model's range drawn as a band.
- **Sea level is the top, not the ground.** The block needs a seafloor inside it.
- **Exaggeration.** The basins are 300 km wide and a few km deep, so true scale looks flat. The project's authors advise 5 times. The map states the figure on screen, and a control returns it to 1.
- **The scrubber** stays for things that happened: surveys and drilling. Geological age is a separate control, not a date.

## Order of work

| Step | Delivers | Done when |
|---|---|---|
| **1. Places that aren't wells** | Lines, areas, UTM, shot numbers, and the survey on the map | 23 lines and the drill hole are drawn from Table 2, each citing its page. Otway's results don't change |
| **2. Figures** | The five reports read, every figure found, named and searchable | "Show me sections across the deepest part" returns the right figures |
| **3. Sections underground** | Pictures hung on their lines in Cesium | Sections 302-03 and 302-10 cross where the lines cross, and their seafloors meet |
| **4. Surfaces and faults** | The 3D model's meshes | Basement matches the pictures at the crossings we check |
| **5. Answers** | A neutral explorer agent, nature, conflicts, ranges | Passes the question set against a text-only baseline. **Built; 67% against the old agent's 37%. The text-only comparison is still to do** |
| **6. Second install** | The same build with this profile | No core code changes |
| **7. Seismic** | The line files opened; an encoder only if it beats a baseline | Similar sections found better than by caption |

## Steps 1 to 3: what was checked

| Step | Result |
|---|---|
| **1** | 23 lines from Table 2 (Record 2010/03, page 11), the drill hole (page 8) and the gravity model's area are drawn, each citing its page. Until a steward approves a datum for the table's coordinates, 24 places stay off the map and the review list says why. Otway's tests still pass |
| **2** | 175 figures found and described. "Show me sections across the deepest part" puts page 58 of Record 2010/03 first: lines 302-19 and 302-20, which Record 2011/13 says cross near the thickest sediment |
| **3** | Sections 302-03 and 302-10 cross within 6 m of where their lines cross. Measured in the two pictures, their seafloors there are at 1,440 m and 1,442 m |

## Step 4: what was checked

Built on 2027-01-01 from Geoscience Australia's 3D model (91 text files, 27 MB; CC BY 4.0 in the catalogue, CC BY 2.5 Australia in the readme inside).

| Check | Result |
|---|---|
| **Basement against the yellow line printed in Record 2011/42** | 302-10: usually 124 m apart, and within 486 m at nine in ten of 166 places. 302-03: 120 m and 341 m, of 77 places. Neither leans shallow or deep by more than 27 m |
| **Seafloor at the drill hole** (DSDP 208) | 1,547 m in the model, 1,545 m in the hole's own record. So the model's depths are from sea level |
| **Placement** | 7 horizons and the faults are drawn. Versions that don't name a coordinate system stay off, and so do those in two-way time |

- **Places are compared only where the yellow line is clear:** 166 and 77 of 390 along each line. Why some places differ by hundreds of metres hasn't been looked into.
- **This isn't independent proof.** The model and the sections come from the same interpretation. It shows that we put both in the right place.
- **Two surfaces are drawn simpler than they are,** above 20,000 triangles: usually 3 to 5 m off, 62 to 76 m at worst, and slightly smaller at the edge. The basement is exact.
- **"Depths are from sea level" is a rule in the profile** (`surface_depths_from`), so those depths are marked as inferred. A steward should confirm it.
- **A datum alone doesn't place a grid.** A file without a named grid needs a rule that gives one, and there is no such rule yet.
- **Left out:** basin outlines and treaty boundaries (no stated system), values stored at the surfaces' points, and the gravity model's range as a band.
- **Untested:** whether Copilot passes a surface of up to 0.6 MB to the map.

## Steps 1 to 3: what to know

- **Search doesn't know what is deep.** It ranks by wording, so that first place is partly luck. The tool tells the agent to find the passage that names the lines, then search each line. That route finds the right sections; no live agent has tried it.
- **Few sections can be hung.** Of 54 found, 7 are placed on a line and 3 hang underground: 302-10 (to within 0.6 km), 302-03 (3.7 km) and 302-05 (3.4 km). Most of the rest are in two-way time, which needs an approved conversion. 302-20 in Record 2011/42 isn't placed, because its shot numbers were misread.
- **The pictures read a little shallow.** On 302-10 the seafloor measures 53 to 80 m above the report's own water depths at three shots.
- **A model describes figures but never reads their numbers.** It invented neat, evenly spaced ones. Numbers come from the text reader.

**Before this runs in Azure**

- **Looking at figures runs in the background** (deployed 2027-01-01, not yet run on a file in Azure). See below.
- **Files over about 50 MB.** PDFs are now sent as they are instead of as text in JSON, and the 110 MB report went through from Node. That still took 500 MB of memory, about what the function app has (512 MB), so it needs a larger instance or sending in parts. Copilot imports stop at 50 MB; the store doesn't.
- Whether Copilot passes pictures of 1 MB and more to the map is untested.

## Looking at figures in the background

1. **The import** reads the file, keeps each figure's picture and makes the text searchable. Figures are found by their captions.
2. **A wake-up on the ingest queue** starts the job. It looks at one figure at a time and saves each answer, then publishes the file again with what it learned.

- **One job at a time,** held by a lease on a small blob. It works in turns of five minutes. Private files go first, then the one that has waited longest.
- **Half of the model's allowance** (`FIGURE_TOKENS_PER_MINUTE`, set from the deployment's capacity), so people asking questions aren't slowed down.
- **If a service is down,** the file is put aside, and an hourly check starts it again. A figure that fails five times is given up and noted. One refused for what it contains is given up at once.
- **Deleting or sharing a file meanwhile** is safe: nothing is left of a deleted file, and a shared one carries on where the private one was.
- **At most 200 figures** in one file.
- **People can see it:** `list_documents`, `load_status` and search results say which files are still being looked at.
- **No new Azure service:** the same queue, storage and worker.

## Costs

- **Reading:** about 402 pages at about $0.01 each, so **about $4**, once. Every reading is kept.
- **Describing figures:** one small vision call each, well under $5 for all.
- **Steps 1 to 4 add no Azure service.** They run against the local store first.
- **Step 6** needs Basic search, about $74 a month while it exists, as in [plan-ingestion.md](plan-ingestion.md).

## Open

- No New Zealand data has been found with a confirmed licence.
- A geoscientist should check the questions and which answers count as right.
- Nobody has opened the seismic line files.
- 58 questions with expected answers were written by an AI from the five reports alone, without seeing this code. They stay in `local/` until a geoscientist has reviewed them.
