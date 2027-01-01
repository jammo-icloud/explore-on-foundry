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

import type { Placed } from '../core/library';
import type { Resolved } from '../core/types';
import type { MapStyle } from '../map/look';
import { countsOf } from '../map/scene';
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

/** Something on the map that isn't a point: a survey line, an area, or the stretch of a line that a section in a report shows. */
export interface MapShape {
  id: string; kind: 'line' | 'area' | 'section' | 'surface' | 'fault'; label: string;
  /** Degrees, WGS 84. A line's or section's two ends, in the order of its shots or its picture's left and right. An area's corners, or those of the box a surface covers, closed. */
  points: Array<[number, number]>;
  properties: Record<string, string | number | boolean | null>;
  /** A section whose vertical axis is depth: metres below sea level at its top and bottom, and the picture to hang there. */
  wall?: { top_m: number; bottom_m: number; picture: Picture };
  /** A surface or fault from a 3D model: metres below sea level at its top and bottom. The surface itself comes from map_mesh. */
  mesh?: { doc_id: string; top_m: number; bottom_m: number };
}
/** A figure in a file, and the part of it that is the plot, as fractions. */
export interface Picture { doc_id: string; figure: string; plot: { x0: number; y0: number; x1: number; y1: number } }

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
  shapes?: MapShape[];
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
  /** How things look, when a style is in force: the company's, a saved one and what was asked for, put together. */
  style?: MapStyle;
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

const SECTIONS_MOST = 12; // each brings a picture of about a megabyte
/** More than this can't be told apart, by colour or one above another. Faults are counted with them. */
export const SURFACES_MOST = 8;
/** Where in its source something is, in words. */
const sourceOf = (file: string, at: unknown) => { const p = (at as { page?: number } | null)?.page; return p ? `${file}, page ${p}` : file; };
/** One section for the map, or why it can't be there. */
function sectionShape(r: Resolved): { shape: MapShape; flat: string | null } | { name: string; reason: string } {
  const f = r.figure!, page = (r.locator as { page?: number }).page, name = `${f.label ?? 'a figure'} on page ${page} of ${r.source_name}`, at = r.spatial, why = (i: string) => r.gaps.find((g) => g.interface === i)?.reason ?? 'its place is not established';
  if (!f.section || !at || at.within_km === undefined || at.shape.type !== 'LineString') return { name, reason: f.no_scale ?? why('Spatial') };
  const deep = r.vertical && r.vertical.reference !== 'TWT', { top, bottom, axis, unit } = f.section;
  return {
    flat: deep ? null : axis === 'two-way time' ? 'its scale is two-way travel time, and no conversion to depth is approved' : why('Vertical'),
    shape: {
      id: r.id, kind: 'section', label: `${f.section.line.name}, ${f.label ?? 'section'}`, points: at.shape.coordinates,
      properties: { line: f.section.line.name, length_km: at.length_km ?? null, first_shot: at.shots!.first, last_shot: at.shots!.last, within_km: at.within_km, axis, top, bottom, unit, doubts: f.doubts.join('; ') || null, source: `${sourceOf(r.source_name, r.locator)}${f.label ? `, ${f.label}` : ''}` },
      ...(deep ? { wall: { top_m: r.vertical!.top, bottom_m: r.vertical!.bottom, picture: { doc_id: r.doc_id, figure: f.id, plot: f.section.plot } } } : {}),
    },
  };
}
/** One surface or fault for the map, or why it can't be there. Without a depth it has no place underground, and its outline alone would say little. */
function surfaceShape(r: Resolved): { shape: MapShape } | { name: string; reason: string } {
  const at = r.spatial, v = r.vertical, why = (i: string) => r.gaps.find((g) => g.interface === i)?.reason, name = `${r.section} (${r.source_name})`;
  if (!at || at.shape.type !== 'Polygon') return { name, reason: why('Spatial') ?? 'its place is not established' };
  if (v?.reference !== 'TVDSS') return { name, reason: v ? 'it is in two-way travel time, and no conversion to depth is approved' : why('Vertical') ?? 'its depth is not established' };
  return { shape: { id: r.id, kind: r.entities[0]?.type === 'fault' ? 'fault' : 'surface', label: r.section, points: at.shape.coordinates[0], mesh: { doc_id: r.doc_id, top_m: v.top, bottom_m: v.bottom }, properties: { top: Math.round(v.top), bottom: Math.round(v.bottom), source_crs: at.crs, location_status: at.status, basis: at.basis, source: r.source_name } } };
}
export interface Below { placed: Placed[]; unplaced: Array<{ name: string; reason: string }>; sections?: Resolved[]; surfaces?: Resolved[] }

