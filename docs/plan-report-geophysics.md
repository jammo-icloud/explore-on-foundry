# Plan: reports for a geophysicist, 2026-12-31

Goal: a report a geophysicist can use, which means one that says how good its data is before it says anything else. This covers what they need, what our data can honestly support, and what is built in `src/report/geophysics`.

**In short**
- A geophysicist checks the data before the conclusion. Our reports gave neither the checks nor the uncertainty.
- We can now give, for any disposal well: a data-quality table, earthquakes over time, a depth section against the injection interval, a b-value when there are enough events, and the largest events. For logs: a header check, a curve-quality table, curves at true scale, and formation tops.
- We can't say what caused an earthquake, whether a fault could slip, or what the pressure is. We have no faults, stress, pressure or real injection history. The pieces say so, or refuse.
- **Found in our own data:** 12% of the catalog's events (1,161 of 9,707) have exactly the same depth, 6.0999 km. The M5.0 of 15 February 2025 is one of them. Those depths are probably set by the locating program, not measured. Our map and reports have been showing them as real.

How each statement below is known: **[R]** read in the source; **[S]** seen only in a search engine's extract of the source, so check before relying on it; **[I]** inferred by us, not read.

## Three readers

"Geophysicist" covers three jobs. A report should know which one it is for.

### 1. Induced seismicity: is this well a problem?

**Decides:** permit, limit or refuse a disposal well; cut rates or shut in after an event; what to monitor.

