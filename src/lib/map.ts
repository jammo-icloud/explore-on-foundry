/**
 * show_map: the agent decides what goes on the map; this builds the payload.
 *
 * The result has two parts (see src/functions/map.ts):
 * - a short text summary, which is what the model reads (it is billed in tokens);
 * - the full MapView as structured content, which is what the map widget draws:
 *   locations, the box around them, the time span, a starting window and the series.
 *
 * Pure apart from the injected earthquake search, so it is testable offline.
 */

import { BBox, bboxOf, injectionHistory, Location, monthStart, quakeLocation, TimeSeries, wellLocation } from './ontology';
import { InputError, searchEarthquakes } from './usgs';
import { Action, getWell, MAX_NEAR_KM, normaliseWellId, Well, wellsNear } from './wells';

export const MAP_WIDGET_URI = 'ui://explore/map.html';
export const MAX_MONTHS = 24;
export const MAX_WELLS = 100;
/** Earthquakes drawn at most. Past this the smallest are left out, and the map and the summary say so. */
export const MAX_QUAKES = 500;
/** Series are sent for at most this many wells (nearest first), to keep the payload small. */
export const MAX_SERIES = 60;

export interface MapsAccess {
  auth: 'sas';
  token: string;
  expires_at: string;
}

export interface PlacedWell { entity: string; name: string; wgs84: [number, number]; crs: string; status: string; basis: string; accuracy_m?: number }

export interface MapView {
  kind: 'explore.map_view';
  version: 1;
  /** 'subsurface': wells from the company's own files. No injection, earthquakes or timeline. */
  about?: 'subsurface';
  title: string;
  generated_at: string;
  bbox: BBox | null;
  /** The whole period the data covers. */
  time_extent: [string, string];
  /** Where the scrubber starts: the last three months, or the whole period if its earthquakes are all older. */
  window: [string, string];
  focus: string | null;
  query: { months: number; min_magnitude: number; radius_km: number; center: [number, number] };
  features: Location[];
  series: TimeSeries[];
  summary: {
    wells: number;
    injecting: number;
    /** Drawn on the map. */
    earthquakes: number;
    /** Matching the question; more than `earthquakes` when the smallest were left out. */
    earthquakes_matching: number;
    /** The smallest magnitude drawn, when some were left out. Null when all are drawn. */
    drawn_from_magnitude: number | null;
    largest: { id: string; label: string; time: string } | null;
    focus_change_pct: number | null;
  };
  /** How the widget authenticates to Azure Maps. Null when the server has no Maps account. */
  maps: MapsAccess | null;
  /** The chosen engine's own short-lived token, when it needs one (Mapbox). Set by map_data only. */
  engine_access?: { token: string; expires_at: string } | null;
  sources: string[];
}

type Search = typeof searchEarthquakes;

function num(v: unknown, name: string, lo: number, hi: number, dflt?: number): number | undefined {
  if (v === undefined || v === null || v === '') return dflt;
  const n = Number(v);
  if (!Number.isFinite(n) || n < lo || n > hi) throw new InputError(`${name} must be between ${lo} and ${hi}`);
  return n;
}

function ids(v: unknown): string[] {
  if (v === undefined || v === null || v === '') return [];
  const list = (Array.isArray(v) ? v : String(v).split(/[,\s]+/)).filter((x) => String(x).trim());
  if (list.length > 25) throw new InputError('well_ids takes at most 25 wells');
  return [...new Set(list.map(normaliseWellId))];
}

function km(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const r = (d: number) => (d * Math.PI) / 180;
  const a = Math.sin(r(lat2 - lat1) / 2) ** 2 + Math.cos(r(lat1)) * Math.cos(r(lat2)) * Math.sin(r(lon2 - lon1) / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(a));
}

/**
 * At most `max` earthquakes, the largest. The cut falls between two magnitudes, never inside one:
 * the search returns newest first, so cutting inside one would keep its recent events and drop its
 * old ones, and the timeline would show a rise that never happened.
 */
export function largestQuakes(all: Location[], max = MAX_QUAKES): Location[] {
  if (all.length <= max) return all;
  const mag = (q: Location) => Number(q.properties.magnitude ?? -9);
  const sorted = [...all].sort((a, b) => mag(b) - mag(a));
  const kept = sorted.filter((q) => mag(q) > mag(sorted[max]));
  return kept.length ? kept : sorted.slice(0, max);
}

