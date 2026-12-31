/**
 * What is on a map, for every engine and for reports. Pure data: no DOM, no engine, no network.
 * The server sends a MapView; sceneOf turns it into this. Renderers never see a MapView.
 */
import type { MapView } from '../lib/map';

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
export type Kind = 'well' | 'earthquake';
export interface Thing {
  id: string; kind: Kind; label: string; at: Position;
  /** A well's path down from `at`, when it is known. */
  path: Position[] | null;
  time: number | null;                 // ms, for something that happened at a moment
  facts: Record<string, string | number | boolean | null>;
}
export interface Series { of: string; unit: string; points: Array<{ t: number; v: number }> }
export interface Scene {
  about: 'operations' | 'subsurface';
  /** What z = 0 means. Sea level only when some place with a depth has no known ground height, since one picture needs one level. */
  level: 'ground' | 'sea level';
  title: string; subtitle: string; notes: string[];
  things: Thing[]; series: Map<string, Series>; charted: Series | null;
  focus: string | null; bounds: Box4 | null;
  period: [number, number]; window: [number, number];
  drawn_from_magnitude: number | null;
}

const month = (ms: number) => new Date(ms).toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' });

/** A height on the picture's own level. With no ground height, a depth down a well can't be moved to sea level, so it stays as it is. */
const zOf = (h: Position['height'], ground: number | null, level: Scene['level']) => (h === null ? 0 : level === 'sea level' ? (h.from === 'ground' ? (ground ?? 0) + h.m : h.m) : h.from === 'ground' ? h.m : h.m - ground!);

export function sceneOf(v: MapView): Scene {
  const below = v.about === 'subsurface', s = v.summary, from = s.drawn_from_magnitude;
  const series = v.series.map((x): Series => ({ of: x.entity_id, unit: x.unit, points: x.points.map((p) => ({ t: Date.parse(`${p.t}T00:00:00Z`), v: p.v })) }));
  const period: [number, number] = [Date.parse(v.time_extent[0]), Date.parse(v.time_extent[1])];
  const ground = (p: Record<string, unknown>) => (typeof p.ground_m === 'number' ? p.ground_m : null);
  const level = v.features.some((f) => typeof f.properties.depth_km === 'number' && ground(f.properties) === null) ? 'sea level' : 'ground';
  return {
    level, about: below ? 'subsurface' : 'operations', title: v.title, focus: v.focus, bounds: v.bbox, period, window: [Date.parse(v.window[0]), Date.parse(v.window[1])], drawn_from_magnitude: from,
    subtitle: below ? `${s.wells} wells with an established location`
      : `${s.wells} wells (${s.injecting} injecting) · ${from == null ? s.earthquakes : `largest ${s.earthquakes} of ${s.earthquakes_matching}`} earthquakes ≥ M${v.query.min_magnitude} within ${v.query.radius_km} km · ${month(period[0])} to ${month(period[1])}`,
    notes: [...(from == null ? [] : [`Too many earthquakes to draw: M${from} and up are shown, smaller ones are left out`]), ...v.sources],
    things: v.features.map((f): Thing => {
      const p = f.properties, height: Position['height'] = f.kind === 'earthquake' && typeof p.depth_km === 'number' ? { m: -p.depth_km * 1000, from: 'sea level' } : null; // lib/depths.ts says why sea level
      return {
        id: f.id, kind: f.kind, label: f.label, path: null, time: f.time ? Date.parse(f.time) : null, facts: p,
        at: {
          lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1], given_in: typeof p.source_crs === 'string' ? p.source_crs : null,
          accuracy_m: typeof p.accuracy_m === 'number' ? p.accuracy_m : null,
          height, ground_m: ground(p), z: zOf(height, ground(p), level),
        },
      };
    }),
    series: new Map(series.map((x) => [x.of, x])), charted: series[0] ?? null,
  };
}