**Expects**
- Every past event in a set circle, not a selection. Texas asks applicants for USGS's events within 100 square miles, a 9.08 km radius [R, [16 TAC §3.9(3)(B)](https://www.law.cornell.edu/regulations/texas/16-Tex-Admin-Code-SS-3-9)]. The Railroad Commission's guidance uses 25 km for deep wells, and looks at the largest magnitude and the number of M3.0 and up [S, [Seismicity Review](https://www.rrc.texas.gov/oil-and-gas/applications-and-permits/injection-storage-permits/oil-and-gas-waste-disposal/injection-disposal-permit-procedures/seismicity-review/)].
- For harder cases: logs, cross-sections, structure maps and a pressure-front calculation. The triggers include complex geology, nearby basement, faults that carry fluid, and past earthquakes [R, §3.9(3)(C)].
- Timing, location and injection practice side by side. The usual test is Davis and Frohlich's seven questions: background seismicity, timing, distance and depth, and injection practice [S, [National Research Council 2013](https://www.nationalacademies.org/read/13355/chapter/9)].
- Magnitude over time beside injection, a depth section with formations, a map with faults, and magnitude-frequency [I, from the studies' titles and abstracts].

**Checks first**

| Check | Why |
|---|---|
| Magnitude type | A local magnitude (ML) and a moment magnitude (Mw) are different scales. A 2026 study is about how they relate for small Delaware Basin events [R, [USGS abstract](https://www.usgs.gov/publications/moment-magnitude-small-earthquakes-delaware-basin-west-texas-and-southeast-new-mexico)] |
| Completeness | Below some magnitude the network misses events, so more events can mean more stations. TexNet took Texas from 2.7 to below 1.5 [R, [Savvaidis et al. 2019](https://www.beg.utexas.edu/files/texnet-cisr/pubs/Savvaidis%20et%20al%20TexNet%20Network%20SRL-2018350.1.pdf)] |
| Depth error | With all TexNet stations, under 3 km in depth and about 1.5 km across [R, same, p. 10]. Around one station, absolute errors reached 5 km in depth and 4 km across [R, [Lomax and Savvaidis 2019](https://www.beg.utexas.edu/files/texnet-cisr/pubs/Lomax_and_Savvaidis-2019-Journal_of_Geophysical_Research__Solid_Earth.pdf)] |
| Set depths | USGS calls depth the least certain value, and says a set depth is used when data can't fix one [R, [ComCat terms](https://earthquake.usgs.gov/data/comcat/data-eventterms.php)] |
| Depth datum | It may be the geoid, sea level or the stations' average height, by network [R, [USGS](https://www.usgs.gov/faqs/what-reference-datum-used-earthquake-depths)]. Wells are measured from the drill floor or ground. SWD-034's floor is 3,324 ft, about 1 km, above sea level, so the mismatch is as big as a formation |
| Station coverage | A gap over 180° between stations usually means a poor location [R, ComCat terms] |

**Distrusts:** a count of hand-picked events; "rate rose" with no completeness; an event placed in a formation without its depth error; injection and earthquakes on one chart with two scales; "caused by" from timing alone [I]. Experts disagree on this basin: one study blames mostly shallow injection, others deep injection or fracturing [S, [Zhai et al. 2021](https://pmc.ncbi.nlm.nih.gov/articles/PMC8157934)]. Lomax and Savvaidis thought fracturing likelier than disposal for some events [R].

### 2. Logs and petrophysics: what is the rock, and can I trust the log?

**Decides:** where the injection zone and its seal are; porosity and net thickness; whether a log needs running again.

**Expects** (Norway's [Blue Book](https://www.sodir.no/globalassets/1-sodir/regelverk/forskrifter/en/b_og_b_digital_rapportering_e.pdf), v16.1, is the clearest public standard we found)
- Depth from the drill floor or kelly bushing, with that point's height above sea level. Both are mandatory [R, §1.5].
- The original step, units and curve names, and a stated missing-value number, -999.25 [R, §1.5].
- For an interpretation: the input curves, corrections, parameters and method, delivered with the results [R, §4.1].
- Measured and true vertical depth, and what is needed to convert between them [R, §4.3.1].
- A graphic log at a stated scale [R, §4.1.3]. The usual ones are gamma ray 0 to 150, resistivity 0.2 to 2000 on a log scale, and neutron running right to left [I, common practice].

**Checks first:** depth reference; step and gaps; units; missing-value numbers left in as data; hole size and mud; whether curves are matched in depth [R for the first four, I for the rest]. An LAS file must give start, stop, step and missing value [R, [Kansas Geological Survey](https://www.kgs.ku.edu/software/DEWL/HELP/pc_read/index.html)].

**Distrusts:** curves stretched to fill the page with no scale; porosity with no matrix or fluid values; a "seal" claimed from thickness alone; tops with no datum [I].

### 3. Seismic interpretation: what is the structure?

**Decides:** where faults and horizons are, how deep, and how sure.

**Expects:** maps in time and depth, sections, well ties, and a velocity model. The [SPE/AAPG/WPC/SPEE/SEG guidelines](https://www.spe.org/industry/docs/PRMS_Guidelines_Nov2011.pdf) list the main errors: position, interpretation, and time-to-depth conversion. Away from wells, depth error is generally tens to hundreds of metres [R, §3.3.1]. Typical resolution is 12.5 to 50 m across and 8 to 40 m down [R, §3.2.1].

**Checks first:** polarity, stated in words, because two opposite conventions are in use [R, [Agile](https://agilescientific.com/blog/2012/4/5/polarity-cartoons.html)]; phase, datum, replacement velocity, vertical exaggeration, and the tie to a well [I].

**We have no seismic data,** so we build nothing for this reader. A report should say so rather than show a sketch.

## What we have, can compute, or lack

| Need | Now | What would close it |
|---|---|---|
| All events in the 9.08 km circle | **Built.** Any radius | Reports must cite an area, not only single events (see "Hook") |
| Magnitude over time, running count | **Built,** counted from completeness up | — |
| Injection beside it | **Built,** on its own axis. The history is **synthetic**, so it can't be compared with real earthquakes | Real monthly volumes and pressures (RRC Form H-10), loaded by hand; other operators' wells too |
| Depth against the interval | **Built,** at one scale, with the error drawn | Each event's own depth error and datum; relocated events; ground height at each well |
| Completeness and b-value | **Built,** or refused below 200 events | A catalog below M1.5. Ours stops there, close to where it is fullest |
| Each event's location error, stations and gap | **Lack.** USGS publishes them; our copy drops or doesn't request them | Small change to `usgs.ts` (see "Hook") |
| Aftershocks separated | **Lack.** Said on each figure | A declustering method a seismologist picks |
| Log quality, header check | **Built** | Caliper, repeat section and the service company's report, for washouts and tool faults |
| Curves at true scale, with tops | **Built.** Common curves get their usual scale | Directional survey, for vertical depth |
| Porosity, shale volume, net thickness | Could compute. **Not built** | A petrophysicist's choice of parameters, zone by zone. Without it the numbers look right and mean little |
| Faults | **Lack** | A published fault map (with its licence), or seismic |
| **Pore pressure** | **Can't.** | Bottom-hole pressures, permeability, thickness, real volumes for every nearby well, and a flow model |
| **Fault slip** | **Can't.** | Fault strike and dip, stress directions and sizes, pore pressure |
| **What caused an earthquake** | **Can't, and shouldn't from this data.** The best we can do is lay out timing, distance and depth, with their errors | All of the above, and a specialist's judgement |
| Ground shaking, hazard | **Can't** | A shaking model, site conditions, long-run rates |
| Structure, velocity, reflection sections | **Lack** | SEG-Y with its processing report, and checkshots |

## What is built

`src/report/geophysics`. Pure functions: data in, a figure, a table or a **refusal** out. Each carries method, units, uncertainty and sources. Tests: `test/report-geophysics.test.ts`.

| Function | Gives |
|---|---|
| `catalogQuality` | A table to read first: area, dates, magnitude types, completeness, reviewed count, set depths, datum, what's missing |
| `timeline` | Three charts on one time scale: magnitude, running count, injection. Synthetic injection says so inside the picture |
| `depthSection` | Distance against depth with the interval shaded, a depth histogram, and the published error drawn to scale. Set depths are counted, not drawn |
| `frequencyFigure` | b-value with completeness, or the reason there isn't one |
| `largest` | The ten largest events |
| `logHeader`, `logQuality` | What the file says about itself, checked against its data; gaps, impossible readings, leftover missing-value numbers |
| `logPlot` | Up to four curves at a standard depth scale such as 1:500 |
| `topsColumn`, `topsTable` | Tops and the interval to scale; thickness; whether all depths start from one point |

**Choices a geophysicist should check**
- **Completeness:** the fullest 0.1 bin plus 0.2, then raised until b is steady over the next 0.5. **b:** maximum likelihood with a half-bin correction. **Error:** Shi and Bolt. All as set out in [SeismoStats](https://arxiv.org/html/2511.04521), §3 [R].
- **At least 200 events** above completeness for a b-value. This is our number. Published advice is stricter for comparing two b-values, and says Shi and Bolt's error is too small [R in part, [Marzocchi et al. 2020](https://academic.oup.com/gji/article/220/3/1845/5643912)]. So we give one b-value, never a change in b.
- **A set depth** is 5, 10 or 33 km, or any exact depth held by 3% of the catalog. The 3% is ours. In today's copy only 6.0999 km passes; the next most common has 1.3%. It misses smaller pile-ups, such as a flat row near 1.9 km.
- **Depth error drawn:** 3 km, from TexNet's 2017-18 figures, not these events' own.

## Two samples

Drawn from data on hand and checked by eye, in both the SVG and the PNG that older Word shows. The files are not in the repo: the catalog copy is local.

1. **Earthquakes near SWD-087:** real USGS events, real permitted interval (2,700 to 4,630 ft). 1,532 events in two years, 37 of M3 and up, the largest M5.0. Complete from about M1.8; b = 1.12 ± 0.04 from 791 events. 221 have the set depth and aren't drawn. Most of the rest are deeper than the interval by more than the 3 km error, but the datums differ and this shows no cause. The injection panel is synthetic. SWD-014 has 10 events and gets no b-value. SWD-034 has none, and its report says so.
2. **Tops and logs:** SWD-034's four real tops. The interval starts 31 ft into the Devonian, under 110 ft of Woodford. All four tops agree on one starting height, 3,324 ft. **The curve figures use an invented well, Heron 1.** The real Otway logs aren't on this machine, so real curves are still untested.

## Hook: what the report needs to wire this in

1. **A citation for an area,** in `sources.ts`: `earthquakes near SWD-014, 9.08 km`. Its text is the count, dates, largest magnitude and completeness, so numbers in a finding can be checked against it. `Ports` gains `catalog(): Promise<Catalog>`, the saved copy. **Without this, don't draw the statistics:** a chart of the 25 events a finding may cite would mislead.
2. **Two new blocks in `model.ts`:** `tables` (title, caption, columns, rows, cites) and `refusals` (title, why, needs), and `method`, `units` and `uncertainty` on `Figure`. The four renderers print them. `exhibit.ts` has the shapes.
3. **In `build.ts`, `figures()`:** for each cited area, `around(catalog, well)`, then `catalogQuality`, `timeline`, `depthSection`, `frequencyFigure`, `largest`, in that order. For each cited log, `logHeader` and `logQuality` before the curves, and `logPlot` in place of `logTracks`. For a permit with confirmed tops, `topsColumn` and `topsTable`: the present `interval()` draws SWD-034's four tops on top of each other, with no names.
4. **In `usgs.ts`:** keep `nst`, `gap`, `dmin`, `rms` and `net` from the feed we already get. `horizontalError`, `depthError` and `magError` are in USGS's CSV format, which is the same request with `format=csv` [S].
5. **Done (2026-12-31).** Set depths are marked in the map, reports and answers (`src/lib/depths.ts`), and depths are taken as from sea level. `depthSection` puts the interval on the same level, using the ground heights in `data/ground.json`.

## For a practising geophysicist

1. Is 6.0999 km TexNet's starting depth, and what is the row near 1.9 km? What datum do its depths use?
2. What is the fewest events you would accept for a b-value, and would you want aftershocks removed first?
3. For a deep well, is 25 km the circle you'd use, and over how many years?
4. Which would you want first: real injection volumes, faults, or relocated events?
5. Would you use porosity or shale volume from a tool like this, and who must sign off the parameters?
6. Which page of a report do you turn to first, and what makes you put it down?

## Not read

Sites that refused our reader, or files too large for it: the GWPC's 2021 induced-seismicity guide, the National Research Council chapter, Zhai et al., the SEG and AAPG wikis, PetroWiki and Australia's data-submission guideline. We did not fetch the Railroad Commission's pages, because its policy doesn't allow robots; someone should read its Seismicity Review page and current score sheet by hand. We found no SPWLA report standard.

**When wiring the figures in:** the PNG font in `raster.ts` is wider than Helvetica (6 points a character at size 9) and prints `±` as `?`. Check labels for overlap in Word.
