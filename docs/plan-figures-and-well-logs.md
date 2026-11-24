# Plan: figures and well logs, 2026-11-20

Goal: a document's pictures become data, not just stray text. Every figure is found, named and described, with a citation. A well log becomes depth series and formation tops that an agent can check against a permit. Clean plots are redrawn from that data. This is the groundwork for geophysical calculations later.

Status: F3's offline spike has run on page 46: depth and tops work, curve tracing doesn't yet. Results are in plan-and-log.md, "F3 spike".

## What the test file shows

Page 46 of SWD-034's permit file (`5-56951_56947.pdf`) is a scanned log strip, 1693 × 2816 pt.
- **Tracks:** four. Track 4 has a logarithmic grid, probably resistivity.
- **Depth labels:** 13,500 to 13,900 ft, rotated in the depth columns, about 300 px per 100 ft at 110 dpi.
- **Formation tops:** marked with arrows and labels:

  | Formation | Measured depth (ft) | Subsea (ft) |
  |---|---|---|
  | Chester | 13,611 | −10,287 |
  | Mississippian Lower | 13,668 | −10,344 |
  | Woodford | 13,759 | −10,435 |
  | Devonian | 13,869 | −10,545 |

**It has no curve headers.** The page carries no curve names (GR, ILD, …) and no scale ranges. So the curves can be traced and placed in depth, but their values can't be put in units from this page alone. The header is usually on a separate page or in another file. The plan handles this: curves stay "unscaled" until a header supplies the scale.

The permitted interval starts at 13,900 ft, at the bottom of this strip, inside the Devonian and below the Woodford seal. Most of the interval (down to 15,150) lies below the page.

## Design rules (carried over from the text work)

