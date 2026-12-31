/** Figures, drawn only from what the report cites. Pure: data in, a Drawing out. */
import type { Location } from '../lib/ontology';
import { Frames, keyOf } from '../map/frame';
import { EDGE, OPACITY, TONES, type Tone } from '../map/style';
import type { Drawing, Mark } from './model';
import { latin, width } from './pdf';
import { groundMetres, reportScene, toLonLat, toPixel, type ReportMap } from './scene';

const INK = '#191919', SOFT = '#5f5f5f', GRID = '#e4e4e4', BLUE = '#257de0', WASH = '#d3e5f9', WHITE = '#ffffff';
const W = 468;
const text = (x: number, y: number, s: string, o: Partial<Extract<Mark, { kind: 'text' }>> = {}): Mark => ({ kind: 'text', x, y, text: s, size: 10, ink: SOFT, ...o });
const line = (x1: number, y1: number, x2: number, y2: number, stroke = GRID, width = 1, dash = false): Mark => ({ kind: 'line', x1, y1, x2, y2, stroke, width, dash });
export const num = (v: number) => (Math.abs(v) >= 1000 ? Math.round(v).toLocaleString('en-US') : String(Number(v.toPrecision(4))));

/** Round numbers between two values, about `want` of them. */
export function ticks(lo: number, hi: number, want: number): number[] {
  const raw = (hi - lo) / want, p = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 5, 10].map((k) => k * p).find((s) => s >= raw * 0.999)!;
  const out: number[] = [];
  for (let i = Math.ceil(lo / step - 1e-9); i * step <= hi + step * 1e-9; i++) out.push(Number((i * step).toPrecision(12)));
  return out;
}

export interface Track { name: string; unit: string; values: Array<number | null> }
/** Log curves side by side, one scale each, down a shared depth axis. */
export function logTracks(depth: number[], unit: string, tracks: Track[]): Drawing {
  const H = 430, top = 48, bottom = H - 12, left = 62, gap = 18, marks: Mark[] = [];
  let lo = Infinity, hi = -Infinity;
  depth.forEach((d, i) => { if (tracks.some((t) => t.values[i] !== null)) { lo = Math.min(lo, d); hi = Math.max(hi, d); } });
  if (hi <= lo) hi = lo + 1;
  const y = (d: number) => top + ((d - lo) / (hi - lo)) * (bottom - top), wide = (W - left - 10 - gap * (tracks.length - 1)) / tracks.length;
  marks.push(text(left - 8, top - 12, `Depth (${unit})`, { anchor: 'end', size: 9 }));
  for (const d of ticks(lo, hi, 9)) marks.push(text(left - 8, y(d) + 3.5, num(d), { anchor: 'end' }));
  tracks.forEach((t, k) => {
    const x0 = left + k * (wide + gap), got = t.values.filter((v): v is number => v !== null);
    let a = Infinity, b = -Infinity; for (const v of got) { a = Math.min(a, v); b = Math.max(b, v); }
    if (b <= a) { a -= 1; b += 1; }
    const x = (v: number) => x0 + ((v - a) / (b - a)) * wide;
    marks.push(text(x0, 14, `${t.name}${t.unit ? ` (${t.unit})` : ''}`, { ink: INK, bold: true, size: 11 }), text(x0, top - 12, num(a), { size: 9 }), text(x0 + wide, top - 12, num(b), { anchor: 'end', size: 9 }));
    for (const d of ticks(lo, hi, 9)) marks.push(line(x0, y(d), x0 + wide, y(d)));
    marks.push(line(x0, top, x0, bottom), line(x0 + wide, top, x0 + wide, bottom));
    // Thousands of readings on a few hundred points of paper: each band keeps its lowest and highest, so no spike is lost.
    const BANDS = 380; let run: Array<[number, number]> = [];
    const flush = () => { if (run.length > 1) marks.push({ kind: 'poly', points: run, stroke: BLUE, width: 0.9 }); run = []; };
    const band = (d: number) => Math.min(BANDS - 1, Math.floor(((d - lo) / (hi - lo)) * BANDS));
    for (let i = 0; i < depth.length;) {
      if (t.values[i] === null) { flush(); i++; continue; }
      const here = band(depth[i]); let min = i, max = i;
      while (i < depth.length && t.values[i] !== null && band(depth[i]) === here) { if (t.values[i]! < t.values[min]!) min = i; if (t.values[i]! > t.values[max]!) max = i; i++; }
      for (const j of [...new Set([min, max])].sort((p, q) => p - q)) run.push([x(t.values[j]!), y(depth[j])]);
    }
    flush();
  });
  return { width: W, height: H, marks };
}

