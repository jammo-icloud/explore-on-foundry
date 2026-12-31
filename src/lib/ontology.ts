/**
 * The demo's ontology interfaces, as plain data.
 *
 * - Location: something that sits somewhere, optionally at a moment (an earthquake),
 *   as a GeoJSON point plus a few display properties.
 * - TimeSeries: a variable measured over time for one entity (a well's monthly
 *   injection volume), as ISO dates and values in one unit.
 * - DepthSeries and FormationTop: what a well log says, by depth (see src/lib/figures.ts).
 *
 * Any tool can return these; show_map (src/lib/map.ts) bundles them for the map widget.
 * Later they can be backed by a Fabric IQ ontology without changing the shapes.
 *
 * Pure: no I/O.
 */

import { groundAt } from './ground';
import type { Box } from './documents';
import { rngFloat, rngFor } from './rng';
import type { Earthquake } from './usgs';
import { BASE, SEED, Well } from './wells';

export type Lon = number;
export type Lat = number;
/** [west, south, east, north] in degrees. */
export type BBox = [Lon, Lat, Lon, Lat];

export interface Location {
  id: string;
  kind: 'well' | 'earthquake';
  label: string;
  geometry: { type: 'Point'; coordinates: [Lon, Lat] };
  /** When it happened, for point-in-time entities (ISO 8601, UTC). */
  time?: string;
  properties: Record<string, string | number | boolean | null>;
}

export interface TimeSeries {
  id: string;
  entity_id: string;
  variable: string;
  unit: string;
  /** Oldest first. `t` is the start of the period (ISO date, UTC). */
  points: Array<{ t: string; v: number }>;
}

/**
 * A variable measured down a well (a log curve), by depth. While a log has no header giving the
 * curve's name and scale, `unit` and `scale` are null and `v` is the curve's position across its
 * track, 0 (left) to 1 (right). Written by scripts/digitize-log.py.
 */
export interface DepthSeries {
  id: string;
  entity_id: string;                 // the well
  variable: string;                  // 'GR', 'ILD', or 'track1_curve1' while unnamed
  unit: string | null;
  depth_ref: 'MD' | 'TVD';
  depth_unit: 'ft';
  scale: { min: number; max: number; log: boolean } | null;
  /** Shallowest first; v is null where the curve could not be read. */
  points: Array<{ d: number; v: number | null }>;
  source: { doc_id: string; page: number; box: Box; method: string; quality: { depth_residual_ft: number; flagged_rows: number } };
}

/** A formation top: where a formation begins in a well, as a log or a report gives it. */
export interface FormationTop {
  entity_id: string | null;          // the well, when the document is about one
  name: string;
  md_ft: number;
  subsea_ft: number | null;
  /** confirmed: the depth also appears in the reader's own text inside the figure. */
  source: { doc_id: string; page: number; box: Box; figure_id: string; method: 'vision' | 'digitizer'; confirmed: boolean };
}

/** The ground's height above sea level, when we have it. */
const ground = (lat: number, lon: number): Record<string, number> => { const m = groundAt(lat, lon); return m === null ? {} : { ground_m: m }; };

export function wellLocation(w: Well): Location {
  return {
    id: w.well_id,
    kind: 'well',
    label: w.well_id,
    geometry: { type: 'Point', coordinates: [w.longitude, w.latitude] },
    properties: {
      status: w.status,
      rate_bbl_per_day: w.injection_rate_bbl_per_day,
      permitted_bbl_per_day: w.permitted_bbl_per_day,
      pressure_psi: w.wellhead_pressure_psi,
      ...ground(w.latitude, w.longitude),
    },
  };
}

export function quakeLocation(q: Earthquake): Location | null {
  if (!q.occurred_at) return null;
  return {
    id: q.id,
    kind: 'earthquake',
    label: q.magnitude === null ? q.place : `M${q.magnitude.toFixed(1)} ${q.place}`,
    geometry: { type: 'Point', coordinates: [q.longitude, q.latitude] },
    time: q.occurred_at,
    properties: { magnitude: q.magnitude, depth_km: q.depth_km, place: q.place, ...(q.depth_set ? { depth_set: true } : {}), ...ground(q.latitude, q.longitude) },
  };
}

/**
 * The box around some locations, padded so points don't sit on the edge, and never
 * smaller than `minSpanDeg` (a single point still gets a sensible view).
 */
export function bboxOf(locs: ReadonlyArray<Location>, pad = 0.1, minSpanDeg = 0.05): BBox | null {
  if (!locs.length) return null;
  let [w, s, e, n] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const l of locs) {
    const [x, y] = l.geometry.coordinates;
    w = Math.min(w, x); e = Math.max(e, x); s = Math.min(s, y); n = Math.max(n, y);
  }
  const dx = Math.max(e - w, minSpanDeg), dy = Math.max(n - s, minSpanDeg);
  const cx = (w + e) / 2, cy = (s + n) / 2;
  const r = (v: number) => Math.round(v * 1e5) / 1e5;
  return [r(cx - (dx / 2) * (1 + 2 * pad)), r(cy - (dy / 2) * (1 + 2 * pad)), r(cx + (dx / 2) * (1 + 2 * pad)), r(cy + (dy / 2) * (1 + 2 * pad))];
}

/** First day of the month `back` months before `now`'s month, as YYYY-MM-01 (UTC). */
export function monthStart(now: Date, back: number): string {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1));
  return d.toISOString().slice(0, 10);
}

function daysIn(month: string): number {
  const d = new Date(month + 'T00:00:00Z');
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
}

/** The story well: its injection climbs over the history, so the map has something to show. */
export const RISING = 'SWD-014';

/**
 * Monthly injection volume for one well, oldest first, ending with the current month.
 *
 * Synthetic and deterministic: a month's value depends only on the seed, the well and
 * the month, so it doesn't change between calls. The current month uses the well's
 * current rate (after any actions), so a reduction shows up on the map.
 * - Wells generated as shut in or in maintenance stopped injecting at a seeded month.
 * - RISING climbs from about 40% to 100% of its rate, most of it in the last year.
 */
export function injectionHistory(well: Well, months: number, now: Date): TimeSeries {
  const base = BASE.find((b) => b.well_id === well.well_id)!;
  const r0 = rngFor(SEED, 'history', well.well_id);
  const historic = base.injection_rate_bbl_per_day > 0 ? base.injection_rate_bbl_per_day : Math.round(base.permitted_bbl_per_day * rngFloat(r0, 0.3, 0.6));
  const stoppedBack = base.status === 'injecting' ? -1 : Math.floor(rngFloat(r0, 3, 13));
  const points: TimeSeries['points'] = [];
  for (let back = months - 1; back >= 0; back--) {
    const t = monthStart(now, back);
    let rate: number;
    if (back === 0) rate = well.injection_rate_bbl_per_day;
    else if (back <= stoppedBack) rate = 0;
    else if (well.well_id === RISING) {
      const x = 1 - back / 24; // 0 two years ago, 1 now
      rate = historic * (0.4 + 0.6 * x ** 2.2) * rngFloat(rngFor(SEED, 'history', well.well_id, t), 0.96, 1.04);
    } else rate = historic * rngFloat(rngFor(SEED, 'history', well.well_id, t), 0.85, 1.1);
    points.push({ t, v: Math.round((rate * daysIn(t)) / 100) * 100 });
  }
  return { id: `${well.well_id}/injection_volume`, entity_id: well.well_id, variable: 'injection_volume', unit: 'bbl/month', points };
}
