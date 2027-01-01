/** What Mapbox draws for the marks: two sources and their layers. Pure, so it can be checked without a map or a token. */
import type { ExpressionSpecification, LayerSpecification } from 'mapbox-gl';
import { shapeOf, strokeOf, type Mark } from '../../../../src/map/frame';
import type { Box4 } from '../../../../src/map/scene';
import { stampKey } from '../../../../src/map/stamp';
import { EDGE, OPACITY, PLANS, TONES, type SymbolBook, type Theme, type Tone } from '../../../../src/map/style';

/** As Leaflet draws them: a disc shows how much a well takes, and a burst differs from it in shape as well as colour. */
export const BOOK: SymbolBook = { well: { shape: 'circle' }, earthquake: { shape: 'icon', icon: 'burst' }, ...PLANS };
export const MARKS = 'explore-marks', UNDER = 'explore-under';

/** An icon's image: one for each look and size, so its line stays sharp. */
export const imageOf = (m: Mark, t: Theme) => { const s = shapeOf(m, BOOK); return s.shape === 'icon' || s.shape === 'ring' ? `explore/${stampKey(s, m, t)}` : null; };

/** What a style sets, when it sets it: the layers below fall back to the tone without it. */
const set = (m: Mark) => ({ ...(m.color ? { color: m.color } : {}), ...(m.alpha !== undefined ? { solid: m.alpha } : {}) });
export function feature(m: Mark, t: Theme): GeoJSON.Feature {
  const icon = imageOf(m, t); // left out when there is none: Mapbox's `has` is true for null, and the disc would be skipped
  // Small ones over big ones, and the one in focus over all.
  return { type: 'Feature', geometry: { type: 'Point', coordinates: [m.at.lon, m.at.lat] }, properties: { size: m.size, tone: m.tone, focus: m.focus, over: m.focus ? 1e3 : -m.size, ...set(m), ...(icon ? { icon } : {}) } };
}
/** Metres across one screen pixel. Mapbox counts zoom in tiles of 512 pixels. */
export const metresPerPixel = (lat: number, zoom: number) => (40_075_016.686 * Math.cos((lat * Math.PI) / 180)) / (512 * 2 ** zoom);
/** A ring is only drawn once it is bigger than its mark. */
export const ringed = (m: Mark, zoom: number) => m.at.accuracy_m !== null && m.at.accuracy_m > m.size * metresPerPixel(m.at.lat, zoom);

/** How far out a place could be, and a well's path seen from above with a dot where it ends. */
export function under(m: Mark, zoom: number): GeoJSON.Feature[] {
  const out: GeoJSON.Feature[] = [], properties = { tone: m.tone, focus: m.focus, ...set(m) };
  if (ringed(m, zoom)) {
    const r = m.at.accuracy_m! / 111_320, wide = r / Math.cos((m.at.lat * Math.PI) / 180);
    const ring = Array.from({ length: 65 }, (_, i) => { const a = ((i % 64) / 32) * Math.PI; return [m.at.lon + wide * Math.cos(a), m.at.lat + r * Math.sin(a)]; });
    out.push({ type: 'Feature', geometry: { type: 'Polygon', coordinates: [ring] }, properties });
  }
  if (m.path && m.path.length > 1) {
    const line = m.path.map((p) => [p.lon, p.lat]), look = strokeOf(m), width = look.width + (m.focus ? 1 : 0);
    if (look.fill) out.push({ type: 'Feature', geometry: { type: 'Polygon', coordinates: [line] }, properties: { ...properties, fill: look.fill } });
    out.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: line }, properties: { ...properties, width, alpha: look.alpha, casing: look.casing ? width + 2 : 0 } });
    if (look.end) out.push({ type: 'Feature', geometry: { type: 'Point', coordinates: line.at(-1)! }, properties });
  }
  return out;
}

const byTone = <T extends string | number>(of: Record<Tone, T>): ExpressionSpecification => ['match', ['get', 'tone'], ...Object.entries(of).flat(), of.idle] as unknown as ExpressionSpecification;
const byFocus = <T extends string | number>(yes: T, no: T): ExpressionSpecification => ['case', ['get', 'focus'], yes, no];

export function layers(t: Theme): LayerSpecification[] {
  const tone = ['case', ['has', 'color'], ['to-color', ['get', 'color']], byTone(TONES[t])] as unknown as ExpressionSpecification, edge = byFocus(EDGE[t].focus, EDGE[t].plain), round = { 'line-cap': 'round', 'line-join': 'round' } as const;
  const only = (type: string): ExpressionSpecification => ['==', ['geometry-type'], type];
  return [
    { id: 'explore-ring', type: 'fill', source: UNDER, filter: only('Polygon'), paint: { 'fill-color': tone, 'fill-opacity': ['coalesce', ['get', 'fill'], 0.12] } },
    { id: 'explore-ring-edge', type: 'line', source: UNDER, filter: ['all', only('Polygon'), ['!', ['has', 'fill']]], paint: { 'line-color': tone, 'line-width': 1.5, 'line-dasharray': [3, 2] } },
    { id: 'explore-path-edge', type: 'line', source: UNDER, filter: ['all', only('LineString'), ['>', ['get', 'casing'], 0]], layout: round, paint: { 'line-color': edge, 'line-width': ['get', 'casing'] } },
    { id: 'explore-path', type: 'line', source: UNDER, filter: only('LineString'), layout: round, paint: { 'line-color': tone, 'line-width': ['get', 'width'], 'line-opacity': ['get', 'alpha'] } },
    { id: 'explore-path-end', type: 'circle', source: UNDER, filter: only('Point'), paint: { 'circle-radius': byFocus(3, 2), 'circle-color': tone, 'circle-stroke-color': edge, 'circle-stroke-width': 1 } },
    { id: 'explore-discs', type: 'circle', source: MARKS, filter: ['!', ['has', 'icon']], layout: { 'circle-sort-key': ['get', 'over'] }, paint: { 'circle-radius': ['get', 'size'], 'circle-color': tone, 'circle-opacity': ['coalesce', ['get', 'solid'], byTone(OPACITY)], 'circle-stroke-color': edge, 'circle-stroke-width': byFocus(3, 1) } },
    { id: 'explore-icons', type: 'symbol', source: MARKS, filter: ['has', 'icon'], layout: { 'icon-image': ['get', 'icon'], 'icon-allow-overlap': true, 'icon-ignore-placement': true, 'icon-padding': 0, 'symbol-sort-key': ['get', 'over'] }, paint: { 'icon-opacity': ['coalesce', ['get', 'solid'], 1] } },
  ];
}
/** The box a view was asked to show, moved to the copy of the world the user is looking at. */
export const nearest = (lon: number, centre: number) => lon + 360 * Math.round((centre - lon) / 360);
export const boxOf = (b: { getWest(): number; getSouth(): number; getEast(): number; getNorth(): number }): Box4 => [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()];
