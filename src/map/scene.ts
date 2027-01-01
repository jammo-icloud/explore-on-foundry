/**
 * What is on a map, for every engine and for reports. Pure data: no DOM, no engine, no network.
 * The server sends a MapView; sceneOf turns it into this. Renderers never see a MapView.
 */
import { along, between } from '../core/geo';
import type { MapShape, MapView, Picture } from '../lib/map';
import { styleOf, type MapStyle } from './look';

export type Box4 = [number, number, number, number]; // west, south, east, north, degrees

/**
 * A place. Longitude and latitude are always WGS 84: every other system is converted once, on the server
 * (src/core/geo.ts), and anything that can't be converted never gets here. Renderers do no conversion.
 */
export interface Position {
  lon: number; lat: number;
  /** Metres, up positive, and what the source measured them from. Null: not known. */
  height: { m: number; from: 'sea level' | 'ground' } | null;
  /** The ground's height above sea level here, in metres. Null: not known. */
  ground_m: number | null;
  /** Where to draw it: metres above the ground the engine draws, so below it is negative. Worked out here, once, for every engine. */
  z: number;
  /** How far out the place could be. Null when the source gives no figure. */
  accuracy_m: number | null;
  /** The system the source used, for the popup. */
  given_in: string | null;
}
/** A section is the stretch of a survey line that a picture in a report shows. */
export type Kind = 'well' | 'earthquake' | 'line' | 'section' | 'area' | 'surface' | 'fault';
/** Kinds drawn from above as a path, with no symbol of their own. */
export const isPlan = (k: Kind) => k !== 'well' && k !== 'earthquake';
export type { Picture };
/** A picture standing upright along a path, its left side at the path's start. `top` and `bottom` are heights to draw at, as Position.z. */
export interface Wall { top: number; bottom: number; picture: Picture }
/** A surface underground. The page fetches it by `doc_id` and turns it into a Skin. `top` and `bottom` are heights to draw at. `solid`: nothing is under it. */
export interface Sheet { doc_id: string; top: number; bottom: number; deeper: number; layer: number; solid: boolean; /** Colours by depth, in km below sea level, when a style asks for them. */ tint?: Array<[number, string]> }
export interface Thing {
  id: string; kind: Kind; label: string; at: Position;
  /** A well's path down from `at`, when it is known. A line's or section's course, or an area's edge: there `at` is only where its name goes. */
  path: Position[] | null;
  wall?: Wall;
  sheet?: Sheet;
  time: number | null;                 // ms, for something that happened at a moment
  facts: Record<string, string | number | boolean | null>;
}
export interface Series { of: string; unit: string; points: Array<{ t: number; v: number }> }
export interface Scene {
  about: 'operations' | 'subsurface';
  /** What z = 0 means. Sea level only when some place with a depth has no known ground height, since one picture needs one level. */
  level: 'ground' | 'sea level';
  /** How many times deeper than life everything is drawn. Every z is already multiplied by it; what is written never is. */
  deeper: number;
  title: string; subtitle: string; notes: string[];
  things: Thing[]; series: Map<string, Series>; charted: Series | null;
  focus: string | null; bounds: Box4 | null;
  period: [number, number]; window: [number, number];
  drawn_from_magnitude: number | null;
  /** The style in force, already put together. Left out: the built-in look. */
  style?: MapStyle;
}

const month = (ms: number) => new Date(ms).toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' });

/** A height on the picture's own level. With no ground height, a depth down a well can't be moved to sea level, so it stays as it is. */
const zOf = (h: Position['height'], ground: number | null, level: Scene['level']) => (h === null ? 0 : level === 'sea level' ? (h.from === 'ground' ? (ground ?? 0) + h.m : h.m) : h.from === 'ground' ? h.m : h.m - ground!);

export function sceneOf(v: MapView): Scene {
  const below = v.about === 'subsurface', s = v.summary, from = s.drawn_from_magnitude;
  const series = v.series.map((x): Series => ({ of: x.entity_id, unit: x.unit, points: x.points.map((p) => ({ t: Date.parse(`${p.t}T00:00:00Z`), v: p.v })) }));
  const period: [number, number] = [Date.parse(v.time_extent[0]), Date.parse(v.time_extent[1])];
  const ground = (p: Record<string, unknown>) => (typeof p.ground_m === 'number' ? p.ground_m : null);
  const shapes = v.shapes ?? [], deeper = depthScale(v), level = shapes.some((x) => x.wall || x.mesh) || v.features.some((f) => typeof f.properties.depth_km === 'number' && ground(f.properties) === null) ? 'sea level' : 'ground';
  return {
    ...(v.style ? { style: v.style } : {}), level, deeper, about: below ? 'subsurface' : 'operations', title: v.title, focus: v.focus, bounds: v.bbox, period, window: [Date.parse(v.window[0]), Date.parse(v.window[1])], drawn_from_magnitude: from,
    subtitle: below ? (shapes.length ? `${countsOf(v)} with an established location` : `${s.wells} wells with an established location`)
      : `${s.wells} wells (${s.injecting} injecting) · ${from == null ? s.earthquakes : `largest ${s.earthquakes} of ${s.earthquakes_matching}`} earthquakes ≥ M${v.query.min_magnitude} within ${v.query.radius_km} km · ${month(period[0])} to ${month(period[1])}`,
    notes: [...(from == null ? [] : [`Too many earthquakes to draw: M${from} and up are shown, smaller ones are left out`]), ...v.sources],
    things: [...v.features.map((f): Thing => {
      const p = f.properties, height: Position['height'] = f.kind === 'earthquake' && typeof p.depth_km === 'number' ? { m: -p.depth_km * 1000, from: 'sea level' } : null; // lib/depths.ts says why sea level
      return {
        id: f.id, kind: f.kind, label: f.label, path: null, time: f.time ? Date.parse(f.time) : null, facts: p,
        at: {
          lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1], given_in: typeof p.source_crs === 'string' ? p.source_crs : null,
          accuracy_m: typeof p.accuracy_m === 'number' ? p.accuracy_m : null,
          height, ground_m: ground(p), z: zOf(height, ground(p), level) * deeper,
        },
      };
    }), ...(['line', 'section', 'area', 'surface', 'fault'] as const).flatMap((k) => { const some = shapes.filter((x) => x.kind === k); const color = styleOf(v.style, k)?.color, tint = color && typeof color === 'object' ? color.stops : undefined; return some.map((x, i) => drawnShape(x, deeper, i, k === 'fault' || i === some.length - 1, tint)); })],
    series: new Map(series.map((x) => [x.of, x])), charted: series[0] ?? null,
  };
}