- **Boxes come from the reader, never from a model.** A vision model may name and describe a figure. Any value it reports must also appear in Document Intelligence's text inside that figure's box, or it is marked `unconfirmed`.
- **Facts are checked where there is a reference.** A formation top can be checked against a second document or a public tops list, and the injection interval against the tops. Otherwise a fact is `unverified`, never quietly trusted.
- **Keep the raw reading.** Save each document's analyze result. Re-running the extractor or the figure step then costs nothing (this was step 5 of the extractor plan, deferred).
- **Cheap by default.** Use the smallest vision-capable deployment (the demo's `gpt-5.4-mini`), with one call per figure. Digitize curves offline first.

## Phases

### F1. Detect and keep figures (small, mostly reuse)
- **Request figures.** `analyzeLayout` adds `output=figures`. prebuilt-layout already returns `figures[]` (page, polygon, caption, the text spans inside) at no extra cost. The cropped images come from `GET …/analyzeResults/{id}/figures/{figureId}`.
- **Store them.**
  - Each crop goes to blob as `figures/{doc_id}/{figure_id}.png`.
  - The raw reading goes to `readings/{doc_id}.json`.
  - A `figures: FigureRecord[]` list goes on the `DocumentRecord`: id, page, box, caption, the text inside, and `kind: 'unclassified'`.
- **Selection marks.** Keep `selectionMarks` (form checkboxes) as facts where the label is known. W-14 pages have several.
- **Fallback detection.** The test is whether page 46 comes back as a figure. If the scan is one big figure, or none, fall back to treating a page with little paragraph text and dense lines as a figure.

### F2. Classify and describe (a vision call per figure)
- **One call per figure.** Send the crop and the text inside it to the vision model and get JSON back:
  - `kind` ∈ well_log, map, chart, diagram, table_image, signature_stamp, photo, other;
  - a two-to-four-sentence description;
  - `labels`: name/value pairs it can read.
- **The description becomes a search passage** with `kind: 'figure'` and the figure's box as its citation. "Where is the Woodford on SWD-034's log?" then finds page 46.
- **Labelled values become facts,** each confirmed against the OCR text inside the box. For logs these are formation tops (name, MD, subsea). For maps, the area-of-review radius.
- **Scale.** About 10–30 figures per permit file, so a few cents a file. Skip signature stamps after classifying them.

### F3. Digitize well logs (the real project; offline first)
- **Script.** `scripts/digitize-log.py`, Python with opencv and numpy in `local/venv`. It reads a crop or a rendered page (300 dpi) and does five things:
  1. **Depth calibration:** fit depth labels (from the OCR lines and their y positions) to pixel rows with a least-squares line. Report the residual. Refuse if there are fewer than three labels or the residual is over 2 ft.
  2. **Tracks:** split them by the long vertical grid lines, and detect linear or logarithmic grids from the line spacing.
  3. **Curves:** remove the grid (morphological filtering), then trace each curve row by row. Where curves cross, follow continuity, and flag ambiguous rows instead of guessing.
  4. **Tops:** take the horizontal marker lines with labels as tops, and cross-check them against F2's labels.
  5. **Output** (the format is described below).
- **A new ontology interface,** `DepthSeries`, next to `Location` and `TimeSeries` in `src/lib/ontology.ts`:

  ```ts
  interface DepthSeries {
    id: string; entity_id: string;            // well
    variable: string;                          // 'GR', 'ILD', or 'track2_curve1' when unnamed
    unit: string | null;                       // null while unscaled
    depth_ref: 'MD' | 'TVD'; depth_unit: 'ft';
    scale: { min: number; max: number; log: boolean } | null;
    points: Array<{ d: number; v: number }>;   // shallowest first; v in 0..1 while unscaled
    source: { doc_id: string; page: number; box: Box; method: string; quality: { depth_residual_ft: number; flagged_rows: number } };
  }
  ```

  Plus `FormationTop { entity_id, name, md_ft, subsea_ft, source }`.
- **Output.** `DepthSeries` JSON, plus an LAS 2.0 file (the standard digital log format) with the source page in the header and `~Other` notes saying it was digitized.
- **Checks.**
  - The tops must land within ±5 ft of their labels.
  - Hand-check about 20 curve points on page 46.
  - If the user can download a digital LAS for this or a nearby well by hand, compare the curve shapes.

### F4. Use it: redraw, query, check
- **Redraw.** A log viewer in the existing viewer (`viewer/`) and widget: clean tracks from the `DepthSeries`, with formation tops as lines and the permitted interval shaded. The scan's crop sits beside it for comparison.
- **Tools.**
  - `get_well_log(well_id)` returns the series, tops and citations.
  - `search_documents` already returns figure passages after F2.
- **Agent checks** (in `phase5-checks.mjs` and the scored questions):
  - Is the permitted injection interval inside the Devonian?
  - What seals it, and how thick? Woodford, 13,759 to 13,869 = 110 ft.
  - Does the permit's interval agree with the log's tops?

  Each answer must cite page 46 and the permit table.
- **Behind a gateway** these are ordinary reads.

### F5. Later: seismic and geophysics
- **Seismic.**
  - A scanned seismic *section* can be classified and described (F2).
  - Turning a raster section back into traces is research-grade, so we don't promise it.
  - Real seismic comes as SEG-Y. If the user gets any, ingest it directly as traces, a new interface.
  - The demo already has *seismicity* (USGS earthquakes) as `Location`. Tying events to formations by depth is a natural link.
- **Geophysics from logs, once curves are scaled:**
  - shale volume from GR;
  - porosity from density or sonic;
  - net injectable thickness;
  - fracture gradient against the permit's maximum pressure.

  These are good candidates for agent tools whose inputs are cited data and whose outputs are checked.

## Order and cost

| Step | Size | Azure cost | Needs |
|---|---|---|---|
| F1 | small | none extra (re-read about $0.46 for SWD-034) | Function redeploy |
| F2 | small–medium | cents a file | vision on the demo deployment |
| F3 | medium–large | none (offline) | Python, opencv in `local/venv` |
| F4 | medium | none | F1–F3 |
| F5 | open | — | data the user downloads |

**Suggested first slice: F3's spike, offline.** Calibrate depth on page 46 from its labels, extract the four tops, trace one track, and redraw it next to the crop. It needs no Azure and no running services, and it shows quickly whether the scan quality is good enough. Then do F1 and F2 together in one redeploy, re-importing SWD-034 once.

## Open questions for the user
1. Is there a header page (curve names and scales) for this log anywhere in the RRC record, or another log for this well? Without one, the curves stay unscaled.
2. Should LAS files go into the repo (`corpus/logs/`), or stay in `local/` like the PDFs?
3. Should the log viewer join the map widget (one MCP App), or be a separate widget?