/** A permitted interval to scale below the surface, with any formation tops. */
export function interval(top: number, bottom: number, tops: Array<{ name: string; md_ft: number }>): Drawing {
  const H = 240, y0 = 26, y1 = H - 14, x0 = 70, x1 = 250, max = Math.max(bottom, ...tops.map((t) => t.md_ft)) * 1.08, y = (d: number) => y0 + (d / max) * (y1 - y0);
  const marks: Mark[] = [text(x0 - 8, 12, 'Depth (ft)', { anchor: 'end', size: 9 })];
  for (const d of ticks(0, max, 6)) marks.push(line(x0, y(d), x1, y(d)), text(x0 - 8, y(d) + 3.5, num(d), { anchor: 'end' }));
  marks.push({ kind: 'rect', x: x0, y: y(top), w: x1 - x0, h: y(bottom) - y(top), fill: WASH }, line(x0, y(top), x1, y(top), BLUE, 2), line(x0, y(bottom), x1, y(bottom), BLUE, 2));
  marks.push(line((x0 + x1) / 2, y(0), (x0 + x1) / 2, y(bottom), INK, 2), text(x0, 12, 'Ground level', { size: 9 }));
  marks.push(text(x1 + 12, y(top) + 3.5, `Top of interval, ${num(top)} ft`, { ink: INK, bold: true }), text(x1 + 12, Math.max(y(bottom) + 3.5, y(top) + 17), `Bottom of interval, ${num(bottom)} ft`, { ink: INK, bold: true }));
  const used = [y(top) + 3.5, Math.max(y(bottom) + 3.5, y(top) + 17)];
  for (const t of [...tops].sort((a, b) => a.md_ft - b.md_ft)) { marks.push(line(x0, y(t.md_ft), x1, y(t.md_ft), SOFT, 1.5, true)); const at = y(t.md_ft) + 3.5; if (used.every((u) => Math.abs(u - at) > 12)) { marks.push(text(x1 + 12, at, `${t.name}, ${num(t.md_ft)} ft`)); used.push(at); } }
  return { width: W, height: H, marks };
}

/** A cited place. `at` is the same place as the map core takes it; without it, it isn't on the map. */
export interface Spot { kind: 'well' | 'earthquake'; label: string; lon: number; lat: number; magnitude?: number | null; at?: Location }