export async function buildMapView(
  raw: Record<string, unknown>,
  actions: ReadonlyArray<Action>,
  deps: { search?: Search; now?: Date; maps?: MapsAccess | null } = {},
): Promise<MapView> {
  const now = deps.now ?? new Date();
  const search = deps.search ?? searchEarthquakes;
  const months = num(raw.months, 'months', 1, MAX_MONTHS, 12)!;
  const minMag = num(raw.min_magnitude, 'min_magnitude', 0, 9, 2)!;
  const focus = raw.focus_well ? normaliseWellId(raw.focus_well) : null;
  const named = ids(raw.well_ids);
  let lat = num(raw.latitude, 'latitude', -90, 90);
  let lon = num(raw.longitude, 'longitude', -180, 180);
  const radius = num(raw.radius_km, 'radius_km', 1, MAX_NEAR_KM, 25)!;
  if ((lat === undefined) !== (lon === undefined)) throw new InputError('latitude and longitude go together');

  // Where: a point and radius, named wells, or the focus well.
  let wells: Well[];
  if (lat !== undefined) {
    wells = wellsNear({ latitude: lat, longitude: lon, radius_km: radius, limit: MAX_WELLS }, actions).wells.map((w) => getWell(w.well_id, actions));
    for (const id of named) if (!wells.some((w) => w.well_id === id)) wells.push(getWell(id, actions));
  } else if (named.length || focus) {
    wells = (named.length ? named : [focus!]).map((id) => getWell(id, actions));
    lat = wells.reduce((s, w) => s + w.latitude, 0) / wells.length;
    lon = wells.reduce((s, w) => s + w.longitude, 0) / wells.length;
    if (!named.length) wells = wellsNear({ latitude: lat, longitude: lon, radius_km: radius, limit: MAX_WELLS }, actions).wells.map((w) => getWell(w.well_id, actions));
  } else {
    throw new InputError('give latitude and longitude, or well_ids, or focus_well');
  }
  if (focus && !wells.some((w) => w.well_id === focus)) wells.push(getWell(focus, actions));

  // When: the last `months` months, through now.
  const start = monthStart(now, months - 1);
  const days = Math.min(Math.ceil((now.getTime() - Date.parse(start + 'T00:00:00Z')) / 86_400_000) + 1, MAX_MONTHS * 31);
  const quakeRadius = named.length && raw.latitude === undefined
    ? Math.min(Math.max(...wells.map((w) => km(lat!, lon!, w.latitude, w.longitude))) + radius, MAX_NEAR_KM)
    : radius;
  // Every match, from the saved copy: the search's own limit keeps the newest, which empties the early months.
  const ALL = Number.MAX_SAFE_INTEGER;
  const found = await search(
    { latitude: lat, longitude: lon, radius_km: Math.round(quakeRadius), days, min_magnitude: minMag, limit: ALL },
    undefined,
    now,
    { maxDays: MAX_MONTHS * 31, maxResults: ALL },
  );
  const matching = found.earthquakes.map(quakeLocation).filter((q): q is Location => q !== null && q.time! >= start);
  const quakes = largestQuakes(matching);

  const wellLocs = wells.map(wellLocation);
  const byDistance = [...wells].sort((a, b) => km(lat!, lon!, a.latitude, a.longitude) - km(lat!, lon!, b.latitude, b.longitude));
  const seriesWells = [...(focus ? [wells.find((w) => w.well_id === focus)!] : []), ...byDistance.filter((w) => w.well_id !== focus)].slice(0, MAX_SERIES);
  const series = seriesWells.map((w) => injectionHistory(w, months, now));

  const largest = quakes.reduce<Location | null>((m, q) => (Number(q.properties.magnitude ?? -9) > Number(m?.properties.magnitude ?? -9) ? q : m), null);
  const focusSeries = focus ? series.find((s) => s.entity_id === focus) : undefined;
  const firstV = focusSeries?.points[0]?.v ?? 0;
  const lastV = focusSeries?.points[focusSeries.points.length - 2]?.v ?? 0; // last full month
  const recent = monthStart(now, Math.min(2, months - 1));
  const windowStart = quakes.length && !quakes.some((q) => q.time! >= recent) ? start : recent;

  return {
    kind: 'explore.map_view',
    version: 1,
    title: String(raw.title ?? '').trim().slice(0, 120) || (focus ? `${focus}: injection and earthquakes` : 'Wells and earthquakes'),
    generated_at: now.toISOString(),
    bbox: bboxOf([...wellLocs, ...quakes]),
    time_extent: [start + 'T00:00:00Z', now.toISOString()],
    window: [windowStart + 'T00:00:00Z', now.toISOString()],
    focus,
    query: { months, min_magnitude: minMag, radius_km: Math.round(quakeRadius), center: [Math.round(lon! * 1e4) / 1e4, Math.round(lat! * 1e4) / 1e4] },
    features: [...wellLocs, ...quakes],
    series,
    summary: {
      wells: wells.length,
      injecting: wells.filter((w) => w.status === 'injecting').length,
      earthquakes: quakes.length,
      earthquakes_matching: matching.length,
      drawn_from_magnitude: quakes.length < matching.length ? Math.min(...quakes.map((q) => Number(q.properties.magnitude))) : null,
      largest: largest ? { id: largest.id, label: largest.label, time: largest.time! } : null,
      focus_change_pct: focusSeries && firstV > 0 ? Math.round(((lastV - firstV) / firstV) * 100) : null,
    },
    maps: deps.maps ?? null,
    sources: [
      'USGS Earthquake Hazards Program (FDSN event service), copied at most once a day',
      'Wells: real RRC locations, fictional operator; injection history synthetic',
    ],
  };
}

