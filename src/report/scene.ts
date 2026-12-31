/**
 * The map in a report: which places, over which piece of the world. The picture (figures.ts) and the live map in
 * the HTML file (widget/src/hosts/report.ts) both use this, so they show the same thing. Pure, and safe in a browser.
 */
import type { MapView } from '../lib/map';
import type { Location } from '../lib/ontology';
import { sceneOf, type Scene } from '../map/scene';

/** A rectangle of the web-mercator world, in whole pixels at a zoom, where the world is 256 * 2^z wide. A tile is one of these too. */
export interface Area { z: number; x: number; y: number; w: number; h: number }
export const tileArea = (z: number, x: number, y: number): Area => ({ z, x: x * 256, y: y * 256, w: 256, h: 256 });
/** The same place at another zoom. */
export const zoomed = (a: Area, z: number): Area => { const k = 2 ** (z - a.z); return { z, x: a.x * k, y: a.y * k, w: a.w * k, h: a.h * k }; };
export const overlaps = (a: Area, b: Area) => { const c = zoomed(b, a.z); return c.x < a.x + a.w && c.x + c.w > a.x && c.y < a.y + a.h && c.y + c.h > a.y; };

const TOP = 85.05112878;
export function toPixel(lon: number, lat: number, z: number): [number, number] {
  const size = 256 * 2 ** z, s = Math.sin((Math.max(-TOP, Math.min(TOP, lat)) * Math.PI) / 180);
  return [((lon + 180) / 360) * size, (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * size];
}
export function toLonLat(x: number, y: number, z: number): [number, number] {
  const size = 256 * 2 ** z;
  return [(x / size) * 360 - 180, (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / size))) * 180) / Math.PI];
}
/** Metres on the ground across one pixel. */
export const groundMetres = (lat: number, z: number) => (Math.cos((lat * Math.PI) / 180) * 2 * Math.PI * 6378137) / (256 * 2 ** z);

/** Closer than this a background adds nothing but a sharper hint of where the user is looking. */
export const CLOSEST = 13;
/** The closest whole zoom that shows every point with a margin. Whole, so a background is drawn at the scale its names were made for. */
export function areaFor(points: Array<[number, number]>, w: number, h: number, margin: number): Area {
  for (let z = CLOSEST; ; z--) {
    const p = points.map(([lon, lat]) => toPixel(lon, lat, z)), xs = p.map((q) => q[0]), ys = p.map((q) => q[1]), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    if (z === 0 || (x1 - x0 <= w - 2 * margin && y1 - y0 <= h - 2 * margin)) return { z, x: Math.round((x0 + x1 - w) / 2), y: Math.round((y0 + y1 - h) / 2), w, h };
  }
}
/** Around the picture, for the live map to pan and zoom over: further out first, then as sharp as the picture and twice as wide. */
export function around(a: Area): Area[] {
  return [[2, 1], [0, 2]].map(([out, size]) => { const z = Math.max(0, a.z - out), k = 2 ** (z - a.z), w = a.w * size, h = a.h * size; return { z, x: Math.round((a.x + a.w / 2) * k - w / 2), y: Math.round((a.y + a.h / 2) * k - h / 2), w, h }; });
}

export interface ReportMap { view: MapView; subtitle: string; area: Area; credit: string | null; around: Array<{ area: Area; png: Buffer }> }
/** What the HTML file carries for its live map. The picture's own background isn't repeated here: the page takes it from the picture. */
export interface PageMap { view: MapView; subtitle: string; area: Area; credit: string | null; around: Array<{ area: Area; png: string }> }

/** The live map opens on what the picture shows, less a margin, since it adds its own. */
export function reportScene(m: { view: MapView; subtitle: string; area: Area }): Scene {
  const { z, x, y, w, h } = m.area, d = 0.05, [west, north] = toLonLat(x + w * d, y + h * d, z), [east, south] = toLonLat(x + w * (1 - d), y + h * (1 - d), z);
  return { ...sceneOf(m.view), subtitle: m.subtitle, bounds: [west, south, east, north] };
}

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
/** Only the cited places, and of each only what a mark or its popup uses: the file gets forwarded. */
export function reportView(places: Location[], series: MapView['series'], now: Date): { view: MapView; subtitle: string } {
  const KEEP = ['status', 'rate_bbl_per_day', 'magnitude', 'depth_km', 'depth_set', 'ground_m', 'source_crs', 'accuracy_m', 'location_status', 'basis'];
  const size = (p: Location) => (p.kind === 'well' ? Infinity : Number(p.properties.magnitude ?? 0));
  const features = [...places].sort((a, b) => (size(a) === size(b) ? 0 : size(b) - size(a))).map((p) => ({ ...p, properties: Object.fromEntries(Object.entries(p.properties).filter(([k]) => KEEP.includes(k))) }));
  const wells = features.filter((f) => f.kind === 'well'), quakes = features.length - wells.length, below = wells.length === features.length && wells.every((w) => 'location_status' in w.properties);
  const starts = [...features.flatMap((f) => (f.time ? [`${f.time.slice(0, 7)}-01`] : [])), ...series.flatMap((s) => s.points.slice(0, 1).map((p) => p.t.slice(0, 10)))].sort();
  const extent: [string, string] = [`${starts[0] ?? `${now.getUTCFullYear() - 1}-01-01`}T00:00:00Z`, now.toISOString()];
  const lon = features.map((f) => f.geometry.coordinates[0]), lat = features.map((f) => f.geometry.coordinates[1]);
  return {
    subtitle: `${[wells.length && count(wells.length, 'well'), quakes && count(quakes, 'earthquake')].filter(Boolean).join(' and ')} cited in this report`,
    view: {
      kind: 'explore.map_view', version: 1, ...(below ? { about: 'subsurface' as const } : {}), title: 'Where the cited places are', generated_at: now.toISOString(),
      bbox: [Math.min(...lon), Math.min(...lat), Math.max(...lon), Math.max(...lat)], time_extent: extent, window: extent, focus: null, query: { months: 0, min_magnitude: 0, radius_km: 0, center: [lon[0], lat[0]] }, features, series, maps: null,
      summary: { wells: wells.length, injecting: 0, earthquakes: quakes, earthquakes_matching: quakes, drawn_from_magnitude: null, largest: null, focus_change_pct: null },
      sources: ['Only the places this report cites are shown', ...(series.length ? ['Injection rates and history are synthetic'] : [])],
    },
  };
}
