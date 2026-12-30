# Plan: screen_wells, a formula over the whole dataset (sketch, 2026-12-04)

Goal: the customer asks "where could we take more water?" and gets a ranked list of wells, a map of them, and the reasons for each well's score. The calculation runs in code, not in the model, so the same question on the same data gives the same answer, and every number can be traced.

Status: a sketch. Nothing is built. Cowork calling this tool is a future proof point, not part of this plan.

## The idea

- **A formula is code, with a name and a version** (`headroom-v1`). The model picks a formula and an area. It doesn't write the maths.
- **The tool returns its working.** Each well's terms, the inputs behind them, where each input came from, and why any well was left out.
- **It only reads.** A screen ranks wells. Changing a well is still an operator-agent action, behind a Foundry approval.
- **It runs where the data is:** the same MCP server on the customer's Function app, against their tables, their index and the saved USGS copy.

## The tool

`screen_wells`, read-only, in the `copilot` profile and on the Explore advisor.

| Input | Type | Default | Notes |
|---|---|---|---|
| `formula` | string | `headroom-v1` | One of the registered formulas. Unknown names list the ones that exist |
| `latitude`, `longitude`, `radius_km` | numbers | the whole fleet | Area to screen, radius 1 to 100 km |
| `top` | integer | 10 | 1 to 25, so the result fits one `show_map` call |
| `params` | object | the formula's defaults | Only the parameters the formula declares, each with bounds (below) |

Result, kept small, because Foundry hands the whole result to the model:

```json
{
  "formula": "headroom-v1", "version": 1, "as_of": "2026-12-04T15:00:00Z",
  "area": { "latitude": 31.4, "longitude": -103.5, "radius_km": 40 },
  "params": { "quake_km": 15, "quake_days": 365, "gate_magnitude": 3.0 },
  "screened": 61, "ranked": 38, "excluded": { "maintenance": 4, "recent_m3": 12, "permit_mismatch": 7 },
  "wells": [
    { "rank": 1, "well_id": "SWD-…", "score": 0, "spare_bbl_per_day": 0,
      "terms": { "headroom": 0, "pressure_margin": 0, "seismic_quiet": 0, "paperwork": 0 },
      "notes": ["max pressure unverified (W-14 …, p. …)"] }
  ],
  "map": { "well_ids": "SWD-…, SWD-…", "latitude": 31.4, "longitude": -103.5, "radius_km": 40 }
}
```

The zeros are placeholders. `map` is exactly what `show_map` takes, so the agent draws the result in one more call.

## Example formula: `headroom-v1`

The question it answers: **which injecting wells have spare permitted capacity, room under their pressure limit, a quiet neighbourhood, and paperwork we can trust?**

### Gates: a well is left out, with the reason, if

1. its status is `maintenance` (shut-in wells stay in: they may be the biggest opportunity);
2. an earthquake of magnitude `gate_magnitude` or more (default 3.0) happened within `quake_km` (15) in the last `quake_days` (365);
3. an imported W-14 shows a **mismatch** with the regulator on permitted volume or maximum pressure. That's a question for the regulatory team, not an opportunity.

These thresholds are the demo's own, not RRC rules, and the result says so.

### Terms, each 0 to 1

| Term | Formula | Inputs, and where they come from |
|---|---|---|
| **Headroom** `H` | (permitted − current) ÷ permitted, clamped to 0..1 | `permitted_bbl_per_day` (RRC, real); `injection_rate_bbl_per_day` (synthetic in the demo, the customer's SCADA in real use) |
| **Pressure margin** `P` | 1 − wellhead ÷ max injection pressure, clamped to 0..1. With no max on record: 0.5, and a note | `wellhead_pressure_psi` (synthetic); `max_injection_pressure_psi` (RRC) |
| **Seismic quiet** `S` | 1 − min(1, n ÷ 5), where n = earthquakes of M2.0+ within `quake_km` in `quake_days` | USGS, the saved copy |
| **Paperwork** `D` | 1 if the W-14's volume and pressure are both verified; 0.5 if a W-14 is imported but either is unverified; 0.25 if no W-14 is imported | `get_document` facts and their status |

### Score

```
score = round(100 × H × (0.4·P + 0.4·S + 0.2·D))
spare_bbl_per_day = permitted − current
```

Headroom multiplies everything else: a well with no spare capacity isn't an opportunity, however quiet it is. Ties go to the larger `spare_bbl_per_day`.

### Parameters the caller may change

| Parameter | Default | Bounds |
|---|---|---|
| `quake_km` | 15 | 5 to 50 |
| `quake_days` | 365 | 30 to 1,825 |
| `gate_magnitude` | 3.0 | 2.0 to 4.5 |

The weights (0.4, 0.4, 0.2) aren't parameters. Changing them makes `headroom-v2`, so a score always means one thing.

### Limits worth saying out loud

- In the demo, current rates and wellhead pressures are synthetic (`src/lib/wells.ts`). The formula is real, and the ranking is only as real as those inputs. A customer's data replaces them.
- Earthquake counts don't account for depth, faults or injection timing. This is a screen to decide where to look, not a seismic hazard study.
- `S` uses a fixed radius. A distance-weighted version would be `headroom-v2`.

## How it fits the code

| Piece | File | Notes |
|---|---|---|
| Formula registry and maths | `src/lib/screen.ts` (new) | Pure: wells, quakes and permit facts in, ranked result out. Each formula: `{ id, version, params schema, gates, terms, score }` |
| Tool | `src/mcp/screen.ts` (new) | Loads wells (`BASE` plus the action log), one search of the saved USGS copy over the area's box (`searchEarthquakes`), and permit facts (`listRecords`), then calls the pure function |
| Profile | `src/mcp/server.ts` | Add `screen_wells` to `PROFILES.copilot` |
| Advisor | `agents/explore-advisor.instructions.md` | One line: for "which wells…" ranking questions, use `screen_wells` and name the formula |
| Copilot skill | `copilot/appPackage/skills/well-screening/` | When to screen, how to show the result: formula and version, the top wells with spare capacity and their weakest term, exclusions in one line, then `show_map` with `map`. Never phrase a rank as an instruction to act |
| Tests | `test/screen.test.ts` | Fixed wells, quakes and facts: gates, each term at its edges, ties, parameter bounds, the 25-well cap |
| Question set | `evals/screen.json` | "Where could we take more water near Pecos?", "Why isn't SWD-014 on the list?", "Rank with M2.5 as the gate" |

## Several maps

One `show_map` call draws one map. For "show me the top wells in each area", the agent calls `screen_wells` once per area, and `show_map` once per result. Whether Copilot shows several widgets in one answer is untested (see plan-and-log.md). If it doesn't, a single map of all the areas with a larger radius is the fallback.

## Later

- **Formulas the customer owns.** Stored in their own table, proposed in chat, and live only after a Foundry approval, like a well action. Each one is versioned, and every result names its version. Scheduled checks against a threshold build on this: see [plan-future-state.md](plan-future-state.md).
- **Cowork.** A long research task ("screen every area weekly and tell me what changed") would call this same tool. That's the future proof point, and nothing here depends on it.