/** The wells in the subsurface files. Only wells whose location is established reach this. */
export function subsurfaceMap(placed: PlacedWell[], unplaced: number, title: unknown, maps: MapsAccess | null, now = new Date()): MapView {
  const features: Location[] = placed.map((w) => ({
    id: w.entity, kind: 'well', label: w.name, geometry: { type: 'Point', coordinates: w.wgs84 }, properties: { source_crs: w.crs, location_status: w.status, basis: w.basis, accuracy_m: w.accuracy_m ?? null },
  }));
  const extent: [string, string] = [monthStart(now, 1) + 'T00:00:00Z', now.toISOString()];
  return {
    kind: 'explore.map_view', version: 1, about: 'subsurface', title: String(title ?? '').trim().slice(0, 120) || 'Wells in the subsurface files', generated_at: now.toISOString(),
    bbox: bboxOf(features), time_extent: extent, window: extent, focus: null, query: { months: 0, min_magnitude: 0, radius_km: 0, center: features[0]?.geometry.coordinates ?? [0, 0] },
    features, series: [], maps,
    summary: { wells: features.length, injecting: 0, earthquakes: 0, earthquakes_matching: 0, drawn_from_magnitude: null, largest: null, focus_change_pct: null },
    sources: ['Locations as stated in the company\'s own files, in WGS 84', ...(unplaced ? [`${unplaced} more wells have no established location and are not shown`] : [])],
  };
}
export function summariseSubsurface(v: MapView, unplaced: Array<{ name: string; reason: string }>): string {
  const why = new Map<string, string[]>();
  for (const u of unplaced) why.set(u.reason, [...(why.get(u.reason) ?? []), u.name]);
  return [`Map shown to the user: "${v.title}", ${v.summary.wells} wells.`, ...[...why].map(([r, n]) => `Left off the map (${n.length}): ${n.slice(0, 5).join(', ')}${n.length > 5 ? '…' : ''}: ${r}.`)].join('\n');
}

/** What the model reads: a few lines, never the payload. */
export function summarise(v: MapView): string {
  const s = v.summary;
  const lines = [
    `Map shown to the user: "${v.title}".`,
    `${s.wells} wells (${s.injecting} injecting) and ${s.earthquakes_matching} earthquakes of M${v.query.min_magnitude} or more within ${v.query.radius_km} km, ${v.time_extent[0].slice(0, 10)} to ${v.time_extent[1].slice(0, 10)}.`,
    s.largest ? `Largest: ${s.largest.label} on ${s.largest.time.slice(0, 10)} (${s.largest.id}).` : 'No earthquakes in the period.',
  ];
  if (s.drawn_from_magnitude !== null) lines.push(`Too many to draw: the map shows the largest ${s.earthquakes}, M${s.drawn_from_magnitude} and up, across the whole period. Tell the user the smaller ones are left out.`);
  if (v.focus && s.focus_change_pct !== null) lines.push(`${v.focus} monthly injection changed ${s.focus_change_pct >= 0 ? '+' : ''}${s.focus_change_pct}% over the period.`);
  lines.push('These counts are complete for that place, radius, period and magnitude. If another count differs, say which of those differs.');
  lines.push('If the user only asked for a map, this answers it. They can scrub time and resize the window; describe the map, not the raw data.');
  return lines.join('\n');
}