const PER_POINT = 1.5, PX = 0.75; // background pixels a point; points a screen pixel
/** Where the map goes on the page, and how many background pixels that is. */
export const MAP_BOX = { x: 52, y: 26, w: 408, h: 264 }, MAP_PIXELS = { w: MAP_BOX.w * PER_POINT, h: MAP_BOX.h * PER_POINT };
/** The map as a picture: the live map's own frame, sizes and colours, over a background or, without one, a plain grid. */
export function mapPicture(m: ReportMap, background: Buffer | null): Drawing {
  const H = 316, b = MAP_BOX, right = b.x + b.w, foot = b.y + b.h, { area } = m, scene = reportScene(m), marks: Mark[] = [];
  const at = (lon: number, lat: number): [number, number] => { const [px, py] = toPixel(lon, lat, area.z); return [b.x + (px - area.x) / PER_POINT, b.y + (py - area.y) / PER_POINT]; };
  const [west, north] = toLonLat(area.x, area.y, area.z), [east, south] = toLonLat(area.x + area.w, area.y + area.h, area.z);
  if (background) marks.push({ kind: 'image', ...b, png: background });
  const deg = (v: number, pos: string, neg: string) => `${Number(Math.abs(v).toFixed(3))}° ${v < 0 ? neg : pos}`;
  for (const t of ticks(west, east, 4)) { const [x] = at(t, south); marks.push(background ? line(x, foot, x, foot + 4, SOFT) : line(x, b.y, x, foot), text(x, foot + 14, deg(t, 'E', 'W'), { anchor: 'middle', size: 9 })); }
  for (const t of ticks(south, north, 4)) { const [, y] = at(west, t); marks.push(background ? line(b.x - 4, y, b.x, y, SOFT) : line(b.x, y, right, y), text(b.x - 6, y + 3, deg(t, 'N', 'S'), { anchor: 'end', size: 9 })); }
  for (const [x1, y1, x2, y2] of [[b.x, b.y, right, b.y], [b.x, foot, right, foot], [b.x, b.y, b.x, foot], [right, b.y, right, foot]]) marks.push(line(x1, y1, x2, y2, '#b5b5b5', 0.75));

  // Text over a map sits on white, as the live map's labels do. What is taken is kept clear of labels.
  const taken: number[][] = [], over = (x: number, y: number, s: string, o: { size?: number; bold?: boolean } = {}) => {
    const size = o.size ?? 10, w = width(latin(s), size, o.bold) + 6, box = [x, y - size, x + w, y + 3.5];
    return { box, put: () => { marks.push({ kind: 'rect', x: box[0], y: box[1], w, h: box[3] - box[1], fill: WHITE }, text(x + 3, y, s, { ink: INK, ...o, size })); taken.push(box); } };
  };
  const metres = groundMetres((north + south) / 2, area.z) * PER_POINT, most = (b.w * metres * 0.25) / 1000, p10 = 10 ** Math.floor(Math.log10(most)), km = [5, 2, 1].map((n) => n * p10).find((v) => v <= most)!, len = (km * 1000) / metres, said = `${num(km)} km`;
  const bar = [b.x + 5, foot - 19, b.x + 17 + len + width(said, 9), foot - 5]; taken.push(bar);
  const arrow = [right - 21, b.y + 5, right - 5, b.y + 31]; taken.push(arrow);
  const credit = background && m.credit ? over(0, foot - 4.5, m.credit, { size: 7.5 }) : null;
  if (credit) taken.push([right - (credit.box[2] - credit.box[0]), foot - 13, right, foot]);

  const drawn = new Frames(scene).at({ from: scene.period[0], to: scene.period[1] }).map((k) => { const [x, y] = at(k.at.lon, k.at.lat); return { k, x, y, r: k.size * PX, t: scene.things.find((t) => keyOf(t) === k.key)! }; });
  for (const { k, x, y, r, t } of drawn) { marks.push({ kind: 'circle', x, y, r, fill: TONES.light[k.tone], opacity: OPACITY[k.tone], edge: EDGE.light.plain, edge_width: PX, title: t.label }); taken.push([x - r, y - r, x + r, y + r]); }
  // A label goes right, left, above or below its mark, wherever there is room; otherwise it is left out. Wells first, then the largest.
  for (const { k, x, y, r, t } of drawn) {
    const s = k.kind === 'earthquake' ? t.label.split(' ')[0] : t.label, w = width(latin(s), 10) + 6, g = r + 2;
    for (const [lx, ly] of [[x + g, y + 3.5], [x - g - w, y + 3.5], [x - w / 2, y - g - 3.5], [x - w / 2, y + g + 10]]) {
      const l = over(lx, ly, s), c = l.box;
      if (c[0] < b.x || c[2] > right || c[1] < b.y || c[3] > foot || taken.some((q) => q[0] < c[2] && q[2] > c[0] && q[1] < c[3] && q[3] > c[1])) continue;
      l.put(); break;
    }
  }
  const pad = (q: number[]) => marks.push({ kind: 'rect', x: q[0], y: q[1], w: q[2] - q[0], h: q[3] - q[1], fill: WHITE });
  pad(bar); marks.push(line(b.x + 9, foot - 9, b.x + 9 + len, foot - 9, INK, 2), text(b.x + 13 + len, foot - 8.5, said, { ink: INK, size: 9 }));
  pad(arrow); const ax = (arrow[0] + arrow[2]) / 2; marks.push({ kind: 'poly', points: [[ax - 3.5, b.y + 14], [ax, b.y + 8], [ax + 3.5, b.y + 14]], stroke: INK, width: 1.2 }, line(ax, b.y + 8, ax, b.y + 19, INK, 1.2), text(ax, b.y + 29, 'N', { anchor: 'middle', ink: INK, bold: true, size: 9 }));
  if (credit) { const w = credit.box[2] - credit.box[0]; pad([right - w, foot - 13, right, foot]); marks.push(text(right - w + 3, foot - 4.5, m.credit!, { ink: INK, size: 7.5 })); }

  if (scene.about !== 'subsurface') {
    let x = b.x; const rows: Array<[Tone, string]> = [['well', 'Well (size: injection)'], ['idle', 'Shut in'], ['quake', 'Earthquake (size: magnitude)']];
    for (const [tone, s] of rows) if (drawn.some((d) => d.k.tone === tone)) { marks.push({ kind: 'circle', x: x + 4, y: 12, r: 4, fill: TONES.light[tone], opacity: OPACITY[tone] }, text(x + 12, 15.5, s)); x += 28 + s.length * 6; } // the PNG's letters are 6 wide
  }
  return { width: W, height: H, marks };
}

/** Monthly volumes. */
export function months(points: Array<{ t: string; v: number }>): Drawing {
  const H = 220, x0 = 48, x1 = W - 6, y0 = 26, y1 = H - 26, max = Math.max(1, ...points.map((p) => p.v)), t = ticks(0, max, 4), y = (v: number) => y1 - (v / max) * (y1 - y0), slot = (x1 - x0) / points.length;
  const marks: Mark[] = [text(x0 - 6, 12, 'bbl', { anchor: 'end', size: 9 })];
  for (const v of t) marks.push(line(x0, y(v), x1, y(v)), text(x0 - 6, y(v) + 3.5, v >= 10_000 ? `${num(v / 1000)}K` : num(v), { anchor: 'end' }));
  const each = Math.ceil(points.length / 6);
  points.forEach((p, i) => {
    const name = new Date(p.t).toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' });
    if (p.v) marks.push({ kind: 'rect', x: x0 + i * slot + 1, y: y(p.v), w: Math.min(24, slot - 2), h: y1 - y(p.v), fill: BLUE, title: `${name}: ${num(p.v)} bbl` });
    if (i % each === 0) marks.push(text(x0 + i * slot + 1, y1 + 15, name, { size: 9 }));
  });
  return { width: W, height: H, marks };
}