/** What the company's own files place on a map: wells, survey lines, areas, and sections when asked for. Only an established location reaches this. */
export function subsurfaceMap(b: Below, title: unknown, maps: MapsAccess | null, now = new Date()): { view: MapView; left: Array<{ name: string; reason: string }> } {
  const features: Location[] = [], shapes: MapShape[] = [], left = [...b.unplaced], of = (w: Placed) => ({ source_crs: w.crs, location_status: w.status, basis: w.basis, source: sourceOf(w.file, w.source.locator) });
  for (const w of b.placed) {
    if (w.shape.type === 'Point') features.push({ id: w.entity, kind: 'well', label: w.name, geometry: { type: 'Point', coordinates: w.wgs84 }, properties: { ...of(w), accuracy_m: w.accuracy_m ?? null } });
    else if (w.shape.type === 'LineString') shapes.push({ id: w.entity, kind: 'line', label: w.name, points: w.shape.coordinates, properties: { ...of(w), length_km: w.length_km ?? null, first_shot: w.shots?.first ?? null, last_shot: w.shots?.last ?? null } });
    else shapes.push({ id: w.entity, kind: 'area', label: w.name, points: w.shape.coordinates[0], properties: of(w) });
  }
  let hung = 0;
  for (const r of b.sections ?? []) {
    const s = sectionShape(r); if ('reason' in s) { left.push(s); continue; }
    if (s.shape.wall && ++hung > SECTIONS_MOST) { left.push({ name: s.shape.label, reason: `only ${SECTIONS_MOST} sections fit on one map; ask for it by name` }); continue; }
    shapes.push(s.shape); if (s.flat) left.push({ name: `${s.shape.label} (underground only)`, reason: s.flat });
  }
  const layers: MapShape[] = [];
  for (const r of b.surfaces ?? []) { const s = surfaceShape(r); if ('reason' in s) left.push(s); else if (layers.length >= SURFACES_MOST) left.push({ name: s.shape.label, reason: `only ${SURFACES_MOST} surfaces fit on one map; ask for it by name` }); else layers.push(s.shape); }
  shapes.push(...layers.sort((x, y) => Number(x.kind === 'fault') - Number(y.kind === 'fault') || x.mesh!.top_m + x.mesh!.bottom_m - y.mesh!.top_m - y.mesh!.bottom_m)); // from the top down, faults last
  const extent: [string, string] = [monthStart(now, 1) + 'T00:00:00Z', now.toISOString()], n = b.unplaced.length;
  const corners = shapes.flatMap((s) => s.points.map((p): Location => ({ id: s.id, kind: 'well', label: '', geometry: { type: 'Point', coordinates: p }, properties: {} }))), bbox = bboxOf([...features, ...corners]);
  const view: MapView = {
    kind: 'explore.map_view', version: 1, about: 'subsurface', title: String(title ?? '').trim().slice(0, 120) || (shapes.length ? 'What the subsurface files place here' : 'Wells in the subsurface files'), generated_at: now.toISOString(),
    bbox, time_extent: extent, window: extent, focus: null, query: { months: 0, min_magnitude: 0, radius_km: 0, center: features[0]?.geometry.coordinates ?? shapes[0]?.points[0] ?? [0, 0] },
    features, ...(shapes.length ? { shapes } : {}), series: [], maps,
    summary: { wells: features.length, injecting: 0, earthquakes: 0, earthquakes_matching: 0, drawn_from_magnitude: null, largest: null, focus_change_pct: null },
    sources: ['Locations as stated in the company\'s own files, in WGS 84', ...(n ? [`${n} more ${shapes.length ? 'places' : 'wells'} have no established location and are not shown`] : [])],
  };
  return { view, left };
}
export function summariseSubsurface(v: MapView, unplaced: Array<{ name: string; reason: string }>): string {
  const why = new Map<string, string[]>(), walls = v.shapes?.filter((s) => s.wall) ?? [], meshes = v.shapes?.filter((s) => s.mesh) ?? [];
  for (const u of unplaced) why.set(u.reason, [...(why.get(u.reason) ?? []), u.name]);
  return [
    `Map shown to the user: "${v.title}", ${countsOf(v)}.`,
    ...(walls.length ? [`Hung underground where the map has depth: ${walls.map((s) => `${s.label} (placed to within ${s.properties.within_km} km along its line)`).join('; ')}. They are interpreted sections from reports, not measurements.`] : []),
    ...(meshes.length ? [`Drawn underground where the map has depth, each with a button to hide it: ${meshes.map((s) => `${s.label} (${s.properties.top} to ${s.properties.bottom} m below sea level)`).join('; ')}. They are interpretations from a 3D model, not measurements. Clicking one gives its depth there.`] : []),
    ...[...why].map(([r, n]) => `Left off the map (${n.length}): ${n.slice(0, 5).join(', ')}${n.length > 5 ? '…' : ''}: ${r}.`),
  ].join('\n');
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