const PIECE = 50_000; // metres: a long line is cut up to follow the curve of the earth, which over this much is 50 m. Shorter, and rounding to pixels puts kinks in it
/** A line, section or area as a thing: its course in short pieces, and a picture hung from it when its depth is known. */
function drawnShape(s: MapShape, deeper: number, layer: number, solid: boolean, tint?: Array<[number, string]>): Thing {
  const top = s.wall ? -s.wall.top_m * deeper : 0, given_in = typeof s.properties.source_crs === 'string' ? s.properties.source_crs : null;
  const put = ([lon, lat]: [number, number]): Position => ({ lon, lat, height: s.wall ? { m: -s.wall.top_m, from: 'sea level' } : null, ground_m: null, z: top, accuracy_m: null, given_in });
  const path = s.points.slice(1).flatMap((b, i) => { const a = s.points[i], n = Math.max(1, Math.ceil(between(a, b).metres / PIECE)); return Array.from({ length: n }, (_, k) => put(along(a, b, k / n))); }).concat(put(s.points.at(-1)!));
  const north = path.reduce((m, p) => (p.lat > m.lat ? p : m));
  const middle = put(along(s.points[0], s.points.at(-1)!, 0.5)), foot = s.wall ? { ...middle, height: { m: -s.wall.bottom_m, from: 'sea level' as const }, z: -s.wall.bottom_m * deeper } : middle; // so what is said about a section goes under it
  return { id: s.id, kind: s.kind, label: s.label, at: s.kind === 'area' || s.mesh ? north : s.kind === 'section' ? foot : path[0], path, time: null, facts: s.properties, ...(s.wall ? { wall: { top, bottom: -s.wall.bottom_m * deeper, picture: s.wall.picture } } : {}), ...(s.mesh ? { sheet: { doc_id: s.mesh.doc_id, top: -s.mesh.top_m * deeper, bottom: -s.mesh.bottom_m * deeper, deeper, layer, solid, ...(tint ? { tint } : {}) } } : {}) };
}
/** Sections run for hundreds of kilometres and go down a few, so at true scale they'd be a hair's breadth. A round number that makes them about a sixth as high as the map is wide. */
function depthScale(v: MapView): number {
  if (v.style?.map?.depth_exaggeration) return v.style.map.depth_exaggeration;
  const deepest = Math.max(0, ...(v.shapes ?? []).map((s) => s.wall?.bottom_m ?? (s.kind === 'surface' ? s.mesh?.bottom_m : 0) ?? 0)), b = v.bbox; if (!deepest || !b) return 1;
  const want = between([b[0], b[1]], [b[2], b[3]]).metres / 1.4 / 6 / deepest;
  return [10, 5, 2].find((k) => k <= want * 1.2) ?? 1;
}
/** The same scene with depth drawn another number of times deeper. */
export function deepened(s: Scene, deeper: number): Scene {
  const k = deeper / s.deeper, move = (p: Position): Position => ({ ...p, z: p.z * k });
  return { ...s, deeper, things: s.things.map((t) => ({ ...t, at: move(t.at), path: t.path && t.path.map(move), ...(t.wall ? { wall: { ...t.wall, top: t.wall.top * k, bottom: t.wall.bottom * k } } : {}), ...(t.sheet ? { sheet: { ...t.sheet, top: t.sheet.top * k, bottom: t.sheet.bottom * k, deeper } } : {}) })) };
}

/** "1 well, 23 survey lines and 2 sections". */
export function countsOf(v: Pick<MapView, 'summary' | 'shapes'>): string {
  const n = (k: MapShape['kind']) => v.shapes?.filter((s) => s.kind === k).length ?? 0, say = (c: number, one: string, many = `${one}s`) => (c ? [`${c} ${c === 1 ? one : many}`] : []);
  const all = [...say(v.summary.wells, 'well'), ...say(n('line'), 'survey line'), ...say(n('section'), 'section'), ...say(n('area'), 'area'), ...say(n('surface'), 'surface'), ...say(n('fault'), 'set of faults', 'sets of faults')];
  return all.length > 1 ? `${all.slice(0, -1).join(', ')} and ${all.at(-1)}` : all[0] ?? '0 wells';
}
